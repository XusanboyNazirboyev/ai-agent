import { describe, expect, it } from 'vitest';
import { parseAddText } from './knowledge-add.js';

describe('parseAddText (ADR 113)', () => {
  it('splits on the first line break', () => {
    expect(
      parseAddText('Where are you?\nIn  Tashkent.\nNear the park'),
    ).toEqual({
      ok: true,
      question: 'Where are you?',
      answer: 'In Tashkent. Near the park',
    });
  });
  it('splits one line after the first question mark', () => {
    expect(parseAddText('Open on Sunday? Yes, 9 to 6.')).toEqual({
      ok: true,
      question: 'Open on Sunday?',
      answer: 'Yes, 9 to 6.',
    });
  });
  it('refuses text without a question or answer', () => {
    for (const text of ['We open at 9', 'Open?', '?? ', 'Hi\n', '']) {
      expect(parseAddText(text)).toEqual({ ok: false, reason: 'format' });
    }
  });
  it('enforces the web limits and strips control characters', () => {
    expect(parseAddText(`${'q'.repeat(201)}\nA`)).toEqual({
      ok: false,
      reason: 'question_long',
    });
    expect(parseAddText(`Q?\n${'a'.repeat(601)}`)).toEqual({
      ok: false,
      reason: 'answer_long',
    });
    expect(parseAddText(`Q?${'a'.repeat(1300)}`).ok).toBe(false);
    expect(parseAddText('Q ok?\nA\u0007B <b>x</b>')).toEqual({
      ok: true,
      question: 'Q ok?',
      answer: 'A B <b>x</b>',
    });
  });
});
