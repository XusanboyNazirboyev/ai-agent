/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { questionKey } from '../../core/knowledge/question-key.js';
import { KnowledgeService } from '../../knowledge/knowledge.service.js';
import { HashingEmbeddingProvider } from '../../llm/embeddings/hashing-embedding-provider.js';
import type { PrivilegedDatabase } from '../../persistence/privileged-database.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../../persistence/testing/test-clients.js';
import { PrismaChannelSecretStore } from '../../secrets/channel-secret-store.js';
import { createKeyring, SecretCipher } from '../../secrets/secret-cipher.js';
import { FaqWriter } from '../../webinbox/faq-writer.service.js';
import { SuggestionDecisions } from '../../webinbox/suggestion-decisions.service.js';
import { KnowledgeEditState, type EditRedis } from './knowledge-edit-state.js';
import { TelegramKnowledgeRouter } from './knowledge-router.js';
import { TelegramCredentials } from './telegram-credentials.js';
import { TelegramWebhookController } from './telegram-webhook.controller.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';

/**
 * ADR 111: Telegram review of FAQ suggestions, end to end on the real
 * database through the webhook controller (secret check, normalizer, routing).
 * The bot is a recorder.
 */
loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Knowledge router tests require agentcore_test');
}
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

let next = 9_000;
const tgId = (): string =>
  String(1_000_000_000 + Math.floor(Math.random() * 8_000_000_000));

interface Sent {
  chatId: string;
  text: string;
  buttons?: ReadonlyArray<
    ReadonlyArray<{ text: string; callbackData: string }>
  >;
  forceReply?: boolean;
}

/** In-memory stand-in for the app's Redis; `expireAll` plays the 10 minutes. */
class FakeRedis implements EditRedis {
  readonly data = new Map<string, string>();
  get = (key: string) => Promise.resolve(this.data.get(key) ?? null);
  mget = (...keys: string[]) =>
    Promise.resolve(keys.map((key) => this.data.get(key) ?? null));
  set = (key: string, value: string) => {
    this.data.set(key, value);
    return Promise.resolve('OK');
  };
  del = (key: string) => Promise.resolve(this.data.delete(key));
  quit = () => Promise.resolve('OK');
}

async function rig(options: { failSave?: boolean } = {}) {
  const suffix = randomUUID();
  const mkTenant = (name: string): Promise<{ id: string }> =>
    db.tenant.create({
      data: {
        slug: `kr-${name}-${suffix}`,
        name: `KR ${name}`,
        defaultLocale: 'en',
        supportedLocales: ['en'],
        timezone: 'UTC',
        packKey: 'education',
        packVersion: '1',
      },
    });
  const [tenant, other] = [await mkTenant('a'), await mkTenant('b')];
  const mkAccount = (tenantId: string, name: string): Promise<{ id: string }> =>
    db.channelAccount.create({
      data: {
        tenantId,
        channelType: 'telegram',
        externalAccountId: `kr-${name}-${suffix}`,
        displayName: `@kr_${name}_bot`,
        status: 'ACTIVE',
      },
    });
  const account = await mkAccount(tenant.id, 'a');
  const otherAccount = await mkAccount(other.id, 'b');
  const people = {
    owner: tgId(),
    admin: tgId(),
    operator: tgId(),
    otherOwner: tgId(),
    customer: tgId(),
  };
  const mkOperator = async (
    tenantId: string,
    role: 'OWNER' | 'ADMIN' | 'OPERATOR',
    telegramUserId: string,
  ): Promise<string> =>
    (
      await db.operator.create({
        data: { tenantId, displayName: role, role, telegramUserId },
      })
    ).id;
  const ops = {
    owner: await mkOperator(tenant.id, 'OWNER', people.owner),
    admin: await mkOperator(tenant.id, 'ADMIN', people.admin),
    operator: await mkOperator(tenant.id, 'OPERATOR', people.operator),
  };
  await mkOperator(other.id, 'OWNER', people.otherOwner);

  const store = new PrismaChannelSecretStore(
    prisma,
    new SecretCipher(
      createKeyring({ SECRETS_MASTER_KEY: randomBytes(32).toString('base64') }),
    ),
  );
  const secrets: Record<string, string> = {};
  for (const [tenantId, id] of [
    [tenant.id, account.id],
    [other.id, otherAccount.id],
  ] as const) {
    secrets[id] = randomBytes(24).toString('base64url');
    await tenantScoped(store).put(
      { tenantId, channelAccountId: id },
      'webhook_secret',
      secrets[id]!,
    );
  }
  const sent: Sent[] = [];
  const answers: string[] = [];
  const bot = {
    sendMessage: vi.fn((input: Sent) => {
      sent.push(input);
      return Promise.resolve({ messageId: '1' });
    }),
    answerCallbackQuery: vi.fn((_id: string, text: string) => {
      answers.push(text);
      return Promise.resolve();
    }),
    editReplyMarkup: vi.fn(() => Promise.resolve()),
  };
  const knowledge = new KnowledgeService(prisma);
  const redis = new FakeRedis();
  class TestEditState extends KnowledgeEditState {
    protected override connect(): EditRedis {
      return redis;
    }
  }
  const writer = options.failSave
    ? ({
        save: () => Promise.reject(new Error('embedding down')),
        create: () => Promise.reject(new Error('embedding down')),
      } as never)
    : new FaqWriter(prisma, knowledge, new HashingEmbeddingProvider());
  const router = new TelegramKnowledgeRouter(
    prisma,
    new SuggestionDecisions(prisma, writer),
    bot as never,
    new TestEditState({ get: () => 'redis://fake' } as never),
    writer as FaqWriter,
  );
  const config = { get: () => undefined } as never;
  const controller = new TelegramWebhookController(
    new TelegramWebhookService(
      prisma,
      config,
      new TelegramCredentials(prisma, config, store),
      { db } as PrivilegedDatabase,
    ),
    undefined,
    bot as never,
    router,
  );
  const post = (accountId: string, body: Record<string, unknown>) =>
    controller.receive(accountId, secrets[accountId], {
      update_id: next++,
      ...body,
    });
  const say = (
    userId: string,
    text: string,
    messageId = next + 1,
    lang = 'en',
  ) =>
    post(account.id, {
      message: {
        message_id: messageId,
        date: Math.floor(Date.now() / 1_000),
        chat: { id: Number(userId), type: 'private' },
        from: { id: Number(userId), first_name: 'P', language_code: lang },
        text,
      },
    });
  const press = (userId: string, data: string) =>
    post(account.id, {
      callback_query: {
        id: `cb-${next}`,
        from: { id: Number(userId), language_code: 'en' },
        message: { message_id: 7, chat: { id: Number(userId) } },
        data,
      },
    });
  const suggest = (
    tenantId: string,
    question: string,
    answer: string | null,
    extra: { hasHardFact?: boolean; evidence?: number } = {},
  ) =>
    db.faqSuggestion.create({
      data: {
        tenantId,
        source: 'CONVERSATIONS',
        question,
        answer,
        language: 'en',
        evidenceCount: extra.evidence ?? 1,
        hasHardFact: extra.hasHardFact ?? false,
        questionKey: questionKey(question),
      },
    });
  const status = async (id: string): Promise<string> =>
    (await db.faqSuggestion.findUniqueOrThrow({ where: { id } })).status;
  const buttonData = (index: number, label: string): string =>
    sent
      .flatMap((m) => m.buttons?.flat() ?? [])
      .filter((b) => b.text === label)[index]!.callbackData;
  return {
    tenantId: tenant.id,
    otherTenantId: other.id,
    people,
    ops,
    sent,
    answers,
    say,
    press,
    suggest,
    status,
    buttonData,
    redis,
    messages: () => db.message.count({ where: { tenantId: tenant.id } }),
  };
}

describe('Telegram knowledge review (ADR 111)', () => {
  it('lists pending cards, approves one, publishes it once and audits without text', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Where are you?', 'In Tashkent.', {
      evidence: 3,
    });
    await r.say(r.people.owner, '/pending');
    const card = r.sent.find((m) => m.text.includes('Where are you?'))!;
    expect(card.text).toContain('In Tashkent.');
    expect(card.text).toContain('Evidence: 3');
    expect(card.buttons![0]!.map((b) => b.text)).toEqual([
      'Approve',
      'Edit',
      'Dismiss',
    ]);
    expect(card.text).not.toContain(row.id);
    expect(await r.messages()).toBe(0);

    const data = r.buttonData(0, 'Approve');
    await r.press(r.people.owner, data);
    expect(await r.status(row.id)).toBe('APPROVED');
    expect(
      await db.knowledgeDocument.count({
        where: { tenantId: r.tenantId, source: `faq:${row.id}` },
      }),
    ).toBe(1);
    expect(r.answers.at(-1)).toContain('Approved');

    // The same callback again: no second approval, no second document.
    await r.press(r.people.owner, data);
    expect(r.answers.at(-1)).toContain('Already handled');
    expect(
      await db.knowledgeDocument.count({
        where: { tenantId: r.tenantId, source: `faq:${row.id}` },
      }),
    ).toBe(1);
    const audits = await db.auditEvent.findMany({
      where: { tenantId: r.tenantId, entityId: row.id },
    });
    expect(
      audits.filter((a) => a.action === 'knowledge.suggestion_approved'),
    ).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain('Tashkent');
  });

  it('dismisses, and answers /help in the sender language', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Opening hours?', '9 to 6.');
    await r.say(r.people.admin, '/help', 1, 'ru');
    expect(r.sent.at(-1)!.text).toContain('/pending');
    expect(r.sent.at(-1)!.text).toContain('База знаний');
    await r.say(r.people.admin, '/pending');
    await r.press(r.people.admin, r.buttonData(0, 'Dismiss'));
    expect(await r.status(row.id)).toBe('DISMISSED');
    expect(
      await db.knowledgeDocument.count({ where: { tenantId: r.tenantId } }),
    ).toBe(0);
  });

  it('pages five at a time', async () => {
    const r = await rig();
    for (let i = 0; i < 6; i++)
      await r.suggest(r.tenantId, `Question number ${i}?`, 'Yes.', {
        evidence: 10 - i,
      });
    await r.say(r.people.owner, '/pending');
    expect(r.sent.filter((m) => m.text.startsWith('Question:'))).toHaveLength(
      5,
    );
    expect(r.sent.at(-1)!.text).toBe('Page 1/2');
    const before = r.sent.length;
    await r.press(r.people.owner, r.buttonData(0, 'Next'));
    expect(r.sent.slice(before).map((m) => m.text)).toEqual([
      expect.stringContaining('Question number 5?'),
      'Page 2/2',
    ]);
  });

  it('edit then approve: a hard fact has no answer until the owner writes one', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'How much is the course?', null, {
      hasHardFact: true,
    });
    await r.say(r.people.owner, '/pending');
    const card = r.sent.find((m) => m.text.includes('How much'))!;
    expect(card.text).toContain('hard fact, write your own');
    expect(card.buttons![0]!.map((b) => b.text)).toEqual(['Edit', 'Dismiss']);
    // A crafted approve on a row without an answer is refused.
    await r.press(r.people.owner, `k1:a:${row.id}`);
    expect(await r.status(row.id)).toBe('PENDING');
    expect(r.answers.at(-1)).toContain('No answer');

    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    expect(r.sent.at(-1)!.forceReply).toBe(true);
    await r.say(r.people.owner, '  Ask our manager for the price.  ', 4242);
    const saved = await db.faqSuggestion.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(saved.answer).toBe('Ask our manager for the price.');
    expect(saved.hasHardFact).toBe(false);
    expect(await r.messages()).toBe(0);
    // Telegram delivers the same answer again: still not customer text.
    await r.say(r.people.owner, '  Ask our manager for the price.  ', 4242);
    expect(await r.messages()).toBe(0);
    const again = r.sent.at(-1)!;
    expect(again.buttons![0]!.map((b) => b.text)).toContain('Approve');

    await r.press(r.people.owner, `k1:a:${row.id}`);
    expect(await r.status(row.id)).toBe('APPROVED');
    expect(
      await db.auditEvent.count({
        where: { tenantId: r.tenantId, action: 'knowledge.suggestion_edited' },
      }),
    ).toBe(1);
  });

  it('keeps ordinary chat of a linked owner, an unlinked user and a customer as intake', async () => {
    const r = await rig();
    await r.say(r.people.owner, 'Hello, what courses do you have?');
    await r.say(r.people.customer, '/pending');
    await r.say(r.people.customer, '/help');
    expect(await r.messages()).toBe(3);
    expect(r.sent).toHaveLength(0);
    // A callback with our prefix from a stranger is answered, never acted on.
    const row = await r.suggest(r.tenantId, 'Any discounts?', 'No.');
    await r.press(r.people.customer, `k1:a:${row.id}`);
    expect(await r.status(row.id)).toBe('PENDING');
  });

  it('refuses a linked OPERATOR role', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Is there parking?', 'Yes.');
    await r.say(r.people.operator, '/pending');
    expect(r.sent.at(-1)!.text).toContain('owner or admin');
    expect(r.sent.some((m) => m.text.includes('parking'))).toBe(false);
    await r.press(r.people.operator, `k1:a:${row.id}`);
    expect(await r.status(row.id)).toBe('PENDING');
    expect(await r.messages()).toBe(0);
  });

  it("refuses another tenant's suggestion id", async () => {
    const r = await rig();
    const foreign = await r.suggest(r.otherTenantId, 'Secret?', 'Other.');
    await r.press(r.people.owner, `k1:a:${foreign.id}`);
    await r.press(r.people.owner, `k1:d:${foreign.id}`);
    await r.press(r.people.owner, `k1:e:${foreign.id}`);
    expect(await r.status(foreign.id)).toBe('PENDING');
    expect(r.answers.every((a) => a.includes('Already handled'))).toBe(true);
    await r.say(r.people.owner, '/pending');
    expect(r.sent.at(-1)!.text).toBe('No pending suggestions.');
  });

  it('refuses an operator demoted after the card was sent', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Do you teach kids?', 'Yes.');
    await r.say(r.people.admin, '/pending');
    const data = r.buttonData(0, 'Approve');
    await db.operator.update({
      where: { id: r.ops.admin },
      data: { role: 'OPERATOR' },
    });
    await r.press(r.people.admin, data);
    expect(await r.status(row.id)).toBe('PENDING');
    expect(r.answers.at(-1)).toContain('owner or admin');
    await db.operator.update({
      where: { id: r.ops.admin },
      data: { role: 'ADMIN', isActive: false },
    });
    await r.press(r.people.admin, data);
    expect(await r.status(row.id)).toBe('PENDING');
  });

  it('keeps the edit when the reply is empty, and an empty answer is never saved', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Is there a trial?', 'Yes.');
    await r.say(r.people.owner, '/pending');
    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    await r.say(r.people.owner, '   ');
    expect(r.sent.at(-1)!.text).toContain('empty');
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: row.id } }))
        .answer,
    ).toBe('Yes.');
    await r.say(r.people.owner, 'Yes, one week.');
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: row.id } }))
        .answer,
    ).toBe('Yes, one week.');
    expect(await r.messages()).toBe(0);
  });

  it('lets /cancel and any other slash command end an edit; they are not swallowed', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Is there a trial?', 'Yes.');
    await r.say(r.people.owner, '/pending');
    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    await r.say(r.people.owner, '/cancel');
    expect(r.sent.at(-1)!.text).toBe('Cancelled.');
    await r.say(r.people.owner, 'now an ordinary question');
    expect(await r.messages()).toBe(1);

    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    await r.say(r.people.owner, '/start');
    expect(await r.messages()).toBe(2);
    await r.say(r.people.owner, 'another ordinary question');
    expect(await r.messages()).toBe(3);
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: row.id } }))
        .answer,
    ).toBe('Yes.');
    // /cancel with no edit in progress is ordinary customer text.
    await r.say(r.people.owner, '/cancel');
    expect(await r.messages()).toBe(4);
  });

  it('after the edit expires the text is customer intake', async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Is there a trial?', 'Yes.');
    await r.say(r.people.owner, '/pending');
    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    r.redis.data.clear(); // the 10-minute TTL ran out
    await r.say(r.people.owner, 'late answer');
    expect(await r.messages()).toBe(1);
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: row.id } }))
        .answer,
    ).toBe('Yes.');
  });

  it("does not take another person's text as the answer", async () => {
    const r = await rig();
    const row = await r.suggest(r.tenantId, 'Is there a trial?', 'Yes.');
    await r.say(r.people.owner, '/pending');
    await r.press(r.people.owner, r.buttonData(0, 'Edit'));
    await r.say(r.people.admin, 'I am just chatting');
    await r.say(r.people.customer, 'me too');
    expect(await r.messages()).toBe(2);
    expect(
      (await db.faqSuggestion.findUniqueOrThrow({ where: { id: row.id } }))
        .answer,
    ).toBe('Yes.');
  });

  it('rolls the claim back when publishing fails, and the row stays approvable', async () => {
    const r = await rig({ failSave: true });
    const row = await r.suggest(r.tenantId, 'Is there a trial?', 'Yes.');
    await r.press(r.people.owner, `k1:a:${row.id}`);
    expect(await r.status(row.id)).toBe('PENDING');
    expect(r.answers.at(-1)).toContain('Could not complete');
    expect(
      await db.knowledgeDocument.count({ where: { tenantId: r.tenantId } }),
    ).toBe(0);
  });

  describe('add from text and summary (ADR 113)', () => {
    const faqDocs = (tenantId: string) =>
      db.knowledgeDocument.findMany({
        where: { tenantId, source: { startsWith: 'faq:' } },
      });

    it('lists the new commands in /help and counts in /knowledge without text', async () => {
      const r = await rig();
      await r.suggest(r.tenantId, 'Pending one?', 'Secret answer text.');
      await r.say(r.people.owner, '/help');
      expect(r.sent.at(-1)!.text).toContain('/add');
      expect(r.sent.at(-1)!.text).toContain('/knowledge');
      await r.say(r.people.owner, '/knowledge');
      const text = r.sent.at(-1)!.text;
      expect(text).toContain('Questions and answers: 0');
      expect(text).toContain('Pending suggestions: 1');
      expect(text).toContain('/pending');
      expect(text).not.toContain('Secret');
    });

    it('previews, saves once on Save (repeat is a no-op) and audits without text', async () => {
      const r = await rig();
      await r.say(r.people.owner, '/add');
      expect(r.sent.at(-1)!.forceReply).toBe(true);
      await r.say(
        r.people.owner,
        'Where are you? <b>x</b>\nIn Tashkent. Price 500 000 UZS.',
      );
      const preview = r.sent.at(-1)!;
      expect(preview.text).toContain('Question: Where are you? <b>x</b>');
      expect(preview.text).toContain('number or date');
      expect(preview.buttons![0]!.map((b) => b.text)).toEqual([
        'Save',
        'Edit',
        'Cancel',
      ]);
      expect(await faqDocs(r.tenantId)).toHaveLength(0);
      const save = r.buttonData(0, 'Save');
      await r.press(r.people.owner, save);
      expect(r.answers.at(-1)).toContain('Saved');
      const docs = await faqDocs(r.tenantId);
      expect(docs).toHaveLength(1);
      await r.press(r.people.owner, save);
      expect(r.answers.at(-1)).toContain('Already handled');
      expect(await faqDocs(r.tenantId)).toHaveLength(1);
      const audits = await db.auditEvent.findMany({
        where: { tenantId: r.tenantId, action: 'knowledge.faq_created' },
      });
      expect(audits).toHaveLength(1);
      expect(JSON.stringify(audits)).not.toContain('Tashkent');
      expect(await r.messages()).toBe(0);
    });

    it('Edit asks again, Cancel drops the draft, bad text keeps waiting', async () => {
      const r = await rig();
      await r.say(r.people.admin, '/add');
      await r.say(r.people.admin, 'no question here');
      expect(r.sent.at(-1)!.text).toContain('Could not read');
      await r.say(r.people.admin, 'Is there a trial? Yes, free.');
      await r.press(r.people.admin, r.buttonData(0, 'Edit'));
      expect(r.sent.at(-1)!.forceReply).toBe(true);
      await r.say(r.people.admin, 'Is there a trial?\nYes, a free week.');
      expect(r.sent.at(-1)!.text).toContain('a free week');
      await r.press(r.people.admin, r.buttonData(1, 'Cancel'));
      expect(r.answers.at(-1)).toBe('Cancelled.');
      await r.press(r.people.admin, r.buttonData(1, 'Save'));
      expect(r.answers.at(-1)).toContain('Already handled');
      expect(await faqDocs(r.tenantId)).toHaveLength(0);
    });

    it('is owner/admin only; customers and operators never reach it', async () => {
      const r = await rig();
      await r.say(r.people.operator, '/add');
      expect(r.sent.at(-1)!.text).toContain('owner or admin');
      await r.say(r.people.customer, '/add');
      await r.say(r.people.customer, 'Q here? A here');
      expect(await r.messages()).toBe(2);
      expect(await faqDocs(r.tenantId)).toHaveLength(0);
    });

    it('a failed write keeps the draft so Save can be retried', async () => {
      const r = await rig({ failSave: true });
      await r.say(r.people.owner, '/add');
      await r.say(r.people.owner, 'Is there a trial? Yes.');
      await r.press(r.people.owner, r.buttonData(0, 'Save'));
      expect(r.answers.at(-1)).toContain('Could not complete');
      await r.press(r.people.owner, r.buttonData(0, 'Save'));
      expect(r.answers.at(-1)).toContain('Could not complete');
      expect(await faqDocs(r.tenantId)).toHaveLength(0);
    });
  });
});
