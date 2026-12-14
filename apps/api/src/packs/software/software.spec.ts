import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../../core/knowledge/passage.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import { extraction, runTurn } from '../../agent/testing/agent-harness.js';
import { CLARIFY_MARK } from '../../core/agent/agent-turn.js';
import { INITIAL_LOCALE_PACKS, UZ_LATN } from '../../locales/locale-packs.js';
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
const PRICE = UZ_LATN.templates.priceOnRequest;
const CLARIFY = UZ_LATN.templates.knowledgeClarification;
const requestQuestions = [
  ...pack.slots.map((slot) => slot.questions['uz-Latn']!),
  pack.contactQuestion!['uz-Latn'],
];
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
    'greets, answers small talk without request questions; a price request collects the system, staff count and a contact (%s)',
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
      // Owner 2026-12-07 screenshot: "yaxshi" got "Hozir qaysi tizimdan
      // foydalanasiz?". Small talk gets small talk; nothing is asked.
      expect(first.result.outcome).toBe('ANSWERED');
      expect(first.result.askedSlot).toBeUndefined();
      expect(first.result.phoneRequested).toBeFalsy();
      expect(first.result.handover).toBeUndefined();
      expect(first.result.reply).toBe('Rahmat, yaxshi!');
      for (const question of requestQuestions)
        expect(first.result.reply).not.toContain(question);
      // A price request starts the details, saying first why no number.
      const price = await run(
        'Narxi qancha?',
        [extraction({}, 'price', 'uz', 'Latn', pack)],
        knowledge,
        {
          history: [
            { role: 'agent', text: greeting.result.reply },
            { role: 'customer', text: 'Yaxshi, rahmat' },
            { role: 'agent', text: first.result.reply },
          ],
        },
      );
      expect(price.result.outcome).toBe('ASKED_SLOT');
      expect(price.result.askedSlot).toBe('currentSystem');
      expect(price.result.reply).toBe(
        `${PRICE} ${pack.slots[0]!.questions['uz-Latn']}`,
      );
      expect(price.result.reply).not.toMatch(/\d/u);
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
      expect(phone.result.reply).toBe(
        `${PRICE} ${pack.contactQuestion!['uz-Latn']}`,
      );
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
      expect(earlierAsk.result.reply).toBe(
        `${PRICE} ${pack.contactQuestion!['uz-Latn']}`,
      );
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
      // Screenshot: a price question got "...uchun kerak" (the contact purpose).
      // ADR 108: the answer comes first; a required contact may be asked again after it.
      expect(waiting.result.reply.startsWith(PRICE)).toBe(true);
      // ADR 108: never two asks in a row, even for a required contact.
      const noConsecutive = await run(
        'Nech pul o‘zi CRM?',
        [extraction({}, 'price', 'uz', 'Latn', pack)],
        knowledge,
        {
          slots: phone.result.slots,
          contact: { ...noPhone, phoneRequested: true },
          history: [{ role: 'agent', text: phone.result.reply }],
        },
      );
      expect(noConsecutive.result.reply.startsWith(PRICE)).toBe(true);
      expect(noConsecutive.result.reply).not.toContain('@username');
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

  it('an unconfirmed integration question is clarified once (no claim, no contact); a repeat collects details for a person', async () => {
    const first = await run(
      '1C bilan ishlaydimi?',
      [extraction({}, 'other', 'uz', 'Latn', pack)],
      empty,
    );
    expect(first.result.outcome).toBe('CLARIFICATION_REQUIRED');
    expect(first.result.handover).toBeUndefined();
    expect(first.result.phoneRequested).toBeFalsy();
    expect(first.result.askedSlot).toBe(CLARIFY_MARK);
    expect(first.result.reply).toBe(CLARIFY);
    expect(first.result.reply.match(/\?/gu)).toHaveLength(1);
    const again = await run(
      '1C buxgalteriya bilan',
      [extraction({}, 'other', 'uz', 'Latn', pack)],
      empty,
      {
        progress: {
          priorTurns: [
            {
              outcome: 'CLARIFICATION_REQUIRED',
              askedSlot: CLARIFY_MARK,
              slotsFilled: 0,
              textFingerprint: 'c',
            },
          ],
        },
      },
    );
    expect(again.result.askedSlot).toBe('currentSystem');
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
    // A question the knowledge cannot answer: clarified in the chat, no
    // phone loop, no hand-over, no "request sent" (owner 2026-12-07).
    const unknown = await run(
      '1C buxgalteriya bilan integratsiya bormi?',
      [extraction({ teamSize: '3' }, 'other', 'uz', 'Latn', pack)],
      empty,
      known,
    );
    expect(unknown.result.outcome).toBe('CLARIFICATION_REQUIRED');
    expect(unknown.result.handover).toBeUndefined();
    expect(unknown.result.reply).toBe(CLARIFY);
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
    expect(nega.result.reply).toContain('aniq javob va taklif yuborish');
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
  // Owner screenshot 2026-12-14: every question got "it is needed so we can...".
  it('waiting for contact: a lost model reply never becomes the contact purpose line', async () => {
    const { result } = await run(
      'yana nima bor?',
      [
        extraction({}, 'details', 'uz', 'Latn', pack),
        { kind: 'tools', text: '' },
      ],
      undefined,
      {
        slots: { currentSystem, teamSize: { value: '3', source: 'customer' } },
        contact: { hasPhone: false, phoneRequested: true },
      },
    );
    expect(result.reply).toContain(UZ_LATN.templates.knowledgeClarification);
    expect(result.reply).not.toContain(UZ_LATN.templates.contactPurpose);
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
  it('the model words the clarification; NO_ANSWER or a blocked draft falls back to the code template', async () => {
    const worded =
      'Bu integratsiya haqida tasdiqlangan ma’lumot yo‘q. Qaysi jarayonni ulamoqchisiz?';
    const model = await run(
      '1C bilan ishlaydimi?',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        { kind: 'tools', text: 'NO_ANSWER' },
        { kind: 'tools', text: worded },
      ],
      empty,
    );
    expect(model.result.outcome).toBe('CLARIFICATION_REQUIRED');
    expect(model.result.reply).toBe(worded);
    const refused = await run(
      '1C bilan ishlaydimi?',
      [
        extraction({}, 'other', 'uz', 'Latn', pack),
        { kind: 'tools', text: 'NO_ANSWER' },
        { kind: 'tools', text: 'NO_ANSWER' },
      ],
      empty,
    );
    expect(refused.result.reply).toBe(CLARIFY);
    expect(refused.result.handover).toBeUndefined();
  });

  it('a conversation reply that only defers to a person is treated as NO_ANSWER (ADR 108)', async () => {
    const clarify =
      'Bu integratsiya haqida tasdiqlangan ma’lumot yo‘q. Qaysi jarayonni ulamoqchisiz?';
    for (const deferred of [
      'Operatorimiz tekshirib aytadi.',
      '1C buxgalteriya bilan integratsiya bo‘yicha aniq ma’lumotni operatorimiz tez orada sizga yetkazadi.',
    ]) {
      const { result } = await run(
        '1C bilan integratsiya bormi?',
        [
          extraction({}, 'other', 'uz', 'Latn', pack),
          { kind: 'tools', text: deferred },
          { kind: 'tools', text: clarify },
        ],
        empty,
      );
      // The deferral never reaches the customer; the clarification does.
      expect(result.reply, deferred).toBe(clarify);
    }
  });

  it('a "yo‘q" to a contact ask is a calm decline, not a search (owner 2026-12-07)', async () => {
    for (const text of ['yoq', 'yo‘q', "yo'q"]) {
      const { result } = await run(text, [], empty, {
        history: [{ role: 'agent', text: pack.contactQuestion!['uz-Latn'] }],
        contact: { ...noPhone, phoneRequested: true },
      });
      expect(result.reply).toBe(UZ_LATN.templates.offerDeclined);
      expect(result.handover).toBeUndefined();
      expect(result.tools).toEqual([]);
    }
  });

  it('"nega raqamimni jo‘natishim kerak" after a contact ask hears why', async () => {
    const { result } = await run(
      'nega raqamimni jo‘natishim kerak',
      [],
      empty,
      {
        history: [{ role: 'agent', text: pack.contactQuestion!['uz-Latn'] }],
        contact: { ...noPhone, phoneRequested: true },
      },
    );
    expect(result.reply).toBe(UZ_LATN.templates.contactPurpose);
    expect(result.handover).toBeUndefined();
  });

  it('"can we talk on Instagram" after a contact ask is a yes, not a question to the team', async () => {
    const { result } = await run(
      'Instagramdan gaplashsak bo‘ladimi?',
      [],
      empty,
      {
        history: [{ role: 'agent', text: pack.contactQuestion!['uz-Latn'] }],
        contact: { ...noPhone, phoneRequested: true },
      },
    );
    expect(result.reply).toBe(UZ_LATN.templates.offerDeclined);
    expect(result.handover).toBeUndefined();
  });

  it('every locale has a safe clarification and price line: one question, no operator, no digits', () => {
    for (const locale of INITIAL_LOCALE_PACKS) {
      const { knowledgeClarification, priceOnRequest } = locale.templates;
      expect(knowledgeClarification.match(/[?？]/gu)).toHaveLength(1);
      expect(knowledgeClarification).not.toMatch(/operator|оператор|\d|@/iu);
      expect(priceOnRequest).not.toMatch(/\d|\?/u);
    }
    expect(INITIAL_LOCALE_PACKS.map((l) => l.id).sort()).toEqual([
      'en',
      'ru',
      'uz-Cyrl',
      'uz-Latn',
    ]);
  });
  it('owner screenshot: "omon crmni olmoqchiman" -> the detail ask reacts to the message (model-worded)', async () => {
    const welcome =
      'Ajoyib, xursandmiz! Sizga mos taklif tayyorlashimiz uchun: hozir qaysi tizimdan foydalanasiz?';
    const buy = await run(
      'omon crmni olmoqchiman',
      [
        extraction({}, 'booking_interest', 'uz', 'Latn', pack),
        { kind: 'tools', text: welcome },
      ],
      found,
    );
    expect(buy.result.askedSlot).toBe('currentSystem');
    expect(buy.result.reply).toBe(welcome);
    const none =
      'Tushunarli, unda noldan boshlaymiz. Tizimdan nechta xodimingiz foydalanadi?';
    const next = await run(
      'hech qaysi',
      [
        // An answer to the asked detail asks nothing (2026-12-08: a question
        // intent, not a "?", now means answer-first).
        extraction(
          { currentSystem: 'hech qaysi' },
          'other',
          'uz',
          'Latn',
          pack,
        ),
        { kind: 'tools', text: none },
      ],
      found,
      {
        history: [
          { role: 'customer', text: 'omon crmni olmoqchiman' },
          { role: 'agent', text: welcome },
        ],
        progress: {
          priorTurns: [
            {
              outcome: 'ASKED_SLOT',
              askedSlot: 'currentSystem',
              slotsFilled: 0,
              textFingerprint: 'b',
            },
          ],
        },
      },
    );
    expect(next.result.askedSlot).toBe('teamSize');
    expect(next.result.reply).toBe(none);
  });

  it('the bare pack question is only the fallback when the model fails', async () => {
    const { result } = await run(
      'omon crmni olmoqchiman',
      [extraction({}, 'booking_interest', 'uz', 'Latn', pack)],
      found,
    );
    expect(result.askedSlot).toBe('currentSystem');
    expect(result.reply).toBe(pack.slots[0]!.questions['uz-Latn']);
  });
  it('owner screenshot: contact ask -> "yoq" -> "nega" hears why a contact was asked, not a product pitch', async () => {
    const { result } = await run('nega', [], found, {
      history: [
        { role: 'agent', text: pack.contactQuestion!['uz-Latn'] },
        { role: 'customer', text: 'yoq' },
        { role: 'agent', text: UZ_LATN.templates.offerDeclined },
      ],
      contact: { ...noPhone, phoneRequested: true },
    });
    expect(result.reply).toBe(UZ_LATN.templates.contactPurpose);
    expect(result.tools).toEqual([]);
    expect(result.handover).toBeUndefined();
  });
});
