import { normalizeForMatching } from '@agentcore/shared';
import { describe, expect, it } from 'vitest';
import { formatDateTime } from '../core/locales/locale-pack.js';
import { mergeSlots } from '../core/agent/slots.js';
import { EN, RU, UZ_CYRL, UZ_LATN } from './locale-packs.js';
import { TRAVEL_PACK } from '../packs/travel/travel.pack.js';

// ADR 108: a date-only departure shows no time and the full month name.
describe('date rendering', () => {
  const midnight = '2027-06-15T00:00:00+05:00';
  it.each([
    [UZ_LATN, '15-iyun, 2027'],
    [RU, '15 июня 2027 г.'],
    [EN, 'June 15, 2027'],
  ])('renders a midnight date without time (%#)', (locale, expected) => {
    expect(formatDateTime(locale, midnight, 'Asia/Tashkent')).toBe(expected);
  });
  it('keeps the time when there is one, and renders uz-Cyrl without a time at midnight', () => {
    expect(
      formatDateTime(UZ_LATN, '2027-06-15T09:30:00+05:00', 'Asia/Tashkent'),
    ).toMatch(/09:30/u);
    expect(formatDateTime(UZ_CYRL, midnight, 'Asia/Tashkent')).not.toMatch(
      /00:00/u,
    );
  });
});

describe('party size with a unit word', () => {
  it('reads "12 kishilik" as 12 and still rejects junk', () => {
    expect(
      mergeSlots(TRAVEL_PACK, {}, { partySize: '12 kishilik' }).state.partySize
        ?.value,
    ).toBe(12);
    expect(mergeSlots(TRAVEL_PACK, {}, { partySize: '12abc' }).invalid).toEqual(
      ['partySize'],
    );
  });
});

describe('deferral stems', () => {
  it('every locale lists stems that are lower-case and non-empty', () => {
    for (const locale of [UZ_LATN, UZ_CYRL, RU, EN]) {
      expect(locale.deferStems.length).toBeGreaterThan(0);
      for (const stem of locale.deferStems)
        expect(stem).toBe(stem.toLowerCase());
    }
  });
});

describe('deferral stems match the real replies (live sim 2026-12-09)', () => {
  const normalized = (text: string): string => normalizeForMatching(text);
  const defers = (text: string): boolean =>
    [UZ_LATN, UZ_CYRL, RU, EN].some((l) =>
      l.deferStems.some((stem) => normalized(text).includes(normalized(stem))),
    );
  it.each([
    'Buni mutaxassislarimiz aniqlashtirib berishadi.',
    'Hozir aniqlashtirib beramiz.',
    'Albatta, aniqlashtirib aytamiz va tekshirib bildiradi.',
    'Ma’lumotni aniqlashtirgandan keyin aytib beradi.',
    'Operatorimiz tekshirib aytadi.',
  ])('treats "%s" as a deferral', (text) => {
    expect(defers(text)).toBe(true);
  });
  it('lets the contact-purpose answer through', () => {
    expect(
      defers(
        'Menejer eng mos variantni sizga yuboradi, shu yerda ham yozishingiz mumkin.',
      ),
    ).toBe(false);
    expect(defers(UZ_LATN.templates.contactPurpose)).toBe(false);
  });
});

describe('date-only values stored as UTC midnight', () => {
  it('renders no time for UTC midnight in Asia/Tashkent and keeps a real time', () => {
    expect(
      formatDateTime(UZ_LATN, '2027-06-15T00:00:00Z', 'Asia/Tashkent'),
    ).toBe('15-iyun, 2027');
    expect(formatDateTime(EN, '2027-06-15T09:30:00Z', 'Asia/Tashkent')).toMatch(
      /2:30/u,
    );
  });
});

describe('party size units (ADR 108 review)', () => {
  it.each(['12 iyun', '15 may', '5 000 so‘m'])('%s stays invalid', (text) => {
    expect(mergeSlots(TRAVEL_PACK, {}, { partySize: text }).invalid).toEqual([
      'partySize',
    ]);
  });
  it('accepts the listed units', () => {
    for (const text of ['4 nafar', '3 киши', '2 человека'.replace('а', '')])
      expect(mergeSlots(TRAVEL_PACK, {}, { partySize: text }).invalid).toEqual(
        [],
      );
  });
});

describe('structural deferral (live sim soft-08)', () => {
  // Mirrors defersToPerson in agent-turn.ts for the locale packs.
  const norm = (t: string): string => normalizeForMatching(t);
  const has = (needles: readonly string[], within: string): boolean =>
    needles.some((n) => within.includes(norm(n)));
  const defers = (text: string): boolean =>
    [UZ_LATN, UZ_CYRL, RU, EN].some(
      (l) =>
        has(l.deferStems, norm(text)) ||
        norm(text)
          .split(/[.!?…]+/u)
          .some(
            (s) =>
              has(l.deferPersons, s) &&
              has(l.deferVerbs, s) &&
              !has(l.contactWords, s),
          ),
    );
  it('never flags the contact-purpose templates', () => {
    for (const l of [UZ_LATN, UZ_CYRL, RU, EN])
      expect(defers(l.templates.contactPurpose)).toBe(false);
  });
  it('catches the sentence the stems missed and lets the contact purpose through', () => {
    expect(
      defers(
        'Bu savol bo‘yicha aniq ma’lumotni operatorimiz sizga bog‘langanda batafsil tushuntirib beradi.',
      ),
    ).toBe(true);
    expect(
      defers(
        'Bu savol bo‘yicha aniq ma’lumotni operatorimiz batafsil tushuntirib beradi.',
      ),
    ).toBe(true);
    expect(
      defers(
        'Menejerimiz sizga to‘g‘ri taklifni yuborishi uchun raqamingiz kerak.',
      ),
    ).toBe(false);
  });
});
