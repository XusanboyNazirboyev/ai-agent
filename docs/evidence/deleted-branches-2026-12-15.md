# Remote branches deleted on 2026-12-15

Every patch of these branches was already in `feat/production-pilot` (or the branch had no commit of its own). To restore one: `git push origin <sha>:refs/heads/<name>` while the commit still exists on GitHub or in a clone.

| Branch | Tip | Date | Last commit |
|---|---|---|---|
| chatgpt/knowledge-operations-safety | 73f4333f46 | 2026-12-09 | docs: record ChatGPT knowledge safety change and verification status |
| chore/agents-md | 76c4d2794e | 2026-10-26 | fix(chore): CLAUDE.md must be exactly @AGENTS.md; record the convention in ADR 0 |
| docs/agents-md-rule-10 | d523dc2757 | 2026-10-27 | docs: instructions-file entry says merged; AGENTS.md must not be empty; ADR 011  |
| docs/bitrix24-connector-plan | 115fbfa788 | 2026-10-27 | docs(bitrix24): lead-sink connector plan from the official REST docs (plan only, |
| docs/channel-secret-store-prep | 8d6459ba33 | 2026-10-26 | docs: reconcile ADR 027/028 and document secret-store settings for integration |
| docs/close-phase-7-3 | bf62106c11 | 2026-11-02 | docs(progress): close Phase 7.3 (owner, 2026-11-02) |
| docs/def-007-status | ea1ff87dfa | 2026-10-26 | docs: DEF-007 status in PROGRESS says merged into main (6e138a1) |
| docs/drop-pending-note | 48068553da | 2026-10-28 | docs: record that webhook registration keeps pending updates by default, against |
| docs/eduflow-connector-plan | 1b46a78095 | 2026-10-27 | Merge origin/main into docs/eduflow-connector-plan |
| docs/progress-merge-status | ca2b50c523 | 2026-10-29 | docs: PROGRESS records the merges of the last seven branches, and one suspected  |
| docs/session-handoff-2026-10-26 | 70afc184c5 | 2026-10-26 | docs(evidence): Groq baseline failure breakdown by code, vertical and language ( |
| docs/slice1b-offer-facts-plan | 1d282db680 | 2026-10-27 | docs(evidence): ladder steps 1 and 1a, core-30 at k=1 (within noise) |
| docs/staff-audit-2026-11-05 | ef022f85c1 | 2026-11-05 | docs(audit): mark the budget cause as unverified |
| docs/stale-merge-status | 0c5957a891 | 2026-10-27 | docs: merge status of the split branches is now on main (PROGRESS, DEFECTS, ADR  |
| docs/submission-readme | 485f221a76 | 2026-10-27 | docs(readme): the API reads keys from .env or the shell, not .env.local; DEF-005 |
| docs/telegram-dev-runbook | 163bae6e29 | 2026-10-29 | Merge origin/main into docs/telegram-dev-runbook |
| docs/telegram-live-evidence | 136baf26de | 2026-10-27 | Merge origin/main into docs/telegram-live-evidence; DEF-007 row now records the  |
| feat/add-account-menu | 9a6fde917a | 2026-12-02 | test(web): two workspace owners and an operator in one browser |
| feat/agent-quality-step1 | 65e7959df4 | 2026-12-03 | fix(agent): no-repeat guard only on template fallbacks, not deliberate re-asks |
| feat/agent-quality-step2 | 69c72344bc | 2026-12-03 | fix(sim): run Gemini at staging's thinking level; log why a reply fell back |
| feat/answer-then-step | efcffc3569 | 2026-12-03 | fix(ci): format answer-then-step API changes |
| feat/bitrix24-lead-sink | 025a0f89ca | 2026-10-28 | Merge main into feat/bitrix24-lead-sink |
| feat/call-analysis | c4b1723039 | 2026-11-26 | test(e2e): a11y audit waits for the page title after client navigation |
| feat/chain-2026-11-11 | 4adb4fe37a | 2026-11-11 | Merge remote-tracking branch 'origin/feat/erase-contact-ui' into feat/chain-2026 |
| feat/channel-secret-store | 8d6459ba33 | 2026-10-26 | docs: reconcile ADR 027/028 and document secret-store settings for integration |
| feat/commercial-policy | 19b247f9af | 2026-12-08 | docs(progress): commercial policy (ADR 105) |
| feat/connector-roles | 83658ae98d | 2026-11-13 | test(web): leads-board e2e reads the stage options inside the poll (empty list w |
| feat/connector-roles-web | 89791a89c1 | 2026-11-13 | fix(web): connector role selects are visible (Kilo had wrapped them in sr-only); |
| feat/console-owner-email | 52c9cb42d0 | 2026-12-01 | feat(console): show the owner's e-mail on customers and operators |
| feat/consultant-tone | 6c9ff4d520 | 2026-12-07 | test(eval): travel lifecycle case 06 states the children so the new quote detail |
| feat/crm-connect-ui | 4c82cb49fa | 2026-11-02 | docs: ADR 032 (connector secrets and CRM connect from the web), DEF-015 update,  |
| feat/dev-mock-connector | bd9eaaea68 | 2026-11-02 | Merge origin/main into feat/dev-mock-connector |
| feat/dev-test-account-script | e7face8022 | 2026-10-29 | Merge origin/main into feat/dev-test-account-script |
| feat/effective-agent-mode | 9e75b8b212 | 2026-10-28 | feat(web): bot page tells the operator what the assistant really does (SHADOW an |
| feat/effective-mode-parity | 435139d6f8 | 2026-10-29 | Merge origin/main into feat/effective-mode-parity |
| feat/erase-contact-ui | 3d8e5693b8 | 2026-11-11 | test(web): contact erase e2e uses the OWNER fixture and checks ADMIN and VIEWER |
| feat/gemini-paid-pricing | c2b895ca2c | 2026-10-29 | docs: the paid Gemini price list expires 2026-12-31; a catalog expiry check is a |
| feat/human-contact | 0793e17ee9 | 2026-12-07 | feat(agent): remember the last 20 chat messages instead of 8 (owner 2026-12-07) |
| feat/instagram-channel-integration | 53d8dfa6ee | 2026-10-31 | Merge pull request #1 from XusanboyNazirboyev/fix/ledger-test-month-boundary |
| feat/instagram-dm-agent-reply | 1f039bd2a8 | 2026-11-02 | test(instagram): generate fake tokens and secrets per run instead of literals |
| feat/instagram-dm-webhook | 6854faf355 | 2026-10-31 | style(instagram): fix Prettier import formatting |
| feat/instagram-oauth-connect | 3599a837c8 | 2026-11-03 | feat(web): Continue with Instagram on the Channels page (Business Login) |
| feat/instagram-webhook-ingestion | 8667406c8b | 2026-10-31 | fix(instagram): correct Prettier callback indentation |
| feat/integration-2026-11-07 | 83b1aeafba | 2026-11-07 | fix(test): return types in the voice integration helpers (lint); lesson 12 |
| feat/integration-2026-11-10 | f09f79cfae | 2026-11-10 | Merge branch 'feat/platform-console' into feat/integration-2026-11-10 |
| feat/knowledge-answers | d0a5ec1c58 | 2026-12-03 | docs: knowledge-answers simulation results |
| feat/knowledge-document-edit | ea867b87c3 | 2026-12-02 | fix(web): collected details show their label, not 'Value'/'Source' |
| feat/knowledge-faq-import | dd8486f1a0 | 2026-10-28 | Merge origin/main into feat/knowledge-faq-import |
| feat/knowledge-only-tenants | a0621e83e8 | 2026-11-13 | test(api): the roles integration spec passes a pack to connectorFor (signature c |
| feat/knowledge-ops | 1492c8c706 | 2026-12-10 | docs: update PROGRESS for C2 fixes (proto-pollution, test order) |
| feat/lead-archive | f997dc386a | 2026-11-14 | docs(design): UX review of the confusing parts for admins and operators, tourism |
| feat/leads-funnel-ui | 5d327ee35e | 2026-11-13 | test(e2e): add-lead dialog and pipeline accordion coverage (Kilo 021, reviewed a |
| feat/learn-from-chats | c28923bcc4 | 2026-12-02 | perf: Qoder audit follow-up — SSE session checks, guardrail and transliteration  |
| feat/p0-6-retention | d2f4313890 | 2026-11-11 | fix(retention): erasure resolves open handovers so no SLA alert fires for an era |
| feat/p1-1-person | 0f20219011 | 2026-11-11 | docs(adr): ADR 052 Person above Contact for cross-channel identity and merge (P1 |
| feat/p1-1-person-slice-a | 0a5009c628 | 2026-11-11 | test(rls): persons isolation test also runs for a superuser role (CI database ro |
| feat/p1-1-person-slice-b | 756390cadf | 2026-11-11 | fix(web): people row cannot widen the page at 320px; e2e specs follow the people |
| feat/p1-1-person-slice-cd | 8aa79dc2c8 | 2026-11-12 | test(retention): the erasure unit spec's fake transaction answers the raw merged |
| feat/p1-2-inbound-processor | 743788c935 | 2026-11-11 | docs: record P1.2 progress entry |
| feat/p1-3-pipelines | 03c1d3321f | 2026-11-12 | docs: ADR 057 S1 status and PROGRESS entry |
| feat/p1-3b-funnel | 3fd48840bb | 2026-11-13 | fix(api): a new open stage is inserted before the closed WON/LOST columns; e2e a |
| feat/p1-5-tags-api | 9a517c14cc | 2026-11-12 | fix(web): dialogs also return focus when the parent unmounts them (merge dialog) |
| feat/p1-9-csv-export | 5587261654 | 2026-11-12 | test(web): e2e asserts zero CSP violations on every main page (Chromium) |
| feat/phase7-3-analytics-page | db3c95caf6 | 2026-11-02 | feat(web): read-only Analytics page for the Section 11 metrics (Phase 7.3) |
| feat/phase7-3-observability | 898f1a90f3 | 2026-10-28 | feat(observability): budget and CRM sync alerts to the operator group, platform  |
| feat/phase7-4-universality | 498a210316 | 2026-11-03 | test(architecture): universality checklist in CI (Phase 7.4) |
| feat/session-slots | 8cad2c2dff | 2026-12-02 | Merge remote-tracking branch 'origin/feat/production-pilot' into feat/session-sl |
| feat/sim-deepseek-customer | ce179d2ab1 | 2026-12-07 | test(sim): integration expectation follows the clearer contactPurpose wording |
| feat/sim-software | 18de938840 | 2026-12-03 | Merge remote-tracking branch 'origin/feat/production-pilot' into feat/sim-softwa |
| feat/spreadsheet-catalog | 7969bcc206 | 2026-11-14 | fix(api): price list search takes a whole customer phrase: words are scored, onl |
| feat/super-master-journey | 499a4ef45e | 2026-12-01 | test(api): plan search probe is never the deactivated boundary plan |
| feat/telegram-enable-drop-pending | 9ee9eadc1f | 2026-10-29 | Merge origin/main into feat/telegram-enable-drop-pending |
| feat/travel-completed-faq | 82da6b1805 | 2026-12-12 | fix(travel): search FAQ after trip details are complete |
| feat/travel-no-price | bfcfb9236c | 2026-12-02 | docs: format ADR 102 |
| feat/travel-real-dialogue | 0259182e8d | 2026-12-10 | fix(tests): Paris collect_request with all slots present goes to HANDOVER not AS |
| feat/ui-words-menu | 43bb3cb855 | 2026-11-25 | ci: the staging push reuses the green run of the same commit |
| feat/uz-updated-alphabet | 4f2eb96454 | 2026-12-09 | feat(web): What's new entry for updated-alphabet replies (ADR 107) |
| feat/voice-adapters | a6c30717f3 | 2026-11-09 | docs: ADR 045 slice 2 notes, live latency results and env names |
| feat/voice-nest | 41be43b025 | 2026-11-10 | fix(voice): Instagram voice messages: send a User-Agent, decide the container fr |
| feat/web-api | d077b1d7b6 | 2026-10-27 | fix(api): disconnect removes the Telegram webhook first and keeps the secrets if |
| feat/web-design-pages | 333d743e2d | 2026-10-27 | fix(web): conversation header no longer spills at 768px with wide fonts; layout  |
| fix/agent-code-fixes | e429ef079d | 2026-10-26 | Merge origin/main into fix/agent-code-fixes |
| fix/answer-after-contact-question | 85965c9ec6 | 2026-12-02 | fix(agent): an unanswered question after the contact question hands over as NO_D |
| fix/audit-2026-11-28 | b475a088cf | 2026-11-30 | style(web): format the dialog language options |
| fix/conversation-draft-ownership-2026-11-12 | 964870fa08 | 2026-11-12 | fix(web): preserve draft when switching conversations during send |
| fix/crm-contact-qualification | eb200b2544 | 2026-12-04 | fix(agent): require contact evidence for CRM handover |
| fix/def-001-shown-offers-canonical-id | a35d7959a7 | 2026-10-30 | style(shown-offers): prettier formatting |
| fix/def-007-timestamp-offset | 7e569f7174 | 2026-10-26 | fix(db): address DEF-007 review: keep PGOPTIONS, refuse non-UTC sessions at star |
| fix/education-travel-faq | bd8bc1f061 | 2026-12-08 | fix(agent): education collects subject, format, then one contact ask instead of  |
| fix/embedding-error-reason | d8550a85be | 2026-12-02 | fix(knowledge): say when the embedding provider rejects its key; log ingest fail |
| fix/embedding-price | f4d74be8d4 | 2026-12-03 | fix(knowledge): price gemini-embedding-2 in every Gemini price list; warn at sta |
| fix/flaky-e2e | df266333b4 | 2026-11-11 | fix(web): lead board scroller is a containing block so the sr-only loading text  |
| fix/free-conversation-agent | 8532f182bd | 2026-12-07 | fix(agent): answer small talk, clarify unconfirmed questions, explain hidden pri |
| fix/general-help-question | 6033550fbd | 2026-12-02 | feat(packs): software@1 — knowledge-only SaaS sales without prices, staff count  |
| fix/inbox-latest-500-2026-11-12-chatgpt | 32111deaca | 2026-11-12 | test(inbox): cover latest message window |
| fix/inbox-waiting-order-2026-11-12-chatgpt | c25af916ee | 2026-11-12 | docs: keep audit task board resume pointer current |
| fix/instagram-release-disconnected | 55e8e70d7b | 2026-12-02 | fix(instagram): an account another workspace disconnected can be connected |
| fix/knowledge-search-and-offer | e184801326 | 2026-12-02 | style(api): prettier on the startup knowledge assertion |
| fix/learn-fewer-calls | 6fe6813b85 | 2026-12-07 | fix(learning): read a conversation in one Graph call; log Meta's code and usage  |
| fix/learn-opaque-ids | 34a9576fdc | 2026-12-07 | fix(learning): accept opaque Graph conversation and message ids; log the scan er |
| fix/learn-rate-limit | 58e37b796f | 2026-12-07 | fix(learning): pace Conversations API calls (2/s per account); a rate limit mid- |
| fix/ledger-test-month-boundary | 492d7d0d91 | 2026-10-31 | chore(ci): remove temporary Prettier diagnostic step |
| fix/mfa-e2e-totp | a8aaef1cae | 2026-12-12 | Make MFA E2E TOTP steps deterministic |
| fix/natural-detail-asks | 272f21ae52 | 2026-12-07 | fix(agent): detail asks react to the message; 'why' after a declined contact ask |
| fix/panel-themes | ef77bfdedc | 2026-12-02 | Merge remote-tracking branch 'origin/feat/production-pilot' into fix/panel-theme |
| fix/release-disconnected-channels | 5ea5f0f0e6 | 2026-12-02 | fix(channels): Telegram and Facebook accounts another workspace disconnected can |
| fix/semantic-routing | c420abfc4d | 2026-12-08 | fix(agent): route by intent, never by punctuation; answer first from knowledge;  |
| fix/slot-labels | 0fc5fb6ee3 | 2026-12-02 | fix(web): labels for the collected details of every pack (uz/ru/en) |
| fix/sse-backpressure-2026-11-12 | edf9ca2601 | 2026-11-12 | test(webinbox): synchronize SSE backpressure test with event poll |
| integrate/chatgpt-audit-2026-11-13 | 75013f5698 | 2026-11-13 | feat(inbox): runtime validation of SSE events (AUD-12): shared schema, API drops |
| integrate/staging-roles-2026-11-13 | 65de9686ef | 2026-11-13 | Merge remote-tracking branch 'origin/feat/connector-roles' into integrate/stagin |
| integrate/ui-2026-11-13 | c1ae332f57 | 2026-11-13 | fix(web): connector role rows keep a minimum text width (the label column was sq |

## Branches kept, and what they hold (reviewed 2026-12-15)

Method: for each unmerged commit, the added source lines were looked up in the pilot's version of the same file (a heuristic; test files and docs were not compared line by line).

| Verdict | Branches |
|---|---|
| Already in the pilot (91-99% of added source lines) | `feat/agents-wip-2026-11-28`, `feat/analytics-report`, `feat/facebook-messenger-core`, `feat/manual-leads` |
| Built differently in the pilot | `feat/instagram-dm-core`, `feat/llm-reasoning-effort-2`, `feat/eval-case-diagnostics`, `fix/chat-learning-opaque-ids` (pilot has `requireOpaqueId`), `fix/ci-test-tiers` (pilot CI has the fast/full tiers), `fix/inbox-latest-messages-2026-11-12` (pilot reads the newest 500, then reverses), `fix/travel-kb-routing`, `fix/travel-v2-catalog-flow`, `fix/audit-hardening`, `web/design-pages`, `web/phase7-3-analytics-wip` |
| Spike, replaced by the real RLS work | `feat/p0-7-rls-enforcement` |
| Alternative designs not adopted | `feat/tts-voice-notes` (self-hosted VoxCPM TTS, ADR 055; the pilot uses NeuronAI, Gemini and ElevenLabs), `measure/step1-1b-i` and `slice1c/free-baseline` (free-tier baseline and provider probe scripts, blocked-draft diagnostics), `fix/def-008-*` (BullMQ prefix per test run) |
| One real open gap | `fix/def-005-labelled-price-replies`: one sentence for the price rule in `core/agent/prompts.ts` ("every price must be labelled with the item or variant"); DEF-005 is still OPEN in `docs/DEFECTS.md` |
| Docs or tests only | `docs/video-knowledge`, `docs/bitrix24-stage-sync` (ADR texts whose numbers 033/034 are missing in the pilot), `feat/p0-hardening`, `test/api-core-gaps-006`, `test/web-gaps-007`, `test/web-gaps-008`, `dev/telegram-session-script` (ngrok option of a dev script) |
| Not part of this review | `feat/system-health` (one test commit, belongs to the main checkout's work in progress), `feat/sim-customer-model` (PR #38 closed as superseded), `feat/travel-contact-kb-fixes` (current work branch) |
