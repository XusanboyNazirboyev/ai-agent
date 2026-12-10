import {
  FAQ_ANSWER_MAX,
  FAQ_QUESTION_MAX,
} from '../../webinbox/faq-writer.service.js';

/** Raw message cap before parsing: Telegram text is untrusted (ADR 113). */
export const ADD_RAW_MAX = 1_200;

export type AddParse =
  | { ok: true; question: string; answer: string }
  | { ok: false; reason: 'format' | 'question_long' | 'answer_long' };

const clean = (value: string): string =>
  value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

/**
 * Question and answer from one message: the first line is the question and
 * the rest the answer; one line is split after its first "?". Same limits as
 * the web form (question 3-200, answer 1-600). `shortcut:` a free fact text
 * without a question is not accepted; upgrade when the owner wants documents.
 */
export function parseAddText(raw: string): AddParse {
  const text = raw.replace(/\r\n?/gu, '\n').trim();
  if (text.length > ADD_RAW_MAX) return { ok: false, reason: 'answer_long' };
  let question: string;
  let answer: string;
  const newline = text.indexOf('\n');
  if (newline > 0) {
    question = text.slice(0, newline);
    answer = text.slice(newline + 1);
  } else {
    const mark = text.indexOf('?');
    if (mark < 0) return { ok: false, reason: 'format' };
    question = text.slice(0, mark + 1);
    answer = text.slice(mark + 1);
  }
  question = clean(question);
  answer = clean(answer);
  if (question.length > FAQ_QUESTION_MAX)
    return { ok: false, reason: 'question_long' };
  if (answer.length > FAQ_ANSWER_MAX)
    return { ok: false, reason: 'answer_long' };
  if (question.length < 3 || answer.length === 0)
    return { ok: false, reason: 'format' };
  return { ok: true, question, answer };
}
