/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { KnowledgeSuggestionsController } from '../webinbox/knowledge-suggestions.controller.js';
import { ChatLearningService } from './chat-learning.service.js';
import { ChatLearningScanner } from './chat-learning.scanner.js';
import { LearningState } from './learning-state.js';
import { WeeklyLearning } from './weekly-learning.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Weekly learning tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const NOW = new Date('2026-12-02T10:00:00Z');
const DAYS = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function world(config: Record<string, unknown> = {}) {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `weekly-${id}`,
      name: 'Weekly',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'general',
      packVersion: '1',
      config: { learning: { consentAt: NOW.toISOString(), ...config } },
    },
  });
  const operator = await db.operator.create({
    data: { tenantId: t.id, displayName: 'Owner', role: 'OWNER' },
  });
  const account = await db.channelAccount.create({
    data: {
      tenantId: t.id,
      channelType: 'telegram',
      externalAccountId: `tg-${id}`,
      displayName: 'x',
      status: 'DISABLED',
      isTestAccount: false,
    },
  });
  return { t, operator, account };
}
type W = Awaited<ReturnType<typeof world>>;

/** A conversation; `staff` is who wrote the answer, `handover` whether one exists. */
async function chat(
  w: W,
  opts: { staff: 'OPERATOR' | 'BOT'; at: Date; handover?: boolean },
) {
  const id = randomUUID();
  const contact = await db.contact.create({
    data: {
      tenantId: w.t.id,
      channelAccountId: w.account.id,
      providerUserId: id,
    },
  });
  const conversation = await db.conversation.create({
    data: {
      tenantId: w.t.id,
      channelAccountId: w.account.id,
      contactId: contact.id,
      providerChatId: id,
    },
  });
  if (opts.handover !== false)
    await db.handover.create({
      data: {
        tenantId: w.t.id,
        conversationId: conversation.id,
        reasonCode: 'OPERATOR_INITIATED',
        summary: {},
        idempotencyKey: `h-${id}`,
      },
    });
  const base = {
    tenantId: w.t.id,
    conversationId: conversation.id,
    channelAccountId: w.account.id,
    providerChatId: id,
  };
  await db.message.create({
    data: {
      ...base,
      authorType: 'CUSTOMER',
      direction: 'INBOUND',
      text: 'Qayerda joylashgansiz?',
      sequence: 1,
      createdAt: opts.at,
    },
  });
  await db.message.create({
    data: {
      ...base,
      authorType: opts.staff,
      direction: 'OUTBOUND',
      text: 'Chilonzorda.',
      sequence: 2,
      createdAt: opts.at,
    },
  });
}

function build(trusted: string[] = ['mock']) {
  const seen: string[] = [];
  const agent = {
    tenantStructured: vi.fn(async (_t: string, _k: string, req: never) => {
      seen.push(JSON.stringify(req));
      return {
        candidates: [
          {
            question: 'Qayerda joylashgansiz?',
            answer: 'Chilonzorda.',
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
        ? trusted
        : key === 'LLM_ALLOW_REAL_CUSTOMER_DATA'
          ? false
          : undefined,
  } as never;
  // As a job or request calls it: under the tenant its first argument names.
  const state = tenantScoped(new LearningState(prisma), { tenantArg: 0 });
  const scanner = new ChatLearningScanner(
    prisma,
    config,
    state,
    {} as never,
    agent as never,
    { providerId: 'mock' },
  );
  const weekly = tenantScoped(new WeeklyLearning(prisma, db, state, scanner), {
    tenantArg: 0,
  });
  const service = new ChatLearningService(prisma, state, {
    enqueue: vi.fn(async () => undefined),
  });
  const controller = tenantScoped(
    new KnowledgeSuggestionsController(prisma, {} as never, service),
  );
  return { agent, weekly, state, controller };
}
const as = (w: W, role = 'OWNER') =>
  ({
    principal: {
      tenantId: w.t.id,
      operatorId: w.operator.id,
      role,
      sessionId: 's',
    },
  }) as never;
const rows = (w: W) =>
  db.faqSuggestion.findMany({ where: { tenantId: w.t.id } });

describe('weekly learning from conversations (ADR 104 step 4)', () => {
  it('an operator answer after a handover in the last 7 days becomes a CONVERSATIONS suggestion', async () => {
    const w = await world();
    await chat(w, { staff: 'OPERATOR', at: DAYS(2) });
    const b = build();
    expect(await b.weekly.runTenant(w.t.id, NOW)).toBe(1);
    const [row] = await rows(w);
    expect(row).toMatchObject({ source: 'CONVERSATIONS', status: 'PENDING' });
    expect(await b.state.lastWeeklyAt(w.t.id)).toBe(NOW.toISOString());
    // Once a week per tenant.
    expect(await b.weekly.runTenant(w.t.id, DAYS(-1))).toBe(0);
    expect(b.agent.tenantStructured).toHaveBeenCalledTimes(1);
  });

  it('ignores bot-only answers, conversations without a handover and older than 7 days', async () => {
    const w = await world();
    await chat(w, { staff: 'BOT', at: DAYS(1) });
    await chat(w, { staff: 'OPERATOR', at: DAYS(1), handover: false });
    await chat(w, { staff: 'OPERATOR', at: DAYS(8) });
    const b = build();
    expect(await b.weekly.runTenant(w.t.id, NOW)).toBe(0);
    expect(b.agent.tenantStructured).not.toHaveBeenCalled();
    expect(await rows(w)).toHaveLength(0);
  });

  it('skips when weekly is false, without consent, and when the provider is not trusted', async () => {
    const off = await world({ weekly: false });
    const noConsent = await world();
    await db.tenant.update({
      where: { id: noConsent.t.id },
      data: { config: {} },
    });
    const untrusted = await world();
    for (const w of [off, noConsent, untrusted])
      await chat(w, { staff: 'OPERATOR', at: DAYS(1) });
    const b = build();
    await b.weekly.runTenant(off.t.id, NOW);
    await b.weekly.runTenant(noConsent.t.id, NOW);
    expect(b.agent.tenantStructured).not.toHaveBeenCalled();
    const b2 = build([]);
    await b2.weekly.runTenant(untrusted.t.id, NOW);
    expect(b2.agent.tenantStructured).not.toHaveBeenCalled();
    expect(await rows(untrusted)).toHaveLength(0);
  });

  it('deletes DISMISSED suggestions decided over 90 days ago, keeps newer ones and other tenants', async () => {
    const w = await world({ weekly: false });
    const other = await world({ weekly: false });
    const mk = (x: W, key: string, days: number, status = 'DISMISSED') =>
      db.faqSuggestion.create({
        data: {
          tenantId: x.t.id,
          source: 'CONVERSATIONS',
          question: key,
          language: 'uz',
          questionKey: key,
          status: status as never,
          decidedAt: DAYS(days),
        },
      });
    await mk(w, 'old', 91);
    await mk(w, 'fresh', 89);
    await mk(w, 'approved-old', 120, 'APPROVED');
    await mk(other, 'old', 91);
    await build().weekly.runTenant(w.t.id, NOW);
    expect((await rows(w)).map((r) => r.questionKey).sort()).toEqual([
      'approved-old',
      'fresh',
    ]);
    expect(await rows(other)).toHaveLength(1);
  });

  it('another tenant conversations are never read', async () => {
    const a = await world();
    const other = await world();
    await chat(other, { staff: 'OPERATOR', at: DAYS(1) });
    expect(await build().weekly.runTenant(a.t.id, NOW)).toBe(0);
    expect(await rows(a)).toHaveLength(0);
  });

  it('consent can be given from the weekly switch, without a Meta account', async () => {
    const w = await world({ consentAt: undefined });
    const b = build();
    await b.controller.setWeekly(as(w), { weekly: true });
    expect((await b.controller.scanStatus(as(w))).consentAt).toBeNull();
    await b.controller.setWeekly(as(w), {
      weekly: true,
      confirmProviderMayReadText: true,
    });
    expect((await b.controller.scanStatus(as(w))).consentAt).not.toBeNull();
  });

  it('the setting endpoint: OWNER/ADMIN only, audited, shown in scan-status', async () => {
    const w = await world();
    const b = build();
    expect((await b.controller.scanStatus(as(w))).weekly).toBe(true);
    await expect(
      b.controller.setWeekly(as(w, 'OPERATOR'), { weekly: false }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      b.controller.setWeekly(as(w), { weekly: 'no' }),
    ).rejects.toMatchObject({ status: 400 });
    await b.controller.setWeekly(as(w, 'ADMIN'), { weekly: false });
    expect((await b.controller.scanStatus(as(w))).weekly).toBe(false);
    const audit = await db.auditEvent.findMany({
      where: { tenantId: w.t.id, action: 'knowledge.weekly_learning_changed' },
    });
    expect(audit).toHaveLength(1);
  });
});
