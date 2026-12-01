import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceSessionChange, onSessionChange } from './session-sync';

describe('session sync between tabs (owner 2026-12-01)', () => {
  afterEach(() => localStorage.clear());

  it('tells other tabs about a sign-in, and only for its own key', () => {
    const listener = vi.fn();
    const stop = onSessionChange(listener);
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'ac_locale', newValue: 'ru' }),
    );
    expect(listener).not.toHaveBeenCalled();
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'ac_session_changed', newValue: '1' }),
    );
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'ac_session_changed', newValue: '2' }),
    );
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('writes a new value on every sign-in so the event always fires', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1).mockReturnValueOnce(2);
    announceSessionChange();
    expect(localStorage.getItem('ac_session_changed')).toBe('1');
    announceSessionChange();
    expect(localStorage.getItem('ac_session_changed')).toBe('2');
  });
});
