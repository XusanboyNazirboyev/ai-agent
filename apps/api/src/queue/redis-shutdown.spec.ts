/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, expect, it } from 'vitest';
import { MetaSentLedger } from '../channels/meta/meta-sent-ledger.js';
import { VoiceMediaStore } from '../channels/voice/voice-media.js';

/**
 * AUD-06: a Redis-backed store closes its client on shutdown, and a Redis
 * that is already gone never rejects the hook (which would stop the shutdown
 * chain before the database pool closes).
 */
const config = { get: () => 'redis://127.0.0.1:6379' } as never;
const client = (quit: () => Promise<unknown>) => {
  const calls: string[] = [];
  return {
    calls,
    redis: {
      quit: () => {
        calls.push('quit');
        return quit();
      },
    } as never,
  };
};

describe.each([
  ['MetaSentLedger', (redis: never) => new MetaSentLedger(config, redis)],
  ['VoiceMediaStore', (redis: never) => new VoiceMediaStore(config, redis)],
])('%s shutdown (AUD-06)', (_name, build) => {
  it('quits its client', async () => {
    const fake = client(() => Promise.resolve('OK'));
    await build(fake.redis).onModuleDestroy();
    expect(fake.calls).toEqual(['quit']);
  });

  it('resolves when Redis is already gone', async () => {
    const fake = client(() =>
      Promise.reject(new Error('Connection is closed.')),
    );
    await expect(build(fake.redis).onModuleDestroy()).resolves.toBeUndefined();
    expect(fake.calls).toEqual(['quit']);
  });

  it('does nothing when no client was ever opened', async () => {
    await expect(
      build(undefined as never).onModuleDestroy(),
    ).resolves.toBeUndefined();
  });
});
