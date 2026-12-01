# Tasks for GitHub Copilot

Small, well-bounded tasks for GitHub Copilot (VS Code agent mode). Claude reviews each branch before it is released.

## Rules for every task

- Read `AGENTS.md` and `docs/AGENT_LESSONS.md` first.
- One task per branch, named as given below. Start it from `feat/agents-wip-2026-11-28`.
- Commit locally. **Do not push.** Claude reviews, fixes and releases.
- No hardcoded UI strings: add keys to `apps/web/src/i18n/{en,ru,uz-Latn}.json` (all three).
- Format with `pnpm exec prettier --config packages/config/prettier.json --write <files>`.
- Run the checks listed in the task and paste their summary lines into the commit message. Never claim a check you did not run.
- No secrets, server names, customer data or absolute local paths (`/Users/...`) in code, tests, docs or commit messages.

## T1. Web unit tests fail on Node 26 (`localStorage` undefined)

- Branch: `copilot/t1-node26-localstorage`
- Problem: on Node 26, `pnpm --filter @agentcore/web exec vitest run` fails 9 tests in `src/lib/app-updates.test.ts` and `src/components/sales-site.test.tsx` with `Cannot read properties of undefined (reading 'getItem')`. They pass on Node 24 (CI).
- Goal: the same tests pass on Node 24 and Node 26 without changing what they assert. Fix the test setup (vitest config or setup file), not the product code, unless the product code itself breaks on Node 26.
- Checks: web `vitest run` (all pass), `pnpm exec tsc --noEmit -p apps/web`, ESLint on changed files.

## T2. CRM: one row of tabs instead of two

- Branch: `copilot/t2-crm-one-tab-row`
- Problem: the CRM page shows two tab rows above the board: `Leads / Tasks / Calls / Report`, and under it `Leads / People`. It costs vertical space and repeats "Leads".
- Goal: a single row: `Leads / People / Tasks / Calls / Report` (same URLs and permissions as today; owner-only items stay owner-only). Keyboard navigation and `aria-current` work as before.
- Checks: web unit tests, web typecheck, `pnpm --filter @agentcore/web exec playwright test e2e/layout.spec.ts e2e/a11y.spec.ts` (layout gate: 320 to 1920 px, en/ru/uz-Latn, no overflow).

## T3. Slightly larger body text

- Branch: `copilot/t3-body-text-size`
- Problem: operators read the app 8 to 9 hours a day; body text is 14 px in most lists and cards.
- Goal: body and list text 15 px (headings scale accordingly), keeping the layout gate green. Change the shared tokens or base styles in `apps/web/src/app/globals.css` / shared UI components, not page by page.
- Checks: as in T2, plus before/after screenshots of Today, Inbox and CRM at 1440 px attached to the commit description (not committed).

## T4. Measure `/leads` navigation time

- Branch: `copilot/t4-leads-timing`
- Problem: opening CRM (`/leads`) from the sidebar feels slow; nobody has measured it.
- Goal: a Playwright spec that signs in (use `e2e/helpers.ts`), clicks the CRM menu item and records time to the first visible lead column, five runs, median and worst printed. Measurement only: do not change product code in this task. Add the numbers to the commit message.
- Checks: the new spec passes locally; ESLint on it.
