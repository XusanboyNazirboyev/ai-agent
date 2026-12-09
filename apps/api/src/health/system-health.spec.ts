import { countPairs } from '../learning/chat-learning.scanner.js';
import { describe, expect, it } from 'vitest';
import {
  aiStatus,
  channelStatus,
  costStatus,
  handoverStatus,
  knowledgeStatus,
  learningStatus,
  type ChannelFacts,
} from './system-health.js';

const now = new Date('2026-12-08T12:00:00Z');
const ago = (ms: number): Date => new Date(now.getTime() - ms);
const H = 3_600_000;
const D = 24 * H;

const channel = (over: Partial<ChannelFacts> = {}): ChannelFacts => ({
  now,
  lastInboundAt: ago(H),
  failedInbound24h: 0,
  lastSentAt: ago(H),
  failedOutbound24h: 0,
  firstFailedAt: null,
  held: false,
  ...over,
});

describe('channel check', () => {
  it('OK, WARN, FAIL (two ways), IDLE', () => {
    expect(channelStatus(channel())).toEqual({ status: 'OK', code: 'OK' });
    expect(channelStatus(channel({ failedInbound24h: 1 })).status).toBe('WARN');
    expect(
      channelStatus(
        channel({
          failedOutbound24h: 3,
          firstFailedAt: ago(5 * H),
          lastSentAt: ago(6 * H),
        }),
      ).status,
    ).toBe('FAIL');
    expect(channelStatus(channel({ held: true })).code).toBe('BOT_HELD');
    expect(channelStatus(channel({ lastInboundAt: ago(8 * D) })).status).toBe(
      'IDLE',
    );
    expect(channelStatus(channel({ lastInboundAt: null })).status).toBe('IDLE');
  });
  it('failures followed by a successful send, or fewer than 3, are not FAIL', () => {
    expect(
      channelStatus(
        channel({
          failedOutbound24h: 3,
          firstFailedAt: ago(5 * H),
          lastSentAt: ago(H),
        }),
      ).status,
    ).toBe('OK');
    expect(
      channelStatus(channel({ failedOutbound24h: 2, lastSentAt: null })).status,
    ).toBe('OK');
  });
});

describe('ai check', () => {
  const turns = (...failed: boolean[]): { failed: boolean }[] =>
    failed.map((f) => ({ failed: f }));
  it('IDLE, OK, WARN, FAIL', () => {
    expect(aiStatus([]).status).toBe('IDLE');
    expect(aiStatus(turns(false, false, false, false)).status).toBe('OK');
    expect(aiStatus(turns(true, ...Array<boolean>(9).fill(false))).status).toBe(
      'WARN',
    );
    expect(aiStatus(turns(true, true, true, false)).status).toBe('FAIL');
    expect(aiStatus(turns(true, false, true, false)).status).toBe('FAIL');
    expect(aiStatus(turns(true, false, true)).status).toBe('WARN');
  });
});

describe('knowledge check', () => {
  const k = (
    over: Partial<Parameters<typeof knowledgeStatus>[0]>,
  ): ReturnType<typeof knowledgeStatus> =>
    knowledgeStatus({
      readyDocuments: 2,
      searches: 10,
      unavailable: 0,
      notFound: 0,
      ...over,
    });
  it('FAIL without documents or when searches are unavailable, WARN when mostly empty, IDLE, OK', () => {
    expect(k({ readyDocuments: 0 }).code).toBe('NO_DOCUMENTS');
    expect(k({ unavailable: 5 }).status).toBe('FAIL');
    expect(k({ notFound: 6 }).status).toBe('WARN');
    expect(k({ notFound: 5 }).status).toBe('OK');
    expect(k({ searches: 0 }).status).toBe('IDLE');
  });
});

describe('handover check', () => {
  it('IDLE, OK, WARN above half', () => {
    expect(handoverStatus(0, 0).status).toBe('IDLE');
    expect(handoverStatus(10, 5).status).toBe('OK');
    expect(handoverStatus(10, 6).status).toBe('WARN');
  });
});

describe('cost check', () => {
  it('OK without a budget, WARN at 80 %, FAIL at 100 %', () => {
    expect(costStatus(5, undefined).code).toBe('NO_BUDGET');
    expect(costStatus(79, 100).status).toBe('OK');
    expect(costStatus(80, 100).status).toBe('WARN');
    expect(costStatus(100, 100).status).toBe('FAIL');
  });
});

describe('learning check', () => {
  const iso = (d: Date): string => d.toISOString();
  it('FAILED keeps the stored code', () => {
    expect(
      learningStatus({ status: 'FAILED', error: 'META_rate_limited' }, now),
    ).toEqual({ status: 'FAIL', code: 'META_rate_limited' });
  });
  it('RUNNING and QUEUED are OK until 30 minutes, then STALLED', () => {
    expect(
      learningStatus(
        { status: 'RUNNING', startedAt: iso(ago(10 * 60_000)) },
        now,
      ),
    ).toEqual({ status: 'OK', code: 'RUNNING' });
    expect(
      learningStatus(
        { status: 'RUNNING', startedAt: iso(ago(31 * 60_000)) },
        now,
      ).code,
    ).toBe('STALLED');
    expect(
      learningStatus(
        { status: 'QUEUED', requestedAt: iso(ago(31 * 60_000)) },
        now,
      ).status,
    ).toBe('FAIL');
  });
  it('DONE with zero suggestions says why', () => {
    const done = (extra: object): string =>
      learningStatus({ status: 'DONE', suggestions: 0, ...extra }, now).code;
    expect(done({ conversations: 0, pairs: 0 })).toBe('NO_CONVERSATIONS');
    expect(done({ conversations: 5, pairs: 0 })).toBe('NO_STAFF_ANSWERS');
    expect(done({ conversations: 5, pairs: 7 })).toBe('NO_REPEATED_QUESTIONS');
    expect(done({ conversations: 5 })).toBe('UNKNOWN_REASON');
    expect(
      learningStatus({ status: 'DONE', suggestions: 3, conversations: 5 }, now)
        .code,
    ).toBe('DONE');
  });
});

describe('scan pairs', () => {
  it('counts customer messages answered directly by staff', () => {
    const m = (
      from: 'customer' | 'staff',
    ): { from: 'customer' | 'staff'; text: string } => ({ from, text: 'x' });
    expect(
      countPairs([
        { messages: [m('customer'), m('staff'), m('customer')] },
        { messages: [m('customer'), m('customer')] },
        { messages: [m('customer'), m('staff'), m('customer'), m('staff')] },
      ]),
    ).toBe(3);
  });
});
