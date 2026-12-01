# ADR 102: Tour agencies get no prices from the bot; it collects a contact

Status: implemented on 2026-12-01 (travel@2). Existing travel@1 tenants
are unchanged until moved one by one.

## Context

Owner 2026-12-01: a tour agency's bot must not give prices. A manager
prepares a personal offer, so the bot should take the request and, as
early as it can, a phone number, so an operator calls back fast. A price
catalog therefore must not block going live.

travel@1 answers prices, dates and seats from the catalog, and many tests
use it as the second catalog domain.

## Decision

- A new pack version, travel@2, sits next to travel@1. `packByKey` picks
  the highest version, so new sign-ups get travel@2. A tenant's stored
  `packVersion` keeps existing tenants on travel@1.
- travel@2 is knowledge-only (ADR 060): only `knowledge_search`. Go-live
  then reports no CATALOG gap. It has no budget slot, no budget field in
  `trip_request`, and no lead-scoring rules about offers or quotes shown.
  Its prompt forbids stating, estimating or comparing prices, departures
  or seats.
- Core (generic, opt-in): slots may declare `requiredFor: ['handover']`.
  In a knowledge turn, a price, availability or booking question first
  asks each missing such slot once. Next it asks once for a phone number,
  using the locale's `phoneRequest`. Then it hands over with `NO_DATA`.
  The bot never asks the same detail twice. Packs without such slots, and
  contacts that already have a phone, hand over as before.
- The phone is saved by the existing `capturePhone` on every live turn.
  It only fills an empty phone.

## Not done

- The customer's Telegram username is not stored (no Contact field). An
  operator can already reply in the same chat.
- The hand-over reason stays `NO_DATA`. A separate "wants a price" reason
  would need web i18n and was left out.
- The price-list page still shows for travel@2 tenants, although the bot
  does not use the list.
