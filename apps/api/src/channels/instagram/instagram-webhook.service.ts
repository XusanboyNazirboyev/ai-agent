import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { LeadService } from '../../leads/lead.service.js';
import { PrivilegedDatabase } from '../../persistence/privileged-database.js';
import { runWithTenant } from '../../persistence/tenant-context.js';
import {
  inboundEventExpiresAt,
  parseRetentionSettings,
} from '../../retention/retention-settings.js';
import { metaInboundKey, storedMetaId } from '../meta/meta-event-key.js';
import { parseCarouselPayload, readCarousel } from './instagram-carousel.js';
import { storyReplyContent } from './instagram-story.js';
import { pendingInstagramVideo } from './instagram-video.js';
import { upsertContactWithPerson } from '../../persons/ensure-contact.js';
import {
  META_ECHO_EVENT,
  META_ECHO_SETTLE_MS,
} from '../meta/meta-echo.service.js';
import type {
  NormalizedMetaEcho,
  NormalizedInstagramComment,
  NormalizedInstagramPostback,
  NormalizedInstagramText,
  NormalizedInstagramVoice,
} from './instagram-normalizer.js';

/** How many recent carousels a tap is matched against. */
const RECENT_CAROUSELS = 20;

const EXTERNAL_ID = /^[0-9]{1,100}$/u;

export type InstagramAcceptance =
  'accepted' | 'duplicate' | 'ignored' | 'unavailable';

/** Meta channels that share this durable intake (Instagram, Messenger). */
export type MetaChannelType = 'instagram' | 'facebook';

@Injectable()
export class InstagramWebhookService {
  /** Finds the tenant a webhook is for, across tenants (RLS plan S5). */
  private readonly router: PrismaClient;
  private readonly leads: LeadService;

  constructor(
    private readonly prisma: PrismaService,
    // Optional only so specs can build the service by hand; Nest always
    // provides it, next to PrismaService, from PersistenceModule.
    @Optional() privileged?: PrivilegedDatabase,
    @Optional() leads?: LeadService,
  ) {
    this.router = privileged?.db ?? prisma;
    this.leads = leads ?? new LeadService(prisma);
  }

  /**
   * The tenant that owns a Meta account. A webhook names the account, not
   * the tenant, so this one lookup spans tenants; the intake then runs under
   * the tenant it returns. Status checks stay in the intake.
   */
  private async routeTenant(
    channelType: MetaChannelType,
    accountId: string,
  ): Promise<string | null> {
    const row = await this.router.channelAccount.findUnique({
      where: {
        channelType_externalAccountId: {
          channelType,
          externalAccountId: accountId,
        },
      },
      select: { tenantId: true },
    });
    return row?.tenantId ?? null;
  }

  async accept(
    event: NormalizedInstagramText | NormalizedInstagramVoice,
    channelType: MetaChannelType = 'instagram',
  ): Promise<InstagramAcceptance> {
    if (
      !EXTERNAL_ID.test(event.accountId) ||
      !EXTERNAL_ID.test(event.customerId)
    ) {
      throw new ServiceUnavailableException(
        channelType === 'facebook'
          ? 'Facebook Page is unavailable'
          : 'Instagram account is unavailable',
      );
    }

    const tenantId = await this.routeTenant(channelType, event.accountId);
    if (!tenantId) return 'unavailable';
    return runWithTenant(tenantId, () =>
      this.acceptOwned(event, channelType, tenantId),
    );
  }

  private async acceptOwned(
    event: NormalizedInstagramText | NormalizedInstagramVoice,
    channelType: MetaChannelType,
    tenantId: string,
  ): Promise<InstagramAcceptance> {
    const storedId = storedMetaId(event.messageId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const channel = await tx.channelAccount.findFirst({
          where: {
            tenantId,
            channelType,
            externalAccountId: event.accountId,
            ...(channelType === 'instagram' ? { status: 'ACTIVE' } : {}),
            tenant: { status: 'ACTIVE' },
          },
          select: {
            id: true,
            tenantId: true,
            status: true,
            tenant: { select: { retentionSettings: true } },
          },
        });
        if (!channel) return 'unavailable';
        // Meta can still deliver for a Page after the operator turns it off.
        if (channelType === 'facebook' && channel.status === 'DISABLED')
          return 'ignored';

        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`${channelType}-rate:${channel.id}`}, 0))) AS lock_result`;

        const duplicate = await tx.inboundEvent.findUnique({
          where: {
            tenantId_channelAccountId_providerEventId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              providerEventId: storedId,
            },
          },
          select: { id: true },
        });
        if (duplicate) return 'duplicate';

        const inboundEvent = await tx.inboundEvent.create({
          data: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            providerEventId: storedId,
            receivedAt: event.receivedAt,
            expiresAt: inboundEventExpiresAt(
              parseRetentionSettings(channel.tenant.retentionSettings),
              event.receivedAt,
            ),
            redactedPayload: {
              providerAccountId: event.accountId,
              providerUserId: event.customerId,
            } satisfies Prisma.InputJsonObject,
          },
        });

        const contact = await upsertContactWithPerson(tx, {
          tenantId: channel.tenantId,
          channelAccountId: channel.id,
          providerUserId: event.customerId,
        });

        const conversation = await tx.conversation.upsert({
          where: {
            tenantId_channelAccountId_providerChatId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              providerChatId: event.customerId,
            },
          },
          create: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            contactId: contact.id,
            providerChatId: event.customerId,
            lastInboundAt: event.receivedAt,
          },
          update: {
            contactId: contact.id,
            lastInboundAt: event.receivedAt,
          },
          select: { id: true },
        });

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
            ...(event.kind === 'voice'
              ? {
                  // ADR 042: the audio is fetched from this URL by the worker
                  // (never at intake, never from a stored, long-lived link).
                  type: 'VOICE' as const,
                  text: '',
                  voiceStatus: 'PENDING' as const,
                  mediaRef: event.url,
                }
              : {
                  type: 'TEXT' as const,
                  text: event.text,
                  ...(event.video
                    ? { richContent: pendingInstagramVideo(event.video) }
                    : event.image
                      ? {
                          richContent: pendingInstagramVideo(
                            event.image,
                            'image',
                          ),
                        }
                      : event.story
                        ? { richContent: storyReplyContent(event.story) }
                        : {}),
                }),
            sequence: (latest?.sequence ?? 0) + 1,
            providerChatId: event.customerId,
            providerMessageId: storedId,
            createdAt: event.receivedAt,
          },
          select: { id: true, sequence: true },
        });
        // Every customer who writes a direct message is a lead (owner
        // 2026-11-17). Public comments are not (praise and emoji would
        // fill the sales funnel).
        await this.leads.ensureForCustomerMessage(tx, {
          tenantId: channel.tenantId,
          conversationId: conversation.id,
        });

        await tx.inboundEvent.update({
          where: { id: inboundEvent.id },
          data: {
            redactedPayload: {
              providerAccountId: event.accountId,
              providerUserId: event.customerId,
              conversationId: conversation.id,
              messageId: message.id,
              providerMessageId: storedId,
              // Batch order (inbound-batch.ts): Meta's mid is opaque, our
              // per-conversation sequence is assigned under the lock above.
              orderKey: String(message.sequence),
            } satisfies Prisma.InputJsonObject,
          },
        });

        // Durable hand-off to the queue processor (telegram-processor.ts).
        await tx.outboxEvent.create({
          data: {
            tenantId: channel.tenantId,
            type: `${channelType}.inbound`,
            aggregateType: 'conversation',
            aggregateId: conversation.id,
            idempotencyKey: metaInboundKey(
              channelType,
              channel.id,
              event.messageId,
            ),

            payload: {
              inboundEventId: inboundEvent.id,
              conversationId: conversation.id,
              messageId: message.id,
            } satisfies Prisma.InputJsonObject,
          },
        });

        return 'accepted';
      });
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

  /**
   * ADR 088: an echo is decided by the worker after META_ECHO_SETTLE_MS, so
   * the send that produced it has recorded its id by then. Nothing is
   * stored about the conversation here.
   */
  async acceptEcho(
    event: NormalizedMetaEcho,
    channelType: MetaChannelType,
  ): Promise<'accepted' | 'duplicate' | 'ignored'> {
    if (
      !EXTERNAL_ID.test(event.accountId) ||
      !EXTERNAL_ID.test(event.customerId)
    )
      return 'ignored';
    const tenantId = await this.routeTenant(channelType, event.accountId);
    if (!tenantId) return 'ignored';
    return runWithTenant(tenantId, async () => {
      const channel = await this.prisma.channelAccount.findFirst({
        where: {
          tenantId,
          channelType,
          externalAccountId: event.accountId,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      if (!channel) return 'ignored';
      try {
        await this.prisma.outboxEvent.create({
          data: {
            tenantId,
            type: META_ECHO_EVENT,
            aggregateType: 'channel_account',
            aggregateId: channel.id,
            idempotencyKey: metaInboundKey(
              `${channelType}.echo`,
              channel.id,
              event.messageId,
            ),
            availableAt: new Date(Date.now() + META_ECHO_SETTLE_MS),
            payload: {
              channelAccountId: channel.id,
              customerId: event.customerId,
              mid: event.messageId,
              text: event.text,
            } satisfies Prisma.InputJsonObject,
          },
        });
        return 'accepted';
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
          return 'duplicate';
        throw error;
      }
    });
  }

  /**
   * ADR 044: a carousel tap becomes an ordinary inbound text message. The
   * payload is untrusted: it counts only when it names an item of a carousel
   * we sent in this customer's conversation (tenant- and conversation-
   * scoped, from our own stored spec). The text is rebuilt from that spec
   * ("<button label>: <item title>", both code-rendered from facts), so
   * nothing from the tap reaches the agent except the matched item. Any
   * other tap is ignored. Dedupe is the postback `mid`, like a message.
   */
  async acceptPostback(
    event: NormalizedInstagramPostback,
  ): Promise<InstagramAcceptance | 'ignored'> {
    const itemId = parseCarouselPayload(event.payload);
    if (
      !itemId ||
      !EXTERNAL_ID.test(event.accountId) ||
      !EXTERNAL_ID.test(event.customerId)
    )
      return 'ignored';
    const tenantId = await this.routeTenant('instagram', event.accountId);
    if (!tenantId) return 'unavailable';
    return runWithTenant(tenantId, () =>
      this.postbackOwned(event, itemId, tenantId),
    );
  }

  private async postbackOwned(
    event: NormalizedInstagramPostback,
    itemId: string,
    tenantId: string,
  ): Promise<InstagramAcceptance | 'ignored'> {
    const channel = await this.prisma.channelAccount.findFirst({
      where: {
        tenantId,
        channelType: 'instagram',
        externalAccountId: event.accountId,
        status: 'ACTIVE',
        tenant: { status: 'ACTIVE' },
      },
      select: { id: true, tenantId: true },
    });
    if (!channel) return 'unavailable';
    const conversation = await this.prisma.conversation.findFirst({
      where: {
        tenantId: channel.tenantId,
        channelAccountId: channel.id,
        providerChatId: event.customerId,
      },
      select: { id: true },
    });
    if (!conversation) return 'ignored';
    const sent = await this.prisma.message.findMany({
      where: {
        tenantId: channel.tenantId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        richContent: { not: Prisma.DbNull },
      },
      orderBy: { sequence: 'desc' },
      take: RECENT_CAROUSELS,
      select: { richContent: true },
    });
    for (const row of sent) {
      const spec = readCarousel(row.richContent);
      const item = spec?.items.find((candidate) => candidate.id === itemId);
      if (spec && item)
        return this.accept({
          kind: 'text',
          messageId: event.messageId,
          accountId: event.accountId,
          customerId: event.customerId,
          text: `${spec.label}: ${item.title}`,
          receivedAt: event.receivedAt,
        });
    }
    return 'ignored';
  }

  /**
   * ADR 043: a top-level comment enters the commenter's DM conversation as an
   * inbound COMMENT message (its text is untrusted customer text) and runs
   * through the same agent pipeline. It never opens the 24-hour messaging
   * window (`lastInboundAt` is left alone): the only allowed answer is one
   * private reply to the comment, sent by the processor. Comment ids that
   * are not plain digits are not accepted.
   */
  async acceptComment(
    event: NormalizedInstagramComment,
  ): Promise<InstagramAcceptance | 'ignored'> {
    if (
      !EXTERNAL_ID.test(event.accountId) ||
      !EXTERNAL_ID.test(event.fromId) ||
      !EXTERNAL_ID.test(event.commentId)
    ) {
      return 'ignored';
    }
    const tenantId = await this.routeTenant('instagram', event.accountId);
    if (!tenantId) return 'unavailable';
    return runWithTenant(tenantId, () => this.commentOwned(event, tenantId));
  }

  private async commentOwned(
    event: NormalizedInstagramComment,
    tenantId: string,
  ): Promise<InstagramAcceptance | 'ignored'> {
    const mediaId =
      event.mediaId && EXTERNAL_ID.test(event.mediaId) ? event.mediaId : null;
    const providerKey = `comment:${event.commentId}`;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const channel = await tx.channelAccount.findFirst({
          where: {
            tenantId,
            channelType: 'instagram',
            externalAccountId: event.accountId,
            status: 'ACTIVE',
            tenant: { status: 'ACTIVE' },
          },
          select: {
            id: true,
            tenantId: true,
            commentReplies: true,
            commentKeywords: true,
            tenant: { select: { retentionSettings: true } },
          },
        });
        if (!channel) return 'unavailable';
        // Owner 2026-11-24: only accounts that turned comment replies on, and
        // only comments with one of their words when they set any.
        if (!commentWanted(channel, event.text)) return 'ignored';

        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`instagram-rate:${channel.id}`}, 0))) AS lock_result`;

        const duplicate = await tx.instagramComment.findUnique({
          where: {
            tenantId_channelAccountId_commentId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              commentId: event.commentId,
            },
          },
          select: { id: true },
        });
        if (duplicate) return 'duplicate';

        const inboundEvent = await tx.inboundEvent.create({
          data: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            providerEventId: providerKey,
            receivedAt: event.receivedAt,
            expiresAt: inboundEventExpiresAt(
              parseRetentionSettings(channel.tenant.retentionSettings),
              event.receivedAt,
            ),
            redactedPayload: {
              providerAccountId: event.accountId,
              providerUserId: event.fromId,
            } satisfies Prisma.InputJsonObject,
          },
        });

        const contact = await upsertContactWithPerson(tx, {
          tenantId: channel.tenantId,
          channelAccountId: channel.id,
          providerUserId: event.fromId,
        });

        const conversation = await tx.conversation.upsert({
          where: {
            tenantId_channelAccountId_providerChatId: {
              tenantId: channel.tenantId,
              channelAccountId: channel.id,
              providerChatId: event.fromId,
            },
          },
          create: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            contactId: contact.id,
            providerChatId: event.fromId,
          },
          update: { contactId: contact.id },
          select: { id: true },
        });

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
            type: 'COMMENT',
            text: event.text,
            ...(mediaId &&
            (event.mediaProductType === 'REELS' ||
              event.mediaProductType === 'FEED')
              ? { richContent: pendingInstagramVideo({ mediaId }) }
              : {}),
            sequence: (latest?.sequence ?? 0) + 1,
            providerChatId: event.fromId,
            providerMessageId: providerKey,
            createdAt: event.receivedAt,
          },
          select: { id: true, sequence: true },
        });

        await tx.instagramComment.create({
          data: {
            tenantId: channel.tenantId,
            channelAccountId: channel.id,
            conversationId: conversation.id,
            messageId: message.id,
            commentId: event.commentId,
            mediaId,
            mediaProductType: event.mediaProductType,
            commentedAt: event.receivedAt,
          },
        });

        await tx.inboundEvent.update({
          where: { id: inboundEvent.id },
          data: {
            redactedPayload: {
              providerAccountId: event.accountId,
              providerUserId: event.fromId,
              conversationId: conversation.id,
              messageId: message.id,
              providerMessageId: providerKey,
              orderKey: String(message.sequence),
            } satisfies Prisma.InputJsonObject,
          },
        });

        await tx.outboxEvent.create({
          data: {
            tenantId: channel.tenantId,
            type: 'instagram.inbound',
            aggregateType: 'conversation',
            aggregateId: conversation.id,
            idempotencyKey: metaInboundKey(
              'instagram',
              channel.id,
              providerKey,
            ),
            payload: {
              inboundEventId: inboundEvent.id,
              conversationId: conversation.id,
              messageId: message.id,
            } satisfies Prisma.InputJsonObject,
          },
        });

        return 'accepted';
      });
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

/** Whether a comment gets the comment-reply flow (case-insensitive words). */
export function commentWanted(
  account: { commentReplies: boolean; commentKeywords: readonly string[] },
  text: string,
): boolean {
  if (!account.commentReplies) return false;
  if (account.commentKeywords.length === 0) return true;
  const lower = text.toLocaleLowerCase();
  return account.commentKeywords.some((word) =>
    lower.includes(word.toLocaleLowerCase()),
  );
}
