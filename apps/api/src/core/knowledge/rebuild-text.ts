import { DEFAULT_CHUNK_OPTIONS } from './chunking.js';

/**
 * Rebuilds a document's text from its chunks (ordinal order): the overlap
 * between neighbours is removed, and chunks with no overlap are joined with
 * a blank line. Whitespace was normalised by chunking, so the result equals
 * the original only modulo whitespace.
 * shortcut: legacy documents without stored content are rebuilt from chunks, drop when all have content
 */
export function rebuildText(
  chunks: readonly string[],
  overlapChars: number = DEFAULT_CHUNK_OPTIONS.overlapChars,
): string {
  let text = '';
  for (const chunk of chunks) {
    if (text === '') {
      text = chunk;
      continue;
    }
    let overlap = 0;
    for (
      let n = Math.min(overlapChars * 2, text.length, chunk.length);
      n > 0;
      n--
    )
      if (text.endsWith(chunk.slice(0, n))) {
        overlap = n;
        break;
      }
    // A tiny match is likelier a coincidence than an overlap.
    text += overlap >= 10 ? chunk.slice(overlap) : `\n\n${chunk}`;
  }
  return text;
}
