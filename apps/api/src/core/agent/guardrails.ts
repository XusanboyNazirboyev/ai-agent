import { unifyApostrophes } from '@agentcore/shared';
import type { LocalePack } from '../locales/locale-pack.js';
import {
  checkReferences,
  type EvidenceContext,
  type EvidenceViolation,
} from './display-gate.js';
import { FACT_REFERENCE, FactStore } from './facts.js';
import { detectLanguage } from './language.js';

/**
 * Reply guardrail (AGENTS.md §7.3, addendum override of D5).
 *
 * The primary control is structural: commercial facts can only enter a
 * reply through `{{F<n>}}` references that code renders from this turn's
 * tool results. This check enforces that contract on the model's draft:
 * no unknown or stale references, no numbers the customer did not write,
 * no currency outside a price fact, no forbidden claims, no internal
 * markers, and the target language/script. It is a backstop, not the only
 * line of defence.
 */

export type GuardrailViolation =
  | 'EMPTY'
  | 'TOO_LONG'
  | EvidenceViolation
  | 'UNSOURCED_AVAILABILITY'
  | 'UNSOURCED_NUMBER'
  | 'UNSOURCED_CURRENCY'
  | 'FORBIDDEN_CLAIM'
  /** The draft claims a business action was completed; only code may say that. */
  | 'ACTION_CLAIM'
  | 'PROMPT_LEAK'
  | 'SCRIPT_MISMATCH'
  | 'LANGUAGE_MISMATCH';

export interface GuardrailResult {
  readonly violations: readonly GuardrailViolation[];
  /** The customer-facing text, present only when there are no violations. */
  readonly rendered?: string;
  /** Fact ids referenced by the accepted draft (present with `rendered`). */
  readonly references?: readonly string[];
}

const MAX_REPLY_CHARS = 1_500;
const CURRENCY =
  /[$€₽£¥₸]|\b(?:usd|uzs|eur|rub|kzt)\b|so'm|сўм|\bсум\b|\bруб|dollar|доллар|евро|рубл/iu;
/** A symbol is sourced by the word that names it ("$" by "dollar"). */
const SYMBOL_WORDS: Readonly<Record<string, readonly string[]>> = {
  $: ['$', 'dollar', 'доллар', 'usd'],
  '€': ['€', 'evro', 'euro', 'евро', 'eur'],
  '₽': ['₽', 'rubl', 'рубл', 'rub'],
};
/** A money amount: digits next to a currency word or symbol. */
function statesAmount(text: string): boolean {
  const lower = unifyApostrophes(text).toLowerCase();
  const currency = CURRENCY.source;
  return (
    new RegExp(
      `\\d[\\d\\s.,]*\\s?(?:${currency})|(?:${currency})\\s?\\d`,
      'iu',
    ).test(lower) || PRICE_LIKE.test(lower)
  );
}
/** English self-talk of a reasoning model ("I should say…", "Knowledge base …"). */
const META_REASONING =
  /\b(?:I should|I need to|I'll say|let me|the (?:user|customer) (?:asks|is asking|wants)|knowledge base (?:doesn'?t|does not|says|mentions))\b/iu;
const LEAK =
  /system prompt|<\/?(?:system|instructions?|tool_result|catalog_context|customer_message)>|\b(?:search_catalog|get_item_details|list_offers|check_availability|get_quote|knowledge_search)\b|\{\{(?!\s*F\d)/iu;
const availabilityPatterns = new WeakMap<
  LocalePack['templates']['availability'],
  readonly RegExp[]
>();

/**
 * Whether `text` (lower-cased, apostrophes unified) states one of the
 * locale's availability phrases as whole words: "places available" is a
 * claim, "unavailable" or "availability" alone is not the phrase.
 */
function statesAvailability(text: string, locale: LocalePack): boolean {
  const phrases = locale.templates.availability;
  let patterns = availabilityPatterns.get(phrases);
  if (!patterns) {
    patterns = Object.values(phrases).map((phrase) => {
      const escaped = unifyApostrophes(phrase)
        .toLowerCase()
        .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      return new RegExp(`(?<![\\p{L}'])${escaped}(?![\\p{L}'])`, 'u');
    });
    availabilityPatterns.set(phrases, patterns);
  }
  return patterns.some((pattern) => pattern.test(text));
}

const MONTH_NAMES: readonly RegExp[] = [
  'yanvar|январ|january',
  'fevral|феврал|february',
  '(?:mart(?:da|dan|ga|gacha|ning|dagi)?|март[ае]?|march)(?!\\p{L})',
  'aprel|апрел|april',
  '(?:may(?:da|dan|ga|gacha|ning|dagi)?|ма[йяе])(?!\\p{L})',
  'iyun|июн|june',
  'iyul|июл|july',
  'avgust|август|august',
  'sent[ay]br|сентябр|september',
  'okt[ay]br|октябр|october',
  'noyabr|ноябр|november',
  'dekabr|декабр|december',
].map((names) => new RegExp(`(?<!\\p{L})(?:${names})`, 'iu'));

/** The months (1-12) a text names, in any supported locale. */
export function namedMonths(text: string): ReadonlySet<number> {
  return new Set(
    MONTH_NAMES.flatMap((name, i) => (name.test(text) ? [i + 1] : [])),
  );
}

const UZ_MONTHS = [
  'Yanvar',
  'Fevral',
  'Mart',
  'Aprel',
  'May',
  'Iyun',
  'Iyul',
  'Avgust',
  'Sentabr',
  'Oktabr',
  'Noyabr',
  'Dekabr',
];
/** "dekabr", "dekabr oxiriga", "dekabr oyida": the month and its ending. */
const UZ_MONTH_PHRASE =
  /(?<![\p{L}\d])(yanvar|fevral|mart|aprel|may|iyun|iyul|avgust|sent[ay]br|okt[ay]br|noyabr|dekabr)(?:\s+(?:oxiri|boshi|o[‘’ʻ'`]rtasi)i?)?(\s+oyi)?(ga|da|gi|dagi|ning|gacha|dan)?(?![\p{L}])/giu;

/**
 * The text with its one month replaced (1-12), for an Uzbek (Latin) sentence.
 * undefined when that cannot be done safely: another language, a day or any
 * number, or two different months.
 * shortcut: uz-Latn only, add ru/uz-Cyrl forms when a business writes them.
 */
export function withMonth(text: string, month: number): string | undefined {
  if (/\d/u.test(text) || namedMonths(text).size !== 1) return undefined;
  const moved = text.replace(
    UZ_MONTH_PHRASE,
    (match, _name: string, oyi?: string, ending?: string) => {
      const name = UZ_MONTHS[month - 1] ?? '';
      const cased =
        match[0] === match[0]?.toLowerCase() ? name.toLowerCase() : name;
      return `${cased}${oyi ?? ''}${ending ?? ''}`;
    },
  );
  const after = [...namedMonths(moved)];
  return after.length === 1 && after[0] === month ? moved : undefined;
}

// AUD-10: month names of the supported locales (uz-Latn, uz-Cyrl, ru, en),
// matched only next to a day number so a word like "may" alone is not a date.
// "mart"/"may" (and "март"/"май") also start ordinary words ("1 martalik",
// "maydon", "майка"), so they count only whole or with a date suffix.
const MONTH =
  '(?:yanvar|fevral|aprel|iyun|iyul|avgust|sent[ay]br|okt[ay]br|noyabr|dekabr|январ|феврал|апрел|июн|июл|август|сентябр|октябр|ноябр|декабр|january|february|april|june|july|august|september|october|november|december|(?:mart|may)(?:da|dan|ga|gacha|ning|dagi)?(?![\\p{L}])|(?:март[ае]?|ма[йя]|march)(?![\\p{L}]))';
const DATE_OR_TIME = new RegExp(
  [
    `\\b\\d{1,2}(?:-|\\s)?${MONTH}`,
    `${MONTH}\\s?\\d{1,2}\\b`,
    '\\b(?:0[1-9]|[12]\\d|3[01])[./](?:0[1-9]|1[0-2])\\b',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
    '\\b\\d{1,2}:\\d{2}\\b',
  ].join('|'),
  'u',
);
// "09:00 dan 21:00 gacha", "с 9:00 до 18:00": opening hours, which a passage may
// state. A single time or a date stays a hard fact (a schedule).
const HOURS_RANGE =
  /\b\d{1,2}:\d{2}\s*(?:dan|дан|до|to|until|[-–—])\s*\d{1,2}:\d{2}\b/giu;
// A price written without a currency: digit groups of thousands, a number of
// five or more digits, or an amount with a magnitude word ("150 ming").
const PRICE_LIKE =
  /\b\d{1,3}(?:[ \u00a0.,]\d{3})+\b|\b\d{5,}\b|\d+(?:[.,]\d+)?\s?(?:k|ming|mln|million|минг|тыс|млн)(?![\p{L}])/u;

/**
 * AUD-10: a CRM item title is shown as written, so one that states a price,
 * an availability, a date or a time would state a hard fact without a typed,
 * live fact. Returns the violation it would be, or null for a safe title.
 */
export function titleHardFact(
  title: string,
  locale: LocalePack,
): GuardrailViolation | null {
  const text = unifyApostrophes(title).toLowerCase();
  if (CURRENCY.test(text)) return 'UNSOURCED_CURRENCY';
  if (statesAvailability(text, locale)) return 'UNSOURCED_AVAILABILITY';
  if (DATE_OR_TIME.test(text) || PRICE_LIKE.test(text))
    return 'UNSOURCED_NUMBER';
  return null;
}

/** Whether free text states a money amount or a bare price. */
export function statesPrice(text: string): boolean {
  const lower = unifyApostrophes(text).toLowerCase();
  return CURRENCY.test(lower) || PRICE_LIKE.test(lower);
}

/** Discount and promotion words in every supported locale (ADR 105). */
const DISCOUNT_LIKE =
  /(?<!\p{L})(?:chegirm|чегирм|скидк|skidk|discount|aksiya|акци[яюие]|promokod|промокод|promo code)/iu;

/** Whether free text speaks of a discount, a promotion or a promo code. */
export function statesDiscount(text: string): boolean {
  return DISCOUNT_LIKE.test(unifyApostrophes(text));
}

/** Whether free text states a money amount, a date/time or a bare price. */
export function statesPriceOrDate(text: string): boolean {
  return (
    statesPrice(text) || DATE_OR_TIME.test(unifyApostrophes(text).toLowerCase())
  );
}

/** Whether a code-rendered list must leave this title out (AUD-10). */
export function titleCarriesHardFact(
  title: string,
  locale: LocalePack,
): boolean {
  return titleHardFact(title, locale) !== null;
}

export function checkDraft(
  draft: string,
  context: {
    readonly facts: FactStore;
    readonly locale: LocalePack;
    readonly customerTexts: readonly string[];
    readonly timeZone: string;
    readonly now: Date;
    /** Tenant, conversation and display policy the evidence is checked against. */
    readonly evidence: Omit<EvidenceContext, 'now'>;
  },
): GuardrailResult {
  const violations = new Set<GuardrailViolation>();
  const text = draft.trim();
  if (text.length === 0) return { violations: ['EMPTY'] };
  if (text.length > MAX_REPLY_CHARS) violations.add('TOO_LONG');

  // Evidence first: every reference must be backed by verified stored facts
  // (existence, tenant/conversation, offer, expiry, freshness, liveness).
  const references = FactStore.references(text);
  for (const violation of checkReferences(references, context.facts, {
    ...context.evidence,
    now: context.now,
  }))
    violations.add(violation);
  const rendered = new Map<string, string>();
  for (const id of references) {
    const value = context.facts.render(
      id,
      context.locale,
      context.timeZone,
      context.now,
    );
    if (value !== undefined) rendered.set(id, value);
    // AUD-10: a title is shown as written; one that states a price or
    // availability would bypass the typed, live price/availability facts.
    const fact = context.facts.get(id);
    if (fact?.value.kind === 'title') {
      const unsafe = titleHardFact(fact.value.text, context.locale);
      if (unsafe) violations.add(unsafe);
    }
  }

  // Everything below inspects only what the model wrote itself.
  const own = unifyApostrophes(text.replace(FACT_REFERENCE, ' '));
  // A number the model repeats from a title counts as sourced only when the
  // title is safe: one carrying a price or a date would launder it (AUD-10).
  const titles = context.facts
    .list()
    .flatMap((fact) =>
      fact.value.kind === 'title' &&
      !titleCarriesHardFact(fact.value.text, context.locale)
        ? [fact.value.text]
        : [],
    );
  const echoes = [...context.customerTexts, ...titles].map((value) =>
    unifyApostrophes(value),
  );

  // Owner 2026-12-03 (ADR 019): a number copied from a plain knowledge
  // passage is sourced; regulated, business-profile and price/date passages
  // are not (anti-laundering), and the match is on number boundaries.
  const passages = context.facts
    .list()
    .flatMap((fact) =>
      fact.value.kind === 'knowledge' &&
      fact.provenance.tool === 'knowledge_search' &&
      !fact.value.regulated &&
      !statesPriceOrDate(fact.value.text.replace(HOURS_RANGE, ' '))
        ? [unifyApostrophes(fact.value.text)]
        : [],
    );

  for (const number of own.match(/\d+(?:[.,:]\d+)*/gu) ?? []) {
    const bounded = new RegExp(
      `(?<![\\d.,:])${number.replace(/\./gu, '\\.')}(?!\\d|[.,:]\\d)`,
      'u',
    );
    if (
      !echoes.some((source) => source.includes(number)) &&
      !passages.some((source) => bounded.test(source))
    )
      violations.add('UNSOURCED_NUMBER');
  }
  // ADR 108 review: a currency WORD is allowed when the customer wrote it or a
  // plain knowledge passage that states no amount names it ("faqat so'mda, dollarda
  // qabul qilinmaydi"). Amounts and prices stay governed by the number checks
  // and typed facts (D5); a passage carrying an amount does not count.
  if (CURRENCY.test(own)) {
    const passages = context.facts
      .list()
      .flatMap((fact) =>
        fact.value.kind === 'knowledge' &&
        fact.provenance.tool === 'knowledge_search' &&
        !fact.value.regulated &&
        !statesAmount(fact.value.text)
          ? [fact.value.text]
          : [],
      );
    // The customer's own word counts only next to a passage about currencies:
    // "dollarda bo'ladimi?" alone must not let "ha, dollarda olamiz" through.
    const wordSources = [
      ...(passages.some((text) => CURRENCY.test(unifyApostrophes(text)))
        ? context.customerTexts
        : []),
      ...passages,
    ]
      .map((value) => unifyApostrophes(value).toLowerCase())
      .join('\n');
    const words = own.toLowerCase().match(new RegExp(CURRENCY.source, 'giu'));
    if (
      statesAmount(own) ||
      !words ||
      words.some(
        (word) =>
          !(SYMBOL_WORDS[word] ?? [word]).some((w) => wordSources.includes(w)),
      )
    )
      violations.add('UNSOURCED_CURRENCY');
  }
  const lower = own.toLowerCase();
  // An availability phrase the model typed itself is a claim without a fact.
  if (statesAvailability(lower, context.locale)) {
    violations.add('UNSOURCED_AVAILABILITY');
  }
  // A stem the tenant's own plain passage states ("7 kun bepul sinov") was
  // shown verbatim before the ADR 019 amendment; wording it adds no claim.
  const passageText = passages.join('\n').toLowerCase();
  const statedByPassage = (stem: string): boolean =>
    [
      [stem],
      ...context.locale.claimSynonyms.filter((group) => group.includes(stem)),
    ].some((group) => group.some((word) => passageText.includes(word)));
  if (
    context.locale.forbiddenClaimStems.some((stem) => {
      const lowerStem = stem.toLowerCase();
      return lower.includes(lowerStem) && !statedByPassage(lowerStem);
    })
  ) {
    violations.add('FORBIDDEN_CLAIM');
  }
  if (
    context.locale.actionClaimStems.some((stem) =>
      lower.includes(unifyApostrophes(stem).toLowerCase()),
    )
  ) {
    violations.add('ACTION_CLAIM');
  }
  if (LEAK.test(own)) violations.add('PROMPT_LEAK');
  // A reasoning leak in a non-English reply is never sent (regenerate/fallback).
  if (context.locale.language !== 'en' && META_REASONING.test(own))
    violations.add('LANGUAGE_MISMATCH');

  // Script: ignore words echoed from the customer or from item titles.
  const echoWords = new Set(
    echoes
      .flatMap((source) => source.toLowerCase().split(/[^\p{L}']+/u))
      .filter(Boolean),
  );
  const ownWords = lower
    .split(/[^\p{L}']+/u)
    .filter((word) => word && !echoWords.has(word));
  const letters = ownWords.join('');
  const latin = letters.match(/[a-z]/gu)?.length ?? 0;
  const cyrillic = letters.match(/[\u0400-\u04ff]/gu)?.length ?? 0;
  if (latin + cyrillic > 0) {
    const foreign = context.locale.script === 'Cyrl' ? latin : cyrillic;
    if (foreign / (latin + cyrillic) > 0.2) violations.add('SCRIPT_MISMATCH');
  }
  const detected = detectLanguage(ownWords.join(' '));
  if (
    detected.confidence >= 0.8 &&
    detected.language !== context.locale.language
  ) {
    violations.add('LANGUAGE_MISMATCH');
  }

  if (violations.size > 0) return { violations: [...violations] };
  return {
    violations: [],
    references: [...new Set(references)],
    rendered: text.replace(
      FACT_REFERENCE,
      (_match, id: string) => rendered.get(id) ?? '',
    ),
  };
}
