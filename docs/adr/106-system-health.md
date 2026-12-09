# ADR 106: System health and early warning

Status: accepted (owner task, 2026-12-08).

The owner asked: "Tizim muammoni foydalanuvchi shikoyat qilishidan oldin aniqlashi kerak." The owner's questions were:
- Are the channels healthy?
- When did the last message arrive?
- Are there webhook errors?
- Does the AI answer?
- Does knowledge retrieval work?
- How many conversations go to a person?
- What does each conversation cost?
- Why did the Meta scan stop, or why did it give 0 FAQs?

## Context
- Every answer is already in the database, but spread across tables and logs.
- Owners found problems by complaining, and we found them by reading `docker logs` over SSM. Examples: the Meta scan rate limit on 2026-12-07 and the invalid Gemini key on 2026-12-02.
- `AlertsService` (ADR 030) covers only budget and CRM sync, and `ALERTS_ENABLED` is unset on staging (checked 2026-12-08). So no alert runs there today.

## Decision
One pure computation, `systemHealth(tenantId, now)`, in `apps/api/src/health/`. It reads only tenant-scoped rows through the RLS client and returns checks. Each check is `{ key, status: OK | WARN | FAIL | IDLE, code, facts }`, where:
- `code` is a short machine code that the UI translates;
- `facts` holds numbers and timestamps only, never customer text, tokens or phone numbers;
- `IDLE` means there is no traffic to judge. It is not an error.

| Check | Source | FAIL / WARN |
|---|---|---|
| `channel:<accountId>` (one per active account) | last `inbound_events.received_at`; failed inbound events in 24 h; last outbound message with `delivery_state = SENT`; outbound `FAILED` in 24 h; `effectiveMode` from `channel-summary` | FAIL: ≥ 3 send failures in 24 h and nothing sent since the first one, or the bot is effectively held (HOLD) while the mode is LIVE. WARN: any failed inbound event in 24 h. IDLE: no inbound message in 7 days. |
| `ai` | `agent_turns` in 24 h: total, FAILED or `handover_reason` in LLM_UNAVAILABLE / BUDGET_EXCEEDED, last good turn | FAIL: the last 3 turns all failed, or ≥ 50 % failed with ≥ 4 turns. WARN: ≥ 10 %. |
| `knowledge` (packs with `knowledge_search`) | ready vs failed documents; `knowledge_search` statuses in the turns' `tool_calls` over 24 h | FAIL: no ready document, or ≥ 50 % of searches unavailable. WARN: ≥ 60 % of searches found nothing (the knowledge lacks answers). |
| `handover` | 7-day share of turns ending in a handover, and the top 3 reasons | WARN: > 50 %. |
| `cost` | 7-day cost per conversation; month-to-date spend against the AI budget (`monthlyLlmBudgetNano`) | WARN: ≥ 80 % of budget. FAIL: ≥ 100 %. |
| `learning:<accountId>` | `config.learning.scans` | FAIL: `FAILED` (with the stored code, e.g. `META_rate_limited`). FAIL `STALLED`: RUNNING or QUEUED for more than 30 minutes. OK with a reason when 0 suggestions: `NO_CONVERSATIONS`, `NO_STAFF_ANSWERS` (the scan stores a new `pairs` count) or `NO_REPEATED_QUESTIONS`. |

Where the checks are seen and used:
- **Tenant:** `GET /api/v1/system-health`. Every role may read; no setting changes. The cost check (spend) is returned only to OWNER and ADMIN, as analytics is. The web page "Tizim holati" shows each check in plain language with what to do next.
- **Platform:** `GET /api/v1/platform/health`, for platform admins. It lists every active tenant with its worst status per check, using the privileged cross-tenant client as the platform overview does, and links to the tenant. This is how we see a problem before the owner does.
- **Alerts:** `AlertsService.scanDue` adds per-tenant alerts for `channel` FAIL, `ai` FAIL, `knowledge` FAIL and `learning` FAIL.
  - Each goes once per tenant, check and UTC day (outbox idempotency key) to the operator group, as existing alerts do.
  - A platform log line `alert.health_fail` goes out at most once per tenant and check per hour.
  - Turning alerts on for staging (`ALERTS_ENABLED=true`) is an owner step.

## Not in scope
- No calls to Telegram `getWebhookInfo` or the Meta APIs on page load: they cost provider quota, and our own failed inbound and delivery rows answer the same question.
- No new tables.
