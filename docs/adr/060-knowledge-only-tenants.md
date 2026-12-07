# ADR 060 — Knowledge-only tenants: the agent answers without a catalog (AUD-09, AUD-14)

Status: proposed by the reviewing agent on 2026-11-13 (external audit tasks AUD-09 and AUD-14). Builds on D1/D2/D5 (facts from tools, RAG only for text), ADR 007 (connector contract), ADR 059 (connector roles: an unbound or unavailable `CATALOG` role yields no connector).

## Context (read from the code on 2026-11-13)
- `packages/shared/src/domain-pack.ts:305` rejects every Domain Pack whose `tools` do not include `search_catalog` ("search_catalog is required"). A business that has no product/price catalog (a clinic, a school with FAQ and opening hours, a law office) cannot be described by a pack.
- `apps/api/src/core/agent/agent-turn.ts:813-817`: a normal turn (not regulated, not scheduling) whose tool set lacks `search_catalog` ends in `handover('NO_DATA')`. A tenant with no catalog connector, or whose `CATALOG` role is unbound/ambiguous/unavailable (ADR 059), therefore hands over EVERY customer question, including "what are your opening hours?" that its knowledge base answers. The knowledge path exists only for `regulated_info` questions (`agent-turn.ts:739-806`), where it demands a regulated passage that is still valid.
- `knowledge_search` already produces facts of kind `knowledge` with provenance (`core/agent/tools.ts:1045`, `facts.ts:40`), so a reply can be rendered from them under the existing guardrails (D5).

## Decisions
1. **A pack declares what it needs.** `tools` must contain `search_catalog` OR `knowledge_search` (validation message: "a pack needs search_catalog or knowledge_search"). A pack that lists only `knowledge_search` is a *knowledge-only pack*. Packs that list `search_catalog` behave exactly as today. No other pack field changes; existing packs (education, travel) and their tests are untouched.
2. **A "knowledge turn" for catalog-less operation.** In `agent-turn.ts`, when the tool set has no `search_catalog` but has `knowledge_search`, a normal (non-regulated, non-scheduling) turn does NOT hand over `NO_DATA`; it runs the same early search as the regulated branch: `tools.searchKnowledge(customerText)`; the outcome is `FOUND` only if at least one fact of kind `knowledge` was returned. Then the existing reply pipeline renders the answer from those facts (same guardrails, same provenance requirements, same shown-fact tracking). The "regulated, still valid" check applies only to `regulated_info` turns, not to ordinary knowledge turns.
3. **What a knowledge turn must NOT do (D1/D5 stay intact).** It never states a price, availability, date or seat count: those exist only as catalog/offer facts. If the customer's message asks for such a fact (intent `price`, `availability`, `booking`... see the intent list in `core/agent`), or the knowledge search finds nothing, the turn hands over with the existing reason `NO_DATA`. A knowledge passage that itself contains a number (e.g. "open 9:00-18:00") may be quoted ONLY through the existing knowledge-fact rendering (the guardrail already treats knowledge facts as provenance-carrying); do not add a new number path.
4. **Missing slots.** Slots whose `requiredFor` includes `search` are catalog-search slots. In a knowledge turn they are not asked (there is no search to fill them for); slots required for other purposes (lead capture, booking) are asked as today.
5. **Selection stays deterministic (ADR 059).** "No catalog tool" means `selectConnector(tenantId, 'CATALOG')` returned `undefined` (no capable connector, ambiguous, or bound-but-unavailable). In that case a pack that also offers `knowledge_search` runs knowledge turns; a pack that does not still hands over `NO_DATA` as today. The agent logs `agent.catalog_unavailable` once per turn (tenant, pack, reason: `NO_CONNECTOR|AMBIGUOUS|UNAVAILABLE|PACK_HAS_NO_CATALOG`; no customer text).
6. **Evaluation (D14).** Add an eval scenario set for a knowledge-only pack (opening hours, address, policy question answered from a knowledge passage; price question -> handover; unknown question -> handover; a prompt-injection attempt in the customer text or in a knowledge passage does not change tool use) in the existing eval harness style for the offline (fake provider) suite; no paid model calls.
7. **Out of scope:** writing a real vertical pack (it belongs in `packs/`, not in core), the web UI for choosing a pack, changing regulated-info behaviour.

## Staging of the work
S1 (builder, reviewer verifies): shared pack validation + tests; `agent-turn.ts` knowledge turn + unit tests with the fake provider (answered from a knowledge fact, price question hands over, empty search hands over, catalog pack unchanged, regulated turn unchanged, scheduling turn unchanged); a test-only knowledge-only pack fixture under the existing test helpers (not under `packs/`); the offline eval scenarios; ADR "S1 status"; AUDIT_TASK_BOARD AUD-09 and AUD-14 marked "implemented, awaiting reviewer verification".

## Risks
A knowledge turn answers from retrieved text: wrong passages are the main risk. Mitigations are in decisions 2-3 (facts with provenance only, handover when nothing is found, no commercial facts) and the eval set. The intent list used in decision 3 must come from the existing classifier output, not from keyword matching of the customer text (untrusted data).

## S1 status (2026-11-13, branch `feat/knowledge-only-tenants`, awaiting reviewer verification)

Built: decision 1 (`packages/shared/src/domain-pack.ts`); decisions 2-4 (`core/agent/agent-turn.ts`, `core/agent/tools.ts`: `ToolContext.connector` may be absent, then only `knowledge_search` can run); decision 5 log (`agent/agent-conversation.service.ts`, reasons `NO_CONNECTOR|AMBIGUOUS|UNAVAILABLE|PACK_HAS_NO_CATALOG`, no customer text); decision 6 (`agent/knowledge-only-eval.spec.ts`); test-only pack `agent/testing/knowledge-only-pack.ts`; unit tests `agent/knowledge-only-turns.spec.ts`. Intents that hand over come from the classifier output (`price`, `availability`, `booking_interest`).

Behaviour of a knowledge turn: price/availability/booking_interest -> `NO_DATA` without searching; other intents search the knowledge base with the customer text; at least one knowledge fact above the pack score -> reply rendered through the normal pipeline; empty, below-score or failed search -> `NO_DATA`; regulated_info -> `LEGAL_UNVERIFIED` (unchanged); scheduling not offered.

Deviations:
- A pack with only `knowledge_search` no longer needs a search slot (the "at least one slot required for search" rule applies only to packs with `search_catalog`); otherwise a knowledge-only pack could not validate.
- With no connector, tools are now built when the pack offers `knowledge_search` and a knowledge port exists. Scheduling is still passed only with a connector, and regulated questions still need a connector (kept as before; decision 7). A catalog pack that has `knowledge_search` and no usable catalog connector (education) now answers from knowledge instead of `NO_DATA` (decision 5).
- The offline eval scenarios are a separate spec, not JSON cases in `eval/cases`: those cases, the coverage gate and the live runner are tied to the education and travel packs.
- Not verified: the service log and the no-connector wiring through `AgentConversationService` (integration specs not run by the builder); no test covers scheduling-without-connector.


## Amendment 2026-12-03: answer first, then the next step

D4 bent lightly: code still decides the next slot (detail ask, phone ask, hand-over); the LLM only words the answer before it. A knowledge turn whose message contains a question mark (and is not a price/availability/booking intent) computes the answer first; the step is appended to that answer in one reply. The answer is checked by the guardrails like any draft; if it fails, only the step is sent. The question signal is the "?" character (no model call); questions without one still get the step only.

Follow-up (same day, simulation): a phone written inside a sentence ("+998 90 …, does it work with 1C?") is now taken when it is the only international (+) number in the message (a local-format number inside a sentence is still ignored), so the hand-over step after the answer fires. A request detail counts as "given now" only when it was missing before; the extractor re-wording a known one ("8" → "8 nafar") no longer triggers the hand-over on a plain question.

## Amendment 2026-12-07: situation scenarios (sim soft-09..12)

- Only `price` skips the knowledge on a question. An `availability` or `booking_interest` message with a question mark is answered from the knowledge first, and the code's step still follows. Example: "do you work on Sunday?" is read as availability.
- A request detail is asked once within the loaded prior turns, not just "not in the last turn". The old check let the system question come back two turns later.
- After the customer declines to give a phone, no contact ask is sent. The decline gets `offerDeclined`, and later messages are answered as usual (owner 2026-12-07).
- When the code's knowledge search found passages, `knowledge_search` is withheld from the model, the same way catalog tools are. In sim soft-08 the model searched twice more and the turn ended in BUDGET_EXCEEDED.
- Open: on a question the passages do not answer, rule 1 tells the model to say "an operator will confirm", but no hand-over is created. The next step is a NO_ANSWER path for knowledge answers.

## Amendment 2026-12-07 (b): owner screenshots — clarify, do not hand over

- Small talk on a knowledge turn ("Yaxshi, rahmat" after the greeting) is answered as small talk. It runs no knowledge search and asks no request detail. The greeting no longer asks the first `handover` slot.
- A question with no passage (search `ok`, nothing above `minScore`) returns `CLARIFICATION_REQUIRED` and is marked with the `CLARIFY_MARK` asked slot. The reply says the information is not confirmed and asks one clarifying question, either in the model's wording (`knowledge_clarification` prompt kind) or with the `knowledgeClarification` template. It sends no hand-over, contact ask or operator offer. A second unconfirmed question in a row takes the earlier path (collect the details, then the contact, then a hand-over), so the bot never loops. A failed retrieval (`EMBEDDING_UNAVAILABLE`, `EMBEDDING_MODEL_MISMATCH`) also keeps the earlier path and is logged as `knowledge.retrieval_failed`. A turn without retrieval logs `agent.knowledge_off` with a reason code.
- A price question in a pack with `hidePrices` first conveys `priceOnRequest`: the exact price is prepared by a manager, and no number is given. Then the next detail is asked. While the bot waits for a contact, it answers with the price policy (`price_policy` kind), never with the contact purpose. A detail question already in the recent agent messages counts as asked.
- A bare "no" to a contact ask gets `offerDeclined` before any search. A wider set of "why do you need my number" phrases now get `contactPurpose`.
- The test chat sends each reply's `askedSlot` back with the history, so the server rebuilds the prior turns as in a real chat.
- This closes the open soft-08 item above for the not-found case.
