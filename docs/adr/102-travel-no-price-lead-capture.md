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

## Not done

- The customer's Telegram username is not stored (no Contact field). An
  operator can already reply in the same chat.
- The hand-over reason stays `NO_DATA`. A separate "wants a price" reason
  would need web i18n and was left out.
- The price-list page still shows for travel@2 tenants, although the bot
  does not use the list.
