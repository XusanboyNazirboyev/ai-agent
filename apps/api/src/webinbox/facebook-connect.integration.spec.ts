import { config as loadEnv } from 'dotenv';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { FacebookOAuthClient } from '../channels/facebook/facebook-oauth.js';
import { InstagramGraphClient } from '../channels/instagram/instagram-graph.js';
import { OAuthStateLedger } from '../channels/instagram/instagram-oauth-state-ledger.js';
import { InstagramWebhookService } from '../channels/instagram/instagram-webhook.service.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import type { PrivilegedDatabase } from '../persistence/privileged-database.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { PrismaChannelSecretStore } from '../secrets/channel-secret-store.js';
import { createKeyring, SecretCipher } from '../secrets/secret-cipher.js';
import { FacebookConnectController } from './facebook-connect.controller.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Facebook connect tests require agentcore_test');
// RLS plan S8b: fixtures on the owner, the controller and the secret store on
// the app role under the tenant of the signed-in principal.
const db = ownerClient();
const app = appClient();
/** What PersistenceModule provides next to PrismaService (the owner here). */
const privileged = { db } as PrivilegedDatabase;
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

/** Generated per run: never real or credential-shaped literals. */
const CODE = `code-${randomBytes(12).toString('hex')}`;
const NO_PAGE_CODE = `code-${randomBytes(12).toString('hex')}`;
const USER_TOKEN = `test-${randomBytes(16).toString('hex')}`;
const PAGE_TOKEN = `test-${randomBytes(16).toString('hex')}`;
const SETTINGS: Record<string, unknown> = {
  NODE_ENV: 'development',
  LLM_PROVIDER: 'mock',
  LLM_TRUSTED_PROVIDERS: ['mock'],
  LLM_ALLOW_REAL_CUSTOMER_DATA: false,
  INSTAGRAM_APP_ID: String(randomInt(10 ** 9, 10 ** 10 - 1)),
  INSTAGRAM_APP_SECRET: randomBytes(16).toString('hex'),
  INSTAGRAM_VERIFY_TOKEN: randomBytes(16).toString('hex'),
  FACEBOOK_LOGIN_CONFIG_ID: String(randomInt(10 ** 9, 10 ** 10 - 1)),
  FACEBOOK_OAUTH_REDIRECT_URI:
    'https://app.example.test/channels/facebook/callback',
  INSTAGRAM_OAUTH_BASE_URL: 'https://oauth.example.test',
};

class MemoryLedger extends OAuthStateLedger {
  private readonly spent = new Set<string>();
  async consume(state: string): Promise<boolean> {
    if (this.spent.has(state)) return false;
    this.spent.add(state);
    return true;
  }
}

async function tenant(
  role: 'ADMIN' | 'OPERATOR' = 'ADMIN',
): Promise<{ tenantId: string; request: never }> {
  const created = await db.tenant.create({
    data: {
      slug: `fb-connect-${randomUUID()}`,
      name: 'Facebook connect fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'UTC',
      packKey: 'education',
      packVersion: '1',
    },
  });
  const operator = await db.operator.create({
    data: { tenantId: created.id, displayName: 'Admin', role },
  });
  return {
    tenantId: created.id,
    request: {
      principal: {
        tenantId: created.id,
        operatorId: operator.id,
        role,
        sessionId: randomUUID(),
      },
    } as never,
  };
}

/** A strict fake Graph API: only the documented Messenger connect calls. */
function setup(pageId = `1000${randomInt(10 ** 9, 10 ** 10 - 1)}`): {
  pageId: string;
  controller: FacebookConnectController;
  graph: InstagramGraphClient;
  store: PrismaChannelSecretStore;
  calls: { url: URL; method: string; body: string }[];
} {
  const calls: { url: URL; method: string; body: string }[] = [];
  const reply = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status });
  const request = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const parsed = new URL(String(url));
    const method = init?.method ?? 'GET';
    const body = String(init?.body ?? '');
    calls.push({ url: parsed, method, body });
    const q = parsed.searchParams;
    if (parsed.hostname !== 'graph.facebook.com') return reply(404, {});
    if (method === 'GET' && parsed.pathname === '/v27.0/oauth/access_token') {
      if (q.get('grant_type') === 'fb_exchange_token')
        return q.get('fb_exchange_token') === USER_TOKEN
          ? reply(200, { access_token: USER_TOKEN })
          : reply(400, { error: { code: 190 } });
      const known = [CODE, NO_PAGE_CODE].includes(q.get('code') ?? '');
      return known &&
        q.get('client_secret') === SETTINGS.INSTAGRAM_APP_SECRET &&
        q.get('redirect_uri') === SETTINGS.FACEBOOK_OAUTH_REDIRECT_URI
        ? reply(200, {
            access_token:
              q.get('code') === CODE ? USER_TOKEN : `${USER_TOKEN}x`,
          })
        : reply(400, { error: { code: 100, message: 'detail' } });
    }
    if (method === 'GET' && parsed.pathname === '/v27.0/me/accounts')
      return q.get('access_token') === USER_TOKEN
        ? reply(200, {
            data: [{ id: pageId, name: 'Demo shop', access_token: PAGE_TOKEN }],
          })
        : reply(200, { data: [] });
    if (
      method === 'POST' &&
      parsed.pathname === `/v27.0/${pageId}/subscribed_apps`
    ) {
      const form = new URLSearchParams(body);
      return form.get('access_token') === PAGE_TOKEN &&
        form.get('subscribed_fields') === 'messages,message_echoes'
        ? reply(200, { success: true })
        : reply(400, { error: { code: 190 } });
    }
    return reply(404, {});
  });
  const cipher = new SecretCipher(
    createKeyring({ SECRETS_MASTER_KEY: randomBytes(32).toString('base64') }),
  );
  const store = new PrismaChannelSecretStore(prisma, cipher);
  const config = { get: (key: string) => SETTINGS[key] } as never;
  const graph = new InstagramGraphClient(request as unknown as typeof fetch);
  const controller = tenantScoped(
    new FacebookConnectController(
      prisma,
      config,
      store,
      graph,
      new FacebookOAuthClient(
        config,
        cipher,
        request as unknown as typeof fetch,
      ),
      new MemoryLedger(),
      privileged,
    ),
  );
  return { pageId, controller, graph, store: tenantScoped(store), calls };
}

const stateOf = (s: ReturnType<typeof setup>, request: never): string =>
  new URL(s.controller.start(request).url).searchParams.get('state')!;

describe('connecting a Facebook Page for Messenger (ADR 040)', () => {
  it('connects the granted Page for this tenant, encrypted; enable subscribes it', async () => {
    const s = setup();
    const t = await tenant();
    expect(s.controller.setup(t.request)).toEqual({ oauth: true });
    const connected = await s.controller.complete(t.request, {
      code: CODE,
      state: stateOf(s, t.request),
    });
    expect(connected).toMatchObject({
      channelType: 'facebook',
      displayName: 'Demo shop',
      status: 'DISABLED',
      agentMode: 'OFF',
    });
    expect(JSON.stringify(connected)).not.toContain(PAGE_TOKEN);
    const owner = { tenantId: t.tenantId, channelAccountId: connected.id };
    expect(await s.store.get(owner, 'facebook_page_access_token')).toBe(
      PAGE_TOKEN,
    );
    const stored = await db.channelSecret.findFirstOrThrow({
      where: { channelAccountId: connected.id },
    });
    expect(JSON.stringify(stored)).not.toContain(PAGE_TOKEN);

    const enabled = await s.controller.enable(t.request, connected.id);
    expect(enabled.status).toBe('ACTIVE');
    const subscribe = s.calls.at(-1)!;
    expect(`${subscribe.method} ${subscribe.url.pathname}`).toBe(
      `POST /v27.0/${s.pageId}/subscribed_apps`,
    );
    const audit = await db.auditEvent.findMany({
      where: { tenantId: t.tenantId },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'channel.facebook_connected',
        'channel.facebook_enabled',
      ]),
    );
    expect(JSON.stringify(audit)).not.toContain(PAGE_TOKEN);
  });

  it('two parallel connects of the same Page end in one row, each audited (AUD-04)', async () => {
    const s = setup();
    const t = await tenant();
    const [a, b] = await Promise.all([
      s.controller.complete(t.request, {
        code: CODE,
        state: stateOf(s, t.request),
      }),
      s.controller.complete(t.request, {
        code: CODE,
        state: stateOf(s, t.request),
      }),
    ]);
    expect(a.id).toBe(b.id);
    expect(
      await db.channelAccount.count({ where: { tenantId: t.tenantId } }),
    ).toBe(1);
    const actions = (
      await db.auditEvent.findMany({ where: { tenantId: t.tenantId } })
    )
      .map((event) => event.action)
      .sort();
    expect(actions).toEqual([
      'channel.facebook_connected',
      'channel.facebook_reconnected',
    ]);
  });

  it('spends a state once and refuses a forged one, before calling Meta', async () => {
    const s = setup();
    const t = await tenant();
    const state = stateOf(s, t.request);
    await s.controller.complete(t.request, { code: CODE, state });
    const before = s.calls.length;
    for (const bad of [state, 'not-a-state'])
      await expect(
        s.controller.complete(t.request, { code: CODE, state: bad }),
      ).rejects.toMatchObject({ response: { code: 'OAUTH_STATE_INVALID' } });
    expect(s.calls).toHaveLength(before);
  });

  it('disconnects locally, keeps the inbox history, and reconnects the same Page', async () => {
    const s = setup();
    const t = await tenant();
    const connected = await s.controller.complete(t.request, {
      code: CODE,
      state: stateOf(s, t.request),
    });
    await s.controller.enable(t.request, connected.id);
    await db.channelAccount.update({
      where: { id: connected.id },
      data: { agentMode: 'LIVE' },
    });
    const inbox = new InstagramWebhookService(prisma, privileged);
    const event = {
      kind: 'text' as const,
      messageId: `mid.${randomUUID()}`,
      accountId: s.pageId,
      customerId: '10001',
      text: 'Hello',
      receivedAt: new Date(),
    };
    expect(await inbox.accept(event, 'facebook')).toBe('accepted');
    const other = await tenant();
    const operator = await tenant('OPERATOR');
    await expect(
      s.controller.disconnect(other.request, connected.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      s.controller.disconnect(operator.request, connected.id),
    ).rejects.toMatchObject({ status: 403 });

    const before = s.calls.length;
    await s.controller.disconnect(t.request, connected.id);
    expect(s.calls).toHaveLength(before);
    const owner = { tenantId: t.tenantId, channelAccountId: connected.id };
    expect(await s.store.exists(owner, 'facebook_page_access_token')).toBe(
      false,
    );
    expect(
      await db.channelAccount.findUnique({ where: { id: connected.id } }),
    ).toMatchObject({ status: 'DISABLED', agentMode: 'OFF' });
    expect(
      await inbox.accept(
        {
          ...event,
          messageId: `mid.${randomUUID()}`,
        },
        'facebook',
      ),
    ).toBe('ignored');
    expect(
      await db.message.count({
        where: {
          tenantId: t.tenantId,
          conversation: { channelAccountId: connected.id },
        },
      }),
    ).toBe(1);
    expect(
      await db.auditEvent.count({
        where: {
          tenantId: t.tenantId,
          action: 'channel.facebook_disconnected',
          entityId: connected.id,
        },
      }),
    ).toBe(1);
    await expect(
      s.controller.enable(t.request, connected.id),
    ).rejects.toMatchObject({ response: { code: 'NOT_CONNECTED' } });

    const reconnected = await s.controller.complete(t.request, {
      code: CODE,
      state: stateOf(s, t.request),
    });
    expect(reconnected).toMatchObject({
      id: connected.id,
      status: 'DISABLED',
      agentMode: 'OFF',
      credentialsConfigured: true,
    });
    expect((await s.controller.enable(t.request, connected.id)).status).toBe(
      'ACTIVE',
    );
  });

  it('does not reactivate a Page when disconnect wins during the Meta call', async () => {
    const s = setup();
    const t = await tenant();
    const connected = await s.controller.complete(t.request, {
      code: CODE,
      state: stateOf(s, t.request),
    });
    let signalStarted!: () => void;
    let finishSubscribe!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const subscribed = new Promise<void>((resolve) => {
      finishSubscribe = resolve;
    });
    vi.spyOn(s.graph, 'subscribeMessengerPage').mockImplementationOnce(() => {
      signalStarted();
      return subscribed;
    });
    const enabling = s.controller.enable(t.request, connected.id);
    const refusal = expect(enabling).rejects.toMatchObject({
      response: { code: 'NOT_CONNECTED' },
    });
    await started;
    try {
      await s.controller.disconnect(t.request, connected.id);
    } finally {
      finishSubscribe();
    }
    await refusal;
    expect(
      await db.channelAccount.findUnique({ where: { id: connected.id } }),
    ).toMatchObject({ status: 'DISABLED', agentMode: 'OFF' });
  });

  it('refuses no granted Page, a refused code, and another tenant’s Page', async () => {
    const pageId = `1000${randomInt(10 ** 9, 10 ** 10 - 1)}`;
    const s = setup(pageId);
    const t = await tenant();
    await expect(
      s.controller.complete(t.request, {
        code: NO_PAGE_CODE,
        state: stateOf(s, t.request),
      }),
    ).rejects.toMatchObject({ response: { code: 'NO_FACEBOOK_PAGE' } });
    await expect(
      s.controller.complete(t.request, {
        code: 'code-unknown',
        state: stateOf(s, t.request),
      }),
    ).rejects.toMatchObject({ response: { code: 'FACEBOOK_REJECTED' } });

    await s.controller.complete(t.request, {
      code: CODE,
      state: stateOf(s, t.request),
    });
    const other = await tenant();
    const s2 = setup(pageId);
    await expect(
      s2.controller.complete(other.request, {
        code: CODE,
        state: stateOf(s2, other.request),
      }),
    ).rejects.toMatchObject({ response: { code: 'ALREADY_CONNECTED' } });
    expect(
      await db.channelAccount.count({ where: { tenantId: other.tenantId } }),
    ).toBe(0);
    // Once the first tenant disconnects it, the Page is released to the other.
    const first = await db.channelAccount.findFirstOrThrow({
      where: { tenantId: t.tenantId, channelType: 'facebook' },
    });
    await s.controller.disconnect(t.request, first.id);
    await s2.controller.complete(other.request, {
      code: CODE,
      state: stateOf(s2, other.request),
    });
    expect(
      await db.channelAccount.findUniqueOrThrow({ where: { id: first.id } }),
    ).toMatchObject({ externalAccountId: `released:${first.id}` });
    expect(
      await db.channelAccount.count({
        where: { tenantId: other.tenantId, externalAccountId: pageId },
      }),
    ).toBe(1);
  });

  it('is for owners and admins only', async () => {
    const s = setup();
    const t = await tenant('OPERATOR');
    expect(() => s.controller.start(t.request)).toThrow(
      expect.objectContaining({ status: 403 }),
    );
  });
});
