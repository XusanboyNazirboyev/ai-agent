import { describe, expect, it } from 'vitest';
import {
  encodeKnowledgeAction,
  isKnowledgeCallback,
  parseKnowledgeAction,
  parseKnowledgeCommand,
} from './knowledge-callbacks.js';

const ID = '0197a1b2-c3d4-7e5f-8a9b-0123456789ab';

describe('knowledge callback codec (ADR 111)', () => {
  it('round-trips every action and stays within 64 bytes', () => {
    for (const kind of [
      'approve',
      'edit',
      'dismiss',
      'save',
      'redo',
      'discard',
    ] as const) {
      const data = encodeKnowledgeAction({ kind, id: ID });
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseKnowledgeAction(data)).toEqual({ kind, id: ID });
    }
    const page = encodeKnowledgeAction({ kind: 'page', page: 12 });
    expect(page).toBe('k1:p:12');
    expect(parseKnowledgeAction(page)).toEqual({ kind: 'page', page: 12 });
  });

  it('refuses anything that is not exactly an encoded action', () => {
    for (const data of [
      'k2:a:' + ID,
      'k1:x:' + ID,
      'k1:z:' + ID,
      'k1:constructor:' + ID,
      'k1:a:not-a-uuid',
      `k1:a:${ID}:extra`,
      'k1:a',
      'k1:p:-1',
      'k1:p:12345',
      'k1:p:1.5',
      '',
      'op:approve:1',
    ])
      expect(parseKnowledgeAction(data)).toBeUndefined();
  });

  it('claims only its own prefix', () => {
    expect(isKnowledgeCallback('k1:p:0')).toBe(true);
    expect(isKnowledgeCallback('op:1')).toBe(false);
  });

  it('parses /help and /pending, also addressed to the bot, and nothing else', () => {
    expect(parseKnowledgeCommand('/pending')).toBe('pending');
    expect(parseKnowledgeCommand(' /Help@my_bot ')).toBe('help');
    expect(parseKnowledgeCommand('/cancel')).toBe('cancel');
    expect(parseKnowledgeCommand('/add@my_bot')).toBe('add');
    expect(parseKnowledgeCommand('/Knowledge')).toBe('knowledge');
    expect(parseKnowledgeCommand('/add now')).toBeUndefined();
    expect(parseKnowledgeCommand('/pending now')).toBeUndefined();
    expect(parseKnowledgeCommand('/start')).toBeUndefined();
    expect(parseKnowledgeCommand('pending')).toBeUndefined();
  });
});
