import { ManualLeadService } from '../leads/manual-lead.service.js';
import { LeadArchiveService } from '../leads/lead-archive.service.js';
import { CustomFieldsService } from '../tags/custom-fields.service.js';
import { TagsService } from '../tags/tags.service.js';
import { config as loadEnv } from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { ExecutionContext } from '@nestjs/common';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runWithTenant } from '../persistence/tenant-context.js';
import type { PrivilegedDatabase } from '../persistence/privileged-database.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { HandoverService } from '../handover/handover.service.js';
import { OperatorCommandsController } from '../handover/operator-commands.controller.js';
import { OperatorTokenGuard } from '../handover/operator-auth.js';
import { OperatorRequestGuard } from '../handover/operator-request-guard.js';
import { EventEmitter } from 'node:events';
import { AuthController, tenantLoginReply } from './auth.controller.js';
import { sessionCookieName } from './session-slot.js';
import { activateChannelAccount } from './channel-limit.js';
import { ChannelsController } from './channels.controller.js';
import { PrismaChannelSecretStore } from '../secrets/channel-secret-store.js';
import { createKeyring, SecretCipher } from '../secrets/secret-cipher.js';
import { ContactsController } from './contacts.controller.js';
import { LeadPipelineController } from './lead-pipeline.controller.js';
import { KnowledgeDocumentsController } from './knowledge-documents.controller.js';
import { KnowledgeFaqController } from './knowledge-faq.controller.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { HashingEmbeddingProvider } from '../llm/embeddings/hashing-embedding-provider.js';
import { EventsController, openStreams } from './events.controller.js';
import { InboxEventBus, type BusEvent } from './inbox-event-bus.js';
import { InboxEventsService, parseEventId } from './inbox-events.service.js';
import { InboxReadService } from './inbox-read.service.js';
import { LeadsController } from './leads.controller.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  CSRF_HEADER,
  SESSION_COOKIE,
  SessionGuard,
  type InboxRequest,
} from './session.guard.js';
import {
  DEFAULT_SESSION_POLICY,
  SessionService,
  type InboxPrincipal,
} from './session.service.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Web inbox integration tests require agentcore_test');
}
// RLS plan S8b: fixtures on the owner; the code under test on the app role
// under the tenant a request or the operator token sets. Sign-in, the session
// lookup and the event bus poller span tenants: the privileged handle, as in
// production.
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
const privileged = { db } as PrivilegedDatabase;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

/** Distinct, deterministic peer addresses so limiter buckets never collide. */
let peerCounter = 0;
const nextPeer = (): string => {
  peerCounter += 1;
  return `10.200.${Math.floor(peerCounter / 250)}.${peerCounter % 250}`;
};

const FAST = { N: 1024, r: 8, p: 1 };
const policy = { ...DEFAULT_SESSION_POLICY, scrypt: FAST };
const sessions = new SessionService(
  prisma,
  policy,
  undefined,
  undefined,
  privileged,
);
const events = tenantScoped(new InboxEventsService(prisma, privileged), {
  tenantArg: 0,
});
const read = tenantScoped(new InboxReadService(prisma));
const guard = new SessionGuard(sessions, {
  get: () => ['http://localhost:3000'],
} as never);

interface World {
  tenantId: string;
  operatorId: string;
  email: string;
  conversationId: string;
  accountId: string;
  contactId: string;
}

async function world(
  role: 'OPERATOR' | 'VIEWER' | 'ADMIN' = 'OPERATOR',
): Promise<World> {
  const suffix = randomUUID();
  const tenant = await db.tenant.create({
    data: {
      slug: `web-${suffix}`,
      name: 'Web fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'UTC',
      packKey: 'education',
      packVersion: '1',
    },
  });
  const account = await db.channelAccount.create({
    data: {
      tenantId: tenant.id,
      channelType: 'telegram',
      externalAccountId: `web-${suffix}`,
      status: 'ACTIVE',
    },
  });
  const contact = await db.contact.create({
    data: {
      tenantId: tenant.id,
      channelAccountId: account.id,
      providerUserId: `u-${suffix}`,
      name: `Customer ${suffix.slice(0, 6)}`,
    },
  });
  const conversation = await db.conversation.create({
    data: {
      tenantId: tenant.id,
      channelAccountId: account.id,
      contactId: contact.id,
      providerChatId: `c-${suffix}`,
      state: 'WAITING_OPERATOR',
    },
  });
  const operator = await db.operator.create({
    data: { tenantId: tenant.id, displayName: 'Op', role },
  });
  const email = `op-${suffix}@example.test`;
  await sessions.setPassword(tenant.id, operator.id, email, 'correct horse');
  return {
    tenantId: tenant.id,
    operatorId: operator.id,
    email,
    conversationId: conversation.id,
    accountId: account.id,
    contactId: contact.id,
  };
}

async function signIn(
  w: World,
): Promise<{ cookie: string; csrf: string; principal: InboxPrincipal }> {
  const result = await sessions.login(w.email, 'correct horse');
  if (!result.ok) throw new Error('login failed');
  const resolved = await sessions.resolve(result.sessionToken);
  const principal: InboxPrincipal = {
    tenantId: resolved!.tenantId,
    operatorId: resolved!.operatorId,
    role: resolved!.role,
    sessionId: resolved!.sessionId,
  };
  return {
    cookie: `${SESSION_COOKIE}=${result.sessionToken}`,
    csrf: result.csrfToken,
    principal,
  };
}

function context(request: object): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function sessionServiceBeforeTransaction(
  before: () => Promise<void>,
): SessionService {
  let armed = true;
  // Sign-in runs on the privileged handle: race its transaction.
  const transaction = db.$transaction.bind(db);
  const racingDb = new Proxy(db as object, {
    get(target: object, property: string | symbol): unknown {
      if (property === '$transaction') {
        return async (operation: unknown): Promise<unknown> => {
          if (armed) {
            armed = false;
            await before();
          }
          return transaction(operation as never);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return new SessionService(prisma, policy, undefined, undefined, {
    db: racingDb,
  } as PrivilegedDatabase);
}

describe('password hashing', () => {
  it('verifies the right password only and carries its parameters', async () => {
    const hash = await hashPassword('s3cret ü', FAST);
    expect(hash.startsWith('scrypt$1024$8$1$')).toBe(true);
    expect(await verifyPassword('s3cret ü', hash)).toBe(true);
    expect(await verifyPassword('s3cret u', hash)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$999999999$8$1$AAAA$AAAA')).toBe(
      false,
    );
  });
});

describe('login and sessions', () => {
  it('stores only hashes and answers unknown email and wrong password alike', async () => {
    const w = await world();
    const ok = await sessions.login(w.email.toUpperCase(), 'correct horse');
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const rows = await db.operatorSession.findMany({
      where: { tenantId: w.tenantId },
    });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(ok.sessionToken);
    expect(JSON.stringify(rows)).not.toContain(ok.csrfToken);
    const wrong = await sessions.login(w.email, 'nope');
    const unknown = await sessions.login(
      `nobody-${randomUUID()}@example.test`,
      'nope',
    );
    expect(wrong).toEqual({ ok: false, code: 'INVALID_CREDENTIALS' });
    expect(unknown).toEqual({ ok: false, code: 'INVALID_CREDENTIALS' });
  });

  it('locks the account after repeated failures, even for the right password', async () => {
    const w = await world();
    for (let i = 0; i < policy.maxFailedAttempts; i += 1)
      await sessions.login(w.email, 'bad');
    expect(await sessions.login(w.email, 'correct horse')).toEqual({
      ok: false,
      code: 'LOCKED',
    });
    const later = new Date(Date.now() + policy.lockMs + 1000);
    expect((await sessions.login(w.email, 'correct horse', later)).ok).toBe(
      true,
    );
  });

  it('counts simultaneous failures atomically and restarts an expired lock window', async () => {
    const w = await world();
    const failures = await Promise.all(
      Array.from({ length: policy.maxFailedAttempts }, () =>
        sessions.login(w.email, 'bad'),
      ),
    );
    expect(failures.every((result) => !result.ok)).toBe(true);
    const credential = await db.operatorCredential.findUniqueOrThrow({
      where: { operatorId: w.operatorId },
    });
    expect(credential.failedAttempts).toBe(0);
    expect(credential.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await sessions.login(w.email, 'correct horse')).toEqual({
      ok: false,
      code: 'LOCKED',
    });

    await db.operatorCredential.update({
      where: { operatorId: w.operatorId },
      data: {
        failedAttempts: 0,
        lockedUntil: new Date(Date.now() - 1000),
      },
    });
    expect(await sessions.login(w.email, 'bad')).toEqual({
      ok: false,
      code: 'INVALID_CREDENTIALS',
    });
    const afterExpiredLock = await db.operatorCredential.findUniqueOrThrow({
      where: { operatorId: w.operatorId },
    });
    expect(afterExpiredLock.failedAttempts).toBe(1);
    expect(afterExpiredLock.lockedUntil).toBeNull();
  });

  it('rechecks a successful login when another failure creates a lock first', async () => {
    const w = await world();
    const lockedUntil = new Date(Date.now() + policy.lockMs);
    const racingSessions = sessionServiceBeforeTransaction(async () => {
      await db.operatorCredential.update({
        where: { operatorId: w.operatorId },
        data: { failedAttempts: 0, lockedUntil },
      });
    });
    expect(await racingSessions.login(w.email, 'correct horse')).toEqual({
      ok: false,
      code: 'LOCKED',
    });
    expect(
      await db.operatorSession.count({
        where: { tenantId: w.tenantId, operatorId: w.operatorId },
      }),
    ).toBe(0);
    const credential = await db.operatorCredential.findUniqueOrThrow({
      where: { operatorId: w.operatorId },
    });
    expect(credential.lockedUntil?.getTime()).toBe(lockedUntil.getTime());
  });

  it('does not let a stale successful login reset a newer credential counter', async () => {
    const w = await world();
    const racingSessions = sessionServiceBeforeTransaction(async () => {
      await sessions.setPassword(
        w.tenantId,
        w.operatorId,
        w.email,
        'new password',
      );
      await sessions.login(w.email, 'bad');
    });
    expect(await racingSessions.login(w.email, 'correct horse')).toEqual({
      ok: false,
      code: 'INVALID_CREDENTIALS',
    });
    const credential = await db.operatorCredential.findUniqueOrThrow({
      where: { operatorId: w.operatorId },
    });
    expect(credential.failedAttempts).toBe(2);
    expect(credential.lockedUntil).toBeNull();
  });

  it('changes the password and revokes only that tenant operator’s active sessions', async () => {
    const w = await world();
    const other = await world();
    const existing = await sessions.login(w.email, 'correct horse');
    const unrelated = await sessions.login(other.email, 'correct horse');
    if (!existing.ok || !unrelated.ok) throw new Error('login failed');

    await sessions.setPassword(
      w.tenantId,
      w.operatorId,
      w.email,
      'replacement password',
    );

    expect(await sessions.resolve(existing.sessionToken)).toBeUndefined();
    expect(await sessions.resolve(unrelated.sessionToken)).toBeDefined();
    expect(await sessions.login(w.email, 'correct horse')).toMatchObject({
      ok: false,
      code: 'INVALID_CREDENTIALS',
    });
    expect((await sessions.login(w.email, 'replacement password')).ok).toBe(
      true,
    );
  });

  it('refuses expired, idle, revoked sessions and deactivated operators', async () => {
    const w = await world();
    const a = await sessions.login(w.email, 'correct horse');
    if (!a.ok) throw new Error('login');
    expect(await sessions.resolve(a.sessionToken)).toBeDefined();
    expect(
      await sessions.resolve(
        a.sessionToken,
        new Date(Date.now() + policy.idleTtlMs + 60_000),
      ),
    ).toBeUndefined();
    expect(
      await sessions.resolve(
        a.sessionToken,
        new Date(Date.now() + policy.absoluteTtlMs + 1),
      ),
    ).toBeUndefined();
    expect(await sessions.resolve('x'.repeat(50))).toBeUndefined();
    const resolved = (await sessions.resolve(a.sessionToken))!;
    await sessions.logout(resolved.sessionId, w.tenantId);
    expect(await sessions.resolve(a.sessionToken)).toBeUndefined();
    const b = await sessions.login(w.email, 'correct horse');
    if (!b.ok) throw new Error('login');
    await db.operator.update({
      where: { id: w.operatorId },
      data: { isActive: false },
    });
    expect(await sessions.resolve(b.sessionToken)).toBeUndefined();
    expect(await sessions.login(w.email, 'correct horse')).toMatchObject({
      ok: false,
    });
  });

  it('revokes an operator’s other sessions without ending the current or unrelated sessions', async () => {
    const w = await world();
    const teammate = await db.operator.create({
      data: { tenantId: w.tenantId, displayName: 'Teammate', role: 'OPERATOR' },
    });
    const teammateEmail = `teammate-${randomUUID()}@example.test`;
    await sessions.setPassword(
      w.tenantId,
      teammate.id,
      teammateEmail,
      'correct horse',
    );

    const current = await signIn(w);
    const other = await signIn(w);
    const sameTenant = await signIn({
      ...w,
      operatorId: teammate.id,
      email: teammateEmail,
    });
    const otherTenant = await signIn(await world());
    const controller = new AuthController(sessions, prisma, {
      get: () => undefined,
    } as never);
    const request = {
      method: 'POST',
      headers: { cookie: current.cookie, [CSRF_HEADER]: current.csrf },
    };
    await runWithTenant(w.tenantId, async () => {
      await guard.canActivate(context(request));
      await controller.revokeOtherSessions(request);
      await controller.revokeOtherSessions(request);
    });
    const authorized = (cookie: string): Promise<boolean> =>
      guard.canActivate(context({ method: 'GET', headers: { cookie } }));
    await expect(authorized(current.cookie)).resolves.toBe(true);
    await expect(authorized(other.cookie)).rejects.toMatchObject({
      status: 401,
    });
    await expect(authorized(sameTenant.cookie)).resolves.toBe(true);
    await expect(authorized(otherTenant.cookie)).resolves.toBe(true);
    const events = await db.auditEvent.findMany({
      where: {
        tenantId: w.tenantId,
        action: 'auth.other_sessions_revoked',
        actorId: w.operatorId,
      },
      select: { safeInputSummary: true },
    });
    expect(events).toEqual([{ safeInputSummary: { count: 1 } }]);
  });

  it('a logout under another tenant id does nothing', async () => {
    const w = await world();
    const other = await world();
    const s = await signIn(w);
    await sessions.logout(s.principal.sessionId, other.tenantId);
    expect(await sessions.resolve(s.cookie.split('=')[1])).toBeDefined();
  });
});

describe('session guard', () => {
  it('refuses a request without a valid cookie with one 401', async () => {
    for (const cookie of [undefined, `${SESSION_COOKIE}=nope`, 'other=1']) {
      await expect(
        guard.canActivate(context({ method: 'GET', headers: { cookie } })),
      ).rejects.toMatchObject({ status: 401 });
    }
  });

  it('lets a GET through with the cookie and sets the principal from the session', async () => {
    const w = await world();
    const s = await signIn(w);
    const request: {
      method: string;
      headers: Record<string, string>;
      principal?: InboxPrincipal;
    } = {
      method: 'GET',
      headers: { cookie: s.cookie },
    };
    expect(await guard.canActivate(context(request))).toBe(true);
    expect(request.principal).toMatchObject({
      tenantId: w.tenantId,
      operatorId: w.operatorId,
      role: 'OPERATOR',
    });
  });

  it('requires the CSRF header and an allowed Origin for unsafe methods', async () => {
    const w = await world();
    const s = await signIn(w);
    const post = (headers: Record<string, string>): Promise<boolean> =>
      guard.canActivate(
        context({ method: 'POST', headers: { cookie: s.cookie, ...headers } }),
      );
    await expect(post({})).rejects.toMatchObject({ status: 403 });
    await expect(post({ [CSRF_HEADER]: 'wrong' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      post({ [CSRF_HEADER]: s.csrf, origin: 'https://evil.example' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await post({ [CSRF_HEADER]: s.csrf, origin: 'http://localhost:3000' }),
    ).toBe(true);
    expect(await post({ [CSRF_HEADER]: s.csrf })).toBe(true);
  });

  it('a CSRF token of another session is refused', async () => {
    const a = await signIn(await world());
    const b = await signIn(await world());
    await expect(
      guard.canActivate(
        context({
          method: 'POST',
          headers: { cookie: a.cookie, [CSRF_HEADER]: b.csrf },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('several accounts in one browser', () => {
  const secure = false;
  async function signInTo(
    w: World,
    headers: Record<string, string>,
  ): Promise<{ slot: number; set: string[] }> {
    const result = await sessions.login(w.email, 'correct horse');
    let set: string[] = [];
    const body = (await tenantLoginReply(
      result,
      {
        setHeader: (n, v) => void (n === 'Set-Cookie' && (set = v as string[])),
      },
      secure,
      { headers },
      sessions,
    )) as { slot: number };
    return { slot: body.slot, set };
  }
  const tokenOf = (set: string[], name: string): string =>
    set
      .find((c) => c.startsWith(`${name}=`))!
      .split(';')[0]!
      .split('=')[1]!;
  const get = (
    headers: Record<string, string>,
    query?: Record<string, unknown>,
  ): Promise<InboxPrincipal | undefined> => {
    const request: {
      method: string;
      headers: Record<string, string>;
      query?: Record<string, unknown>;
      principal?: InboxPrincipal;
    } = { method: 'GET', headers, query };
    return guard.canActivate(context(request)).then(() => request.principal);
  };

  it('keeps legacy slot 0, reads another slot by header or query, refuses a bad slot', async () => {
    const a = await world();
    const b = await world();
    const sa = await signInTo(a, {});
    expect(sa.slot).toBe(0);
    const cookieA = `ac_session=${tokenOf(sa.set, 'ac_session')}`;
    expect((await get({ cookie: cookieA }))?.operatorId).toBe(a.operatorId);
    const sb = await signInTo(b, { cookie: cookieA });
    expect(sb.slot).toBe(1);
    expect(sb.set.some((c) => c.startsWith('ac_csrf_1='))).toBe(true);
    const both = `${cookieA}; ac_session_1=${tokenOf(sb.set, 'ac_session_1')}`;
    expect(
      (await get({ cookie: both, 'x-session-slot': '1' }))?.operatorId,
    ).toBe(b.operatorId);
    expect((await get({ cookie: both }, { slot: '1' }))?.operatorId).toBe(
      b.operatorId,
    );
    expect((await get({ cookie: both }))?.operatorId).toBe(a.operatorId);
    await expect(
      get({ cookie: both, 'x-session-slot': '2' }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      get({ cookie: both, 'x-session-slot': '9' }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('logout of slot 1 leaves slot 0 valid; the sixth account gets 409', async () => {
    const a = await world();
    const b = await world();
    const sa = await signInTo(a, {});
    const cookieA = `ac_session=${tokenOf(sa.set, 'ac_session')}`;
    const sb = await signInTo(b, { cookie: cookieA });
    const cookieB = `ac_session_1=${tokenOf(sb.set, 'ac_session_1')}`;
    const p = await get({
      cookie: `${cookieA}; ${cookieB}`,
      'x-session-slot': '1',
    });
    await sessions.logout(p!.sessionId, p!.tenantId);
    await expect(
      get({ cookie: `${cookieA}; ${cookieB}`, 'x-session-slot': '1' }),
    ).rejects.toMatchObject({ status: 401 });
    expect((await get({ cookie: cookieA }))?.operatorId).toBe(a.operatorId);

    let cookie = '';
    for (let i = 0; i < 5; i++) {
      const s = await signInTo(await world(), { cookie });
      expect(s.slot).toBe(i);
      cookie += `${cookie ? '; ' : ''}${sessionCookieName(i)}=${tokenOf(s.set, sessionCookieName(i))}`;
    }
    await expect(signInTo(await world(), { cookie })).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('inbox reads are tenant-scoped', () => {
  it('lists and views only the session tenant’s conversations', async () => {
    const a = await world();
    const b = await world();
    const sa = await signIn(a);
    const listA = await read.list(sa.principal, { scope: 'all' });
    expect(listA.items.map((i) => i.id)).toEqual([a.conversationId]);
    expect(await read.view(sa.principal, b.conversationId)).toBeUndefined();
    const own = await read.view(sa.principal, a.conversationId);
    expect(own?.conversation.id).toBe(a.conversationId);
  });

  it('returns the newest 500 messages in chronological order', async () => {
    const w = await world();
    const s = await signIn(w);
    for (let sequence = 1; sequence <= 501; sequence += 1) {
      await db.message.create({
        data: {
          tenantId: w.tenantId,
          conversationId: w.conversationId,
          channelAccountId: w.accountId,
          authorType: 'CUSTOMER',
          direction: 'INBOUND',
          text: `message-${sequence}`,
          sequence,
          providerChatId: `chat-${w.conversationId}`,
        },
      });
    }

    const view = await read.view(s.principal, w.conversationId);
    expect(view?.messages).toHaveLength(500);
    expect(view?.messages[0]?.text).toBe('message-2');
    expect(view?.messages.at(-1)?.text).toBe('message-501');
    expect(view?.messages.map((message) => message.text)).toEqual(
      Array.from({ length: 500 }, (_, index) => `message-${index + 2}`),
    );
  });

  it('shows the waiting queue by longest wait and paginates with a cursor', async () => {
    const w = await world();
    const s = await signIn(w);
    const now = Date.now();
    for (let i = 0; i < 4; i += 1) {
      const contact = await db.contact.create({
        data: {
          tenantId: w.tenantId,
          channelAccountId: w.accountId,
          providerUserId: `p-${i}-${randomUUID()}`,
        },
      });
      const conversation = await db.conversation.create({
        data: {
          tenantId: w.tenantId,
          channelAccountId: w.accountId,
          contactId: contact.id,
          providerChatId: `p-${i}-${randomUUID()}`,
          state: 'WAITING_OPERATOR',
        },
      });
      await db.handover.create({
        data: {
          tenantId: w.tenantId,
          conversationId: conversation.id,
          reasonCode: 'CUSTOMER_REQUEST',
          summary: {},
          openedAt: new Date(now - (i + 1) * 60_000),
        },
      });
    }
    const first = await read.list(s.principal, { scope: 'waiting', limit: 3 });
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).not.toBeNull();
    const waits = first.items.map((i) => i.waitingSince ?? '');
    expect([...waits].sort()).toEqual(waits);
    const second = await read.list(s.principal, {
      scope: 'waiting',
      limit: 3,
      cursor: first.nextCursor!,
    });
    const ids = new Set([...first.items, ...second.items].map((i) => i.id));
    expect(ids.size).toBe(first.items.length + second.items.length);
    expect(await read.list(s.principal, { scope: 'mine' })).toMatchObject({
      items: [],
    });
    expect(
      (await read.list(s.principal, { scope: 'all', cursor: '!!!' })).items
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('inbox change feed', () => {
  it('tells the Inbox when an outbound message is delivered or fails, once per change', async () => {
    const a = await world();
    const message = await db.message.create({
      data: {
        tenantId: a.tenantId,
        conversationId: a.conversationId,
        channelAccountId: a.accountId,
        authorType: 'OPERATOR',
        direction: 'OUTBOUND',
        text: 'operator reply',
        sequence: 1,
        providerChatId: 'c',
        deliveryState: 'PENDING',
      },
    });
    const before = await events.latestId(a.tenantId);
    const set = (
      deliveryState: 'UNKNOWN' | 'SENT' | 'FAILED',
    ): Promise<unknown> =>
      db.message.update({ where: { id: message.id }, data: { deliveryState } });
    await set('UNKNOWN'); // claimed for sending: nothing to show yet
    await set('SENT');
    await db.message.update({
      where: { id: message.id },
      data: { deliveryErrorCode: null }, // no state change: no event
    });
    const { events: got } = await events.after(a.tenantId, before);
    expect(got.map((e) => [e.type, e.conversationId, e.messageId])).toEqual([
      ['conversation.updated', a.conversationId, null],
    ]);
  });

  it('records conversation, message, handover and SLA events from triggers, tenant by tenant', async () => {
    const a = await world();
    const b = await world();
    const before = await events.latestId(a.tenantId);
    await db.message.create({
      data: {
        tenantId: a.tenantId,
        conversationId: a.conversationId,
        channelAccountId: a.accountId,
        authorType: 'CUSTOMER',
        direction: 'INBOUND',
        text: 'hello secret text',
        sequence: 1,
        providerChatId: 'c',
      },
    });
    const handover = await db.handover.create({
      data: {
        tenantId: a.tenantId,
        conversationId: a.conversationId,
        reasonCode: 'X',
        summary: {},
      },
    });
    await db.conversation.update({
      where: { id: a.conversationId },
      data: { state: 'OPERATOR_ACTIVE', assignedOperatorId: a.operatorId },
    });
    await db.handover.update({
      where: { id: handover.id },
      data: { slaAlertedAt: new Date() },
    });
    const { events: got, gap } = await events.after(a.tenantId, before);
    expect(gap).toBe(false);
    expect(got.map((e) => e.type)).toEqual([
      'message.created',
      'handover.created',
      'conversation.updated',
      'handover.sla_breached',
    ]);
    expect(JSON.stringify(got)).not.toContain('secret');
    const ids = got.map((e) => BigInt(e.id));
    expect([...ids].sort((x, y) => (x < y ? -1 : 1))).toEqual(ids);
    const resumed = await events.after(a.tenantId, ids[1]);
    expect(resumed.events.map((e) => e.type)).toEqual([
      'conversation.updated',
      'handover.sla_breached',
    ]);
    const other = await events.after(b.tenantId, 0n);
    expect(
      other.events.every(
        (e) =>
          e.conversationId === b.conversationId || e.conversationId === null,
      ),
    ).toBe(true);
    expect(
      other.events.some((e) => e.conversationId === a.conversationId),
    ).toBe(false);
  });

  it('does not emit an event for unrelated conversation updates', async () => {
    const w = await world();
    const before = await events.latestId(w.tenantId);
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { language: 'uz' },
    });
    expect((await events.after(w.tenantId, before)).events).toEqual([]);
  });

  it('signals a gap when needed events were pruned, and prunes only old rows', async () => {
    const w = await world();
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'CLOSED' },
    });
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    const all = (await events.after(w.tenantId, 0n)).events.map((e) =>
      BigInt(e.id),
    );
    expect(all.length).toBeGreaterThanOrEqual(3);
    await db.inboxEvent.deleteMany({
      where: { tenantId: w.tenantId, id: all[1] },
    });
    const lossy = await events.after(w.tenantId, all[0]);
    expect(lossy.events.length).toBeGreaterThan(0);
    await db.inboxEvent.deleteMany({
      where: { tenantId: w.tenantId, id: { lt: all[2] } },
    });
    expect((await events.after(w.tenantId, all[0])).gap).toBe(true);
    expect((await events.after(w.tenantId, all[2])).gap).toBe(false);
    expect(
      await events.prune(new Date(Date.now() - 365 * 24 * 3600 * 1000)),
    ).toBe(0);
  });

  it('parses event ids strictly', () => {
    expect(parseEventId('42')).toBe(42n);
    for (const bad of [undefined, '', '-1', '1.5', 'abc', '9'.repeat(30)])
      expect(parseEventId(bad)).toBeUndefined();
  });
});

describe('operator commands through the browser session', () => {
  const requestGuard = new OperatorRequestGuard(
    new OperatorTokenGuard(prisma),
    guard,
  );
  const controller = tenantScoped(
    new OperatorCommandsController(new HandoverService(prisma)),
  );

  async function handoverOf(w: World): Promise<string> {
    const h = await db.handover.create({
      data: {
        tenantId: w.tenantId,
        conversationId: w.conversationId,
        reasonCode: 'CUSTOMER_REQUEST',
        summary: {},
      },
    });
    return h.id;
  }

  async function call(
    s: { cookie: string; csrf: string },
    headers: Record<string, string> = {},
  ): Promise<{ operator: { tenantId: string; operatorId: string } }> {
    const request: {
      method: string;
      headers: Record<string, string>;
      operator?: never;
    } = {
      method: 'POST',
      headers: { cookie: s.cookie, [CSRF_HEADER]: s.csrf, ...headers },
    };
    await requestGuard.canActivate(context(request));
    return request as never;
  }

  it('takes over, replies and returns to the bot with the cookie, and the feed shows it', async () => {
    const w = await world();
    const handoverId = await handoverOf(w);
    const s = await signIn(w);
    const before = await events.latestId(w.tenantId);
    const taken = await controller.takeOver(
      handoverId,
      `key-${randomUUID()}`,
      await call(s),
    );
    expect(taken).toMatchObject({ status: 'ok', state: 'OPERATOR_ACTIVE' });
    const view = await read.view(s.principal, w.conversationId);
    expect(view?.conversation).toMatchObject({
      state: 'OPERATOR_ACTIVE',
      assignedOperatorId: w.operatorId,
    });
    const types = (await events.after(w.tenantId, before)).events.map(
      (e) => e.type,
    );
    expect(types).toContain('conversation.updated');
    const back = await controller.returnToBot(
      handoverId,
      `key-${randomUUID()}`,
      await call(s),
    );
    expect(back).toMatchObject({ status: 'ok' });
  });

  it('refuses a state-changing request without the CSRF token and changes nothing', async () => {
    const w = await world();
    const handoverId = await handoverOf(w);
    const s = await signIn(w);
    await expect(
      call({ cookie: s.cookie, csrf: 'wrong' }),
    ).rejects.toMatchObject({ status: 403 });
    const row = await db.conversation.findUnique({
      where: { id: w.conversationId },
    });
    expect(row?.state).toBe('WAITING_OPERATOR');
    expect(handoverId).toBeDefined();
  });

  it('refuses a viewer and another tenant’s handover', async () => {
    const viewer = await world('VIEWER');
    const handoverId = await handoverOf(viewer);
    const sv = await signIn(viewer);
    await expect(
      controller.takeOver(handoverId, `key-${randomUUID()}`, await call(sv)),
    ).rejects.toMatchObject({ status: 403 });

    const a = await world();
    const b = await world();
    const foreign = await handoverOf(b);
    const sa = await signIn(a);
    await expect(
      controller.takeOver(foreign, `key-${randomUUID()}`, await call(sa)),
    ).rejects.toMatchObject({ status: 404 });
    const untouched = await db.conversation.findUnique({
      where: { id: b.conversationId },
    });
    expect(untouched?.state).toBe('WAITING_OPERATOR');
  });
});

describe('search and filters', () => {
  it('finds by contact name, phone and message text, only inside the tenant', async () => {
    const a = await world();
    const b = await world();
    const sa = await signIn(a);
    const needle = `needle-${randomUUID().slice(0, 8)}`;
    for (const w of [a, b]) {
      await db.message.create({
        data: {
          tenantId: w.tenantId,
          conversationId: w.conversationId,
          channelAccountId: w.accountId,
          authorType: 'CUSTOMER',
          direction: 'INBOUND',
          text: `please call about ${needle}`,
          sequence: 1,
          providerChatId: 'c',
        },
      });
    }
    await db.contact.update({
      where: { id: a.contactId },
      data: { phone: '+998901112233' },
    });
    const byText = await read.list(sa.principal, {
      scope: 'all',
      q: needle.toUpperCase(),
    });
    expect(byText.items.map((i) => i.id)).toEqual([a.conversationId]);
    expect(
      (await read.list(sa.principal, { scope: 'all', q: '90111' })).items,
    ).toHaveLength(1);
    const name = (await db.contact.findUnique({ where: { id: a.contactId } }))!
      .name!;
    expect(
      (await read.list(sa.principal, { scope: 'all', q: name.toLowerCase() }))
        .items,
    ).toHaveLength(1);
    expect(
      (await read.list(sa.principal, { scope: 'all', q: 'zzz-no-match' }))
        .items,
    ).toEqual([]);
  });

  it('filters by language and lead score', async () => {
    const w = await world();
    const s = await signIn(w);
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { language: 'ru' },
    });
    await db.lead.create({
      data: {
        tenantId: w.tenantId,
        contactId: w.contactId,
        conversationId: w.conversationId,
        score: 'HOT',
        summary: 's',
        requirements: {},
        idempotencyKey: `lead-${randomUUID()}`,
      },
    });
    expect(
      (await read.list(s.principal, { scope: 'all', language: 'ru' })).items,
    ).toHaveLength(1);
    expect(
      (await read.list(s.principal, { scope: 'all', language: 'uz' })).items,
    ).toHaveLength(0);
    const hot = await read.list(s.principal, {
      scope: 'all',
      leadScore: 'HOT',
    });
    expect(hot.items[0]?.leadScore).toBe('HOT');
    expect(
      (await read.list(s.principal, { scope: 'all', leadScore: 'COLD' })).items,
    ).toHaveLength(0);
  });
});

describe('lead status command', () => {
  const controller = tenantScoped(
    new OperatorCommandsController(new HandoverService(prisma)),
  );
  const requestGuard = new OperatorRequestGuard(
    new OperatorTokenGuard(prisma),
    guard,
  );
  const as = async (s: { cookie: string; csrf: string }): Promise<never> => {
    const request = {
      method: 'POST',
      headers: { cookie: s.cookie, [CSRF_HEADER]: s.csrf },
    };
    await requestGuard.canActivate(context(request));
    return request as never;
  };

  it('changes the latest lead, audits once, is idempotent, and refuses viewers', async () => {
    const w = await world();
    const handover = await db.handover.create({
      data: {
        tenantId: w.tenantId,
        conversationId: w.conversationId,
        reasonCode: 'X',
        summary: {},
      },
    });
    const s = await signIn(w);
    await expect(
      controller.leadStatus(
        handover.id,
        `k-${randomUUID()}`,
        { status: 'WON' },
        await as(s),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await db.lead.create({
      data: {
        tenantId: w.tenantId,
        contactId: w.contactId,
        conversationId: w.conversationId,
        score: 'WARM',
        summary: 's',
        requirements: {},
        idempotencyKey: `lead-${randomUUID()}`,
      },
    });
    const key = `k-${randomUUID()}`;
    expect(
      await controller.leadStatus(
        handover.id,
        key,
        { status: 'IN_PROGRESS' },
        await as(s),
      ),
    ).toMatchObject({ status: 'ok' });
    expect(
      await controller.leadStatus(
        handover.id,
        key,
        { status: 'IN_PROGRESS' },
        await as(s),
      ),
    ).toMatchObject({ status: 'duplicate' });
    expect(
      (await db.lead.findFirst({ where: { tenantId: w.tenantId } }))?.status,
    ).toBe('IN_PROGRESS');
    const audits = await db.auditEvent.count({
      where: { tenantId: w.tenantId, action: 'operator.set_lead_status' },
    });
    expect(audits).toBe(1);
    await expect(
      controller.leadStatus(
        handover.id,
        `k-${randomUUID()}`,
        { status: 'bogus' },
        await as(s),
      ),
    ).rejects.toMatchObject({ status: 400 });

    const viewer = await world('VIEWER');
    const vh = await db.handover.create({
      data: {
        tenantId: viewer.tenantId,
        conversationId: viewer.conversationId,
        reasonCode: 'X',
        summary: {},
      },
    });
    const sv = await signIn(viewer);
    await expect(
      controller.leadStatus(
        vh.id,
        `k-${randomUUID()}`,
        { status: 'WON' },
        await as(sv),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('never touches another tenant’s lead', async () => {
    const a = await world();
    const b = await world();
    const bh = await db.handover.create({
      data: {
        tenantId: b.tenantId,
        conversationId: b.conversationId,
        reasonCode: 'X',
        summary: {},
      },
    });
    const sa = await signIn(a);
    await expect(
      controller.leadStatus(
        bh.id,
        `k-${randomUUID()}`,
        { status: 'LOST' },
        await as(sa),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('login cookies', () => {
  it('sets an httpOnly session cookie and a readable CSRF cookie, and clears both on logout', async () => {
    const w = await world();
    const controller = tenantScoped(
      new AuthController(sessions, prisma, {
        get: (key: string) =>
          key === 'SESSION_COOKIE_SECURE' ? true : undefined,
      } as never),
    );
    const headers: Record<string, string | string[]> = {};
    const reply = {
      setHeader: (n: string, v: string | string[]): void =>
        void (headers[n] = v),
    };
    const body = (await controller.login(
      { email: w.email, password: 'correct horse' },
      {
        headers: {},
        socket: {
          remoteAddress: nextPeer(),
        },
      },
      reply,
    )) as { csrfToken: string };
    const cookies = headers['Set-Cookie'] as string[];
    expect(cookies[0]).toMatch(
      /^ac_session=.+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure$/u,
    );
    expect(cookies[1]).toBe(
      `ac_csrf=${body.csrfToken}; ${cookies[1].split('; ').slice(1).join('; ')}`,
    );
    expect(cookies[1]).not.toContain('HttpOnly');
    expect(cookies[1]).toContain('SameSite=Strict');
  });

  it('rate-limits login attempts per address and answers bad bodies as invalid credentials', async () => {
    const controller = tenantScoped(
      new AuthController(sessions, prisma, {
        get: () => false,
      } as never),
    );
    const reply = { setHeader: (): void => undefined };
    const ip = {
      headers: {},
      socket: {
        remoteAddress: nextPeer(),
      },
    };
    await expect(
      controller.login({ nope: 1 }, ip, reply),
    ).rejects.toMatchObject({ status: 401 });
    let last: unknown;
    for (let i = 0; i < 25; i += 1)
      last = await controller
        .login({ email: 'x@y.test', password: 'p' }, ip, reply)
        .catch((e: unknown) => e);
    expect(last).toMatchObject({ status: 429 });
  });
});

describe('inbox event bus', () => {
  it('issues one query per tick for any number of listeners and delivers per tenant', async () => {
    const a = await world();
    const b = await world();
    const bus = new InboxEventBus(prisma, privileged);
    const gotA1: BusEvent[] = [];
    const gotA2: BusEvent[] = [];
    const gotB: BusEvent[] = [];
    const offA1 = await bus.subscribe(a.tenantId, (e) => gotA1.push(e));
    const offA2 = await bus.subscribe(a.tenantId, (e) => gotA2.push(e));
    const offB = await bus.subscribe(b.tenantId, (e) => gotB.push(e));
    await db.conversation.update({
      where: { id: a.conversationId },
      data: { state: 'CLOSED' },
    });
    const calls: string[] = [];
    // The bus polls every tenant at once: on the privileged handle.
    const original = db.inboxEvent.findMany.bind(db.inboxEvent);
    (db.inboxEvent as { findMany: unknown }).findMany = (
      ...args: Parameters<typeof original>
    ): ReturnType<typeof original> => {
      calls.push('findMany');
      return original(...args);
    };
    try {
      await bus.tick();
    } finally {
      (db.inboxEvent as { findMany: unknown }).findMany = original;
    }
    expect(calls).toHaveLength(1);
    expect(gotA1.map((e) => e.type)).toEqual(['conversation.updated']);
    expect(gotA2).toHaveLength(1);
    expect(gotB).toEqual([]);
    await bus.tick();
    expect(gotA1).toHaveLength(1);
    offA1();
    offA2();
    offB();
    bus.onModuleDestroy();
  });

  it('a throwing listener does not stop the others, and events before subscribe are not replayed', async () => {
    const w = await world();
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'CLOSED' },
    });
    const bus = new InboxEventBus(prisma, privileged);
    const got: BusEvent[] = [];
    const off1 = await bus.subscribe(w.tenantId, () => {
      throw new Error('boom');
    });
    const off2 = await bus.subscribe(w.tenantId, (e) => got.push(e));
    await bus.tick();
    expect(got).toEqual([]);
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    await bus.tick();
    expect(got).toHaveLength(1);
    off1();
    off2();
    bus.onModuleDestroy();
  });
});

describe('event stream resource accounting', () => {
  class FakeResponse extends EventEmitter {
    status = 0;
    frames: string[] = [];
    ended = false;
    blockNextWrite = false;
    constructor(private readonly closeOnHead = false) {
      super();
    }
    writeHead(status: number): void {
      this.status = status;
      // Simulates a client that disconnects while the stream is being set up.
      if (this.closeOnHead) this.emit('close');
    }
    write(chunk: string): boolean {
      this.frames.push(chunk);
      if (this.blockNextWrite) {
        this.blockNextWrite = false;
        return false;
      }
      return true;
    }
    end(): void {
      this.ended = true;
      this.emit('close');
    }
  }

  function controllerWith(bus: InboxEventBus): EventsController {
    return tenantScoped(
      new EventsController(
        events,
        bus,
        { get: () => 60_000 } as never,
        sessions,
      ),
    );
  }

  it('releases the slot, subscription and timers of a client that leaves during setup', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const controller = controllerWith(bus);
    for (let i = 0; i < 7; i += 1) {
      const response = new FakeResponse(true);
      await controller.stream(
        { principal: s.principal } as never,
        response as never,
        undefined,
        undefined,
      );
    }
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    expect(bus.listenerCount(w.tenantId)).toBe(0);
    // The operator can still open a stream: no slot was leaked.
    const live = new FakeResponse();
    await controller.stream(
      { principal: s.principal } as never,
      live as never,
      undefined,
      undefined,
    );
    expect(live.status).toBe(200);
    expect(openStreams(w.tenantId, w.operatorId)).toBe(1);
    expect(bus.listenerCount(w.tenantId)).toBe(1);
    live.emit('close');
    live.emit('close');
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    expect(bus.listenerCount(w.tenantId)).toBe(0);
    bus.onModuleDestroy();
  });

  it('pauses writes on backpressure and flushes queued events after drain', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const response = new FakeResponse();
    response.blockNextWrite = true;

    await controllerWith(bus).stream(
      { principal: s.principal } as never,
      response as never,
      undefined,
      undefined,
    );

    // The retry frame fills the writable buffer; later events must stay in
    // the bounded application queue until Node emits drain.
    expect(response.frames).toEqual(['retry: 3000\n\n']);
    const afterSpy = vi.spyOn(events, 'after');
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    await bus.tick();
    await vi.waitFor(() => expect(afterSpy).toHaveBeenCalledTimes(1));
    await afterSpy.mock.results[0]!.value;
    expect(response.frames).toHaveLength(1);
    afterSpy.mockRestore();

    response.emit('drain');
    await vi.waitFor(() =>
      expect(response.frames.join('')).toContain(w.conversationId),
    );

    response.emit('close');
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    expect(bus.listenerCount(w.tenantId)).toBe(0);
    bus.onModuleDestroy();
  });

  // AUD-06: Nest closes the HTTP server after beforeApplicationShutdown and
  // waits for open connections; a stream left open (up to 15 min) would hold
  // the stop until the container is killed, before the pools are closed.
  it('ends every open stream before the HTTP server closes (AUD-06)', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const controller = controllerWith(bus);
    const responses = [new FakeResponse(), new FakeResponse()];
    for (const response of responses)
      await controller.stream(
        { principal: s.principal } as never,
        response as never,
        undefined,
        undefined,
      );
    expect(openStreams(w.tenantId, w.operatorId)).toBe(2);

    controller.beforeApplicationShutdown();
    controller.beforeApplicationShutdown();

    expect(responses.every((response) => response.ended)).toBe(true);
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    expect(bus.listenerCount(w.tenantId)).toBe(0);
    bus.onModuleDestroy();
  });

  // AUD-08: a client that never drains is cut off once its queue passes
  // 256 KB; it replays the missed events from Last-Event-ID on reconnect.
  it('disconnects a client whose queued events pass the 256 KB bound', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const response = new FakeResponse();
    response.blockNextWrite = true;
    await controllerWith(bus).stream(
      { principal: s.principal } as never,
      response as never,
      undefined,
      undefined,
    );
    expect(response.frames).toEqual(['retry: 3000\n\n']);

    // About 130 bytes a frame: 3,000 events queue about 390 KB.
    const many = Array.from({ length: 3_000 }, (_, i) => ({
      id: String(1_000_000 + i),
      type: 'conversation.updated',
      conversationId: w.conversationId,
      handoverId: null,
      messageId: null,
    }));
    const afterSpy = vi
      .spyOn(events, 'after')
      .mockResolvedValueOnce({ events: many, gap: false });
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    await bus.tick();
    await vi.waitFor(() => expect(response.ended).toBe(true));
    afterSpy.mockRestore();

    // Nothing was written past the blocked frame, and every resource is freed.
    expect(response.frames).toHaveLength(1);
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    expect(bus.listenerCount(w.tenantId)).toBe(0);
    bus.onModuleDestroy();
  });

  it('never sends an unknown or malformed persisted event: it resyncs, advances the cursor and keeps delivering', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const response = new FakeResponse();
    await controllerWith(bus).stream(
      { principal: s.principal } as never,
      response as never,
      undefined,
      undefined,
    );
    const poison = await db.inboxEvent.create({
      data: {
        tenantId: w.tenantId,
        type: 'conversation.deleted',
        conversationId: w.conversationId,
      },
    });
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    await bus.tick();
    await vi.waitFor(() =>
      expect(response.frames.join('')).toContain('event: conversation.updated'),
    );
    const text = response.frames.join('');
    expect(text).not.toContain('conversation.deleted');
    expect(text).toContain(`id: ${poison.id}\nevent: resync\ndata: {}\n\n`);
    response.emit('close');
    bus.onModuleDestroy();
  });

  it('closes streams after logout, expiry, idle expiry, or operator deactivation', async () => {
    for (const invalidation of [
      'logout',
      'expiry',
      'idle expiry',
      'deactivation',
    ] as const) {
      const w = await world();
      const s = await signIn(w);
      const bus = new InboxEventBus(prisma, privileged);
      const response = new FakeResponse();
      await controllerWith(bus).stream(
        { principal: s.principal } as never,
        response as never,
        undefined,
        undefined,
      );
      expect(response.status).toBe(200);

      if (invalidation === 'logout') {
        await sessions.logout(s.principal.sessionId, w.tenantId);
      } else if (invalidation === 'expiry') {
        await db.operatorSession.update({
          where: { id: s.principal.sessionId },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
      } else if (invalidation === 'idle expiry') {
        await db.operatorSession.update({
          where: { id: s.principal.sessionId },
          data: { lastSeenAt: new Date(Date.now() - policy.idleTtlMs - 1000) },
        });
      } else {
        await db.operator.update({
          where: { id: w.operatorId },
          data: { isActive: false },
        });
      }
      await db.conversation.update({
        where: { id: w.conversationId },
        data: { state: 'BOT_ACTIVE' },
      });
      await bus.tick();

      await vi.waitFor(() => expect(response.ended).toBe(true));
      expect(response.frames.some((frame) => frame.startsWith('event:'))).toBe(
        false,
      );
      expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
      expect(bus.listenerCount(w.tenantId)).toBe(0);
      bus.onModuleDestroy();
    }
  });

  it('limits concurrent streams per operator and frees them on close', async () => {
    const w = await world();
    const s = await signIn(w);
    const bus = new InboxEventBus(prisma, privileged);
    const controller = controllerWith(bus);
    const streams: FakeResponse[] = [];
    for (let i = 0; i < 5; i += 1) {
      const response = new FakeResponse();
      await controller.stream(
        { principal: s.principal } as never,
        response as never,
        undefined,
        undefined,
      );
      streams.push(response);
    }
    const sixth = new FakeResponse();
    await controller.stream(
      { principal: s.principal } as never,
      sixth as never,
      undefined,
      undefined,
    );
    expect(sixth.status).toBe(429);
    streams[0].emit('close');
    const again = new FakeResponse();
    await controller.stream(
      { principal: s.principal } as never,
      again as never,
      undefined,
      undefined,
    );
    expect(again.status).toBe(200);
    for (const response of [...streams, again]) response.emit('close');
    expect(openStreams(w.tenantId, w.operatorId)).toBe(0);
    bus.onModuleDestroy();
  });

  it('streams only its own tenant’s events, also with a Last-Event-ID taken from another tenant', async () => {
    const a = await world();
    const b = await world();
    const sa = await signIn(a);
    const bus = new InboxEventBus(prisma, privileged);
    const before = await events.latestId(a.tenantId);
    await db.conversation.update({
      where: { id: b.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    const bEvents = (await events.after(b.tenantId, before)).events;
    expect(bEvents.length).toBeGreaterThan(0);
    // Adversarial resume: tenant A replays from 0 and from B's own event id.
    const streams: FakeResponse[] = [];
    for (const lastEventId of ['0', String(bEvents[0]!.id)]) {
      const response = new FakeResponse();
      await controllerWith(bus).stream(
        { principal: sa.principal } as never,
        response as never,
        lastEventId,
        undefined,
      );
      expect(response.status).toBe(200);
      streams.push(response);
    }
    await db.conversation.update({
      where: { id: a.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    await db.conversation.update({
      where: { id: b.conversationId },
      data: { state: 'CLOSED' },
    });
    await bus.tick();
    for (const response of streams)
      await vi.waitFor(() =>
        expect(response.frames.join('')).toContain(a.conversationId),
      );
    for (const response of streams) {
      expect(response.frames.join('')).not.toContain(b.conversationId);
      response.emit('close');
    }
    bus.onModuleDestroy();
  });
});

describe('channels list', () => {
  it('shows only the own tenant accounts and never a key, credential or chat id', async () => {
    const a = await world();
    const b = await world();
    await db.channelAccount.update({
      where: { id: a.accountId },
      data: {
        credentialRef: 'env:SECRET_TOKEN_NAME',
        webhookSecretRef: 'env:SECRET_HOOK_NAME',
        operatorChatId: '-100123',
      },
    });
    const store = tenantScoped(
      new PrismaChannelSecretStore(
        prisma,
        new SecretCipher(
          createKeyring({
            SECRETS_MASTER_KEY: randomBytes(32).toString('base64'),
          }),
        ),
      ),
    );
    const owner = { tenantId: a.tenantId, channelAccountId: a.accountId };
    await store.put(owner, 'bot_token', 'PLAINTEXT_BOT_TOKEN');
    await store.put(owner, 'webhook_secret', 'PLAINTEXT_HOOK_SECRET');
    const s = await signIn(a);
    const result = await channelsController().list({
      principal: s.principal,
    } as never);
    expect(result.items.map((item) => item.id)).toEqual([a.accountId]);
    expect(result.items[0]).toMatchObject({
      channelType: 'telegram',
      status: 'ACTIVE',
      credentialSource: 'ui',
      credentialsConfigured: true,
      operatorGroupConfigured: true,
    });
    const text = JSON.stringify(result);
    for (const secret of [
      'SECRET_TOKEN_NAME',
      'SECRET_HOOK_NAME',
      '-100123',
      'PLAINTEXT_BOT_TOKEN',
      'PLAINTEXT_HOOK_SECRET',
    ])
      expect(text).not.toContain(secret);
    expect(text).not.toContain(b.accountId);
  });
});

function channelsController(
  overrides: Record<string, unknown> = {},
): ChannelsController {
  const settings: Record<string, unknown> = {
    NODE_ENV: 'development',
    LLM_PROVIDER: 'mock',
    LLM_TRUSTED_PROVIDERS: ['mock'],
    LLM_ALLOW_REAL_CUSTOMER_DATA: false,
    ...overrides,
  };
  return tenantScoped(
    new ChannelsController(
      prisma,
      { get: (key: string) => settings[key] } as never,
      new PrismaChannelSecretStore(prisma, undefined),
    ),
  );
}

describe('assistant mode', () => {
  it('blocks drafts and live on a disabled Instagram account without changing the active Telegram account', async () => {
    const admin = await world('ADMIN');
    const signed = await signIn(admin);
    const as = { principal: signed.principal } as never;
    const controller = channelsController();
    const instagram = await db.channelAccount.create({
      data: {
        tenantId: admin.tenantId,
        channelType: 'instagram',
        externalAccountId: randomUUID(),
        status: 'DISABLED',
        agentMode: 'LIVE',
      },
    });
    await controller.setMode(as, admin.accountId, { mode: 'LIVE' });
    const { items } = await controller.list(as);
    expect(items.find(({ id }) => id === instagram.id)).toMatchObject({
      status: 'DISABLED',
      agentMode: 'OFF',
      effectiveMode: 'OFF',
      modeRefusals: {
        SHADOW: 'CHANNEL_INACTIVE',
        LIVE: 'CHANNEL_INACTIVE',
      },
    });
    for (const mode of ['SHADOW', 'LIVE']) {
      await expect(
        controller.setMode(as, instagram.id, { mode }),
      ).rejects.toMatchObject({
        response: { code: 'MODE_REFUSED', reason: 'CHANNEL_INACTIVE' },
      });
    }
    expect(items.find(({ id }) => id === admin.accountId)).toMatchObject({
      status: 'ACTIVE',
      effectiveMode: 'LIVE',
    });

    await db.channelAccount.update({
      where: { id: admin.accountId },
      data: { status: 'DISABLED', agentMode: 'OFF' },
    });
    const activate = (): Promise<boolean> =>
      runWithTenant(admin.tenantId, () =>
        activateChannelAccount(prisma, admin.tenantId, instagram.id),
      );
    // Rows saved before the fix can still hold LIVE while disabled.
    await expect(activate()).resolves.toBe(true);
    const afterEnable = await controller.list(as);
    expect(
      afterEnable.items.find(({ id }) => id === instagram.id),
    ).toMatchObject({
      status: 'ACTIVE',
      effectiveMode: 'OFF',
    });
    await controller.setMode(as, instagram.id, { mode: 'SHADOW' });
    await expect(activate()).resolves.toBe(true);
    const afterRetry = await controller.list(as);
    expect(
      afterRetry.items.find(({ id }) => id === instagram.id),
    ).toMatchObject({
      status: 'ACTIVE',
      effectiveMode: 'SHADOW',
    });
  });

  it('an activation whose follow-up write fails leaves the account disabled (AUD-04)', async () => {
    const admin = await world('ADMIN');
    const instagram = await db.channelAccount.create({
      data: {
        tenantId: admin.tenantId,
        channelType: 'instagram',
        externalAccountId: randomUUID(),
        status: 'DISABLED',
      },
    });
    // Free the channel slot the active Telegram account holds.
    await db.channelAccount.update({
      where: { id: admin.accountId },
      data: { status: 'DISABLED' },
    });
    await expect(
      runWithTenant(admin.tenantId, () =>
        activateChannelAccount(
          prisma,
          admin.tenantId,
          instagram.id,
          undefined,
          () => Promise.reject(new Error('audit down')),
        ),
      ),
    ).rejects.toThrow('audit down');
    const row = await db.channelAccount.findUniqueOrThrow({
      where: { id: instagram.id },
    });
    expect(row.status).toBe('DISABLED');
  });

  it('only an owner or admin may change it; the change is checked, scoped and audited', async () => {
    const op = await world('OPERATOR');
    const admin = await world('ADMIN');
    const other = await world('ADMIN');
    const asOp = await signIn(op);
    const asAdmin = await signIn(admin);
    const controller = channelsController();
    await expect(
      controller.setMode({ principal: asOp.principal } as never, op.accountId, {
        mode: 'SHADOW',
      }),
    ).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    await expect(
      controller.setMode(
        { principal: asAdmin.principal } as never,
        other.accountId,
        { mode: 'SHADOW' },
      ),
    ).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    await expect(
      controller.setMode(
        { principal: asAdmin.principal } as never,
        admin.accountId,
        { mode: 'ON' },
      ),
    ).rejects.toMatchObject({ response: { code: 'INVALID_BODY' } });
    const changed = await controller.setMode(
      { principal: asAdmin.principal } as never,
      admin.accountId,
      { mode: 'LIVE' },
    );
    expect(changed.agentMode).toBe('LIVE');
    const row = await db.channelAccount.findUniqueOrThrow({
      where: { id: admin.accountId },
    });
    expect(row.agentMode).toBe('LIVE');
    const audit = await db.auditEvent.findMany({
      where: { tenantId: admin.tenantId, action: 'channel.agent_mode_changed' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0].safeInputSummary).toEqual({ from: 'OFF', to: 'LIVE' });
    expect(
      (
        await db.channelAccount.findUniqueOrThrow({
          where: { id: other.accountId },
        })
      ).agentMode,
    ).toBe('OFF');
  });

  it('allows LIVE without a Telegram group and still refuses untrusted providers', async () => {
    const w = await world('ADMIN');
    const s = await signIn(w);
    const production = channelsController({ NODE_ENV: 'production' });
    const enabled = await production.setMode(
      { principal: s.principal } as never,
      w.accountId,
      { mode: 'LIVE' },
    );
    expect(enabled).toMatchObject({
      agentMode: 'LIVE',
      effectiveMode: 'LIVE',
      operatorGroupConfigured: false,
    });
    const untrusted = channelsController({
      LLM_PROVIDER: 'gemini',
      LLM_TRUSTED_PROVIDERS: ['mock'],
    });
    const listed = await untrusted.list({ principal: s.principal } as never);
    expect(listed.items[0].modeRefusals).toEqual({
      LIVE: 'UNTRUSTED_PROVIDER',
      SHADOW: 'UNTRUSTED_REAL_DATA',
    });
    expect(
      (
        await db.channelAccount.findUniqueOrThrow({
          where: { id: w.accountId },
        })
      ).agentMode,
    ).toBe('LIVE');
    // Turning the assistant off is always allowed.
    const off = await untrusted.setMode(
      { principal: s.principal } as never,
      w.accountId,
      { mode: 'OFF' },
    );
    expect(off.agentMode).toBe('OFF');
  });

  it('lists what a stored LIVE really runs as: SHADOW on a test account, HOLD on a real one', async () => {
    const w = await world('ADMIN');
    const s = await signIn(w);
    await db.channelAccount.update({
      where: { id: w.accountId },
      data: { agentMode: 'LIVE' },
    });
    const untrusted = channelsController({
      LLM_PROVIDER: 'gemini',
      LLM_TRUSTED_PROVIDERS: ['mock'],
    });
    const [real] = (await untrusted.list({ principal: s.principal } as never))
      .items;
    expect(real).toMatchObject({
      agentMode: 'LIVE',
      effectiveMode: 'HOLD',
      effectiveReason: 'UNTRUSTED_PROVIDER',
    });
    await db.channelAccount.update({
      where: { id: w.accountId },
      data: { isTestAccount: true },
    });
    const [test] = (await untrusted.list({ principal: s.principal } as never))
      .items;
    expect(test).toMatchObject({
      agentMode: 'LIVE',
      effectiveMode: 'SHADOW',
      effectiveReason: 'UNTRUSTED_PROVIDER',
    });
  });
});

describe('FAQ import', () => {
  const controller = (): KnowledgeFaqController =>
    tenantScoped(
      new KnowledgeFaqController(
        prisma,
        new KnowledgeService(prisma),
        new HashingEmbeddingProvider(),
      ),
    );

  it('creates, updates by question instead of duplicating, and reports bad entries one by one', async () => {
    const w = await world('ADMIN');
    const s = await signIn(w);
    const request = { principal: s.principal } as never;
    const c = controller();
    const batch = [
      { question: 'Where are you?', answer: 'Tashkent.', language: 'en' },
      { question: 'Opening hours?', answer: '9 to 6.' },
      { question: 'x', answer: 'too short question' },
      'not an object',
    ];
    const first = await c.import(request, {
      entries: batch,
      confirmProviderMayReadText: true,
    });
    expect(first).toEqual({
      created: 2,
      updated: 0,
      failed: [
        { index: 2, code: 'INVALID_ENTRY' },
        { index: 3, code: 'INVALID_ENTRY' },
      ],
    });
    const again = await c.import(request, {
      entries: [
        { question: '  where ARE   you? ', answer: 'Samarkand now.' },
        batch[1],
      ],
      confirmProviderMayReadText: true,
    });
    expect(again).toEqual({ created: 0, updated: 2, failed: [] });
    const listed = await c.list(request);
    expect(listed.items).toHaveLength(2);
    expect(
      listed.items.find(
        (item) => item.question.toLowerCase() === 'where are you?',
      )?.answer,
    ).toBe('Samarkand now.');
  });

  it('needs the writer role, consent, a batch within the limit and an embedder', async () => {
    const op = await world('OPERATOR');
    const admin = await world('ADMIN');
    const asOp = { principal: (await signIn(op)).principal } as never;
    const asAdmin = { principal: (await signIn(admin)).principal } as never;
    const c = controller();
    const entries = [{ question: 'Fine question', answer: 'Fine.' }];
    await expect(
      c.import(asOp, { entries, confirmProviderMayReadText: true }),
    ).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    for (const bad of [
      { entries, confirmProviderMayReadText: false },
      { entries: [], confirmProviderMayReadText: true },
      {
        entries: Array.from({ length: 26 }, () => entries[0]),
        confirmProviderMayReadText: true,
      },
    ])
      await expect(c.import(asAdmin, bad)).rejects.toMatchObject({
        response: { code: 'INVALID_BODY' },
      });
    await expect(
      tenantScoped(
        new KnowledgeFaqController(
          prisma,
          new KnowledgeService(prisma),
          undefined,
        ),
      ).import(asAdmin, { entries, confirmProviderMayReadText: true }),
    ).rejects.toMatchObject({ response: { code: 'KNOWLEDGE_DISABLED' } });
  });

  it('keeps imports per tenant: the same question in another tenant is a separate entry and never touches the first tenant', async () => {
    const a = await world('ADMIN');
    const b = await world('ADMIN');
    const asA = { principal: (await signIn(a)).principal } as never;
    const asB = { principal: (await signIn(b)).principal } as never;
    const c = controller();
    const question = 'Do you have parking?';
    expect(
      await c.import(asA, {
        entries: [
          { question, answer: 'Yes, free.' },
          { question: 'Only in tenant A?', answer: 'A only.' },
        ],
        confirmProviderMayReadText: true,
      }),
    ).toEqual({ created: 2, updated: 0, failed: [] });
    const snapshot = async (): Promise<unknown> => ({
      documents: await db.knowledgeDocument.findMany({
        where: { tenantId: a.tenantId },
        orderBy: { source: 'asc' },
      }),
      chunks: await db.knowledgeChunk.findMany({
        where: { tenantId: a.tenantId },
        orderBy: [{ documentId: 'asc' }, { ordinal: 'asc' }],
        select: { id: true, documentId: true, ordinal: true, text: true },
      }),
    });
    const aBefore = await snapshot();
    const aParking = (await c.list(asA)).items.find(
      (item) => item.question === question,
    )!;

    // B imports the same question (other case and spacing) with its own answer:
    // a new entry for B, not an update of A's.
    expect(
      await c.import(asB, {
        entries: [{ question: '  do YOU have   parking? ', answer: 'No.' }],
        confirmProviderMayReadText: true,
      }),
    ).toEqual({ created: 1, updated: 0, failed: [] });
    // B importing again updates only B's own entry.
    expect(
      await c.import(asB, {
        entries: [{ question, answer: 'Paid now.' }],
        confirmProviderMayReadText: true,
      }),
    ).toEqual({ created: 0, updated: 1, failed: [] });

    const listedB = (await c.list(asB)).items;
    expect(listedB).toHaveLength(1);
    expect(listedB[0]).toMatchObject({ answer: 'Paid now.' });
    expect(listedB[0].id).not.toBe(aParking.id);
    const listedA = (await c.list(asA)).items;
    expect(listedA).toHaveLength(2);
    expect(listedA.find((item) => item.id === aParking.id)?.answer).toBe(
      'Yes, free.',
    );
    // A's stored documents and chunks are byte for byte what they were.
    expect(await snapshot()).toEqual(aBefore);
    // B's work is audited only under B; nothing was written under A by B.
    expect(
      await db.auditEvent.count({
        where: { tenantId: a.tenantId, actorId: b.operatorId },
      }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({
        where: {
          tenantId: b.tenantId,
          action: { startsWith: 'knowledge.faq_' },
        },
      }),
    ).toBe(2);
  });
});

describe('FAQ knowledge', () => {
  const faqController = (enabled = true): KnowledgeFaqController =>
    tenantScoped(
      new KnowledgeFaqController(
        prisma,
        new KnowledgeService(prisma),
        enabled ? new HashingEmbeddingProvider() : undefined,
      ),
    );
  const entry = {
    question: '  How   long is the   course? ',
    answer: 'Three months,\n  two evenings a week.',
    language: 'en' as const,
    regulated: false,
    confirmProviderMayReadText: true as const,
  };

  it('creates, reads back exactly, updates and withdraws an entry, per tenant, with audit', async () => {
    const a = await world('ADMIN');
    const b = await world('ADMIN');
    const sa = await signIn(a);
    const sb = await signIn(b);
    const controller = faqController();
    const { id } = await controller.create(
      { principal: sa.principal } as never,
      entry,
    );
    let listed = await controller.list({ principal: sa.principal } as never);
    expect(listed.embeddingsConfigured).toBe(true);
    expect(listed.items).toMatchObject([
      {
        id,
        question: 'How long is the course?',
        answer: 'Three months, two evenings a week.',
        language: 'en',
        regulated: false,
      },
    ]);
    expect(
      (await controller.list({ principal: sb.principal } as never)).items,
    ).toEqual([]);
    await expect(
      controller.update({ principal: sb.principal } as never, id, entry),
    ).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    await controller.update({ principal: sa.principal } as never, id, {
      ...entry,
      answer: 'Four months.',
    });
    listed = await controller.list({ principal: sa.principal } as never);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].answer).toBe('Four months.');
    await controller.remove({ principal: sa.principal } as never, id);
    expect(
      (await controller.list({ principal: sa.principal } as never)).items,
    ).toEqual([]);
    const actions = (
      await db.auditEvent.findMany({
        where: { tenantId: a.tenantId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((row) => row.action);
    expect(actions).toEqual([
      'knowledge.faq_created',
      'knowledge.faq_updated',
      'knowledge.faq_deleted',
    ]);
  });

  it('refuses writers without the role, missing consent, oversize text and a missing embedder', async () => {
    const op = await world('OPERATOR');
    const admin = await world('ADMIN');
    const asOp = await signIn(op);
    const asAdmin = await signIn(admin);
    const controller = faqController();
    await expect(
      controller.create({ principal: asOp.principal } as never, entry),
    ).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    // Operators may read.
    await expect(
      controller.list({ principal: asOp.principal } as never),
    ).resolves.toMatchObject({ items: [] });
    for (const bad of [
      { ...entry, confirmProviderMayReadText: false },
      { ...entry, answer: 'x'.repeat(601) },
      { ...entry, question: 'ab' },
    ])
      await expect(
        controller.create({ principal: asAdmin.principal } as never, bad),
      ).rejects.toMatchObject({ response: { code: 'INVALID_BODY' } });
    await expect(
      faqController(false).create(
        { principal: asAdmin.principal } as never,
        entry,
      ),
    ).rejects.toMatchObject({ response: { code: 'KNOWLEDGE_DISABLED' } });
    expect(
      (await controller.list({ principal: asAdmin.principal } as never)).items,
    ).toEqual([]);
  });
});

describe('contacts list', () => {
  it('lists only the own tenant, hides erased contacts and internals, searches and pages', async () => {
    const a = await world();
    const b = await world();
    for (let i = 0; i < 3; i += 1)
      await db.contact.create({
        data: {
          tenantId: a.tenantId,
          channelAccountId: a.accountId,
          providerUserId: `extra-${i}-${randomUUID()}`,
          name: `Zed ${i}`,
          phone: `+99890000000${i}`,
        },
      });
    await db.contact.create({
      data: {
        tenantId: a.tenantId,
        channelAccountId: a.accountId,
        providerUserId: `gone-${randomUUID()}`,
        name: 'Zed erased',
        deletedAt: new Date(),
      },
    });
    const s = await signIn(a);
    const controller = tenantScoped(
      new ContactsController(prisma, {
        erase: async () => {
          throw new Error('not used');
        },
      } as never),
    );
    const request = { principal: s.principal } as never;
    const first = await controller.list(request, { limit: '2' });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await controller.list(request, {
      limit: '2',
      cursor: first.nextCursor!,
    });
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const all = await controller.list(request, { limit: '50' });
    expect(all.items).toHaveLength(4);
    expect(all.items.map((item) => item.name)).not.toContain('Zed erased');
    expect(JSON.stringify(all)).not.toContain('providerUserId');
    expect(all.items.find((item) => item.id === w(a))?.conversationCount).toBe(
      1,
    );
    const found = await controller.list(request, { q: 'zed 1' });
    expect(found.items.map((item) => item.name)).toEqual(['Zed 1']);
    const byPhone = await controller.list(request, { q: '900000002' });
    expect(byPhone.items.map((item) => item.name)).toEqual(['Zed 2']);
    const other = await controller.list(
      { principal: (await signIn(b)).principal } as never,
      { q: 'Zed' },
    );
    expect(other.items).toEqual([]);
    await expect(
      controller.list(request, { cursor: 'not-a-uuid' }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_QUERY' } });
  });
});

/** The fixture contact of a world. */
const w = (world_: World): string => world_.contactId;

describe('knowledge documents', () => {
  const docs = (enabled = true): KnowledgeDocumentsController =>
    tenantScoped(
      new KnowledgeDocumentsController(
        prisma,
        new KnowledgeService(prisma),
        enabled ? new HashingEmbeddingProvider() : undefined,
      ),
    );
  const policy = {
    title: '  Refund   policy ',
    text: `Refunds are possible within 14 days.\n\n${'Details of the policy. '.repeat(80)}`,
    language: 'en' as const,
    regulated: true,
    confirmProviderMayReadText: true as const,
  };

  it('uploads, lists with chunk counts, replaces by title, withdraws; scoped, audited; FAQ is not a document', async () => {
    const a = await world('ADMIN');
    const b = await world('ADMIN');
    const sa = { principal: (await signIn(a)).principal } as never;
    const sb = { principal: (await signIn(b)).principal } as never;
    const c = docs();
    const first = await c.upload(sa, policy);
    expect(first.replaced).toBe(false);
    expect(first.chunks).toBeGreaterThan(1);
    // A FAQ entry in the same tenant never shows up as a document.
    await tenantScoped(
      new KnowledgeFaqController(
        prisma,
        new KnowledgeService(prisma),
        new HashingEmbeddingProvider(),
      ),
    ).create(sa, {
      question: 'Is there a refund?',
      answer: 'Yes.',
      confirmProviderMayReadText: true,
    });
    let listed = await c.list(sa);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      id: first.id,
      title: 'Refund policy',
      regulated: true,
      origin: 'upload',
      chunks: first.chunks,
    });
    expect((await c.list(sb)).items).toEqual([]);
    const again = await c.upload(sa, {
      ...policy,
      title: 'refund POLICY',
      text: 'Short new text.',
    });
    expect(again).toMatchObject({ id: first.id, replaced: true, chunks: 1 });
    listed = await c.list(sa);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].preview).toBe('Short new text.');
    await expect(c.remove(sb, first.id)).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
    await c.remove(sa, first.id);
    expect((await c.list(sa)).items).toEqual([]);
    const actions = (
      await db.auditEvent.findMany({
        where: { tenantId: a.tenantId, entityType: 'knowledge_document' },
        orderBy: { createdAt: 'asc' },
      })
    ).map((row) => row.action);
    expect(actions).toEqual([
      'knowledge.document_uploaded',
      'knowledge.document_replaced',
      'knowledge.document_deleted',
    ]);
  });

  it('reads and edits a document: stored content, legacy rebuild, same id, roles, scope, title clash', async () => {
    const a = await world('ADMIN');
    const op = await world('OPERATOR');
    const b = await world('ADMIN');
    const sa = { principal: (await signIn(a)).principal } as never;
    const sop = { principal: (await signIn(op)).principal } as never;
    const sb = { principal: (await signIn(b)).principal } as never;
    const c = docs();
    const text = `Refunds are possible within 14 days.\n\n${Array.from(
      { length: 60 },
      (_, i) => `Rule ${i} of the refund policy applies to order ${i * 7}.`,
    ).join(' ')}`;
    const first = await c.upload(sa, { ...policy, text });
    expect(await c.read(sa, first.id)).toMatchObject({
      id: first.id,
      title: 'Refund policy',
      text,
      language: 'en',
      regulated: true,
    });
    // Legacy: no stored content, text is rebuilt from the chunks.
    await db.knowledgeDocument.update({
      where: { id: first.id },
      data: { content: null },
    });
    const legacy = (await c.read(sa, first.id)).text;
    expect(legacy.replace(/\s+/gu, ' ')).toBe(text.replace(/\s+/gu, ' '));
    // Edit keeps the id and re-ingests; a rename keeps working with upload.
    const edited = await c.update(sa, first.id, {
      ...policy,
      title: 'Returns policy',
      text: 'Returns are possible within 30 days.',
    });
    expect(edited).toEqual({ id: first.id, chunks: 1 });
    expect(await c.read(sa, first.id)).toMatchObject({
      title: 'Returns policy',
      text: 'Returns are possible within 30 days.',
    });
    expect(
      await c.upload(sa, { ...policy, title: 'returns POLICY', text: 'New.' }),
    ).toMatchObject({ id: first.id, replaced: true });
    const old = await c.upload(sa, { ...policy, title: 'Refund policy' });
    expect(old.id).not.toBe(first.id);
    expect((await c.list(sa)).items).toHaveLength(2);
    await expect(
      c.update(sa, old.id, { ...policy, title: ' returns   policy ' }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_TITLE_EXISTS' } });
    await expect(c.update(sop, first.id, policy)).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    await expect(c.update(sb, first.id, policy)).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
    await expect(c.read(sb, first.id)).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
    const actions = (
      await db.auditEvent.findMany({
        where: { tenantId: a.tenantId, entityId: first.id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((row) => row.action);
    expect(actions).toContain('knowledge.document_updated');
  });

  it('needs the writer role, consent, sane sizes and an embedder; the FAQ cannot be deleted here', async () => {
    const op = await world('OPERATOR');
    const admin = await world('ADMIN');
    const asOp = { principal: (await signIn(op)).principal } as never;
    const asAdmin = { principal: (await signIn(admin)).principal } as never;
    await expect(docs().upload(asOp, policy)).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    for (const bad of [
      { ...policy, confirmProviderMayReadText: false },
      { ...policy, title: 'x' },
      { ...policy, text: '' },
      { ...policy, text: 'a'.repeat(40_001) },
      { ...policy, topic: '<script>' },
    ])
      await expect(docs().upload(asAdmin, bad)).rejects.toMatchObject({
        response: { code: 'INVALID_BODY' },
      });
    await expect(docs(false).upload(asAdmin, policy)).rejects.toMatchObject({
      response: { code: 'KNOWLEDGE_DISABLED' },
    });
    const faq = await tenantScoped(
      new KnowledgeFaqController(
        prisma,
        new KnowledgeService(prisma),
        new HashingEmbeddingProvider(),
      ),
    ).create(asAdmin, {
      question: 'Is this a document?',
      answer: 'No.',
      confirmProviderMayReadText: true,
    });
    const faqDoc = await db.knowledgeDocument.findFirstOrThrow({
      where: { tenantId: admin.tenantId, source: `faq:${faq.id}` },
    });
    await expect(docs().remove(asAdmin, faqDoc.id)).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
  });

  describe('lead pipeline', () => {
    const controller = tenantScoped(
      new LeadPipelineController(
        prisma,
        new TagsService(prisma),
        new CustomFieldsService(prisma),
        new ManualLeadService(prisma),
        new LeadArchiveService(prisma),
      ),
    );

    function as(w: World, role: InboxPrincipal['role']): InboxRequest {
      return {
        method: 'GET',
        headers: {},
        principal: {
          tenantId: w.tenantId,
          operatorId: w.operatorId,
          role,
          sessionId: randomUUID(),
        },
      };
    }

    it('starts leads in New, keeps score separate, and scopes stages by tenant', async () => {
      const a = await world('ADMIN');
      const b = await world('ADMIN');
      const stagesA = await controller.stages(as(a, 'ADMIN'));
      const stagesB = await controller.stages(as(b, 'ADMIN'));
      expect(stagesA.map((stage) => stage.code)).toEqual([
        'NEW',
        'CONTACTED',
        'QUALIFIED',
        'PROPOSAL',
        'NEGOTIATION',
        'WON',
        'LOST',
      ]);
      expect(stagesA.map((stage) => stage.kind)).toEqual([
        'OPEN',
        'OPEN',
        'OPEN',
        'OPEN',
        'OPEN',
        'WON',
        'LOST',
      ]);
      expect(stagesA[0]?.id).not.toBe(stagesB[0]?.id);

      const added = await controller.createStage(as(a, 'ADMIN'), {
        name: 'Qualified',
      });
      const renamed = await controller.renameStage(as(a, 'ADMIN'), added.id, {
        name: 'In discussion',
      });
      expect(renamed.name).toBe('In discussion');

      await db.lead.create({
        data: {
          tenantId: a.tenantId,
          contactId: a.contactId,
          conversationId: a.conversationId,
          pipelineStageId: stagesA[0]!.id,
          score: 'HOT',
          summary: 'test',
          requirements: {},
          idempotencyKey: `pipeline-${randomUUID()}`,
        },
      });
      const first = await controller.list(as(a, 'ADMIN'), {
        stageId: stagesA[0]!.id,
      });
      expect(first.items).toHaveLength(1);
      expect(first.items[0]?.score).toBe('HOT');
      expect(first.items[0]?.conversation.channelType).toBe('telegram');

      const moved = await controller.move(as(a, 'ADMIN'), first.items[0]!.id, {
        stageId: renamed.id,
      });
      expect(moved.pipelineStageId).toBe(renamed.id);
      expect(
        (await controller.list(as(a, 'ADMIN'), { stageId: stagesA[0]!.id }))
          .items,
      ).toHaveLength(0);
      expect(
        (await controller.list(as(a, 'ADMIN'), { stageId: renamed.id })).items,
      ).toHaveLength(1);
      expect(
        (await controller.list(as(b, 'ADMIN'), { stageId: stagesB[0]!.id }))
          .items,
      ).toHaveLength(0);
      await expect(
        controller.move(as(a, 'ADMIN'), moved.id, {
          stageId: stagesB[0]!.id,
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('restricts stage configuration to managers and lead moves to non-viewers', async () => {
      const w = await world('OPERATOR');
      const stages = await controller.stages(as(w, 'OPERATOR'));
      await expect(
        controller.createStage(as(w, 'OPERATOR'), { name: 'Follow up' }),
      ).rejects.toMatchObject({ status: 403 });

      const viewer = await db.operator.create({
        data: {
          tenantId: w.tenantId,
          displayName: 'Viewer',
          role: 'VIEWER',
        },
      });
      const viewerRequest: InboxRequest = {
        method: 'PATCH',
        headers: {},
        principal: {
          tenantId: w.tenantId,
          operatorId: viewer.id,
          role: 'VIEWER',
          sessionId: randomUUID(),
        },
      };
      await expect(
        controller.move(viewerRequest, randomUUID(), {
          stageId: stages[0]!.id,
        }),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});

describe('lead board moves (ADR 037)', () => {
  const controller = tenantScoped(new LeadsController(prisma));
  const lead = (w: World): Promise<{ id: string }> =>
    db.lead.create({
      data: {
        tenantId: w.tenantId,
        contactId: w.contactId,
        conversationId: w.conversationId,
        score: 'COLD',
        summary: 's',
        requirements: {},
        crmSyncStatus: 'NOT_REQUIRED',
        idempotencyKey: `lead-${randomUUID()}`,
      },
      select: { id: true },
    });

  it('moves a lead between score and status columns without a hand-over, and lists it there', async () => {
    const w = await world();
    const s = await signIn(w);
    const request = { principal: s.principal } as never;
    await expect(
      controller.score(request, w.conversationId, { score: 'HOT' }),
    ).rejects.toMatchObject({ status: 409 });
    const { id } = await lead(w);

    expect(
      await controller.score(request, w.conversationId, { score: 'HOT' }),
    ).toEqual({ score: 'HOT' });
    expect(
      await controller.status(request, w.conversationId, {
        status: 'IN_PROGRESS',
      }),
    ).toEqual({ status: 'IN_PROGRESS' });
    expect(await db.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({
      score: 'HOT',
      scoreSetByOperator: true,
      status: 'IN_PROGRESS',
    });
    const hot = await read.list(s.principal, {
      scope: 'all',
      leadScore: 'HOT',
    });
    expect(hot.items.map((item) => item.id)).toContain(w.conversationId);
    expect(
      hot.items.find((item) => item.id === w.conversationId),
    ).toMatchObject({
      leadStatus: 'IN_PROGRESS',
      leadScoreSetByOperator: true,
    });
    const won = await read.list(s.principal, {
      scope: 'all',
      leadStatus: 'WON',
    });
    expect(won.items.map((item) => item.id)).not.toContain(w.conversationId);
    expect(
      await db.auditEvent.count({
        where: {
          tenantId: w.tenantId,
          entityId: id,
          action: {
            in: ['operator.set_lead_score', 'operator.set_lead_status'],
          },
        },
      }),
    ).toBe(2);

    await controller.score(request, w.conversationId, { score: null });
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id } })).scoreSetByOperator,
    ).toBe(false);
    await expect(
      controller.status(request, w.conversationId, { status: 'DONE' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses viewers and another tenant’s conversation', async () => {
    const viewer = await world('VIEWER');
    await lead(viewer);
    const sv = await signIn(viewer);
    await expect(
      controller.status(
        { principal: sv.principal } as never,
        viewer.conversationId,
        {
          status: 'WON',
        },
      ),
    ).rejects.toMatchObject({ status: 403 });

    const a = await world();
    const b = await world();
    await lead(b);
    const sa = await signIn(a);
    await expect(
      controller.status(
        { principal: sa.principal } as never,
        b.conversationId,
        {
          status: 'WON',
        },
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (
        await db.lead.findFirstOrThrow({
          where: { conversationId: b.conversationId },
        })
      ).status,
    ).toBe('NEW');
  });
});

describe('operator-initiated take-over (ADR 038)', () => {
  const requestGuard = new OperatorRequestGuard(
    new OperatorTokenGuard(prisma),
    guard,
  );
  const controller = tenantScoped(
    new OperatorCommandsController(new HandoverService(prisma)),
  );
  const as = async (s: { cookie: string; csrf: string }): Promise<never> => {
    const request = {
      method: 'POST',
      headers: { cookie: s.cookie, [CSRF_HEADER]: s.csrf },
    };
    await requestGuard.canActivate(context(request));
    return request as never;
  };

  it('takes a conversation the bot is answering, replies, and gives it back', async () => {
    const w = await world();
    await db.conversation.update({
      where: { id: w.conversationId },
      data: { state: 'BOT_ACTIVE' },
    });
    const s = await signIn(w);
    const key = `k-${randomUUID()}`;
    const taken = await controller.takeOverConversation(
      w.conversationId,
      key,
      await as(s),
    );
    expect(taken).toMatchObject({ status: 'ok', state: 'OPERATOR_ACTIVE' });
    const handoverId = (taken as { handoverId: string }).handoverId;
    expect(
      await db.handover.findUniqueOrThrow({ where: { id: handoverId } }),
    ).toMatchObject({
      reasonCode: 'OPERATOR_INITIATED',
      status: 'TAKEN',
      assignedOperatorId: w.operatorId,
      slaDueAt: null,
    });
    expect(
      await controller.takeOverConversation(w.conversationId, key, await as(s)),
    ).toMatchObject({ status: 'duplicate', handoverId });
    // Taking again with a new key is a no-op for the owner.
    expect(
      await controller.takeOverConversation(
        w.conversationId,
        `k-${randomUUID()}`,
        await as(s),
      ),
    ).toMatchObject({ status: 'ok', handoverId });

    expect(
      await controller.reply(
        handoverId,
        `k-${randomUUID()}`,
        { text: 'Salom, operatorman.' },
        await as(s),
      ),
    ).toMatchObject({ status: 'ok' });
    expect(
      await controller.returnToBot(
        handoverId,
        `k-${randomUUID()}`,
        await as(s),
      ),
    ).toMatchObject({ status: 'ok', state: 'BOT_ACTIVE' });
    expect(
      (await db.handover.findUniqueOrThrow({ where: { id: handoverId } }))
        .status,
    ).toBe('RESOLVED');
  });

  it('takes an open bot hand-over instead of creating another', async () => {
    const w = await world();
    const open = await db.handover.create({
      data: {
        tenantId: w.tenantId,
        conversationId: w.conversationId,
        reasonCode: 'COMPLAINT',
        summary: {},
      },
    });
    const s = await signIn(w);
    expect(
      await controller.takeOverConversation(
        w.conversationId,
        `k-${randomUUID()}`,
        await as(s),
      ),
    ).toMatchObject({ status: 'ok', handoverId: open.id });
    expect(
      await db.handover.count({ where: { conversationId: w.conversationId } }),
    ).toBe(1);
  });

  it('refuses viewers, other tenants and a conversation another operator holds', async () => {
    const viewer = await world('VIEWER');
    await expect(
      controller.takeOverConversation(
        viewer.conversationId,
        `k-${randomUUID()}`,
        await as(await signIn(viewer)),
      ),
    ).rejects.toMatchObject({ status: 403 });

    const a = await world();
    const b = await world();
    await expect(
      controller.takeOverConversation(
        b.conversationId,
        `k-${randomUUID()}`,
        await as(await signIn(a)),
      ),
    ).rejects.toMatchObject({ status: 404 });

    const other = await db.operator.create({
      data: { tenantId: a.tenantId, displayName: 'Other', role: 'OPERATOR' },
    });
    await db.conversation.update({
      where: { id: a.conversationId },
      data: { state: 'OPERATOR_ACTIVE', assignedOperatorId: other.id },
    });
    await expect(
      controller.takeOverConversation(
        a.conversationId,
        `k-${randomUUID()}`,
        await as(await signIn(a)),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});
