/** Same normalisation as the knowledge-gaps grouping: one pending row per question. */
export function questionKey(question: string): string {
  return question.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
}
