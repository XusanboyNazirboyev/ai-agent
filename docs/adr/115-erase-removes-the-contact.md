# ADR 115 — Erasing a contact deletes it

Status: accepted (owner, 2026-12-14). Replaces the "redact and keep the rows" part of ADR 049 decision 4 and of its 2026-11-11 amendment, and the "invisible shell" of ADR 062 decision 6.

## Context
The owner erased a person and still saw the conversation in the inbox ("[erased]" messages, a lead score). Asked: after the chats, the contact goes too.

## Decision
Erasing a contact (per contact, per person, or with a hand-added lead) deletes, in one transaction: the contact, its conversations (messages, handovers, notes and the rest cascade), leads, appointments, bookings, quotes and call recordings. The audit event stays (ids and counts only). The person row stays anonymised and hidden, because merge history points at it. Contacts that were only redacted before are removed by the retention scan.

## Consequences
- Not reversible. An erased customer's appointments leave the staff calendar.
- Lead counts, including this month's plan count, drop, as with "Delete for good" (ADR 062).
- LLM usage records keep the old conversation id (billing, no personal data). A CRM copy, provider logs and backups are not touched.
- A second erase call answers 404.
