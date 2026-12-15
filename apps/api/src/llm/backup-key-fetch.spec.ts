import { describe, expect, it, vi } from 'vitest';
import { backupKeyFetch } from './backup-key-fetch.js';
import { createEmbeddingProvider } from '../knowledge/embedding.factory.js';

function fake(statusByKey: Record<string, number>): {
  seen: string[];
  request: typeof fetch;
} {
  const seen: string[] = [];
  const request: typeof fetch = (_input, init) => {
    const key = new Headers(init?.headers).get('authorization') ?? '';
    seen.push(key);
    return Promise.resolve(
      new Response('{}', { status: statusByKey[key] ?? 200 }),
    );
  };
  return { seen, request };
}

const init = { headers: { authorization: 'Bearer paid' } };

describe('backup key', () => {
  it('repeats the request with the backup key only on 402', async () => {
    const empty = fake({ 'Bearer paid': 402 });
    const response = await backupKeyFetch('free', empty.request)('u', init);
    expect(response.status).toBe(200);
    expect(empty.seen).toEqual(['Bearer paid', 'Bearer free']);

    for (const status of [200, 429, 500]) {
      const other = fake({ 'Bearer paid': status });
      await backupKeyFetch('free', other.request)('u', init);
      expect(other.seen).toEqual(['Bearer paid']);
    }
  });

  it('gives the Gemini embedder the backup only when gemini-free is trusted', async () => {
    const env = {
      KNOWLEDGE_EMBEDDINGS: 'gemini' as const,
      KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-2',
      NODE_ENV: 'test',
    };
    const secrets = { GEMINI_API_KEY: 'paid', FREE_GEMINI_API_KEY: 'free' };
    for (const [trusted, keys] of [
      [['gemini'], ['Bearer paid']],
      [
        ['gemini', 'gemini-free'],
        ['Bearer paid', 'Bearer free'],
      ],
    ]) {
      const empty = fake({ 'Bearer paid': 402, 'Bearer free': 402 });
      vi.stubGlobal('fetch', empty.request);
      const embedder = createEmbeddingProvider(
        { ...env, LLM_TRUSTED_PROVIDERS: trusted },
        secrets,
      )!;
      await expect(embedder.embed(['salom'])).rejects.toThrow();
      expect(empty.seen).toEqual(keys);
      vi.unstubAllGlobals();
    }
  });
});
