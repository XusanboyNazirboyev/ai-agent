import { describe, expect, it } from 'vitest';
import { chunkText } from './chunking.js';
import { rebuildText } from './rebuild-text.js';

const norm = (s: string): string => s.replace(/\s+/gu, ' ').trim();

describe('rebuildText', () => {
  it('round-trips a long single paragraph (overlap removed)', () => {
    const text = Array.from(
      { length: 120 },
      (_, i) => `Sentence number ${i} says something distinct.`,
    ).join(' ');
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(2);
    expect(norm(rebuildText(chunks))).toBe(norm(text));
  });

  it('joins chunks without overlap by a blank line', () => {
    const text = `${'Alpha paragraph. '.repeat(40)}\n\n${'Beta paragraph. '.repeat(40)}`;
    const rebuilt = rebuildText(chunkText(text));
    expect(norm(rebuilt)).toBe(norm(text));
  });

  it('handles empty and single chunk', () => {
    expect(rebuildText([])).toBe('');
    expect(rebuildText(['One chunk.'])).toBe('One chunk.');
  });
});
