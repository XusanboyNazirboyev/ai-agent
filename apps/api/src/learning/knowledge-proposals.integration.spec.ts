/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../persistence/prisma.service.js';
import { runWithTenant } from '../persistence/tenant-context.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { storeSuggestionsReport } from './faq-suggestion-store.js';
import { KnowledgeSuggestionsController } from '../webinbox/knowledge-suggestions.controller.js';
import { ChatLearningService } from './chat-learning.service.js';
import { LearningState } from './learning-state.js';
import {
  deliverProposalNotice,
  enqueueProposalNotices,
  proposalNoticeExhausted,
} from './knowledge-proposals.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Knowledge proposal tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

async function world(learning: Record<string, boolean> = {}) {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `kp-${id}`,
      name: 'KP',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'general',
      packVersion: '1',
      config: { learning },
    },
  });
  const op = (role: 'OWNER' | 'ADMIN' | 'OPERATOR', tg: string | null) =>
    db.operator.create({
      data: {
        tenantId: t.id,
        displayName: role,
        role,
        ...(tg ? { telegramUserId: `${tg}-${id}` } : {}),
      },
    });
  const owner = await op('OWNER', '1');
  const admin = await op('ADMIN', '2');
  const operator = await op('OPERATOR', '3');
  await db.channelAccount.create({
    data: {
      tenantId: t.id,
      channelType: 'telegram',
      externalAccountId: `tg-${id}`,
      displayName: 'bot',
      status: 'ACTIVE',
    },
  });
  return { t, owner, admin, operator };
}
type W = Awaited<ReturnType<typeof world>>;

const suggestion = (w: W, q = 'Qayerda joylashgansiz?') =>
  db.faqSuggestion.create({
    data: {
      tenantId: w.t.id,
      source: 'CONVERSATIONS',
      question: q,
      language: 'uz',
      questionKey: `${q}-${randomUUID()}`,
    },
  });
const state = new LearningState(prisma);
const enqueue = (w: W, run: string, ids: string[], source = 'CONVERSATIONS') =>
  runWithTenant(w.t.id, () =>
    enqueueProposalNotices(
      prisma,
      state,
      w.t.id,
      run,
      source as 'CONVERSATIONS',
      ids,
    ),
  );
const events = (w: W) =>
  db.outboxEvent.findMany({
    where: { tenantId: w.t.id, type: 'knowledge.proposals' },
  });
const deliver = (
  w: W,
  e: Awaited<ReturnType<typeof events>>[number],
  notifier: { postDirect: ReturnType<typeof vi.fn> },
) =>
  runWithTenant(w.t.id, () =>
    deliverProposalNotice(prisma, notifier as never, {
      outboxId: e.id,
      tenantId: w.t.id,
      payload: e.payload,
    }),
  );
const sender = () => ({
  postDirect: vi.fn(async () => ({ messageId: '1' })),
});
const audits = async (w: W, action: string) =>
  db.auditEvent.findMany({ where: { tenantId: w.t.id, action } });

describe('knowledge proposal notices (ADR 112)', () => {
  it('one run gives one notice per recipient; the same run again adds none', async () => {
    const w = await world();
    const s = await suggestion(w);
    await enqueue(w, 'run-1', [s.id]);
    await enqueue(w, 'run-1', [s.id]);
    expect(await events(w)).toHaveLength(1); // OWNER only
    await enqueue(w, 'run-2', [s.id]);
    expect(await events(w)).toHaveLength(2);
    const [queued] = await audits(w, 'knowledge.proposals_queued');
    expect(queued!.safeInputSummary).toEqual({
      count: 1,
      source: 'CONVERSATIONS',
      recipients: 1,
    });
  });

  it('ADMIN is included only when notifyAdmins is on; OPERATOR never', async () => {
    const w = await world();
    const s = await suggestion(w);
    await enqueue(w, 'a', [s.id]);
    expect(await events(w)).toHaveLength(1);
    await runWithTenant(w.t.id, () =>
      state.setNotifyAdmins(w.t.id, true, w.owner.id),
    );
    await enqueue(w, 'b', [s.id]);
    const ops = (await events(w)).map(
      (e) => (e.payload as { operatorId: string }).operatorId,
    );
    expect(ops).toContain(w.admin.id);
    expect(ops).not.toContain(w.operator.id);
    expect(ops.filter((o) => o === w.owner.id)).toHaveLength(2);
  });

  it('inactive or unlinked owners are skipped with a code', async () => {
    const w = await world();
    const s = await suggestion(w);
    await db.operator.update({
      where: { id: w.owner.id },
      data: { isActive: false },
    });
    await enqueue(w, 'x', [s.id]);
    expect(await events(w)).toHaveLength(0);
    expect(
      (await audits(w, 'knowledge.proposals_skipped'))[0]!.safeInputSummary,
    ).toMatchObject({ code: 'NO_RECIPIENT' });
    await db.operator.update({
      where: { id: w.owner.id },
      data: { isActive: true, telegramUserId: null },
    });
    await enqueue(w, 'y', [s.id]);
    expect(await events(w)).toHaveLength(0);
  });

  it('sends once with a /pending button, then a redelivered job posts nothing', async () => {
    const w = await world();
    const s = await suggestion(w);
    await enqueue(w, 'r', [s.id]);
    const [e] = await events(w);
    const n = sender();
    await deliver(w, e!, n);
    await deliver(w, e!, n);
    expect(n.postDirect).toHaveBeenCalledTimes(1);
    const [, text, , buttons] = n.postDirect.mock.calls[0] as unknown as [
      string,
      string,
      string,
      { callbackData: string }[][],
    ];
    expect(text).toContain('Qayerda joylashgansiz?');
    expect(buttons[0]![0]!.callbackData).toBe('k1:p:0');
    expect(await audits(w, 'knowledge.proposals_sent')).toHaveLength(1);
  });

  it('a transient send failure throws and the retry sends once', async () => {
    const w = await world();
    const s = await suggestion(w);
    await enqueue(w, 'r', [s.id]);
    const [e] = await events(w);
    const n = sender();
    n.postDirect.mockRejectedValueOnce(new Error('network'));
    await expect(deliver(w, e!, n)).rejects.toThrow();
    await deliver(w, e!, n);
    expect(n.postDirect).toHaveBeenCalledTimes(2);
    expect(await audits(w, 'knowledge.proposals_sent')).toHaveLength(1);
    // The suggestion itself is untouched.
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: s.id } }))
        .status,
    ).toBe('PENDING');
  });

  it('exhaustion is audited as a code', async () => {
    const w = await world();
    const s = await suggestion(w);
    await enqueue(w, 'r', [s.id]);
    const [e] = await events(w);
    await runWithTenant(w.t.id, () =>
      proposalNoticeExhausted(prisma, { outboxId: e!.id, tenantId: w.t.id }),
    );
    expect(
      (await audits(w, 'knowledge.proposals_failed'))[0]!.safeInputSummary,
    ).toEqual({ code: 'retries_exhausted' });
  });

  it('role, status and setting are re-checked at send time', async () => {
    const w = await world({ notifyAdmins: true });
    const s = await suggestion(w);
    await enqueue(w, 'r', [s.id]);
    const n = sender();
    await db.operator.update({
      where: { id: w.owner.id },
      data: { role: 'OPERATOR' },
    });
    await runWithTenant(w.t.id, () =>
      state.setNotifyAdmins(w.t.id, false, w.owner.id),
    );
    for (const e of await events(w)) await deliver(w, e, n);
    expect(n.postDirect).not.toHaveBeenCalled();
    expect(await audits(w, 'knowledge.proposals_failed')).toHaveLength(2);
  });

  it('another tenant suggestion ids never appear in the message', async () => {
    const w = await world();
    const other = await world();
    const foreign = await suggestion(other, 'Secret other tenant question');
    await enqueue(w, 'r', [foreign.id]);
    const [e] = await events(w);
    const n = sender();
    await deliver(w, e!, n);
    expect(n.postDirect).not.toHaveBeenCalled();
    expect(
      (await audits(w, 'knowledge.proposals_failed'))[0]!.safeInputSummary,
    ).toEqual({ code: 'NOTHING_PENDING' });
  });

  it('a Meta scan source and a store report trigger one notice for new and answer-filled rows only', async () => {
    const w = await world();
    const cand = (question: string, answer: string | null) => ({
      question,
      answer: answer ?? '',
      language: 'uz',
      evidence: 1,
      hasHardFact: false,
    });
    const run = async (c: ReturnType<typeof cand>[], id: string) => {
      const r = await runWithTenant(w.t.id, () =>
        storeSuggestionsReport(
          prisma,
          w.t.id,
          null,
          'IMPORT_INSTAGRAM',
          c as never,
        ),
      );
      await enqueue(w, id, r.fresh, 'IMPORT_INSTAGRAM');
      return r;
    };
    expect(
      (await run([cand('Narx?', 'x'), cand('Manzil?', 'y')], 's1')).fresh,
    ).toHaveLength(2);
    // The same candidates again are not news.
    expect((await run([cand('Narx?', 'x')], 's2')).fresh).toHaveLength(0);
    expect(await events(w)).toHaveLength(1);
    expect(
      (await events(w))[0]!.payload as { source: string; count: number },
    ).toMatchObject({ source: 'IMPORT_INSTAGRAM', count: 2 });
  });

  it('the setting endpoint is OWNER only, audited and shown in scan-status', async () => {
    const w = await world();
    const service = new ChatLearningService(prisma, state, {
      enqueue: vi.fn(async () => undefined),
    });
    const c = tenantScoped(
      new KnowledgeSuggestionsController(prisma, {} as never, service),
    );
    const as = (role: string) =>
      ({
        principal: {
          tenantId: w.t.id,
          operatorId: w.owner.id,
          role,
          sessionId: 's',
        },
      }) as never;
    await expect(
      c.setNotifyAdmins(as('ADMIN'), { notifyAdmins: true }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      c.setNotifyAdmins(as('OWNER'), { notifyAdmins: 'yes' }),
    ).rejects.toMatchObject({ status: 400 });
    await c.setNotifyAdmins(as('OWNER'), { notifyAdmins: true });
    expect((await c.scanStatus(as('ADMIN'))).notifyAdmins).toBe(true);
    // The atomic update keeps the other learning keys.
    await db.tenant.update({
      where: { id: w.t.id },
      data: { config: { learning: { weekly: false }, other: 1 } },
    });
    await c.setNotifyAdmins(as('OWNER'), { notifyAdmins: false });
    expect(
      (await db.tenant.findUniqueOrThrow({ where: { id: w.t.id } })).config,
    ).toEqual({ learning: { weekly: false, notifyAdmins: false }, other: 1 });
    expect(await audits(w, 'knowledge.proposal_admins_changed')).toHaveLength(
      2,
    );
  });
});
