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
  const text = latest.trim();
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
