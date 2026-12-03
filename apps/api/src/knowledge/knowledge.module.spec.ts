import { describe, expect, it } from 'vitest';
import type { EmbeddingProvider } from '../core/knowledge/embedding.js';
import { unpricedEmbeddingModel } from './knowledge.module.js';

const embedder = (model: string): EmbeddingProvider =>
  ({ providerId: 'gemini', model }) as unknown as EmbeddingProvider;

describe('unpricedEmbeddingModel', () => {
  it('passes the staging setting (paid Gemini routing, gemini-embedding-2)', () => {
    expect(
      unpricedEmbeddingModel(
        embedder('gemini-embedding-2'),
        'routing-gemini-paid-2026-11-09',
      ),
    ).toBeUndefined();
  });

  it('names a model the price list does not cover', () => {
    expect(
      unpricedEmbeddingModel(
        embedder('gemini-embedding-9'),
        'routing-gemini-paid-2026-11-09',
      ),
    ).toBe('gemini-embedding-9');
  });

  it('says nothing when knowledge is off', () => {
    expect(
      unpricedEmbeddingModel(undefined, 'routing-gemini-paid-2026-11-09'),
    ).toBeUndefined();
  });
});
