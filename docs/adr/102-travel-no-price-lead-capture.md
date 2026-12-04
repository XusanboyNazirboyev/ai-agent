# ADR 102: Tour agencies get no prices from the bot; it collects a contact

Status: implemented on 2026-12-01 (travel@2). Existing travel@1 tenants
are unchanged until moved one by one.

## Context

Owner 2026-12-01: a tour agency's bot must not give prices. A manager
prepares a personal offer, so the bot should take the request and, as
early as it can, a phone number, so an operator calls back fast. A price
catalog therefore must not block going live.

travel@1 answers prices, dates and seats from the catalog, and many tests
use it as the second catalog domain. Correction, same day: the bot must
still read the catalog (tours, departure dates, free places); only the
price is withheld.

## Decision

- A new pack version, travel@2, sits next to travel@1. `packByKey` picks
  the highest version, so new sign-ups get travel@2. A tenant's stored
  `packVersion` keeps existing tenants on travel@1.
- New generic pack option `hidePrices` (default false): the bot never
  tells a price; a person quotes it. For such a pack, `list_offers`
  returns no price, price fact or pricing basis (dates, seats and
  availability stay) and `get_quote` is never available. travel@2 sets
  it, keeps the catalog tools (search, details, offers, availability)
  and drops `get_quote`. It has no budget slot and no `quote_shown`
  scoring rule. Its prompt forbids stating or estimating prices.
- Go-live skips the CATALOG gap for a `hidePrices` pack (owner: catalog
  not mandatory). A catalog is still read when one is connected.
- Core (generic, opt-in): slots may declare `requiredFor: ['handover']`.
  On a price question (knowledge turn: also availability and booking),
  and right after such a slot was answered, the turn asks each missing
  slot once, then once for a phone (locale `phoneRequest`), then hands
  over with `NO_DATA`. In a `hidePrices` catalog pack this runs before
  any search, quote or model reply, so a price question never reaches
  the model; availability and booking questions keep the catalog flow.
  The bot never asks the same detail twice.
- The phone is saved by the existing `capturePhone` on every live turn.
  It only fills an empty phone.

## Final decision (2026-12-02)

- Proactive qualification: travel@2 asks destination, travel date and
  travellers (slots `requiredFor: ['handover']`) before anything else,
  then asks for a contact with the pack's `contactQuestion` (phone or
  Telegram @username); no price question is needed to start.
- The customer's Telegram username is stored on `Contact.username` and
  shown to operators.
- New generic handover reason `REQUEST_COMPLETE` ("request complete"):
  raised when every handover detail was collected and the contact was
  asked. It has a locale template in every pack, web labels (uz-Latn, ru,
  en) and is not an enum in the database (`reasonCode` is a string, no
  migration). `NO_DATA` stays for the case where a detail is still missing
  (the customer skipped it after being asked once).
- New optional pack field `handoverMessage` (per locale, max 300): the
  customer text for `REQUEST_COMPLETE`; without it the locale template is
  used. travel@2 text: "Rahmat! Arizangiz menejerga yuborildi, u siz bilan
  tez orada bog‘lanadi." (ru, en, uz-Cyrl equivalents).
- Owner exception: this text promises that a manager will contact the
  customer, which breaks the rule that handover templates never promise a
  reply. The owner approved it explicitly on 2026-12-02. The exception is
  limited to the pack-provided text; core and locale templates keep the
  rule (the generic `REQUEST_COMPLETE` template makes no promise).

## Not done

- The price-list page still shows for travel@2 tenants, although the bot
  does not use the list.

## Existing tenants (2026-12-02)

Owner: move existing tour agencies too. Migration
`20261208100000_travel_tenants_to_v2` sets `pack_version = '2'` for every
`travel@1` tenant (data only). Old action proposals keep their own
`packRef` (travel@1 stays registered), so they still resolve.

## Amendment 2026-12-02: software@1 and handovers without an answer

- Owner: a pack for selling software per user (first tenant: a CRM for travel agencies) that never tells a price and gets a phone number. `software@1` is knowledge-only (`knowledge_search`), `hidePrices`, one handover detail `teamSize` ("how many staff will use the system"), then the pack's `contactQuestion` once, then `REQUEST_COMPLETE` with the travel@2 `handoverMessage` text (same owner exception).
- A pack that collects details no longer hands over without them: a knowledge turn with nothing found, and a second empty catalog search ("nothing found" kept in front), go through `collectDetailsThenHandover` first. Packs without handover slots are unchanged.

## Amendment 2026-12-04: software qualification and contact evidence

- Software starts a social opening with a greeting and asks which system the customer uses, then how many staff will use the CRM. After qualification it explains that an operator can walk them through the CRM and requests a phone number or Telegram username.
- A pack can require contact evidence for `REQUEST_COMPLETE`. Software accepts a saved phone, a phone number the customer supplies, or a standalone Telegram username or profile link. A previous contact question only affects when the agent asks again. Selection and persistence share the same contact rules, including the speech policy for phone numbers.
- An immediate question about the purpose of the contact request is answered from locale text. An empty catalog search after a request for contact uses `NO_DATA` when the follow-up gives no new contact and the details were already known.

