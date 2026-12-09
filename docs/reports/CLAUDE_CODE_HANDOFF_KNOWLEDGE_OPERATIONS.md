# Claude Code Handoff — ChatGPT Knowledge Operations Branch

**Repository:** XusanboyNazirboyev/ai-agent  
**Start branch:** `chatgpt/knowledge-operations-safety`  
**Base branch at creation:** `feat/production-pilot`  
**Base SHA:** `4f2eb964547e3a81c091e3ba7b1f006caac3ce87`

## Work already authored by ChatGPT

1. `apps/api/src/learning/faq-suggestion-store.ts`
   - Hard-fact evidence now clears any previous pending answer.
   - New hard-fact suggestions are stored with `answer: null`.
   - Safe non-hard-fact answer merging and decided-suggestion suppression remain unchanged.

2. `apps/api/src/learning/faq-suggestion-store.spec.ts`
   - New unit tests for pending-answer invalidation, new hard-fact proposal safety, safe answer merge, and APPROVED/DISMISSED suppression.
   - **These tests have not been run yet.** Do not assume green.

3. `docs/reports/CHATGPT_KNOWLEDGE_OPERATIONS_AUDIT.md`
   - Repository-backed architecture audit and remaining integration scope.

## Mandatory first actions

1. Fetch origin and inspect the current state of `feat/production-pilot`, this branch, and their merge base. The staging branch may have moved since this branch was created.
2. Read `AGENTS.md`, `docs/AGENT_LESSONS.md`, the current top of `docs/PROGRESS.md`, and the audit report above.
3. Inspect the complete diff authored on this branch. Preserve the changes; do not overwrite them while integrating any newer staging commits.
4. Run the focused test and formatting/lint/typecheck commands below. Fix actual failures; never weaken tests to obtain a pass.
5. Update `docs/PROGRESS.md` and the final implementation report with exact verification results.

## Test commands

From repository root (pnpm 10.33.3, Node version per `.nvmrc`):

```bash
pnpm --filter @agentcore/shared build
pnpm --filter @agentcore/api test:unit -- src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api exec eslint src/learning/faq-suggestion-store.ts src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api exec prettier --config ../../packages/config/prettier.json --check src/learning/faq-suggestion-store.ts src/learning/faq-suggestion-store.spec.ts
pnpm --filter @agentcore/api typecheck
```

Then run the full API unit suite and the affected integration suites for learning, FAQ suggestions, handover, Telegram Business, Instagram and relevant E2E flows. Use only the repository's documented `agentcore_test` database setup; never point tests at staging or production.

## Implementation work still required

The audit shows these features already exist in part. Extend them; do not create a second KB, second operator inbox, or duplicate Telegram bot.

### A. Telegram knowledge-management flow

- Add natural-language draft creation through the existing authorized management/owner Telegram path.
- Use the existing `FaqSuggestion` / FAQ writer / KnowledgeService lifecycle.
- Preview proposed question, answer, language, category/source and tenant scope.
- Provide approve/edit/reject/cancel actions.
- Re-check OWNER/ADMIN or explicitly configured knowledge-manager permissions on every callback.
- Persist/verify an authorized Telegram identity link; username/display name/callback payload alone is never authorization.
- Callback replay must be idempotent; all actions tenant-scoped and audited.
- Do not publish any proposal before explicit approval.

### B. Instagram learning notifications

- Reuse `ChatLearningScanner`, `storeSuggestions`, and the existing owner-consent/data-protection gates.
- Notify only the authorized business management chat.
- Include compact proposal summaries and safe evidence references/counts; redact customer PII and avoid copying entire private conversations.
- Support pagination and approval/edit/rejection callbacks without auto-publishing.
- Preserve Meta permission, retention and source-attribution constraints.

### C. Operator reply learning + original-channel delivery

- Reuse `HandoverService` and existing operator-group handler.
- After an operator answer, create a separate PENDING FAQ proposal only when it is genuinely reusable.
- Do not turn customer-specific data, prices/dates/discounts/availability, contractual promises, or private information into approved knowledge. Hard facts must retain the existing guardrail behavior.
- Trace the actual outbox dispatcher and channel-specific sender before changing the operator reply path. Verify Telegram and Instagram delivery separately.
- The request is not resolved merely because the reply was queued. Follow persisted delivery state and handle retry/failure without duplicate sends.
- Keep conversation, handover, message and channel account mapping tied to the same tenant.

### D. Tests required before staging

Add or extend tests for:

- Unauthorized Telegram account cannot create, edit, approve or reject a suggestion.
- Cross-tenant owner/callback cannot access another tenant's suggestion or conversation.
- Duplicate callback delivery creates only one decision/publication.
- Telegram owner command creates a draft, not a published knowledge entry.
- Approve publishes through existing FaqWriter/KnowledgeService and is retrievable.
- Reject never publishes.
- Instagram scan notification is delivered to the correct tenant management chat and redacts PII.
- Imported customer instructions cannot inject system behavior.
- Operator answer creates only a PENDING proposal when safe.
- Operator replies route to the original channel; Instagram and Telegram are tested separately.
- Failed provider delivery does not mark the reply as delivered/resolved.
- Existing learning, handover, Telegram, Instagram, all existing packs, commercial policies and fact guardrails have no regression.

## Staging workflow

The owner asked Claude Code to perform the remaining implementation, verification and staging release.

- Do not deploy until focused tests, affected integration tests, full required quality checks, E2E, security and migration checks pass.
- Check the current repository CI workflow and branch protection rules before choosing the staging promotion path.
- Use the repository's established staging branch `feat/production-pilot` only after a reviewed, green implementation. Never push unverified work directly to staging.
- Preserve the existing deploy pipeline; do not invent a new deploy mechanism.
- Run staging smoke checks and verify the three customer journeys with non-production/test accounts.
- Distinguish mocked tests from live Telegram/Meta checks.
- Do not touch production.
- Report exact commit SHA, CI run URL, deploy run URL, smoke-test evidence and any blocked external permission/credential step.

## Boundaries

- Do not claim ChatGPT's two authored tests passed until actually run.
- Do not overwrite ChatGPT changes; amend/refactor only with an explicit test-backed reason.
- No secret values in logs, fixtures, Telegram messages or reports.
- No weakening of RLS, RBAC, fact guardrails, Meta consent or PII filtering.
- No new paid external service without documenting the dependency and cost.
