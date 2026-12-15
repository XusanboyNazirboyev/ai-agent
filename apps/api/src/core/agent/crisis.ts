/**
 * Self-harm words are decided by code, before any model call: the customer
 * gets an emergency number and a person, never a sales reply.
 */
import { normalizeForMatching } from '@agentcore/shared';
import type { LocalePack } from '../locales/locale-pack.js';

export function mentionsSelfHarm(
  text: string,
  packs: readonly Pick<LocalePack, 'crisis'>[],
): boolean {
  const all = (key: keyof LocalePack['crisis']): string[] =>
    packs.flatMap((pack) => pack.crisis[key].map(normalizeForMatching));
  const spoken = normalizeForMatching(text);
  if (all('phrases').some((phrase) => spoken.includes(phrase))) return true;
  // A clause that is only the phrase: "yashagim kelmayapti" is a cry for
  // help, "bu uyda yashagim kelmayapti" is about a flat.
  const fillers = new Set(all('fillers'));
  const clauses = spoken.split(/[,.!?;:…\n]+/u).map((clause) =>
    clause
      .split(/\s+/u)
      .filter((word) => word && !fillers.has(word))
      .join(' '),
  );
  return all('clauses').some((phrase) => clauses.includes(phrase));
}
