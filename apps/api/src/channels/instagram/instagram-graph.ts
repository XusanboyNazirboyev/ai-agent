import { Inject, Injectable, Optional } from '@nestjs/common';
import { MetaSentLedger } from '../meta/meta-sent-ledger.js';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '../../config/environment.js';

/**
 * Instagram API with Instagram Login (official Meta docs, read 2026-11-02):
 * - Messaging API, https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api:
 *   `POST https://graph.instagram.com/v26.0/<IG_ID>/messages`,
 *   `Authorization: Bearer <INSTAGRAM_USER_ACCESS_TOKEN>`, body
 *   `{"recipient":{"id":"<IGSID>"},"message":{"text":"..."}}`, response
 *   `{"recipient_id","message_id"}`; text "must be UTF-8 and be a 1000 bytes
 *   or less"; a reply only after the user messaged the account.
 * - Get started, https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started:
 *   `GET /me?fields=user_id,username&access_token=...`; `user_id` "is value
 *   of the `id` field received in webhook notifications for this account".
 * - Webhooks setup, https://developers.facebook.com/documentation/instagram-platform/webhooks/setup.md:
 *   `POST /<INSTAGRAM_ACCOUNT_ID>/subscribed_apps?subscribed_fields=...&access_token=...`
 *   returns `{"success": true}`; the app must be Live for app users.
 * - Error handling, https://developers.facebook.com/docs/graph-api/guides/error-handling:
 *   `{"error":{"message","type","code","error_subcode","fbtrace_id"}}`;
 *   codes 1, 2, 4, 17, 341 and 368 are temporary ("wait and retry"), 102 and
 *   190 need a new access token, 10 and 200-299 are missing permissions.
 *   613 is the Send API rate limit (Messenger send-messages page, read
 *   2026-10-28). Rate-limit numbers are not stated on these pages.
 * Instagram API with Unified login (ADR 031 amendment 2026-11-05; official
 * Meta docs read 2026-11-05), with a Business Integration System User token:
 * - webhooks setup, https://developers.facebook.com/documentation/instagram-platform/webhooks/setup.md:
 *   "send a `POST` request to the Instagram professional account's
 *   `/subscribed_apps` edge on `graph.facebook.com`",
 *   `https://graph.facebook.com/v27.0/<INSTAGRAM_ACCOUNT_ID>/subscribed_apps`
 *   with `subscribed_fields` and `access_token` as form data, answer
 *   `{"success": true}`; Instagram User tokens and graph.instagram.com "do not
 *   work" there; payloads are signed with the app's App Secret;
 * - .../instagram-api-with-unified-login/authentication and /migration:
 *   requests go to `graph.facebook.com/v27.0/<INSTAGRAM_ACCOUNT_ID>`.
 * Inferred, not stated on any page read: sending is
 * `POST graph.facebook.com/v27.0/<INSTAGRAM_ACCOUNT_ID>/messages` with the
 * same body as the Instagram Login Send API (recipient IGSID, text at most
 * 1,000 bytes); verify on the first live send.
 * Customer text and Meta error text are never put into an error message.
 */
export const INSTAGRAM_GRAPH_BASE_URL = 'https://graph.instagram.com/v26.0';
export const FACEBOOK_GRAPH_BASE_URL = 'https://graph.facebook.com/v27.0';

/** Numeric Instagram ids (account and Instagram-scoped user ids). */
export const INSTAGRAM_ID = /^[0-9]{1,100}$/u;

export type InstagramErrorKind =
  'rate_limited' | 'temporary' | 'token' | 'permission' | 'rejected';

export class InstagramApiError extends Error {
  constructor(
    readonly kind: InstagramErrorKind,
    readonly code: number | null,
    readonly httpStatus: number,
    /** Meta's usage headers (percentages, seconds to regain access); no customer data. */
    readonly usage?: string,
  ) {
    super(`Instagram API error (${kind}, code ${code ?? 'none'})`);
    this.name = 'InstagramApiError';
  }

  /** Retrying later may succeed; anything else needs a person or a new token. */
  get retryable(): boolean {
    return this.kind === 'rate_limited' || this.kind === 'temporary';
  }
}

/** A timeout or lost response after the request left: Meta may have sent it. */
export class InstagramAmbiguousSendError extends Error {
  constructor() {
    super('Instagram send outcome is ambiguous');
    this.name = 'InstagramAmbiguousSendError';
  }
}

export function classifyInstagramError(
  code: number | null,
  httpStatus: number,
): InstagramErrorKind {
  if (code !== null) {
    if ([4, 17, 341, 613].includes(code)) return 'rate_limited';
    if ([1, 2, 368].includes(code)) return 'temporary';
    if (code === 102 || code === 190) return 'token';
    if (code === 10 || (code >= 200 && code <= 299)) return 'permission';
  }
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus >= 500) return 'temporary';
  return 'rejected';
}

/** One connected account to read history from (ADR 104). */
export interface ConversationsTarget {
  readonly platform: 'instagram' | 'messenger';
  /** IG user id, or Facebook Page id. */
  readonly accountId: string;
  readonly token: string;
  /**
   * A Unified-login token: Instagram reads go to graph.facebook.com (Meta's
   * "Migrate to the Instagram API with Unified Login": List conversations
   * `GET graph.facebook.com/{ig-user-id}/conversations`, read 2026-12-02).
   */
  readonly unified?: boolean;
}

export type InstagramFetch = typeof fetch;
export const INSTAGRAM_FETCH = Symbol('INSTAGRAM_FETCH');

const TIMEOUT_MS = 10_000;

function errorOf(
  body: unknown,
  httpStatus: number,
  headers?: Headers,
): InstagramApiError {
  const raw =
    body && typeof body === 'object' && 'error' in body
      ? (body as { error?: { code?: unknown } }).error?.code
      : undefined;
  const code = typeof raw === 'number' && Number.isInteger(raw) ? raw : null;
  const kind = classifyInstagramError(code, httpStatus);
  // https://developers.facebook.com/docs/graph-api/overview/rate-limiting (read 2026-12-07)
  const usage =
    kind === 'rate_limited' && headers
      ? ['x-app-usage', 'x-business-use-case-usage']
          .map((name) => headers.get(name))
          .filter((v): v is string => !!v)
          .join(' ')
          .slice(0, 400) || undefined
      : undefined;
  return new InstagramApiError(kind, code, httpStatus, usage);
}

function checkText(text: string): void {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes === 0 || bytes > 1_000)
    throw new RangeError('Instagram text must be 1 to 1000 bytes');
}

function requireId(value: string, what: string): string {
  if (!INSTAGRAM_ID.test(value)) throw new RangeError(`Invalid ${what}`);
  return value;
}

/**
 * Conversation and message ids are opaque strings, not numbers (official
 * sample message id "aWdGGiblWZ...", developers.facebook.com/docs/
 * instagram-platform/instagram-api-with-instagram-login/conversations-api,
 * read 2026-12-07). Only id characters pass, never a path or query.
 */
const GRAPH_OPAQUE_ID = /^[A-Za-z0-9_\-=.:]{1,512}$/u;
function requireOpaqueId(value: string, what: string): string {
  if (!GRAPH_OPAQUE_ID.test(value) || /^\.+$/u.test(value))
    throw new RangeError(`Invalid ${what}`);
  return encodeURIComponent(value);
}

/**
 * Conversations API: "Your app can make 2 calls per second per Instagram
 * professional account" (developers.facebook.com/docs/graph-api/overview/
 * rate-limiting, read 2026-12-07). 600 ms between calls keeps a margin.
 */
export const CONVERSATIONS_CALL_INTERVAL_MS = 600;

@Injectable()
export class InstagramGraphClient {
  /** Spacing of Conversations API calls per account (tests set 0). */
  conversationsIntervalMs = CONVERSATIONS_CALL_INTERVAL_MS;
  private readonly nextConversationsCall = new Map<string, number>();
  private readonly request: InstagramFetch;
  private readonly base: string;
  private readonly facebookBase: string;

  constructor(
    @Optional() @Inject(INSTAGRAM_FETCH) request?: InstagramFetch,
    @Optional() config?: ConfigService<AppEnvironment, true>,
    // ADR 088: every DM id we send, so an app-sent echo can be told apart.
    @Optional() private readonly sent?: MetaSentLedger,
  ) {
    this.request = request ?? fetch;
    // INSTAGRAM_API_BASE_URL exists for tests with a fake Meta server and is
    // refused in production by the environment schema.
    this.base = (
      config?.get('INSTAGRAM_API_BASE_URL', { infer: true }) ??
      INSTAGRAM_GRAPH_BASE_URL
    ).replace(/\/+$/u, '');
    this.facebookBase = (
      config?.get('INSTAGRAM_API_BASE_URL', { infer: true }) ??
      FACEBOOK_GRAPH_BASE_URL
    ).replace(/\/+$/u, '');
  }

  /** Waits for the account's next Conversations API slot (one process). */
  private async paced(accountId: string): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextConversationsCall.get(accountId) ?? 0);
    this.nextConversationsCall.set(
      accountId,
      at + this.conversationsIntervalMs,
    );
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }

  /** Reads JSON; a network failure here never sent anything, so it is temporary. */
  private async call(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    let body: unknown;
    try {
      response = await this.request(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.json().catch(() => undefined);
    } catch {
      throw new InstagramApiError('temporary', null, 0);
    }
    if (!response.ok || (body && typeof body === 'object' && 'error' in body))
      throw errorOf(body, response.status, response.headers);
    return body;
  }

  /**
   * Read media from the connected account with its own Unified Login token.
   * `media_url` is omitted for some videos (for example copyrighted audio).
   * https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/v21.0/
   * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication.md
   * Read 2026-11-26. The Unified Login token path needs a live check.
   */
  async unifiedVideoUrl(
    token: string,
    mediaId: string,
  ): Promise<string | undefined> {
    const url = new URL(
      `${this.facebookBase}/${requireId(mediaId, 'Instagram media id')}`,
    );
    url.searchParams.set('fields', 'media_type,media_url');
    const body = (await this.call(url.toString(), {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
    })) as { media_type?: unknown; media_url?: unknown } | null;
    return body?.media_type === 'VIDEO' && typeof body.media_url === 'string'
      ? body.media_url
      : undefined;
  }

  /** The professional account behind a token: `user_id` matches webhook `entry[].id`. */
  async me(
    token: string,
  ): Promise<{ readonly userId: string; readonly username: string | null }> {
    const url = new URL(`${this.base}/me`);
    url.searchParams.set('fields', 'user_id,username');
    url.searchParams.set('access_token', token);
    const body = (await this.call(url.toString(), { method: 'GET' })) as {
      user_id?: unknown;
      username?: unknown;
    } | null;
    const userId =
      typeof body?.user_id === 'number' ? String(body.user_id) : body?.user_id;
    if (typeof userId !== 'string' || !INSTAGRAM_ID.test(userId))
      throw new InstagramApiError('rejected', null, 200);
    return {
      userId,
      username: typeof body?.username === 'string' ? body.username : null,
    };
  }

  /** Subscribes the app to this account's webhook fields (e.g. `messages`). */
  async subscribe(
    igUserId: string,
    token: string,
    fields: readonly string[],
  ): Promise<void> {
    const url = new URL(
      `${this.base}/${requireId(igUserId, 'Instagram account id')}/subscribed_apps`,
    );
    url.searchParams.set('subscribed_fields', fields.join(','));
    url.searchParams.set('access_token', token);
    const body = (await this.call(url.toString(), { method: 'POST' })) as {
      success?: unknown;
    } | null;
    if (body?.success !== true)
      throw new InstagramApiError('rejected', null, 200);
  }

  /**
   * The customer's display name (User Profile API, read 2026-11-07:
   * instagram-api-with-instagram-login/messaging-api/user-profile and
   * business-messaging/instagram-messaging/features/user-profile):
   * `GET /<IGSID>?fields=name,username`, on graph.instagram.com with an
   * Instagram User token, on graph.facebook.com otherwise (the Unified login
   * system-user token there is inferred, not stated). Consent exists once the
   * customer has messaged the business. Returns null when Meta refuses
   * (no consent, blocked) or the answer is unusable; never throws for that.
   */
  async customerName(
    igsid: string,
    token: string,
    host: 'instagram' | 'facebook',
  ): Promise<string | null> {
    const base = host === 'instagram' ? this.base : this.facebookBase;
    const url = new URL(`${base}/${requireId(igsid, 'Instagram-scoped id')}`);
    url.searchParams.set('fields', 'name,username');
    url.searchParams.set('access_token', token);
    let body: { name?: unknown; username?: unknown } | null;
    try {
      body = (await this.call(url.toString(), { method: 'GET' })) as {
        name?: unknown;
        username?: unknown;
      } | null;
    } catch {
      return null;
    }
    const clean = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      // Untrusted text: drop control characters, collapse spaces, bound it.
      const text = value
        .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, 100);
      return text.length > 0 ? text : null;
    };
    const name = clean(body?.name);
    if (name) return name;
    const username = clean(body?.username);
    return username && /^[A-Za-z0-9._]{1,30}$/u.test(username)
      ? `@${username}`
      : null;
  }

  /** Unified login: subscribes the account on graph.facebook.com with the system-user token. */
  async subscribeUnified(
    igUserId: string,
    token: string,
    fields: readonly string[],
  ): Promise<void> {
    const body = new URLSearchParams({
      subscribed_fields: fields.join(','),
      access_token: token,
    });
    const answer = (await this.call(
      `${this.facebookBase}/${requireId(igUserId, 'Instagram account id')}/subscribed_apps`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
    )) as { success?: unknown } | null;
    if (answer?.success !== true)
      throw new InstagramApiError('rejected', null, 200);
  }

  /**
   * Sends one text (at most 1,000 bytes; split longer replies first). A lost
   * response is ambiguous, never retried blindly.
   */
  async sendText(
    igUserId: string,
    token: string,
    recipientId: string,
    text: string,
  ): Promise<{ readonly messageId: string }> {
    checkText(text);
    return this.send(
      `${this.base}/${requireId(igUserId, 'Instagram account id')}/messages`,
      { authorization: `Bearer ${token}` },
      {
        recipient: { id: requireId(recipientId, 'recipient id') },
        message: { text },
      },
    );
  }

  /**
   * ADR 044: one generic template (carousel) to a customer, built by
   * `genericTemplateMessage`. Same host and auth as the text send of the
   * account's login kind; a lost response is ambiguous, never retried.
   */
  async sendTemplate(
    igUserId: string,
    token: string,
    recipientId: string,
    message: { readonly attachment: unknown },
    login: 'instagram' | 'unified',
  ): Promise<{ readonly messageId: string }> {
    const payload = {
      recipient: { id: requireId(recipientId, 'recipient id') },
      message,
    };
    if (login === 'instagram')
      return this.send(
        `${this.base}/${requireId(igUserId, 'Instagram account id')}/messages`,
        { authorization: `Bearer ${token}` },
        payload,
      );
    const url = new URL(
      `${this.facebookBase}/${requireId(igUserId, 'Instagram account id')}/messages`,
    );
    url.searchParams.set('access_token', token);
    return this.send(url.toString(), {}, payload);
  }

  /**
   * "typing…" for a customer whose reply is being prepared: `recipient` and
   * `sender_action` only, on the account's messages edge (Instagram Platform
   * "Sender actions",
   * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/sender-actions,
   * read 2026-12-14). The Unified login path needs a live check.
   */
  async sendTyping(
    igUserId: string,
    token: string,
    recipientId: string,
    login: 'instagram' | 'unified',
  ): Promise<void> {
    const account = requireId(igUserId, 'Instagram account id');
    const unified = login === 'unified';
    const url = new URL(
      `${unified ? this.facebookBase : this.base}/${account}/messages`,
    );
    if (unified) url.searchParams.set('access_token', token);
    await this.call(url.toString(), {
      method: 'POST',
      headers: {
        ...(unified ? {} : { authorization: `Bearer ${token}` }),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: requireId(recipientId, 'recipient id') },
        sender_action: 'typing_on',
      }),
    });
  }

  /**
   * Messenger (ADR 040): subscribes the app to a Facebook Page's webhook
   * fields with that Page's access token, `POST /<PAGE_ID>/subscribed_apps`.
   */
  async subscribeMessengerPage(
    pageId: string,
    pageToken: string,
    fields: readonly string[],
  ): Promise<void> {
    const body = new URLSearchParams({
      subscribed_fields: fields.join(','),
      access_token: pageToken,
    });
    const answer = (await this.call(
      `${this.facebookBase}/${requireId(pageId, 'Facebook Page id')}/subscribed_apps`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
    )) as { success?: unknown } | null;
    if (answer?.success !== true)
      throw new InstagramApiError('rejected', null, 200);
  }

  /**
   * Messenger (ADR 040): one text part as the Page, `POST /<PAGE_ID>/messages`
   * with the Page access token, `messaging_type: RESPONSE` (a reply inside
   * the 24-hour window).
   */
  async sendMessengerText(
    pageId: string,
    pageToken: string,
    recipientId: string,
    text: string,
  ): Promise<{ readonly messageId: string }> {
    checkText(text);
    const url = new URL(
      `${this.facebookBase}/${requireId(pageId, 'Facebook Page id')}/messages`,
    );
    url.searchParams.set('access_token', pageToken);
    return this.send(
      url.toString(),
      {},
      {
        recipient: { id: requireId(recipientId, 'recipient id') },
        messaging_type: 'RESPONSE',
        message: { text },
      },
    );
  }

  /**
   * ADR 104: reads one account's conversations (Conversations API, read
   * 2026-12-02): `GET /<ID>/conversations?platform=instagram|messenger` returns
   * `data[].id`. Instagram uses graph.instagram.com with an Instagram User
   * token; Messenger uses graph.facebook.com with the Page token. Paging
   * (`paging.next`) is NOT described on those pages (Graph API convention,
   * unverified); only a next URL on the same host is followed.
   */
  async listConversations(
    target: ConversationsTarget,
    nextUrl?: string,
  ): Promise<{ readonly ids: string[]; readonly next?: string }> {
    const base = this.conversationsBase(target);
    let url: URL;
    if (nextUrl) {
      url = new URL(nextUrl);
      if (url.origin !== new URL(base).origin)
        throw new InstagramApiError('rejected', null, 200);
    } else {
      url = new URL(
        `${base}/${requireId(target.accountId, 'account id')}/conversations`,
      );
      url.searchParams.set('platform', target.platform);
      url.searchParams.set('access_token', target.token);
    }
    await this.paced(target.accountId);
    const body = (await this.call(url.toString(), {
      method: 'GET',
      redirect: 'error',
    })) as {
      data?: { id?: unknown }[];
      paging?: { next?: unknown };
    } | null;
    const ids = (body?.data ?? [])
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string');
    const next =
      typeof body?.paging?.next === 'string' ? body.paging.next : undefined;
    return { ids, ...(next ? { next } : {}) };
  }

  private conversationsBase(target: ConversationsTarget): string {
    return target.platform === 'instagram' && !target.unified
      ? this.base
      : this.facebookBase;
  }

  /**
   * ADR 104: the text messages of one conversation, oldest first. Only the
   * 20 most recent have details; an older one answers "deleted" (an error of
   * unknown code, so any `rejected` error skips that message). `from.id`
   * equal to the account id means staff. Non-text messages are skipped.
   */
  async conversationMessages(
    target: ConversationsTarget,
    conversationId: string,
  ): Promise<{ from: 'customer' | 'staff'; text: string }[]> {
    const base = this.conversationsBase(target);
    const list = new URL(
      `${base}/${requireOpaqueId(conversationId, 'conversation id')}`,
    );
    list.searchParams.set('access_token', target.token);
    type Row = {
      id?: unknown;
      created_time?: unknown;
      from?: { id?: unknown };
      message?: unknown;
    };
    const read = async (
      fields: string,
    ): Promise<{ messages?: { data?: Row[] } } | null> => {
      list.searchParams.set('fields', fields);
      await this.paced(target.accountId);
      return (await this.call(list.toString(), {
        method: 'GET',
        redirect: 'error',
      })) as { messages?: { data?: Row[] } } | null;
    };
    // Graph field expansion returns the 20 newest messages in one call
    // instead of 21 (2026-12-07: per-message reads hit Meta's rate limit on
    // staging). Unverified for this endpoint: when Meta refuses it or leaves
    // out `from`, the documented per-message reads below still run.
    let body: { messages?: { data?: Row[] } } | null;
    try {
      body = await read('messages.limit(20){id,created_time,from,message}');
    } catch (error) {
      if (!(error instanceof InstagramApiError && error.kind === 'rejected'))
        throw error;
      body = null;
    }
    const time = (value: unknown): number => {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) ? n : Date.parse(String(value)) / 1000 || 0;
    };
    const rows = body?.messages?.data ?? [];
    if (rows.some((m) => typeof m.from?.id === 'string')) {
      return rows
        .filter(
          (m) =>
            typeof m.from?.id === 'string' &&
            typeof m.message === 'string' &&
            m.message.trim() !== '',
        )
        .sort((a, b) => time(a.created_time) - time(b.created_time))
        .map((m) => ({
          from:
            m.from!.id === target.accountId
              ? ('staff' as const)
              : ('customer' as const),
          text: m.message as string,
        }));
    }
    if (!body) body = await read('messages');
    const ids = (body?.messages?.data ?? [])
      .filter(
        (m): m is { id: string; created_time?: unknown } =>
          typeof m.id === 'string',
      )
      .sort((a, b) => time(a.created_time) - time(b.created_time))
      .slice(-20);
    const out: { from: 'customer' | 'staff'; text: string }[] = [];
    for (const { id } of ids) {
      const url = new URL(`${base}/${requireOpaqueId(id, 'message id')}`);
      url.searchParams.set('fields', 'id,created_time,from,to,message');
      url.searchParams.set('access_token', target.token);
      let message: {
        from?: { id?: unknown };
        message?: unknown;
      } | null;
      await this.paced(target.accountId);
      try {
        message = (await this.call(url.toString(), {
          method: 'GET',
          redirect: 'error',
        })) as typeof message;
      } catch (error) {
        if (error instanceof InstagramApiError && error.kind === 'rejected')
          continue;
        throw error;
      }
      const text = typeof message?.message === 'string' ? message.message : '';
      const fromId = message?.from?.id;
      if (!text.trim() || typeof fromId !== 'string') continue;
      out.push({
        from: fromId === target.accountId ? 'staff' : 'customer',
        text,
      });
    }
    return out;
  }

  /** Unified login: sends one text as the account on graph.facebook.com. */
  async sendTextUnified(
    igUserId: string,
    token: string,
    recipientId: string,
    text: string,
  ): Promise<{ readonly messageId: string }> {
    checkText(text);
    const url = new URL(
      `${this.facebookBase}/${requireId(igUserId, 'Instagram account id')}/messages`,
    );
    url.searchParams.set('access_token', token);
    return this.send(
      url.toString(),
      {},
      {
        recipient: { id: requireId(recipientId, 'recipient id') },
        message: { text },
      },
    );
  }

  /**
   * ADR 043: the one private reply to a public comment, as the connected
   * account with its Unified login token. Documented with a Page token on
   * `graph.facebook.com/<PAGE_ID>/messages`, body `recipient: { comment_id }`,
   * within 7 days, one message
   * (https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/private-replies.md,
   * read 2026-11-07). The Unified token on `<IG_ID>/messages` is NOT
   * documented for this: verified live before any tenant uses it.
   */
  async sendPrivateReplyUnified(
    igUserId: string,
    token: string,
    commentId: string,
    text: string,
  ): Promise<{ readonly messageId: string }> {
    checkText(text);
    const url = new URL(
      `${this.facebookBase}/${requireId(igUserId, 'Instagram account id')}/messages`,
    );
    url.searchParams.set('access_token', token);
    return this.send(
      url.toString(),
      {},
      {
        recipient: { comment_id: requireId(commentId, 'comment id') },
        message: { text },
      },
    );
  }

  /**
   * ADR 043: a public reply under a top-level comment,
   * `POST graph.facebook.com/{ig-comment-id}/replies?message=...`, answered
   * with `{ id }`; not for hidden comments or live video
   * (https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-comment/replies,
   * read 2026-11-07). Unified token use is not documented: verified live.
   */
  async replyToCommentUnified(
    token: string,
    commentId: string,
    text: string,
  ): Promise<{ readonly messageId: string }> {
    checkText(text);
    const url = new URL(
      `${this.facebookBase}/${requireId(commentId, 'comment id')}/replies`,
    );
    url.searchParams.set('message', text);
    url.searchParams.set('access_token', token);
    return this.send(url.toString(), {}, {}, 'id');
  }

  private async send(
    url: string,
    headers: Record<string, string>,
    payload: unknown,
    idField: 'message_id' | 'id' = 'message_id',
  ): Promise<{ readonly messageId: string }> {
    let response: Response;
    let body: unknown;
    try {
      response = await this.request(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new InstagramAmbiguousSendError();
    }
    try {
      body = await response.json();
    } catch {
      if (!response.ok) throw errorOf(undefined, response.status);
      throw new InstagramAmbiguousSendError();
    }
    if (!response.ok || (body && typeof body === 'object' && 'error' in body))
      throw errorOf(body, response.status);
    const messageId = (body as Record<string, unknown> | null)?.[idField];
    if (typeof messageId !== 'string' || messageId === '')
      throw new InstagramAmbiguousSendError();
    if (idField === 'message_id') await this.sent?.record(messageId);
    return { messageId };
  }
}
