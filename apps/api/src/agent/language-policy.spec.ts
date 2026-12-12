import { describe, expect, it } from 'vitest';
import {
  assessLanguage,
  DEFAULT_LANGUAGE_POLICY,
  decideBeforeFacts,
  decideBeforeModel,
  languageHistory,
  languageRequest,
  requestedLocale,
  type LanguageHistory,
} from '../core/agent/language-policy.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { LocaleRegistry } from '../core/locales/locale-pack.js';
import { INITIAL_LOCALE_PACKS, UZ_LATN } from '../locales/locale-packs.js';
import { extraction, LOCALES, runTurn } from './testing/agent-harness.js';

const NONE: LanguageHistory = { established: undefined, unclearStreak: 0 };
const ARABIC = 'مرحبا كم سعر الدورة';
const CHINESE = '你好课程多少钱';

describe('language assessment', () => {
  it.each([
    ['uz-Latn', 'Salom, menga kurs kerak'],
    ['uz-Cyrl', 'Салом, менга курс керак'],
    ['ru', 'Здравствуйте, сколько стоит курс?'],
    ['en', 'Hello, how much is the course?'],
  ])('identifies %s with high confidence', (localeId, text) => {
    const a = assessLanguage(text, LOCALES);
    expect(a).toMatchObject({
      localeId,
      confidenceClass: 'HIGH',
      ambiguity: 'NONE',
      localeStatus: 'beta',
      method: 'lexical-heuristic',
      calibrated: false,
    });
  });

  it.each([
    ["Assalomu alaykum, o'zbekcha kurs bormi"],
    ['Assalomu alaykum, oʻzbekcha kurs bormi'],
    ['Assalomu alaykum, o‘zbekcha kurs bormi'],
    ['Assalomu alaykum, o`zbekcha kurs bormi'],
  ])('is stable across apostrophe variants: %s', (text) => {
    expect(assessLanguage(text, LOCALES)).toMatchObject({
      localeId: 'uz-Latn',
      confidenceClass: 'HIGH',
    });
  });

  it('tolerates a typo next to recognised words', () => {
    expect(assessLanguage('salom narxi qancah', LOCALES)).toMatchObject({
      localeId: 'uz-Latn',
      confidenceClass: 'HIGH',
    });
  });

  it('never calls a Latin/Cyrillic mixture high confidence', () => {
    const a = assessLanguage('Menga kurs kerak, сколько стоит?', LOCALES);
    expect(a.ambiguity).toBe('MIXED_SCRIPT');
    expect(a.confidenceClass).not.toBe('HIGH');
  });

  it.each([['ok'], ['Ali'], ['IELTS'], ['Python']])(
    'treats the short message %s as unrecognised, not as a language',
    (text) => {
      const a = assessLanguage(text, LOCALES);
      expect(a.confidenceClass).not.toBe('HIGH');
      expect(a.ambiguity).toBe('UNRECOGNIZED');
    },
  );

  it.each([[ARABIC], [CHINESE]])('flags an unsupported script: %s', (text) => {
    expect(assessLanguage(text, LOCALES)).toMatchObject({
      ambiguity: 'UNSUPPORTED_SCRIPT',
      localeId: undefined,
      confidenceClass: 'NONE',
    });
  });

  it.each([[''], ['   '], ['👍'], ['123 456']])(
    'treats %j as carrying no language signal',
    (text) => {
      expect(assessLanguage(text, LOCALES)).toMatchObject({
        ambiguity: 'NO_LETTERS',
        localeId: undefined,
      });
    },
  );

  it('uses the configurable per-status thresholds', () => {
    const strict = {
      ...DEFAULT_LANGUAGE_POLICY,
      highConfidence: { stable: 0.4, beta: 0.95, planned: 1.01 },
    };
    expect(assessLanguage('salom', LOCALES, strict).confidenceClass).toBe(
      'MEDIUM',
    );
    expect(assessLanguage('salom', LOCALES).confidenceClass).toBe('HIGH');
  });

  it('keeps every shipped locale beta (never stable without review)', () => {
    expect(INITIAL_LOCALE_PACKS.every((p) => p.status === 'beta')).toBe(true);
    expect(
      () => new LocaleRegistry([{ ...UZ_LATN, status: 'stable' }]),
    ).toThrow(/native review/u);
  });
});

describe('language gate for neutral input', () => {
  it('keeps the established reply locale when a customer sends only a phone number', () => {
    const assessment = assessLanguage('+9989000000000', LOCALES);
    expect(
      decideBeforeFacts(assessment, NONE, 'uz-Latn', LOCALES, undefined).action,
    ).toBe('PROCEED');
  });
});

describe('language history', () => {
  const customer = (text: string): { role: 'customer'; text: string } => ({
    role: 'customer',
    text,
  });

  it('establishes a locale from a clear earlier message', () => {
    expect(
      languageHistory([customer('Salom, menga kurs kerak')], LOCALES),
    ).toEqual({ established: 'uz-Latn', unclearStreak: 0 });
  });

  it('counts consecutive unclear turns and resets on a clear one', () => {
    expect(
      languageHistory([customer(ARABIC), customer(CHINESE)], LOCALES)
        .unclearStreak,
    ).toBe(2);
    expect(
      languageHistory(
        [customer(ARABIC), customer('Hello, I need a course')],
        LOCALES,
      ),
    ).toEqual({ established: 'en', unclearStreak: 0 });
  });

  it('does not count short text inside an established conversation', () => {
    expect(
      languageHistory(
        [customer('Salom, menga kurs kerak'), customer('ok'), customer('Ali')],
        LOCALES,
      ).unclearStreak,
    ).toBe(0);
  });

  it('ignores agent messages', () => {
    expect(languageHistory([{ role: 'agent', text: ARABIC }], LOCALES)).toEqual(
      NONE,
    );
  });
});

describe('language decisions', () => {
  const mixed = assessLanguage('Menga kurs kerak, сколько стоит?', LOCALES);
  const ielts = assessLanguage('IELTS', LOCALES);
  const hello = assessLanguage('Salom, menga kurs kerak', LOCALES);

  it('hard-stops an unsupported script before any model call, then escalates', () => {
    const arabic = assessLanguage(ARABIC, LOCALES);
    expect(decideBeforeModel(arabic, NONE)).toEqual({
      action: 'CLARIFY',
      reasonCodes: ['UNSUPPORTED_SCRIPT'],
    });
    expect(
      decideBeforeModel(arabic, { established: undefined, unclearStreak: 1 }),
    ).toMatchObject({ action: 'ESCALATE' });
    expect(decideBeforeModel(hello, NONE)).toEqual({ action: 'PROCEED' });
    expect(decideBeforeModel(ielts, NONE)).toEqual({ action: 'PROCEED' });
  });

  it('proceeds to facts on a clear message or an established locale', () => {
    expect(
      decideBeforeFacts(hello, NONE, 'uz-Latn', LOCALES, undefined),
    ).toEqual({ action: 'PROCEED' });
    expect(
      decideBeforeFacts(
        ielts,
        { established: 'uz-Latn', unclearStreak: 0 },
        'uz-Latn',
        LOCALES,
        undefined,
      ),
    ).toEqual({ action: 'PROCEED' });
  });

  it('accepts the extraction model as corroboration only when the heuristic does not contradict it', () => {
    expect(
      decideBeforeFacts(ielts, NONE, 'uz-Latn', LOCALES, 'uz-Latn'),
    ).toEqual({ action: 'PROCEED' });
    // No corroboration, mixed script, or a contradicting model: clarify.
    expect(
      decideBeforeFacts(ielts, NONE, 'uz-Latn', LOCALES, undefined).action,
    ).toBe('CLARIFY');
    expect(
      decideBeforeFacts(mixed, NONE, 'uz-Latn', LOCALES, 'uz-Latn').action,
    ).toBe('CLARIFY');
    expect(decideBeforeFacts(hello, NONE, 'ru', LOCALES, 'ru').action).toBe(
      'CLARIFY',
    );
  });

  it('can require the customer’s own text for beta locales', () => {
    const strict = {
      ...DEFAULT_LANGUAGE_POLICY,
      modelCorroboration: { stable: true, beta: false, planned: false },
    };
    expect(
      decideBeforeFacts(ielts, NONE, 'uz-Latn', LOCALES, 'uz-Latn', strict)
        .action,
    ).toBe('CLARIFY');
  });

  it('escalates once the unclear streak reaches the configured limit', () => {
    expect(
      decideBeforeFacts(
        ielts,
        { established: undefined, unclearStreak: 1 },
        'uz-Latn',
        LOCALES,
        undefined,
      ).action,
    ).toBe('ESCALATE');
    const patient = { ...DEFAULT_LANGUAGE_POLICY, maxUnclearTurns: 3 };
    expect(
      decideBeforeFacts(
        ielts,
        { established: undefined, unclearStreak: 1 },
        'uz-Latn',
        LOCALES,
        undefined,
        patient,
      ).action,
    ).toBe('CLARIFY');
  });
});

describe('language gate in a turn', () => {
  const clarification = UZ_LATN.templates.languageClarification;

  it('asks for a supported language without spending any model call', async () => {
    const provider = new ScriptedLlmProvider([]);
    const { result, usage } = await runTurn({ provider, text: ARABIC });
    expect(result).toMatchObject({
      outcome: 'CLARIFICATION_REQUIRED',
      safety: {
        status: 'CLARIFICATION_REQUIRED',
        gate: 'LANGUAGE',
        reasonCodes: ['UNSUPPORTED_SCRIPT'],
      },
    });
    expect(result.reply).toBe(clarification);
    expect(provider.calls).toHaveLength(0);
    expect(usage).toHaveLength(0);
    expect(result.budget.spentNano).toBe(0);
  });

  it('escalates as LOW_LANG_CONFIDENCE on the repeated failure, without claiming a handover', async () => {
    const provider = new ScriptedLlmProvider([]);
    const { result } = await runTurn({
      provider,
      text: CHINESE,
      input: {
        history: [
          { role: 'customer', text: ARABIC },
          { role: 'agent', text: clarification },
        ],
      },
    });
    expect(result).toMatchObject({
      outcome: 'HANDOVER',
      handover: 'LOW_LANG_CONFIDENCE',
      safety: {
        status: 'ESCALATION_REQUIRED',
        gate: 'LANGUAGE',
        escalation: { reason: 'LOW_LANG_CONFIDENCE', operatorNotified: false },
      },
    });
    expect(result.reply).toBe(UZ_LATN.templates.handover.LOW_LANG_CONFIDENCE);
    expect(provider.calls).toHaveLength(0);
  });

  it('asks before facts when a mixed-script first message cannot be trusted, keeping prior slots', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'price'),
    ]);
    const { result } = await runTurn({
      provider,
      text: 'IELTS kerak, сколько стоит?',
      input: { slots: { level: { value: 'beginner', source: 'customer' } } },
    });
    expect(result.outcome).toBe('CLARIFICATION_REQUIRED');
    expect(result.slots).toEqual({
      level: { value: 'beginner', source: 'customer' },
    });
    expect(result.tools).toEqual([]);
    expect(result.facts).toEqual([]);
  });

  it('resumes the conversation once a clear message follows the clarification', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'Salom, menga IELTS kursi kerak',
      input: {
        history: [
          { role: 'customer', text: 'IELTS kerak, сколько стоит?' },
          { role: 'agent', text: clarification },
        ],
      },
    });
    expect(result.outcome).toBe('ANSWERED');
    expect(result.slots.subject?.value).toBe('IELTS');
  });

  it('does not block a short follow-up inside an established conversation', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'IELTS',
      input: {
        conversationLocale: 'uz-Latn',
        history: [{ role: 'customer', text: 'Salom, menga kurs kerak' }],
      },
    });
    expect(result.outcome).toBe('ANSWERED');
  });

  it('treats a failed or foreign extraction language as no corroboration', async () => {
    const failed = await runTurn({
      provider: new ScriptedLlmProvider([
        { kind: 'structured', failure: 'malformed' },
      ]),
      text: 'IELTS',
      input: { slots: { subject: { value: 'IELTS', source: 'customer' } } },
    });
    expect(failed.result.outcome).toBe('CLARIFICATION_REQUIRED');
    const foreign = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({ subject: 'IELTS' }, 'search', 'other', 'other'),
      ]),
      text: 'IELTS',
      input: { slots: { subject: { value: 'IELTS', source: 'customer' } } },
    });
    expect(foreign.result.outcome).toBe('CLARIFICATION_REQUIRED');
  });
});

describe('explicit language requests', () => {
  const all = ['uz-Latn', 'uz-Cyrl', 'ru', 'en'] as const;
  it.each([
    ['Iltimos rus tilida yozing', 'ru'],
    ['Напишите на английском, пожалуйста', 'en'],
    ['Please reply in Russian', 'ru'],
    ['O‘zbekcha yozing', 'uz-Latn'],
    ['ўзбекча ёзинг', 'uz-Cyrl'],
    ['kirilchada yozing', 'uz-Cyrl'],
    // A language name with a verb, in other words than the fixed phrases.
    ["o'zbek tilni bilmayman. ingliz tilida gaplash", 'en'],
    ['can you speak in english', 'en'],
    ['давайте на русском', 'ru'],
    ["o'zbekcha gapiring", 'uz-Latn'],
  ])('reads %j as a request for %s', (text, locale) => {
    expect(requestedLocale(text, LOCALES, all)).toBe(locale);
  });

  it.each([
    ['I want an English course'],
    ['Курс на русском языке есть?'],
    ['IELTS kerak'],
    ['write in english or write in russian'],
    ["ingliz tilida gapirishni o'rganmoqchiman"],
    ['inglizcha kurs bormi, javob bering'],
    ['Курс на английском есть? ответьте'],
  ])('does not treat %j as a request (subject or ambiguous)', (text) => {
    expect(requestedLocale(text, LOCALES, all)).toBeUndefined();
  });

  it('ignores locales the tenant does not support', () => {
    expect(
      requestedLocale('reply in english', LOCALES, ['ru']),
    ).toBeUndefined();
  });

  it('pins the requested locale in the history until another request', () => {
    const asked = languageHistory(
      [
        { role: 'customer', text: 'Please reply in Russian' },
        { role: 'customer', text: 'IELTS?' },
      ],
      LOCALES,
    );
    expect(asked.pinned).toBe('ru');
    const changed = languageHistory(
      [
        { role: 'customer', text: 'Please reply in Russian' },
        { role: 'customer', text: 'write in english' },
      ],
      LOCALES,
    );
    expect(changed.pinned).toBe('en');
  });

  it('acknowledges a switch in the new language without a catalog search', async () => {
    // On staging "ingliz tilida gaplash" was read as a subject (English).
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'English' }, 'search', 'uz', 'Latn'),
    ]);
    const { result } = await runTurn({
      provider,
      text: "o'zbek tilni bilmayman. ingliz tilida gaplash",
      input: {
        conversationLocale: 'uz-Latn',
        history: [{ role: 'customer', text: 'salom' }],
      },
    });
    expect(result.locale).toBe('en');
    expect(result.outcome).toBe('ANSWERED');
    expect(result.reply).toBe(LOCALES.get('en').templates.languageSwitched);
    expect(result.tools).toEqual([]);
    expect(result.slots).toEqual({});
  });

  it('answers normally when the requested language is already in use', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'The {{F1}} course fits you.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'please speak in english, do you have IELTS?',
      input: { conversationLocale: 'en' },
    });
    expect(result.reply).not.toBe(LOCALES.get('en').templates.languageSwitched);
  });

  it('releases the pin when the customer clearly writes in another language (D17)', () => {
    // Owner 2026-11-16: "o'zbekcha yozsam o'zbekcha, inglizcha bo'lsa inglizcha".
    const released = languageHistory(
      [
        { role: 'customer', text: 'Please reply in Russian' },
        { role: 'customer', text: 'Salom, menga kurs kerak' },
      ],
      LOCALES,
    );
    expect(released.pinned).toBeUndefined();
    expect(released.established).toBe('uz-Latn');
  });

  it.each([
    ["o'zbekcha yozsam o'zbekcha yoz inglizcha bo'lsa inglizcha"],
    ['Qaysi tilda yozsam, shu tilda javob bering'],
    ['Please reply in the same language I write in'],
    ['Отвечайте на том же языке, на каком я пишу'],
  ])('reads %j as "answer in my language" and drops the pin', (text) => {
    expect(languageRequest(text, LOCALES, all)).toEqual({ kind: 'mirror' });
    expect(requestedLocale(text, LOCALES, all)).toBeUndefined();
    const history = languageHistory(
      [
        { role: 'customer', text: 'inglizcha gapir' },
        { role: 'customer', text },
      ],
      LOCALES,
    );
    expect(history.pinned).toBeUndefined();
  });

  it.each([
    ['Kurs shu tilda o‘tiladimi?'],
    ['Is the course in the same language?'],
  ])('does not read %j as a mirror request', (text) => {
    expect(languageRequest(text, LOCALES, all)).toBeUndefined();
  });

  it('answers a mirror request in the language it is written in', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({}, 'other', 'uz', 'Latn'),
    ]);
    const { result } = await runTurn({
      provider,
      text: "o'zbekcha yozsam o'zbekcha yoz inglizcha bo'lsa inglizcha",
      input: {
        conversationLocale: 'en',
        history: [
          { role: 'customer', text: 'Salom, menga kurs kerak' },
          { role: 'customer', text: 'inglizcha gapir' },
        ],
      },
    });
    expect(result.locale).toBe('uz-Latn');
    expect(result.reply).toBe(LOCALES.get('uz-Latn').templates.languageMirror);
  });

  it('answers a weakly read message in the language the model and the heuristic agree on (owner 2026-11-17)', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'fizika' }, 'search', 'uz', 'Latn'),
    ]);
    const { result } = await runTurn({
      provider,
      // No listed word: the heuristic has no guess, the model says Uzbek.
      text: 'fizika chi?',
      input: {
        conversationLocale: 'en',
        history: [
          { role: 'customer', text: 'Salom, menga kurs kerak' },
          { role: 'customer', text: 'inglizcha gapir' },
        ],
      },
    });
    expect(result.locale).toBe('uz-Latn');
  });

  it('keeps the heuristic when it contradicts the model', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'matematika' }, 'search', 'uz', 'Latn'),
    ]);
    const { result } = await runTurn({
      provider,
      // Half English, half Uzbek: the heuristic leans English (MEDIUM).
      text: 'nope tell me yourself\nmenga matematika kursi kerak',
      input: {
        conversationLocale: 'en',
        history: [{ role: 'customer', text: 'inglizcha gapir' }],
      },
    });
    expect(result.locale).toBe('en');
  });

  it('does not switch on the model alone when the text names no language', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'IELTS?',
      input: {
        conversationLocale: 'uz-Latn',
        history: [{ role: 'customer', text: 'Salom, menga kurs kerak' }],
      },
    });
    expect(result.locale).toBe('uz-Latn');
  });

  // Staging 2026-11-23: "aylts" (IELTS by ear) in an Uzbek chat; the model
  // called it English and the Uzbek reply then failed LANGUAGE_MISMATCH.
  it('does not leave the language the customer wrote in for a word the heuristic cannot read', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'aylts',
      input: {
        conversationLocale: 'uz-Latn',
        history: [
          {
            role: 'customer',
            text: "menga o'zbek tilida ovozli habar jo'nata olasanmi",
          },
        ],
      },
    });
    expect(result.locale).toBe('uz-Latn');
  });

  // Same chat after the release: the stored conversation locale was already
  // en, so every unreadable message stayed English.
  it('returns an unreadable message to the language the customer wrote in, not a stale stored locale', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'aylts',
      input: {
        conversationLocale: 'en',
        history: [
          {
            role: 'customer',
            text: "menga o'zbek tilida ovozli habar jo'nata olasanmi",
          },
          { role: 'customer', text: 'aylts' },
        ],
      },
    });
    expect(result.locale).toBe('uz-Latn');
  });

  it('follows a clear message in another language after a request', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'uz', 'Latn'),
      { kind: 'tools', text: 'Sizga {{F1}} kursi mos keladi.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'Salom, menga IELTS kursi kerak',
      input: {
        conversationLocale: 'ru',
        history: [
          { role: 'customer', text: 'Пожалуйста, напишите на русском' },
        ],
      },
    });
    expect(result.locale).toBe('uz-Latn');
  });

  it('keeps a pinned locale for later messages in a turn', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'uz', 'Latn'),
      { kind: 'tools', text: 'Вам подойдёт курс {{F1}}.' },
    ]);
    const { result } = await runTurn({
      provider,
      text: 'IELTS?',
      input: {
        conversationLocale: 'uz-Latn',
        history: [
          { role: 'customer', text: 'Salom, menga kurs kerak' },
          { role: 'customer', text: 'Пожалуйста, напишите на русском' },
        ],
      },
    });
    expect(result.locale).toBe('ru');
    expect(result.outcome).toBe('ANSWERED');
  });

  it('does not let the requested reply language stand in for understanding the message', async () => {
    // A request-only history establishes no source language.
    expect(
      languageHistory(
        [{ role: 'customer', text: 'Please reply in Russian' }],
        LOCALES,
      ),
    ).toEqual({ established: undefined, unclearStreak: 0, pinned: 'ru' });

    const slots = { subject: { value: 'IELTS', source: 'customer' as const } };
    // Unreadable text plus a request: still no facts, and no model call.
    const arabic = new ScriptedLlmProvider([]);
    const a = await runTurn({
      provider: arabic,
      text: `reply in russian ${ARABIC}`,
      input: { slots },
    });
    expect(a.result.outcome).toBe('CLARIFICATION_REQUIRED');
    expect(arabic.calls).toHaveLength(0);

    // Unrecognisable Latin text, model gives no usable language: clarify.
    const noise = new ScriptedLlmProvider([
      extraction({}, 'search', 'other', 'other'),
    ]);
    const b = await runTurn({
      provider: noise,
      text: 'reply in russian zxvb wkrt hjmn',
      input: { slots },
    });
    expect(b.result).toMatchObject({
      outcome: 'CLARIFICATION_REQUIRED',
      locale: 'ru',
      safety: { gate: 'LANGUAGE' },
    });
    expect(b.result.tools).toEqual([]);
    expect(b.result.facts).toEqual([]);

    // The same request with a message understood on its own proceeds.
    const clear = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'Вам подойдёт курс {{F1}}.' },
    ]);
    const c = await runTurn({
      provider: clear,
      text: 'Hello, I need an IELTS course, please reply in Russian',
    });
    expect(c.result).toMatchObject({ outcome: 'ANSWERED', locale: 'ru' });

    // Conflicting requests are no request: normal detection applies.
    const conflict = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS' }, 'search', 'en', 'Latn'),
      { kind: 'tools', text: 'The {{F1}} course is a good fit for you.' },
    ]);
    const d = await runTurn({
      provider: conflict,
      text: 'Hello, I need an IELTS course, write in english or write in russian',
      input: { conversationLocale: 'en' },
    });
    expect(d.result.locale).toBe('en');
  });
});

describe('reply locale follows a clear short message (D17, ADR 013 amendment)', () => {
  // Before: a switch needed 0.6 while the gate called 0.467 clear, so a
  // one-word greeting stayed in the old locale and was then held as unclear;
  // the second such turn handed the conversation over (seen on staging).
  it.each([
    ['hello', 'en', 'uz-Latn', 'en', 'Latn'],
    ['привет', 'ru', 'uz-Latn', 'ru', 'Cyrl'],
    ['salom', 'uz-Latn', 'ru', 'uz', 'Latn'],
    ['спасибо', 'ru', 'en', 'ru', 'Cyrl'],
  ] as const)(
    '%s is answered in %s inside a %s conversation, without a hand-over',
    async (text, expected, current, language, script) => {
      const { result } = await runTurn({
        provider: new ScriptedLlmProvider([
          extraction({}, 'greeting', language, script),
        ]),
        text,
        input: {
          conversationLocale: current,
          // One unclear turn already: the old code escalated on this one.
          history: [{ role: 'customer', text: 'matem' }],
        },
      });
      expect(result.locale).toBe(expected);
      expect(result.outcome).not.toBe('HANDOVER');
      expect(result.handover).toBeUndefined();
    },
  );

  it('keeps the conversation locale for words that belong to no language', async () => {
    for (const text of ['ok', 'da', '12']) {
      const { result } = await runTurn({
        provider: new ScriptedLlmProvider([
          extraction({}, 'other', 'uz', 'Latn'),
          { kind: 'tools', text: 'Yana savolingiz bormi?' },
        ]),
        text,
        input: {
          conversationLocale: 'uz-Latn',
          history: [{ role: 'customer', text: 'Salom, menga kurs kerak' }],
        },
      });
      expect(result.locale, text).toBe('uz-Latn');
    }
  });
});

describe('a greeting is answered as a greeting', () => {
  it('does not search or hand over when the search slots are already known', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction({}, 'greeting', 'en', 'Latn'),
      ]),
      text: 'hello',
      connector: null,
      input: {
        conversationLocale: 'uz-Latn',
        slots: { subject: { value: 'Mathematics', source: 'customer' } },
        history: [{ role: 'customer', text: 'matem' }],
      },
    });
    expect(result.outcome).toBe('ANSWERED');
    expect(result.handover).toBeUndefined();
    expect(result.locale).toBe('en');
    expect(result.reply).toBe(LOCALES.get('en').templates.greeting);
  });
});
