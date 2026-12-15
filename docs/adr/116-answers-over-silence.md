# ADR 116 — Answer instead of going silent; a gate for self-harm wording

Status: accepted (2026-12-15), from the live test of the non-travel packs.

## Decisions
1. **Tool budget.** When no tool round or call is left, the model is asked for the answer without tools; extra calls are not run. A handover remains only if it still returns calls.
2. **Opening hours.** A time range ("09:00 dan 21:00 gacha") in a plain knowledge passage does not stop its numbers from being sourced. A single time or a date still does (a schedule is a hard fact).
3. **Claims across languages.** `claimSynonyms` in the locale packs: a passage that states "kafolat" covers a reply saying "гарантия".
4. **Self-harm wording** is matched by code before any model call: fixed reply with the ambulance number 103 (gov.uz/en/advice/63/document/1090, read 2026-12-14) and a handover as `CUSTOMER_REQUEST`. Ambiguous phrases ("yashagim kelmayapti") count only as a whole clause, so "bu uyda yashagim kelmayapti" does not.
5. **Catalog names.** The extractor also proposes the name in Uzbek, Russian and English; they are tried after an empty search and do not use the tool budget. Apostrophe variants match.

## Limits
The phrase list is short and not reviewed by a clinician or native speakers. A passage saying "no warranty" also permits the word, as it already did within one language.
