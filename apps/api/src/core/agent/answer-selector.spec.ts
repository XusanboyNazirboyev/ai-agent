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
    candidates: [{ text: 'first' }, { text: 'second' }],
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

  it('shows the question each answer was written for', async () => {
    let sent = '';
    const model = {
      structured: (request: { messages: { text: string }[] }) => {
        sent = request.messages[0]?.text ?? '';
        return Promise.resolve({ value: { answer: 0 } });
      },
    } as unknown as MeteredLlm;
    await selectStoredAnswer(model, {
      history: [],
      message: 'question',
      candidates: [
        { text: 'first', question: 'Where are you?' },
        { text: 'second' },
      ],
      maxOutputTokens: 50,
    });
    expect(sent).toContain('1. (written for: Where are you?) first\n2. second');
  });

  it('sends nothing when the call fails', async () => {
    expect(await choose(llm(undefined, true))).toBeUndefined();
  });
});
