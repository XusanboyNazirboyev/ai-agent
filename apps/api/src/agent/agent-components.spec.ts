import {
  DomainPackSchema,
  normalizeForMatching,
  unifyApostrophes,
  uzCyrlToLatn,
  uzLatnToCyrl,
} from '@agentcore/shared';
import { describe, expect, it } from 'vitest';
import { EDUCATION_PACK } from '../packs/education/education.pack.js';
import {
  EN,
  INITIAL_LOCALE_PACKS,
  RU,
  UZ_CYRL,
  UZ_LATN,
} from '../locales/locale-packs.js';
import {
  formatMoney,
  LocaleRegistry,
  type LocalePack,
} from '../core/locales/locale-pack.js';
import { FactStore } from '../core/agent/facts.js';
import { displayPolicyFor } from '../core/agent/display-gate.js';
import { checkDraft, titleHardFact } from '../core/agent/guardrails.js';
import { chooseLocale, detectLanguage } from '../core/agent/language.js';
import {
  detectEnumSlots,
  firstMissing,
  mergeSlots,
  normalizeSlot,
  searchQuery,
} from '../core/agent/slots.js';

describe('Uzbek transliteration', () => {
  it.each([
    ['Ўзбекистон', "O'zbekiston"],
    ['қанча', 'qancha'],
    ['ғишт', "g'isht"],
    ['еттита', 'yettita'],
    ['маълумот', "ma'lumot"],
    ['шаҳар', 'shahar'],
    ['йўл', "yo'l"],
    ['ёмон', 'yomon'],
    ['санъат', "san'at"],
    ['сунъий', "sun'iy"],
  ])('%s <-> %s', (cyrillic, latin) => {
    expect(uzCyrlToLatn(cyrillic)).toBe(latin);
    expect(uzLatnToCyrl(latin)).toBe(cyrillic);
  });

  it('handles word-initial e/э and apostrophe variants', () => {
    expect(uzLatnToCyrl('ertaga')).toBe('эртага');
    expect(uzLatnToCyrl('yo‘naltiraman')).toBe('йўналтираман');
    expect(uzLatnToCyrl("'salom'")).toBe("'салом'");
    expect(unifyApostrophes('oʻ o‘ o’ o`')).toBe("o' o' o' o'");
    expect(normalizeForMatching('ОНЛАЙН')).toBe(normalizeForMatching('onlayn'));
    expect(normalizeForMatching('O‘ZBEK')).toBe("o'zbek");
  });
});

describe('language and script detection', () => {
  it.each([
    ['Salom, IELTS kursi kerak edi', 'uz', 'Latn'],
    ['O‘zbek tili darslari bormi?', 'uz', 'Latn'],
    ['Салом, IELTS курси керак эди', 'uz', 'Cyrl'],
    ['Ассалому алайкум, нархи қанча?', 'uz', 'Cyrl'],
    ['Здравствуйте, сколько стоит курс?', 'ru', 'Cyrl'],
    ['Hi, I need an IELTS course', 'en', 'Latn'],
  ])('%s', (text, language, script) => {
    const detected = detectLanguage(text);
    expect(detected).toMatchObject({ language, script });
    expect(detected.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('gives low confidence to short or ambiguous messages', () => {
    for (const text of ['ok', 'IELTS', '123', '']) {
      expect(detectLanguage(text).confidence).toBeLessThan(0.6);
    }
  });

  it('keeps the current locale unless the customer clearly switches', () => {
    const registry = new LocaleRegistry(INITIAL_LOCALE_PACKS);
    const options = {
      current: 'uz-Cyrl' as const,
      supported: ['uz-Latn', 'uz-Cyrl', 'ru'] as const,
      fallback: 'uz-Latn' as const,
      registry,
    };
    expect(chooseLocale(detectLanguage('ok'), options)).toBe('uz-Cyrl');
    expect(
      chooseLocale(
        detectLanguage('Здравствуйте, сколько стоит курс?'),
        options,
      ),
    ).toBe('ru');
    expect(
      chooseLocale(detectLanguage('Hi, I need an IELTS course'), options),
    ).toBe('uz-Cyrl');
  });
});

describe('slot engine', () => {
  const format = EDUCATION_PACK.slots.find((slot) => slot.key === 'format')!;
  const age = EDUCATION_PACK.slots.find((slot) => slot.key === 'studentAge')!;

  it('normalizes enum synonyms in any script and rejects the rest', () => {
    expect(normalizeSlot(format, 'ОНЛАЙН')).toEqual({
      kind: 'value',
      value: 'online',
    });
    expect(normalizeSlot(format, 'очно')).toEqual({
      kind: 'value',
      value: 'offline',
    });
    expect(normalizeSlot(format, 'by pigeon')).toEqual({ kind: 'invalid' });
    expect(normalizeSlot(age, '15')).toEqual({ kind: 'value', value: 15 });
    expect(normalizeSlot(age, '150')).toEqual({ kind: 'invalid' });
    expect(normalizeSlot(age, 'fifteen')).toEqual({ kind: 'invalid' });
  });

  it('finds the first missing slot per stage and builds the canonical query', () => {
    const { state } = mergeSlots(
      EDUCATION_PACK,
      {},
      { subject: 'IELTS', format: 'onlayn' },
    );
    expect(firstMissing(EDUCATION_PACK, {}, 'search')?.key).toBe('subject');
    expect(firstMissing(EDUCATION_PACK, state, 'search')).toBeUndefined();
    expect(
      firstMissing(EDUCATION_PACK, { subject: state.subject }, 'quote')?.key,
    ).toBe('format');
    expect(searchQuery(EDUCATION_PACK, state)).toEqual({
      itemType: 'course',
      title: 'IELTS',
      attributes: { format: 'online' },
      limit: 3,
    });
    expect(
      searchQuery(EDUCATION_PACK, state, { requiredOnly: true }),
    ).not.toHaveProperty('attributes');
  });

  it('detects whole-word enum synonyms only', () => {
    expect(detectEnumSlots(EDUCATION_PACK, 'Kechqurun onlayn darslar')).toEqual(
      {
        format: 'online',
        preferredTime: 'evening',
      },
    );
    expect(detectEnumSlots(EDUCATION_PACK, 'onlaynroq')).toEqual({});
  });

  it('validates pack configuration', () => {
    expect(() =>
      DomainPackSchema.parse({ ...EDUCATION_PACK, tools: ['get_quote'] }),
    ).toThrow();
    expect(() =>
      DomainPackSchema.parse({
        ...EDUCATION_PACK,
        locales: [...EDUCATION_PACK.locales, 'kaa'],
      }),
    ).toThrow(/missing question/);
    expect(() =>
      DomainPackSchema.parse({
        ...EDUCATION_PACK,
        slots: EDUCATION_PACK.slots.map((slot) => ({
          ...slot,
          requiredFor: [],
        })),
      }),
    ).toThrow(/required for search/);
  });

  it('accepts a knowledge-only pack and rejects a pack with neither tool (ADR 060)', () => {
    const knowledgeOnly = DomainPackSchema.parse({
      ...EDUCATION_PACK,
      tools: ['knowledge_search'],
      slots: EDUCATION_PACK.slots.map((slot) => ({ ...slot, requiredFor: [] })),
    });
    expect(knowledgeOnly.tools).toEqual(['knowledge_search']);
    expect(() =>
      DomainPackSchema.parse({ ...EDUCATION_PACK, tools: ['get_quote'] }),
    ).toThrow(/needs search_catalog or knowledge_search/);
    expect(() =>
      DomainPackSchema.parse({
        ...EDUCATION_PACK,
        tools: ['search_catalog', 'knowledge_search'],
      }),
    ).not.toThrow();
    // a catalog pack still needs a search slot
    expect(() =>
      DomainPackSchema.parse({
        ...EDUCATION_PACK,
        tools: ['search_catalog'],
        slots: EDUCATION_PACK.slots.map((slot) => ({
          ...slot,
          requiredFor: [],
        })),
      }),
    ).toThrow(/required for search/);
  });
});

describe('facts and guardrail', () => {
  const provenance = {
    tool: 'get_quote',
    connectorKey: 'mock',
    sourceSystem: 'mock-education',
    sourceEntityId: 'o1',
    retrievedAt: '2026-10-23T10:00:00Z',
    tenantId: 't1',
    conversationId: 'c1',
    offerId: 'o1',
    live: true,
  };
  const now = new Date('2026-10-23T10:00:00Z');

  function store(): FactStore {
    const facts = new FactStore();
    facts.add({ kind: 'title', text: 'IELTS 7.0 Intensive' }, provenance);
    facts.add(
      {
        kind: 'price',
        money: { amount: '1500000', currency: 'UZS' },
        confirmedQuote: true,
      },
      provenance,
    );
    facts.add(
      {
        kind: 'price',
        money: { amount: '10.00', currency: 'USD' },
        confirmedQuote: true,
      },
      {
        ...provenance,
        sourceEntityId: 'o2',
        offerId: 'o2',
        validUntil: '2026-10-22T00:00:00Z',
      },
    );
    return facts;
  }
  const check = (
    draft: string,
    locale = UZ_LATN,
    customerTexts: string[] = [],
  ): ReturnType<typeof checkDraft> =>
    checkDraft(draft, {
      facts: store(),
      locale,
      customerTexts,
      timeZone: 'Asia/Tashkent',
      now,
      evidence: {
        tenantId: 't1',
        conversationId: 'c1',
        policy: displayPolicyFor({ liveQuote: true, availability: true }),
      },
    });

  // Owner test 2026-11-16: a correct English reply was blocked because it used
  // the everyday word "available". Availability phrases are claims only as
  // whole phrases ("places available", "sold out").
  it.each([
    [
      'Yes, we have the IELTS course. It is available on weekdays and weekends.',
    ],
    [
      'That option is unavailable for online booking, but I can ask a colleague.',
    ],
    ['I can check the availability for you.'],
  ])('accepts everyday English %j', (draft) => {
    expect(check(draft, EN).violations).not.toContain('UNSOURCED_AVAILABILITY');
  });
  it.each([
    ['Good news: places available in the evening group.'],
    ['Sorry, that group is sold out.'],
  ])("still blocks the model's own availability claim %j", (draft) => {
    expect(check(draft, EN).violations).toContain('UNSOURCED_AVAILABILITY');
  });

  it('uses the configured whole availability phrases as literals', () => {
    const custom = {
      ...EN,
      templates: {
        ...EN.templates,
        availability: {
          ...EN.templates.availability,
          AVAILABLE: 'Seats (open+)',
        },
      },
    };
    expect(titleHardFact('Evening places available', EN)).toBe(
      'UNSOURCED_AVAILABILITY',
    );
    expect(titleHardFact('Evening places available', custom)).toBeNull();
    expect(titleHardFact('Evening seats (open+)', custom)).toBe(
      'UNSOURCED_AVAILABILITY',
    );
    expect(titleHardFact('Evening overseats (open+)', custom)).toBeNull();
    expect(titleHardFact('Evening seats open', custom)).toBeNull();
  });

  // AUD-10 (main path): a title fact is rendered as written, so a title that
  // states a price or availability is blocked like model text that does.
  it.each([
    ["IELTS Intensive 500 000 so'm", 'UNSOURCED_CURRENCY'],
    ['IELTS Evening joy bor', 'UNSOURCED_AVAILABILITY'],
  ] as const)('blocks a referenced title %s (%s)', (title, violation) => {
    const facts = new FactStore();
    facts.add({ kind: 'title', text: title }, provenance);
    const result = checkDraft('{{F1}} sizga mos keladi.', {
      facts,
      locale: UZ_LATN,
      customerTexts: [],
      timeZone: 'Asia/Tashkent',
      now,
      evidence: {
        tenantId: 't1',
        conversationId: 'c1',
        policy: displayPolicyFor({ liveQuote: true, availability: true }),
      },
    });
    expect(result.violations).toContain(violation);
    expect(result.rendered).toBeUndefined();
  });

  // AUD-10 (audit 2026-11-21): a date, a time or a price without a currency
  // in a title is a hard fact too, in every supported language.
  it.each([
    ['IELTS 15-dekabr', UZ_LATN],
    ['IELTS 1-martdan', UZ_LATN],
    ['IELTS 15 декабр', UZ_CYRL],
    ['IELTS с 15 декабря', RU],
    ['IELTS starts December 15', EN],
    ['IELTS 15.12.2026', UZ_LATN],
    ['IELTS 2026-12-15', EN],
    ['IELTS 18:00 guruh', UZ_LATN],
    ['IELTS 1 200 000', UZ_LATN],
    ['IELTS 150.000', RU],
    ['IELTS 1500000', EN],
    ['IELTS 150 ming', UZ_LATN],
    ['IELTS 1,2 mln', UZ_LATN],
    ['IELTS 300k', EN],
    ['IELTS 1 200 000, 15-dekabr', UZ_LATN],
  ] as const)('treats the title %j as a hard fact', (title, locale) => {
    expect(titleHardFact(title, locale)).toBe('UNSOURCED_NUMBER');
  });

  it.each([
    ['IELTS 7.0 Intensive', UZ_LATN],
    ['Python 3.10 asoslari', UZ_LATN],
    ['iPhone 15 Pro', EN],
    ['Ingliz tili B2', UZ_LATN],
    ['Matematika 101', UZ_LATN],
    ['1 martalik konsultatsiya', UZ_LATN],
    ['2 maydonli lager', UZ_LATN],
    ['Футболка и 2 майки', RU],
    ['Инглиз тили курси', UZ_CYRL],
    ['May courses', EN],
  ] as const)('keeps the ordinary title %j', (title, locale) => {
    expect(titleHardFact(title, locale)).toBeNull();
  });

  const titleCheck = (
    title: string,
    draft: string,
  ): ReturnType<typeof checkDraft> => {
    const facts = new FactStore();
    facts.add({ kind: 'title', text: title }, provenance);
    return checkDraft(draft, {
      facts,
      locale: UZ_LATN,
      customerTexts: [],
      timeZone: 'Asia/Tashkent',
      now,
      evidence: {
        tenantId: 't1',
        conversationId: 'c1',
        policy: displayPolicyFor({ liveQuote: true, availability: true }),
      },
    });
  };

  it('blocks a referenced date-only title (AUD-10)', () => {
    const result = titleCheck('IELTS 15-dekabr', '{{F1}} sizga mos keladi.');
    expect(result.violations).toContain('UNSOURCED_NUMBER');
    expect(result.rendered).toBeUndefined();
  });

  it('does not let the model repeat a price from an unsafe title (AUD-10)', () => {
    const result = titleCheck('IELTS 1 200 000', 'Bu kurs 1 200 000 turadi.');
    expect(result.violations).toContain('UNSOURCED_NUMBER');
  });

  describe('numbers from knowledge passages (ADR 019 amendment 2026-12-03)', () => {
    const passageCheck = (
      draft: string,
      passageText: string,
      opts: {
        regulated?: boolean;
        tool?: string;
        customer?: string;
        locale?: LocalePack;
      } = {},
    ): readonly string[] => {
      const facts = new FactStore();
      facts.add(
        {
          kind: 'knowledge',
          text: passageText,
          source: 'Doc',
          updatedAt: '2026-09-01T00:00:00.000Z',
          regulated: opts.regulated ?? false,
        },
        { ...provenance, tool: opts.tool ?? 'knowledge_search' },
      );
      return checkDraft(draft, {
        facts,
        locale: opts.locale ?? UZ_LATN,
        customerTexts: opts.customer ? [opts.customer] : [],
        timeZone: 'Asia/Tashkent',
        now,
        evidence: {
          tenantId: 't1',
          conversationId: 'c1',
          policy: displayPolicyFor({ liveQuote: true, availability: true }),
        },
      }).violations;
    };
    const base = 'Tizim 30+ integratsiyani qo`llaydi.';

    it('accepts a number found in a plain passage', () => {
      expect(passageCheck('30 ta integratsiya bor.', base)).not.toContain(
        'UNSOURCED_NUMBER',
      );
    });
    it('rejects a number absent from the passage', () => {
      expect(passageCheck('45 ta integratsiya bor.', base)).toContain(
        'UNSOURCED_NUMBER',
      );
    });
    it('matches on number boundaries', () => {
      expect(
        passageCheck('7 yil kafolat.', 'Kompaniya 2027 yilda ochilgan.'),
      ).toContain('UNSOURCED_NUMBER');
      expect(passageCheck('7 yil kafolat.', 'Soni 17 ta.')).toContain(
        'UNSOURCED_NUMBER',
      );
    });
    it('rejects a number from a regulated passage', () => {
      expect(
        passageCheck('30 ta integratsiya bor.', base, { regulated: true }),
      ).toContain('UNSOURCED_NUMBER');
    });
    it('rejects a number from a passage that states a price', () => {
      expect(
        passageCheck('30 ta integratsiya.', 'Narx 30 000 so`m, 30 ta modul.'),
      ).toContain('UNSOURCED_NUMBER');
    });
    it('does not treat business-profile text as an echo source', () => {
      expect(
        passageCheck('30 ta integratsiya bor.', base, {
          tool: 'business_profile',
        }),
      ).toContain('UNSOURCED_NUMBER');
    });
    it('still blocks currency typed by the model', () => {
      expect(passageCheck('Narxi 30 so`m.', base)).toContain(
        'UNSOURCED_CURRENCY',
      );
    });
    describe('currency words from a payment passage (live sim tour-17)', () => {
      const payment =
        'To‘lov ofisda naqd so‘mda yoki Uzcard va Humo kartalari orqali qabul qilinadi. Boshqa valyutada to‘lov qabul qilinmaydi.';
      const asked = 'Qanday to‘lov usullari bor, dollarda to‘lasa bo‘ladimi?';
      it.each([
        'To‘lov ofisda naqd so‘mda yoki Uzcard va Humo kartalari orqali qabul qilinadi, dollarda to‘lov qabul qilinmaydi.',
        'Naqd so‘mda yoki karta orqali to‘lanadi; AQSh dollari qabul qilinmaydi.',
        'So‘mda to‘lanadi, dollar qabul qilinmaydi.',
      ])('accepts "%s"', (draft) => {
        expect(passageCheck(draft, payment, { customer: asked })).not.toContain(
          'UNSOURCED_CURRENCY',
        );
      });
      it('still blocks a currency word no source names, and amounts', () => {
        expect(passageCheck('Dollarda to‘lasa bo‘ladi.', payment)).toContain(
          'UNSOURCED_CURRENCY',
        );
        expect(
          passageCheck('Narxi 500 so‘m.', payment, { customer: asked }),
        ).toContain('UNSOURCED_NUMBER');
        // The customer's word alone, with no passage about currencies, is not a source.
        expect(
          passageCheck(
            'Ha, dollarda ham olamiz.',
            'Ofis 9:00 dan 18:00 gacha ishlaydi.',
            { customer: asked },
          ),
        ).toContain('UNSOURCED_CURRENCY');
        // A passage that carries an amount never sources a currency word.
        expect(
          passageCheck('So‘mda to‘lanadi.', 'Narx 500 000 so‘m.'),
        ).toContain('UNSOURCED_CURRENCY');
      });
    });
    it('never sends English reasoning in a non-English reply (live sim soft-08 leak)', () => {
      expect(
        passageCheck(
          'Knowledge base doesn’t mention 1C integration. I should say an operator will confirm it. Bu savol bo‘yicha operatorimiz aytadi.',
          'Tizim integratsiyalarni qo‘llaydi.',
        ),
      ).toContain('LANGUAGE_MISMATCH');
    });
    it('accepts a forbidden-claim stem only when a plain passage states it', () => {
      const trial = 'Dasturni 7 kun bepul sinab ko`rish mumkin.';
      expect(passageCheck('7 kun bepul sinov bor.', trial)).toEqual([]);
      expect(passageCheck('Sizga chegirma beramiz.', trial)).toContain(
        'FORBIDDEN_CLAIM',
      );
      expect(
        passageCheck('7 kun bepul sinov bor.', trial, { regulated: true }),
      ).toContain('FORBIDDEN_CLAIM');
      expect(
        passageCheck('Bepul sinov bor.', 'Bepul sinov, keyin 30 000 so`m.'),
      ).toContain('FORBIDDEN_CLAIM');
    });

    it('accepts opening hours from a passage, not a single time or a date', () => {
      const hours = 'Dushanbadan shanbagacha 09:00 dan 21:00 gacha ishlaymiz.';
      expect(passageCheck('09:00 dan 21:00 gacha ochiqmiz.', hours)).toEqual(
        [],
      );
      expect(
        passageCheck('Dars 18:00 da.', 'Yangi guruh 18:00 da boshlanadi.'),
      ).toContain('UNSOURCED_NUMBER');
    });

    it('accepts a claim a passage states in another language', () => {
      const passage = 'Barcha mahsulotlarga 1 yil kafolat beriladi.';
      const violations = passageCheck('Да, гарантия есть.', passage, {
        locale: RU,
      });
      expect(violations).not.toContain('FORBIDDEN_CLAIM');
      expect(
        passageCheck('Да, есть скидки.', passage, { locale: RU }),
      ).toContain('FORBIDDEN_CLAIM');
    });
  });

  it('still lets the model repeat a number from a safe title', () => {
    const result = titleCheck(
      'IELTS 7.0 Intensive',
      'IELTS 7.0 kursini tanlang.',
    );
    expect(result.violations).not.toContain('UNSOURCED_NUMBER');
  });

  it('renders referenced facts with locale formatting', () => {
    const result = check(
      '{{F1}} kursining narxi {{F2}}. Qachon boshlamoqchisiz?',
    );
    expect(result.violations).toEqual([]);
    expect(result.rendered?.replace(/\s/gu, ' ')).toBe(
      'IELTS 7.0 Intensive kursining narxi 1 500 000 soʻm. Qachon boshlamoqchisiz?',
    );
  });

  it.each([
    ['Narxi {{F7}}', 'UNKNOWN_FACT'],
    ['Narxi {{F3}}', 'STALE_FACT'],
    ['Narxi 900 000', 'UNSOURCED_NUMBER'],
    ['{{F1}} 12 kishilik guruh', 'UNSOURCED_NUMBER'],
    ['Narxi {{F2}}, ya’ni taxminan dollar', 'UNSOURCED_CURRENCY'],
    ['Bugun 20 foiz chegirma bor', 'FORBIDDEN_CLAIM'],
    ['Men search_catalog vositasidan foydalandim', 'PROMPT_LEAK'],
    ['Ваш курс {{F1}} подходит.', 'SCRIPT_MISMATCH'],
    ['   ', 'EMPTY'],
  ])('blocks %s (%s)', (draft, violation) => {
    expect(check(draft).violations).toContain(violation);
  });

  it('allows numbers the customer wrote and digits inside item titles', () => {
    expect(
      check('{{F1}} 16 yoshli o‘quvchi uchun mos.', UZ_LATN, [
        'Qizim 16 yoshda',
      ]).violations,
    ).toEqual([]);
  });

  it('distinguishes Russian from Uzbek Cyrillic', () => {
    const russian =
      'Здравствуйте, этот курс вам подходит, напишите когда удобно заниматься';
    expect(check(russian, UZ_CYRL).violations).toContain('LANGUAGE_MISMATCH');
    expect(check(russian, RU).violations).toEqual([]);
  });
});

describe('locale packs', () => {
  it('are honest beta packs: none is stable without native review', () => {
    for (const pack of INITIAL_LOCALE_PACKS) {
      expect(pack).toMatchObject({ status: 'beta', nativeReviewed: false });
    }
    expect(() => new LocaleRegistry([{ ...EN, status: 'stable' }])).toThrow(
      /native review/,
    );
  });

  it('cover every template and handover reason in each locale', () => {
    const reasons = Object.keys(UZ_LATN.templates.handover).sort();
    for (const pack of INITIAL_LOCALE_PACKS) {
      expect(Object.keys(pack.templates.handover).sort()).toEqual(reasons);
      for (const text of Object.values(pack.templates.handover))
        expect(text.length).toBeGreaterThan(10);
    }
  });

  it('keeps each locale in its own script', () => {
    const cyr = (text: string): boolean => /[\u0400-\u04ff]/u.test(text);
    for (const pack of INITIAL_LOCALE_PACKS) {
      const texts = [
        pack.templates.greeting,
        pack.templates.noResults,
        ...Object.values(pack.templates.handover),
        ...EDUCATION_PACK.slots.map((slot) => slot.questions[pack.id]!),
      ];
      for (const text of texts) expect(cyr(text)).toBe(pack.script === 'Cyrl');
    }
  });

  it('formats money exactly without rounding', () => {
    expect(formatMoney(EN, { amount: '150.00', currency: 'USD' })).toBe('$150');
    expect(formatMoney(EN, { amount: '19.995', currency: 'USD' })).toBe(
      '$19.995',
    );
    expect(
      formatMoney(RU, { amount: '1500000', currency: 'UZS' }).replace(
        /\s/gu,
        ' ',
      ),
    ).toBe('1 500 000 UZS');
    expect(
      formatMoney(UZ_CYRL, { amount: '1500000', currency: 'UZS' }).replace(
        /\s/gu,
        ' ',
      ),
    ).toBe('1 500 000 сўм');
  });
});

describe('integer slots', () => {
  const budget = EDUCATION_PACK.slots.find((slot) => slot.key === 'budget')!;
  const age = EDUCATION_PACK.slots.find((slot) => slot.key === 'studentAge')!;
  it('accepts grouped digits and still enforces the pack range', () => {
    const merge = (
      slot: typeof budget,
      value: string,
    ): ReturnType<typeof mergeSlots> =>
      mergeSlots(EDUCATION_PACK, {}, { [slot.key]: value });
    expect(merge(budget, '1 000 000').state.budget?.value).toBe(1_000_000);
    expect(merge(budget, '1000000').invalid).toEqual([]);
    expect(merge(age, '16').state.studentAge?.value).toBe(16);
    expect(merge(age, '150').invalid).toEqual(['studentAge']);
    expect(merge(budget, '12abc').invalid).toEqual(['budget']);
    expect(merge(budget, '1.5').invalid).toEqual(['budget']);
  });
});
