/**
 * One browser holds one sign-in cookie, so signing in as someone else in
 * one tab silently changes who every other tab acts as (owner 2026-12-01:
 * an owner tab kept the owner's menus while the server saw the operator).
 * A sign-in or sign-out writes this key; the other tabs see the `storage`
 * event (never fired in the tab that wrote it) and reload as the new user.
 */
const KEY = 'ac_session_changed';

export function announceSessionChange(): void {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked: the other tabs notice at their next request instead.
  }
}

export function onSessionChange(listener: () => void): () => void {
  const handler = (event: StorageEvent): void => {
    if (event.key === KEY) listener();
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
