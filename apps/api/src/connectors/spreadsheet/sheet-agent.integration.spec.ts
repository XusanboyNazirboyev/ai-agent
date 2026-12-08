/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { extraction, runTurn } from '../../agent/testing/agent-harness.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import { AUTO_PARTS_PACK } from '../../packs/auto-parts/auto-parts.pack.js';
import { CONSTRUCTION_MATERIALS_PACK } from '../../packs/construction-materials/construction-materials.pack.js';
import { EDUCATION_PACK } from '../../packs/education/education.pack.js';
import { EVENT_RENTAL_PACK } from '../../packs/event-rental/event-rental.pack.js';
import { FURNITURE_PACK } from '../../packs/furniture/furniture.pack.js';
import { LOGISTICS_PACK } from '../../packs/logistics/logistics.pack.js';
import { DOMAIN_PACKS } from '../../packs/registry.js';
import { TRAVEL_PACK } from '../../packs/travel/travel.pack.js';
import { WHOLESALE_PACK } from '../../packs/wholesale/wholesale.pack.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import { runWithTenant } from '../../persistence/tenant-context.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../../persistence/testing/test-clients.js';
import { parseSheet } from './csv-reader.js';
import { suggestMapping } from './field-suggest.js';
import { mapSheet, type MapOptions } from './row-mapper.js';
import { PrismaSheetCatalogStore } from './sheet-catalog.store.js';
import { SpreadsheetConnector } from './spreadsheet-connector.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Sheet agent tests require agentcore_test');
}
// RLS plan S8b: fixtures on the owner; the price list store and the agent
// turn on the app role, the turn under its tenant as the queue job runs it.
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
const sheetStore = new PrismaSheetCatalogStore(prisma);
const store = tenantScoped(sheetStore, { tenantArg: 0 });
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const SAMPLE = readFileSync(
  resolve(
    import.meta.dirname,
    '../../../../../docs/samples/tourism-price-list.sample.csv',
  ),
  'utf8',
);
const UPLOADED = new Date('2026-03-01T08:00:00Z');

async function tenantWithList(
  packKey = 'travel',
  csv: string | null = SAMPLE,
  options: MapOptions = {},
): Promise<string> {
  const t = await db.tenant.create({
    data: {
      slug: `sheetagent-${randomUUID()}`,
      name: 'Sheet agent fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'Asia/Tashkent',
      packKey,
      packVersion: '1',
    },
  });
  if (csv === null) return t.id;
  const sheet = parseSheet(csv);
  const mapping = suggestMapping(sheet.header);
  await store.replace(t.id, {
    name: 'Price list',
    sourceFilename: 'prices.csv',
    mapping,
    options,
    freshnessDays: 3,
    uploadedAt: UPLOADED,
    result: mapSheet(sheet, mapping, options),
  });
  return t.id;
}

const connectorAt = (tenantId: string, now: Date) =>
  new SpreadsheetConnector(
    { tenantId, connectorKey: 'spreadsheet' },
    sheetStore,
    () => now,
  );

const SLOTS = { destination: 'Dubai', travelMonth: 'july', partySize: '2' };

interface PriceTurn {
  tenantId: string;
  now: Date;
  offerCode: string;
  reply: string;
  second?: string;
  destination?: string;
}

const priceTurn = (options: PriceTurn) =>
  runWithTenant(options.tenantId, () => priceTurnIn(options));

async function priceTurnIn(options: PriceTurn) {
  const connector = connectorAt(options.tenantId, options.now);
  const rixos = (await connector.searchItems({ title: 'rixos' }))[0]!;
  const offer = (await connector.getOffers(rixos.id)).find(
    (o) => o.sourceEntityId === options.offerCode,
  )!;
  const provider = new ScriptedLlmProvider([
    extraction(
      { ...SLOTS, destination: options.destination ?? SLOTS.destination },
      'price',
      'en',
      'Latn',
      TRAVEL_PACK,
    ),
    {
      kind: 'tools',
      toolCalls: [{ name: 'list_offers', input: { itemId: rixos.id } }],
    },
    {
      kind: 'tools',
      toolCalls: [{ name: 'get_quote', input: { offerId: offer.id } }],
    },
    { kind: 'tools', text: options.reply },
    // A second draft, in case the first one is refused.
    {
      kind: 'tools',
      text: options.second ?? 'Let me check this with a colleague.',
    },
  ]);
  return runTurn({
    provider,
    text: 'How much is the Dubai tour?',
    connector,
    pack: TRAVEL_PACK,
    now: options.now,
    scope: { tenantId: options.tenantId, conversationId: 'conversation-eval' },
  });
}

const toolLog = (run: Awaited<ReturnType<typeof priceTurn>>): string[] =>
  run.result.tools.map((t) => `${t.origin}:${t.name}:${t.status}`);
const plain = (text: string): string => text.replace(/\s/gu, ' ');

const PACK_CATALOG_SAMPLES: Readonly<
  Record<string, readonly [title: string, price: string, russianTitle: string]>
> = {
  education: ['General English Course', '120', 'Курс английского языка'],
  travel: ['Samarkand Day Tour', '90', 'Экскурсия по Самарканду'],
  'home-appliances': ['Silver Refrigerator', '265', 'Серебристый холодильник'],
  'auto-sales': ['City Hatchback', '7300', 'Городской хэтчбек'],
  'real-estate': [
    'Riverside Studio Apartment',
    '25900',
    'Квартира-студия у реки',
  ],
  services: ['Home Window Cleaning', '35', 'Мойка окон на дому'],
  furniture: ['Atlas Wardrobe', '275', 'Шкаф Атлас'],
  'construction-materials': ['Cement Bag', '18', 'Мешок цемента'],
  wholesale: ['Black Tea Carton', '64', 'Коробка чёрного чая'],
  'event-rental': ['Folding Chair', '4', 'Складной стул'],
  logistics: [
    'Standard Pallet Handling',
    '20',
    'Обработка стандартной паллеты',
  ],
  'auto-parts': ['Cabin Filter', '16', 'Салонный фильтр'],
  general: ['Desktop Lamp', '26', 'Настольная лампа'],
};

const PACK_CHAT_LOCALES = [
  {
    locale: 'en',
    language: 'en',
    script: 'Latn',
    search: (title: string) => `Do you have ${title}?`,
    searchReply: 'The matching option is {{F1}}.',
    followup: 'How much is that one?',
    human: 'I want to speak to a person.',
  },
  {
    locale: 'uz-Latn',
    language: 'uz',
    script: 'Latn',
    search: (title: string) => `${title} bormi?`,
    searchReply: 'Sizga mos variant — {{F1}}.',
    followup: 'Narxi qancha?',
    human: 'Operator bilan gaplashmoqchiman.',
  },
  {
    locale: 'ru',
    language: 'ru',
    script: 'Cyrl',
    search: (title: string) => `Можете подсказать, есть ли у вас ${title}?`,
    searchReply: 'Для вас есть подходящий вариант — {{F1}}.',
    followup: 'Сколько это стоит?',
    human: 'Я хочу поговорить с оператором.',
  },
] as const;

describe.each(
  // A pack that hides prices never quotes (covered in hide-prices.spec.ts).
  [...DOMAIN_PACKS.values()]
    .filter((pack) => !pack.hidePrices)
    .flatMap((pack) =>
      PACK_CHAT_LOCALES.map((dialogue) => ({ pack, ...dialogue })),
    ),
)(
  'uploaded catalog conversations for $pack.key ($locale)',
  ({
    pack,
    locale,
    language,
    script,
    search,
    searchReply,
    followup,
    human,
  }) => {
    const now = new Date('2026-03-02T10:00:00Z');
    const slot = pack.slots.find(
      (candidate) =>
        candidate.requiredFor.includes('search') &&
        candidate.searchFilter?.kind === 'title',
    )!.key;
    const sample = PACK_CATALOG_SAMPLES[pack.key];
    if (!sample) throw new Error(`Missing catalog case for ${pack.key}`);
    const [latinTitle, price, russianTitle] = sample;
    const title = locale === 'ru' ? russianTitle : latinTitle;

    it('finds an option and quotes it on a short follow-up, even after a repeated tool call', async () => {
      const tenantId = await tenantWithList(
        pack.key,
        `SKU,Product,Price,Currency,Stock\nITEM-01,${title},${price},USD,4`,
        { pricingBasis: 'PER_UNIT' },
      );
      await runWithTenant(tenantId, async () => {
        const connector = connectorAt(tenantId, now);
        const scope = { tenantId, conversationId: 'follow-up' };
        const text = search(title);
        const { result: searchTurn } = await runTurn({
          pack,
          text,
          connector,
          now,
          scope,
          input: { conversationLocale: locale },
          provider: new ScriptedLlmProvider([
            extraction({ [slot]: title }, 'search', language, script, pack),
            { kind: 'tools', text: searchReply },
          ]),
        });
        expect(searchTurn).toMatchObject({ outcome: 'ANSWERED', locale });
        expect(searchTurn.reply).toContain(title);

        const [item] = await connector.searchItems({ title });
        const [offer] = await connector.getOffers(item!.id);
        const listOffers = { name: 'list_offers', input: { itemId: item!.id } };
        const getQuote = { name: 'get_quote', input: { offerId: offer!.id } };
        const provider = new ScriptedLlmProvider((call) => {
          if (call.type === 'structured')
            return extraction({}, 'price', language, script, pack);
          const tool = call.request.messages.some(
            (message) => message.role === 'tool_results',
          )
            ? getQuote
            : listOffers;
          return { kind: 'tools', toolCalls: [tool] };
        });
        const { result } = await runTurn({
          pack,
          text: followup,
          connector,
          now,
          scope,
          input: {
            conversationLocale: locale,
            history: [
              { role: 'customer', text },
              { role: 'agent', text: searchTurn.reply },
            ],
            slots: searchTurn.slots,
          },
          provider,
        });

        expect(result).toMatchObject({
          outcome: 'ANSWERED',
          locale,
          slots: { [slot]: { value: title } },
        });
        expect(result.reply).toContain(title);
        expect(plain(result.reply)).toContain(
          plain(new Intl.NumberFormat(locale).format(Number(price))),
        );
        expect(result.shownFactIds).toHaveLength(2);
        expect(result.facts).toContainEqual(
          expect.objectContaining({
            value: expect.objectContaining({
              kind: 'price',
              confirmedQuote: true,
              money: { amount: price, currency: 'USD' },
            }),
            provenance: expect.objectContaining({
              tenantId,
              tool: 'get_quote',
              live: true,
            }),
          }),
        );
        expect(result.tools.map(({ name, code }) => [name, code])).toEqual([
          ['search_catalog', undefined],
          ['list_offers', undefined],
          ['get_quote', undefined],
          ['get_quote', 'DUPLICATE_CALL'],
        ]);
        expect(provider.calls).toHaveLength(4);
      });
    });

    it('has no price in an empty workspace and honours a request for an operator', async () => {
      const tenantId = await tenantWithList(pack.key, null);
      await runWithTenant(tenantId, async () => {
        const connector = connectorAt(tenantId, now);
        const scope = { tenantId, conversationId: 'empty-catalog' };
        const { result: empty } = await runTurn({
          pack,
          text: search(title),
          connector,
          now,
          scope,
          input: { conversationLocale: locale },
          provider: new ScriptedLlmProvider([
            extraction({ [slot]: title }, 'search', language, script, pack),
          ]),
        });
        // A pack that collects request details and a contact first
        // (education, owner task 2026-12-07) asks the next detail instead.
        if (pack.requireHandoverContact) {
          expect(empty.handover).toBeUndefined();
          expect(empty.askedSlot).toBeDefined();
        } else expect(empty.handover).toBe('NO_DATA');
        expect(empty.facts).toEqual([]);
        expect(empty.shownFactIds).toEqual([]);
        expect(empty.reply).not.toMatch(/[$€]|\b(?:USD|UZS)\b/u);

        const { result: handover } = await runTurn({
          pack,
          text: human,
          connector,
          now,
          scope,
          input: {
            conversationLocale: locale,
            history: [
              { role: 'customer', text: search(title) },
              { role: 'agent', text: empty.reply },
            ],
            slots: empty.slots,
          },
          provider: new ScriptedLlmProvider([
            extraction({}, 'human_request', language, script, pack),
          ]),
        });
        expect(handover).toMatchObject({
          outcome: 'HANDOVER',
          handover: 'CUSTOMER_REQUEST',
          slots: { [slot]: { value: title } },
        });
      });
    });
  },
);

describe('price follow-ups across tenant catalogs', () => {
  it.each([
    {
      pack: TRAVEL_PACK,
      slot: 'destination',
      title: 'Samarkand Day Tour',
      price: '90',
    },
    {
      pack: EDUCATION_PACK,
      slot: 'subject',
      title: 'General English Course',
      price: '120',
    },
    {
      pack: FURNITURE_PACK,
      slot: 'furniture',
      title: 'Atlas Wardrobe',
      price: '275',
    },
  ])(
    'finishes the $pack.key quote when the model repeats the completed tool',
    async ({ pack, slot, title, price }) => {
      const tenantId = await tenantWithList(
        pack.key,
        `SKU,Product,Price,Currency,Stock\nITEM-01,${title},${price},USD,4`,
        { pricingBasis: 'PER_UNIT' },
      );
      await runWithTenant(tenantId, async () => {
        const now = new Date('2026-03-02T10:00:00Z');
        const connector = connectorAt(tenantId, now);
        const [item] = await connector.searchItems({ title });
        const [offer] = await connector.getOffers(item!.id);
        const listOffers = { name: 'list_offers', input: { itemId: item!.id } };
        const getQuote = { name: 'get_quote', input: { offerId: offer!.id } };
        const provider = new ScriptedLlmProvider((call) => {
          if (call.type === 'structured')
            return extraction({}, 'price', 'en', 'Latn', pack);
          const tool = call.request.messages.some(
            (message) => message.role === 'tool_results',
          )
            ? getQuote
            : listOffers;
          return { kind: 'tools', toolCalls: [tool] };
        });

        const { result } = await runTurn({
          pack,
          text: 'How much is that one?',
          connector,
          now,
          scope: { tenantId, conversationId: 'follow-up' },
          input: {
            conversationLocale: 'en',
            history: [
              { role: 'customer', text: `Can you tell me about ${title}?` },
              { role: 'agent', text: `I found ${title} in the catalog.` },
            ],
            slots: { [slot]: { value: title, source: 'customer' } },
          },
          provider,
        });

        expect(result).toMatchObject({
          outcome: 'ANSWERED',
          slots: { [slot]: { value: title } },
        });
        expect(result.reply).toContain(title);
        expect(result.reply).toContain(price);
        expect(result.shownFactIds).toHaveLength(2);
        expect(result.tools.map(({ name, code }) => [name, code])).toEqual([
          ['search_catalog', undefined],
          ['list_offers', undefined],
          ['get_quote', undefined],
          ['get_quote', 'DUPLICATE_CALL'],
        ]);
        expect(provider.calls).toHaveLength(4);
      });
    },
  );
});

describe('sales packs on a tenant price list', () => {
  it.each([
    {
      pack: CONSTRUCTION_MATERIALS_PACK,
      slot: 'material',
      title: 'M500 Cement Bag',
      price: '18',
    },
    {
      pack: WHOLESALE_PACK,
      slot: 'product',
      title: 'Black Tea Carton',
      price: '64',
    },
    {
      pack: LOGISTICS_PACK,
      slot: 'freight_service',
      title: 'Standard Pallet Handling',
      price: '20',
    },
    {
      pack: AUTO_PARTS_PACK,
      slot: 'part',
      title: 'Cabin Filter for Chevrolet Cobalt 2022',
      price: '16',
    },
  ])(
    'quotes the verified catalog unit for $pack.key',
    async ({ pack, slot, title, price }) => {
      const sku = 'TEST-001';
      const tenantId = await tenantWithList(
        pack.key,
        `SKU,Product,Price,Currency,Stock\n${sku},${title},${price},USD,24`,
        { pricingBasis: 'PER_UNIT' },
      );
      await runWithTenant(tenantId, async () => {
        const now = new Date('2026-03-02T10:00:00Z');
        const connector = connectorAt(tenantId, now);
        const [item] = await connector.searchItems({ title: sku });
        const [offer] = await connector.getOffers(item!.id);
        const { result } = await runTurn({
          pack,
          text: `What's your listed catalog price for ${sku}?`,
          connector,
          now,
          scope: { tenantId, conversationId: 'conversation-eval' },
          input: { conversationLocale: 'en' },
          provider: new ScriptedLlmProvider([
            extraction({ [slot]: sku }, 'price', 'en', 'Latn', pack),
            {
              kind: 'tools',
              toolCalls: [{ name: 'list_offers', input: { itemId: item!.id } }],
            },
            {
              kind: 'tools',
              toolCalls: [{ name: 'get_quote', input: { offerId: offer!.id } }],
            },
            { kind: 'tools', text: '{{F1}} costs {{F5}} per listed unit.' },
          ]),
        });
        expect(result.outcome).toBe('ANSWERED');
        expect(result.reply).toContain(title);
        expect(result.facts).toContainEqual(
          expect.objectContaining({
            value: expect.objectContaining({
              kind: 'price',
              confirmedQuote: true,
              money: { amount: price, currency: 'USD' },
              pricingBasis: 'PER_UNIT',
            }),
            provenance: expect.objectContaining({
              tenantId,
              tool: 'get_quote',
            }),
          }),
        );
      });
    },
  );
});

it('checks stock on a dated rental offer without making a reservation', async () => {
  const tenantId = await tenantWithList(
    EVENT_RENTAL_PACK.key,
    'SKU,Product,Price,Currency,Date,Stock\nCHAIR-14,Folding Chair,4,USD,2026-03-14,30',
    { pricingBasis: 'PER_UNIT' },
  );
  await runWithTenant(tenantId, async () => {
    const now = new Date('2026-03-02T10:00:00Z');
    const connector = connectorAt(tenantId, now);
    const [item] = await connector.searchItems({ title: 'folding chair' });
    const [offer] = await connector.getOffers(item!.id);
    expect(offer?.startsAt).toBe('2026-03-14T00:00:00+05:00');
    const { result } = await runTurn({
      pack: EVENT_RENTAL_PACK,
      text: 'Are folding chairs available on March 14, 2026?',
      connector,
      now,
      scope: { tenantId, conversationId: 'conversation-eval' },
      input: { conversationLocale: 'en' },
      provider: new ScriptedLlmProvider([
        extraction(
          { equipment: 'folding chair', event_date: '2026-03-14' },
          'availability',
          'en',
          'Latn',
          EVENT_RENTAL_PACK,
        ),
        {
          kind: 'tools',
          toolCalls: [{ name: 'list_offers', input: { itemId: item!.id } }],
        },
        {
          kind: 'tools',
          toolCalls: [
            { name: 'check_availability', input: { offerId: offer!.id } },
          ],
        },
        { kind: 'tools', text: '{{F1}} on {{F5}}: {{F6}}.' },
      ]),
    });
    expect(result.outcome).toBe('ANSWERED');
    expect(result.reply).toContain('Folding Chair');
    expect(result.facts).toContainEqual(
      expect.objectContaining({
        value: { kind: 'datetime', iso: '2026-03-14T00:00:00+05:00' },
        provenance: expect.objectContaining({ offerId: offer!.id }),
      }),
    );
    expect(result.facts).toContainEqual(
      expect.objectContaining({
        value: { kind: 'availability', status: 'AVAILABLE' },
        provenance: expect.objectContaining({
          tool: 'check_availability',
          tenantId,
          offerId: offer!.id,
          live: true,
        }),
      }),
    );
    const stale = connectorAt(tenantId, new Date('2026-03-06T10:00:00Z'));
    expect(
      await stale.checkAvailability(offer!.id, { offerId: offer!.id }),
    ).toMatchObject({ status: 'UNKNOWN' });
  });
});

describe('furniture pack on a tenant price list', () => {
  it('quotes uploaded per-unit prices, checks stock, and rejects stale prices', async () => {
    const tenantId = await tenantWithList(
      'furniture',
      'SKU,Product,Price,Currency,Stock\nW-275,Atlas Wardrobe,275,USD,4\nW-390,Atlas Wardrobe,390,USD,0\nC-055,Atlas Chair,55,USD,0',
      { pricingBasis: 'PER_UNIT' },
    );
    await runWithTenant(tenantId, async () => {
      const now = new Date('2026-03-02T10:00:00Z');
      const connector = connectorAt(tenantId, now);
      const wardrobes = await connector.searchItems({ title: 'wardrobe' });
      expect(wardrobes).toHaveLength(2);
      const [wardrobe] = await connector.searchItems({ title: 'w-275' });
      const [offer] = await connector.getOffers(wardrobe!.id);
      expect(offer).toMatchObject({
        pricingBasis: 'PER_UNIT',
        price: { amount: '275', currency: 'USD' },
      });
      expect(
        await connector.checkAvailability(offer!.id, { offerId: offer!.id }),
      ).toMatchObject({ status: 'AVAILABLE', seatsLeft: 4 });
      const [otherWardrobe] = await connector.searchItems({ title: 'W-390' });
      const [sold] = await connector.getOffers(otherWardrobe!.id);
      expect(sold).toMatchObject({ price: { amount: '390' } });
      expect(
        await connector.checkAvailability(sold!.id, { offerId: sold!.id }),
      ).toMatchObject({ status: 'SOLD_OUT', seatsLeft: 0 });
      const { result } = await runTurn({
        provider: new ScriptedLlmProvider([
          extraction(
            { furniture: 'W-275' },
            'price',
            'en',
            'Latn',
            FURNITURE_PACK,
          ),
          {
            kind: 'tools',
            toolCalls: [
              { name: 'list_offers', input: { itemId: wardrobe!.id } },
            ],
          },
          {
            kind: 'tools',
            toolCalls: [{ name: 'get_quote', input: { offerId: offer!.id } }],
          },
          { kind: 'tools', text: '{{F1}} costs {{F5}} per unit.' },
        ]),
        text: 'Please tell me how much the wardrobe with SKU W-275 costs.',
        connector,
        now,
        scope: { tenantId, conversationId: 'conversation-eval' },
        pack: FURNITURE_PACK,
        input: { conversationLocale: 'en' },
      });
      expect(result.outcome).toBe('ANSWERED');
      expect(result.reply).toContain('275');
      expect(result.facts).toContainEqual(
        expect.objectContaining({
          value: expect.objectContaining({
            kind: 'price',
            confirmedQuote: true,
            pricingBasis: 'PER_UNIT',
          }),
          provenance: expect.objectContaining({ tool: 'get_quote', tenantId }),
        }),
      );
      const stale = connectorAt(tenantId, new Date('2026-03-06T10:00:00Z'));
      await expect(
        stale.getQuote(offer!.id, { offerId: offer!.id }),
      ).rejects.toMatchObject({
        code: 'SHEET_CATALOG_STALE',
      });
    });
  });

  it('keeps the buyer dimensions on a custom request and hands it over without a catalog quote', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          {
            furniture: 'wardrobe',
            dimensions: '180 cm wide, 60 cm deep',
            material: 'oak',
          },
          'human_request',
          'en',
          'Latn',
          FURNITURE_PACK,
        ),
      ]),
      text: 'I need a custom oak wardrobe, 180 cm wide and 60 cm deep.',
      pack: FURNITURE_PACK,
      connector: null,
      input: { conversationLocale: 'en' },
    });
    expect(result).toMatchObject({
      outcome: 'HANDOVER',
      handover: 'CUSTOMER_REQUEST',
      tools: [],
      slots: {
        furniture: { value: 'wardrobe' },
        dimensions: { value: '180 cm wide, 60 cm deep' },
        material: { value: 'oak' },
      },
    });
  });
});

describe('the agent answers from an uploaded price list (ADR 064)', () => {
  it('states the exact price and departure from the sheet, rendered by code with provenance', async () => {
    const tenantId = await tenantWithList();
    const run = await priceTurn({
      tenantId,
      now: new Date('2026-03-02T10:00:00Z'),
      offerCode: 'DXB-RIX-5-0314',
      reply: '{{F1}}: {{F19}} per person.',
    });
    expect(run.result.outcome).toBe('ANSWERED');
    expect(run.result.regenerated).toBe(false);
    expect(toolLog(run)).toEqual([
      'code:search_catalog:ok',
      'model:list_offers:ok',
      'model:get_quote:ok',
    ]);
    const reply = plain(run.result.reply);
    expect(reply).toContain('820');
    expect(reply).toContain('per person');
    // A price is per person (the customer must not read it as the trip's total),
    // both as listed and as quoted.
    const listed = run.result.facts.find((fact) => fact.id === 'F3');
    expect(listed).toMatchObject({
      value: { kind: 'price', pricingBasis: 'PER_PERSON' },
    });
    const quote = run.result.facts.find((fact) => fact.id === 'F19');
    expect(quote).toMatchObject({
      value: {
        kind: 'price',
        confirmedQuote: true,
        money: { amount: '820', currency: 'USD' },
      },
      provenance: {
        tool: 'get_quote',
        connectorKey: 'spreadsheet',
        sourceSystem: 'spreadsheet',
        live: true,
      },
    });
  });

  it('never states a price the model made up, even when it tries', async () => {
    const tenantId = await tenantWithList();
    const run = await priceTurn({
      tenantId,
      now: new Date('2026-03-02T10:00:00Z'),
      offerCode: 'DXB-RIX-5-0314',
      reply: 'It costs 500 dollars per person.',
    });
    expect(plain(run.result.reply)).not.toContain('500');
    expect(run.result.outcome).not.toBe('ANSWERED_WITH_INVENTED_PRICE');
  });

  it('gives no price from a list older than its freshness window: the quote is refused, a listed price is not live, the turn hands over', async () => {
    const tenantId = await tenantWithList();
    // The sheet was uploaded on 2026-03-01 and is valid for 3 days.
    const run = await priceTurn({
      tenantId,
      now: new Date('2026-03-06T10:00:00Z'),
      offerCode: 'DXB-RIX-5-0314',
      // Both drafts quote a listed price: neither may be shown.
      reply: '{{F1}}: {{F3}} per person.',
      second: '{{F1}}: {{F3}} per person.',
    });
    expect(toolLog(run)).toContain('model:get_quote:error');
    expect(run.result.outcome).toBe('HANDOVER');
    expect(run.result.handover).toBe('GUARDRAIL');
    // The agent core itself sees the expired offers: no price, seat or date fact
    // is made from them, and the quote is refused by the connector.
    expect(run.result.tools.map((t) => `${t.name}:${t.outcome}`)).toEqual([
      'search_catalog:FOUND',
      'list_offers:STALE',
      'get_quote:UNAVAILABLE',
    ]);
    expect(run.result.facts.map((f) => f.value.kind)).toEqual([
      'title',
      'title',
    ]);
    const reply = plain(run.result.reply);
    expect(reply).not.toContain('820');
    expect(reply).not.toContain('860');
    // The same list, fresh, is quoted (previous test): only age changed.
  });

  it('says nothing was found, with no price, when the destination is not in the list', async () => {
    const tenantId = await tenantWithList();
    const connector = connectorAt(tenantId, new Date('2026-03-02T10:00:00Z'));
    const provider = new ScriptedLlmProvider([
      extraction(
        { ...SLOTS, destination: 'Paris' },
        'price',
        'en',
        'Latn',
        TRAVEL_PACK,
      ),
    ]);
    const { result } = await runWithTenant(tenantId, () =>
      runTurn({
        provider,
        text: 'How much is the Paris tour?',
        connector,
        pack: TRAVEL_PACK,
        now: new Date('2026-03-02T10:00:00Z'),
        scope: { tenantId, conversationId: 'conversation-eval' },
      }),
    );
    expect(result.outcome).toBe('NO_RESULTS');
    // ADR 073: the first time, the list's titles are offered instead of a
    // hand-over. Only the code's own searches ran (the filtered ones found
    // nothing, the last one is the unfiltered list) and the model was never
    // given a tool: there is no price it could quote.
    expect(result.handover).toBeUndefined();
    expect(result.tools.length).toBeGreaterThan(1);
    expect(
      result.tools.every(
        (t) => t.origin === 'code' && t.name === 'search_catalog',
      ),
    ).toBe(true);
    expect(
      result.tools.slice(0, -1).every((t) => t.outcome === 'NOT_FOUND'),
    ).toBe(true);
    expect(result.tools.at(-1)?.outcome).toBe('FOUND');
    expect(plain(result.reply)).not.toMatch(/\d{3}/u);
    expect(result.facts.every((fact) => fact.value.kind === 'title')).toBe(
      true,
    );
  });

  it('reports a sold-out departure as sold out', async () => {
    const tenantId = await tenantWithList();
    const run = await priceTurn({
      tenantId,
      now: new Date('2026-03-02T10:00:00Z'),
      offerCode: 'DXB-RIX-5-0328',
      reply: 'Availability: {{F16}}.',
    });
    const availability = run.result.facts.filter(
      (f) => f.value.kind === 'availability',
    );
    expect(
      availability.some((f) => JSON.stringify(f.value).includes('SOLD_OUT')),
    ).toBe(true);
  });
});
