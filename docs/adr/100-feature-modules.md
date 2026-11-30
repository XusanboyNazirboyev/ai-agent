# ADR 100 — Feature modules for the HTTP API

- **Status:** Accepted (owner 2026-11-30, after the read-only Learnix comparison).
- **Context:** `apps/api/src/webinbox/` grew into a catch-all: 35 controllers, 26 of them writing to Prisma directly, controllers of 800–1,070 lines, and unrelated features (channels, knowledge, leads, team, telephony) side by side. Learnix (the owner's NestJS project) keeps one folder per feature with a thin controller, a service and DTOs, which the owner finds easier to read.

## Decision

1. HTTP features live in `apps/api/src/modules/<feature>/`:
   ```
   modules/<feature>/
     <feature>.module.ts
     <feature>.controller.ts   # guard + parse input + call the service; no Prisma
     <feature>.service.ts      # business logic and database access, tenant-scoped
     dto/<name>.dto.ts         # zod schemas (the project's validation library)
     <feature>.rules.ts        # optional: pure decisions, unit-tested
   ```
   A feature with several controllers keeps them in the same folder (`channels-connect/telegram.controller.ts`, …).
2. The engine layers stay where D8 puts them: `core/`, `packs/`, `connectors/`, `channels/` (messenger adapters), `locales/`, `llm/`, `persistence/`. `modules/` is only the operator-facing API.
3. Every controller handler declares its access: a guard (`@UseGuards`) or an explicit public marker. `architecture.spec.ts` fails on a controller without one, so a forgotten guard cannot ship (Learnix gets this from a global guard; ours differ per surface, workspace vs Console vs webhooks).
4. Migration is by slice, behaviour unchanged, tests moved with the code, one slice per commit. Order: channel connect (Telegram, Instagram, Facebook, channel list) → knowledge (documents, FAQ, gaps) → leads (leads, lead pipeline, pipelines) → contacts and people → team and auth → the rest. `webinbox/` is deleted when empty.

## Consequences

- No rewrite and no API path change; the web app is unaffected.
- Files over ~600 lines are split when their slice moves (controller logic to the service, pure rules to `*.rules.ts`).
- Not adopted from Learnix: per-query manual tenant filters (we keep RLS), public file storage, `db push`, no CI.
