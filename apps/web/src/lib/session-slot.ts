/**
 * Gmail-like accounts: each tab names its session slot (0-4) to the API.
 * sessionStorage is per tab (a duplicated tab inherits it); localStorage
 * remembers the last slot for a brand-new tab.
 */
const TAB_KEY = 'ac_slot';
const LAST_KEY = 'ac_last_slot';

function valid(raw: string | null): number | undefined {
  return raw !== null && /^[0-4]$/.test(raw) ? Number(raw) : undefined;
}

export function currentSlot(): number {
  try {
    const tab = valid(sessionStorage.getItem(TAB_KEY));
    if (tab !== undefined) return tab;
  } catch {
    // Storage blocked: fall through to the shared value.
  }
  try {
    return valid(localStorage.getItem(LAST_KEY)) ?? 0;
  } catch {
    return 0;
  }
}

export function rememberSlot(slot: unknown): void {
  if (typeof slot !== 'number' || !Number.isInteger(slot)) return;
  if (valid(String(slot)) === undefined) return;
  try {
    sessionStorage.setItem(TAB_KEY, String(slot));
  } catch {
    // Storage blocked: the tab falls back to slot 0.
  }
  try {
    localStorage.setItem(LAST_KEY, String(slot));
  } catch {
    // As above.
  }
}

/** The CSRF cookie of a slot (matches the API's csrfCookieName). */
export const csrfCookieFor = (slot: number): string =>
  slot === 0 ? 'ac_csrf' : `ac_csrf_${slot}`;
