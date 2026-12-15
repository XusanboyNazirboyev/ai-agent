# ADR 104: Learn from chats through owner-reviewed FAQ suggestions

Status: accepted (owner, 2026-12-02). Builds ADR 063 step S3.

## Context
Owner, 2026-12-02: "instagram ulaganda chatdagi yozishmalarni o'qishi kerak, tahlil qilib savollar to'plashi kerak, undan keyin mijozlarga shunga qarab moslashishi kerak".
The agent must adapt to what customers really ask and what staff really answer, without learning facts on its own (D1, D5, D16).

## Decisions (owner)
- Review is required: learned items are PENDING suggestions; only an owner/admin approval turns one into an ordinary FAQ document used by `knowledge_search`.
- Consent is asked once when Instagram/Facebook is connected; the scan then runs automatically.
- Import reads the last 200 conversations, at most 20 messages each (Meta limit).
- A weekly job learns from local conversations of all channels where an operator answered after a handover. On by default, switchable off per tenant (`tenant.config.learning.weekly`, default true; JSON, no migration).
- Dismissed suggestions are kept 90 days (so they are not suggested again), then deleted.

## Amendment 2026-12-15: consent from the weekly switch
Consent could only be given on an Instagram/Facebook account card, so the weekly job never ran for Telegram-only tenants while the switch looked on. The switch now shows off until consent exists; switching it on asks for consent (`PATCH .../weekly {weekly: true, confirmProviderMayReadText: true}`, audited as `knowledge.learning_consent_granted`).

## Verified provider facts (read 2026-12-02)
- Instagram Conversations API lists conversations and their messages; a conversation returns the 20 most recent messages. https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/conversations-api
- Messenger Conversations API, same limit. https://developers.facebook.com/docs/messenger-platform/conversations
- The Telegram Bot API has no history endpoint: Telegram learns only from local conversations (weekly job).
- Unverified: pagination cursors and rate limits for 200 conversations, required permission names for the Instagram Login token, and whether older conversations stay readable. Confirm before step 3.

## Data model
Table `faq_suggestions` (migration 20261209090000, RLS like other tenant tables): tenant_id, optional channel_account_id (composite FK), source (IMPORT_INSTAGRAM | IMPORT_FACEBOOK | CONVERSATIONS), question (200), answer (600, nullable), language, evidence_count, has_hard_fact, status (PENDING | APPROVED | DISMISSED), faq_document_id, question_key (same normalisation as knowledge-gaps `groupGaps`), timestamps. Partial unique index (tenant_id, question_key) WHERE status = 'PENDING'.

## Pipeline
1. Collect customer question + staff answer pairs (import or local conversations); customer and staff text is untrusted data.
2. An LLM (cheap tier) clusters frequent questions and writes a short question and answer.
3. Code checks the answer: any price, date, seat count, discount or promise blanks the answer and sets `has_hard_fact` (D1/D5); the owner must write the answer.
4. Upsert by question_key: an existing PENDING row only gains evidence_count.
5. Owner reviews in the Knowledge page: edit, approve, approve all (rows with an answer), dismiss. Approval writes the FAQ through `FaqWriter` (same path as the FAQ endpoint, audited).

## Risks
- Private customer text goes to the LLM provider: consent at connect, strip contact data before sending (to implement in step 2).
- Staff answers can be wrong or stale: hence review; approve-all only skips blanked answers.
- Prompt injection in customer text: output is only a suggestion with limits, never executed.

## Steps
1. Schema, `FaqWriter`, suggestions endpoints with tests (done).
2. Extraction service: LLM clustering, hard-fact blanking, dedupe, 90-day cleanup.
3. Instagram/Facebook importer after consent; connect flow (done, see below).
4. Weekly job over local conversations and the tenant switch (done, see below).
5. Web UI (Knowledge page, consent dialog, i18n uz/ru/en, What's new).

## Step 3: importer (implemented 2026-12-02)
- Code: `apps/api/src/learning/` (scanner, BullMQ queue `agentcore-chat-learning`, consent/status in `tenant.config.learning`: `consentAt`, `consentBy`, `scans[channelAccountId]` = status, counts, error code), Graph reads `listConversations` / `conversationMessages` in `instagram-graph.ts`, endpoints `POST /api/v1/knowledge/suggestions/scan` and `GET .../scan-status`.
- Consent: `POST scan` with `confirmProviderMayReadText: true` stores consent once (audited `knowledge.learning_consent_granted`); later scans omit it. Without consent the endpoint answers 403 `CONSENT_REQUIRED` and nothing is read. After consent, a successful Instagram/Facebook connect enqueues the scan itself (`onConnected`).
- Gate before any read: consent AND (LLM provider in `LLM_TRUSTED_PROVIDERS`, or test account, or `LLM_ALLOW_REAL_CUSTOMER_DATA`); otherwise the scan records `DATA_PROTECTION`.
- Limits: 200 most recent conversations, 20 messages each; the LLM runs on the cheap tier through `tenantStructured` (tenant ledger and budget). Re-scan merges evidence (`evidence_count +=`); APPROVED and DISMISSED questions are skipped.
- Verified in the docs (read 2026-12-02): `GET /<IG_ID|me>/conversations?platform=instagram` (graph.instagram.com, Instagram User token, `instagram_business_basic` + `instagram_business_manage_messages`); `GET /<PAGE_ID>/conversations?platform=messenger` (Page token); `GET /<CONVERSATION_ID>?fields=messages` returns message `id` + `created_time`; `GET /<MESSAGE_ID>?fields=id,created_time,from,to,message`; details only for the 20 most recent, older ones answer a "message deleted" error.
- Unverified (not on those pages): `paging.next` for these endpoints (followed only on the same host; Graph API convention); the error code of the "deleted" answer (any `rejected` error skips that message, token/permission/rate/temporary errors fail the scan, retryable ones are retried by BullMQ); ordering of the message list (code sorts by `created_time` and keeps the last 20); rate limits (one request per message, up to ~4,200 calls per scan); whether a Unified-login system-user token may read conversations (that credential is refused with `UNSUPPORTED_CREDENTIAL`); Messenger token permissions list (`pages_messaging` etc.) beyond what the page states.
- Shortcut: status is a read-modify-write of the tenant JSON without a lock.

### Step 3 review notes (2026-12-02)

- Unified-login tokens (every "Continue with Instagram" connection) read from `graph.facebook.com/{ig-user-id}/conversations`, as Meta's "Migrate to the Instagram API with Unified Login" table states (read 2026-12-02); `platform=instagram` on that host is unverified until a live staging scan.
- Module split: `ChatLearningModule` (consent, requests, status, queue producer) is imported by WebInbox and must not import the agent; `ChatLearningWorkerModule` (scanner + BullMQ worker) imports AgentModule and is registered in AppModule. The first wiring closed a cycle (WebInbox -> learning -> Agent -> Actions -> Handover -> WebInbox) that only `app.startup.integration.spec.ts` caught.

## Step 4: weekly learning (implemented 2026-12-02)
- Owner decisions: weekly learning is ON by default and switchable; DISMISSED suggestions are kept 90 days.
- `WeeklyLearning` + `WeeklyLearningScheduler` (`learning/weekly-learning.ts`, registered in `ChatLearningWorkerModule`, not in `ChatLearningModule`): an in-process `setInterval` tick every 6 hours (same pattern as `HandoverRuntime`); a tenant is processed at most once per 7 days (`tenant.config.learning.lastWeeklyAt`, set only after a successful run, so an LLM outage is retried next tick).
- Input: conversations with a Handover row and an `OPERATOR` message in the last 7 days (all channels), at most 200, last 20 messages each, only CUSTOMER (customer) and OPERATOR (staff) authors; BOT/SYSTEM lines are excluded. Gate as the import: consent AND (trusted provider, or the channel account is a test account, or `LLM_ALLOW_REAL_CUSTOMER_DATA`). Skipped when `learning.weekly === false`.
- Storage: shared `storeSuggestions` (also used by the importer), source `CONVERSATIONS`, `channelAccountId` null.
- Cleanup: every tick deletes the tenant's DISMISSED suggestions with `decided_at` older than 90 days (the retention job is per conversation data, so it is not reused).
- Setting: `PATCH /api/v1/knowledge/suggestions/weekly {weekly: boolean}` (OWNER/ADMIN, audit `knowledge.weekly_learning_changed`); `scan-status` returns `weekly`.
- Shortcut: one API instance assumed (two instances could both run a tenant in the same tick; merge is idempotent but spends LLM calls).

## Step 5: web (implemented 2026-12-02)

- `apps/web/src/components/learn-from-chats.tsx`: `SuggestionsPanel` (a Suggestions tab in /agent/knowledge, OWNER/ADMIN only) and `LearnFromChats` (on the Instagram and Facebook account cards). Consent is a one-time dialog; the first scan sends `confirmProviderMayReadText: true`, later scans do not. Status polls every 4 s only while a scan is queued or running.
- Scan errors are shown by code (NO_CONSENT, DATA_PROTECTION, NOT_CONFIGURED, LLM_UNAVAILABLE, META_*, other); API error codes NOT_PENDING, DUPLICATE, ANSWER_REQUIRED, CONSENT_REQUIRED have their own `errors.*` strings.

