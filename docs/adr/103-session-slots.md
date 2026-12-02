# ADR 103: Several tenant accounts in one browser (session slots)

Status: implemented on 2026-12-02 (API 9b963588, web 518a956c).

## Context

Owner 2026-12-02: like Gmail, one browser must hold several signed-in
accounts, and each tab keeps its own. Before this, one browser held one
sign-in (2026-12-01): signing in as someone else in a second tab moved the
first tab to the new person.

## Decision

- Five slots, 0-4. Slot 0 keeps the legacy cookie names `ac_session` /
  `ac_csrf`; slot n uses `ac_session_n` / `ac_csrf_n`.
- A tab names its slot with the `x-session-slot` header on every tenant API
  call, or `?slot=` where headers are impossible (EventSource / SSE). Absent
  means 0; a malformed value is 401.
- The web keeps the tab's slot in `sessionStorage` (`ac_slot`, per tab) and
  the last used slot in `localStorage` (`ac_last_slot`). A new tab, or a tab
  whose sessionStorage is empty, uses the last-used slot.
- `pickSlot` on sign-in: the tab's slot if it is free or already holds the
  same operator; else the slot already holding that operator; else the first
  free slot; 409 `TOO_MANY_ACCOUNTS` when all five hold other accounts.
- Logout ends only the tab's slot (cookies of that slot cleared) and is
  announced through `localStorage` with its slot: tabs on that slot go to
  /login, tabs on other slots stay.
- The platform console is unchanged: one session, own cookies.

## Security

- The session token stays HttpOnly; the slot number is not a credential and
  grants nothing without the matching cookie.
- Cookies stay SameSite=Strict; CSRF is checked per slot (cookie of the slot
  against the `x-csrf-token` header).
- A bad slot value is 401, never a fallback to another slot.

## Not done

- "Sign out of all accounts" in one click.
- Slot numbers in URLs (`/u/n`).
- Several accounts in the console.
