# ADR 114: A VERBATIM pack lets the model choose the stored answer

Date: 2026-12-14. Status: accepted.

## Context
travel@2 sends the business's stored answers word for word. Picking the top
passage by similarity sent wrong answers: with `gemini-embedding-2` and 17
fictional Uzbek Q&A, neighbouring topics scored within 0.02 of each other,
unrelated messages reached 0.80, and a search that included earlier lines
reached 0.94 for the previous question. No threshold separates these.

## Decision
- Similarity (`minScore` 0.5, six passages) only proposes candidates.
- The fast model returns the number of the candidate that answers the message,
  or 0. It never writes the text; the stored passage is sent as is.
- No call when the message alone was searched and the top score is at least 0.9.
- A failed or refused choice sends no stored answer.
- Code still applies the month, price, discount and regulated filters.

## Consequences
One more fast call (and its latency) on most messages of such a pack. On the
live check (`scripts/travel-faq-eval.ts`, data in
`eval/knowledge/travel-agency-faq.json`) 42 of 42 messages passed twice; 25
passed before. The data is fictional, so the real tenant's answers are not
measured.
