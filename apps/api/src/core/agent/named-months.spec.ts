import { describe, expect, it } from 'vitest';
import { namedMonths, withMonth } from './guardrails.js';

describe('namedMonths', () => {
  it('reads month names in every supported script', () => {
    expect([...namedMonths('yanvarda boraman')]).toEqual([1]);
    expect([...namedMonths('Декабрь oxiri yoki mayda')]).toEqual([5, 12]);
    expect([...namedMonths('в марте, March')]).toEqual([3]);
  });

  it('ignores ordinary words that only start like a month', () => {
    expect(namedMonths('1 martalik, maydon, майка, aviabilet').size).toBe(0);
  });
});

describe('withMonth', () => {
  it('moves an Uzbek month phrase and keeps its ending', () => {
    expect(withMonth('Dekabr oxiriga variantlar bor.', 1)).toBe(
      'Yanvarga variantlar bor.',
    );
    expect(withMonth('Biz dekabr oyida ishlaymiz.', 3)).toBe(
      'Biz mart oyida ishlaymiz.',
    );
    expect(withMonth('Dekabr uchun tanlov ko‘p.', 2)).toBe(
      'Fevral uchun tanlov ko‘p.',
    );
  });

  it('leaves other languages, dates with a day and two months alone', () => {
    expect(withMonth('На декабрь много вариантов.', 1)).toBeUndefined();
    expect(withMonth('25-dekabrga joy bor.', 1)).toBeUndefined();
    expect(withMonth('Dekabr va fevralga joy bor.', 1)).toBeUndefined();
  });
});
