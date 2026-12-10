# ADR 113: Add knowledge from Telegram text (C2)

Status: accepted (knowledge-operations step C2, 2026-12-10). Builds on ADR 111 (router, identity, Redis state) and ADR 112.

## Decision
- **Commands.** `/add` (starts), `/knowledge` (counts only: FAQ entries, other active documents, pending suggestions, hint to `/pending` and `/add`), `/help` lists all. Same router rules as ADR 111: private chat with the tenant's bot, owner/admin re-loaded at every action; customers and operators never reach it (operators are told "owner or admin only").
- **Input.** The next private message of that person: first line = question, the rest = answer; one line is split after its first "?". Question 3-200, answer 1-600 characters (the web form limits), raw message at most 1200, control characters removed, whitespace collapsed. A fact text without a question is not accepted (`shortcut:` the only text path in the web is the FAQ entry; documents come with the web upload). Waiting state is the ADR 111 Redis edit slot with the sentinel `add` (10 minutes, `/cancel`, redelivery-safe).
- **Preview.** The bot sends the parsed question and answer with Save / Edit / Cancel (`k1:s|r|c:<draft uuid>`). The draft lives in Redis (`agentcore:kb-draft:<tenant>:<id>`, 10 minutes). Nothing is written before Save. The preview states that the text goes to the embedding provider (the web consent checkbox) and warns when `answerHasHardFact` matches.
- **Write.** `FaqWriter.create` (new, shared with the web `POST /knowledge/faq`: 500-entry limit, new id, `save`, audit `knowledge.faq_created`, ids and lengths only). The draft id is the entry id, and Save claims the draft with one `DEL`, so a repeated callback finds nothing ("already handled"); a failed write puts the draft back so Save can be retried.
- **Hard facts.** Same as the web: an owner-written entry is stored as written (the web create does not run the hard-fact filter; only automatic suggestions do). The warning in the preview is the only addition. Customer-facing price hiding still applies at render.
- **Untrusted text.** Telegram messages here are sent without a parse mode, so no markup can run; the preview shows the text as typed.
- **Languages.** uz-Latn, ru, en by Telegram `language_code`, like ADR 111.

## Not verified
Real Telegram ForceReply and buttons for the add flow (staging, with the owner).
