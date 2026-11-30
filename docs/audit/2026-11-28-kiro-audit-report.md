# AgentCore — to'liq audit hisoboti

**Sana:** 2026-11-28  
**Rejim:** faqat read-only (hech qanday fayl tahrir qilinmagan, hech nima qo'shmagan)  
**Asl katalog:** `/Users/xusanboynazirboyev/Documents/Projects/ai-agent`  
**Holat:** buyruq `git status` o'rnatilgan Branch: `feat/dev-mock-connector` (origin'dan 8 commit orqaga)

---

## 1. Loyiha umumiy tavsifi

AgentCore — universallashgan AI sotish/qo'llab-quvvatlash agent platformasi. Bitta yadro (core), har bir mijoz (tenant) uchun alohida Domain Pack + CRM Connector + Locale Pack + konfiguratsiya orqali sozlanadi.

**Stack (AGENTS.md, package.json):**
- TypeScript strict, NestJS (API), Next.js 16 App Router (Web)
- PostgreSQL + pgvector, Prisma ORM, Redis + BullMQ
- pnpm monorepo: `apps/api`, `apps/web`, `packages/shared`, `packages/config`
- API port: 4000; test runner: Vitest; web e2e: Playwright

**Papka tuzilishi (kattalashtirilgan):**
```
apps/api/src/{actions,agent,background,channels,config,connectors,core,dev,followup,
generated,graphify-out,handover,health,http,knowledge,leads,llm,locales,main.ts,
observability,packs,persistence-shared.spec.ts,persistence,queue,secrets,speech,webinbox}
apps/web/src/{app,components,csp.test.ts,csp.ts,i18n,lib,proxy.ts}
packages/shared/src/{connector-config,currency-codes,domain-pack,index,normalization,
persistence-schemas,transliteration}
packages/config/{eslint.config.mjs,package.json,prettier.json,tsconfig.base.json}
docs/{spec/00-12, adr/000-031, connectors, locale-review, design, evidence, research,
PROGRESS.md, PHASE4_COMPLIANCE.md, DEFECTS.md, ...}
```

**Qarorlar (D1–D22):** barchasi "LOCKED DECISIONS"; D15 (LLM vendor) va D22 (UI tillari) `[OPEN]` qoldirilgan. ADRlar 000–031 mavjud (AGENTS.md'da "latest: 024" deb yozilgan — bu 7 ta ADR orqaga, eslatilgan qator).

---

## 2. Git branch va ishchi darxat holati (read-only)

**Mavjud branchlar (~80 ta):** `main`, `backup/main-checkout-wip-2026-11-16`, `chore/agents-md`, `chore/followups-2026-11-19`, `dev/telegram-session-script`, `docs/agents-md-rule-10`, `docs/bitrix24-connector-plan`, `docs/bitrix24-stage-sync`, `docs/close-phase-7-3`, `docs/def-007-status`, `docs/i18n-audit-en-033`, `docs/i18n-audit-ru-032`, `docs/i18n-audit-uz-031`, `docs/i18n-review-013`, `docs/i18n-review-020`, `docs/i18n-review-030`, `docs/telegram-dev-runbook`, `docs/telegram-live-evidence`, `docs/video-knowledge`, `feat/agent-latency`, `feat/amocrm-connector`, `feat/analytics-report`, `feat/bitrix24-lead-sink`, `feat/call-analysis`, `feat/chain-2026-11-11`, `feat/channel-secret-store`, `feat/click-payments`, `feat/connector-roles`, `feat/connector-roles-web-017`, `feat/console-overview`, `feat/crm-connect-ui`, `feat/crm-stage-sync`, `feat/dev-mock-connector` (jory), `feat/dev-test-account-script`, `feat/effective-agent-mode`, `feat/effective-mode-parity`, `feat/erase-contact-ui`, `feat/eval-case-diagnostics`, `feat/gemini-paid-pricing`, `feat/instagram-dm-agent-reply`, `feat/instagram-oauth-connect`, `feat/integration-2026-11-07`, `feat/integration-2026-11-10`, `feat/knowledge-faq-import`, `feat/knowledge-only-tenants`, `feat/lead-archive`, `feat/lead-page`, `feat/leads-sticky-headers-022`, `feat/manual-leads`, `feat/p0-6-retention`, `feat/p0-7-rls-enforcement`, `feat/p0-hardening`, `feat/p1-1-person`, `feat/p1-1-person-slice-a/b/cd`, `feat/p1-2-inbound-processor`, `feat/p1-3-pipelines`, `feat/p1-3b-funnel`, `feat/p1-5-tags-api`, `feat/p1-5-tags-fields`, `feat/p1-9-csv-export`, `feat/person-erase-ui-010`, `feat/person-merge-ui-009`, `feat/person-ui-005`, `feat/phase7-3-analytics-page`, `feat/phase7-3-observability`, `feat/phase7-4-universality`, `feat/pipelines-web-015`, `feat/plain-words-025`, `feat/platform-console`, `feat/production-pilot`, `feat/public-site`, `feat/role-menu-026`, `feat/self-serve-signup`, `feat/spreadsheet-catalog`, `feat/stt-groq`, `feat/tasks-page`, `feat/telegram-enable-drop-pending`, `feat/tts-voice-notes`, `feat/ui-words-menu`, `feat/voice-adapters`, `feat/voice-nest`, `feat/voice-ports`, `feat/web-api`, `feat/web-design-pages`, `fix/agent-code-fixes`, `fix/def-001-shown-offers-canonical-id`, `fix/def-005-labelled-price-replies`, `fix/def-008-bullmq-test-isolation`, `fix/flaky-e2e`, `fix/i18n-audit`, `fix/kiro-audit-2026-11-28`, `fix/kiro-audit-ui-2026-11-28`, `integ/coordinator`, `integrate/chatgpt-audit-2026-11-13`, `integrate/staging-roles-2026-11-13`, `integrate/ui-2026-11-13`, `review/k016-leads-redesign`, `review/k017-connector-roles-web`, `review/p1-9-csv-export`, `slice1c/free-baseline`, `test/a11y-new-screens`, `test/api-core-gaps-006`, `test/archive-e2e-023`, `test/archive-unit-024`, `test/catalog-sheet-e2e-029`, `test/catalog-sheet-unit-028`, `test/connector-roles-e2e-018`, `test/e2e-robustness-019`, `test/leads-add-e2e-021`, `test/spreadsheet-adversarial-027`, `test/web-gaps-007`, `test/web-gaps-008`, `web/design-pages`, `web/phase7-3-analytics-wip` + ularning origin nusxalari.

**Joriy branch:** `feat/dev-mock-connector`, `origin/feat/dev-mock-connector` dan 8 commit orqaga (fast-forward mumkin).

**Ishchi darxat (read-only, hech nima o'zgarmagan):**
- O'zgartirilgan (unstaged): `apps/api/src/main.ts`, `apps/api/src/webinbox/inbox-read.service.ts`
- Kamtetilmagan (untracked): `apps/api/src/channels/inbound/`, `apps/api/src/channels/voice/`, `apps/api/src/channels/http/`, `apps/api/src/channels/speech/`

**Eslatma:** kamtetilmagan papkalar (`inbound`, `voice`, `http`, `speech`) .gitignore'dan chiqib ketgan, lekin commit qilingan emas. Ular olib tashlanishi kerak yoki gitignore'ga qo'shishi kerak (faqat tavsiya, o'zgartirish qilinmagan).

---

## 3. Bo'lim bo'icha audit natijalari (faqat statik tekshiruv; testlar ishga tushirilmagan)

### 3.1 Channels va Connectors (`apps/api/src/channels/`, `apps/api/src/connectors/`)

**Arxitektura:** Kanallar raw webhook'larni channel-neutral `InboundQueueEvent`/`OutboxEvent` ga aylantiradi (D6 — channel adapter). Per-conversation tartib `pg_advisory_xact_lock('agentcore:<tenantId>:<conversationId>')` orqali ta'minlanadi. Idempotency — kanal xabari ID bo'yicha (Telegram `update_id`, Instagram `mid`). Connectorlar CRM ma'lumotlarini canonical model (`CatalogItem`, `Offer`, `Lead`, `Booking`, `Contact`) ga tarqatadi (D9). Outbound xavfsizlik — SSRF himoya, HTTPS-only, maxResponseBytes, pinned DNS (ADR 006). Yozish idempotentsligi — claim/finish/abandon lease (ADR 023).

**Bular topildi (buglar/xatolar, statik):**
1. **BullMQ prefix/namespace yo'q** — `apps/api/src/queue/redis-options.ts:13-22` da `prefix` sozlanmagan. `agentcore-telegram` va `agentcore-catalog-sync` quyilari default `bull` namespace'dan foydalanadi. Per-run/test isolation (mavzu `telegram.bullmq.per_run_isolation`, `namespace_cleanup_safety`) bajarilmagan. Test runs bir-birini bosib ketishi va xuddi shu Redis DB ni ulashgan tenantlar orasida kalit to'qnashishi xavfli.
2. **Instagram webhook fan-out/DoS** — `channels/instagram/instagram-normalizer.ts:84-109` bir webhookda 100 body × 100 entry × 100 messaging = 10 000 event qayta ishlaydi, har biri alohida DB tranzaktsiyada, per-tenant rate limit oldindan qo'llanilmaydi.
3. **`telegram-sender.ts:75` keng catch** — barcha xatolar (maslan `TypeError`) `TelegramAmbiguousSendError` ga o'tkaziladi, dasturiy xatolar yashirinadi.
4. **`instagram-graph.ts:124` sessiz JSON parse yuksatiladi** — `response.json().catch(() => undefined)`; body `undefined` bo'lib ketishi mumkin, downstream type xatosi.
5. **`bitrix24-connector.ts:140-144` promise caching race** — `this.leadsEnabled ??= this.validateConfiguration().catch(...)` bir xil vaqtda bir necha `createLead` chaqirishi `validateConfiguration()` ni ikkatadan ishga tushira oladi.
6. **`tenant-connector-loader.ts:40-43` `listActive()` da `tenantId` filtri yo'q** — barcha faqat connectorlar qaytariladi; `catalog-sync.queue.ts:141` da har bir connector uchun sync rejalashtiriladi (sistemaviy rejala qilish deb hisaqlanadi, lekin chegara o'tishi mumkin).
7. **`telegram-webhook.service.ts:295-303` P2002 catch-all** — faqat `inboundEvent` dedup cheklovi uchun emas, barcha P2002 xatolar 'duplicate' deb qaytariladi, boshqa unikal-chekalvi xatosi yashirinadi.
8. **`telegram-queue.runtime.ts:128-139` kechirilgan holat carrera** — `publishPending()` 60s dan eski `PROCESSING` va `attempts < 5` bo'lgan `FAILED` event'larni qayta `PENDING` ga qaytaradi. 60s dan uzun agent turn qayta ishlansa, takrorlash xavfi bor.
9. **`telegram-normalizer.ts` `.passthrough()`** — noma'lum maydonlar o'tkazib yuboriladi (kam xavfli, lekin schema o'zgarishi uchun himoyaless).

**Optimallashtirish tavsiyalari:**
- `redis-options.ts` ga konfiguratsion `prefix` qo'shish (test uchun per-run avtomatik prefix, production da `'bull'`); barcha BullMQ komponentlar (Queue, Worker, QueueEvents, FlowProducer) bitta prefix'ni ulashishi kerak.
- Tenant-aniq concurrency cheglari (bir ko'p hajmli tenant boshqa xodimlarni qamamasligi kerak).
- Telegram worker concurrency (8) va catalog sync (2) ni monitoring orqali tenglashtirish.
- Exhausted outbox event'lar uchun dead letter queue (hali 5 urinishdan keyin faqat `FAILED` deb belgilanadi).
- `sourceHash` (SHA-256 `stableStringify`) orqali o'zgarilmagan catalog yozishlarni o'tkazib yuborish allaqachon juda yaxshiyilاش — saqlanishi kerak.

**Qoidalar bilan muvofiqlik (AGENTS.md):** qaydalar 1,2,3,4,5,7,8 mostly compliant. Kamchiliklar: qoida 3 (`listActive()` — `tenantId` yo'q, dasturiy izoh bilan), BullMQ per-run isolation (mavzu chegarasi).

---

### 3.2 Core, Agent, Packs (`apps/api/src/core/`, `apps/api/src/agent/`, `apps/api/src/packs/`)

**Arxitektura:** `runAgentTurn()` (`agent-turn.ts:223`) barcha turnlar uchun bitta kirish nuqtasi. Pipeline: til aniqlash → slot'lar → handover intents → search (orthografik variant qayta urinish + relaxed search) → model draft (STRONG tier) → guardrail + bir marta qayta yozish → verified quote fallback → HIGH_VALUE handover. Natijalar: `ASKED_SLOT | ANSWERED | NO_RESULTS | HANDOVER | FALLBACK | CLARIFICATION_REQUIRED | ACTION_PROPOSED/CONFIRMED/DECLINED`. Agent mode: `OFF | SHADOW | LIVE`, `OPERATOR_HANDOVER_NOTIFIER_AVAILABLE = false` (LIVE faqat local dev'da). Dialog holati: `BOT_ACTIVE | WAITING_OPERATOR | OPERATOR_ACTIVE | CLOSED` (state-machine). LLM budget ledger — atomic `pg_advisory_xact_lock`, RESERVED→UNKNOWN qaytarish. Til aniqlash — lexikal heuristik, hali kalibratsiya qilinmagan. Barcha 4 til (uz-Latn, uz-Cyrl, ru, en) `beta` statusida, `nativeReviewed: false`.

**Bular topildi:**
1. **Uncaught search/tool xatolari** — `agent-turn.ts:618` va `:894` da `BudgetExhaustedError`/`LlmError` bo'lmagan boshqa xatolar `runAgentTurn`dan chiqariladi, yuqori darajada xatolik siyosati yo'q.
2. **Handoverda operator xabar berilmaydi** — `agent-mode.ts:26` (`OPERATOR_HANDOVER_NOTIFIER_AVAILABLE = false`), `safety.ts:21` (`operatorNotified: false`). Phase 5 hali qurilmagan.
3. **Pricing catalog muddati tekshirilmaydi** — `gemini-paid-2026-10-29` 2026-12-31 ga tugaydi, faqat izoh (`PROGRESS.md:11-12`); `llm.factory.ts:119` `LLM_PRICING_VERSION` ni muddat tekshiruvsiz ishlatadi.
4. **Travel packda `leadScoring` yo'q** (`travel.pack.ts`) — buyurtma-muqaddas chegarasi yo'q (PROGRESS.md:31 bilan mos).
5. **Til aniqlash heuristik va o'lchamlanmagan** — `language.ts:41` (`calibrated: false`), barcha tillar beta, native-review yo'q.
6. **Regenerationda vosita qayta olib tashlanadi** (`agent-turn.ts:703-741`) — vaqtincha narx olinishida xatolik bo'lsa qayta urinish emas, handover. Niyaziyroq, lekin qayta tiklanish kam.

**Optimallashtirish:**
- LLM tier routing (FAST/STRONG) — qisqa/kam xavfli turnlar (salom, opt-out, tasdiq/rad) codeda allaqachon boshqalanadi; kichik model orqali FAST katta hajmdagi turnlarni tezlashtirish mumkin.
- Knowledge RAG caching — har turn'da query qayta embedlanadi va passage qayta olinadi; `(query, model, index)` bo'yicha embeddings/passage natijalarini keshlash kerak.
- `respond()` vosita tsikli sekvatsial; parallel vosita chaqirishi shartnomaga o'zgartirish talab qiladi.
- Transliteration (`normalizeForMatching`) har enum matchda ishlaydi — profil qilish kerak agar turn kechikishi ko'p bo'lsa.

**Qoidalar:** qoida 1 (core ichida vertikal/CRM kod yo'q — `architecture.spec.ts` golden test), qoida 2 (narxlar faqat tool natijasidan, `{{F<n>}}` render), qoida 3 (`tenantId` bortha), qoida 4 (secret'lar log qilinmaydi), model policy (fable/best/Mythos yo'q). Kamchiliklar: D14 (eval faqat scripted, live-model ishlashtirilmagan), D18 (tilar hali beta).

---

### 3.3 Persistence, Queue, Leads, LLM, Locales (`apps/api/src/persistence/`, `queue/`, `leads/`, `llm/`, `locales/`, `prisma/`)

**Arxitektura:** Postgres + pgvector + Prisma (D10 hibrid kirish: sinxronlashtirilgan nusxa qidiruv uchun, narx/mavjudlikning jonatdan tekshiruvini kod orqali). BullMQ Redis. Barcha tenant-maydonli modelda `tenantId` bor va `@@unique([tenantId, id])`, `@@index([tenantId, ...])` mavjud. Canonical model: `CatalogItem`, `Offer`, `Booking`, `Lead`, `Contact`, `Conversation`, `Message`, `Handover`, `ShownOffer`, `Quote` va boshqalar. Lead idempotency key `lead:<conversationId>`. LLM provider abstraction: `routing/`, `provider-presets.ts`, `pricing-catalog.ts` (resmi URL + sana bilan, secret yo'q).

**Bular topildi:**
1. **BullMQ prefix yo'q** — `queue/redis-options.ts` da `prefix` sozlanmagan ( yuqoridaroq).
2. **Seed'da hardcoded narxlar** — `prisma/seed.ts:298` (`0.1`/`0.2`); `seed-safety.ts` faqat `NODE_ENV === 'production'` da bloklaydi, staging'da o'tishi mumkin. `validFrom: 2019`/`validUntil: 2020` yoki `validUntil: null` stale namunalar bor.
3. **`KnowledgeChunk.embedding` pgvector indexi yo'q** — `schema.prisma:1006` (`Unsupported("vector")?`), `@@index([tenantId, embeddingModel])` bor lekin vektor index (HNSW/IVFFlat) yo'q. RAG qidiruv O(N) bo'ladi.
4. **`catalog.repository.ts:31-36` `list()` paginatsiya yo'q** — katta kataloglar uchun xavfli.
5. **Env vars boot tekshiruvsiz** — `prisma.service.ts:15-19` `POSTGRES_*` vars qiymatlari `undefined` bo'lsa birinchi so'rovda xatolik, bootda emas.
6. **`shown-offers.service.ts:71-82`** — cross-tenant bloklanadi (tenantId outer where bor), xavfsiz.
7. **`lead-sync.service.ts:331-340` `scanDue()` sekvatsial** — har bir overdue lead alohida queue qilinadi; `createMany` batch bo'lishi kerak.

**Optimallashtirish:**
- `catalog.repository.ts:31-36` ga `take`/`cursor` paginatsiya qo'shish.
- `knowledge_chunks.embedding` ustuniga pgvector index (HNSW/IVFFlat) qo'shish, `tenantId` + `embeddingModel` bilan birga.
- `AgentTurn.@@index([status, leaseExpiresAt])` ga `tenantId` qo'shish (`schema.prisma:390`).
- `lead-sync.service.ts` da outbox insertlarni `createMany` batch qilish.
- Pool `max`/`idleTimeoutMillis` sozlamalarini tekshirish (`postgresPoolOptions` config'dan).
- Catalog/pricing uchun read-through kesh (`pricing-catalog.ts` allaqachon import vaqtida yuklanadi — yaxshi).
- Read replica routing qo'shish (hammasi bitta PrismaClient'dan o'tadi).

**Qoidalar:** qoida 3 compliant, qoida 5 compliant (migration tarixi 21 migration + `migration_lock.toml`, hech qanday reset/drop/truncate yo'q), qoida 4 compliant (secret'lar log qilinmaydi). Kamchiliklar: D10 (hybrid access partially verified), D18 (tilar beta).

---

### 3.4 Web, Shared, Config (`apps/web/src/`, `packages/shared/`, `packages/config/`)

**Arxitektura:** Next.js App Router + Tailwind + shadcn/ui + TanStack Query v5 (D20), SSE + REST. UI i18n: `uz-Latn`, `ru`, `en` (D22), `intl-messageformat` ICU. CSP (ADR 021): per-request nonce, `object-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'`. Trust boundary (`trust-boundary.mjs`) client IP spoofing'dan himoya qiladi.

**Bular topildi:**
1. **Hardcoded UI strings / D22 burlanishi:**
   - `apps/web/src/components/conversation-list.tsx:167-169` — raw til kodlari `['uz','ru','en']` `<option>{id}</option>` da, tarjima emas.
   - `apps/web/src/components/faq-dialog.tsx:129-134` — bunday xuddi shu.
   - `apps/web/src/components/document-dialog.tsx:188-192` — bunday xuddi shu.
   - `apps/web/src/app/layout.tsx:23` — `<html lang="en">` hardcoded, client-ga `useEffect` bilan to'g'riladi (birinchi kunda qisqa til moslamasligi).
   - `catalog.test.ts` hardcoded-scan `{...}` ifodalarini o'tkazib yuboraydi — `<option>{id}</option>` catch qilinmaydi.
2. **Unchecked API response cast** — `apps/web/src/lib/api.ts:68` `parsed as T`, runtime schema tekshiruv yo'q. `Date.parse`/render'te xatoliklar o'tishi mumkin (`conversation-view.tsx:175,201`, `conversation-list.tsx:252,254`, `leads-board.tsx:183`).
3. **SSE backpressure** — `live-updates.ts:73` har SSE eventda `queryClient.invalidateQueries` chaqiradi, debounce yo'q (refetch storm xavfi). Poll fallback 10s (`POLL_MS`).
4. **`apps/web/src/components/app-shell.tsx:71`** `COUNT_CAP_LABEL = '99+'` untranslated (til-neysiz, kam xavf).

**Optimallashtirish:**
- TanStack Query `staleTime` ni faqat-ochiq ma'lumotlar (faqat, hujjatlar, kanallar, bot config) uchun oshirish, SSE har eventda barchasini invalidate qilmagan, selektiv qilish.
- `live-updates.ts` da debounce/throttle qo'shish.
- Qog'oz dialoglarni (`faq-import-dialog`, `document-dialog`, channel connect) `next/dynamic` bilan lazy qilish.
- `AppShell` `ShellValue` inline render — `useMemo`; `useNow()` 30s timer har komponentda — shared clock context.
- `next/image` agar mahsulot rasmiga kerak bo'lsa (CSP `img-src 'self' data:`).

**Qoidalar:** qoida 22/D22 kam (raw locale kodlar), qoida 8 (matn xavfsiz escape qiladi, lekin API cast tekshirilmagan), qoida 3 (frontend serverga delegatsiya qilingan), qoida 10 (komponentlar unit test yo'q, faqat e2e Playwright).

---

### 3.5 Docs, Spec, ADR, Config, Prisma (`docs/`, root config, prisma)

**Arxitektura:** Precedence — ADR 002 > addendum (`00-addendum.md`) > spec fayllar. Addendum fayl (`AGENT_OPTIMIZATION_ADDENDUM.md`) checkout'da **mavjud emas** — faqat ADR 002 xulosasi mavjud. Roadmap `docs/spec/12-roadmap.md` fazalarga (0–11) bo'linган. ADRlar 000–031 bor, AGENTS.md index esa "latest: 024" (7 ta orqaga).

**Bular topildi:**
1. **Addendum mavlum emas** — `docs/spec/00-addendum.md:1-3` deb, fayl tariximda ham yo'q; bajarilishi mumkin bo'lgan to'g'ri tekshiruv yo'q.
2. **D15 `[OPEN]` lekin qaror qilingan** — `docs/spec/02-decisions-D1-D22.md:19` vendor open, ammo `docs/LLM_PROVIDER_EVALUATION.md:3` (ADR 008) Anthropic/haiku-5-5 qarorini qayd etadi. Spec yangilanmagan.
3. **D22 `[OPEN, confirm]` hal qilinmagan** (`docs/PROGRESS.md:65`).
4. **`docs/spec/08-data-model-channels.md:10`** Telegram voice/photo Phase 2 da — addendum "text-only Phase 2" va roadmap voice ertirilishi bilan xato.
5. **AGENTS.md ADR index eski** — 025–031 ADRlar disqda bor, AGENTS.md'da 024.
6. **`docs/PROGRESS.md` eski** — header `updated 2026-10-27`, ammo `DEFECTS.md:24-25` (DEF-018, DEF-019) 2026-11-02 da tuzatilgan va session xotirasi (barcha 33 task DONE 2026-11-28) uning doiradasida emas. Rule 9 bu faylni yangilashni talab qiladi.
7. **`docs/NEXT_PHASE_HANDOFF.md:5`** Phase 6A `phase6a/web-operator-inbox` da, kutilmoqda — ammo `docs/PROGRESS.md:32-37` deb 6A 2026-10-25 da `main`ga merge qilingan. `apps/web` "placeholder" deb yozilgan — stale.
8. **`.env.example:16`** `POSTGRES_PASSWORD=agentcore` standart murojaat — keng parol, tracked faylda (leak emas, lekin xavfli standart).
9. **Prisma migration tarixi:** 21 migration + `migration_lock.toml`, dropped/reset yo'q (qoida 5, statik to'g'ri). `prisma.config.ts` mavjudligi tasdiqlanmagan (`docs/progress-archive.md:100` deb bo'lishi kerak, lekin `apps/api/prisma/` ro'yxatida yo'q).

**Optimallashtirish:**
- Addendum'ni qayta tiklash yoki rasmiy ravishda "eskiroq" deb darholash; `docs/spec/00-addendum.md` da bitta manba ko'rsatishi kerak.
- AGENTS.md ADR index'ni 031 ga yangilash; `docs/NEXT_PHASE_HANDOFF.md` ni `docs/PROGRESS.md` ga moslashtirish.
- `docs/PROGRESS.md` ni eng so'nggi session holatiga yangilash (rule 9).
- CI/doc lint: `[OPEN]` qarorlar ADR orqali hal qilinganligini aniqlash (masalan D15 → ADR 008), AGENTS.md/PROGRESS.md da AGR raqamlari `docs/adr/` mavjudligini tekshirish.
- `docker-compose` standartlari `.env.example` bilan mosligini tekshiruvchi script.

---

## 4. Bularlashgan buglar/xatolar xulosa (fayl:satr bilan)

| # | Xato / xavf | Manba (fayl:satr) | Siya |
|---|---|---|---|
| 1 | BullMQ prefix/namespace yo'q | `apps/api/src/queue/redis-options.ts:13-22` | Test runs va tenantlar orasida kalit to'qnashi |
| 2 | Instagram webhook fan-out DoS | `channels/instagram/instagram-normalizer.ts:84-109` | 10k event/webhook, rate limit yo'q |
| 3 | `telegram-sender` keng catch | `channels/telegram/telegram-sender.ts:75` | Dasturiy xatolar yashirinadi |
| 4 | `instagram-graph` sessiz JSON parse | `channels/instagram/instagram-graph.ts:124` | downstream type xatosi |
| 5 | Bitrix24 promise caching race | `connectors/bitrix24/bitrix24-connector.ts:140-144` | Ikki marta `validateConfiguration()` |
| 6 | `listActive()` `tenantId` yo'q | `connectors/sync/tenant-connector-loader.ts:40-43` | Chegara o'tishi mumkin |
| 7 | P2002 catch-all | `channels/telegram/telegram-webhook.service.ts:295-303` | Boshqa unikal-chekalvi xatosi 'duplicate' deb yashirinadi |
| 8 | Queue kechirilgan holat carrera | `channels/telegram/telegram-queue.runtime.ts:128-139` | 60s dan uzun turn qayta ishlayolganida takrorlash |
| 9 | Uncaught search/tool xatolari | `apps/api/src/core/agent/agent-turn.ts:618, :894` | Yuqori daraja xatolik siyosati yo'q |
| 10 | Operator xabar berilmaydi (handover) | `apps/api/src/agent/agent-mode.ts:26` | Phase 5 notifier yo'q |
| 11 | Pricing muddat tekshirilmaydi | `apps/api/src/llm/llm.factory.ts:119` | Esqatilgan pricing ishlatilishi mumkin |
| 12 | Travel pack `leadScoring` yo'q | `apps/api/src/packs/travel/` | Buyurtma-muqaddas chegarasi yo'q |
| 13 | Til aniqlash kalibratsiya qilingan emas | `apps/api/src/core/agent/language.ts:41` | Aniqlik o'lchamlanmagan |
| 14 | Seed hardcoded narxlar | `prisma/seed.ts:298` | Staging'da namunaviy narxlar |
| 15 | pgvector index yo'q | `apps/api/prisma/schema.prisma:1006` | RAG O(N) |
| 16 | Catalog list paginatsiya yo'q | `apps/api/src/persistence/catalog.repository.ts:31-36` | katta katalog uchun xavfli |
| 17 | Raw locale kodlar UI da | `components/conversation-list.tsx:167-169`, `faq-dialog.tsx:129-134`, `document-dialog.tsx:188-192` | D22 burlanishi |
| 18 | Unchecked API cast | `apps/web/src/lib/api.ts:68` | xato shaklda ma'lumot render |
| 19 | SSE backpressure | `apps/web/src/lib/live-updates.ts:73` | refetch storm |
| 20 | Spec/Doc xatosi (addendum, D15, D22, AGENTS index, PROGRESS) | `docs/spec/00-addendum.md`, `docs/spec/02-decisions-D1-D22.md`, `AGENTS.md`, `docs/PROGRESS.md` | koordinatsiya xavfi |

---

## 5. Optimallashtirish usullari (tavsiya)

1. **BullMQ:** `redis-options.ts` ga `prefix` qo'shish, test runs uchun per-run avtomatik prefix, barcha komponentlar bitta prefix'ni ulashishi. `FLUSHDB`/`FLUSHALL` ta'qiqlanishi (mavzu chegarasi).
2. **DB:** `knowledge_chunks.embedding` ga pgvector (HNSW/IVFFlat) index + `tenantId` filtr; `catalog.repository.ts:31-36` paginatsiya; `AgentTurn` indexiga `tenantId`; `lead-sync.service.ts` batch outbox insert (`createMany`); `scanDue` indexiga `nextAttemptAt` qo'shish.
3. **LLM:** FAST tier qisqa turnlar uchun, knowledge RAG embedding/passage kesh, `respond()` tsikliga parallel vosita (shartnomaga o'tgandan keyin).
4. **Queue:** exhausted outbox event uchun dead letter queue; catalog sync mass-deactivation guardni saqlash; tenant-aniq concurrency cheglari.
5. **Frontend:** TanStack Query `staleTime` oshirish (faqat-ochiq ma'lumotlar), SSE invalidate debounce, heavy dialoglar lazy (`next/dynamic`), `AppShell` `useMemo` + shared clock, `api.ts:68` tekshiruvini qo'shish.
6. **i18n/D22:** raw locale kodlar o'rniga `t('locale.X')`; `catalog.test.ts` ga `<option>{id}</option>` scan qo'shish.
7. **Docs:** addendum qayta tiklash/eskiroq deb darholash, AGENTS ADR index 031 ga, `PROGRESS.md` yangilash, `NEXT_PHASE_HANDOFF.md` moslash, CI doc-lint (`[OPEN]` → ADR tekshiruvi, ADR raqamlari mavjudligini tekshirish).
8. **Xavfsizlik/db:** RLS (row-level security) tekshiruvi oldin Phase 9 (`docs/DATA_MODEL.md:17`), `.env.example` standart parolini o'zgartirish/tanqid qilish.
9. **Eval:** live-model evalni CI gatiga kiritish (D14), travel pack per-locale eval, p95 latency/cost/slot accuracy o'lchovi (`PROGRESS.md:52`).

---

## 6. AGENTS.md qoidalar bilan muvofiqlik xulosa

| Qoidaga | Holat | Izoh |
|---------|-------|------|
| 1 — core ichida vertikal/CRM yo'q | ✅ | `architecture.spec.ts` golden test, topilmagan |
| 2 — hard facts faqat tool natijasidan | ⚠️ | Seed narxlari (`seed.ts:298`), pricing muddati tekshirilmaydi |
| 3 — `tenantId` bortha | ⚠️ | `listActive()` (`tenant-connector-loader.ts:40-43`) istisno |
| 4 — Secret kodda/log'da yo'q | ✅ | env nomi o'qiladi, qiymat log qilinmaydi |
| 5 — DB drop/truncate yo'q | ✅ | migration tarixi 21 + lock, hech qanday yo'q |
| 6 — Dorust hisobot | ✅ | Bu audit faqat statik, test ishga tushirilmagan |
| 7 — tashqi endpoint qaytarilmagan | ✅ | statik tekshiruv, endpoint nomlari qo'lda kiritilmagan |
| 8 — Untrusted text | ✅ | xavfsiz escape; API cast tekshirilmagan (`api.ts:68`) |
| 9 — kichik commit, test, ADR, PROGRESS | ⚠️ | PROGRESS eski, ADR index eski, web komponent test yo'q |
| 10 — fazalarga ketish | ✅ | statik xato topilmagan |

---

## 7. Keyingi qadamlar (tavsiya)

1. `apps/api/src/queue/redis-options.ts` da BullMQ `prefix` ni qo'shish (prioritet).
2. `telegram-sender.ts:75` catch ni darholashi, `instagram-graph.ts:124` parse xatosini qayta ishlatish.
3. `docs/PROGRESS.md`, AGENTS ADR index, `NEXT_PHASE_HANDOFF.md` ni yangilash.
4. `seed.ts` hardcoded narxlarini olib tashlash / staging blokini qo'shish.
5. pgvector index va catalog paginatsiya qo'shish.
6. Web UI da raw locale kodlarni `t('...')` ga almashtirish; `api.ts:68` tekshiruvini qo'shish.
7. Live-model evalni CI gatiga qo'shish (D14), travel pack per-locale eval.

---

**Natija:** Loyiha arxitekturasi yuqori darajada qaratilgan (canonical model, tenant scoping, channel normalization, LLM provider abstraction, guardrails). Asosiy xavflar: BullMQ namespace yo'qligi, uncaught tool xatolari, operator notifier yo'qligi, pricing muddat tekshiruv yo'qligi, va docs/PROGRESS consistency. Uallar juda kichik emas, lekin production'ga chiqishdan oldin tuzatilishi kerak.

Hangi tekshiruvlar **statik fayl o'qishi** orqali bajarilgan; hech qanday test, runtime yoki DB tekshiruvi ishga tushirilmagan (qoida 6 muvofiq). Fayllarga hech qanday o'zgarish kiritilmagan.

---

# 8. Branch audit (ai-agent, read-only)

**Jami branchlar:** 216 (local + remote).  
**main'ga merge bo'lgan:** 69.  
**main'ga merge bo'lmagan:** 147.

**Kategoriya bo'yicha (unmerged):**
- feat: 81
- test: 15
- fix: 14
- docs: 11
- integrate: 6
- web: 4
- review: 3
- slice1c: 2
- dev: 2
- measure: 1, integ: 1, dependabot: 1, backup: 1, chore: 1

**Merged (main'ga):**
- feat: 36, docs: 20, fix: 8, main: 2, chore: 2, HEAD -> origin: 1

**Xavf / tavsiya:**
- 147 ta merge bo'lmagan branch — parallel worktree-based rivojlantirish oqimidan (AGENTS.md: "Development happens in per-feature git worktrees"). Ko'plari eski/integration branchlar bo'lishi mumkin.
- `backup/main-checkout-wip-2026-11-16` va `web/phase7-3-analytics-wip` — WIP branchlar, main'ga merge qilinmagan, maqsadi noma'lum.
- `dependabot/npm_and_yarn/next-16.4.5` — dependency upgrade, merge qilinmagan.
- **Tavsiya:** merge bo'lmagan branchlarni `git log main..branch` orqali tekshirish va kerak bo'lmasalar o'chirish (faqat owner ruxsati bilan, rule 5 — history rewrite ta'qiqlanadi, shuning uchun branchlarni o'chirish ham owner ruxsatini talab qiladi).
- Hech qanday branch deep-tekshiruv (per-file diff) qilinmagan — 216 branch uchun context byudjeti cheklangan; faqat kategoriya va merge status audited.

---

# 9. `~/Documents/Projects/ai-agent-ui` audit (read-only)

**Tavsif:** Bu `ai-agent` repository'sining **git worktree**'si (`.git` → `ai-agent/.git/worktrees/ai-agent-ui`). `feat/ui-words-menu` branchida, `origin/feat/spreadsheet-catalog` dan **386 commit oldinda**. PROGRESS.md 2026-11-28 ga yangilangan (3,686 API unit test, 581 web test, 75 integration ×2 RLS). ADRlar 095–099 (instagram video analysis, one sign-in page, construction/wholesale packs, rental/logistics/auto-parts packs).

**Tuzilma farqlari (base ai-agent bilan):**
- `apps/api/src/packs/` da 14 ta pack: `auto-parts`, `auto-sales`, `construction-materials`, `education`, `event-rental`, `furniture`, `general`, `home-appliances`, `logistics`, `real-estate`, `sales`, `services`, `travel`, `wholesale` (base'da faqat `education`, `travel`).
- `apps/api/src/core/` da yangi `scheduling/` va `speech/` (base'da `speech/` bor, `scheduling/` yangi).
- Instagram video: `instagram-video.ts`, `instagram-video-analyzer.ts`, `instagram-video-clip.ts`, `instagram-video-context.ts` + spec'lar.
- Yangi docs: `META_APP_REVIEW.md`, ADR 097–099.
- `apps/web/public/product/` katalogi (untracked).

**Static checks:**
- `console.log`: 111 (base ai-agent'da 0) — debug/loge'lar, secret siz tekshirilmagan, lekin qayta ko'rib chiqish kerak.
- `: any` type: 403 — lint `no-explicit-any: error` bo'lishiga qaramay, test/generated fayllarda bo'lishi mumkin; production kodda bo'lsa lint xatosi.
- `dangerouslySetInnerHTML`: 0 — XSS toza.
- `sk-` secret pattern: 0 — secret leak topilmadi.
- `.gitignore`: `.env`, `.env.*`, `!.env.example`, `voices/`, `voice-recordings/` — to'g'ri.
- `.env` → `../ai-agent/.env` (symlink, umumiy secret fayl) — base repo bilan bo'lishiladi, xavfsiz (gitignored).
- `.env.example`: `WEB_PROXY_SECRET`, `TRUSTED_PROXY_HOPS`, `LOGIN_RATE_LIMIT_PER_MINUTE`, `INBOX_STREAM_MAX_MS`, `WEB_ORIGINS`, `SESSION_COOKIE_SECURE` — barcha env nomlari, qiymatlar yo'q.

**Qoidalar bilan muvofiqlik:**
- Rule 1 (core ichida vertikal yo'q): `core/architecture.spec.ts` golden test hali ham qo'llaniladi; yangi pack'lar `src/packs/` da, registry orqali. Compliant (static).
- Rule 4 (secret yo'q): 0 `sk-` pattern, env nomlari o'qiladi. Compliant (static).
- Rule 9 (PROGRESS yangi): 2026-11-28 ga yangilangan, ADR 095–099 qayd etilgan. Compliant.

**Xavf / tavsiya:**
- 99 ta uncommitted o'zgarish (79 modified + 20 untracked) — katta WIP. Commit qilinmasdan qoldirilgan, context switching xavfi.
- 111 `console.log` — production'ga chiqishdan oldin tekshirish (debug leftovers bo'lishi mumkin).
- 403 `: any` — lint bosqichida xato bo'lishi mumkin; test fayllarida bo'lsa OK, production kodda bo'lsa tuzatish kerak.
- Bu worktree `feat/ui-words-menu` branchida, lekin `origin/feat/spreadsheet-catalog` dan 386 commit oldinda — branch tracking noto'g'ri (push qilinmagan, `git push` kerak).
- Instagram video analyzer paid Gemini ishlatadi — narx/muddat tekshiruvi (pricing catalog) to'g'ri ishlayotganini tasdiqlash kerak (base audit #11 bilan bir xil xavf).

---

**Umumiy xulosa:** Ikkala repo ham arxitekturaviy jihatdan kuchli (canonical model, tenant scoping, channel normalization, guardrails, golden rule tests). Asosiy xavflar: BullMQ namespace yo'qligi, pricing muddat tekshiruvi yo'qligi, operator notifier yo'qligi, docs/PROGRESS consistency, va `ai-agent-ui` worktree'dagi katta WIP + debug loglar. Production'ga chiqishdan oldin tuzatilishi kerak. Barcha topilmalar statik tekshiruv asosida; hech qanday test/runtime/DB tekshiruvi ishga tushirilmagan, hech qanday fayl o'zgarmagan.
---

## 9. Verification against `feat/production-pilot` (2026-11-30, Claude)

The report above was written against the stale `feat/dev-mock-connector` (2026-11-02 code). Each finding re-checked by reading the live code at `c4b1723`; no runtime checks.

| # | Status on live code |
|---|---|
| 1 | Open, low: no BullMQ `prefix`; one Redis per environment today. |
| 2 | Not re-checked (Instagram fan-out). |
| 3, 4 | Not a defect: the catches map to typed temporary/ambiguous errors. |
| 5 | Not a defect: `??=` caches the promise synchronously. |
| 6 | By design: the scheduler lists every tenant through the privileged client (RLS plan S6). |
| 7 | Low: contact/conversation are native upserts and sequences are lock-guarded, so P2002 comes from the inbound-event key in practice. |
| 8 | Not a defect: BullMQ renews locks and turns are claimed in the database. |
| 10 | Fixed earlier (`OPERATOR_HANDOVER_NOTIFIER_AVAILABLE`). |
| 11 | Fixed earlier: `validUntil` + `pricingDaysLeft`; 2027-01-01 versions prepared. |
| 12 | Fixed earlier: travel pack has `leadScoring`; `registry-lead-scoring.spec.ts`. |
| 15 | Fixed earlier: migration `20261029090000_knowledge_pgvector`. |
| 16 | No caller of `CatalogRepository.list` outside tests. |
| 17 | **Fixed in this branch**: FAQ and document dialogs label languages with `locale.*` keys. |
| 9, 13, 14, 18, 19, 20 | Not re-checked here. |

The Kiro backports of BUG-01/02/03 (security headers, body limit, newest-500 messages) are already on `feat/production-pilot`; the stale copies are kept in `git stash` on this machine, not committed.
