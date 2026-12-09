# ADR 110: Personal Telegram identity link for OWNER and ADMIN

Status: accepted (knowledge-operations step B, 2026-12-10). Builds on ADR 036 (operator group), ADR 047 (team), ADR 104 (suggestions).

## Context
Steps C and D (Telegram knowledge management and proposal notifications) must trust a private-chat Telegram user as a specific OWNER or ADMIN of one tenant. Today `Operator.telegramUserId` (unique per tenant) is only matched in the shared operator group, and nothing in the product sets it for the owner. A Telegram username, display name, callback payload or chat id typed by a user is never authority.

## Decision
- **Challenge.** An OWNER or ADMIN web session calls `POST /api/v1/team/operators/:id/telegram-link`. The target must be an active OWNER or ADMIN of the same tenant: the caller themselves, or (OWNER callers only) another one. An ADMIN cannot create a challenge for someone else, because the person holding the code would then act as that operator (an ADMIN could take over an OWNER's identity).
- **Code.** 32 random bytes, base64url (43 chars, so it can never be mistaken for the 48-char operator-group code). Stored only as a SHA-256 hash in `operator_telegram_links` (tenant_id, operator_id, optional channel_account_id, code_hash unique, expires_at, used_at, revoked_at, created_by_operator_id). Expiry 10 minutes, single use. A new challenge revokes the person's open ones. Migration `20261211090000_operator_telegram_links`: additive, RLS with the four ADR 050 policies, composite foreign keys to operators and channel accounts.
- **Delivery.** The response is `{ code, expiresAt, botUsername, url }`. `url` is `https://t.me/<bot>?start=<code>` when the tenant's oldest ACTIVE Telegram account has a `@username` as display name (the same source the operator-group link uses), and the challenge is then bound to that account. Otherwise `url` is null and the UI shows the `/start <code>` message to send to the bot. The code is shown once.
- **Consumption.** In the Telegram webhook, after secret check and operator-group routing, a private-chat `/start <code>` is looked up by hash inside the tenant of the routed bot account (tenant and account come from the webhook route only). One transaction checks the operator is still an active OWNER/ADMIN, refuses a Telegram id already held by another operator of the tenant, claims the challenge with a conditional `updateMany` (unused, not revoked, not expired), then sets `telegramUserId` to the update's `from.id` (which must equal the private chat id). The unique index race maps to a refusal. A code from another tenant is not visible (RLS plus tenant filter) and a challenge bound to another bot of the tenant is refused.
- **Fall through.** When no challenge in this tenant has the code, the message stays ordinary customer intake, exactly as before (a `/start` with any other payload is unchanged). A matching challenge that is expired, used, from the wrong bot or duplicate is answered and never becomes a customer message.
- **Reply.** One short message in uz, ru or en by Telegram `language_code` (English otherwise); operators have no stored UI language.
- **Unlink.** `DELETE /api/v1/team/operators/:id/telegram`: OWNER or ADMIN, yourself or any member (an ADMIN cannot unlink an OWNER). Clears the id and revokes open challenges.
- **Audit.** `team.telegram_link_created`, `team.telegram_linked`, `team.telegram_link_refused` (reason code only), `team.telegram_unlinked`. Codes, tokens and Telegram ids are never written to audit or logs.
- **Signup.** `signup.service.ts` now stores the Telegram id it already verified (from the platform bot update) on the OWNER it creates. Safe: the id comes from the verified update, and the tenant and operator are brand new, so the per-tenant unique index cannot clash.
- **Web.** Team page: "Link Telegram", linked badge, unlink, strings in uz-Latn, ru, en.

## Consequences
- Step C may treat a private-chat sender as operator X only when `Operator.telegramUserId = from.id`, the operator is active and holds OWNER/ADMIN at action time (re-check every action).
- A pre-existing `telegramUserId` on an operator (group handling) is replaced when that person links; unlinking also removes group-reply identity for that person.
- Residual risk: the code is a bearer secret for 10 minutes (as a password reset link is); whoever opens the link first with Telegram becomes that operator's identity. Owner hands it only to the person.
- Not verified here: real Telegram deep-link delivery of `?start=` (test uses raw updates); to be checked on staging with the owner.
