import { describe, expect, it } from 'vitest';
import type { AgentTurnInput } from '../core/agent/agent-turn.js';
import { NO_RESULTS_MARK } from '../core/agent/agent-turn.js';
import { AgentTools, withoutPriceAttributes } from '../core/agent/tools.js';
import { INITIAL_LOCALE_PACKS } from '../locales/locale-packs.js';
import { FactStore } from '../core/agent/facts.js';
import type {
  KnowledgePassage,
  KnowledgeSearchResult,
} from '../core/knowledge/passage.js';
import { TurnBudget } from '../core/llm/budget.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { TRAVEL_PACK, TRAVEL_PACK_V2 } from '../packs/travel/travel.pack.js';
import {
  extraction,
  runTurn,
  TEST_LIMITS,
  tourismConnector,
} from './testing/agent-harness.js';

const pack = TRAVEL_PACK_V2;
const noPhone = { hasPhone: false, phoneRequested: false };
const asked = (askedSlot: string): AgentTurnInput['progress'] => ({
  priorTurns: [
    {
      outcome: 'ASKED_SLOT',
      askedSlot,
      slotsFilled: 1,
      textFingerprint: 'x',
    },
  ],
});

async function offersOf(
  forPack: typeof TRAVEL_PACK,
): Promise<{ tools: AgentTools; facts: FactStore; summary: string }> {
  const connector = tourismConnector();
  const facts = new FactStore();
  const tools = new AgentTools({
    connector,
    pack: forPack,
    facts,
    budget: new TurnBudget(TEST_LIMITS, {
      conversationSpentNano: 0,
      tenantMonthSpentNano: 0,
    }),
    timeoutMs: 200,
    now: (): Date => new Date('2026-10-23T10:00:00Z'),
    scope: { tenantId: 'tenant-eval', conversationId: 'c' },
  });
  const search = await tools.searchBySlots({});
  const itemId = search.ok
    ? (search.items[0] as { id?: string } | undefined)?.id
    : undefined;
  const out = await tools.run('list_offers', { itemId });
  return { tools, facts, summary: out.ok ? out.summary : '' };
}

describe('hidePrices pack (travel@2)', () => {
  it('list_offers keeps dates and seats but gives no price fact or field', async () => {
    const { facts, summary } = await offersOf(pack);
    expect(summary).not.toBe('');
    expect(summary).not.toMatch(/price/iu);
    expect(facts.list().some((f) => f.value.kind === 'price')).toBe(false);
    expect(facts.list().some((f) => f.value.kind === 'availability')).toBe(
      true,
    );
  });

  it('the same connector with travel@1 does list prices', async () => {
    const { facts } = await offersOf(TRAVEL_PACK);
    expect(facts.list().some((f) => f.value.kind === 'price')).toBe(true);
  });

  it('get_quote is never available, even if a pack lists it', async () => {
    const withQuote = { ...pack, tools: [...pack.tools, 'get_quote' as const] };
    const { tools } = await offersOf(withQuote);
    expect(tools.available()).not.toContain('get_quote');
    const out = await tools.run('get_quote', { offerId: 'x' });
    expect(out.ok).toBe(false);
  });

  it('a price question collects details and contact without revealing a price', async () => {
    const run = (
      slots: Record<string, string | null>,
      input: Record<string, unknown>,
    ): ReturnType<typeof runTurn> => {
      const provider = new ScriptedLlmProvider([
        extraction(slots, 'price', 'en', 'Latn', pack),
      ]);
      return runTurn({
        provider,
        text: 'How much is Antalya?',
        pack,
        connector: tourismConnector(),
        input: { conversationLocale: 'en', contact: noPhone, ...input },
      });
    };
    const first = await run({ destination: 'Antalya' }, {});
    expect(first.result.outcome).toBe('ASKED_SLOT');
    expect(first.result.askedSlot).toBe('travelDate');
    expect(first.usage.length).toBe(1); // extraction only
    const phone = await run(
      { destination: 'Antalya', travelDate: 'July', travellers: '2 adults' },
      { progress: asked('travellers') },
    );
    expect(phone.result.phoneRequested).toBe(true);
    // Owner 2026-12-07: the price question hears why no number comes first.
    expect(phone.result.reply).toBe(
      `The exact price depends on the details of your request. ${pack.contactQuestion!['en']}`,
    );
    const done = await run(
      { destination: 'Antalya', travelDate: 'July', travellers: '2 adults' },
      { contact: { hasPhone: false, phoneRequested: true } },
    );
    expect(done.result.handover).toBeUndefined();
    expect(done.result.outcome).toBe('ANSWERED');
    // ADR 109: the collected request travels with the handover for the operator.
    expect(
      Object.fromEntries(
        Object.entries(done.result.slots).map(([k, v]) => [k, v.value]),
      ),
    ).toMatchObject({
      destination: 'Antalya',
      travelDate: 'July',
      travellers: '2 adults',
    });
    expect(done.result.facts.some((f) => f.value.kind === 'price')).toBe(false);
  });

  it('a second empty search says so and still collects the details and the phone before a person takes over', async () => {
    const en = INITIAL_LOCALE_PACKS.find((l) => l.id === 'en')!;
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ destination: 'Mars' }, 'search', 'en', 'Latn', pack),
      ]),
      text: 'Any tours to Mars?',
      pack,
      connector: tourismConnector(),
      input: {
        conversationLocale: 'en',
        contact: noPhone,
        progress: asked(NO_RESULTS_MARK),
      },
    });
    expect(result.handover).toBeUndefined();
    expect(result.askedSlot).toBe('travelDate');
    // ADR 109: no "nothing found" text; the request is collected.
    expect(result.reply).toBe(pack.slots[1]!.questions['en']);
    expect(result.reply).not.toContain(en.templates.noResults);
  });

  it('shows catalog results for a non-price request instead of asking for contact', async () => {
    const all = {
      destination: 'Antalya',
      travelDate: 'July',
      travellers: '2 adults',
    };
    const run = (
      slots: Record<string, string | null>,
      input: Record<string, unknown>,
    ): ReturnType<typeof runTurn> =>
      runTurn({
        provider: new ScriptedLlmProvider([
          extraction(slots, 'other', 'en', 'Latn', pack),
          { kind: 'tools', text: 'There are Antalya options available.' },
        ]),
        text: 'Antalya in July, 2 adults',
        pack,
        connector: tourismConnector(),
        input: { conversationLocale: 'en', ...input },
      });
    const withoutPhone = await run(all, { contact: noPhone });
    expect(withoutPhone.result.phoneRequested).toBeUndefined();
    expect(withoutPhone.result.tools.map(({ name }) => name)).toContain(
      'search_catalog',
    );
    expect(withoutPhone.result.handover).toBeUndefined();
    const withPhone = await run(all, {
      contact: { hasPhone: true, phoneRequested: false },
    });
    expect(withPhone.result.tools.map(({ name }) => name)).toContain(
      'search_catalog',
    );
    expect(withPhone.result.handover).toBeUndefined();
  });

  it('explains a contact request on "nega" and hands over when the customer then gives a contact', async () => {
    const text = 'ertaga ,finlandiyaga 2 ta katta 2 ta kichik';
    const connector = tourismConnector({ items: [] });
    const details = await runTurn({
      text,
      pack,
      connector,
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Finlandiya',
            travelDate: 'ertaga',
            travellers: '2 ta katta 2 ta kichik',
          },
          'other',
          'uz',
          'Latn',
          pack,
        ),
      ]),
      input: { conversationLocale: 'uz-Latn', contact: noPhone },
    });
    expect(details.result.phoneRequested).toBe(true);
    const history = [
      { role: 'customer' as const, text },
      { role: 'agent' as const, text: details.result.reply },
    ];
    const contact = { hasPhone: false, phoneRequested: true };
    const why = await runTurn({
      text: 'nega',
      pack,
      connector,
      provider: new ScriptedLlmProvider([]),
      input: {
        conversationLocale: 'uz-Latn',
        history,
        slots: details.result.slots,
        contact,
      },
    });
    expect(why.result.handover).toBeUndefined();
    expect(why.result.outcome).toBe('ANSWERED');
    expect(why.result.tools).toEqual([]);
    expect(why.result.reply).toMatch(/taklif/iu);
    expect(why.result.reply).not.toBe(details.result.reply);
    const ready = await runTurn({
      text: '@travel_customer',
      pack,
      connector,
      provider: new ScriptedLlmProvider([
        extraction({}, 'other', 'uz', 'Latn', pack),
      ]),
      input: {
        conversationLocale: 'uz-Latn',
        slots: why.result.slots,
        history: [
          ...history,
          { role: 'customer', text: 'nega' },
          { role: 'agent', text: why.result.reply },
        ],
        contact: { ...contact, givenNow: true },
      },
    });
    expect(ready.result.handover).toBe('REQUEST_COMPLETE');
  });

  it('hands over a requested contact even when matching catalog options exist', async () => {
    const { result } = await runTurn({
      text: '@travel_customer',
      pack,
      connector: tourismConnector(),
      provider: new ScriptedLlmProvider([
        extraction(
          {
            destination: 'Antalya',
            travelDate: 'iyul',
            travellers: '2 kattalar, 1 bola',
          },
          'other',
          'uz',
          'Latn',
          pack,
        ),
      ]),
      input: {
        conversationLocale: 'uz-Latn',
        slots: {
          destination: { value: 'Antalya', source: 'customer' },
          travelDate: { value: 'iyul', source: 'customer' },
          travellers: { value: '2 kattalar, 1 bola', source: 'customer' },
        },
        contact: { hasPhone: false, phoneRequested: true, givenNow: true },
      },
    });

    expect(result.handover).toBe('REQUEST_COMPLETE');
    expect(result.reply).toBe(pack.handoverMessage!['uz-Latn']);
  });

  it('a greeting asks the destination first', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'greeting', 'en', 'Latn', pack),
      ]),
      text: 'Hello',
      pack,
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.askedSlot).toBe('destination');
  });

  it('a catalog question mid-flow is answered, then the next missing detail is asked', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { destination: 'Antalya' },
          'availability',
          'en',
          'Latn',
          pack,
        ),
        { kind: 'tools', text: `Yes. ${pack.slots[1]!.questions['en']}` },
      ]),
      text: 'Are there places to Antalya?',
      pack,
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.facts.some((f) => f.value.kind === 'price')).toBe(false);
    expect(result.askedSlot).toBe('travelDate');
  });

  it('an answered detail is followed by the catalog answer, then the next detail', async () => {
    const { result, usage } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ destination: 'Antalya' }, 'other', 'en', 'Latn', pack),
        {
          kind: 'tools',
          text: `We have tours. ${pack.slots[1]!.questions['en']}`,
        },
      ]),
      text: 'Antalya',
      pack,
      connector: tourismConnector(),
      input: {
        conversationLocale: 'en',
        contact: noPhone,
        progress: asked('destination'),
      },
    });
    expect(usage.length).toBeGreaterThan(1); // the model answered, not a bare question
    expect(result.facts.some((f) => f.value.kind === 'price')).toBe(false);
    expect(result.askedSlot).toBe('travelDate');
  });

  it('code asks the next detail when the model did not, and never asks the phone early', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { destination: 'Antalya' },
          'availability',
          'en',
          'Latn',
          pack,
        ),
        { kind: 'tools', text: 'Yes, we have tours to Antalya.' },
      ]),
      text: 'Are there tours to Antalya?',
      pack,
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.reply).toContain(pack.slots[1]!.questions['en']!);
    expect(result.askedSlot).toBe('travelDate');
    expect(result.phoneRequested).not.toBe(true);
    expect(result.reply).not.toContain(pack.contactQuestion!['en']!);
  });

  it('price-like attributes are never shown to the model', () => {
    expect(
      withoutPriceAttributes({
        nights: '7',
        Narxi: '1200',
        price_usd: '900',
        Цена: '100',
        hotel: '4*',
      }),
    ).toEqual({ nights: '7', hotel: '4*' });
  });
});

describe('hidePrices and knowledge texts', () => {
  const passage = (documentId: string, text: string): KnowledgePassage => ({
    documentId,
    text,
    title: 'FAQ',
    source: 'faq',
    updatedAt: '2026-12-01T00:00:00Z',
    regulated: false,
    topic: null,
    score: 0.9,
  });
  const knowledgeFacts = async (
    forPack: typeof TRAVEL_PACK,
  ): Promise<string[]> => {
    const facts = new FactStore();
    const tools = new AgentTools({
      connector: tourismConnector(),
      pack: forPack,
      facts,
      budget: new TurnBudget(TEST_LIMITS, {
        conversationSpentNano: 0,
        tenantMonthSpentNano: 0,
      }),
      timeoutMs: 200,
      now: (): Date => new Date('2026-10-23T10:00:00Z'),
      scope: { tenantId: 'tenant-eval', conversationId: 'c' },
      knowledge: {
        search: (): Promise<KnowledgeSearchResult> =>
          Promise.resolve({
            ok: true as const,
            passages: [
              passage('priced', 'Antalya turi 7 kun, narxi 650 $ dan.'),
              passage('plain', 'Vizani o‘zimiz rasmiylashtiramiz.'),
            ],
          }),
      },
    });
    await tools.searchKnowledge('tur haqida');
    return facts
      .list()
      .flatMap((f) => (f.value.kind === 'knowledge' ? [f.value.text] : []));
  };

  it('travel@2 never takes a passage that states a price as a fact', async () => {
    expect(await knowledgeFacts(pack)).toEqual([
      'Vizani o‘zimiz rasmiylashtiramiz.',
    ]);
  });

  it('travel@1 keeps both passages', async () => {
    expect(await knowledgeFacts(TRAVEL_PACK)).toHaveLength(2);
  });
});

// ADR 109: a travel pack that collects the request never says "not found".
describe('noResults: collect_request (ADR 109)', () => {
  const en = INITIAL_LOCALE_PACKS.find((l) => l.id === 'en')!;
  it('an item the catalog lacks asks the next request detail, not "not found"', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ destination: 'Fukuoka' }, 'search', 'en', 'Latn', pack),
      ]),
      text: 'December, Fukuoka',
      pack,
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.outcome).not.toBe('NO_RESULTS');
    expect(result.reply).not.toContain(en.templates.noResults);
    expect(result.reply).not.toContain(en.templates.catalogIntro);
    expect(result.slots.destination?.value).toBe('Fukuoka');
  });

  it('an overview request with nothing to list asks where to go and never says the catalog is empty', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([extraction({}, 'catalog_overview')]),
      text: 'what do you have?',
      pack: { ...pack, noResults: 'collect_request' },
      connector: null,
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.reply).not.toContain(en.templates.catalogEmpty);
    expect(result.reply).not.toContain(en.templates.catalogUnavailable);
  });

  it('the same text with and without a question mark takes the same route', async () => {
    const run = (text: string): ReturnType<typeof runTurn> =>
      runTurn({
        provider: new ScriptedLlmProvider([
          extraction({ destination: 'Fukuoka' }, 'search', 'en', 'Latn', pack),
        ]),
        text,
        pack,
        connector: tourismConnector(),
        input: { conversationLocale: 'en', contact: noPhone },
      });
    const [a, b] = await Promise.all([
      run('Fukuoka in December'),
      run('Fukuoka in December?'),
    ]);
    expect(a.result.outcome).toBe(b.result.outcome);
    expect(a.result.askedSlot).toBe(b.result.askedSlot);
  });

  it('the default mode keeps the old no-results text', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ destination: 'Mars' }, 'search', 'en', 'Latn', pack),
      ]),
      text: 'Any tours to Mars?',
      pack: { ...pack, noResults: undefined, slots: pack.slots },
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.reply).toContain(en.templates.noResults);
  });
});

// ADR 109 review: collection starts only when a search finds nothing; a
// destination that matches the catalog still searches and shows the item.
describe('travel@1 searches before collecting (ADR 109)', () => {
  it.each([
    ['destination only', { destination: 'Antalya' }],
    ['destination and month', { destination: 'Antalya', travelMonth: 'july' }],
  ])('%s: the matching item is shown', async (_name, given) => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(given, 'search', 'uz', 'Latn', TRAVEL_PACK),
        { kind: 'tools', text: '{{F1}} bor.' },
      ]),
      text: 'Antalyaga',
      pack: TRAVEL_PACK,
      connector: tourismConnector(),
      input: { conversationLocale: 'uz-Latn', contact: noPhone },
    });
    expect(result.reply).toContain('Antalya 7 nights');
    expect(result.outcome).not.toBe('NO_RESULTS');
  });
});

// ADR 109 / owner contact policy: a decline never ends request collection and
// never produces "your details were sent" without a contact (live sim tour-30).
describe('collect_request with a contact decline', () => {
  const uz = INITIAL_LOCALE_PACKS.find((l) => l.id === 'uz-Latn')!;
  const slots = {
    destination: { value: 'Dubay', source: 'customer' as const },
  };
  const turn = (
    text: string,
    askedMonth: number,
    history: { role: 'customer' | 'agent'; text: string }[],
  ): ReturnType<typeof runTurn> =>
    runTurn({
      provider: new ScriptedLlmProvider([extraction({}, 'other')]),
      text,
      pack: TRAVEL_PACK,
      connector: tourismConnector(),
      input: {
        conversationLocale: 'uz-Latn',
        contact: noPhone,
        slots,
        history,
        progress: {
          priorTurns: Array.from({ length: askedMonth }, () => ({
            outcome: 'ASKED_SLOT' as const,
            askedSlot: 'travelMonth',
            slotsFilled: 1,
            textFingerprint: 'x',
          })),
        },
      },
    });
  const history = [
    { role: 'customer' as const, text: 'Dubayga tur kerak.' },
    { role: 'agent' as const, text: 'Qaysi oyda sayohat qilmoqchisiz?' },
    { role: 'customer' as const, text: 'Telefon raqamimni bermayman.' },
  ];

  it('keeps asking the missing details after a decline', async () => {
    const { result } = await turn(
      'Telegramim ham yo‘q, shu yerda yozaman.',
      1,
      history,
    );
    expect(result.outcome).toBe('ASKED_SLOT');
    expect(result.askedSlot).toBe('travelMonth');
    expect(result.reply).not.toContain('yuborildi');
  });

  it('a decline after two asks is not STUCK: it is acknowledged and the detail asked again', async () => {
    const { result } = await turn(
      "Telegramim ham yo'q, shu yerda yozaman.",
      2,
      history,
    );
    expect(result.handover).toBeUndefined();
    expect(result.outcome).toBe('ASKED_SLOT');
    expect(result.askedSlot).toBe('travelMonth');
    expect(result.reply).not.toBe('Qaysi oyda sayohat qilmoqchisiz?');
  });

  it('after the detail was asked three times a person continues here, with no claim of success', async () => {
    const { result } = await turn(
      'Telegramim ham yo‘q, shu yerda yozaman.',
      3,
      history,
    );
    expect(result.outcome).toBe('HANDOVER');
    expect(result.handover).not.toBe('REQUEST_COMPLETE');
    expect(result.reply).toBe(uz.templates.contactNotGiven);
    expect(result.reply).not.toContain('yuborildi');
  });
});
