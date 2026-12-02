# Qoder audit follow-up · 2026-12-02

First implementation batch in `feat/agents-wip-2026-11-28`, based on `292fc9f5`. Measurements use local fixtures. The checked local `origin/feat/production-pilot` reference is `9a6fde91`.

| Audit item | Finding and action |
| --- | --- |
| 1 · SSE validation and races | Empty, gap-free polls now perform one session check instead of two. Batches and resyncs still revalidate before writing. Bus-triggered polls enter the authenticated tenant context, and a bus signal received during a fallback poll schedules an immediate follow-up. Recycling releases the stream resources through the normal close path. |
| 2 · Guardrail regex | Compiles the availability patterns once for each locale phrase table. Regex matching and fact rules keep their established behavior. |
| 3 · Transliteration | Skips the character conversion pass when the input contains no mapped letters. NFC normalization is preserved. The optimization does not retain customer text. |
| 4 · Inbound parallelism | Instagram profile loading and voice transcription already run together with `Promise.allSettled`. Access checks, mode checks, and conversation processing have ordering requirements. |
| 5 · Catalog lookup | Prefilters rows that cannot match a SKU or any title term before scoring. Retains SKU priority, maximum-score ties, tenant and catalog scope, and pagination. Strict-RLS plans used the existing tenant/catalog index and did not select a GIN trigram path for this query. [PostgreSQL 18 `pg_trgm` documentation, reviewed 2026-12-02](https://www.postgresql.org/docs/18/pgtrgm.html) |
| 6 · Multi-process stream cap | The five-stream limit is per process and documented in ADR 020. The checked Compose configuration declares one API service. A shared Redis lease needs multi-replica tests that cover expiry and availability. |
| 7–9 · Large modules, render work, and repeated lookups | Extracted and memoized the conversation timeline. Indexes offers and quotes by message in one pass. Larger module splits, virtualization, lazy imports and global stale-time changes need their own measurements. The existing history cap is 500 messages. |
| 10–11 · Error handling and environment config | The report gives no individual missing diagnostic or config startup failure. These need specific call sites and requirements. |
| 12 · Redis scripting | The identified application `EVAL` releases the CSV export lock once per export. No evidence ties it to request latency. |
| Shutdown and retention | `main.ts` calls `configureHttp`, which already invokes `enableShutdownHooks`. Retention already uses tenant batches and bulk deletes for event and message rows. Conversation retention detaches appointments transactionally. |
| CI and database follow-ups | This batch preserves worker settings. Query-plan and timing evidence below is for the catalog ranking query. The report does not identify a separate CTE or a test fixture pool with measured contention. |

## Local measurements

- SSE regressions fail in three scenarios on the old implementation and all five pass on the fixed implementation. Empty poll session checks go from 2 to 1.
- Text microbench, median of five rounds of 300,000 calls on Node 24 against fixed inputs. Availability guardrail went from 1,563.9 to 275.9 ms. Mixed normalization went from 4,317.2 to 2,145.0 ms and Cyrillic normalization from 5,471.7 to 3,509.0 ms.
- Inbox render regression, 500 loaded messages and three edits to the draft. Timeline date formatting calls go from 1,500 to 0. Delivery changes still update the timeline and keep the draft.
- Catalog fixture with 20,000 items per catalog. Strict-RLS alternating runs showed 38.16 to 16.60 ms for a rare term, 28.98 to 13.11 ms for an exact SKU, and 28.69 to 14.67 ms for a miss. Common-term timings varied under concurrent load, so a common-term speedup is unverified.

These are local measurements of the named operations. No production throughput or end-to-end turn-latency improvement was measured.
