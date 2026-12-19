# Agent lessons (mistakes made, and the rule that prevents each)

## 2026-12-14

- **Sent a stored answer verbatim without checking it against what the customer said.** A December example answered a January request (live on staging). **Rule:** text sent without a model must be tested with a customer whose date differs from the text's.
- **Removed a UI text without updating its browser test.** The test chat dropped the hand-over badge; unit tests passed and PR checks skip the full e2e, so `e2e full (4/4)` failed only on the staging push and blocked the deploy. **Rule:** when visible text is removed or changed, grep `apps/web/e2e` for it and run that spec locally.
- **Fixed "knowledge not used" for one intent and one upload path, never with the owner's kind of data.** Earlier fixes searched the knowledge only for `details` intent, and tests used a fake search with score 0.9; a Q&A document was still chunked into blobs and unrelated messages scored above the 0.5 threshold on the real model. **Rule:** a retrieval fix is checked with every intent label, with a multi-pair Q&A document, and against scores measured on the real embedding model.

## 2026-12-12

- **Changed a pack question without updating its eval and integration expectations.** travel@2 stopped asking party size again when it was already saved, but the four scripted locale cases and the Telegram integration case still required the old combined date-and-party-size question; CI reported four eval failures and two integration failures. **Rule:** when pack question text or behavior changes, search every locale's eval cases and channel integration assertions, then rerun both suites before pushing.

Read this before changing code. Each entry: what went wrong, how it was caught, the rule. Add an entry whenever a mistake reaches review, CI or staging.

## 2026-11-05 – 2026-11-07

1. **Built on an assumed Meta flow (Instagram slice 4b).** Wrote a Facebook Login / Page token flow before reading the "Unified login" docs; the configuration issues a Business Integration System User token and `/me/assigned_instagram_accounts`, not Pages. Caught when the owner tested. **Rule:** before coding an external integration, read the exact official page for the exact dashboard setup the owner has, and quote URL + date in the code comment. No docs page → ask, do not infer.
2. **Re-added a setting the owner told me to remove.** Misread "remove it" and put `INSTAGRAM_LOGIN_CONFIG_ID` back on staging. **Rule:** when the owner says remove/revert, do only that; if the wording is ambiguous, ask.
3. **Tested with fake ids that were shorter than real ones.** Every real Instagram DM failed on staging ("value too long" on a VARCHAR(200) key) while all tests passed with ids like `mid.123`. **Rule:** fakes for provider ids, tokens and payloads use real-length values (Instagram mids 150–480 characters); keys built from provider ids are hashed or bounded.
4. **Overwrote an existing file while porting another agent's work.** Copied an untracked `leads.controller.ts` from an older base over the newer one with the same name. **Rule:** before copying files between branches, check `git cat-file -e HEAD:<path>`; merge, never replace.
5. **Renamed an already-applied migration.** Local databases had `20261106100000_lead_pipeline_stages` applied; renaming it would break them. **Rule:** check `_prisma_migrations` in local/test databases before renaming; verify out-of-order deploys on a scratch database instead.
6. **Pushed agent-core changes after only unit and eval tests.** CI failed on an integration test that encoded the old STUCK rule; deploy was skipped. **Rule:** for changes under `core/`, `agent/` or `channels/`, run the full integration suite and the e2e suite locally before pushing.
7. **E2E selected a card by contact name.** CI's fresh database had two leads for the same name (strict-mode violation). **Rule:** e2e locators use stable ids (conversation id, test ids), never display names.
8. **Assumed a provider setting is supported.** `reasoning_effort: minimal` is rejected by `gemini-3.8-flash` (LLM_INVALID_REQUEST). Measured before shipping, so no harm. **Rule:** probe a provider/model option with a real call (cents) before putting it in config.
9. **Evaluation did not match production settings.** `scripts/live-eval.ts` did not pass `LLM_REASONING_EFFORT`, so live-eval results differed from staging. **Rule:** evaluation runs with the same model, thinking level and limits as production; check the provider options in the eval script. **Repeated 2026-12-03:** `scripts/simulate.ts` ran Gemini without it; replies were cut at max_tokens and 3 of 4 simulated turns ended FALLBACK, first read as an agent defect (with `low`: 3/3 pass). Check every harness that builds a provider (simulate, live-eval, stream tests), not only the one in front of you.
10. **Used a stale code graph.** `graphify-out` in the main checkout was built from an old branch (`18decb29`) while work happened on `feat/production-pilot`. **Rule:** run `graphify update .` in the worktree you are changing (code only, no LLM cost) and check "Built from commit" in `GRAPH_REPORT.md` against `git rev-parse HEAD`.
11. **Committed with a failing test, and made a whole update invalid.** A `pnpm test && git commit` style chain printed a failing normalizer test but still committed; the new strict `voice` schema turned a malformed voice object into an invalid update (before: ignored). **Rule:** check test exit codes before committing (`set -e` or an explicit check); validate an optional sub-object on its own so a bad part is ignored, not fatal to the whole payload.
12. **Hid a lint failure behind a check chain.** Ran `(... pnpm lint >/dev/null && ...)` with `set -e` in a compound command; the lint errors (missing return types in a new test helper) were not seen, CI failed and skipped the deploy. **Rule:** run each gate on its own line and print its exit code (`pnpm -s lint; echo lint=$?`), never through `>/dev/null` or a pipe that hides it.

13. **Ran a formatter without the repo config.** `pnpm exec prettier --write` inside `apps/api` used Prettier defaults (double quotes) and rewrote 1,000+ lines; `prisma format` realigned the whole schema. Caught in `git diff --stat` before commit. **Rule:** format only through the package scripts (`pnpm format`, or `prettier --config ../../packages/config/prettier.json`); never run `prisma format` on the shared schema; check `git diff --stat` after any formatter.
14. **A random test currency became a real zero-decimal currency.** The platform overview integration test generated `XPF` and still expected two decimal places, so strict RLS CI failed while production formatting was correct. **Rule:** randomized identifiers must not silently carry domain meaning; money assertions use the selected currency's fraction digits, with formatting tested separately.
15. **A UI regression fix changed rendering without a render test.** The inbox helper test proved that one Telegram chip was computed, but would still pass when the component hid that single chip. Caught in the follow-up audit. **Rule:** a visibility regression needs one component or e2e assertion that the element is actually rendered; helper-only tests are not enough.
16. **Forced prefetch treated every visible menu item as user intent.** Six or seven desktop destinations could warm while the current page was still loading, making the app heavier to open. Caught after the owner still reported slow pages. **Rule:** eager prefetch is for the next likely route; a broad menu warms its route and data only on pointer, focus or touch intent.

## Standing practices

- Port, don't rewrite: another agent's work is reviewed, reconciled with newer decisions (ADRs), tested, then committed with a note of what changed.
- Never print or commit secret values; check presence and length only.
- Every claim of "works" names the check that was run; skipped checks are listed.

## 2026-11-28

- **Leaving the Phase 2 Telegram echo in OFF mode.** The owner connected an ordinary Telegram bot and received their own text back before turning on the assistant. **Rule:** test each customer-facing channel with the assistant OFF after connecting it. Keep the inbound message visible to operators and verify that no automatic send is recorded, even if the owner enables AI before the queued event runs.

## 2026-12-01

- **A test date "this month" that was in the future on the 1st.** `platform-console.integration.spec.ts` dated its "this month" events on the 2nd at 07:00 UTC; on 1 December they outranked the event the test created "now" and CI failed. **Rule:** a fixed calendar date in a test is clamped to the past (`Math.min(fixed, Date.now() - 60_000)`) or derived from now; check a date-based test against the first and last day of a month.
- **Lint run on some changed files only.** PR #14 quality failed on a missing return type in a test helper whose file was not linted locally; a later attempt passed `$FILES` unquoted in zsh, which does not split words, and ESLint crashed on one long path. **Rule:** before pushing, lint every changed TS file: `git diff --name-only origin/feat/production-pilot -- '*.ts' '*.tsx' | xargs pnpm exec eslint` (xargs, not an unquoted variable).
- **A changed flow broke an e2e that lives in another spec.** The price list review now hides the file picker; `document-import.spec.ts` picked a second file without cancelling and timed out on CI. **Rule:** after changing a page's flow, `grep -rn "<testid>" apps/web/e2e` for every test id the change hides or moves, and run those specs too.
- **Uzbek dates trusted to the browser.** Chrome reports "uz" as supported but has no Uzbek calendar data: `Intl.DateTimeFormat('uz-Latn')` printed "2026 M12 1" and "Tue" on every page; Node has the data, so unit tests never showed it. **Rule:** format user-facing dates with `dateFormat()` from `apps/web/src/lib/date-format.ts`, never `new Intl.DateTimeFormat(locale…)` or `toLocaleDateString()`; check a new Uzbek string in Playwright's Chromium, not only in Node.
- **A random boundary row in a paging test.** `platform-console.integration.spec.ts` deactivated the last plan of page one, then searched for `rows[0]`; plans tie on time and sort by random UUID, so about once in 200 runs `rows[0]` was that plan and the pilot push failed after a green PR. **Rule:** when a test changes "whatever row lands at position N", assert on rows chosen to be different from it, never on a fixed index that can coincide.

## 2026-12-02

- **A URL gained a query string and e2e route globs stopped matching.** Session slots (PR #23) opened the live stream as `/api/v1/events?slot=n`; two `page.route('**/api/v1/events', …)` in `realtime.spec.ts` no longer intercepted it, so one test failed in CI and another passed without testing anything. Rule: when an endpoint's URL shape changes, grep `apps/web/e2e` (and unit mocks) for that path and match routes by `url.pathname`, not an exact glob.
- **A channel bug fixed for one channel only.** The owner reported "already connected" after disconnecting Instagram in another workspace; the fix (PR #21) covered Instagram, while Telegram and Facebook had the same check and the same disconnect and stayed broken until the owner asked. Rule: when a bug sits in one channel, connector or pack, grep its siblings (`*-connect.controller.ts`, other packs) for the same pattern and fix them together, through one shared helper where the rule is the same.
- **A pack's own wording broke a check that matched locale text.** travel@2 asks for the contact in its own words, but "phone already asked" was detected by searching outbound messages for the locale template only, so the bot would have asked again forever; unit tests set `phoneRequested` by hand and missed it. Rule: when a pack can override a template, grep every place that matches that template's text, and cover the flow with an end-to-end turn sequence through the real pipeline.
- **A new Nest module wired without booting the app.** ADR 104 step 3 imported a learning module (which imports the agent) into WebInbox; every spec built the classes by hand and passed, but the app could not start (module cycle WebInbox -> learning -> Agent -> Actions -> Handover -> WebInbox). Rule: after adding or re-wiring a Nest module, run `src/app.startup.integration.spec.ts`; keep modules imported by WebInbox free of the agent.

- **A "hide prices" option covered the catalog but not knowledge texts.** travel@2 (`hidePrices`) removed price facts from search, offers and quotes, but a knowledge document or FAQ stating a price was still rendered to the customer verbatim; review of ADR 104 found it because approved suggestions add more such texts. Rule: an option that hides a kind of fact must be enforced where every fact source enters the turn (catalog, quote, knowledge), with a test per source.
- **A check-then-update let two decisions win.** Suggestion approve/dismiss loaded the row, checked `PENDING`, then updated by id; a double click wrote two FAQ documents. Rule: a state transition is one conditional write (`updateMany where status = …`, count must be 1); an id written elsewhere is derived from the row so a retry replaces instead of duplicating.
- **A cross-tenant sweep passed its folder's tests but broke the privileged-database allow list.** The weekly learning job used `PrivilegedDatabase`; only the full unit suite (`pnpm test`) catches the allow list. Rule: run the full API unit suite before pushing any change that adds a scheduler or a privileged read.
- **A second dialog in a shared card broke three other channels' e2e specs.** The learn-from-chats consent dialog (a `ConfirmDialog`, always in the DOM) went into the Instagram/Facebook account card; specs that clicked `card.getByTestId('confirm-accept')` for Disconnect then matched two buttons. Only the new spec had been fixed locally. Rule: when a component adds an existing test id inside a shared container, grep every e2e spec that uses that container and run them; scope dialog buttons to `getByRole('dialog')`.
- **Specs called state helpers outside a tenant context; only CI's strict RLS run caught it.** `test:rls:strict` needs a role-creating DB user, so it does not run locally; the learning specs asserted through a raw `LearningState` and called `service.onConnected` directly. Rule: in integration specs every object that touches the app client is wrapped with `tenantScoped(…, { tenantArg })`, including helpers used only for assertions.
- **A type-only import of an injected class turned a feature off silently.** `import type { KnowledgeService }` in the agent service made decorator metadata `Function`; `@Optional()` then injected `undefined`, so knowledge search never ran in a chat since phase 6, and every spec passed because specs build the service by hand. Rule: a class Nest injects by type is imported as a value; `@Optional()` dependencies the feature needs are asserted in `app.startup.integration.spec.ts` (the only spec that uses real DI).
- **"Every detail known" was treated as "the customer answered the contact question".** The request-details step moved on to the phone step or the hand-over on any message once all details were stored, so a product question after the phone question was handed over (real chat) or got the phone question again (test chat, which keeps no `phoneRequested` row). Rule: a step that waits for an answer moves on only on evidence from this message (a detail given now, a contact given now, an explicit intent), never on state alone; and a test-chat path must derive every per-conversation signal the real path reads from the database (here from its own history), or it diverges.
- **A "never repeat a line" backstop in the shared `finish()` swapped a deliberate re-ask.** It replaced every reply equal to the previous bot message, so the booking flow's "write your phone again" after a voice transcript became the offer-operator line; only `src/agent` integration specs were run locally, CI's `src/actions` spec caught it. Rule: a guard in a path every reply passes through is scoped to the replies it is meant for (here: template fallbacks), and a change to `finish()`/shared reply code runs the full integration suite (`pnpm test:integration`) before the push.
- **The knowledge embedding model was missing from the paid price lists, so every knowledge search failed silently.** Retrieval embeds each question through `MeteredLlm`, which refuses an unpriced model; `gemini-embedding-2` was priced only in `routing-free-2026-10-23`, so on staging (`routing-gemini-paid-2026-11-09`) every search returned `UNAVAILABLE` and the software bot only asked the staff count and the phone (owner: "faqat 2 ta gapni qaytaryabdi"). Unit tests used the hashing embedder under a free list and never saw it; a Gemini simulation found it (2026-12-03). **Rule:** every model the app calls through `MeteredLlm` (chat, embeddings, transcription) must be priced in every price list it can run with; check it with a test over the lists, and log loudly at startup when it is not.

## 2026-12-03

- **Unit tests passed but five changed API files failed Prettier.** Two consecutive runs on `feat/answer-then-step` failed `format:check` after coverage, so the quality job skipped its build. Run `pnpm format:check` after the last edit before committing, including edits to tests and simulation helpers.

## 2026-12-04

- **The CRM assistant confirmed a completed handover without contact information.** An earlier phone question satisfied the one-ask rule and skipped the contact step. Qualifying a request and capturing its contact are separate conditions. Test the path with an earlier contact question, a price follow-up and no new phone or username.

## 2026-12-05

- **Phone-request suppression covered only the current reply and slot questions.** Review of `88e35fa8` found that a model-worded phone request did not set `phoneRequested`, allowing a later automatic repeat; a choice question with all slots filled could also receive an extra phone request. **Rule:** preserve the existing request marker for model-worded requests too, and test questions outside slot filling as well as declines in each supported script before claiming one contact request per conversation.

## 2026-12-07

- **Staging bot asked request details after small talk, repeated one question three times, and answered a price question with the contact purpose.** Scripted sims started from a business question, so the greeting → "yaxshi" path and a repeated price question were never run. The test chat sent no prior turns, so "asked once" never applied there. **Rule:** before claiming a conversation fix, replay the owner's exact screenshot turns as unit tests, including small talk, a repeated question and "yo'q" after a contact ask. Keep the test chat's turn signals the same as a real chat's.

## 2026-12-08

- **A software-only fix leaked into every pack.** The 2026-12-07 clarification template asked "which system or process", wording made for software@1. It sat in the shared locale pack, so an education customer asking for a course got it. When it was due a second time, `unrepeated()` replaced it with the operator offer the owner had complained about. **Rule:** a template in a locale pack or a core prompt is domain-neutral. Domain wording goes in the pack. A behaviour fix for one pack is tested on at least one other pack (education, travel) before release.
- **A "?" regex decided the route.** `asksQuestion = /[?？؟]/` in the knowledge turn, and the PR #50 general-question gate, sent "bilimlar bazasida qanaqa kurslar bor" (labelled availability) to a bare detail ask, but the same text with "?" to the knowledge list. Tests had always scripted the "?" form. **Rule:** routing never reads punctuation, case or emoji. Use the extractor's intent and the slots. Every routing test runs the same words as `x`, `x?`, `x!`, `x.`, `x???` and upper case, and expects an identical result (`agent/punctuation-invariance.spec.ts`).

## 2026-12-09 (PR #56)

- **A spec called a controller directly, outside any tenant context.** `operator-telegram-link.integration.spec.ts` passed locally but failed `test:rls:strict` in CI (TenantContextError). Production sets the tenant at the HTTP edge and the webhook uses `runWithTenant`; only the spec lacked it. **Rule:** a new integration spec that calls a controller or service directly wraps the call in `runWithTenant` (or `tenantScoped`); `test:rls:strict` runs every integration spec in CI and cannot run locally without a role-creating DB user.

## 2026-12-12

- **Knowledge routing was tested only before catalog slots were filled.** A general travel question reached `knowledge_search` before the destination was known, but after the destination was filled it fell through to catalog search and contact capture; staging showed “Katalogdan qidirdi” while knowledge-search counters stayed at zero. **Rule:** cover knowledge routing with both missing and already-filled search/handover slots, and assert the retrieval tool was actually called.
- **A follow-up routing fix changed every catalog pack.** Making all `details` questions search the knowledge base fixed travel but broke four existing education-pack tool-flow tests. **Rule:** when routing is intended for one pack, make it an explicit pack opt-in and retain unit coverage for the unchanged packs.
- **MFA E2E assumed its clock advanced while one login step was in use.** A future TOTP step was accepted for login, but the test runner's step stayed fixed for 35 seconds and a later code was outside the server's ±1 window. **Rule:** use strictly increasing TOTP steps that remain inside the verifier's allowed window; retry enrollment at the current step if its initial code expires.

## 2026-12-14: format with the project script, not bare Prettier

- **Mistake.** `npx prettier --write` from `apps/api` used default options and rewrote every quote in three files; CI `format:check` failed on PR #70.
- **Rule.** Format with `pnpm format` and run `pnpm format:check` before each commit.

## 2026-12-14: test a reply in the customer's language, and a page at a small height

- **Mistake.** ADR 114 was measured with verbatim matching, so sending Uzbek text to Russian and English customers passed; hidden `sr-only` text and an unwrapped page stretched the document on staging.
- **Rule.** A new reply path gets a non-Uzbek case. A new page or scroll list is checked for `scrollHeight <= innerHeight`.

## 2026-12-14: a choice between stored answers needs their questions

- **Mistake.** The model chose among answer texts alone, so a reply written for another question looked relevant.
- **Rule.** Give a selecting model the context the text was written for; probe it with a multi-turn chat, not only single messages.

## 2026-12-14: test the messages nobody wrote an answer for

- **Mistake.** The eval used stored questions and near variants (42/42), so free-form follow-ups in the middle of a conversation were never read; they got one canned line.
- **Rule.** Before release, send off-script messages from each conversation stage and read every reply, not only the pass count.

## 2026-12-14: a probe must read data the way production stores it

- **Mistake.** A retrieval fix was "verified" with a script that supplied the missing field itself; on staging it did nothing.
- **Rule.** Test a data-path change through the real writer (or an integration test with the same row shape), and check it on staging before calling it fixed.

## 2026-12-14: a global CSS rule must be checked against what it also matches

- **Mistake.** `position: relative` on every scrolling box also hit modal `<dialog>`s; the click-through only checked that they opened, on unscrolled pages.
- **Rule.** For a global style, grep every class it selects; a dialog check asserts it is in the viewport with the page scrolled.

## 2026-12-14: stored business text carries its own contact ask

- **Mistake.** Contact-ask rules covered only asks the code appended; 491 of 500 stored answers end with their own ask, and the test chat never remembered a typed number. Test dialogues never gave a number and then went on.
- **Rule.** A rule about what the bot says applies to stored texts too; every contact test continues the dialogue after the number is given.

## 2026-12-14: a fix made every later turn repeat "request accepted"

- **Mistake.** Counting a number from history (PR #77) made the collect-then-hand-over step fire again on each later turn. No test continued past completion.
- **Rule.** A change to what counts as "known" is tested with a dialogue that goes on after the request completes.

## 2026-12-14: a second closed dialog broke the deploy run

- **Mistake.** An always-mounted second `ConfirmDialog` duplicated `confirm-accept`; e2e runs only after the push to pilot, and it was not run locally before release.
- **Rule.** A panel UI change runs its Playwright spec locally before the PR.

## 2026-12-15: a live eval emptied the key the staging bot runs on

- **Mistake.** Thousands of live model turns ran on the repo `.env` Gemini key without checking that it shares the staging prepay balance; the spend was estimated from a stale figure. Staging stopped answering.
- **Rule.** Before a live run, state the estimate from the measured cost per turn and ask whether the key is the live one; stop at an agreed amount.

## 2026-12-15: opening hours were treated as a schedule

- **Mistake.** Any passage with `HH:MM` was excluded from sourcing numbers, so "when are you open?" handed over; no test asked it against a passage with hours.
- **Rule.** A guardrail exclusion is tested with the ordinary business answer it might catch.

## 2026-12-15: failover did not cover an empty balance

- **Mistake.** Failover was tested with 401/429/5xx only; 402 fell into "invalid request", which never fails over.
- **Rule.** A new provider status seen in the wild gets a mapping test before the failover is trusted.

## 2026-12-15: a switch that could never work

- **Mistake.** Weekly learning had its consent only on Meta account cards; Telegram-only tenants saw it on and got nothing.
- **Rule.** A feature that needs consent is reachable from where it is switched on, and is tried with a tenant that has only Telegram.

## 2026-12-15: an integration test pushed without running it

- **Mistake.** The new case assumed a tenant without consent, but the fixture grants it; PR checks do not run integration tests, so it failed only on the push run.
- **Rule.** Read the fixture before asserting an initial state; say when an integration test was not run, and watch the push run for it.

## 2026-12-15: a boot-time query without a tenant

- **Mistake.** The new start-up role check ran a plain `$queryRaw`; under `RLS_CONTEXT_MODE` warn/strict that is a tenant-less statement, so the background RLS integration test failed on the push run (strict mode would have refused it).
- **Rule.** A statement that reads no tenant data runs under `runAsProbe`. For a change that touches boot, the database or RLS, run the full CI by hand on the work branch (`gh workflow run CI --ref <branch>`; it cannot deploy) before the PR is merged.

## 2026-12-17: `pnpm format` run from the repo root reformatted the whole monorepo

- **Mistake.** `cd` to the repo root, then `pnpm format` (the project's own script, correctly named) rewrote the line endings of roughly 1,300 files across `apps/api`, `apps/web` and `packages/shared` that this session never touched — on this Windows checkout (`core.autocrlf=true`), Prettier's LF output differed from every file's checked-out CRLF, so the formatter "fixed" files far outside the change set. Caught by `git status` before committing; the untouched files were restored with `git checkout --` and only the intended files kept.
- **Rule.** Run a formatter from inside the package being changed, or pass it the exact changed files (`git diff --name-only -- '*.ts' '*.tsx' '*.css' '*.json' | xargs pnpm exec prettier --config <path> --write`), never the bare repo-root script. After formatting, `git status` must show only the files meant to change; anything else is reverted before committing.

## 2026-12-17: the dev server never bound where the browser could reach it, on Windows

- **Mistake.** `server.mjs` reads `process.env.HOSTNAME ?? '127.0.0.1'` as an override, but Windows always sets `HOSTNAME` to the computer name; Node resolved that name to the machine's LAN IP, so the server listened on `192.168.0.100:3000`, not `127.0.0.1`/`localhost`, and `http://localhost:3000` refused to connect. Separately, this environment's Turbopack crashed processing `globals.css` (`node process exited... 0xc0000142`) on every attempt, confirmed unrelated to any code change (the same crash reproduced with `git stash` on an untouched `globals.css`) — `TURBOPACK=0` (classic webpack) avoided it.
- **Rule.** On Windows, start the dev server with `HOSTNAME=127.0.0.1` explicitly if `localhost` must reach it (an env var happens to be set by the OS, not the deploy config, this code was meant to read). If Turbopack fails to spawn a worker on `next dev`, try `TURBOPACK=0` before assuming the code is at fault, and confirm with an unmodified file before blaming the change in front of you.
- **A visual pass widened pages at 320px and failed e2e on the push.** A decorative glow with negative side insets and a `-mx-2` hover row broke `findOverflow` (which counts elements clipped by `overflow: hidden`); unit tests and PR checks did not run it. **Rule:** after any layout or styling change, run `findOverflow` on the changed pages in Chromium (e2e, or a web-only run with the API mocked) before pushing; no negative side insets or margins.
- **A merged change never reached the site.** The push CI on the deploy branch failed, so publish and deploy were skipped without a notice to the owner; PR checks had been green. **Rule:** after a merge to the deploy branch, check that the push run passed and `deploy-staging` ran before saying a change is live.
