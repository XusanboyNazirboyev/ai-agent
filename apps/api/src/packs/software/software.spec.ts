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
const currentSystem = { value: 'Excel', source: 'customer' };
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
  knowledge: KnowledgeSearch | undefined,
  input: Record<string, unknown> = {},
): ReturnType<typeof runTurn> =>
  runTurn({
    provider: new ScriptedLlmProvider(steps),
    text,
    pack,
    connector: null,
    ...(knowledge ? { knowledge } : {}),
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
      ['currentSystem', ['handover']],
      ['teamSize', ['handover']],
    ]);
    expect(pack.contactQuestion?.['uz-Latn']).toContain('@username');
    expect(pack.actions).toEqual([]);
  });

  it.each([
    ['knowledge available', found],
    ['knowledge disabled', undefined],
  ])(
    'greets, asks the current system and staff count, then waits for a contact (%s)',
    async (_mode, knowledge) => {
      const greeting = await run(
        'Assalomu alaykum',
        [extraction({}, 'greeting', 'uz', 'Latn', pack)],
        knowledge,
      );
      expect(greeting.result.reply).toBe('Va alaykum assalom! Yaxshimisiz?');
      const first = await run(
        'Yaxshi, rahmat',
        [extraction({}, 'small_talk', 'uz', 'Latn', pack)],
        knowledge,
        { history: [{ role: 'agent', text: greeting.result.reply }] },
      );
      expect(first.result.outcome).toBe('ASKED_SLOT');
      expect(first.result.askedSlot).toBe('currentSystem');
      expect(first.result.reply).toBe(pack.slots[0]!.questions['uz-Latn']);
      const staff = await run(
        'Excel',
        [extraction({ currentSystem: 'Excel' }, 'details', 'uz', 'Latn', pack)],
        knowledge,
      );
      expect(staff.result.askedSlot).toBe('teamSize');
      const phone = await run(
        '5 tacha. narxiga qarab',
        [extraction({ teamSize: '5' }, 'price', 'uz', 'Latn', pack)],
        knowledge,
        { progress: askedTeam, slots: staff.result.slots },
      );
      expect(phone.result.phoneRequested).toBe(true);
      expect(phone.result.reply).toBe(pack.contactQuestion!['uz-Latn']);
      expect(phone.result.handover).toBeUndefined();
      const earlierAsk = await run(
        '5 tacha. narxiga qarab',
        [extraction({ teamSize: '5' }, 'price', 'uz', 'Latn', pack)],
        knowledge,
        {
          progress: askedTeam,
          slots: staff.result.slots,
          contact: { ...noPhone, phoneRequested: true },
        },
      );
      expect(earlierAsk.result.reply).toBe(pack.contactQuestion!['uz-Latn']);
      expect(earlierAsk.result.handover).toBeUndefined();
      const waiting = await run(
        'Nech pul o‘zi CRM?',
        [extraction({}, 'price', 'uz', 'Latn', pack)],
        knowledge,
        {
          slots: phone.result.slots,
          contact: { ...noPhone, phoneRequested: true },
        },
      );
      expect(waiting.result.handover).toBeUndefined();
      expect(waiting.result.reply).not.toContain(
        pack.handoverMessage!['uz-Latn'],
      );
      const done = await run(
        '+998 90 123 45 67',
        [extraction({}, 'other', 'uz', 'Latn', pack)],
        knowledge,
        {
          slots: phone.result.slots,
          contact: { ...noPhone, phoneRequested: true, givenNow: true },
        },
      );
      expect(done.result.handover).toBe('REQUEST_COMPLETE');
      expect(done.result.reply).toBe(pack.handoverMessage!['uz-Latn']);
    },
  );

  it('an unanswered feature question starts by asking which system the prospect uses', async () => {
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
      { progress: askedTeam, slots: { currentSystem } },
    );
    expect(phone.result.reply).toBe(pack.contactQuestion!['uz-Latn']);
  });

  it('a feature question is answered from knowledge, then code asks about the current system', async () => {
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
      slots: { currentSystem, teamSize: { value: '3', source: 'customer' } },
      contact: { hasPhone: false, phoneRequested: true },
      // The contact was just asked (2026-12-07 rule: never in two replies in a row).
      history: [{ role: 'agent', text: pack.contactQuestion!['uz-Latn'] }],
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
      '1C buxgalteriya bilan integratsiya bormi?',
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
  it('replay: "nega" after the contact question is answered without calling the model', async () => {
    const contactQ = pack.contactQuestion!['uz-Latn'];
    const history = [
      { role: 'customer' as const, text: 'Narxi qancha?' },
      { role: 'agent' as const, text: pack.slots[1]!.questions['uz-Latn'] },
      { role: 'customer' as const, text: "faqat o'zim" },
      { role: 'agent' as const, text: contactQ },
    ];
    const known = {
      history,
      slots: { currentSystem, teamSize: { value: '1', source: 'customer' } },
      contact: { hasPhone: false, phoneRequested: true },
    };
    const nega = await run('nega', [], empty, known);
    expect(nega.result.outcome).toBe('ANSWERED');
    expect(nega.result.handover).toBeUndefined();
    expect(nega.result.reply).toContain('bog‘lanib, aniq ma’lumot va taklif');
    expect(nega.usage).toEqual([]);
    const second = await run(
      'nega raqamim kerak',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        {
          kind: 'tools',
          text: 'Jamoamiz sizga batafsil ma’lumot bera olishi uchun.',
        },
      ],
      empty,
      {
        ...known,
        history: [
          ...history,
          { role: 'customer', text: 'nega' },
          { role: 'agent', text: nega.result.reply },
        ],
      },
    );
    expect(second.result.outcome).toBe('ANSWERED');
    expect(second.result.handover).toBeUndefined();
    expect(second.result.reply).not.toBe(nega.result.reply);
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
    '"what do you offer" (%s) is answered from knowledge, then the current system is asked',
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

  it('waiting for contact: "ha" twice never gets the same canned line twice in a row', async () => {
    const known = {
      slots: { currentSystem, teamSize: { value: '3', source: 'customer' } },
      contact: { hasPhone: false, phoneRequested: true },
    };
    const first = await run(
      'ha',
      [extraction({}, 'price', 'uz', 'Latn', pack)],
      empty,
      known,
    );
    expect(first.result.outcome).toBe('ANSWERED');
    const second = await run(
      'ha',
      [extraction({}, 'price', 'uz', 'Latn', pack)],
      empty,
      { ...known, history: [{ role: 'agent', text: first.result.reply }] },
    );
    expect(second.result.reply).not.toBe(first.result.reply);
  });

  it('waiting for contact: the model answers what the customer wrote', async () => {
    const answer = 'Jamoamiz aniq taklifni yuborishi uchun kontakt kerak.';
    const { result } = await run(
      'nima kerak',
      [
        extraction({}, 'price', 'uz', 'Latn', pack),
        { kind: 'tools', text: answer },
      ],
      empty,
      {
        slots: { currentSystem, teamSize: { value: '3', source: 'customer' } },
        contact: { hasPhone: false, phoneRequested: true },
      },
    );
    expect(result.reply).toContain(answer);
  });
  // sim soft-11 (2026-12-07): price -> "raqam bermayman" got the contact ask,
  // then the system question came back two turns after it was asked.
  it('a phone decline gets "fine, ask here" and no contact ask (owner 2026-12-07)', async () => {
    const { result } = await run(
      'Raqam bermayman, shunchaki bilmoqchi edim',
      [extraction({}, 'price', 'uz', 'Latn', pack)],
      empty,
      { progress: askedTeam, slots: { currentSystem } },
    );
    expect(result.outcome).toBe('ANSWERED');
    expect(result.handover).toBeUndefined();
    expect(result.phoneRequested).not.toBe(true);
    expect(result.reply).not.toContain(pack.contactQuestion!['uz-Latn']);
  });

  it('a detail asked in an earlier turn is not asked again after another reply', async () => {
    const { result } = await run(
      'Narxi qancha?',
      [extraction({}, 'price', 'uz', 'Latn', pack)],
      empty,
      {
        slots: { currentSystem },
        progress: {
          priorTurns: [
            { ...askedTeam.priorTurns[0] },
            {
              outcome: 'ANSWERED' as const,
              slotsFilled: 1,
              textFingerprint: 'y',
            },
          ],
        },
      },
    );
    expect(result.askedSlot).not.toBe('teamSize');
  });
});
