import {
  Injectable,
  Optional,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { AppEnvironment } from '../../config/environment.js';
import { isOptOutMessage } from '../../core/followup/optout.js';
import { INITIAL_LOCALE_PACKS } from '../../locales/locale-packs.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { LeadService } from '../../leads/lead.service.js';
import { isStartCommand } from './telegram-start.js';
import { PrivilegedDatabase } from '../../persistence/privileged-database.js';
import {
  inboundEventExpiresAt,
  parseRetentionSettings,
} from '../../retention/retention-settings.js';
import type { NormalizedTelegramText } from './telegram-normalizer.js';
import { TelegramCredentials } from './telegram-credentials.js';
import { pendingTelegramPhoto } from './telegram-photo.js';
import { upsertContactWithPerson } from '../../persons/ensure-contact.js';
import {
  groupLinkKey,
  startPayload,
  verifyGroupLinkCode,
} from './operator-group-link.js';
import {
  consumeTelegramLink,
  type ConsumeResult,
} from '../../team/telegram-link.js';
import { outboxWritten } from './outbox-signal.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const OPT_OUT_PACKS = INITIAL_LOCALE_PACKS;

export type WebhookAcceptance = 'accepted' | 'duplicate' | 'unsupported';

@Injectable()
export class TelegramWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
    @Optional() credentials?: TelegramCredentials,
    // Optional only so specs can build the service by hand; Nest always
    // provides it, next to PrismaService, from PersistenceModule.
    @Optional() privileged?: PrivilegedDatabase,
    @Optional() leads?: LeadService,
  ) {
    this.credentials =
      credentials ?? new TelegramCredentials(prisma, config, undefined);
    this.router = privileged?.db ?? prisma;
    this.leads = leads ?? new LeadService(prisma);
  }

  private readonly credentials: TelegramCredentials;
  /** Finds the tenant a webhook is for, across tenants (RLS plan S5). */
  private readonly router: PrismaClient;
  private readonly leads: LeadService;

  /**
   * The tenant that owns a Telegram account, whatever its status (the
   * handlers check status). The only query of an update that spans tenants;
   * the controller runs everything else under the tenant it returns.
   */
  async routeTenant(routeAccountId: string): Promise<string | null> {
    if (!UUID.test(routeAccountId)) return null;
    const row = await this.router.channelAccount.findFirst({
      where: { id: routeAccountId, channelType: 'telegram' },
      select: { tenantId: true },
    });
    return row?.tenantId ?? null;
  }

  /**
   * The secret that Telegram sends with every update of this account's
   * webhook. An account without one (unknown, not connected) answers the same
   * 503 as an unconfigured server, so the route reveals nothing.
   */
  async assertWebhookSecret(
    routeAccountId: string,
    candidate: string | undefined,
  ): Promise<void> {
    const configured = await this.credentials.webhookSecretFor(routeAccountId);
    if (!configured) {
      throw new ServiceUnavailableException(
        'Telegram webhook is not configured',
      );
    }
    const expectedBytes = Buffer.from(configured);
    const candidateBytes = Buffer.from(candidate ?? '');
    if (
      expectedBytes.length !== candidateBytes.length ||
      !timingSafeEqual(expectedBytes, candidateBytes)
    ) {
      throw new UnauthorizedException('Invalid webhook secret');
    }
  }

  /** The routed channel and its operator group, if the account is active. */
  async operatorChannel(routeAccountId: string): Promise<{
    tenantId: string;
    operatorChatId: string | null;
    channelAccountId: string;
  }> {
    if (!UUID.test(routeAccountId)) {
      throw new ServiceUnavailableException(
        'Telegram channel is not configured',
      );
    }
    const channel = await this.prisma.channelAccount.findFirst({
      where: {
        id: routeAccountId,
        channelType: 'telegram',
        status: 'ACTIVE',
        tenant: { status: 'ACTIVE' },
      },
      select: { tenantId: true, operatorChatId: true },
    });
    if (!channel) {
      throw new ServiceUnavailableException('Telegram channel is unavailable');
    }
    return { ...channel, channelAccountId: routeAccountId };
  }

  /**
   * One-click operator group (ADR 036): a `/start <code>` in a group links
   * that group when the code was made for this account and is still valid.
   * Compare-and-set on the old group, so two uses of one code cannot both
   * win. Anything else in a group is ignored by the caller.
   */
  async linkOperatorGroup(
    routeAccountId: string,
    update: NormalizedTelegramText,
    now: Date = new Date(),
  ): Promise<'linked' | 'refused'> {
    const payload = startPayload(update.text);
    const master = this.config.get('SECRETS_MASTER_KEY', { infer: true });
    if (!payload || !master || !UUID.test(routeAccountId)) return 'refused';
    const account = await this.prisma.channelAccount.findFirst({
      where: { id: routeAccountId, channelType: 'telegram', status: 'ACTIVE' },
      select: { tenantId: true, operatorChatId: true },
    });
    if (
      !account ||
      !verifyGroupLinkCode(
        groupLinkKey(master),
        payload,
        routeAccountId,
        account.operatorChatId,
        now,
      )
    )
      return 'refused';
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.channelAccount.updateMany({
        where: {
          id: routeAccountId,
          tenantId: account.tenantId,
          operatorChatId: account.operatorChatId,
        },
        data: { operatorChatId: update.chatId },
      });
      if (changed.count !== 1) return 'refused' as const;
      await tx.auditEvent.create({
        data: {
          tenantId: account.tenantId,
          actorType: 'SYSTEM',
          action: 'channel.operator_group_changed',
          entityType: 'channel_account',
          entityId: routeAccountId,
          safeInputSummary: { configured: true, via: 'group_link' },
        },
      });
      return 'linked' as const;
    });
  }

  /**
   * ADR 110: a private-chat `/start <code>` may be a personal Telegram link.
   * The tenant and bot account come from the webhook route; the Telegram id
   * is the update's `from.id`, which in a private chat is also the chat id.
   * `unmatched` leaves the message to customer intake.
   */
  async consumeOperatorLink(
    routeAccountId: string,
    update: NormalizedTelegramText,
    now: Date = new Date(),
  ): Promise<ConsumeResult> {
    const code = startPayload(update.text);
    if (!code || update.chatId !== update.userId || !UUID.test(routeAccountId))
      return 'unmatched';
    const account = await this.prisma.channelAccount.findFirst({
      where: { id: routeAccountId, channelType: 'telegram', status: 'ACTIVE' },
      select: { tenantId: true },
    });
    if (!account) return 'unmatched';
    return consumeTelegramLink(this.prisma, {
      tenantId: account.tenantId,
      channelAccountId: routeAccountId,
      telegramUserId: update.userId,
      code,
      now,
    });
  }

  async accept(
    routeAccountId: string,
    update: NormalizedTelegramText,
  ): Promise<WebhookAcceptance> {
    if (!UUID.test(routeAccountId)) {
      throw new ServiceUnavailableException(
        'Telegram channel is not configured',
      );
    }

    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const channel = await tx.channelAccount.findFirst({
          where: {
            id: routeAccountId,
            channelType: 'telegram',
            status: 'ACTIVE',
            tenant: { status: 'ACTIVE' },
          },
          select: {
            id: true,
            tenantId: true,
            agentMode: true,
            tenant: { select: { retentionSettings: true } },
          },
        });
        if (!channel) {
          throw new ServiceUnavailableException(
            'Configured Telegram channel is unavailable',
          );
        }

        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`telegram-rate:${channel.id}`}, 0))) AS lock_result`;
        const duplicate = await tx.inboundEvent.findUnique({
          where: {
            tenantId_channelAccountId_providerEventId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              providerEventId: update.updateId,
            },
          },
          select: { id: true },
        });
        if (duplicate) return 'duplicate';
        const acceptedRecently = await tx.inboundEvent.count({
          where: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            receivedAt: { gte: new Date(Date.now() - 60_000) },
          },
        });
        if (
          acceptedRecently >=
          this.config.get('TELEGRAM_RATE_LIMIT_PER_MINUTE', { infer: true })
        ) {
          throw new HttpException(
            'Telegram webhook rate limit exceeded',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        const inboundEvent = await tx.inboundEvent.create({
          data: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            providerEventId: update.updateId,
            expiresAt: inboundEventExpiresAt(
              parseRetentionSettings(channel.tenant.retentionSettings),
              update.receivedAt,
            ),
            redactedPayload: {
              providerChatId: update.chatId,
              providerMessageId: update.messageId,
            } satisfies Prisma.InputJsonObject,
          },
        });

        const contact = await upsertContactWithPerson(tx, {
          tenantId: channel.tenantId,
          channelAccountId: channel.id,
          providerUserId: update.userId,
          name: update.displayName,
          username: update.username,
        });

        const conversation = await tx.conversation.upsert({
          where: {
            tenantId_channelAccountId_providerChatId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              providerChatId: update.chatId,
            },
          },
          create: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            contactId: contact.id,
            providerChatId: update.chatId,
            lastInboundAt: update.receivedAt,
          },
          update: {
            contactId: contact.id,
            lastInboundAt: update.receivedAt,
          },
          select: { id: true },
        });

        // A /stop is recorded at intake, whoever owns the conversation: it
        // must still stop reminders after an operator hands the chat back.
        if (isOptOutMessage(update.text, OPT_OUT_PACKS)) {
          const changed = await tx.contact.updateMany({
            where: {
              tenantId: channel.tenantId,
              id: contact.id,
              marketingOptOut: false,
            },
            data: { marketingOptOut: true },
          });
          if (changed.count === 1)
            await tx.auditEvent.create({
              data: {
                tenantId: channel.tenantId,
                actorType: 'CUSTOMER',
                actorId: contact.id,
                action: 'contact.opt_out',
                entityType: 'contact',
                entityId: contact.id,
                safeInputSummary: { via: 'intake' },
                idempotencyKey: `opt-out-intake:${inboundEvent.id}`,
              },
            });
        }

        // A customer writing to a closed conversation reopens it for the bot
        // (state machine: CLOSED + REOPEN -> BOT_ACTIVE).
        await tx.conversation.updateMany({
          where: {
            tenantId: channel.tenantId,
            id: conversation.id,
            state: 'CLOSED',
          },
          data: {
            state: 'BOT_ACTIVE',
            assignedOperatorId: null,
            version: { increment: 1 },
          },
        });

        // Serialize sequence allocation across webhook requests for this chat.
        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`agentcore:${channel.tenantId}:${conversation.id}`}, 0))) AS lock_result`;
        const latest = await tx.message.findFirst({
          where: {
            tenantId: channel.tenantId,
            conversationId: conversation.id,
          },
          orderBy: { sequence: 'desc' },
          select: { sequence: true },
        });
        const message = await tx.message.create({
          data: {
            tenantId: channel.tenantId,
            conversationId: conversation.id,
            channelAccountId: channel.id,
            authorType: 'CUSTOMER',
            direction: 'INBOUND',
            type: update.voice ? 'VOICE' : 'TEXT',
            text: update.text,
            // ADR 042: the worker downloads and transcribes the note later.
            ...(update.voice
              ? {
                  voiceStatus: 'PENDING' as const,
                  mediaRef: update.voice.fileId,
                  mediaMimeType: update.voice.mimeType,
                  mediaDurationSeconds: update.voice.durationSeconds,
                }
              : update.photo
                ? { richContent: pendingTelegramPhoto(update.photo.fileId) }
                : {}),
            sequence: (latest?.sequence ?? 0) + 1,
            providerChatId: update.chatId,
            providerMessageId: update.messageId,
            detectedLanguage: null,
            detectedScript: null,
            createdAt: update.receivedAt,
          },
          select: { id: true },
        });
        // Every customer who writes is a lead (owner 2026-11-17); opening the
        // bot (/start, maybe with a link code) is not writing.
        if (!isStartCommand(update.text))
          await this.leads.ensureForCustomerMessage(tx, {
            tenantId: channel.tenantId,
            conversationId: conversation.id,
          });

        await tx.inboundEvent.update({
          where: { id: inboundEvent.id },
          data: {
            // OFF messages belong in the Inbox, even if the assistant turns
            // on before this webhook's debounced job starts.
            ...(channel.agentMode === 'OFF'
              ? { status: 'PROCESSED' as const, processedAt: new Date() }
              : {}),
            redactedPayload: {
              providerChatId: update.chatId,
              providerMessageId: update.messageId,
              conversationId: conversation.id,
              messageId: message.id,
            } satisfies Prisma.InputJsonObject,
          },
        });

        await tx.outboxEvent.create({
          data: {
            tenantId: channel.tenantId,
            type: 'telegram.inbound',
            aggregateType: 'conversation',
            aggregateId: conversation.id,
            idempotencyKey: `telegram.inbound:${channel.id}:${update.updateId}`,
            payload: {
              inboundEventId: inboundEvent.id,
              conversationId: conversation.id,
              messageId: message.id,
              agentModeAtIntake: channel.agentMode,
            } satisfies Prisma.InputJsonObject,
          },
        });
        return 'accepted' as const;
      });
      if (outcome === 'accepted') outboxWritten();
      return outcome;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'duplicate';
      }
      throw error;
    }
  }
}
