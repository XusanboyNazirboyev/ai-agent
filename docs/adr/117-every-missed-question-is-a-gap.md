# ADR 117 — Every question the knowledge could not answer is a gap

Status: built 2026-12-15 (owner OK). Extends [ADR 091](091-unanswered-questions.md).

## Context
- ADR 091 lists only turns that ended in a `NO_DATA` hand-over. Since ADR 108/109/116 the bot often answers a knowledge miss by asking a request detail or by saying a manager will clarify; those turns were never listed, so the owner never learned what the FAQ lacked. Live example: "Does the tour package include the air ticket?" got "I will clarify, where do you want to go?".

## Decision
1. `agent_turns.knowledge_missed` (boolean, default false, additive migration): true when the turn's knowledge search ran for a question and no usable passage came back.
2. Not set for greetings, small talk, frustration, language and attachment questions (the extractor's intent), and not when retrieval itself failed (an outage is not a missing answer).
3. The Knowledge "Unanswered" list and the morning-digest count use `NO_DATA hand-over OR knowledge_missed`, still without resolved turns, 14 days, grouped by text.
4. No customer text is stored on the turn: the question is read from the message at `answered_sequence`, as before.

## Consequences
- The owner sees every question the FAQ could not answer; one answer becomes a FAQ entry and the next customer gets it.
- A turn where the model then answered from the chat history is also listed; the owner dismisses it. Old turns are not back-filled.
