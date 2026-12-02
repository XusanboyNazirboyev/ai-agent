import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceLogout, onLogout } from './session-sync';

const fire = (value: string, key = 'ac_session_logout'): void => {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
};

describe('logout sync between tabs (owner 2026-12-02)', () => {
  afterEach(() => localStorage.clear());

  it('reacts only to a logout of its own slot', () => {
    const listener = vi.fn();
    const stop = onLogout(() => 1, listener);
    fire('{"slot":2,"at":1}');
    fire('{"slot":1,"at":2}', 'ac_locale');
    fire('not json');
    expect(listener).not.toHaveBeenCalled();
    fire('{"slot":1,"at":3}');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    fire('{"slot":1,"at":4}');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('announces the slot', () => {
    announceLogout(3);
    expect(JSON.parse(localStorage.getItem('ac_session_logout')!).slot).toBe(3);
  });
});
