import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../../core/knowledge/passage.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import { extraction, runTurn } from '../../agent/testing/agent-harness.js';
import { DOMAIN_PACKS, SIGNUP_PACK_KEYS, packByKey } from '../registry.js';
import { SOFTWARE_PACK as pack } from './software.pack.js';

const FEATURES =
  'The system collects customers from Telegram, Instagram and WhatsApp in one place.';
const port = (result: KnowledgeSearchResult): KnowledgeSearch => ({
  search: (): Promise<KnowledgeSearchResult> => Promise.resolve(result),
});
const found = port({
  ok: true,
  passages: [
    {
      documentId: 'doc-features',
      text: FEATURES,
      title: 'Features',
      source: 'Features',
      updatedAt: '2026-12-01T00:00:00.000Z',
      regulated: false,
      topic: null,
      score: 0.9,
    },
  ],
});
const empty = port({ ok: true, passages: [] });
const noPhone = { hasPhone: false, phoneRequested: false };
const askedTeam = {
  priorTurns: [
    {
      outcome: 'ASKED_SLOT' as const,
      askedSlot: 'teamSize',
      slotsFilled: 0,
      textFingerprint: 'x',
    },
  ],
};
const run = (
  text: string,
  steps: ConstructorParameters<typeof ScriptedLlmProvider>[0],
  knowledge: KnowledgeSearch,
  input: Record<string, unknown> = {},
): ReturnType<typeof runTurn> =>
  runTurn({
    provider: new ScriptedLlmProvider(steps),
    text,
    pack,
    connector: null,
    knowledge,
    input: { conversationLocale: 'uz-Latn', contact: noPhone, ...input },
  });

describe('software@1 (SaaS sales, no prices, owner 2026-12-02)', () => {
  it('is registered and offered at signup; knowledge only, prices hidden', () => {
    expect(DOMAIN_PACKS.get('software@1')).toBe(pack);
    expect(packByKey('software')).toBe(pack);
    expect(SIGNUP_PACK_KEYS).toContain('software');
    expect(pack.hidePrices).toBe(true);
    expect(pack.tools).toEqual(['knowledge_search']);
    expect(pack.slots.map((s) => [s.key, s.requiredFor])).toEqual([
      ['teamSize', ['handover']],
    ]);
    expect(pack.contactQuestion?.['uz-Latn']).toContain('@username');
    expect(pack.actions).toEqual([]);
  });

  it('a price question asks the staff count, then the phone, then hands over with the pack text', async () => {
    const first = await run(
      'Narxi qancha?',
      [extraction({}, 'price', 'uz', 'Latn', pack)],
      found,
    );
    expect(first.result.outcome).toBe('ASKED_SLOT');
    expect(first.result.reply).toBe(pack.slots[0]!.questions['uz-Latn']);
    expect(first.usage).toHaveLength(1); // extraction only, no model reply
    const phone = await run(
      '5 ta',
      [extraction({ teamSize: '5' }, 'other', 'uz', 'Latn', pack)],
      found,
      { progress: askedTeam },
    );
    expect(phone.result.phoneRequested).toBe(true);
    expect(phone.result.reply).toBe(pack.contactQuestion!['uz-Latn']);
    const done = await run(
      '+998 90 123 45 67',
      [extraction({ teamSize: '5' }, 'other', 'uz', 'Latn', pack)],
      found,
      { contact: { hasPhone: true, phoneRequested: true } },
    );
    expect(done.result.handover).toBe('REQUEST_COMPLETE');
    expect(done.result.reply).toBe(pack.handoverMessage!['uz-Latn']);
  });

  it('a question the knowledge cannot answer still asks the staff count and the phone before a person takes over', async () => {
    const first = await run(
      '1C bilan ishlaydimi?',
      [extraction({}, 'other', 'uz', 'Latn', pack)],
      empty,
    );
    expect(first.result.handover).toBeUndefined();
    expect(first.result.reply).toBe(pack.slots[0]!.questions['uz-Latn']);
    const phone = await run(
      '3 kishi',
      [extraction({ teamSize: '3' }, 'other', 'uz', 'Latn', pack)],
      empty,
      { progress: askedTeam },
    );
    expect(phone.result.reply).toBe(pack.contactQuestion!['uz-Latn']);
  });

  it('a feature question is answered from knowledge, then code asks the staff count', async () => {
    const { result } = await run(
      'Qaysi kanallarni ulaydi?',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        { kind: 'tools', text: '{{F1}}' },
      ],
      found,
    );
    expect(result.outcome).toBe('ANSWERED');
    expect(result.reply).toContain(FEATURES);
    expect(result.reply).toContain(pack.slots[0]!.questions['uz-Latn']);
    expect(result.phoneRequested).toBeFalsy();
  });

  it('after the phone question, a question is answered from knowledge; only a contact hands over (owner 2026-12-02)', async () => {
    const known = {
      slots: { teamSize: { value: '3', source: 'customer' } },
      contact: { hasPhone: false, phoneRequested: true },
    };
    const question = await run(
      'dastur haqida qisqacha malumot ber',
      [
        extraction({ teamSize: '3' }, 'details', 'uz', 'Latn', pack),
        { kind: 'tools', text: '{{F1}}' },
      ],
      found,
      known,
    );
    expect(question.result.outcome).toBe('ANSWERED');
    expect(question.result.handover).toBeUndefined();
    expect(question.result.reply).toContain(FEATURES);
    expect(question.result.reply).not.toContain(
      pack.contactQuestion!['uz-Latn'],
    );
    const contact = await run(
      '@omon_client',
      [extraction({ teamSize: '3' }, 'other', 'uz', 'Latn', pack)],
      found,
      { ...known, contact: { ...known.contact, givenNow: true } },
    );
    expect(contact.result.handover).toBe('REQUEST_COMPLETE');
    expect(contact.result.reply).toBe(pack.handoverMessage!['uz-Latn']);
    // A question the knowledge cannot answer: no phone loop, no "request sent".
    const unknown = await run(
      'nega telefonimni qoldirishim kerak',
      [extraction({ teamSize: '3' }, 'other', 'uz', 'Latn', pack)],
      empty,
      known,
    );
    expect(unknown.result.handover).toBe('NO_DATA');
    expect(unknown.result.reply).not.toContain(
      pack.contactQuestion!['uz-Latn'],
    );
  });

  // Owner 2026-12-02 real chat: price -> staff count -> "faqat o'zim" -> phone
  // question -> "nega" -> "nega raqamim kerak". Step 1 quality: the model
  // answers the conversation itself; no frustration template, no hand-over.
  it('replay: "nega" and "nega raqamim kerak" after the contact question are answered by the model', async () => {
    const contactQ = pack.contactQuestion!['uz-Latn'];
    const history = [
      { role: 'customer' as const, text: 'Narxi qancha?' },
      { role: 'agent' as const, text: pack.slots[0]!.questions['uz-Latn'] },
      { role: 'customer' as const, text: "faqat o'zim" },
      { role: 'agent' as const, text: contactQ },
    ];
    const known = {
      history,
      slots: { teamSize: { value: '1', source: 'customer' } },
      contact: { hasPhone: false, phoneRequested: true },
    };
    const why =
      'Menejer sizga aniq taklifni yuborishi uchun kerak. Savollaringizni shu yerda ham berishingiz mumkin.';
    const bot: string[] = [contactQ ?? ''];
    const nega = await run(
      'nega',
      [
        extraction({}, 'frustration', 'uz', 'Latn', pack),
        { kind: 'tools', text: why },
      ],
      empty,
      known,
    );
    expect(nega.result.outcome).toBe('ANSWERED');
    expect(nega.result.handover).toBeUndefined();
    expect(nega.result.reply).toBe(why);
    expect(nega.result.askedSlot).not.toBe('apology:frustration');
    bot.push(nega.result.reply);
    const second = await run(
      'nega raqamim kerak',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        { kind: 'tools', text: why + ' Ha' },
      ],
      empty,
      {
        ...known,
        history: [
          ...history,
          { role: 'customer', text: 'nega' },
          { role: 'agent', text: why },
        ],
      },
    );
    expect(second.result.outcome).toBe('ANSWERED');
    expect(second.result.handover).toBeUndefined();
    bot.push(second.result.reply);
    expect(new Set(bot).size).toBe(bot.length);
    // The model cannot answer without a fact: it declines and a person gets it.
    const declined = await run(
      'nega raqamim kerak',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        { kind: 'tools', text: 'NO_ANSWER' },
      ],
      empty,
      known,
    );
    expect(declined.result.handover).toBe('NO_DATA');
  });

  it('a repeated frustration on a knowledge-only pack is not a COMPLAINT hand-over', async () => {
    const { result } = await run(
      'nega',
      [
        extraction({}, 'frustration', 'uz', 'Latn', pack),
        { kind: 'tools', text: 'Tushunarli, aniqlashtiraman.' },
      ],
      empty,
      {
        slots: { teamSize: { value: '1', source: 'customer' } },
        contact: { hasPhone: false, phoneRequested: true },
        progress: {
          priorTurns: [
            {
              outcome: 'ANSWERED' as const,
              askedSlot: 'apology:frustration',
              slotsFilled: 1,
              textFingerprint: 'x',
            },
          ],
        },
      },
    );
    expect(result.handover).toBeUndefined();
  });

  it.each(['catalog_overview', 'capabilities'])(
    '"what do you offer" (%s) is answered from knowledge, then the staff count is asked',
    async (intent) => {
      const { result } = await run(
        'Menga nima taklif qila olasiz?',
        [
          extraction({}, intent, 'uz', 'Latn', pack),
          { kind: 'tools', text: '{{F1}}' },
        ],
        found,
      );
      expect(result.outcome).toBe('ANSWERED');
      expect(result.reply).toContain(FEATURES);
      expect(result.reply).toContain(pack.slots[0]!.questions['uz-Latn']);
    },
  );

  it.each(['catalog_overview', 'capabilities'])(
    '"what do you offer" (%s) with nothing in knowledge introduces the assistant, without a word about price',
    async (intent) => {
      const { result } = await run(
        'Menga nima taklif qila olasiz?',
        [extraction({}, intent, 'uz', 'Latn', pack)],
        empty,
      );
      expect(result.outcome).toBe('ANSWERED');
      expect(result.handover).toBeUndefined();
      expect(result.reply).toContain(pack.capabilities['uz-Latn']);
      expect(result.reply).not.toMatch(/narx|menejer/iu);
    },
  );

  it('no introduction text mentions a price or a manager unasked (software@1, travel@2)', () => {
    for (const p of [pack, packByKey('travel')!])
      for (const text of Object.values(p.capabilities))
        expect(text).not.toMatch(
          /narx|нарх|менежер|menejer|цен|менеджер|price|manager/iu,
        );
  });
});
