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

## Amendment 2026-12-14: the customer's language
Sending the stored text "as is" gave Russian, English and Cyrillic-Uzbek
customers an Uzbek-Latin reply (owner's test chat). When the passage's detected
language or script differs from the reply locale, the fast model translates it
(one extra call); a translation that changes a number, fails or is cut off is
dropped and the stored text is sent. Cost: facts in the translation are model
wording, checked only by the numbers.

## Amendment 2026-12-14: the question travels with the answer
Choosing from answer texts alone sent a reply written for another question (a
request for details got the "tell me on Instagram" reply). Each candidate now
carries its stored question, parsed from the document's kept text at search
time. No schema change; a document without kept text behaves as before.
