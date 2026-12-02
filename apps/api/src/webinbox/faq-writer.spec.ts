import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmError } from '../core/llm/llm-provider.js';
import { FaqWriter, embeddingFailure } from './faq-writer.service.js';

const codeOf = (error: unknown): unknown =>
  (error as { getResponse(): { code?: string } }).getResponse().code;

describe('a failed knowledge write says why (owner 2026-12-02)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a rejected API key has its own code; anything else stays EMBEDDING_FAILED; the log holds a code, never text', () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    expect(
      codeOf(embeddingFailure(new LlmError('LLM_AUTHENTICATION', 'x', false))),
    ).toBe('EMBEDDING_KEY_INVALID');
    expect(
      codeOf(embeddingFailure(new LlmError('LLM_RATE_LIMITED', 'x', true))),
    ).toBe('EMBEDDING_FAILED');
    expect(codeOf(embeddingFailure(new Error('secret customer text')))).toBe(
      'EMBEDDING_FAILED',
    );
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines).toEqual([
      JSON.stringify({
        event: 'knowledge.ingest_failed',
        code: 'LLM_AUTHENTICATION',
      }),
      JSON.stringify({
        event: 'knowledge.ingest_failed',
        code: 'LLM_RATE_LIMITED',
      }),
      JSON.stringify({ event: 'knowledge.ingest_failed', code: 'Error' }),
    ]);
  });

  it('FaqWriter turns an embedder that rejects its key into EMBEDDING_KEY_INVALID', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const knowledge = {
      ingest: async (
        _doc: unknown,
        embed: (chunks: string[]) => Promise<unknown>,
      ): Promise<unknown> => embed(['answer']),
    };
    const embedder = {
      model: 'm',
      embed: (): Promise<never> =>
        Promise.reject(new LlmError('LLM_AUTHENTICATION', 'x', false)),
    };
    const writer = new FaqWriter(
      {} as never,
      knowledge as never,
      embedder as never,
    );
    const error = await writer
      .save(
        { tenantId: 't', operatorId: 'o' } as never,
        'id',
        { question: 'Q?', answer: 'A.', regulated: false },
        'knowledge.faq_created',
      )
      .catch((e: unknown) => e);
    expect(codeOf(error)).toBe('EMBEDDING_KEY_INVALID');
  });
});
