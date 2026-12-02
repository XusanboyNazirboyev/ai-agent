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
3. Instagram/Facebook importer after consent; connect flow.
4. Weekly job over local conversations and the tenant switch.
5. Web UI (Knowledge page, consent dialog, i18n uz/ru/en, What's new).
