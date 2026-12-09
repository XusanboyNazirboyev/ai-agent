# ADR 109: A pack may collect the request instead of reporting "not found"

Date: 2026-12-09. Status: accepted.

## Context
Owner staging chat (tour tenant, empty catalog): "katalogda nimalar bor" got "the catalog is empty", a date got "no suitable options", and "qaysi oyda bor?" ended in a NO_DATA handover. A tour agency sells any destination through operators; its catalog holds only hot offers, so "not in the catalog" is not "we cannot do it".

## Decision
- New DomainPack option `noResults: 'collect_request'` (default: unchanged behaviour). travel@1 sets it; travel@2 inherits it.
- With it (and slots `requiredFor: 'handover'`), a catalog search that finds nothing sends no "not found" text and no catalog list. The request details are collected through the existing handover-slot mechanism (one missing detail at a time, none asked twice), then the capped contact asks (ADR 073 amendment), then `REQUEST_COMPLETE`.
- `catalog_overview` with nothing to list asks where the customer wants to go; it never says the catalog is empty.
- travel@1 gains `handover` on destination, travelMonth and partySize and a contact question that says a manager prepares the best options. childrenAges stays a quote detail.
- Matches in a non-empty catalog behave as before.
- `deferStems` now also match real replies such as "aniqlashtirib beramiz" (uz-Latn, uz-Cyrl).

## Consequences
- Scripted cases trv-*-04, -05, -33 now expect ASKED_SLOT; tour-30 and tour-33 judges updated; owner-replay case trv-uz-latn-owner-13.
- The sim world has no travel tenant with an empty catalog; the replay is a scripted case, not a simulation.
- Not verified live.
