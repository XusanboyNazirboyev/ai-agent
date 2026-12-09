/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { HashingEmbeddingProvider } from '../llm/embeddings/hashing-embedding-provider.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { FaqWriter } from './faq-writer.service.js';
import { SuggestionDecisions } from './suggestion-decisions.service.js';
import { questionKey } from '../core/knowledge/question-key.js';
import { KnowledgeSuggestionsController } from './knowledge-suggestions.controller.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Suggestion tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
const embedder = new HashingEmbeddingProvider();
const knowledge = new KnowledgeService(prisma);
const controller = tenantScoped(
  new KnowledgeSuggestionsController(
    prisma,
    new SuggestionDecisions(prisma, new FaqWriter(prisma, knowledge, embedder)),
    {} as never,
  ),
);
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

type Role = 'OWNER' | 'OPERATOR';

async function world() {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `sugg-${id}`,
      name: 'Sugg',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'general',
      packVersion: '1',
    },
  });
  const ops = {} as Record<Role, string>;
  for (const role of ['OWNER', 'OPERATOR'] as Role[])
    ops[role] = (
      await db.operator.create({
        data: { tenantId: t.id, displayName: role, role },
      })
    ).id;
  const as = (role: Role) =>
    ({
      principal: {
        tenantId: t.id,
        operatorId: ops[role],
        role,
        sessionId: 's',
      },
    }) as never;
  const suggest = (question: string, answer: string | null, evidence = 1) =>
    db.faqSuggestion.create({
      data: {
        tenantId: t.id,
        source: 'CONVERSATIONS',
        question,
        answer,
        language: 'en',
        evidenceCount: evidence,
        questionKey: questionKey(question),
      },
    });
  return { t, as, suggest };
}

describe('FAQ suggestions', () => {
  it('lists pending by evidence, per tenant, owner/admin only', async () => {
    const a = await world();
    const b = await world();
    await a.suggest('Where are you?', 'Tashkent.', 2);
    await a.suggest('Opening hours?', '9 to 6.', 5);
    const items = (await controller.list(a.as('OWNER'))).items;
    expect(items.map((i) => i.question)).toEqual([
      'Opening hours?',
      'Where are you?',
    ]);
    expect((await controller.list(b.as('OWNER'))).items).toEqual([]);
    await expect(controller.list(a.as('OPERATOR'))).rejects.toMatchObject({
      status: 403,
    });
  });

  it('approve creates a FAQ document knowledge search finds; other tenant cannot approve', async () => {
    const a = await world();
    const b = await world();
    const row = await a.suggest('How long is the course?', 'Three months.');
    await expect(
      controller.approve(b.as('OWNER'), row.id),
    ).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    const done = await controller.approve(a.as('OWNER'), row.id);
    const saved = await db.faqSuggestion.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(saved).toMatchObject({
      status: 'APPROVED',
      faqDocumentId: done.faqDocumentId,
    });
    const doc = await db.knowledgeDocument.findFirstOrThrow({
      where: { tenantId: a.t.id, source: `faq:${done.faqDocumentId}` },
    });
    expect(doc.status).toBe('ACTIVE');
    const vector = (await embedder.embed(['How long is the course?']))
      .vectors[0];
    const hits = await tenantScoped(knowledge, { tenantArg: 0 }).search(
      a.t.id,
      vector,
      { model: embedder.model, minScore: 0 },
    );
    expect(hits.map((h) => h.text)).toContain('Three months.');
    await expect(
      controller.approve(a.as('OWNER'), row.id),
    ).rejects.toMatchObject({ response: { code: 'NOT_PENDING' } });
  });

  it('two approves and a dismiss at once leave one decision and one FAQ', async () => {
    const a = await world();
    const row = await a.suggest('Is there a discount for kids?', 'Ask us.');
    const results = await Promise.allSettled([
      controller.approve(a.as('OWNER'), row.id),
      controller.approve(a.as('OWNER'), row.id),
      controller.dismiss(a.as('OWNER'), row.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const saved = await db.faqSuggestion.findUniqueOrThrow({
      where: { id: row.id },
    });
    const faqs = await db.knowledgeDocument.count({
      where: { tenantId: a.t.id, source: { startsWith: 'faq:' } },
    });
    expect(faqs).toBe(saved.status === 'APPROVED' ? 1 : 0);
  });

  it('refuses an empty answer, accepts it after an edit', async () => {
    const a = await world();
    const row = await a.suggest('Do you have parking?', null);
    await expect(
      controller.approve(a.as('ADMIN' as Role), row.id),
    ).rejects.toMatchObject({ response: { code: 'ANSWER_REQUIRED' } });
    await controller.edit(a.as('OWNER'), row.id, { answer: ' Yes,  free. ' });
    const edited = await db.faqSuggestion.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(edited.answer).toBe('Yes, free.');
    await controller.approve(a.as('OWNER'), row.id);
  });

  it('approve-all approves those with an answer and counts the rest; dismiss hides one', async () => {
    const a = await world();
    await a.suggest('Q one?', 'A1.');
    await a.suggest('Q two?', 'A2.');
    await a.suggest('Q three?', null);
    const gone = await a.suggest('Q four?', 'A4.');
    await controller.dismiss(a.as('OWNER'), gone.id);
    expect(await controller.approveAll(a.as('OWNER'))).toEqual({
      approved: 2,
      skippedNoAnswer: 1,
      failed: 0,
    });
    expect((await controller.list(a.as('OWNER'))).items).toHaveLength(1);
    const dismissed = await controller.list(a.as('OWNER'), 'DISMISSED');
    expect(dismissed.items.map((i) => i.question)).toEqual(['Q four?']);
    await expect(controller.approveAll(a.as('OPERATOR'))).rejects.toMatchObject(
      { status: 403 },
    );
  });
});
