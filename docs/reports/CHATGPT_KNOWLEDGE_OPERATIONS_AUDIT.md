# AgentCore Knowledge Operations — implementation audit

**Audit date:** 2026-12-09  
**Inspected base:** `feat/production-pilot` at `4f2eb964547e3a81c091e3ba7b1f006caac3ce87`  
**Work branch:** `chatgpt/knowledge-operations-safety`  
**Scope:** Repository-backed architecture inspection for Telegram knowledge intake, Instagram conversation learning, and operator-assisted answers.

## Executive summary

The repository already contains meaningful pieces of the requested functionality. The implementation should extend these existing services rather than introduce a second Knowledge Base, Telegram bot, or handover subsystem.

Confirmed existing capabilities:

- Instagram/Facebook conversation learning with an explicit owner consent gate.
- FAQ extraction that removes email/phone data, treats conversation text as untrusted, accepts only staff-written answer text, and blanks detected hard-fact answers.
- Tenant-scoped pending FAQ suggestions, with duplicate question merging and APPROVED/DISMISSED suppression.
- Owner/admin web-inbox APIs to scan, list, edit, approve, approve-all, and dismiss suggestions.
- Existing KnowledgeService/FaqWriter publication into the tenant's Knowledge Base.
- Human handover domain service, Telegram operator-group notifications, Telegram operator identity matching, and operator replies persisted through the outbound outbox.
- Telegram Business account linking and message ingestion.

The requested end-to-end workflow is therefore partly present, but Telegram-based knowledge administration and the connection between operator replies and reusable knowledge need additional implementation and verification.

## Inspected implementation

### 1. Instagram conversation learning

Relevant files:

- `apps/api/src/learning/chat-learning.service.ts`
- `apps/api/src/learning/chat-learning.scanner.ts`
- `apps/api/src/learning/chat-learning.worker.ts`
- `apps/api/src/learning/faq-suggestion-store.ts`
- `apps/api/src/core/knowledge/faq-extractor.ts`
- `apps/api/src/core/knowledge/faq-extractor.spec.ts`
- `apps/api/src/webinbox/knowledge-suggestions.controller.ts`
- `apps/api/src/webinbox/knowledge-suggestions.integration.spec.ts`
- `apps/api/src/learning/chat-learning.integration.spec.ts`

Confirmed behavior:

- Scan requests are limited to the tenant's Instagram/Facebook channel accounts.
- Conversation reading requires stored owner consent.
- A data-protection gate checks trusted providers, test accounts, or the explicit real-customer-data setting.
- Scans are queued and processed under tenant context.
- The scanner caps collection at 200 conversations.
- The extractor removes email addresses and phone numbers before sending transcript text to the model.
- Customer text is explicitly treated as untrusted input, not instructions.
- Only answers found in staff-authored transcript lines may be retained.
- Price/date/discount/availability-like hard facts are flagged; their answer is blanked.
- Suggestions are stored as PENDING, not directly published.
- Existing OWNER/ADMIN web APIs support editing and approval.
- Approval uses the existing FaqWriter and KnowledgeService; it does not create a second KB.

Observed limitation:

- The examined flow exposes approval through the authenticated web inbox. No verified Telegram message/command path was found in the inspected Telegram Business and operator-group handlers to create, edit, approve, or reject Knowledge Base suggestions.

### 2. Knowledge suggestion persistence

Relevant files:

- `apps/api/src/learning/faq-suggestion-store.ts`
- `apps/api/src/webinbox/knowledge-suggestions.controller.ts`
- `apps/api/src/webinbox/faq-writer.service.ts`
- Prisma model `FaqSuggestion` in `apps/api/prisma/schema.prisma`

Existing behavior:

- Question keys are normalized through `questionKey`.
- APPROVED and DISMISSED suggestions are not reopened by subsequent scans.
- A matching PENDING suggestion receives additional evidence.
- Approval claims the pending row, writes through FaqWriter, and reverts the claim if publication fails.
- Publishing records an audit event.

Issue found and fixed in this branch:

- When a PENDING suggestion already had a non-hard-fact answer, later duplicate evidence marked as a hard fact only set `hasHardFact=true`; the old answer remained on the pending suggestion.
- New suggestions also copied `c.answer` even when `c.hasHardFact` was true.
- This could leave an unsafe answer visible to a reviewer and available for approval after an earlier safe observation.
- The branch now clears the answer whenever hard-fact evidence is observed and never stores an answer for a newly created hard-fact suggestion.

The change is deliberately conservative: a later hard-fact observation invalidates the previous answer; it does not attempt to infer or rewrite a verified price, date, discount, or availability statement.

### 3. Human handover and operator replies

Relevant files:

- `apps/api/src/handover/handover.service.ts`
- `apps/api/src/handover/operator-update.handler.ts`
- `apps/api/src/handover/operator-notifier.ts`
- `apps/api/src/handover/handover-notification.service.ts`
- `apps/api/src/handover/handover.integration.spec.ts`
- `apps/api/src/channels/telegram/telegram-business.service.ts`

Confirmed behavior:

- `HandoverService.operatorByTelegram` maps an active tenant operator to a Telegram user ID.
- Handover commands are tenant-scoped and check active operator roles.
- Conversation locking, state/version checks, idempotency keys, and audit events protect operator actions.
- Telegram operator-group updates support callback actions and replies threaded under a handover card.
- An operator reply is persisted as an outbound message and an outbox event.
- Telegram Business inbound messages are normalized and passed into the existing Telegram webhook intake.

Important verification item:

- The inspected operator reply code emits an outbox event with type `telegram.send`. Before reusing this path for Instagram or other channels, trace the actual outbox dispatcher and prove that it routes by the conversation's channel account correctly. Do not assume cross-channel support from the handover domain service alone.
- Also verify delivery-state transitions: a request must not be considered successfully answered until the provider send is confirmed.

### 4. Telegram identity and business linking

Relevant files:

- `apps/api/src/channels/telegram/telegram-business.service.ts`
- `apps/api/src/channels/telegram/telegram-business.ts`
- `apps/api/src/channels/telegram/telegram-management.ts`
- `apps/api/src/handover/operator-update.handler.ts`
- `apps/api/src/handover/handover.service.ts`

Confirmed behavior:

- Telegram Business linking uses a time-limited signed link and a tenant association.
- Incoming Telegram Business messages resolve the connection to a channel account and tenant.
- Operator-group actions are constrained to the configured operator chat and active tenant operator Telegram identity.

Not established:

- A safe natural-language knowledge-management command handler for the business-owner Telegram chat.
- A Telegram proposal approval callback flow for FAQ suggestions.
- A tested identity/linking contract that permits business-owner knowledge changes without overloading the customer-facing Telegram channel.

Do not use a Telegram username, display name, callback payload, or an unverified chat ID as authorization. Reuse the existing operator identity and tenant membership model, then authorize each action server-side.

## Required next implementation

1. Add a Telegram knowledge-management surface to an existing authenticated management/operator bot path; do not add a separate bot unless the current platform architecture requires it.
2. Support natural-language draft creation, proposal preview, approve/edit/reject, and audit logging.
3. Send Instagram learning proposals to an authorized Telegram management chat with evidence counts and safe excerpts; never auto-publish them.
4. Add pagination/batching and idempotent callback processing.
5. Trace operator outbound dispatch. Implement/verify correct original-channel delivery for Telegram and Instagram before claiming it works cross-channel.
6. After an operator reply, optionally create a PENDING FAQ suggestion only when the answer is reusable. Customer-specific messages, hard facts, PII, contracts and temporary offers must not be auto-published.
7. Ensure every action is tenant-scoped and OWNER/ADMIN/explicitly authorized role protected.
8. Add integration tests for Telegram authorization, cross-tenant denial, callback replay, suggestion lifecycle, evidence delivery, original-channel dispatch, and delivery failures.

## Tests added in this branch

New unit spec:

- `apps/api/src/learning/faq-suggestion-store.spec.ts`

Coverage authored:

- Later hard-fact evidence clears a previous pending answer.
- A new hard-fact suggestion stores no answer.
- A safe answer fills a pending suggestion that previously had no answer.
- APPROVED and DISMISSED suggestions are not reopened.

These tests were authored but **not executed** in this environment. A local `git clone` failed because the execution environment could not resolve `github.com`. Do not report them as passing until they are run on a checkout.

## Commands for the next local verification

From the repository root:

```bash
pnpm --filter @agentcore/shared build
pnpm --filter @agentcore/api test:unit -- src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api exec eslint src/learning/faq-suggestion-store.ts src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api exec prettier --config ../../packages/config/prettier.json --check src/learning/faq-suggestion-store.ts src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api typecheck
```

Then run the full API unit suite and the relevant learning, Knowledge Suggestions, handover, Telegram, and Instagram integration suites using the repository's documented test database setup. Run E2E for the customer journey and prove real Telegram/Meta behavior separately from mocks.

## Explicit non-claims

- No full Telegram knowledge-management feature has been implemented in this branch.
- No live Instagram-to-Telegram notification path has been verified.
- No operator reply-to-Instagram delivery has been verified.
- No migrations, deployments, credentials, or production configuration were changed.
- No CI result is claimed for this branch.
