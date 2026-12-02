import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatLearningService } from '../learning/chat-learning.service.js';
import { z } from 'zod';
import { FacebookOAuthClient } from '../channels/facebook/facebook-oauth.js';
import {
  InstagramApiError,
  InstagramGraphClient,
} from '../channels/instagram/instagram-graph.js';
import {
  OAuthStateLedger,
  OAuthStateLedgerUnavailableError,
} from '../channels/instagram/instagram-oauth-state-ledger.js';
import {
  OAuthStateError,
  STATE_TTL_MS,
} from '../channels/meta/meta-oauth-state.js';
import type { AppEnvironment } from '../config/environment.js';
import type { ChannelAccount } from '../generated/prisma/client.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { releaseDisconnected } from './channel-release.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { PrivilegedDatabase } from '../persistence/privileged-database.js';
import {
  activateChannelAccount,
  channelSlotFree,
  lockChannelActivation,
} from './channel-limit.js';
import {
  ChannelSecretStore,
  SecretsNotConfiguredError,
} from '../secrets/channel-secret-store.js';
import {
  credentialSource,
  enabledBefore,
  policyFrom,
  summarizeChannel,
  type ChannelAccountSummary,
} from './channel-summary.js';
import { SessionGuard, type InboxRequest } from './session.guard.js';

/** What the callback page sends back from Meta's redirect. */
const CompleteBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[^\s#]{1,2048}$/u),
  state: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,2048}$/u),
});

/** Webhook field for Messenger messages (subscribed per Page at enable). */
// ADR 088: Messenger sends echoes only on their own field.
const WEBHOOK_FIELDS = ['messages', 'message_echoes'] as const;
const PAGE_TOKEN_PURPOSE = 'facebook_page_access_token';

const REFUSAL = {
  INVALID_BODY: { status: 400, i18nKey: 'errors.invalidBody' },
  ALREADY_CONNECTED: { status: 409, i18nKey: 'errors.alreadyConnected' },
  NOT_CONNECTED: { status: 409, i18nKey: 'errors.notConnected' },
  SECRETS_NOT_CONFIGURED: {
    status: 503,
    i18nKey: 'errors.secretsNotConfigured',
  },
  WEBHOOK_NOT_CONFIGURED: {
    status: 503,
    i18nKey: 'errors.WEBHOOK_NOT_CONFIGURED',
  },
  FACEBOOK_UNREACHABLE: {
    status: 502,
    i18nKey: 'errors.FACEBOOK_UNREACHABLE',
  },
  FACEBOOK_REJECTED: { status: 502, i18nKey: 'errors.FACEBOOK_REJECTED' },
  RATE_LIMITED: { status: 429, i18nKey: 'errors.rateLimited' },
  OAUTH_NOT_CONFIGURED: {
    status: 503,
    i18nKey: 'errors.OAUTH_NOT_CONFIGURED',
  },
  OAUTH_STATE_INVALID: {
    status: 400,
    i18nKey: 'errors.OAUTH_STATE_INVALID',
  },
  OAUTH_UNAVAILABLE: { status: 503, i18nKey: 'errors.OAUTH_UNAVAILABLE' },
  NO_FACEBOOK_PAGE: { status: 400, i18nKey: 'errors.NO_FACEBOOK_PAGE' },
  SEVERAL_FACEBOOK_PAGES: {
    status: 400,
    i18nKey: 'errors.SEVERAL_FACEBOOK_PAGES',
  },
  // The plan's maxChannelAccounts is reached (ADR 047).
  CHANNEL_LIMIT: { status: 409, i18nKey: 'errors.CHANNEL_LIMIT' },
} as const;

function refuse(code: keyof typeof REFUSAL): HttpException {
  const spec = REFUSAL[code];
  return new HttpException(
    { code, message: code, i18nKey: spec.i18nKey },
    spec.status,
  );
}

/**
 * Connecting a Facebook Page for Messenger from the web API (ADR 040 slice
 * 2). OWNER/ADMIN only, at most 10 calls a minute per operator, every change
 * audited without any secret. `oauth/start` → Facebook Login for Business →
 * the web callback page → `oauth/complete`, which stores the Page access
 * token encrypted (`facebook_page_access_token`). A new Page starts DISABLED
 * with the assistant OFF; enable subscribes it to message and echo events.
 */
@Controller('api/v1/channels/facebook')
@UseGuards(SessionGuard)
export class FacebookConnectController {
  private readonly calls = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
    private readonly secrets: ChannelSecretStore,
    private readonly graph: InstagramGraphClient,
    private readonly oauth: FacebookOAuthClient,
    private readonly ledger: OAuthStateLedger,
    // Optional only so specs can build it by hand; Nest always provides it.
    @Optional() privileged?: PrivilegedDatabase,
    @Optional() private readonly learning?: ChatLearningService,
  ) {
    this.crossTenant = privileged?.db ?? prisma;
  }

  /**
   * RLS plan S9: whether another tenant already connected this Page is a
   * lookup across tenants (the main pool sees only the caller's rows).
   */
  private readonly crossTenant: PrismaClient;

  private manager(request: InboxRequest): {
    tenantId: string;
    operatorId: string;
    sessionId: string;
  } {
    const principal = request.principal!;
    if (principal.role !== 'OWNER' && principal.role !== 'ADMIN')
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Not allowed',
        i18nKey: 'errors.forbidden',
      });
    return {
      tenantId: principal.tenantId,
      operatorId: principal.operatorId,
      sessionId: principal.sessionId,
    };
  }

  private admit(request: InboxRequest): {
    tenantId: string;
    operatorId: string;
    sessionId: string;
  } {
    const who = this.manager(request);
    const now = Date.now();
    const recent = (this.calls.get(who.operatorId) ?? []).filter(
      (at) => now - at < 60_000,
    );
    if (recent.length >= 10) throw refuse('RATE_LIMITED');
    recent.push(now);
    this.calls.set(who.operatorId, recent);
    return who;
  }

  private async account(tenantId: string, id: string): Promise<ChannelAccount> {
    const account = await this.prisma.channelAccount.findFirst({
      where: { id, tenantId, channelType: 'facebook' },
    });
    if (!account)
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Not found',
        i18nKey: 'errors.notFound',
      });
    return account;
  }

  private async meta<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof InstagramApiError)
        throw refuse(
          error.retryable ? 'FACEBOOK_UNREACHABLE' : 'FACEBOOK_REJECTED',
        );
      throw error;
    }
  }

  private async audit(
    who: { tenantId: string; operatorId: string },
    action: string,
    id: string,
    summary: Record<string, string | boolean | null> = {},
    db: Pick<PrismaClient, 'auditEvent'> = this.prisma,
  ): Promise<void> {
    await db.auditEvent.create({
      data: {
        tenantId: who.tenantId,
        actorType: 'OPERATOR',
        actorId: who.operatorId,
        action,
        entityType: 'channel_account',
        entityId: id,
        safeInputSummary: summary,
      },
    });
  }

  private async summary(
    tenantId: string,
    id: string,
  ): Promise<ChannelAccountSummary> {
    const [row, saved, enabled] = await Promise.all([
      this.prisma.channelAccount.findFirstOrThrow({ where: { id, tenantId } }),
      this.prisma.channelSecret.findMany({
        where: { tenantId, channelAccountId: id },
        select: { purpose: true },
      }),
      enabledBefore(this.prisma, tenantId, [id]),
    ]);
    return summarizeChannel(
      row,
      policyFrom(this.config),
      credentialSource(row, new Set(saved.map((s) => s.purpose)), this.config),
      this.config.get('PUBLIC_BASE_URL', { infer: true }),
      enabled.has(id),
    );
  }

  /** Whether "Continue with Facebook" can work on this server. */
  @Get('oauth')
  setup(@Req() request: InboxRequest): { oauth: boolean } {
    this.manager(request);
    return { oauth: this.oauth.configured };
  }

  @Post('oauth/start')
  start(@Req() request: InboxRequest): { url: string } {
    const who = this.admit(request);
    if (!this.oauth.configured) throw refuse('OAUTH_NOT_CONFIGURED');
    return { url: this.oauth.authorizeUrl(this.oauth.state(who)) };
  }

  /**
   * The state is checked (sealed, this tenant, operator and session, not
   * expired) and spent once before Meta is called; a callback from another
   * session never spends it.
   */
  @Post('oauth/complete')
  async complete(
    @Req() request: InboxRequest,
    @Body() body: unknown,
  ): Promise<ChannelAccountSummary> {
    const who = this.admit(request);
    if (!this.oauth.configured) throw refuse('OAUTH_NOT_CONFIGURED');
    if (!this.secrets.configured) throw refuse('SECRETS_NOT_CONFIGURED');
    const parsed = CompleteBody.safeParse(body);
    if (!parsed.success) throw refuse('INVALID_BODY');
    try {
      this.oauth.checkState(parsed.data.state, who);
    } catch (error) {
      if (error instanceof OAuthStateError) throw refuse('OAUTH_STATE_INVALID');
      throw error;
    }
    let first: boolean;
    try {
      first = await this.ledger.consume(parsed.data.state, STATE_TTL_MS);
    } catch (error) {
      if (error instanceof OAuthStateLedgerUnavailableError)
        throw refuse('OAUTH_UNAVAILABLE');
      throw error;
    }
    if (!first) throw refuse('OAUTH_STATE_INVALID');
    const pages = await this.meta(() => this.oauth.exchange(parsed.data.code));
    // The person picks the Page in Meta's dialog; tezda never guesses.
    if (pages.length === 0) throw refuse('NO_FACEBOOK_PAGE');
    if (pages.length > 1) throw refuse('SEVERAL_FACEBOOK_PAGES');
    const page = pages[0]!;

    const find = (): Promise<{
      id: string;
      tenantId: string;
      status: string;
    } | null> =>
      this.crossTenant.channelAccount.findUnique({
        where: {
          channelType_externalAccountId: {
            channelType: 'facebook',
            externalAccountId: page.pageId,
          },
        },
        select: { id: true, tenantId: true, status: true },
      });
    // AUD-04: the row, its token and the audit entry commit together.
    const write = async (
      found: { id: string; tenantId: string; status: string } | null,
    ): Promise<string> => {
      let existing: { id: string } | null = found;
      if (found && found.tenantId !== who.tenantId) {
        // A Page another workspace disconnected is released to this one;
        // one still connected there is refused without saying whose.
        if (
          !(await releaseDisconnected(this.crossTenant, found, [
            PAGE_TOKEN_PURPOSE,
          ]))
        )
          throw refuse('ALREADY_CONNECTED');
        existing = null;
      }
      return this.prisma.$transaction(async (tx) => {
        const row = existing
          ? await tx.channelAccount.update({
              where: { id: existing.id, tenantId: who.tenantId },
              data: { displayName: page.name },
              select: { id: true },
            })
          : await tx.channelAccount.create({
              data: {
                tenantId: who.tenantId,
                channelType: 'facebook',
                externalAccountId: page.pageId,
                displayName: page.name,
                status: 'DISABLED',
              },
              select: { id: true },
            });
        await this.secrets.put(
          { tenantId: who.tenantId, channelAccountId: row.id },
          PAGE_TOKEN_PURPOSE,
          page.pageToken,
          tx,
        );
        await this.audit(
          who,
          existing
            ? 'channel.facebook_reconnected'
            : 'channel.facebook_connected',
          row.id,
          { pageId: page.pageId },
          tx,
        );
        return row.id;
      });
    };
    let id: string;
    try {
      id = await write(await find());
    } catch (error) {
      // A parallel connect of the same Page created the row first: once
      // more, this one is its reconnect (or another tenant's Page).
      if ((error as { code?: unknown } | null)?.code !== 'P2002') throw error;
      id = await write(await find());
    }
    // ADR 104: with consent already given, the chat scan starts by itself.
    await this.learning?.onConnected(who.tenantId, id);
    return this.summary(who.tenantId, id);
  }

  /** Subscribes the Page to Messenger events, then activates it. */
  @Post(':id/enable')
  async enable(
    @Req() request: InboxRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ChannelAccountSummary> {
    const who = this.admit(request);
    const account = await this.account(who.tenantId, id);
    const owner = { tenantId: who.tenantId, channelAccountId: id };
    // Checked again under a lock when activating; this one avoids a Meta
    // call that would be refused anyway.
    if (!(await channelSlotFree(this.prisma, who.tenantId, id)))
      throw refuse('CHANNEL_LIMIT');
    if (
      !this.config.get('INSTAGRAM_APP_SECRET', { infer: true }) ||
      !this.config.get('INSTAGRAM_VERIFY_TOKEN', { infer: true })
    )
      throw refuse('WEBHOOK_NOT_CONFIGURED');
    let token: string | undefined;
    try {
      token = await this.secrets.get(owner, PAGE_TOKEN_PURPOSE);
    } catch (error) {
      if (error instanceof SecretsNotConfiguredError)
        throw refuse('SECRETS_NOT_CONFIGURED');
      token = undefined;
    }
    if (!token) throw refuse('NOT_CONNECTED');
    const pageToken = token;
    await this.meta(() =>
      this.graph.subscribeMessengerPage(
        account.externalAccountId,
        pageToken,
        WEBHOOK_FIELDS,
      ),
    );
    const activated = await activateChannelAccount(
      this.prisma,
      who.tenantId,
      id,
      async (tx) => {
        // A disconnect can finish while the Meta subscription is in flight.
        const saved = await tx.channelSecret.count({
          where: { ...owner, purpose: PAGE_TOKEN_PURPOSE },
        });
        if (!saved) throw refuse('NOT_CONNECTED');
      },
      // The switch and its audit event commit together.
      (tx) =>
        this.audit(
          who,
          'channel.facebook_enabled',
          id,
          { fields: WEBHOOK_FIELDS.join(',') },
          tx,
        ),
    );
    if (!activated) throw refuse('CHANNEL_LIMIT');
    return this.summary(who.tenantId, id);
  }

  /** Stops processing: DISABLED and the assistant OFF. */
  @Post(':id/disable')
  async disable(
    @Req() request: InboxRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ChannelAccountSummary> {
    const who = this.admit(request);
    await this.account(who.tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.channelAccount.updateMany({
        where: { id, tenantId: who.tenantId },
        data: { status: 'DISABLED', agentMode: 'OFF' },
      });
      await this.audit(who, 'channel.facebook_disabled', id, {}, tx);
    });
    return this.summary(who.tenantId, id);
  }

  /** Removes the local token and keeps the Page account for inbox history. */
  @Delete(':id')
  @HttpCode(204)
  async disconnect(
    @Req() request: InboxRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    const who = this.admit(request);
    await this.account(who.tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await lockChannelActivation(tx, who.tenantId);
      await tx.channelAccount.updateMany({
        where: { id, tenantId: who.tenantId },
        data: { status: 'DISABLED', agentMode: 'OFF' },
      });
      await this.secrets.delete(
        { tenantId: who.tenantId, channelAccountId: id },
        PAGE_TOKEN_PURPOSE,
        tx,
      );
      await this.audit(who, 'channel.facebook_disconnected', id, {}, tx);
    });
  }
}
