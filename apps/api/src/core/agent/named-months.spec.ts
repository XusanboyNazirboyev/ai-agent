import { describe, expect, it } from 'vitest';
import { namedMonths } from './guardrails.js';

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
