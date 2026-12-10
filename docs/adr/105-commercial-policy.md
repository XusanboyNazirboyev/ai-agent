# ADR 105: Per-business price and discount policy

Status: accepted (owner task, 2026-12-08). Owner, the same day: "chegirma bermaslik joyida qolsin" (the bot still never gives a discount).

## Context
Price handling was one pack flag, `hidePrices`, shared by every tenant on the pack. Discount requests were part of the `negotiation` intent, together with installments and contracts, and always went to a person. A business could only ask for something else through owner rules (Rules tab). Those rules are prompt text: they guide the model's wording, but they never decide routing, tool access or which facts the bot may show.

## Decision
- Shared contract (`packages/shared/src/domain-pack.ts`):
  - `PriceHandling` = SHOW_VERIFIED_PRICE | HANDOVER | CUSTOM_QUOTE.
  - `DiscountHandling` = SHOW_VERIFIED_DISCOUNT | HANDOVER | DISALLOW.
  - A pack may set `commercialPolicy` defaults. `packCommercialPolicy(pack)` derives a missing price mode from `hidePrices` (true → HANDOVER, false → SHOW_VERIFIED_PRICE). A missing discount mode is HANDOVER, which is today's behaviour.
  - A pack whose `commercialPolicy.priceHandling` disagrees with `hidePrices` fails schema validation.
- Tenant override: stored in `tenant.config.commercialPolicy` (JSON, so no migration). Each field may be absent.
- Resolution (`apps/api/src/agent/commercial-policy.ts`):
  - Precedence is tenant override, then pack default, then fallback. The fallback is HANDOVER/HANDOVER, used when the pack is unknown.
  - A stored value that does not parse resolves to HANDOVER for that field. It never widens what the bot may say.
  - The policy is resolved on every turn from the tenant row, so a saved change applies to the next message. There is no policy cache to go stale.
- Enforcement:
  - The turn service passes `packForTenant(pack, policy)`, a shallow copy whose `hidePrices` follows the effective price mode. Every existing `hidePrices` consumer therefore enforces the tenant's choice. These consumers are:
    - the routing to detail and contact collection plus handover;
    - `get_quote` not being offered;
    - price attributes stripped from search results;
    - knowledge passages that state a price being dropped;
    - the go-live check.
  - The registry pack is never mutated.
- CUSTOM_QUOTE follows the same no-price route as HANDOVER and opens with `customQuote` instead of `priceOnRequest`. The handover summary carries `commercial=CUSTOM_QUOTE`.
- HANDOVER keeps the existing hidden-price flow unchanged, so existing tenants see the same replies. Its summary carries `commercial=PRICE_REQUEST`.
- The handover label comes from the latest price or discount intent of the dialogue episode. For this, `PriorTurnSignal` gains `intent`, which is already stored on `agent_turns`.
- New intent `discount` ("asks for a discount, a lower or special price, or to pay less"). `negotiation` now means installments, special payment terms or a contract, and still hands over as NEGOTIATION.
- Discount routing:
  - DISALLOW answers with the locale's `discountUnavailable` template. The template says the assistant cannot offer or confirm a discount; it never claims the business has none. No handover.
  - HANDOVER hands over as NEGOTIATION, with `commercial=DISCOUNT_REQUEST` in the summary.
  - In every mode the bot itself never offers, negotiates or promises a discount, and the guardrail stems for discounts are unchanged.
- No connector or fact kind verifies a discount yet. Therefore:
  - SHOW_VERIFIED_DISCOUNT acts as HANDOVER;
  - the API refuses to save it (`DISCOUNT_SOURCE_UNAVAILABLE`);
  - the UI shows it disabled with the reason;
  - knowledge passages that speak of a discount or a promotion are always dropped, because an old promotion text is not a verified source.
- API: `GET/PUT /api/v1/business-profile/commercial-policy`.
  - Everyone may read it; only OWNER and ADMIN may change it.
  - `null` means use the default. A choice equal to the pack default is stored as no override.
  - Each change is audited (`tenant.commercial_policy.updated`) with the previous and new codes, no customer data.
- UI: a card on AI agent → Rules.
  - Two radio groups, with the default marked.
  - A plain-language line that says whether the default or the business's own setting is used.
  - "Use default" to reset.
  - Loading, error and saved states.
  - Strings in uz-Latn, ru and en.
- Logs:
  - `agent.turn_computed` gains `commercial` (price, discount and source codes).
  - `routing` gains `pricePolicy`, `discountPolicy`, `quoteToolAvailable` and `commercialRequest`.
  - These are codes only; no text, phone or passage is logged.

## Compatibility
Every registered pack resolves to its current behaviour: `hidePrices` packs get HANDOVER, the others SHOW_VERIFIED_PRICE, and discounts get HANDOVER. A test checks every pack in the registry. `hidePrices` is deprecated, but it stays until every pack and stored setting uses `commercialPolicy`. Remove it only after that migration, with a test.

Behaviour change for all tenants: knowledge passages that mention a discount or promotion are no longer shown (owner: the bot does not give discounts).

## Not done
- No trusted discount source exists (canonical model, connectors, fact kind).
- No separate payment-terms policy: installments stay a NEGOTIATION handover.
- Discount requests are handed over at once, as negotiation was before. No contact is asked first.

## Amendment 2026-12-09 (ADR 108)
`SHOW_VERIFIED_DISCOUNT` no longer always acts as HANDOVER: a knowledge answer counts as the verified discount (knowledge passages that state a discount are kept only in this mode). Without a knowledge answer it still hands over. HANDOVER and DISALLOW are unchanged; the bot never offers or negotiates a discount.
