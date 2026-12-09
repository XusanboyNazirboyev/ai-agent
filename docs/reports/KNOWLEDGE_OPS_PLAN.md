# Knowledge Operations: corrected plan (2026-12-09)

This plan replaces the delivery rules in `CLAUDE_CODE_HANDOFF_KNOWLEDGE_OPERATIONS.md` and the ChatGPT master prompt. It keeps their goals: Telegram knowledge management, Instagram proposals sent to Telegram, honest handover delivery, operator answers turned into proposals, and metrics. The audit facts in `CHATGPT_KNOWLEDGE_OPERATIONS_AUDIT.md` were re-checked against the code at `4f2eb964`.

## Corrections to the prompt and the branch

| # | Prompt or branch said | Problem | Corrected rule |
|---|---|---|---|
| 1 | The `storeSuggestions` fix "clears the answer on hard-fact evidence" | A later safe candidate still filled the blank answer (`row.answer === null && c.answer`). That is the case the prompt itself forbids, and none of the five tests covered it. | Fixed in `dc7e61dd`, with a test. |
| 2 | `faq-suggestion-store.spec.ts` "ready" | It fails ESLint (`explicit-function-return-type`), so CI would have been red. | Fixed in `dc7e61dd`. |
| 3 | Handover acknowledgement "Let me clarify it with our team and get back to you" | Breaks the core rule "handover templates never promise a reply" (`.claude/rules/core.md`) and ADR 108, which removed such promises. | Keep the existing no-promise templates. |
| 4 | Example: owner adds "10% discount" and it is published | Discounts and prices are hard facts (D1/D5, D16). The existing extractor blanks such answers. | Commercial facts follow ADR 105 (`SHOW_VERIFIED_DISCOUNT` / `HANDOVER` / `DISALLOW`). The KB preview flags hard facts and needs an explicit owner-typed answer. |
| 5 | New states DRAFT / PENDING_APPROVAL / PUBLISHED / SUPERSEDED… | They duplicate the existing `PENDING` / `APPROVED` / `DISMISSED` machine (ADR 104). | Keep the existing states and add fields only where a feature needs them. |
| 6 | Do not commit, push or open a PR; no worktree | Conflicts with AGENTS.md rule 9 (small commits). Other sessions share the main checkout. The owner's standing staging-release rule also applies. | Work in a worktree with small commits, one PR per step, CI, then the standing staging release. |
| 7 | One change covering 8 phases, plus E2E with real providers "in the isolated test setup" | It cannot be reviewed, and real Telegram or Meta delivery cannot be proven in a test DB. | One PR per step below. Real-provider checks run on staging with the owner. |
| 8 | Operator handover notification treated as new | It already exists: the Telegram operator group (Phase 5) and `HandoverNotificationService`. | Extend it; do not rebuild it. |
| 9 | "15 packs" and "USD 0.50 live budget previously specified" | `src/packs` has 16 verticals. The budget was never recorded in the repo. | Count packs from `registry.ts`. Live sims use the project's sim budget guards. |
| 10 | "No personal Telegram link exists" | Partly true. Signup through the platform bot already verifies the owner's Telegram user id (`signup.service.ts`), but it is not stored on the OWNER operator. | Step B stores it at signup, and adds a web-initiated one-time link for everyone else. |

## Steps (one PR each)

- **A. Suggestion safety (done, this PR).** No answer regained after a hard fact; spec lint.
- **B. Personal Telegram link (ADR 110).**
  - An OWNER/ADMIN web session creates a one-time, 10-minute challenge, bound to tenant and operator. Only its hash is stored.
  - It is consumed atomically in a private chat with the tenant's bot.
  - A Telegram id already used by another active operator is refused. Unlink is audited.
  - Signup stores the verified id on the OWNER.
  - Team UI with i18n in uz-Latn, ru and en.
- **C. Telegram KB management.**
  - A typed router runs only for linked OWNER/ADMIN users in private chat. Customer DMs keep the customer path.
  - Commands: `/pending`, `/knowledge`, `/help`, and adding knowledge from text.
  - Every change shows a preview first, then approve, edit, reject or cancel, using the existing `KnowledgeSuggestionsController` rules, `FaqWriter` and `KnowledgeService`.
  - Callback data is typed and versioned. Callbacks are idempotent by update id. The role is re-checked at action time.
- **D. Proposal notifications.**
  - A new or materially changed PENDING suggestion produces an outbox event, keyed by tenant, suggestion and purpose.
  - It goes through the tenant's bot to the OWNER's linked personal chat. The OWNER can switch on delivery to ADMINs too (a tenant setting, default off; owner decision 2026-12-09). It never goes to the shared operator group.
  - The message has no transcript, PII or raw payload.
- **E. Honest handover delivery.**
  - The operator acknowledgement says "queued". A later delivery result (sent, failed or unknown) is posted to the same operator thread.
  - Meta keeps the 24-hour window. A human-agent tag needs official docs (URL and date) first.
- **F. Evidence, conflict and metrics.**
  - Distinct source conversation ids instead of a model-reported count.
  - Conflicting staff answers stay PENDING with a reason.
  - Explainable confidence bands.
  - Knowledge metrics in the existing `AnalyticsService` (tenant time zone, counts only).

Weekly operator-answer learning (`weekly-learning.ts`) already exists and stays unchanged, except that it gains evidence ids in step F.

## Owner decisions

- 2026-12-09: proposals go to the OWNER through the bot, and the OWNER decides whether ADMINs receive them too.
