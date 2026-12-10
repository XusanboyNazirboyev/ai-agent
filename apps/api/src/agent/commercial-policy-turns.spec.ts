/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, expect, it } from 'vitest';
import type { CommercialPolicy, DomainPack } from '@agentcore/shared';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../core/knowledge/passage.js';
import type { LocaleId } from '../core/locales/locale-pack.js';
import {
  ScriptedLlmProvider,
  type ScriptStep,
} from '../core/llm/scripted-llm-provider.js';
import { EN, RU, UZ_CYRL, UZ_LATN } from '../locales/locale-packs.js';
import { SOFTWARE_PACK } from '../packs/software/software.pack.js';
import { PLAIN_EDUCATION_PACK } from './testing/plain-education-pack.js';
import { KNOWLEDGE_ONLY_PACK } from './testing/knowledge-only-pack.js';
import { extraction, runTurn } from './testing/agent-harness.js';
import { packForTenant } from './commercial-policy.js';

// ADR 105: the tenant's price and discount policy is enforced by code before
// any tool, fact or model wording. Scripted provider, synthetic facts only.
const IELTS = 'mock-education:edu-ielts-001';
const WEEKDAY = 'mock-education:offer:ielts-group-weekday';
const MONEY = /150|US\$|\$|dollar|so‘m|so'm/iu;
const LOCALE_PACKS = { 'uz-Latn': UZ_LATN, 'uz-Cyrl': UZ_CYRL, ru: RU, en: EN };
const LANG: Record<LocaleId, [string, string]> = {
  'uz-Latn': ['uz', 'Latn'],
  'uz-Cyrl': ['uz', 'Cyrl'],
  ru: ['ru', 'Cyrl'],
  en: ['en', 'Latn'],
};
// The examples the owner task lists, one per locale.
const PRICE_TEXT: Record<LocaleId, string> = {
  'uz-Latn': 'IELTS kursi narxi qancha?',
  'uz-Cyrl': 'IELTS курси нархи қанча?',
  ru: 'Сколько стоит курс IELTS?',
  en: 'How much does the IELTS course cost?',
};
const DISCOUNT_TEXT: Record<LocaleId, string> = {
  'uz-Latn': 'Talabalarga chegirma bormi?',
  'uz-Cyrl': 'Кўп олсак чегирма қиласизми?',
  ru: 'Сделаете скидку за количество?',
  en: 'Can you lower the price?',
};

const policy = (
  priceHandling: CommercialPolicy['priceHandling'],
  discountHandling: CommercialPolicy['discountHandling'] = 'HANDOVER',
): CommercialPolicy => ({ priceHandling, discountHandling });

/** A model that would look up and state the live quote if it were asked. */
const quoteScript = (pack: DomainPack, intent = 'price'): ScriptStep[] => [
  extraction({ subject: 'IELTS' }, intent, 'uz', 'Latn', pack),
  {
    kind: 'tools',
    toolCalls: [{ name: 'list_offers', input: { itemId: IELTS } }],
  },
  {
    kind: 'tools',
    toolCalls: [{ name: 'get_quote', input: { offerId: WEEKDAY } }],
  },
  { kind: 'tools', text: '{{F1}} kursi narxi: {{F10}}.' },
];

async function priceTurn(
  mode: CommercialPolicy['priceHandling'],
  locale: LocaleId = 'uz-Latn',
) {
  const pack = packForTenant(PLAIN_EDUCATION_PACK, policy(mode));
  const [language, script] = LANG[locale];
  const steps = quoteScript(pack);
  steps[0] = extraction({ subject: 'IELTS' }, 'price', language, script, pack);
  const provider = new ScriptedLlmProvider(steps);
  const { result } = await runTurn({
    provider,
    pack,
    text: PRICE_TEXT[locale],
    input: { conversationLocale: locale },
  });
  const offered = provider.calls.flatMap((call) =>
    call.type === 'tools' ? call.request.tools.map((tool) => tool.name) : [],
  );
  return { result, offered, calls: provider.calls.length };
}

describe('price policy (ADR 105)', () => {
  it('SHOW_VERIFIED_PRICE keeps the verified quote flow', async () => {
    const { result, offered } = await priceTurn('SHOW_VERIFIED_PRICE');
    expect(result.outcome).toBe('ANSWERED');
    expect(result.reply).toMatch(/150/u);
    expect(offered).toContain('get_quote');
    expect(result.facts.find((f) => f.id === 'F10')?.provenance.tool).toBe(
      'get_quote',
    );
    expect(result.routing).toMatchObject({
      pricePolicy: 'SHOW_VERIFIED_PRICE',
      quoteToolAvailable: true,
    });
    expect(result.commercialRequest).toBeUndefined();
  });

  it.each(['HANDOVER', 'CUSTOM_QUOTE'] as const)(
    '%s: no price, no quote tool, no model call after extraction; a person gets the request',
    async (mode) => {
      const { result, offered, calls } = await priceTurn(mode);
      expect(result.outcome).toBe('HANDOVER');
      expect(result.reply).not.toMatch(MONEY);
      expect(offered).not.toContain('get_quote');
      expect(calls).toBe(1);
      expect(result.facts.some((f) => f.value.kind === 'price')).toBe(false);
      expect(result.reply).toContain(
        mode === 'CUSTOM_QUOTE'
          ? UZ_LATN.templates.customQuote
          : UZ_LATN.templates.priceOnRequest,
      );
      expect(result.commercialRequest).toBe(
        mode === 'CUSTOM_QUOTE' ? 'CUSTOM_QUOTE' : 'PRICE_REQUEST',
      );
      expect(result.routing).toMatchObject({
        pricePolicy: mode,
        quoteToolAvailable: false,
        commercialRequest: result.commercialRequest,
      });
    },
  );

  it.each(['uz-Latn', 'uz-Cyrl', 'ru', 'en'] as const)(
    'HANDOVER in %s explains in the customer’s language',
    async (locale) => {
      const { result } = await priceTurn('HANDOVER', locale);
      expect(result.locale).toBe(locale);
      expect(result.reply).toContain(
        LOCALE_PACKS[locale].templates.priceOnRequest,
      );
      expect(result.reply).not.toMatch(MONEY);
    },
  );

  it('CUSTOM_QUOTE with request details asks one detail first, then a contact, then hands over with the details', async () => {
    const pack = packForTenant(SOFTWARE_PACK, policy('CUSTOM_QUOTE'));
    const knowledge: KnowledgeSearch = {
      search: () => Promise.resolve({ ok: true, passages: [] }),
    };
    const first = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'price', 'uz', 'Latn', pack),
      ]),
      pack,
      connector: null,
      knowledge,
      text: 'narxi qancha',
      input: { contact: { hasPhone: false, phoneRequested: false } },
    });
    expect(first.result.outcome).toBe('ASKED_SLOT');
    expect(first.result.reply).toContain(UZ_LATN.templates.customQuote);
    expect(first.result.reply).not.toMatch(MONEY);
    // Every detail known, the phone given now: the person gets a custom quote
    // request, though this message itself was not a price question.
    const last = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { currentSystem: 'Excel', teamSize: '8' },
          'other',
          'uz',
          'Latn',
          pack,
        ),
      ]),
      pack,
      connector: null,
      knowledge,
      text: '+998 90 123 45 67',
      input: {
        slots: {
          currentSystem: { value: 'Excel', confidence: 1, turn: 1 },
          teamSize: { value: '8', confidence: 1, turn: 2 },
        } as never,
        contact: { hasPhone: false, phoneRequested: true, givenNow: true },
        progress: {
          priorTurns: [
            {
              outcome: 'ASKED_SLOT',
              askedSlot: 'currentSystem',
              intent: 'price',
            },
            { outcome: 'ANSWERED', askedSlot: null, intent: 'details' },
          ],
        },
      },
    });
    expect(last.result.outcome).toBe('HANDOVER');
    expect(last.result.commercialRequest).toBe('CUSTOM_QUOTE');
    expect(Object.keys(last.result.slots)).toEqual(
      expect.arrayContaining(['currentSystem', 'teamSize']),
    );
  });

  it('a price, a discount or both in the knowledge never reach the customer when hidden', async () => {
    const passage = (id: string, text: string) => ({
      documentId: id,
      text,
      title: id,
      source: id,
      updatedAt: '2026-12-01T00:00:00.000Z',
      regulated: false,
      topic: null,
      score: 0.9,
    });
    const NEUTRAL = 'Sintetik demo: darslar haftada uch marta bo‘ladi.';
    const knowledge = (): KnowledgeSearch => ({
      search: (): Promise<KnowledgeSearchResult> =>
        Promise.resolve({
          ok: true,
          passages: [
            passage('price', 'Sintetik demo: oyiga 900 000 so‘m.'),
            passage('discount', 'Sintetik demo: talabalarga 20% chegirma.'),
            passage('neutral', NEUTRAL),
          ],
        }),
    });
    for (const mode of ['HANDOVER', 'SHOW_VERIFIED_PRICE'] as const) {
      const pack = packForTenant(KNOWLEDGE_ONLY_PACK, policy(mode));
      const { result } = await runTurn({
        provider: new ScriptedLlmProvider([
          extraction({}, 'details', 'uz', 'Latn', pack),
          { kind: 'tools', text: '{{F1}} {{F2}} {{F3}}' },
          { kind: 'tools', text: '{{F1}}' },
        ]),
        pack,
        connector: null,
        knowledge: knowledge(),
        text: 'darslar qanday o‘tadi',
      });
      const shown = result.facts.map((f) => JSON.stringify(f.value)).join(' ');
      // An old discount never shows: no source verifies discounts.
      expect(shown, mode).not.toMatch(/chegirma/u);
      expect(shown, mode).toContain('uch marta');
      if (mode === 'HANDOVER') expect(shown).not.toMatch(/900/u);
      else expect(shown).toMatch(/900/u);
      expect(result.reply).not.toMatch(/chegirma|20%/u);
    }
  });
});

async function discountTurn(
  mode: CommercialPolicy['discountHandling'],
  intent = 'discount',
  locale: LocaleId = 'uz-Latn',
) {
  const pack = packForTenant(
    PLAIN_EDUCATION_PACK,
    policy('SHOW_VERIFIED_PRICE', mode),
  );
  const [language, script] = LANG[locale];
  const provider = new ScriptedLlmProvider([
    extraction({ subject: 'IELTS' }, intent, language, script, pack),
    // What a model would write if it were asked: never reached.
    { kind: 'tools', text: 'Sizga 20% chegirma qilamiz!' },
  ]);
  const { result } = await runTurn({
    provider,
    pack,
    text: DISCOUNT_TEXT[locale],
    input: { conversationLocale: locale },
  });
  return { result, calls: provider.calls.length };
}

describe('discount policy (ADR 105; owner 2026-12-08: the bot never gives a discount)', () => {
  it.each(['HANDOVER', 'SHOW_VERIFIED_DISCOUNT'] as const)(
    '%s: a person gets the discount request; nothing is promised',
    async (mode) => {
      const { result, calls } = await discountTurn(mode);
      expect(result).toMatchObject({
        outcome: 'HANDOVER',
        handover: 'NEGOTIATION',
        commercialRequest: 'DISCOUNT_REQUEST',
      });
      expect(calls).toBe(1);
      expect(result.reply).not.toMatch(/20%|chegirma qilamiz/u);
    },
  );

  it.each(['uz-Latn', 'uz-Cyrl', 'ru', 'en'] as const)(
    'DISALLOW in %s: a short configured answer, no handover, no promise',
    async (locale) => {
      const { result, calls } = await discountTurn(
        'DISALLOW',
        'discount',
        locale,
      );
      expect(result.outcome).toBe('ANSWERED');
      expect(result.handover).toBeUndefined();
      expect(result.reply).toBe(
        LOCALE_PACKS[locale].templates.discountUnavailable,
      );
      expect(calls).toBe(1);
      expect(result.routing).toMatchObject({
        decision: 'discount_policy',
        discountPolicy: 'DISALLOW',
      });
    },
  );

  it('installments or a contract stay a negotiation handover in every mode, never a discount', async () => {
    for (const mode of ['HANDOVER', 'DISALLOW'] as const) {
      const { result } = await discountTurn(mode, 'negotiation');
      expect(result.handover, mode).toBe('NEGOTIATION');
      expect(result.commercialRequest, mode).toBeUndefined();
    }
  });

  it('a model draft that invents a discount is rejected by the guardrail', async () => {
    const pack = packForTenant(
      PLAIN_EDUCATION_PACK,
      policy('SHOW_VERIFIED_PRICE'),
    );
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ subject: 'IELTS' }, 'details', 'uz', 'Latn', pack),
        { kind: 'tools', text: '{{F1}} kursiga 20% chegirma bor!' },
        { kind: 'tools', text: '{{F1}} kursi bor.' },
      ]),
      pack,
      text: 'IELTS kursi haqida',
    });
    expect(result.regenerated).toBe(true);
    expect(result.reply).not.toMatch(/chegirma/u);
  });
});

// ADR 108: payment-term and discount questions look in the knowledge first.
describe('knowledge-first policy questions (ADR 108)', () => {
  const passage = (text: string) => ({
    documentId: 'doc',
    text,
    title: 'doc',
    source: 'doc',
    updatedAt: '2026-12-01T00:00:00.000Z',
    regulated: false,
    topic: null,
    score: 0.9,
  });
  const knowing = (text?: string): KnowledgeSearch => ({
    search: (): Promise<KnowledgeSearchResult> =>
      Promise.resolve({ ok: true, passages: text ? [passage(text)] : [] }),
  });
  async function ask(
    mode: CommercialPolicy['discountHandling'],
    intent: string,
    text?: string,
  ) {
    const pack = packForTenant(
      KNOWLEDGE_ONLY_PACK,
      policy('SHOW_VERIFIED_PRICE', mode),
    );
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, intent, 'uz', 'Latn', pack),
        { kind: 'tools', text: '{{F1}}' },
      ]),
      pack,
      connector: null,
      knowledge: knowing(text),
      text: 'bo‘lib to‘lash bormi',
    });
    return result;
  }
  const KB =
    'Sintetik demo: bo‘lib to‘lash mumkin, shartlarini menejer aytadi.';

  it('negotiation with a knowledge answer is answered from it, in any mode', async () => {
    for (const mode of ['HANDOVER', 'SHOW_VERIFIED_DISCOUNT'] as const) {
      const result = await ask(mode, 'negotiation', KB);
      expect(result.outcome, mode).toBe('ANSWERED');
      expect(result.handover, mode).toBeUndefined();
      expect(result.reply, mode).toContain('bo‘lib to‘lash mumkin');
    }
  });

  it('negotiation without a knowledge answer still goes to a person', async () => {
    const result = await ask('HANDOVER', 'negotiation');
    expect(result.handover).toBe('NEGOTIATION');
  });

  it('a discount is answered from the knowledge only when verified discounts are shown', async () => {
    const text = 'Sintetik demo: hozir Turkiyaga chegirma bor.';
    const shown = await ask('SHOW_VERIFIED_DISCOUNT', 'discount', text);
    expect(shown.outcome).toBe('ANSWERED');
    expect(shown.reply).toContain('Turkiyaga chegirma');
    expect((await ask('SHOW_VERIFIED_DISCOUNT', 'discount')).handover).toBe(
      'NEGOTIATION',
    );
    expect((await ask('HANDOVER', 'discount', text)).handover).toBe(
      'NEGOTIATION',
    );
  });

  it('a discount request with only an unrelated passage still goes to a person', async () => {
    const result = await ask(
      'SHOW_VERIFIED_DISCOUNT',
      'discount',
      'Sintetik demo: transfer ikki tomonga kiradi.',
    );
    expect(result.handover).toBe('NEGOTIATION');
  });

  it('an ordinary question never gets discount passages, even when discounts are shown', async () => {
    const pack = packForTenant(
      KNOWLEDGE_ONLY_PACK,
      policy('SHOW_VERIFIED_PRICE', 'SHOW_VERIFIED_DISCOUNT'),
    );
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', pack),
        { kind: 'tools', text: '{{F1}}' },
      ]),
      pack,
      connector: null,
      knowledge: knowing('Sintetik demo: hozir Turkiyaga chegirma bor.'),
      text: 'darslar qanday o‘tadi',
    });
    const shown = result.facts.map((f) => JSON.stringify(f.value)).join(' ');
    expect(shown).not.toMatch(/chegirma/u);
  });
});

// Step 12: a deferral next to found knowledge is a wrong answer.
describe('a deferral never replaces a knowledge answer', () => {
  const KB = 'Sintetik demo: sug‘urta tibbiy xarajatlarni qoplaydi.';
  const DEFER =
    'Bu savol bo‘yicha aniq ma’lumotni mutaxassislarimiz aniqlashtirib berishadi.';
  const run = async (steps: ScriptStep[]) => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'details', 'uz', 'Latn', KNOWLEDGE_ONLY_PACK),
        ...steps,
      ]),
      pack: KNOWLEDGE_ONLY_PACK,
      connector: null,
      knowledge: {
        search: () =>
          Promise.resolve({
            ok: true,
            passages: [
              {
                documentId: 'doc',
                text: KB,
                title: 'doc',
                source: 'doc',
                updatedAt: '2026-12-01T00:00:00.000Z',
                regulated: false,
                topic: null,
                score: 0.9,
              },
            ],
          }),
      },
      text: 'Sug‘urta nimalarni qoplaydi?',
    });
    return result;
  };
  it('rewords once from the knowledge', async () => {
    const result = await run([
      { kind: 'tools', text: DEFER },
      { kind: 'tools', text: '{{F1}}' },
    ]);
    expect(result.reply).toContain('tibbiy xarajatlarni qoplaydi');
  });
  it('shows the passage itself when the rewording defers again', async () => {
    const result = await run([
      { kind: 'tools', text: DEFER },
      { kind: 'tools', text: DEFER },
    ]);
    expect(result.reply).not.toContain('aniqlashtirib');
    expect(result.reply).toContain('tibbiy xarajatlarni qoplaydi');
  });
});
