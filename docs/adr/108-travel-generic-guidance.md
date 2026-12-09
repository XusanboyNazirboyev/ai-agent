# ADR 108: Travel pack answers generic consultant questions without a knowledge base

Date: 2026-12-09. Status: accepted.

## Context
Owner 2026-12-09: the travel agent must talk like a real tour-agency consultant in Uzbek chat, including questions the tenant knowledge base (KB) does not cover where a general answer is true for any agency. The old rules forbade any list of price factors and any explanation of price without verified knowledge, so "Nimaga qarab o'zgaradi?" got a dead end. Rule 2 and D1 are unchanged: tenant-specific facts come only from tools or KB.

## Decision
One shared constant `TRAVEL_GENERIC_GUIDANCE` in `apps/api/src/packs/travel/travel.pack.ts` is used by travel@1 and travel@2 (no change in `core/**`). The owner sample asks for the phone in almost every reply; that is not copied, the contact-ask policy stays.

| Topic | Without KB | Only from KB / tools |
|---|---|---|
| Price factors (hotel category, meal plan, room occupancy, dates) | general, once, then one missing detail | which categories this operator offers |
| Per person vs group price | say both can be given; never multiply | amounts, basis of a quote |
| Child price | depends on age and hotel; ask the age | any child amount, free travel |
| Installments, deposit, remaining payment, discounts | depends on business terms, a colleague clarifies; no numbers, no "yes" | deposit %, due date, installment availability, current discounts |
| Greeting, "tur paket kerak" | warm reply, ask destination and party size | - |
| Inclusions, transfer directions, payment methods, cancellation, baggage, visa, insurance cover, meal-plan categories | - | always |

## Consequences
- Tests: 9 new simulation scenarios (tour-26..34), 3 scripted uz-Latn cases, demo KB gains deposit, installments, discounts and meal-plan documents (fictional); tour-18 now expects the KB deposit. Insurance stays "not included" in the demo KB (tour-11, tour-19 depend on it).
- Live simulation results are not measured yet; prompt wording is unverified against a real model.
- Native-speaker review of the Uzbek sample wording is still open.

## Amendment: code changes after the first live simulation (22/34)
- Payment-term questions (`negotiation`: deposit, installments) and, in `SHOW_VERIFIED_DISCOUNT`, discount questions search the knowledge first; an answer is worded through the normal knowledge turn and guardrail, otherwise the old `NEGOTIATION` handover. Simulation travel tenant uses `SHOW_VERIFIED_DISCOUNT`.
- After a no-results reply, a message that changes no search slot (contact decline, thanks, question) is answered normally and does not repeat the no-results text; a second empty search with changed slots still hands over.

## Amendment: contact asks (owner 2026-12-09)
Core contact logic (every pack) follows the ADR 073 amendment. Shortcuts: asks are counted over the loaded history window; the 2nd/3rd ask are locale templates (`contactRetryVariants`), not model-worded; the handover uses reason `NO_DATA`, a distinct reason would touch the shared enum and web texts.
