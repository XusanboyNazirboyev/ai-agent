import { describe, expect, it } from 'vitest';
import {
  csrfCookieName,
  parseSlot,
  pickSlot,
  sessionCookieName,
  type SlotRequest,
} from './session-slot.js';

const req = (
  headers: Record<string, string> = {},
  query?: Record<string, unknown>,
): SlotRequest => ({ headers, query });

describe('session slots', () => {
  it('keeps the legacy names for slot 0', () => {
    expect(sessionCookieName(0)).toBe('ac_session');
    expect(csrfCookieName(0)).toBe('ac_csrf');
    expect(sessionCookieName(2)).toBe('ac_session_2');
    expect(csrfCookieName(4)).toBe('ac_csrf_4');
  });

  it('defaults to 0, reads header then query, refuses anything else', () => {
    expect(parseSlot(req())).toBe(0);
    expect(parseSlot(req({ 'x-session-slot': '3' }))).toBe(3);
    expect(parseSlot(req({}, { slot: '1' }))).toBe(1);
    expect(parseSlot(req({ 'x-session-slot': '2' }, { slot: '1' }))).toBe(2);
    for (const bad of ['5', '-1', '01', 'a', '', '1 ']) {
      expect(parseSlot(req({ 'x-session-slot': bad }))).toBeUndefined();
      expect(parseSlot(req({}, { slot: bad }))).toBeUndefined();
    }
    expect(parseSlot(req({}, { slot: ['1'] }))).toBeUndefined();
  });

  it('picks the tab slot, the operator slot, the first free slot, or refuses', async () => {
    const owner = (
      token: string,
    ): Promise<{ operatorId: string } | undefined> =>
      Promise.resolve(
        token.startsWith('t') ? { operatorId: `op${token}` } : undefined,
      );
    const cookies = (n: number[]): string =>
      n
        .map((i) => `${sessionCookieName(i)}=t${i}xxxxxxxxxxxxxxxxxxxxxxxx`)
        .join('; ');
    const resolveBy = (
      token: string,
    ): Promise<{ operatorId: string } | undefined> => owner(token.slice(0, 2));
    const r = (n: number[], h: Record<string, string> = {}): SlotRequest =>
      req({ cookie: cookies(n), ...h });
    expect(await pickSlot(req(), 'new', resolveBy)).toBe(0);
    expect(await pickSlot(r([0]), 'new', resolveBy)).toBe(1);
    expect(await pickSlot(r([0, 1]), 'opt0', resolveBy)).toBe(0);
    expect(await pickSlot(r([0, 1]), 'opt1', resolveBy)).toBe(1);
    // the tab's own slot is taken by another operator: first free slot
    expect(
      await pickSlot(r([0, 1], { 'x-session-slot': '0' }), 'new', resolveBy),
    ).toBe(2);
    expect(
      await pickSlot(r([0], { 'x-session-slot': '3' }), 'new', resolveBy),
    ).toBe(3);
    await expect(
      pickSlot(r([0, 1, 2, 3, 4]), 'new', resolveBy),
    ).rejects.toMatchObject({
      status: 409,
    });
  });
});
