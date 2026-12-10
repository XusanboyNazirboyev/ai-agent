# ADR 112: Knowledge proposal notifications (step D)

Status: accepted (knowledge-operations step D, 2026-12-10). Builds on ADR 104, 110 and 111. Owner decision 2026-12-09: proposals go through the tenant's bot to the OWNER's linked private chat; the OWNER decides whether ADMINs get them too; never the shared operator group.

## Decision
- **Trigger.** `storeSuggestionsReport` returns the ids of suggestions that are new or gained an answer in the run (`storeSuggestions` keeps its number). After the writes, the Meta scan and the weekly job call `enqueueProposalNotices`: one `knowledge.proposals` outbox row per recipient per run, never per suggestion, never inside a learning transaction. A failure to enqueue only logs a code.
- **Idempotency.** Key `kproposals:<tenant>:<run>:<operator>:proposals`; run = `scan:<account>:<startedAt>` or `weekly:<now>`. Delivery also records `knowledge.proposals_sent|failed` per outbox id and returns early when one exists.
- **Recipients.** Active OWNERs with a linked Telegram id; ADMINs too only when `tenant.config.learning.notifyAdmins` is true (default false). OPERATOR and VIEWER never. Role, active flag, link and the setting are re-checked at send time.
- **Delivery.** Handled by `HandoverNotificationService` (same queue, retry and exhaustion path) through `OperatorNotifier.postDirect`, which gained optional buttons. The bot is the account of the recipient's used link, else the tenant's first ACTIVE Telegram account; none gives code `NO_BOT`. Retryable failures throw (queue retries); other Telegram 4xx are recorded as `telegram_api_<code>`; exhaustion is `retries_exhausted`. Suggestion state is never changed.
- **Message.** Count, source (Instagram, Facebook, chats), at most 3 titles redacted with `redactPii` and cut to 70 characters, and a button with the C1 `k1:p:0` callback. No answers, transcripts, names or contacts. Language: no recipient language is stored (ADR 110 keeps none), so uz-Latn; text exists in ru and en for when one is stored.
- **Setting.** `PATCH /knowledge/suggestions/notify-admins` (OWNER only, audited `knowledge.proposal_admins_changed`), value in `scan-status`. Written with one atomic `jsonb_set`, so it cannot overwrite a concurrent scan status (the LearningState read-modify-write race is not widened). Web: switch on the suggestions panel for the OWNER.
- **Audit.** `knowledge.proposals_queued|skipped|sent|failed` with counts and codes only.

## Not verified
Real Telegram delivery to a private chat (staging, with the owner).
