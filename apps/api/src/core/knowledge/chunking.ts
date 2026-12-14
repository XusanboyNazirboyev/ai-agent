/**
 * Splits knowledge text into passages for embedding. Paragraphs are kept
 * together when they fit; longer ones are cut at sentence ends, then at
 * spaces, and consecutive chunks of one paragraph overlap slightly so a
 * statement cut at a boundary stays retrievable. Pure and deterministic.
 */
export interface ChunkOptions {
  readonly maxChars: number;
  readonly overlapChars: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  maxChars: 900,
  overlapChars: 120,
};

const Q_PREFIX =
  /^(?:\d{1,3}\s*[.)]\s*)?(?:savol|савол|вопрос|question|q)\s*(?:\d+\s*)?[:.)]\s*/iu;
const A_PREFIX = /^(?:javob|жавоб|ответ|answer|a)\s*(?:\d+\s*)?[:.)]\s*/iu;
const NUMBER_PREFIX = /^\d{1,3}\s*[.)]\s*/u;
const MIN_PAIRS = 3;
/** A question is repeated in front of every chunk of its answer: keep it short. */
const MAX_QUESTION_CHARS = 300;

/**
 * A question-and-answer list (three pairs or more), so each answer is stored
 * and found on its own instead of being packed with its neighbours. A
 * question is a line with a "question" prefix or one ending in "?".
 */
export function qaPairs(text: string):
  | {
      readonly preamble: string;
      readonly pairs: readonly { question: string; answer: string }[];
    }
  | undefined {
  const preamble: string[] = [];
  const pairs: { question: string; answer: string[] }[] = [];
  for (const raw of text.split(/\r\n?|\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    const current = pairs.at(-1);
    const isQuestion =
      line.length <= MAX_QUESTION_CHARS &&
      !A_PREFIX.test(line) &&
      (Q_PREFIX.test(line) || /[?؟？]$/u.test(line));
    // A question wrapped over two lines has no answer between them yet.
    const wrapped =
      current !== undefined &&
      current.answer.length === 0 &&
      !/[?؟？]$/u.test(current.question);
    const bare = line.replace(Q_PREFIX, '').replace(NUMBER_PREFIX, '');
    if (wrapped && !A_PREFIX.test(line)) current.question += ` ${bare}`;
    else if (isQuestion) pairs.push({ question: bare, answer: [] });
    else if (current) current.answer.push(line.replace(A_PREFIX, ''));
    else preamble.push(line);
  }
  const answered = pairs
    .map((p) => ({
      question: p.question.slice(0, MAX_QUESTION_CHARS),
      answer: p.answer.join('\n').trim(),
    }))
    .filter((p) => p.answer.length > 0);
  return answered.length >= MIN_PAIRS
    ? { preamble: preamble.join('\n'), pairs: answered }
    : undefined;
}

export function chunkText(
  text: string,
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): string[] {
  const { maxChars, overlapChars } = options;
  if (maxChars < 100 || overlapChars < 0 || overlapChars >= maxChars / 2)
    throw new RangeError('Invalid chunk options');
  const paragraphs = text
    .replace(/\r\n?/gu, '\n')
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.replace(/\s+/gu, ' ').trim())
    .filter((paragraph) => paragraph.length > 0);
  const chunks: string[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer.length > 0) chunks.push(buffer);
    buffer = '';
  };
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxChars) {
      flush();
      chunks.push(...splitLong(paragraph, maxChars, overlapChars));
    } else if (buffer.length + paragraph.length + 1 <= maxChars) {
      buffer = buffer ? `${buffer} ${paragraph}` : paragraph;
    } else {
      flush();
      buffer = paragraph;
    }
  }
  flush();
  return chunks;
}

function splitLong(
  paragraph: string,
  maxChars: number,
  overlap: number,
): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < paragraph.length) {
    let end = Math.min(paragraph.length, start + maxChars);
    if (end < paragraph.length) {
      const window = paragraph.slice(start, end);
      const sentence = Math.max(
        window.lastIndexOf('. '),
        window.lastIndexOf('! '),
        window.lastIndexOf('? '),
      );
      const space = window.lastIndexOf(' ');
      const cut =
        sentence > maxChars * 0.4
          ? sentence + 1
          : space > maxChars * 0.4
            ? space
            : -1;
      if (cut > 0) end = start + cut;
    }
    parts.push(paragraph.slice(start, end).trim());
    if (end >= paragraph.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return parts.filter((part) => part.length > 0);
}
