# ADR 073 — Conversation that feels like talking to a person, and an agent that gets better at its own business

Status: A1 and A2 built on 2026-11-17 (the rest proposed); proposed on 2026-11-17 after the owner's requests: "mijoz AI agent bilan gaplashganida xuddi inson bilan gaplashgandek bo'lishi kerak" and "AI agentni shunday qurginki, u o'zini o'zi aynan o'sha ishlayotgan yo'nalishda kuchaytirib ketaversin". Builds on D1/D4/D5 (facts only from tools, rendered by code), ADR 013 (guardrail), ADR 041 (conversational turns), ADR 063 (conversation insights, proposed).

## Context (checked in the code on 2026-11-17)
- Many customer-facing sentences are fixed templates: capabilities, frustration, out of scope, no results, offer an operator, options intro, language switched (12 template uses in `agent-turn.ts`), and every turn that needs a detail ends with the pack's fixed slot question (5 uses). A customer who chats gets the same sentence again ("Thanks, all good! Which subject or course are you interested in?" twice in a row on 2026-11-17).
- Small talk is model-worded since the ADR 041 amendment of 2026-11-17, with the guardrail and the template as fallback. That pattern is safe and cheap (one FAST call).
- A Telegram typing indicator exists. Nothing aggregates what customers ask (ADR 063 is not built).

## Decisions
### A. Human-like conversation (no change to how facts are shown)
1. **Model-worded, code-guarded.** Every reply that carries no hard fact is worded by the model for this message (capabilities, frustration, out of scope, no results, language acknowledgements), checked by the same guardrail, with the current template as the fallback. Hard facts stay `{{F<n>}}` references rendered by code (D1, D5): being natural never means inventing a price or a date.
2. **The next question is asked, not pasted.** The code still decides which detail is missing (D4); the model gets that slot's meaning and the pack's question as an example and asks it in its own words, joined to its answer. The same question is never sent verbatim twice in a row; after two unanswered asks the agent offers options or a person instead of asking again.
3. **Acknowledge, then help.** The prompts ask for: short messenger replies, answering what the customer actually said first, the customer's name when known, the customer's formality (siz/sen, вы/ты), no repeated greetings, no "As an AI…" unless asked.
4. **Speed is part of feeling human.** Keep the typing indicator; fetch the live quote of the top offers by code right after search when the customer asks about price or availability (saves a model round; owner approval needed for the extra CRM calls).
5. **Measured.** Eval metrics per locale: replies identical to the previous bot reply (target 0), template share, median latency; a small live LLM-judged "sounds like a person" score on the owner cases. Owner chats become eval cases (as `eval/cases/*/owner-*.json` already are).

### B. An agent that improves at its own business (per tenant)
6. **ADR 063 is the base:** S1 capture what customers ask and where the agent fails (topic, outcome, language; no personal data), S2 a weekly report for OWNER/ADMIN, S3 proposed knowledge (FAQ answers, search synonyms) from repeated questions, S4 faster answers for the most common questions.
7. **How much it may change by itself (owner decision 2026-11-17: "ha roziman").** Search synonyms and spelling variants ("aylts" → IELTS; they only help find catalog items, facts still come from the CRM) are learned and applied automatically and can be undone by the tenant. FAQ answers, prices, policies and prompt changes always need one click of approval from the tenant OWNER/ADMIN, because a wrong learned answer would be repeated to every customer.
   - Checked 2026-11-17: the extraction model already maps "aylts kursi bormi?" to IELTS and finds the course (live, eval `edu-uz-latn-o04`). Learned variants matter for tenant-specific names the model cannot know.

## Built (2026-11-17)
- A1/A2 for small talk, "what can you do", mild frustration and out-of-scope requests: `conversationalReply` in `agent-turn.ts` asks the FAST model (`conversationalSystemPrompt`) to answer this message and ask the code-chosen next question in its own words; the slot bookkeeping is unchanged. The draft passes the guardrail; a refused draft, a model failure, or a draft identical to the previous bot message falls back to the template. Small talk gets no canned line to convey (it was copied back as "Thanks, all good").
- Checked: `conversational-turns.spec.ts` (worded reply asks the question itself, a fact in the draft falls back, a verbatim repeat of the last bot message falls back); live on gemini-3.8-flash all conversational, out-of-scope and owner cases 16/16, 31 calls, $0.029.
- Not yet (closed for the question after a search on 2026-11-18, see the last amendment): catalog answers and slot questions after a search still use the response prompt's own wording rules; "never the same question twice" for those turns; insights (B).

## Amendment (2026-11-17, later): the owner's test chat, second round
- **Seen in the test chat:** "qanaqa kurslar bor" and "kurslar haqida malumot ber, markazda nechta kurs bor" got the "what I can do" text twice (the extraction model read them as `capabilities`; the Uzbek example "qanaqa xizmatlar bor?" pulled them there); "matem kursi bormi" (no such course) went straight to a person; "qaysi tillarni bilasan" and "nemis tilida yozsam javob berasanmi" got the capabilities text.
- **Built:**
  - New intent `catalog_overview` ("which items are there, a list, how many, what kinds"): the code lists up to 8 catalog titles (title facts rendered by code, guardrail as for the option list) after the locale's `catalogIntro`, then asks the next missing question. A message that names an item (a title slot) searches as before; other details it gives (e.g. "markazda" read as a format) are kept and do not stop the list. Same language check as before facts.
  - New intent `language_question`: answered from the locale's new `languagesSpoken` line (Uzbek Latin and Cyrillic, Russian, English; other languages not supported), worded by the model with that line as the only source, the template as fallback.
  - `capabilities` is now described as the general "what can you do / who are you", explicitly not a list of items or languages; both new intents have per-locale examples that are not eval texts.
  - **Nothing found:** the first time the reply says so, lists what the catalog has, asks the title question again and offers a person, without a hand-over (`NO_RESULTS`, asked slot `search:no_results`); a second empty search in a row, or a catalog that cannot be listed, hands over with `NO_DATA` as before. The eight `empty_results` eval cases now expect the real catalog in the reply and no hand-over.
- **Checked:** unit tests (`catalog-overview-turns.spec.ts`: list, named item, first and second empty search, languages fallback, every locale's lines, extraction prompt); scripted eval 396/396; live on Gemini (`builtin:gemini-primary`, reasoning low) the owner cases o01 to o09, 9/9, 13 calls, $0.017 (the live report keeps pass/fail per criterion, not the reply text).

## Amendment (2026-11-17, third round): switching language mid-chat
- **Seen:** "ruschada yozib ber", "rus tilida javob ber", "shuni rus tilida bo'lsin", "inglizcha gapr", "endi english tilida gapr" were not read as language requests (informal verbs, a typo, "english tilida"), and got the languages answer; a detected switch only said "now I write in Russian" even when the message asked for the courses.
- **Built:** request detection knows "yozib ber", "yozgin", "gapr", "gapirgin", "gaplashgin", "tarjima qil(ing)", "english tilida", "englishcha", and the phrases "<language> tilida javob ber" / "<language> tilida bo'lsin" (as phrases only: "inglizcha kurs bormi, javob bering" stays a question about a course). A switch whose intent asks for something (list, details, price, availability, booking, capabilities) is answered in the new language (a list when no item is known); a switch right after a catalog list lists it again in the new language; a bare request, or one whose item name came from the request's own words ("ingliz tilida gaplash" read as an English item), is acknowledged as before. `language_question` no longer covers requests to write in a language.
- **Checked:** unit tests (request detection for all five texts, list in Russian, repeat after a list, bare request); scripted eval 400/400; live on Gemini the owner cases o01 to o13, all pass ($0.028 in total for these runs).
- **Open (closed 2026-11-18, below):** a model-read request (any spelling) as a fallback to the word lists; requests are still re-derived from history by the word lists.

## Amendment (2026-11-18): a model-read request as a fallback to the word lists
- **Built:** the extraction schema has a required `reply_language` (`uz`, `ru`, `en`, `none`): the language the latest message asks to be answered, written, repeated or translated in, in any wording or spelling. It is used only when the word lists find no request, never on `language_question`, never when the same message newly set a title slot (an item named after a language is not a request), and only for a locale the tenant offers; Uzbek follows the message's script. It then works like a word-list request (switch, content in the new language, slots of the request message not kept). Recorded scripted extractions without the field stay valid (optional in the validator).
- **Limit:** the pin is not re-derived on later turns (history replay knows only the word lists); later weakly read messages keep the new language through the conversation locale, and a clearly written message in another language releases it, as for a word-list request.
- **Checked:** unit tests (switch by model only, content in the new language, ignored for `none` / `language_question` / a named item / a locale not offered, Uzbek script, prompt line), each guard mutation-checked; scripted eval 402/402 with owner cases o14 ("pa ruski napishi pajalusta", switches) and o15 ("ingliz tili kursi bormi", does not); live on Gemini (`builtin:gemini-primary`, reasoning low) o01 to o15 pass, about $0.04 in total.

## Amendment (2026-11-18): the question after a search (A2 for catalog answers)
- **Built:** the reply prompt after a search no longer says "ask exactly this": the model asks the missing detail in its own words as part of its answer, one question, with the pack's question as the meaning, and is told never to repeat word for word a question already in the history. A reply that asks (contains a question mark) records the detail as the turn's asked slot. A detail asked in the previous reply and still missing is not asked again: the prompt says not to ask for more details, and the code-rendered fallback ends with the offer of a person instead of the same question. A checked draft identical to the previous bot message is replaced by the code-rendered option list (when that differs).
- **Checked:** `post-search-question.spec.ts` (own-words prompt and recorded slot, no record without a question, no second ask, fallback without the question, no verbatim repeat), each guard mutation-checked; unit suite passes except the known local live-eval key test. Live on Gemini, the first 30 `edu-` cases: 22/30 with the change, 19/30 on the commit before it (same failing families: English `edu-en-*` hand-overs and fallbacks, language clarifications; 0 hard-fact violations shipped in both runs; about $0.16 for both).

## Order
A1 (model-worded replies with fallback) and A2 (asked, not pasted questions) first: they change every conversation. Then B S1+S2 (insights and report), then A4 price prefetch (with owner approval), then B S3/S4. Each step ships with eval cases and a live run.

## Not decided here
Tenant-level persona (the assistant's name, emoji use) as tenant settings; voice.

## Amendment (2026-11-25): unavailable catalog overviews

Whole-message matches to the localized catalog examples take precedence over
the extraction label and discard any newly proposed search slots. The
existing item remains in conversation state for a later item-specific turn.
Questions about what services are listed are catalog overviews. A successful
empty overview uses localized empty-catalog copy. An unavailable catalog or
one whose titles cannot be shown safely uses a separate notice. Neither
explicit overview falls through to a search for the previous item. Catalog
lists still render only guarded tool-backed titles.

## 2026-11-28 amendment — stop repeated tool rounds

When every call in a price reply round repeats an already processed request and the existing verified-quote helper can render one live quote, finish with that draft. The same display and high-value checks still apply. Other rounds retain the existing tool budget and handover behavior. Tests reproduce the former handover and verify the fixed price follow-up on three separate spreadsheet catalogs for travel, education and furniture.

## 2026-12-01 amendment — a tool loop on a non-price question shows the found options

Live unclear-input run on `builtin:groq-120b` (25 cases, one at a time): the bare message "IELTS" made the model call `list_offers` three times, the round limit was reached and the turn handed over (`TOOL_LOOP_LIMIT`) in en, ru and uz-Latn, although the code's own search had found the item. Now, when the tool-round, tool-call or model-call limit stops the reply (live, the model called `list_offers` and `get_quote` twice and the fourth model call hit `CALL_LIMIT`) on a question that is not a price question and the code's search returned items, the turn ends with the same code-rendered option list used for empty or truncated drafts (title facts through the guardrail, then the next slot question or the operator offer). Price questions keep the handover: a price needs a live quote, and the 2026-11-28 verified-quote path still applies first. Cost and size limits still hand over as `BUDGET_EXCEEDED`, and so does the model-call limit when there is nothing found to show. The scripted `tool_loop` eval case (16) is now a price question, which its text already was ("How much is the IELTS course?"). The `language_low_confidence` gate case (g06, bare "IELTS") is now scripted-only: its premise is a model that cannot tell the language, while live models read "IELTS" as the conversation's language; after this change the live run answers it with the IELTS option instead of a handover.

## Amendment (2026-12-05): consultant voice across domain packs and conversation prompts

The owner supplied Uzbek travel-sales conversations as a voice reference: warm, short replies, a useful next question and a natural move toward human help. The examples are not business facts or a fixed script. All thirteen packs now share `CONVERSATION_RULES` to answer first, avoid repetitive acknowledgements and contact requests, respect a refusal or a preference for the current chat, and never withhold a verified price to collect a phone number. Travel, education, general and all ten sales packs (`salesPack`) also carry the short, respectful consultant voice into role instructions and verified price-basis/terms guidance.

Travel adds guidance for price basis, package inclusions, child fares, deposits, installments, discounts and transfers. These require existing verified sources; the example's deposit percentage, included services and seasonal offers are not seeded as knowledge. Existing negotiation and action-confirmation gates still apply. A Telegram username is not added as a supported contact/action field and no cross-channel delivery is promised.

The travel pack retains volunteered `travelPeriod`, `childrenAges` and `accommodation` preferences. `partySize` and `childrenAges` are quote follow-up questions after the month; they do not gate catalog searches or hide a quote already returned by a tool. Exact timing and hotel preferences remain optional, and new preferences are not added to the trip-request action payload or used as catalog filters.

In `core/` and `locales/`, `toneGuidance` shifts all four locales from stiff bureaucratic phrasing to warm conversational messenger tone; `conversationalSystemPrompt` and `responseUserMessage` reinforce answering first without repeating acknowledgements or appending phone requests; and `agent-turn.ts` skips appending `phoneRequest` when any question is still pending (including option choices), the reply already asks for contact details (`phoneAskStems`), or the customer declined sharing a phone / asked to stay in chat (`phoneDeclinePhrases` in `LocalePack`). Core remains vertical-agnostic (`architecture.spec.ts`).

Validation uses owner-derived Uzbek eval cases (the fictional Antalya fixture substitutes for Phu Quoc), four-locale travel preference persistence tests, multi-pack conversation rules tests (`conversation-rules.spec.ts`), prompt tests (`response-prompt.spec.ts`) and phone-etiquette unit tests (`agent-turn.spec.ts`). Scripted results establish control flow and factual guardrails, not live model tone. Human review should check: direct answer first, one useful question, no repeated contact request after refusal, and no invented inclusion, price basis or payment term. Live/provider and deployment evidence is recorded in `docs/PROGRESS.md`.

Review follow-up (2026-12-05): a model-worded phone request now sets the same `phoneRequested` marker as the appended template, so later turns do not request it again. Decline matching includes Uzbek apostrophe and Cyrillic forms of “do not call”. Regression tests reproduced all four failures before the fix.

## Amendment 2026-12-07: contact asks and repeats

Owner decision: the agent talks like a good human consultant and never repeats a line. A contact is asked "after value, with varied wording and a reason, never in two consecutive replies, never after the customer declined".

- **One shared rule** (`contactAskFor` in `agent-turn.ts`), used by the general answer path and, after its first phone step, by request-details packs: append a contact ask to a reply that delivered value (fact references or a knowledge answer) only if no phone/username is known, the customer has not declined, the previous agent message did not ask (phone stems, pack `contactQuestion` or any variant), and this reply has no question and does not already ask. The old "at most once per day" (`phoneRequested`) limit and the "never in details packs" limit are gone; `phoneRequested: true` is still set when an ask is sent.
- **Varied wording:** `LocalePack.phoneRequestVariants` (3-4 per locale, each with a reason, each containing a `phoneAskStem`). The ask is the first of pack `contactQuestion`, `templates.phoneRequest`, the variants that is absent from the last four agent messages.
- **Waiting for a required contact:** a non-contact message is answered by the model (kind `conversation`), not by the canned `contactPurpose` line; the template is only a fallback through `unrepeated()`, as is the early "why do you need my phone" reply.
- **Repeat guard:** a rendered model reply equal (trimmed, whitespace-collapsed, case-insensitive) to one of the last two agent messages is regenerated once with "Your draft repeats an earlier message..."; if it still repeats, the code fallback / `unrepeated()` is used.
- D4 is kept: code decides when to ask; the text comes from locale and pack data. Test updated for the new rule: `software.spec.ts` "after the phone question..." now supplies the ask in history.

## Amendment 2026-12-09 (ADR 108)
The 2026-12-07 rule "never ask for a contact after a decline" is replaced: at most three contact asks per conversation, each after the answer to the customer's message, never in consecutive replies; a bare decline gets a calm acknowledgement and no ask; the 2nd and 3rd ask give the reason and an easier channel (Telegram @username). If the third ask stays unanswered, the next message hands over to a person (`NO_DATA` with a calm line, `contactNotGiven`).
