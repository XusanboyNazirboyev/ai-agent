import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../../core/knowledge/passage.js';
import { withoutLeadingGreeting } from '../../core/agent/agent-turn.js';
import { INITIAL_LOCALE_PACKS } from '../../locales/locale-packs.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import {
  extraction,
  runTurn,
  tourismConnector,
} from '../../agent/testing/agent-harness.js';
import { TRAVEL_PACK as pack, TRAVEL_PACK_V2 } from './travel.pack.js';

// Live simulation 2026-12-08: with no destination yet, a general question
// went to the destination ask, and the model invented hotel stars and guide
// languages there. The knowledge answers it first now. Synthetic facts.
const TRANSFER =
  'Sintetik demo: transfer ikki tomonga kiradi, aeroportdan mehmonxonagacha va qaytishda.';
const port = (
  result: KnowledgeSearchResult,
): KnowledgeSearch & { queries: string[] } => {
  const queries: string[] = [];
  return {
    queries,
    search: (query): Promise<KnowledgeSearchResult> => {
      queries.push(query);
      return Promise.resolve(result);
    },
  };
};
const transfer = (): KnowledgeSearch & { queries: string[] } =>
  port({
    ok: true,
    passages: [
      {
        documentId: 'doc-transfer',
        text: TRANSFER,
        title: 'Transfer',
        source: 'Transfer',
        updatedAt: '2026-12-01T00:00:00.000Z',
        regulated: false,
        topic: null,
        score: 0.9,
      },
    ],
  });
const DESTINATION = pack.slots.find((s) => s.key === 'destination')!.questions[
  'uz-Latn'
]!;
const ask = (
  text: string,
  intent: string,
  knowledge: KnowledgeSearch,
  steps: { kind: 'tools'; text: string }[] = [],
): ReturnType<typeof runTurn> =>
  runTurn({
    provider: new ScriptedLlmProvider([
      extraction({}, intent, 'uz', 'Latn', pack),
      ...steps,
    ]),
    text,
    pack,
    connector: tourismConnector(),
    knowledge,
    input: { conversationLocale: 'uz-Latn' },
  });

describe('travel@1: a general question before the destination', () => {
  it('is answered from the knowledge, not by the destination ask', async () => {
    const knowledge = transfer();
    const { result } = await ask(
      'Transfer qaytishda ham bormi?',
      'details',
      knowledge,
      [{ kind: 'tools', text: '{{F1}}' }],
    );
    expect(knowledge.queries).toHaveLength(1);
    expect(result.outcome).not.toBe('HANDOVER');
    expect(result.reply).toContain(TRANSFER);
  });

  it('without a knowledge answer asks the destination, never a person', async () => {
    const { result } = await ask(
      'Bagaj necha kilogramm?',
      'details',
      port({ ok: true, passages: [] }),
    );
    expect(result.outcome).toBe('ASKED_SLOT');
    expect(result.askedSlot).toBe('destination');
    expect(result.reply).toBe(DESTINATION);
  });

  it('a worry no knowledge answers is met in the model’s words, with the same ask', async () => {
    const worded = 'Xavotiringizni tushunaman. Qayerga bormoqchisiz?';
    const { result } = await ask(
      'Oldin aldanganman, qo‘rqyapman',
      'details',
      port({ ok: true, passages: [] }),
      [{ kind: 'tools', text: worded }],
    );
    expect(result.reply).toBe(worded);
    expect(result.askedSlot).toBe('destination');
  });

  it('a statement without a question still asks the destination first', async () => {
    const knowledge = transfer();
    const { result } = await ask('tur kerak', 'search', knowledge);
    expect(knowledge.queries).toEqual([]);
    expect(result.askedSlot).toBe('destination');
  });
});

describe('travel@2: knowledge questions after trip details are known', () => {
  it('searches an exact FAQ when the customer gives all handover details together', async () => {
    const question = 'Dekabr oxiri, Fukuokka 5 kishi.';
    const answer =
      'Dekabr oxiriga bizda tanlovlar ko‘p. Standart, All Inclusive, Ultra All Inclusive — barchasidan variantlarimiz bor.';
    const knowledge = port({
      ok: true,
      passages: [
        {
          documentId: 'doc-travel-request',
          text: answer,
          title: 'Fukuoka, dekabr oxiri',
          source: 'travel@2 FAQ',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9,
        },
      ],
    });
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Fukuokka',
            travelDate: 'Dekabr oxiri',
            travellers: '5 kishi',
          },
          'other',
          'uz',
          'Latn',
          TRAVEL_PACK_V2,
        ),
        { kind: 'tools', text: '{{F1}}' },
      ]),
      text: question,
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
      },
    });

    expect(knowledge.queries).toEqual(['dekabr oxiri, fukuokka 5 kishi']);
    expect(result.tools.map((tool) => tool.name)).toContain('knowledge_search');
    expect(result.tools.map((tool) => tool.name)).not.toContain(
      'search_catalog',
    );
    expect(result.reply).toContain(answer);
    expect(result.phoneRequested).toBe(true);
  });

  it('asks for contact when the completed-request FAQ has no match', async () => {
    const knowledge = port({ ok: true, passages: [] });
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Antalya',
            travelDate: 'July',
            travellers: '2 adults',
          },
          'other',
          'en',
          'Latn',
          TRAVEL_PACK_V2,
        ),
      ]),
      text: 'Antalya in July, 2 adults',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge,
      input: {
        conversationLocale: 'en',
        contact: { hasPhone: false, phoneRequested: false },
      },
    });

    expect(result.tools.map((tool) => tool.name)).toContain('knowledge_search');
    expect(result.tools.map((tool) => tool.name)).not.toContain(
      'search_catalog',
    );
    expect(result.reply).toBe(TRAVEL_PACK_V2.contactQuestion?.en);
    expect(result.phoneRequested).toBe(true);
  });

  it('asks only for the date when the traveller count is already saved', async () => {
    const dateQuestion = TRAVEL_PACK_V2.slots.find(
      (slot) => slot.key === 'travelDate',
    )!.questions['uz-Latn'];
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', TRAVEL_PACK_V2),
      ]),
      text: 'Iltimos, All Inclusive tariflar haqida batafsil ma’lumot bering.',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge: port({ ok: true, passages: [] }),
      input: {
        conversationLocale: 'uz-Latn',
        history: [
          {
            role: 'customer',
            text: 'Salom, men Antaliyaga sayohat qilmoqchiman',
          },
        ],
        slots: {
          destination: { value: 'Dubai', source: 'customer' },
          travellers: { value: '4 kishi', source: 'customer' },
        },
      },
    });

    expect(result.outcome).toBe('ASKED_SLOT');
    expect(result.askedSlot).toBe('travelDate');
    expect(result.reply).toBe(dateQuestion);
    expect(result.reply).not.toMatch(/necha kishi|qancha odam/iu);
  });

  it('accepts a phone number after the contact request without a language handover', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'other', 'uz', 'Latn', TRAVEL_PACK_V2),
      ]),
      text: '+9989000000000',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge: port({ ok: true, passages: [] }),
      input: {
        conversationLocale: 'uz-Latn',
        history: [
          { role: 'customer', text: 'Dekabr oxiri, Dubai, 4 kishi' },
          {
            role: 'agent',
            text: TRAVEL_PACK_V2.contactQuestion!['uz-Latn']!,
          },
        ],
        slots: {
          destination: { value: 'Dubai', source: 'customer' },
          travelDate: { value: 'Dekabr oxiri', source: 'customer' },
          travellers: { value: '4 kishi', source: 'customer' },
        },
        contact: {
          hasPhone: false,
          phoneRequested: true,
          givenNow: true,
        },
      },
    });

    expect(result.outcome).toBe('HANDOVER');
    expect(result.handover).toBe('REQUEST_COMPLETE');
  });

  it('searches the knowledge base instead of the catalog', async () => {
    const knowledge = port({
      ok: true,
      passages: [
        {
          documentId: 'doc-all-inclusive',
          text: 'Sintetik demo: All Inclusive tarifida nonushta, tushlik va kechki ovqat bor.',
          title: 'All Inclusive',
          source: 'All Inclusive',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9,
        },
      ],
    });
    const result = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Antaliya',
            travelDate: '10-yanvar',
            travellers: '4 kishi',
          },
          'details',
          'uz',
          'Latn',
          TRAVEL_PACK_V2,
        ),
        { kind: 'tools', text: '{{F1}}' },
      ]),
      text: 'All Inclusive tarifida nimalar bor?',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
        slots: {
          destination: { value: 'Antaliya', source: 'customer' },
          travelDate: { value: '10-yanvar', source: 'customer' },
          travellers: { value: '4 kishi', source: 'customer' },
        },
      },
    });

    expect(knowledge.queries).toHaveLength(1);
    expect(result.result.reply).toContain('nonushta, tushlik va kechki ovqat');
    expect(result.result.reply).not.toContain('Katalogdan qidirdi');
  });

  it('returns the stored FAQ text when trip details were supplied in earlier turns', async () => {
    const answer =
      'All Inclusive tarifiga nonushta, tushlik va kechki ovqat kiradi.';
    const knowledge = port({
      ok: true,
      passages: [
        {
          documentId: 'doc-meal-plan',
          text: answer,
          title: 'All Inclusive',
          source: 'travel@2 FAQ',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9,
        },
      ],
    });
    const provider = new ScriptedLlmProvider([
      extraction({}, 'other', 'uz', 'Latn', TRAVEL_PACK_V2),
    ]);
    const { result } = await runTurn({
      provider,
      text: 'All Inclusive tarifida nimalar bor?',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
        slots: {
          destination: { value: 'Dubai', source: 'customer' },
          travelDate: { value: 'Dekabr oxiri', source: 'customer' },
          travellers: { value: '4 kishi', source: 'customer' },
        },
      },
    });

    expect(knowledge.queries).toEqual(['all inclusive tarifida nimalar bor']);
    expect(result.tools.map((tool) => tool.name)).toContain('knowledge_search');
    expect(result.tools.map((tool) => tool.name)).not.toContain(
      'search_catalog',
    );
    expect(result.reply).toBe(answer);
    expect(provider.calls).toHaveLength(1);
  });

  it('asks for contact after the customer gives date and party size', async () => {
    const knowledge = port({ ok: true, passages: [] });
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Antaliya',
            travelDate: '10-yanvar',
            travellers: '4 kishi',
          },
          'search',
          'uz',
          'Latn',
          TRAVEL_PACK_V2,
        ),
      ]),
      text: 'Antaliyaga 10-yanvarda 4 kishi',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
      },
    });

    expect(knowledge.queries).toEqual(['antaliyaga 10-yanvarda 4 kishi']);
    expect(result.reply).toBe(TRAVEL_PACK_V2.contactQuestion?.['uz-Latn']);
  });
});

// Owner 2026-12-14: 63 uploaded Q&A were not used — travel@2 searched only
// "details" messages, so any other intent label skipped the knowledge.
describe('travel@2: the business Q&A answers first', () => {
  const v2 = (
    text: string,
    intent: string,
    knowledge: KnowledgeSearch,
    slots: Record<string, string> = {},
  ): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([
        extraction(slots, intent, 'uz', 'Latn', TRAVEL_PACK_V2),
      ]),
      text,
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge,
      input: { conversationLocale: 'uz-Latn' },
    });

  it.each([
    'other',
    'search',
    'availability',
    'booking_interest',
    'price',
    'capabilities',
    'catalog_overview',
  ])('answers a question labelled %s with the stored text', async (intent) => {
    const { result } = await v2(
      'Transfer qaytishda ham bormi?',
      intent,
      transfer(),
    );
    expect(result.reply).toBe(TRANSFER);
  });

  it('a message that only states a detail is not searched', async () => {
    const knowledge = transfer();
    const { result } = await v2('Dubayga bormoqchiman', 'search', knowledge, {
      destination: 'Dubai',
    });
    expect(knowledge.queries).toEqual([]);
    expect(result.reply).not.toContain(TRANSFER);
  });

  it('a match the model refuses is not sent as an answer', async () => {
    const weak = port({
      ok: true,
      passages: [
        {
          documentId: 'doc-weak',
          text: TRANSFER,
          title: 'Transfer',
          source: 'Transfer',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.66,
        },
      ],
    });
    const { result } = await v2('Python kursi bormi?', 'other', weak);
    expect(result.reply).not.toContain(TRANSFER);
    expect(weak.queries).toHaveLength(1);
  });
});

// Owner screenshot 2026-12-14: "yanvar" got the stored December answer, and
// the phone was asked twice in one reply.
describe('travel@2: a stored answer fits what the customer said', () => {
  const DECEMBER =
    'Tushunarli. Dekabr oxiriga bizda tanlovlar ko‘p. Telefon raqamingizni qoldirsangiz, variantlarni ko‘rib chiqamiz.';
  const december = (): KnowledgeSearch & { queries: string[] } =>
    port({
      ok: true,
      passages: [
        {
          documentId: 'doc-december',
          text: DECEMBER,
          title: 'Dekabr',
          source: 'Dekabr',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9,
        },
      ],
    });
  const contact = TRAVEL_PACK_V2.contactQuestion!['uz-Latn']!;
  const lastDetail = (
    month: string,
    text = month,
    intent = 'other',
    knowledge = december(),
  ): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { destination: 'Fukuoka', travelDate: month, travellers: '4' },
          intent,
          'uz',
          'Latn',
          TRAVEL_PACK_V2,
        ),
        // The choice among candidates, when similarity alone is not certain.
        { kind: 'structured', value: { answer: 1 } },
      ]),
      text,
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        history: [
          {
            role: 'customer',
            text: 'Assalomu alaykum, men sayohat qilmoqchiman, yordam bera olasizmi?',
          },
          { role: 'agent', text: 'Qaysi vaqtga rejalashtiryapsiz?' },
        ],
        contact: {
          hasPhone: false,
          givenNow: false,
          phoneRequested: false,
        },
      },
    });

  it('says the stored contact offer for the month the customer named', async () => {
    const { result } = await lastDetail('yanvar');
    expect(result.reply).toBe(DECEMBER.replace('Dekabr oxiriga', 'Yanvarga'));
    expect(result.phoneRequested).toBe(true);
  });

  it('never moves a stored fact to another month', async () => {
    const FACT = 'Dekabr oyida Fukuokada havo salqin bo‘ladi.';
    const fact = port({
      ok: true,
      passages: [
        {
          documentId: 'doc-weather',
          text: FACT,
          title: 'Havo',
          source: 'Havo',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9,
        },
      ],
    });
    const { result } = await lastDetail('yanvar', 'yanvar', 'other', fact);
    expect(result.reply).not.toContain('havo');
    expect(result.reply).toContain(contact);
  });

  it('asks for the phone once when the stored text already asks', async () => {
    const { result } = await lastDetail('dekabr oxiri');
    expect(result.reply).toBe(DECEMBER);
    expect(result.phoneRequested).toBe(true);
  });

  it('a corrected month gets the stored answer for that month', async () => {
    const JANUARY = 'Yanvar oyida ham Fukuokaga variantlarimiz bor.';
    const both = port({
      ok: true,
      passages: ['Dekabr oyida Fukuokada havo salqin.', JANUARY].map(
        (text, i) => ({
          documentId: `doc-${i}`,
          text,
          title: text,
          source: text,
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.9 - i / 10,
        }),
      ),
    });
    const { result } = await lastDetail(
      'yanvar',
      'men senga yanvarda boraman dedim',
      'frustration',
      both,
    );
    expect(result.reply).toContain(JANUARY);
    expect(result.reply).not.toContain('Dekabr');
  });
});

// Owner's test chat 2026-12-14: Russian and English customers got the stored
// Uzbek text word for word.
describe('travel@2: a stored answer for a customer who writes another language', () => {
  const STORED = 'Ha, transfer narxga kiradi, 24 soat ichida kutib olamiz.';
  const stored = (): KnowledgeSearch =>
    port({
      ok: true,
      passages: [
        {
          documentId: 'doc-transfer',
          text: STORED,
          title: 'Transfer',
          source: 'Transfer',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated: false,
          topic: null,
          score: 0.95,
        },
      ],
    });
  const inRussian = (translation: string): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'ru', 'Cyrl', TRAVEL_PACK_V2),
        { kind: 'tools', text: translation },
      ]),
      text: 'Здравствуйте, а трансфер из аэропорта у вас есть?',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge: stored(),
    });

  it('is translated', async () => {
    const { result } = await inRussian(
      'Да, трансфер входит в стоимость, встретим в течение 24 часов.',
    );
    expect(result.reply).toContain('трансфер входит');
    expect(result.reply).not.toContain('narxga');
  });

  it('is sent as stored when the translation changed a number', async () => {
    const { result } = await inRussian(
      'Да, трансфер входит, встретим в течение 12 часов.',
    );
    expect(result.reply).toContain(STORED);
  });
});

describe('travel@2: a stored answer never repeats the contact ask', () => {
  const FACT = 'Misrda Uber qulay.';
  const stored = `${FACT} Telefon raqamingizni qoldiring.`;
  const run = async (
    answer: string,
    contact: { hasPhone: boolean; phoneRequested: boolean },
    history: { role: 'customer' | 'agent'; text: string }[] = [],
  ): Promise<string> => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', TRAVEL_PACK_V2),
      ]),
      text: 'Taksi uchun qaysi ilova?',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge: port({
        ok: true,
        passages: [
          {
            documentId: 'doc-taxi',
            text: answer,
            title: 'Taksi',
            source: 'faq:taxi',
            updatedAt: '2026-12-01T00:00:00.000Z',
            regulated: false,
            topic: null,
            score: 0.95,
          },
        ],
      }),
      input: { conversationLocale: 'uz-Latn', contact, history },
    });
    return result.reply;
  };
  const fresh = { hasPhone: false, phoneRequested: false };

  it('keeps the ask the first time', async () => {
    expect(await run(stored, fresh)).toBe(stored);
  });

  it('drops it when the number is known or the last reply asked', async () => {
    expect(await run(stored, { ...fresh, hasPhone: true })).toBe(FACT);
    expect(await run(stored, fresh, [{ role: 'agent', text: stored }])).toBe(
      FACT,
    );
    expect(
      await run('Hisoblab beramiz — raqamingizni qoldiring.', {
        ...fresh,
        hasPhone: true,
      }),
    ).toBe('Hisoblab beramiz.');
  });

  it('keeps information about numbers, and an answer that is only the ask', async () => {
    const info = 'Gidning telefon raqamlari beriladi.';
    const only = 'Raqamingizni qoldirsangiz, 10 daqiqada bog‘lanamiz.';
    const known = { ...fresh, hasPhone: true };
    expect(await run(info, known)).toBe(info);
    expect(await run(only, known)).toBe(only);
  });
});

describe('travel@2: a stored answer does not greet a second time (owner 2026-12-15)', () => {
  const BODY = 'Hozirgi mavsumda Misr va BAA juda ommabop.';
  const run = async (
    answer: string,
    history: { role: 'customer' | 'agent'; text: string }[],
  ): Promise<string> => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', TRAVEL_PACK_V2),
      ]),
      text: 'Qayerga sayohat bor?',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector(),
      knowledge: port({
        ok: true,
        passages: [
          {
            documentId: 'doc-where',
            text: answer,
            title: 'Yo‘nalishlar',
            source: 'faq:where',
            updatedAt: '2026-12-01T00:00:00.000Z',
            regulated: false,
            topic: null,
            score: 0.95,
          },
        ],
      }),
      input: { conversationLocale: 'uz-Latn', history },
    });
    return result.reply;
  };
  const spoken = [
    { role: 'customer' as const, text: 'salom' },
    {
      role: 'agent' as const,
      text: 'Assalomu alaykum! Qanday yordam bera olaman?',
    },
  ];

  it('drops the opening greeting once the agent has spoken', async () => {
    expect(await run(`Salom! ${BODY}`, spoken)).toBe(BODY);
    expect(await run(`Assalomu alaykum, h${BODY.slice(1)}`, spoken)).toBe(BODY);
  });

  it('knows the greetings of every language, and leaves other words alone', () => {
    const cut = (text: string): string =>
      withoutLeadingGreeting(text, INITIAL_LOCALE_PACKS);
    expect(cut('Здравствуйте! Тур включает трансфер.')).toBe(
      'Тур включает трансфер.',
    );
    expect(cut('Hello, the tour includes a transfer.')).toBe(
      'The tour includes a transfer.',
    );
    expect(cut('Ассалому алайкум! Трансфер киради.')).toBe('Трансфер киради.');
    // Not a greeting sentence: unchanged.
    expect(cut('Hi there, the tour is booked.')).toBe(
      'Hi there, the tour is booked.',
    );
    expect(cut('Salomatlik sug‘urtasi kiradi.')).toBe(
      'Salomatlik sug‘urtasi kiradi.',
    );
  });

  it('keeps it in the first reply, and an answer that is only a greeting', async () => {
    expect(await run(`Salom! ${BODY}`, [])).toBe(`Salom! ${BODY}`);
    expect(await run('Salom!', spoken)).toBe('Salom!');
  });
});

describe('travel@2: after the request was passed on (owner 2026-12-14)', () => {
  const DONE = TRAVEL_PACK_V2.handoverMessage!['uz-Latn']!;
  const filled = Object.fromEntries(
    TRAVEL_PACK_V2.slots
      .filter((slot) => slot.requiredFor.includes('handover'))
      .map((slot) => [slot.key, { value: 'x', source: 'customer' as const }]),
  );
  const run = (
    text: string,
    intent: string,
    knowledge: KnowledgeSearch,
    steps: { kind: 'tools'; text: string }[] = [],
  ): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { destination: 'Turkiya' },
          intent,
          'uz',
          'Latn',
          TRAVEL_PACK_V2,
        ),
        ...steps,
      ]),
      text,
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge,
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: true, phoneRequested: true },
        slots: filled,
        history: [
          { role: 'customer', text: '+998901234567' },
          { role: 'agent', text: DONE },
        ],
      },
    });
  const worded = 'Turkiyani ham qayd etdim, menejerimiz aniqlashtiradi.';

  it.each([
    ['turkiyaga ham tur bormi', 'search'],
    ['turkiyaga ham tur bormi?', 'details'],
    ['narxi qancha', 'price'],
  ])('answers "%s" instead of accepting again', async (text, intent) => {
    const { result } = await run(
      text,
      intent,
      port({ ok: true, passages: [] }),
      [{ kind: 'tools', text: worded }],
    );
    expect(result.handover).toBeUndefined();
    expect(result.reply).toBe(worded);
  });

  it('still passes a request for a person on', async () => {
    const { result } = await run(
      'operator bilan gaplashmoqchiman',
      'human_request',
      port({ ok: true, passages: [] }),
    );
    expect(result.outcome).toBe('HANDOVER');
  });
});

describe('travel@2: a bare destination is not an unknown language', () => {
  // The live model calls a bare place name an "other" language.
  const run = (
    text: string,
    slots: Record<string, string>,
  ): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([
        extraction(slots, 'search', 'other', 'Latn', TRAVEL_PACK_V2),
        { kind: 'tools', text: 'Qachon bormoqchisiz?' },
      ]),
      text,
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge: port({ ok: true, passages: [] }),
      input: {},
    });

  it('asks the next detail for "fukuok" as a first message', async () => {
    const { result } = await run('fukuok', { destination: 'Fukuok' });
    expect(result.outcome).not.toBe('CLARIFICATION_REQUIRED');
  });
});

describe('travel@2: the closing line never follows a question', () => {
  it('drops the question before the closing line', async () => {
    const question = 'Qachon sayohat qilishni rejalashtiryapsiz?';
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', TRAVEL_PACK_V2),
        { kind: 'tools', text: question },
      ]),
      text: 'umraga tur bormi',
      pack: TRAVEL_PACK_V2,
      connector: tourismConnector({ items: [] }),
      knowledge: port({ ok: true, passages: [] }),
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: true, asksSoFar: 3 },
        history: [
          { role: 'agent', text: 'Telefon raqamingizni qoldiring.' },
          {
            role: 'agent',
            text: TRAVEL_PACK_V2.contactQuestion!['uz-Latn']!,
          },
        ],
      },
    });
    expect(result.reply).toBe(TRAVEL_PACK_V2.handoverMessage!['uz-Latn']);
    expect(result.outcome).toBe('HANDOVER');
  });
});
