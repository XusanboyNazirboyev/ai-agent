import { describe, expect, it } from 'vitest';
import type { MeteredLlm } from '../llm/metered-llm.js';
import { selectStoredAnswer } from './answer-selector.js';

const llm = (value: unknown, fail = false): MeteredLlm =>
  ({
    structured: () =>
      fail ? Promise.reject(new Error('down')) : Promise.resolve({ value }),
  }) as unknown as MeteredLlm;
const choose = (model: MeteredLlm): Promise<number | undefined> =>
  selectStoredAnswer(model, {
    history: [],
    message: 'question',
    candidates: ['first', 'second'],
    maxOutputTokens: 50,
  });

describe('selectStoredAnswer', () => {
  it('turns the model number into an index', async () => {
    expect(await choose(llm({ answer: 2 }))).toBe(1);
  });

  it.each([{ answer: 0 }, { answer: 3 }, { answer: -1 }, undefined])(
    'sends nothing for %o',
    async (value) => {
      expect(await choose(llm(value))).toBeUndefined();
    },
  );

  it('sends nothing when the call fails', async () => {
    expect(await choose(llm(undefined, true))).toBeUndefined();
  });
});
