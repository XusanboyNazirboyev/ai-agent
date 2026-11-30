# ADR 098 — Rental, logistics and auto parts packs

Status: implemented locally for review on 2026-11-25.

Register `event-rental@1`, `logistics@1` and `auto-parts@1` as signup
choices. They use the shared read-only catalog and lead template. No connector,
migration, reservation, purchase or scheduling action is introduced.

| Pack | Catalog evidence | Lead fields and handover |
| --- | --- | --- |
| Event equipment rental | Equipment name or SKU. Use a dated offer for the exact item and date, then check that offer's current availability and stock. | Event date, venue, guest count and equipment quantity. Escalate stock with no matching date or quantity, date ranges, setup quotes and reservation changes. |
| Logistics | Advertised service names and standard listed prices. | Pickup, destination, cargo type, weight with unit, dimensions and desired dispatch window. Route-specific quotes and transport commitments go to the team. |
| Auto parts | Name, exact SKU or OEM code. State fitment only if the merchant's catalog explicitly links the part to the requested make, model, year and relevant variant. | Vehicle details and part code. Route unknown fitment, substitutes and installation advice to a specialist. |

## Data for a pilot

- Rental catalogs need explicit item/date offers and availability counts. In a
  price sheet, map the start date and stock columns. Keep the list current.
  A catalog snapshot is not a reservation book or an inventory hold.
- Logistics catalogs can list a standalone service or unit rate under the
  merchant's terms. Routes and shipment requirements are inputs to the
  operator's estimate. No carrier rate API is assumed.
- Parts catalogs should include a stable SKU for each stocked variant and
  explicit, merchant-verified fitment in the item data. With a spreadsheet,
  use the exact code in the SKU column with **Per unit** pricing and a title
  identifying the verified vehicle variant. A similar title or code alone is
  not proof of compatibility. No external fitment database is assumed.

Local tests exercise catalog facts and scripted handovers. Exact date and
vehicle matching rely on model use of catalog evidence. Validate differing
dates, insufficient stock and incompatible variants with a live model and
merchant catalog before enabling a pilot.
