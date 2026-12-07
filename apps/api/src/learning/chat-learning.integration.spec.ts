/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { InstagramGraphClient } from '../channels/instagram/instagram-graph.js';
import { questionKey } from '../core/knowledge/question-key.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { PrismaChannelSecretStore } from '../secrets/channel-secret-store.js';
import { createKeyring, SecretCipher } from '../secrets/secret-cipher.js';
import { KnowledgeSuggestionsController } from '../webinbox/knowledge-suggestions.controller.js';
import { ChatLearningScanner } from './chat-learning.scanner.js';
import { ChatLearningService } from './chat-learning.service.js';
import { LearningState } from './learning-state.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Chat learning tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const cipher = new SecretCipher(
  createKeyring({ SECRETS_MASTER_KEY: randomBytes(32).toString('base64') }),
);
const store = tenantScoped(new PrismaChannelSecretStore(prisma, cipher));
const TOKEN = `test-${randomBytes(12).toString('hex')}`;
/** In fake messages, `ME` is the connected account's own id. */
const ME = 'ME';
const reply = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

interface Fake {
  /** conversation id -> messages (oldest first); `gone` ones answer "deleted". */
  conversations: Map<string, { from: string; text?: string; gone?: boolean }[]>;
  /** Reading this conversation answers Meta's rate-limit error (code 4). */
  rateLimitedAt?: string;
}
/** A fake Graph API: conversations (paged by 100), message ids, message details. */
function transport(fake: Fake, me: string) {
  const urls: string[] = [];
  const messages = new Map<
    string,
    { from: string; text?: string; gone?: boolean }
  >();
  const request = vi.fn((input: unknown) => {
    const url = new URL(String(input));
    urls.push(url.pathname + url.search);
    const path = url.pathname.replace(/^\/v[\d.]+\//u, '');
    if (path.endsWith('/conversations')) {
      const ids = [...fake.conversations.keys()];
      const from = Number(url.searchParams.get('after') ?? 0);
      const page = ids.slice(from, from + 100);
      const next =
        from + 100 < ids.length
          ? {
              next: `${url.origin}${url.pathname}?platform=${url.searchParams.get('platform')}&after=${from + 100}&access_token=${TOKEN}`,
            }
          : undefined;
      return reply(200, {
        data: page.map((id) => ({ id })),
        ...(next ? { paging: next } : {}),
      });
    }
    if (url.searchParams.get('fields') === 'messages') {
      const id = path;
      if (fake.rateLimitedAt === id)
        return reply(400, { error: { code: 4, message: 'limit' } });
      const list = fake.conversations.get(id) ?? [];
      return reply(200, {
        id,
        messages: {
          data: list.map((m, i) => {
            const mid = `${id}${String(i).padStart(2, '0')}`;
            messages.set(mid, m);
            return { id: mid, created_time: 1_700_000_000 + i };
          }),
        },
      });
    }
    const message = messages.get(path);
    if (!message) return reply(404, {});
    if (message.gone)
      return reply(400, { error: { code: 100, message: 'deleted' } });
    return reply(200, {
      id: path,
      created_time: '2026-01-01T00:00:00+0000',
      from: { id: message.from === ME ? me : message.from },
      ...(message.text !== undefined ? { message: message.text } : {}),
    });
  });
  return { request, urls };
}

const CUSTOMER = '9000000000001';
const chat = (staffAnswer: string, extra: Fake['conversations'] = new Map()) =>
  new Map([
    [
      '5001',
      [
        { from: CUSTOMER, text: 'Qayerda joylashgansiz?' },
        { from: ME, text: staffAnswer },
      ],
    ],
    [
      '5002',
      [
        { from: CUSTOMER, text: 'Narxi qancha?' },
        { from: ME, text: 'Kurs narxi 500 000 som.' },
        { from: CUSTOMER }, // a photo: no text
      ],
    ],
    ...extra,
  ]);

async function world(channelType: 'instagram' | 'facebook' = 'instagram') {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `learn-${id}`,
      name: 'Learn',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'general',
      packVersion: '1',
    },
  });
  const operator = await db.operator.create({
    data: { tenantId: t.id, displayName: 'Owner', role: 'OWNER' },
  });
  const mk = async (type: 'instagram' | 'facebook', purpose: string) => {
    const external = `${randomUUID().replace(/\D/gu, '').padEnd(15, '1').slice(0, 15)}`;
    const row = await db.channelAccount.create({
      data: {
        tenantId: t.id,
        channelType: type,
        externalAccountId: external,
        displayName: 'x',
        status: 'DISABLED',
        isTestAccount: false,
      },
    });
    await store.put(
      { tenantId: t.id, channelAccountId: row.id },
      purpose as never,
      TOKEN,
    );
    return row;
  };
  const account = await mk(
    channelType,
    channelType === 'facebook'
      ? 'facebook_page_access_token'
      : 'instagram_access_token',
  );
  return { t, operator, account, mk };
}

function build(fake: Fake, me: string, extra: { trusted?: string[] } = {}) {
  const net = transport(fake, me);
  const seen: string[] = [];
  const agent = {
    tenantStructured: vi.fn(async (_t: string, _k: string, req: never) => {
      seen.push((req as { messages: { text: string }[] }).messages[0]!.text);
      return {
        candidates: [
          {
            question: 'Qayerda joylashgansiz?',
            answer: 'Toshkentda, Chilonzorda joylashganmiz.',
            language: 'uz',
            evidence: 2,
          },
          {
            question: 'Narxi qancha?',
            answer: 'Kurs narxi 500 000 som.',
            language: 'uz',
            evidence: 1,
          },
        ],
      };
    }),
  };
  const config = {
    get: (key: string) =>
      key === 'LLM_TRUSTED_PROVIDERS'
        ? (extra.trusted ?? ['mock'])
        : key === 'LLM_ALLOW_REAL_CUSTOMER_DATA'
          ? false
          : undefined,
  } as never;
  // As a job or request calls it: under the tenant its first argument names.
  const state = tenantScoped(new LearningState(prisma), { tenantArg: 0 });
  const graph = new InstagramGraphClient(
    net.request as unknown as typeof fetch,
  );
  graph.conversationsIntervalMs = 0;
  const scanner = tenantScoped(
    new ChatLearningScanner(
      prisma,
      config,
      state,
      graph,
      agent as never,
      { providerId: 'mock' },
      store as never,
    ),
    { tenantArg: 0 },
  );
  const queue = { enqueue: vi.fn(async () => undefined) };
  const service = tenantScoped(new ChatLearningService(prisma, state, queue), {
    tenantArg: 0,
  });
  const controller = tenantScoped(
    new KnowledgeSuggestionsController(prisma, {} as never, service),
  );
  return { net, seen, agent, scanner, queue, service, controller, state };
}
const as = (w: { t: { id: string }; operator: { id: string } }) =>
  ({
    principal: {
      tenantId: w.t.id,
      operatorId: w.operator.id,
      role: 'OWNER',
      sessionId: 's',
    },
  }) as never;

describe('learning from Instagram and Messenger chats (ADR 104)', () => {
  it('Instagram: PENDING suggestions, hard fact blanked, staff split by from.id, deleted message tolerated', async () => {
    const w = await world();
    const conversations = chat('Toshkentda, Chilonzorda joylashganmiz.');
    conversations.get('5001')!.unshift({
      from: ME,
      text: 'old',
      gone: true,
    });
    const b = build({ conversations }, w.account.externalAccountId);
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    const rows = await db.faqSuggestion.findMany({
      where: { tenantId: w.t.id },
      orderBy: { question: 'asc' },
    });
    expect(rows).toHaveLength(2);
    const where = rows.find((r) => r.question.startsWith('Qayerda'))!;
    expect(where).toMatchObject({
      status: 'PENDING',
      source: 'IMPORT_INSTAGRAM',
      channelAccountId: w.account.id,
      evidenceCount: 2,
      hasHardFact: false,
      answer: 'Toshkentda, Chilonzorda joylashganmiz.',
    });
    expect(rows.find((r) => r.question.startsWith('Narxi'))).toMatchObject({
      answer: null,
      hasHardFact: true,
    });
    const sent = JSON.parse(b.seen[0]!.replace(/<\/?transcripts>/gu, '')) as {
      messages: { from: string; text: string }[];
    }[];
    expect(sent[0]!.messages.map((m) => m.from)).toEqual(['customer', 'staff']);
    expect(b.net.urls.some((u) => u.includes('platform=instagram'))).toBe(true);
    const scan = (await b.state.scans(w.t.id))[w.account.id];
    expect(scan).toMatchObject({
      status: 'DONE',
      conversations: 2,
      suggestions: 2,
    });
    expect(JSON.stringify(scan)).not.toContain(TOKEN);
  });

  // Staging 2026-12-07: every scan ended META_rate_limited (Meta allows 2
  // Conversations API calls per second per account).
  it('a rate limit mid-scan keeps what was read: DONE with those suggestions', async () => {
    const w = await world();
    const b = build(
      {
        conversations: chat('Toshkentda, Chilonzorda joylashganmiz.'),
        rateLimitedAt: '5002',
      },
      w.account.externalAccountId,
    );
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    const scan = (await b.state.scans(w.t.id))[w.account.id];
    expect(scan).toMatchObject({ status: 'DONE' });
    const rows = await db.faqSuggestion.findMany({
      where: { tenantId: w.t.id },
    });
    expect(rows.map((r) => r.question)).toContain('Qayerda joylashgansiz?');
  });

  it('Facebook Messenger uses the Page token and platform=messenger', async () => {
    const w = await world('facebook');
    const b = build(
      { conversations: chat('Toshkentda, Chilonzorda joylashganmiz.') },
      w.account.externalAccountId,
    );
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    expect(b.net.urls.some((u) => u.includes('platform=messenger'))).toBe(true);
    const row = await db.faqSuggestion.findFirstOrThrow({
      where: { tenantId: w.t.id, question: 'Qayerda joylashgansiz?' },
    });
    expect(row.source).toBe('IMPORT_FACEBOOK');
  });

  it('stops paging at 200 conversations', async () => {
    const w = await world();
    const many: Fake['conversations'] = new Map();
    for (let i = 0; i < 350; i++)
      many.set(String(7000 + i), [{ from: CUSTOMER, text: 'Salom' }]);
    const b = build({ conversations: many }, w.account.externalAccountId);
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    expect(b.net.urls.filter((u) => u.includes('/conversations')).length).toBe(
      2,
    );
    expect((await b.state.scans(w.t.id))[w.account.id]!.conversations).toBe(
      200,
    );
  });

  it('without consent nothing is read; scan endpoint answers 403; connect does not enqueue', async () => {
    const w = await world();
    const b = build({ conversations: chat('x') }, w.account.externalAccountId);
    await b.scanner.run(w.t.id, w.account.id);
    expect(b.net.request).not.toHaveBeenCalled();
    expect((await b.state.scans(w.t.id))[w.account.id]!.error).toBe(
      'NO_CONSENT',
    );
    await expect(
      b.controller.scan(as(w), { channelAccountId: w.account.id }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'CONSENT_REQUIRED' },
    });
    await b.service.onConnected(w.t.id, w.account.id);
    expect(b.queue.enqueue).not.toHaveBeenCalled();
  });

  it('consent once, then a connect enqueues the scan and a re-scan needs no confirm', async () => {
    const w = await world();
    const b = build({ conversations: chat('x') }, w.account.externalAccountId);
    await b.controller.scan(as(w), {
      channelAccountId: w.account.id,
      confirmProviderMayReadText: true,
    });
    expect(b.queue.enqueue).toHaveBeenCalledTimes(1);
    const second = await w.mk('facebook', 'facebook_page_access_token');
    await b.service.onConnected(w.t.id, second.id);
    expect(b.queue.enqueue).toHaveBeenLastCalledWith({
      tenantId: w.t.id,
      channelAccountId: second.id,
    });
    await b.controller.scan(as(w), { channelAccountId: w.account.id });
    expect(b.queue.enqueue).toHaveBeenCalledTimes(3);
    const status = await b.controller.scanStatus(as(w));
    expect(status.consentAt).not.toBeNull();
    expect(status.scans[w.account.id]!.status).toBe('QUEUED');
    const audit = await db.auditEvent.count({
      where: { tenantId: w.t.id, action: 'knowledge.learning_consent_granted' },
    });
    expect(audit).toBe(1);
  });

  it('a second scan merges evidence; approved and dismissed questions are skipped', async () => {
    const w = await world();
    const b = build(
      { conversations: chat('Toshkentda, Chilonzorda joylashganmiz.') },
      w.account.externalAccountId,
    );
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    await b.scanner.run(w.t.id, w.account.id);
    const rows = await db.faqSuggestion.findMany({
      where: { tenantId: w.t.id, status: 'PENDING' },
    });
    expect(rows).toHaveLength(2);
    expect(
      rows.find((r) => r.question.startsWith('Qayerda'))!.evidenceCount,
    ).toBe(4);
    await db.faqSuggestion.updateMany({
      where: { tenantId: w.t.id, question: 'Narxi qancha?' },
      data: { status: 'DISMISSED' },
    });
    await db.faqSuggestion.update({
      where: { id: rows.find((r) => r.question.startsWith('Qayerda'))!.id },
      data: { status: 'APPROVED' },
    });
    await b.scanner.run(w.t.id, w.account.id);
    expect(
      await db.faqSuggestion.count({
        where: { tenantId: w.t.id, status: 'PENDING' },
      }),
    ).toBe(0);
    expect(questionKey('Narxi qancha?')).toBeTruthy();
  });

  it('another tenant cannot scan this account and sees none of its status', async () => {
    const a = await world();
    const other = await world();
    const b = build({ conversations: chat('x') }, a.account.externalAccountId);
    await expect(
      b.controller.scan(as(other), {
        channelAccountId: a.account.id,
        confirmProviderMayReadText: true,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await b.controller.scanStatus(as(other))).scans).toEqual({});
  });

  it('refuses when the provider is not trusted and the account is not a test account; a Unified token reads from graph.facebook.com', async () => {
    const w = await world();
    const b = build({ conversations: chat('x') }, w.account.externalAccountId, {
      trusted: [],
    });
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await b.scanner.run(w.t.id, w.account.id);
    expect(b.net.request).not.toHaveBeenCalled();
    expect((await b.state.scans(w.t.id))[w.account.id]!.error).toBe(
      'DATA_PROTECTION',
    );
    const u = await world();
    await db.tenant.update({
      where: { id: u.t.id },
      data: { config: { learning: { consentAt: new Date().toISOString() } } },
    });
    await store.put(
      { tenantId: u.t.id, channelAccountId: u.account.id },
      'instagram_system_user_token',
      TOKEN,
    );
    const b2 = build({ conversations: chat('x') }, u.account.externalAccountId);
    await b2.scanner.run(u.t.id, u.account.id);
    // Meta's Unified-login migration guide: graph.facebook.com/{ig-user-id}/conversations.
    const hosts = b2.net.request.mock.calls.map(
      ([input]) => new URL(String(input)).host,
    );
    expect(hosts.length).toBeGreaterThan(0);
    expect(new Set(hosts)).toEqual(new Set(['graph.facebook.com']));
    expect((await b2.state.scans(u.t.id))[u.account.id]!.error).toBeUndefined();
  });
});
