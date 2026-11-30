# ADR 097 — Construction materials and wholesale packs

Status: implemented locally for review on 2026-11-25.

Use the existing sales pack, catalog reads and CRM pipeline for two new signup
choices, `construction-materials@1` and `wholesale@1`. No new connector,
database migration or write action is needed.

- Construction material lookup uses a name, grade or SKU. The requested
  amount and its unit are stored separately as buyer requirements. The amount
  is text so that `12,5` stays decimal. Units go through the existing text
  normalization (`m²` becomes `m2`). The lead also records the delivery area.
  The pack directs the model to hand over freight quotes, quantity conversions
  and project estimates through the existing `human_request` intent.
- Wholesale lookup uses a product name or SKU. Leads carry the requested lot,
  packaging and delivery cadence. The same intent handles negotiated terms,
  custom volume quotes and recurring agreements. A listed price is never
  evidence of a discount, a quantity tier or a future supply commitment.

## Pilot setup

Load the merchant-approved catalog with a unique SKU, title, price and
currency. For unit pricing, include the sale unit or package in each item title
and select **Per unit** at import. Wholesale workspaces should use the merchant’s
approved wholesale list. A special batch price or delivery quote requires
operator confirmation when the catalog cannot verify the requested offer.

Engine tests exercise scripted extraction and the tenant spreadsheet connector.
Live model intent routing, native-speaker review and merchant catalogs must be
validated during a pilot.
