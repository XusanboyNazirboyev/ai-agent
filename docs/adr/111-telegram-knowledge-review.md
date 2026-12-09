# ADR 111: Telegram review of knowledge suggestions (C1)

Status: accepted (knowledge-operations step C1, 2026-12-10). Builds on ADR 104 (suggestions) and ADR 110 (personal link). Adding knowledge from free text and notifications are C2 and D.

## Decision
- **Router.** In a private chat with the tenant's own bot, `TelegramKnowledgeRouter` claims only: `/help`, `/pending` (also `/cmd@bot`), callbacks with the `k1:` prefix, and the one message that answers an Edit prompt. Everything else, including a linked owner chatting normally, stays customer intake. It runs after operator-group routing and the ADR 110 link, before the old "callbacks are ignored" line.
- **Identity.** Never from text or callback data. Each action re-loads `Operator` by route tenant + `telegramUserId` and requires `isActive` and role OWNER/ADMIN. A known operator without that (OPERATOR, VIEWER, demoted, deactivated) is told "owner or admin only" and nothing changes; an unknown sender's command is customer intake, an unknown sender's `k1:` callback is answered and ignored.
- **Callbacks.** `k1:a|e|d:<suggestion uuid>` (41 bytes) and `k1:p:<page>`; strict parser in `knowledge-callbacks.ts` (limit 64 bytes). The id is a pointer: tenant, PENDING status and role are checked at the write.
- **Shared decisions.** The controller's approve, dismiss and edit moved to `SuggestionDecisions` (webinbox) and return result codes; the web controller maps them to the same HTTP errors as before. Each transition is one conditional `updateMany` on PENDING, tenant-scoped, so a repeated callback or redelivered update never approves twice. Approve still claims, then `FaqWriter.save`, and rolls back to PENDING on failure. A row without an answer (hard fact) cannot be approved; the card says "write your own".
- **`/pending`.** Five cards per page (evidence desc, newest, id), then a "Page n/m" message with Previous/Next. A card has question, answer, language, evidence count and source; no transcript, no customer data. Buttons Approve (only when an answer exists), Edit, Dismiss.
- **Edit.** The bot sends a ForceReply prompt. The operator's next private message (10-minute, in-memory, at most 500 entries) becomes the answer under the web edit rules (whitespace collapsed, at most 600 characters, clears `hasHardFact`), and the card is shown again. The answered message id is remembered, so a redelivered update is not treated as customer text. Limit: the state lives in one API process; a multi-instance deploy needs it in Redis or the database.
- **Audit.** `knowledge.suggestion_approved|dismissed|edited` (existing, actor = the operator), `knowledge.faq_created`; ids only, never answer text. Router failures log an error name only.
- **Languages.** uz-Latn, ru, en by Telegram `language_code` (callbacks now carry it too); English otherwise.

## Not verified
Real Telegram rendering of ForceReply and inline buttons (tests use raw updates and a recording bot): check on staging with the owner.
