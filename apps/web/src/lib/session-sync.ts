/**
 * Several accounts share one browser, one per slot (owner 2026-12-02). A
 * sign-in changes nothing in other tabs. A logout is announced with its slot
 * (`storage` events never fire in the writing tab): tabs on that same slot
 * lose their session and go to the sign-in page; tabs on other slots stay.
 */
const KEY = 'ac_session_logout';

export function announceLogout(slot: number): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ slot, at: Date.now() }));
  } catch {
    // Storage blocked: the other tabs notice at their next request instead.
  }
}

export function onLogout(slot: () => number, listener: () => void): () => void {
  const handler = (event: StorageEvent): void => {
    if (event.key !== KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as { slot?: unknown };
      if (parsed.slot === slot()) listener();
    } catch {
      // A malformed value is ignored.
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
