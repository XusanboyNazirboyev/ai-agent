# ADR 107: Replies in the updated Uzbek Latin alphabet

Status: accepted (owner decision, 2026-12-08). UI texts are not changed now.

## Context
ADR 017 lets the bot read the updated Latin letters (`Ğ Ö Ş Ç`) but it always replied in the legacy alphabet (`Gʻ Oʻ Sh Ch`). Official status, verified 2026-12-08: Law O'RQ-1184 of 21.10.2026 (https://www.lex.uz/uz/docs/8548754, read 2026-12-08) sets an alphabet of 28 letters plus the tutuq belgisi ʼ (U+02BC); `Ğ Ö Ş Ç` replace `Gʻ Oʻ Sh Ch`; `ng` stays two letters (no ñ); it is in force six months after official publication (21.10.2026).

## Decision
- A customer who writes the updated letters is answered in them; every other Uzbek Latin customer keeps the legacy alphabet. Cyrillic, Russian and English replies are untouched.
- Detection (`usesUpdatedAlphabet`, shared): among the customer's latest 5 messages (history plus the current one) the newest message that carries a style-specific letter decides (`latin-updated` or `latin-mixed` = updated, `latin-legacy` = legacy). Neutral and Cyrillic messages are skipped. No such message = legacy. A customer who switches style is followed from their next message.
- Conversion (`legacyToUpdatedLatn`, shared) is case-aware and idempotent: `o/g` + any apostrophe variant -> `ö/ğ` (`Ö/Ğ`), `sh` -> `ş`, `ch` -> `ç` (first letter's case decides). It leaves URLs, e-mails, `@handles`, tokens containing digits and caller-supplied protected strings untouched. Other apostrophes (tutuq) are not touched.
- Where: `runAgentTurn` wraps the existing turn and converts `result.reply` once at the end, only when the reply locale is `uz-Latn` and the customer uses the updated alphabet. The wrap covers every exit (model reply, code-rendered lists, fixed templates, handover and acknowledgement texts, the knowledge answer plus collection step), so no path is forgotten. Operator-group texts are built elsewhere and stay legacy.
- Facts (rule 2, D5): conversion runs after the guardrail and display gate, which check the legacy draft as before, so provenance checks are unchanged. Every fact title of the turn is passed as a protected string and stays byte-identical; prices, dates and links are digit tokens or URLs and are protected by the converter itself.

## Consequences
- A reply is the updated alphabet only for text the code or model wrote; free text from tool results other than titles (for example a knowledge passage) is converted with the rest, which is intended: it is prose, not a hard fact.
- A tenant brand written with `sh/ch/o'` that is not a fact title (for example inside an owner rule) would be converted; add it to the protected list if it appears.
- The repeat-reply check compares a legacy draft with stored (converted) earlier replies, so an identical answer may be repeated once more than before in updated mode. Accepted for now.
- `interruptedTurnResult` (budget/LLM failure fallback) is not converted.
- Not verified: native-speaker review of converted replies; conversion is mechanical and does not handle words where `s`+`h` or `c`+`h` are two letters (rare, for example loan words).
