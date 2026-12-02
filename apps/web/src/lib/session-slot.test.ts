import { afterEach, describe, expect, it } from 'vitest';
import { csrfCookieFor, currentSlot, rememberSlot } from './session-slot';

describe('session slot of a tab', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('defaults to 0, then follows the last slot, then the tab slot', () => {
    expect(currentSlot()).toBe(0);
    localStorage.setItem('ac_last_slot', '3');
    expect(currentSlot()).toBe(3);
    sessionStorage.setItem('ac_slot', '1');
    expect(currentSlot()).toBe(1);
  });

  it('rememberSlot writes both and ignores invalid values', () => {
    rememberSlot(4);
    expect(sessionStorage.getItem('ac_slot')).toBe('4');
    expect(localStorage.getItem('ac_last_slot')).toBe('4');
    rememberSlot(5);
    rememberSlot('2');
    rememberSlot(undefined);
    expect(currentSlot()).toBe(4);
  });

  it('ignores a corrupt stored value', () => {
    sessionStorage.setItem('ac_slot', '9');
    expect(currentSlot()).toBe(0);
  });

  it('names the CSRF cookie like the API', () => {
    expect(csrfCookieFor(0)).toBe('ac_csrf');
    expect(csrfCookieFor(3)).toBe('ac_csrf_3');
  });
});
