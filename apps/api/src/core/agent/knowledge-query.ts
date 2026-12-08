import type { HistoryEntry } from './prompts.js';

const SHORT_WORDS = 5;
const MAX_QUERY = 200;

/**
 * Knowledge search text for the latest message. A short message ("why?",
 * "only me") means nothing alone, so the previous customer message and the
 * bot's last line are appended (the search tool caps the query at 200 chars).
 */
export function knowledgeQuery(
  latest: string,
  history: readonly HistoryEntry[],
): string {
  const text = normalizeQuery(latest);
  if (text.split(/\s+/u).length >= SHORT_WORDS) return text;
  const lastOf = (role: HistoryEntry['role']): string | undefined =>
    [...history]
      .reverse()
      .find((h) => h.role === role && h.text.trim() !== text)
      ?.text.trim();
  return [text, lastOf('customer'), lastOf('agent')]
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .slice(0, MAX_QUERY);
}

/**
 * The same question with "?", "!", "???", "." or none, or in capitals, is the
 * same search (owner screenshot 2026-12-08: the score moved with the mark).
 * Marks at the edges and repeats are dropped and the case lowered; the words
 * themselves are never changed.
 */
export function normalizeQuery(text: string): string {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  const bare = trimmed
    // Sentence marks only: "C#", "50%" and "(online)" keep their signs.
    .replace(/^[!?.,;:…¿¡？！。\p{Extended_Pictographic}\uFE0F\s]+/u, '')
    .replace(/[!?.,;:…¿¡？！。؟\p{Extended_Pictographic}\uFE0F\s]+$/u, '')
    .replace(/([!?.,;:])\1+/gu, '$1');
  return (bare === '' ? trimmed : bare).toLowerCase();
}
