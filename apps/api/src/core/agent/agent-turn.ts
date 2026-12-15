import { knowledgeQuery, normalizeQuery } from './knowledge-query.js';
import {
  CERTAIN_SCORE,
  selectStoredAnswer,
  translateStoredAnswer,
} from './answer-selector.js';
import { statesDiscount } from './guardrails.js';
import {
  legacyToUpdatedLatn,
  normalizeForMatching,
  packCommercialPolicy,
  updatedLatnToLegacy,
  usesUpdatedAlphabet,
  type DomainPack,
  unifyApostrophes,
} from '@agentcore/shared';
import type { CatalogItem } from '../../connectors/contracts/canonical.js';
import type { CrmConnector } from '../../connectors/interfaces/crm-connector.js';
import {
  BudgetExhaustedError,
  type BudgetSnapshot,
  type BudgetStopReason,
} from '../llm/budget.js';
import { isLlmError, type LlmMessage } from '../llm/llm-provider.js';
import type { MeteredLlm } from '../llm/metered-llm.js';
import type {
  HandoverReason,
  LocaleId,
  LocalePack,
  LocaleRegistry,
} from '../locales/locale-pack.js';
import { isOptOutMessage } from '../followup/optout.js';
import { decimalAtLeast } from './money.js';
import { decideVoice } from '../speech/speech-to-text.js';
import {
  DEFAULT_STUCK_POLICY,
  detectStuck,
  textFingerprint,
  type PriorTurnSignal,
  type StuckPolicy,
} from './stuck.js';
import type { KnowledgeSearch } from '../knowledge/passage.js';
import { TurnStopwatch, type TurnTimings } from './turn-timings.js';
import {
  ACTION_SLOT_PREFIX,
  confirmationOf,
  planAction,
  proposalDigest,
  renderProposal,
  type ActionDecision,
  type ActionTurnContext,
} from '../actions/actions.js';
import { displayPolicyFor, type DisplayPolicy } from './display-gate.js';
import { FactStore, type BusinessProfile, type Fact } from './facts.js';
import {
  checkDraft,
  namedMonths,
  withMonth,
  titleCarriesHardFact,
  type GuardrailViolation,
} from './guardrails.js';
import {
  chooseLocale,
  detectLanguage,
  LOCALE_SWITCH_CONFIDENCE,
  type LanguageDetection,
} from './language.js';
import {
  assessLanguage,
  DEFAULT_LANGUAGE_POLICY,
  decideBeforeFacts,
  decideBeforeModel,
  languageHistory,
  languageRequest,
  type LanguageAssessment,
  type LanguageDecision,
  type LanguagePolicy,
} from './language-policy.js';
import {
  extractionSystemPrompt,
  extractionUserMessage,
  regenerationMessage,
  conversationalSystemPrompt,
  smallTalkUserMessage,
  responseSystemPrompt,
  responseUserMessage,
  schedulingSystemPrompt,
  schedulingUserMessage,
  type AttachmentContext,
  withAttachmentContext,
  type HistoryEntry,
} from './prompts.js';
import type { SafetyOutcome } from './safety.js';
import {
  detectEnumSlots,
  extractionSchema,
  firstMissing,
  mergeSlots,
  namedSlot,
  type Intent,
  type SlotState,
} from './slots.js';
import {
  AgentTools,
  type KnowledgeSearchStats,
  type ToolOutcome,
  type ToolTraceEntry,
} from './tools.js';
import type { SchedulingPort } from '../scheduling/scheduling-port.js';
import {
  renderSchedulingDeclined,
  renderSchedulingDone,
  renderSchedulingProposal,
  SCHEDULING_MARK,
  schedulingPayload,
} from '../scheduling/scheduling-render.js';
import { verifiedQuoteDraft } from './verified-answer.js';
import { mentionsSelfHarm } from './crisis.js';

/**
 * One customer turn (AGENTS.md §7). Code makes every decision:
 *  1. detect language/script and choose the reply locale;
 *  2. ask the model (FAST tier) for candidate slots and intent, then
 *     validate them against the Domain Pack;
 *  3. route handover intents, or ask the first missing search slot (one
 *     question, no interrogation);
 *  4. once the minimum slots exist, search the catalog (value early), and
 *     try one relaxed search before reporting no results;
 *  5. let the model (STRONG tier) propose further read-only tool calls and
 *     draft the reply with fact references, within the tool/call budget;
 *  6. guard the draft and regenerate once if needed; a draft that fails
 *     twice hands over (GUARDRAIL). Business facts never come from the model.
 *
 * Failure policy: every failure ends in a locale template that only says
 * the message was recorded, with a distinct handover reason:
 * LLM_UNAVAILABLE (provider error/timeout), BUDGET_EXCEEDED (cost, call or
 * prompt-size limit), TOOL_LOOP_LIMIT (tool round/call limit),
 * CONNECTOR_UNAVAILABLE (CRM unreachable or invalid), NO_DATA (no data
 * source or record), GUARDRAIL (refusal or two rejected drafts).
 */

export interface AgentTurnInput {
  readonly turnKey: string;
  readonly customerText: string;
  /** An observation of the attached video, separate from what the customer wrote. */
  readonly attachment?: AttachmentContext;
  readonly history: readonly HistoryEntry[];
  readonly slots: SlotState;
  readonly conversationLocale?: LocaleId;
  readonly supportedLocales: readonly LocaleId[];
  readonly defaultLocale: LocaleId;
  readonly timeZone: string;
  /** Owner 2026-11-23: the business's own details, from tenant settings. */
  readonly businessProfile?: BusinessProfile;
  /** Owner 2026-11-24: the owner's own instructions (Rules tab). */
  readonly ownerRules?: readonly string[];
  /**
   * Progress signals for the STUCK trigger and the contact request, supplied
   * by the conversation layer from stored turns (oldest first).
   */
  /**
   * ADR 042: the answered batch held a voice note that could not be
   * transcribed (its text is empty), with the number of failed voice notes
   * in a row before it.
   */
  readonly voice?: { readonly failed: true; readonly failedBefore: number };
  /**
   * ADR 043: the batch is a public comment. It is answered (in private) only
   * when it asks something or shows interest; otherwise the turn ends with
   * NO_REPLY. Opt-out words, confirmations and business actions never apply.
   * ADR 090: `story_reply`, the batch answers one of the business's
   * Instagram stories; the prompts say the story is not visible.
   */
  readonly origin?: 'public_comment' | 'story_reply';
  readonly progress?: {
    readonly priorTurns: readonly PriorTurnSignal[];
    readonly stuck?: StuckPolicy;
  };
  /** Business actions this turn may propose or confirm (ADR 024). */
  readonly action?: ActionTurnContext;
  /** What is known about the contact; absent = never ask for a phone. */
  readonly contact?: {
    readonly hasPhone: boolean;
    readonly phoneRequested: boolean;
    /** ADR 108: contact asks already sent in this conversation (stored messages). */
    readonly asksSoFar?: number;
    /** This message is itself a phone number or @username. */
    readonly givenNow?: boolean;
  };
}

/** ADR 090: the prompt note for a reply to an Instagram story. */
function storyOrigin(input: AgentTurnInput): 'story_reply' | undefined {
  return input.origin === 'story_reply' ? 'story_reply' : undefined;
}

export interface AgentDependencies {
  readonly pack: DomainPack;
  readonly locales: LocaleRegistry;
  readonly connector: CrmConnector | undefined;
  readonly llm: MeteredLlm;
  readonly toolTimeoutMs: number;
  readonly maxOutputTokens: {
    readonly extract: number;
    readonly respond: number;
  };
  readonly now?: () => Date;
  /** Monotonic milliseconds for stage timings (default performance.now). */
  readonly clock?: () => number;
  /** Tenant and conversation this turn runs for; stamped on every fact. */
  readonly scope: {
    readonly tenantId: string;
    readonly conversationId: string;
  };
  /** Overrides to the connector-derived display policy (ADR 013). */
  readonly displayPolicy?: Partial<DisplayPolicy>;
  readonly languagePolicy?: LanguagePolicy;
  /** Retrieval over textual knowledge; absent = knowledge_search is not offered. */
  readonly knowledge?: KnowledgeSearch;
  /** Appointment scheduling (ADR 046); absent = the scheduling tools are not offered. */
  readonly scheduling?: SchedulingPort;
}

export type TurnOutcome =
  | 'ASKED_SLOT'
  | 'ANSWERED'
  | 'NO_RESULTS'
  | 'HANDOVER'
  | 'FALLBACK'
  | 'CLARIFICATION_REQUIRED'
  | 'ACTION_PROPOSED'
  | 'ACTION_CONFIRMED'
  | 'ACTION_DECLINED'
  /** ADR 043: a public comment that gets no answer; nothing is sent. */
  | 'NO_REPLY';

export interface AgentTurnResult {
  readonly reply: string;
  readonly locale: LocaleId;
  readonly slots: SlotState;
  readonly outcome: TurnOutcome;
  readonly intent: Intent | undefined;
  readonly handover?: HandoverReason;
  readonly askedSlot?: string;
  /** ADR 117: the knowledge search ran for a question and had no answer. */
  readonly knowledgeMissed?: boolean;
  readonly facts: readonly Fact[];
  readonly violations: readonly GuardrailViolation[];
  readonly regenerated: boolean;
  readonly extractionFailure?: string;
  readonly budget: BudgetSnapshot;
  readonly budgetStop?: BudgetStopReason;
  readonly tools: readonly ToolTraceEntry[];
  readonly language: LanguageDetection;
  readonly languageAssessment?: LanguageAssessment;
  /** Why the STUCK trigger fired, when it did. */
  readonly stuckReason?: string;
  /** Fingerprint of the normalized customer text (no raw text kept). */
  readonly textFingerprint: string;
  /** Fact ids that appear in the final reply (offers-shown tracking). */
  readonly shownFactIds: readonly string[];
  /** True when this reply asked the customer for a phone number. */
  readonly phoneRequested?: boolean;
  /** The customer asked to stop reminders; the commit step records it. */
  readonly optOut?: boolean;
  /** Typed outcome of a safety gate that blocked, clarified or escalated. */
  readonly safety?: SafetyOutcome;
  /** Provider error code when the turn ended because a model call failed. */
  readonly llmFailure?: string;
  /** What the commit step must do with business-action proposals. */
  readonly action?: ActionDecision;
  /** Stage timings; absent for a turn cut off by the caller's deadline. */
  readonly timings?: TurnTimings;
  /** Why this turn took its route, for logs (codes and counts, no text). */
  readonly routing?: TurnRouting;
  /**
   * ADR 105: the commercial request a handover carries for the operator (the
   * latest price or discount ask of this dialogue under a hidden-price or
   * discount policy).
   */
  readonly commercialRequest?: CommercialRequest;
}

export type CommercialRequest =
  'PRICE_REQUEST' | 'CUSTOM_QUOTE' | 'DISCOUNT_REQUEST';

/** Routing decision of one turn (2026-12-08: "?" changed the route, unseen in logs). */
export interface TurnRouting {
  /** answer_first, detail_step, intent_handover; other routes log "reply". */
  readonly decision: string;
  readonly knowledgeEnabled: boolean;
  readonly retrieval?: KnowledgeSearchStats;
  /** ADR 105: the effective policy codes and whether a quote tool was offered. */
  readonly pricePolicy: string;
  readonly discountPolicy: string;
  readonly quoteToolAvailable: boolean;
  readonly commercialRequest?: CommercialRequest;
}

/** Intents that show the customer is engaging (ADR 041, STUCK). */
const CONVERSATIONAL_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'greeting',
  'search',
  'details',
  'price',
  'availability',
  'booking_interest',
  'ai_question',
  'capabilities',
  'small_talk',
  'catalog_overview',
  'language_question',
  'attachment_question',
]);

/**
 * ADR 043 (owner decision 2026-11-07): a public comment is answered only when
 * it asks something or shows interest. Praise, emoji, abuse, complaints and
 * requests for a person are left to operators.
 */
const COMMENT_REPLY_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'search',
  'details',
  'price',
  'availability',
  'booking_interest',
  'capabilities',
  'catalog_overview',
  'regulated_info',
  'attachment_question',
]);

/** ADR 060: intents a knowledge turn cannot answer (commercial facts). */
const KNOWLEDGE_TURN_HANDOVER_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'price',
  'availability',
  'booking_interest',
]);

/**
 * Intents that ask something the knowledge may answer, decided by the
 * extractor's meaning, never by punctuation (owner screenshot 2026-12-08:
 * the same question with and without "?" took different routes).
 */
const QUESTION_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'details',
  'availability',
  'catalog_overview',
  'capabilities',
]);

/** "?" or a question particle: chat messages often drop the mark. */
const QUESTION_MARKS =
  /[?؟？]|\p{L}(?:mi|ми)(?:kan)?(?!\p{L})|(?<!\p{L})ли(?!\p{L})/iu;

/** Messages that ask nothing the knowledge could answer. */
const NO_QUESTION_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'greeting',
  'small_talk',
  'frustration',
  'language_question',
  'attachment_question',
]);

/** Stored as the turn's asked slot so a second frustration in a row is seen. */
export const FRUSTRATION_MARK = 'apology:frustration';

/** Stored as the turn's asked slot so a second out-of-scope request in a row is seen (ADR 072). */
export const OUT_OF_SCOPE_MARK = 'scope:outside';

/**
 * Stored as the turn's asked slot when a search found nothing and other
 * catalog items were offered instead (ADR 073): a second empty search in a
 * row goes to a person.
 */
export const NO_RESULTS_MARK = 'search:no_results';
/** askedSlot of a turn that said the knowledge does not confirm a question. */
export const CLARIFY_MARK = 'knowledge:clarify';

/** Intents that, sent with a language switch, are answered in the new language. */
const SWITCH_CONTENT_INTENTS: ReadonlySet<Intent> = new Set<Intent>([
  'catalog_overview',
  'search',
  'details',
  'price',
  'availability',
  'booking_interest',
  'capabilities',
  'attachment_question',
]);

/** How many catalog titles a "what do you have?" answer lists at most. */
const OVERVIEW_LIMIT = 8;

const HANDOVER_INTENTS: Partial<Record<Intent, HandoverReason>> = {
  human_request: 'CUSTOMER_REQUEST',
  complaint: 'COMPLAINT',
  negotiation: 'NEGOTIATION',
  account_question: 'AUTH_REQUIRED',
};

/** Tool-loop limits are distinct from cost/size limits for operators. */
export function budgetHandoverReason(
  reason: BudgetStopReason | undefined,
): HandoverReason {
  return reason === 'TOOL_ROUND_LIMIT' || reason === 'TOOL_CALL_LIMIT'
    ? 'TOOL_LOOP_LIMIT'
    : 'BUDGET_EXCEEDED';
}

const CONNECTOR_FAILURES: ReadonlySet<string> = new Set([
  'TIMEOUT',
  'UNAVAILABLE',
  'INVALID_OUTPUT',
]);

type Draft =
  | {
      readonly kind: 'draft';
      readonly text: string;
      readonly messages: LlmMessage[];
    }
  | { readonly kind: 'refusal' | 'truncated' | 'budget' }
  | { readonly kind: 'error'; readonly code: string };

/**
 * The locale a reply is written in (D17): a message that the language gate
 * rates HIGH for a supported locale decides it, so the customer is answered in
 * the language and script they just used, even for a one-word greeting
 * ("hello", "привет"). Otherwise the conversation keeps its locale
 * (chooseLocale). One threshold for both: before, a switch needed 0.6 while
 * the gate accepted 0.45, so a short message the gate called clear stayed in
 * the old locale and was then treated as unclear (ADR 013 amendment).
 */
/**
 * Guardrail findings that only mean the model could not word the facts it was
 * given (an unconfirmed price, its own availability words or digits, a stale
 * reference, length): a code-rendered option list is still a safe reply.
 */
const WORDING_ONLY: ReadonlySet<string> = new Set([
  'EMPTY',
  'TOO_LONG',
  'UNKNOWN_FACT',
  'STALE_FACT',
  'FACT_NOT_LIVE',
  'FACT_PROVENANCE_MISSING',
  'UNSOURCED_AVAILABILITY',
  'UNSOURCED_NUMBER',
  'UNSOURCED_CURRENCY',
]);

/**
 * Locale for a model-read reply-language request. Uzbek follows the script
 * the message is written in, falling back to the other Uzbek script when only
 * that one is offered.
 */
export function modelRequestedLocale(
  language: 'uz' | 'ru' | 'en',
  cyrillic: boolean,
  supported: readonly LocaleId[],
): LocaleId | undefined {
  const order: readonly LocaleId[] =
    language === 'uz'
      ? cyrillic
        ? ['uz-Cyrl', 'uz-Latn']
        : ['uz-Latn', 'uz-Cyrl']
      : [language];
  return order.find((id) => supported.includes(id));
}

function replyLocale(
  input: AgentTurnInput,
  locales: LocaleRegistry,
  assessment: LanguageAssessment,
  established: LocaleId | undefined,
): LocaleId {
  if (
    assessment.confidenceClass === 'HIGH' &&
    assessment.localeId !== undefined &&
    input.supportedLocales.includes(assessment.localeId)
  )
    return assessment.localeId;
  // A message that names no language keeps the one the customer last wrote
  // in clearly (D17), before the stored locale: that may be stale, e.g. set
  // by a wrong switch (staging 2026-11-23, "aylts" stuck in English).
  return chooseLocale(detectLanguage(input.customerText), {
    current: established ?? input.conversationLocale,
    supported: input.supportedLocales,
    fallback: input.defaultLocale,
    registry: locales,
  });
}

async function runAgentTurnLegacyAlphabet(
  input: AgentTurnInput,
  deps: AgentDependencies,
): Promise<AgentTurnResult> {
  const now = deps.now ?? ((): Date => new Date());
  const stopwatch = new TurnStopwatch(
    deps.clock ?? ((): number => performance.now()),
  );
  const { pack, locales, llm } = deps;
  const facts = new FactStore();
  const language = detectLanguage(input.customerText);
  const languagePolicy = deps.languagePolicy ?? DEFAULT_LANGUAGE_POLICY;
  const languageAssessment = assessLanguage(
    input.customerText,
    locales,
    languagePolicy,
  );
  // An explicit request ("write in Russian") outranks detection, now and
  // until the customer asks for another language, asks to be answered in the
  // language they write in, or clearly writes in another supported one (D17;
  // owner 2026-11-16: "o'zbekcha yozsam o'zbekcha, inglizcha bo'lsa
  // inglizcha").
  const asked = languageRequest(
    input.customerText,
    locales,
    input.supportedLocales,
  );
  let requested = asked?.kind === 'locale' ? asked.locale : undefined;
  const mirror = asked?.kind === 'mirror';
  const past = languageHistory(
    input.history,
    locales,
    languagePolicy,
    input.supportedLocales,
  );
  let localeId = replyLocale(
    input,
    locales,
    languageAssessment,
    past.established,
  );
  const wroteOther =
    languageAssessment.confidenceClass === 'HIGH' &&
    languageAssessment.localeId !== undefined &&
    languageAssessment.localeId !== past.pinned;
  const kept = mirror || wroteOther ? undefined : past.pinned;
  let spoken: typeof past = requested
    ? { ...past, pinned: requested }
    : kept
      ? past
      : { established: past.established, unclearStreak: past.unclearStreak };
  const pin = requested ?? kept;
  if (pin) localeId = pin;
  let modelLocale: LocaleId | undefined;
  let modelRequest: 'uz' | 'ru' | 'en' | undefined;
  let slots: SlotState = input.slots;
  let intent: Intent | undefined;
  let extractionFailure: string | undefined;
  // ADR 060: without a catalog connector a pack that offers knowledge_search
  // still gets tools, but only that one (no catalog, no scheduling).
  const tools =
    deps.connector ||
    (deps.knowledge && pack.tools.includes('knowledge_search'))
      ? new AgentTools({
          connector: deps.connector,
          pack,
          facts,
          budget: llm.budget,
          timeoutMs: deps.toolTimeoutMs,
          now,
          scope: deps.scope,
          ...(deps.knowledge ? { knowledge: deps.knowledge } : {}),
          ...(deps.connector && deps.scheduling
            ? { scheduling: deps.scheduling }
            : {}),
        })
      : undefined;

  const locale = (): LocalePack => locales.get(localeId);
  // Any message other than an exact confirmation or decline retires the open
  // proposal: what the customer confirms is always what they were shown last.
  let supersede: ActionDecision | undefined;
  const fingerprint = textFingerprint(normalizeForMatching(input.customerText));
  // Low-cardinality code of the route taken, set where code decides it.
  let route = 'reply';
  // ADR 105: the turn's pack already carries the tenant's effective policy.
  const commercial = packCommercialPolicy(pack);
  // The latest price or discount ask of this dialogue (oldest turn first).
  const commercialRequest = (): CommercialRequest | undefined => {
    const asked = [
      ...(input.progress?.priorTurns ?? []).map((turn) => turn.intent),
      intent,
    ]
      .reverse()
      .find((i) => i === 'price' || i === 'discount');
    if (asked === 'discount') return 'DISCOUNT_REQUEST';
    if (asked !== 'price') return undefined;
    if (commercial.priceHandling === 'CUSTOM_QUOTE') return 'CUSTOM_QUOTE';
    return commercial.priceHandling === 'HANDOVER'
      ? 'PRICE_REQUEST'
      : undefined;
  };
  const routing = (): TurnRouting => ({
    decision: route,
    knowledgeEnabled: tools?.available().includes('knowledge_search') === true,
    ...(tools?.lastKnowledge ? { retrieval: tools.lastKnowledge } : {}),
    pricePolicy: commercial.priceHandling,
    discountPolicy: commercial.discountHandling,
    quoteToolAvailable: tools?.available().includes('get_quote') === true,
    ...(commercialRequest() ? { commercialRequest: commercialRequest() } : {}),
  });
  const build = (
    reply: string,
    outcome: TurnOutcome,
    extra: Partial<AgentTurnResult> = {},
  ): AgentTurnResult => ({
    reply,
    locale: localeId,
    slots,
    outcome,
    intent,
    facts: facts.list(),
    violations: [],
    regenerated: false,
    extractionFailure,
    budget: llm.budget.snapshot,
    budgetStop: llm.budget.snapshot.stopReason,
    tools: tools?.trace ?? [],
    language,
    languageAssessment,
    textFingerprint: fingerprint,
    shownFactIds: [],
    ...(supersede ? { action: supersede } : {}),
    ...(outcome === 'HANDOVER' && commercialRequest()
      ? { commercialRequest: commercialRequest() }
      : {}),
    ...extra,
    timings: stopwatch.snapshot(),
    routing: routing(),
  });
  // ADR 060 amendment (2026-12-03): the collection step (detail ask, phone
  // ask, hand-over) a knowledge turn owes while the customer's question is
  // answered first. Any exit that is not a worded answer sends the step alone.
  let pendingStep: AgentTurnResult | undefined;
  // ADR 108: set after the third unanswered contact ask: the reply to the
  // customer's message is sent, then this line, and the chat goes to a person.
  let contactClosing: string | undefined;
  // ADR 117: set once the knowledge search of this turn found nothing.
  let knowledgeMissed = false;
  const finish = (
    reply: string,
    outcome: TurnOutcome,
    extra: Partial<AgentTurnResult> = {},
  ): AgentTurnResult => {
    const result: AgentTurnResult = {
      ...finishStep(reply, outcome, extra),
      ...(knowledgeMissed ? { knowledgeMissed: true } : {}),
    };
    if (
      contactClosing === undefined ||
      result.outcome === 'HANDOVER' ||
      result.outcome === 'NO_REPLY' ||
      result.reply.trim() === ''
    )
      return result;
    // "When would you like to go? Your request is accepted." contradicts.
    const said = result.reply
      .split(/(?<=[.!?…？؟]\s)|(?<=\n)/u)
      .filter((sentence) => !/[?？؟]/u.test(sentence))
      .join('')
      .trim();
    return {
      ...result,
      reply: said ? `${said}\n\n${contactClosing}` : contactClosing,
      outcome: 'HANDOVER',
      handover: 'NO_DATA',
    };
  };
  const finishStep = (
    reply: string,
    outcome: TurnOutcome,
    extra: Partial<AgentTurnResult> = {},
  ): AgentTurnResult => {
    if (pendingStep) {
      const step = pendingStep;
      return outcome === 'ANSWERED' &&
        reply.trim() !== '' &&
        step.handover !== 'STUCK'
        ? {
            ...step,
            // The stored answer may ask for the phone itself: ask once.
            reply:
              step.phoneRequested &&
              replyAlreadyAsksForPhone(reply, locales.all())
                ? reply
                : `${reply}\n\n${step.reply}`,
            facts: facts.list(),
            routing: routing(),
            shownFactIds: extra.shownFactIds ?? [],
            regenerated: extra.regenerated ?? false,
            ...(extra.safety && !step.safety ? { safety: extra.safety } : {}),
          }
        : step;
    }
    // STUCK: the same lack of progress for `repeatLimit` earlier turns ends in
    // a typed handover instead of asking or answering the same thing again.
    const stuck = input.progress
      ? detectStuck(
          input.progress.priorTurns,
          {
            outcome,
            askedSlot: extra.askedSlot,
            slotsFilled: Object.keys(extra.slots ?? slots).length,
            textFingerprint: fingerprint,
          },
          input.progress.stuck ?? DEFAULT_STUCK_POLICY,
        )
      : undefined;
    // ADR 041: a customer who asks or talks is not stuck because the bot
    // repeated its question; only a customer repeating the same message is.
    // A contact decline ("I'll write here") answers the contact ask: the
    // customer is talking, whatever the intent label says.
    const talking =
      stuck === 'SAME_QUESTION_REPEATED' &&
      ((intent !== undefined && CONVERSATIONAL_INTENTS.has(intent)) ||
        customerDeclinedPhone(input.customerText, [], locales.all()));
    if (stuck && !talking) {
      return build(locale().templates.handover.STUCK, 'HANDOVER', {
        handover: 'STUCK',
        stuckReason: stuck,
        slots: extra.slots ?? slots,
        safety: {
          status: 'ESCALATION_REQUIRED',
          gate: 'PROGRESS',
          reasonCodes: [stuck],
          escalation: { reason: 'STUCK', operatorNotified: false },
        },
      });
    }
    return build(reply, outcome, extra);
  };
  // A canned fallback line is never sent twice in a row: a person is offered
  // instead. Only for template fallbacks; a deliberate re-ask (e.g. a phone
  // number again after a voice transcript) must stay as it is.
  const unrepeated = (text: string): string => {
    const norm = (t: string): string => t.trim().replace(/\s+/gu, ' ');
    const last = [...input.history].reverse().find((h) => h.role === 'agent');
    return last && norm(last.text) === norm(text)
      ? locale().templates.offerOperator
      : text;
  };
  const recentAgentTexts = (count: number): string[] =>
    input.history
      .filter((h) => h.role === 'agent')
      .slice(-count)
      .map((h) => h.text);
  // Owner 2026-12-09 (ADR 108): up to three contact asks per conversation, each
  // after the answer to the customer's message, never in consecutive replies;
  // a bare decline gets no ask; the 2nd and 3rd offer an easier channel.
  // shortcut: asks are counted over the loaded history window, not all time.
  const MAX_CONTACT_ASKS = 3;
  // The caller counts the stored outbound asks of the whole conversation; the
  // history window is only the fallback (test chats, old rows).
  const contactAsksSoFar = (): number =>
    Math.max(
      input.contact?.asksSoFar ?? 0,
      input.history.filter(
        (entry) => entry.role === 'agent' && asksForContact(entry.text),
      ).length,
    );
  const contactAskFor = (reply: string): string | undefined => {
    const contact = input.contact;
    if (!contact || contact.hasPhone || contact.givenNow) return undefined;
    // "Decline" here means this message only (a decline earlier in the chat
    // does not stop the capped asks of ADR 108).
    if (customerDeclinedPhone(input.customerText, [], locales.all()))
      return undefined;
    const asked = contactAsksSoFar();
    if (asked >= MAX_CONTACT_ASKS) return undefined;
    const options =
      asked === 0
        ? [
            pack.contactQuestion?.[localeId],
            locale().templates.phoneRequest,
            ...locale().phoneRequestVariants,
          ]
        : [...locale().contactRetryVariants];
    const candidates = options.filter((text): text is string => !!text);
    const previous = recentAgentTexts(1)[0];
    if (
      previous !== undefined &&
      (replyAlreadyAsksForPhone(previous, locales.all()) ||
        candidates.some((option) => previous.includes(option)))
    )
      return undefined;
    if (/[?？؟]/u.test(reply) || replyAlreadyAsksForPhone(reply, locales.all()))
      return undefined;
    // Every wording used lately: no ask rather than a repeat.
    const recent = asked === 0 ? recentAgentTexts(4) : recentAgentTexts(20);
    return candidates.find((o) => !recent.some((text) => text.includes(o)));
  };
  // ADR 043: a skipped public comment keeps the conversation as it was.
  const fromComment = input.origin === 'public_comment';
  const noReply = (extra: Partial<AgentTurnResult> = {}): AgentTurnResult =>
    build('', 'NO_REPLY', {
      ...(extra.llmFailure ? { llmFailure: extra.llmFailure } : {}),
      ...(extra.budgetStop ? { budgetStop: extra.budgetStop } : {}),
      slots: input.slots,
    });
  const handover = (
    reason: HandoverReason,
    extra: Partial<AgentTurnResult> = {},
    text?: string,
  ): AgentTurnResult =>
    // A comment that is not (yet) known to be a question is never answered,
    // not even with a handover notice; operators still see it in the inbox.
    fromComment && (intent === undefined || !COMMENT_REPLY_INTENTS.has(intent))
      ? noReply(extra)
      : finish(text ?? locale().templates.handover[reason], 'HANDOVER', {
          handover: reason,
          ...extra,
        });

  if (!fromComment && mentionsSelfHarm(input.customerText, locales.all()))
    return handover('CUSTOMER_REQUEST', {}, locale().templates.crisis);

  // Video contents do not create a customer request when no text was sent.
  if (!fromComment && input.attachment && input.customerText.trim() === '') {
    const templates = locale().templates;
    return build(
      input.attachment.observation?.trim()
        ? templates.videoAskQuestion
        : templates.videoUnavailable,
      'CLARIFICATION_REQUIRED',
    );
  }

  // ADR 042: an unreadable voice note is never a customer message. Without
  // other text it is answered by code: ask to type, or after repeated
  // failures a person (core/speech decideVoice); no model call.
  if (input.voice?.failed && input.customerText.trim() === '') {
    const decision = decideVoice(
      { ok: false, code: 'UNINTELLIGIBLE' },
      input.voice.failedBefore,
    );
    return decision.action === 'HANDOVER'
      ? handover('VOICE_UNREADABLE')
      : finish(locale().templates.voiceNotUnderstood, 'CLARIFICATION_REQUIRED');
  }

  // Tier-0 language gate: runs before any metered model call. Clarification
  // keeps the slots and history untouched so the conversation resumes once
  // the customer writes in a supported language.
  const languageStop = (
    decision: LanguageDecision,
  ): AgentTurnResult | undefined => {
    if (decision.action === 'PROCEED') return undefined;
    // Owner 2026-12-14: a short message that names a detail we ask for ("fukuok")
    // was understood, whatever language a bare name looks like.
    if (
      languageAssessment.ambiguity !== 'UNSUPPORTED_SCRIPT' &&
      ['NONE', 'LOW'].includes(languageAssessment.confidenceClass) &&
      input.customerText.trim().split(/\s+/u).length <= 3 &&
      Object.entries(slots).some(
        ([key, entry]) => input.slots[key]?.value !== entry.value,
      )
    )
      return undefined;
    if (fromComment) return noReply();
    if (decision.action === 'CLARIFY') {
      return finish(
        locale().templates.languageClarification,
        'CLARIFICATION_REQUIRED',
        {
          // Nothing extracted from a message we could not read reliably is
          // kept; the history still carries it for the next turn.
          slots: input.slots,
          safety: {
            status: 'CLARIFICATION_REQUIRED',
            gate: 'LANGUAGE',
            reasonCodes: decision.reasonCodes,
          },
        },
      );
    }
    return handover('LOW_LANG_CONFIDENCE', {
      slots: input.slots,
      safety: {
        status: 'ESCALATION_REQUIRED',
        gate: 'LANGUAGE',
        reasonCodes: decision.reasonCodes,
        escalation: { reason: 'LOW_LANG_CONFIDENCE', operatorNotified: false },
      },
    });
  };
  // Tier-0: a whole-message opt-out ("/stop") is honoured before any model
  // call, in any supported language, and answered with a fixed template.
  if (!fromComment && isOptOutMessage(input.customerText, locales.all())) {
    return build(locale().templates.optOutConfirmation, 'ANSWERED', {
      optOut: true,
    });
  }
  // Tier-0: an exact confirmation or decline of the open proposal is decided
  // by code, before any model call. A model-classified "yes" never confirms.
  const pending = fromComment ? undefined : input.action?.pending;
  if (pending) {
    const answer = confirmationOf(input.customerText, locales.all());
    // A scheduling change is applied at commit; the reply names exactly what
    // was stored (and is replaced there if the change no longer applies).
    const marked = pending.scheduling
      ? { askedSlot: SCHEDULING_MARK }
      : undefined;
    if (answer === 'CONFIRM')
      return build(
        pending.scheduling
          ? renderSchedulingDone(pending.scheduling, locale(), input.timeZone)
          : locale().templates.actions.received,
        'ACTION_CONFIRMED',
        {
          ...marked,
          action: {
            kind: 'CONFIRM',
            proposalId: pending.id,
            digest: pending.digest,
          },
        },
      );
    if (answer === 'DECLINE')
      return build(
        pending.scheduling
          ? renderSchedulingDeclined(pending.scheduling, locale())
          : locale().templates.actions.declined,
        'ACTION_DECLINED',
        {
          ...marked,
          action: { kind: 'DECLINE', proposalId: pending.id },
        },
      );
    supersede = { kind: 'SUPERSEDE', proposalId: pending.id };
  } else if (!fromComment) {
    // Owner 2026-11-30: a plain yes/no to the operator offer, or a plain "no"
    // to an open question ("Qaysi mahsulot...?"), is decided by code; the
    // model read it as a new, unclear message and the question came back.
    const lastAgent = [...input.history]
      .reverse()
      .find((entry) => entry.role === 'agent');
    const offered =
      lastAgent !== undefined &&
      locales
        .all()
        .some((pack) => lastAgent.text.includes(pack.templates.offerOperator));
    const askedKey = input.progress?.priorTurns.at(-1)?.askedSlot;
    const openQuestion = pack.slots.some(
      (slot) => slot.key === askedKey && slot.type === 'text',
    );
    const answer =
      offered || openQuestion
        ? confirmationOf(input.customerText, locales.all())
        : undefined;
    if (answer === 'CONFIRM' && offered) return handover('CUSTOMER_REQUEST');
    if (answer === 'DECLINE')
      return build(locale().templates.offerDeclined, 'ANSWERED');
  }
  const early = languageStop(
    decideBeforeModel(languageAssessment, spoken, languagePolicy),
  );
  if (early) return early;
  const lastAgentText = [...input.history]
    .reverse()
    .find((entry) => entry.role === 'agent')
    ?.text.trim();
  const matchPhrase = (text: string): string =>
    normalizeForMatching(text).replace(/[.!?…？؟\s]+$/u, '');
  const customerPhrase = matchPhrase(input.customerText);
  // Any wording of a contact ask (template, pack question, variant or stem).
  const asksForContact = (text: string): boolean =>
    replyAlreadyAsksForPhone(text, locales.all()) ||
    locales
      .all()
      .some(
        ({ id, templates, phoneRequestVariants, contactRetryVariants }) =>
          text.includes(templates.phoneRequest) ||
          (pack.contactQuestion?.[id] !== undefined &&
            text.includes(pack.contactQuestion[id])) ||
          phoneRequestVariants.some((variant) => text.includes(variant)) ||
          contactRetryVariants.some((variant) => text.includes(variant)),
      );
  const contactJustAsked =
    !fromComment &&
    !asked &&
    input.contact?.givenNow !== true &&
    lastAgentText !== undefined &&
    asksForContact(lastAgentText);
  // ADR 108: the third contact ask went unanswered: no more asks. A bare
  // decline gets the closing line at once; a real question is answered first
  // and the closing line follows it in the same reply (see `finish`). The line
  // is the pack's owner-approved handover message or a "saved for the team"
  // template; it promises no reply.
  if (
    contactJustAsked &&
    input.contact &&
    !input.contact.hasPhone &&
    contactAsksSoFar() >= MAX_CONTACT_ASKS
  ) {
    const closing =
      pack.handoverMessage?.[localeId] ?? locale().templates.contactNotGiven;
    if (
      customerDeclinedPhone(input.customerText, [], locales.all()) ||
      confirmationOf(input.customerText, locales.all()) === 'DECLINE'
    )
      return handover('NO_DATA', {}, closing);
    contactClosing = closing;
  }
  // "Why do you need my number?" after a contact ask, also when the "fine,
  // ask here" reply to a decline came in between (owner screenshot 2026-12-07).
  if (
    !fromComment &&
    !asked &&
    input.contact?.givenNow !== true &&
    recentAgentTexts(2).some(asksForContact) &&
    locales
      .all()
      .some(({ contactPurposeQuestions }) =>
        contactPurposeQuestions.some(
          (question) => matchPhrase(question) === customerPhrase,
        ),
      )
  )
    return finish(unrepeated(locale().templates.contactPurpose), 'ANSWERED');
  // Owner 2026-12-07 screenshot: "yo'q" to a contact ask was searched as a
  // request and ended in "nothing found". A bare no is a decline: calm reply.
  if (
    contactJustAsked &&
    // Only a bare no: "no phone, tell me the price here" is still a request.
    (confirmationOf(input.customerText, locales.all()) === 'DECLINE' ||
      locales
        .all()
        .some((pack) =>
          (pack.phoneDeclinePhrases ?? []).some(
            (phrase) => matchPhrase(phrase) === customerPhrase,
          ),
        ))
  )
    return build(unrepeated(locale().templates.offerDeclined), 'ANSWERED');

  // 1-2. Candidate slots: deterministic enum matches plus model extraction.
  const deterministic = detectEnumSlots(pack, input.customerText);
  let proposed: Record<string, string | null> = { ...deterministic };
  let otherNames: readonly string[] = [];
  stopwatch.gatesDone();
  try {
    const attachmentAvailable = Boolean(input.attachment?.observation?.trim());
    const { schema, jsonSchema } = extractionSchema(pack, attachmentAvailable);
    const prompt = withAttachmentContext(
      {
        system: extractionSystemPrompt(
          pack,
          locales.all(),
          attachmentAvailable,
        ),
        user: extractionUserMessage(
          input.history,
          input.customerText,
          storyOrigin(input),
        ),
      },
      input.attachment,
    );
    const result = await stopwatch.time('extract', () =>
      llm.structured({
        tier: 'FAST',
        purpose: 'extract',
        system: prompt.system,
        messages: [{ role: 'user', text: prompt.user }],
        schemaName: 'turn_extraction',
        schema,
        jsonSchema,
        maxOutputTokens: deps.maxOutputTokens.extract,
      }),
    );
    if (result.value) {
      intent = result.value.intent;
      otherNames = (result.value.names ?? [])
        .map((name) => unifyApostrophes(name).trim())
        .filter((name) => name.length > 1 && name.length <= 80)
        .slice(0, 3);
      const fromModel = Object.fromEntries(
        Object.entries(result.value.slots).filter(
          ([, value]) => value !== null,
        ),
      );
      proposed = { ...deterministic, ...fromModel };
      const { language: lang, script } = result.value;
      const replyLanguage = result.value.reply_language;
      if (replyLanguage !== undefined && replyLanguage !== 'none')
        modelRequest = replyLanguage;
      if (lang !== 'other' && script !== 'other')
        modelLocale = locales.find(lang, script)?.id;
      if (
        pin === undefined &&
        input.conversationLocale === undefined &&
        language.confidence < LOCALE_SWITCH_CONFIDENCE &&
        lang !== 'other' &&
        script !== 'other'
      ) {
        const match = locales.find(lang, script);
        if (match && input.supportedLocales.includes(match.id))
          localeId = match.id;
      }
      // Owner 2026-11-17: "men qaysi tilda yozsam, o'sha tilda javob berishi
      // kerak". Inside a conversation a message the heuristic reads only
      // weakly (short, mixed) is answered in the language the extraction
      // model names, when the heuristic guesses that same language or none,
      // in the same script; never against the heuristic, never for a message
      // without a lower-case word (an acronym says nothing about language),
      // and never instead of an explicit request. A message the heuristic
      // cannot read at all ("aylts") never moves away from the language the
      // customer clearly wrote in earlier (staging 2026-11-23).
      if (
        requested === undefined &&
        !mirror &&
        languageAssessment.confidenceClass !== 'HIGH' &&
        modelLocale !== undefined &&
        modelLocale !== localeId &&
        input.supportedLocales.includes(modelLocale) &&
        (language.language === lang ||
          (language.language === 'unknown' &&
            (past.established === undefined ||
              past.established === modelLocale))) &&
        language.script === script &&
        /\p{Ll}{3}/u.test(input.customerText)
      ) {
        localeId = modelLocale;
      }
    } else {
      extractionFailure = result.failure;
      if (result.failure === 'refusal') return handover('GUARDRAIL');
    }
  } catch (error: unknown) {
    if (error instanceof BudgetExhaustedError) {
      return handover(budgetHandoverReason(error.reason), {
        budgetStop: error.reason,
      });
    }
    if (!isLlmError(error)) throw error;
    // Provider down or timed out: acknowledge and hand over, never improvise.
    extractionFailure = error.code;
    return handover('LLM_UNAVAILABLE', { llmFailure: error.code });
  }
  // A whole-message catalog request must not inherit an item the model saw
  // in history. Use the same locale examples that guide extraction.
  if (
    locales
      .all()
      .some(
        ({ id, intentExamples }) =>
          input.supportedLocales.includes(id) &&
          intentExamples?.catalog_overview?.some(
            (example) => matchPhrase(example) === customerPhrase,
          ),
      )
  ) {
    intent = 'catalog_overview';
    proposed = {};
  }
  if (
    fromComment &&
    (intent === undefined || !COMMENT_REPLY_INTENTS.has(intent))
  )
    return noReply();
  const before = slots;
  const merged = mergeSlots(
    pack,
    slots,
    intent === 'attachment_question' ? {} : proposed,
  );
  slots = merged.state;
  // ADR 072: did this message give any slot (new or changed)?
  const gaveSlot = Object.entries(slots).some(
    ([key, entry]) => before[key]?.value !== entry.value,
  );
  const invalid = merged.invalid;
  // A correction that restates a date ("I said January") is a detail to
  // answer, not only a frustrated remark.
  if (
    intent === 'frustration' &&
    pack.knowledge.answerMode === 'VERBATIM' &&
    namedMonths(input.customerText).size > 0
  )
    intent = 'details';
  // ADR 046: a scheduling turn starts on a booking intent and continues while
  // the previous reply was part of the same scheduling exchange.
  const schedulingTurn =
    !fromComment &&
    intent !== 'regulated_info' &&
    intent !== 'catalog_overview' &&
    tools?.available().includes('find_slots') === true &&
    (intent === 'booking_interest' ||
      input.progress?.priorTurns.at(-1)?.askedSlot === SCHEDULING_MARK);

  // A stored answer that only speaks of another month is not this customer's
  // answer (owner screenshot 2026-12-14: "yanvar" got the December text).
  const fittingAnswers = (
    found: ToolOutcome,
  ): readonly { text: string; question?: string }[] => {
    if (!found.ok || found.outcome !== 'FOUND') return [];
    const said = namedMonths(input.customerText);
    const wanted = said.size
      ? said
      : namedMonths(
          Object.values(slots)
            .map((slot) => String(slot.value))
            .join(' '),
        );
    return (found.knowledgePassages ?? []).flatMap((stored, i) => {
      const passage = stored.trim();
      const question = found.knowledgeQuestions?.[i];
      if (passage === '') return [];
      const months = [...namedMonths(passage)];
      if (
        wanted.size === 0 ||
        months.length === 0 ||
        months.some((month) => wanted.has(month))
      )
        return [{ text: passage, question }];
      // Owner 2026-12-14: an offer that ends in "leave your phone" holds for
      // any date, so it is said for the customer's month. A stored fact about
      // a month (no contact ask) is never moved to another one.
      const [month] = wanted;
      if (
        wanted.size === 1 &&
        month !== undefined &&
        replyAlreadyAsksForPhone(passage, locales.all())
      ) {
        const moved = withMonth(passage, month);
        if (moved) return [{ text: moved, question }];
      }
      return [];
    });
  };
  // Similarity proposes, the model chooses (or refuses); the text sent is
  // the stored one.
  const chosen = new Map<string, string | undefined>();
  // A short message is searched with the earlier lines (knowledgeQuery).
  const searchedAlone =
    knowledgeQuery(input.customerText, input.history) ===
    normalizeQuery(input.customerText);
  const storedAnswer = async (
    found: ToolOutcome,
    // True when the search text was the message alone: with earlier lines in
    // it, a high score can belong to the previous question.
    alone = false,
  ): Promise<string | undefined> => {
    const candidates = fittingAnswers(found);
    const first = candidates[0]?.text;
    if (first === undefined) return undefined;
    const top =
      alone && found.ok && found.knowledgePassages?.[0]?.trim() === first
        ? (tools?.lastKnowledge?.topScore ?? 0)
        : 0;
    if (top >= CERTAIN_SCORE) return first;
    const key = candidates.map((c) => c.text).join('\u0000');
    if (!chosen.has(key)) {
      const index = await stopwatch.time('extract', () =>
        selectStoredAnswer(llm, {
          history: input.history,
          message: input.customerText,
          candidates,
          maxOutputTokens: deps.maxOutputTokens.extract,
        }),
      );
      chosen.set(
        key,
        index === undefined ? undefined : candidates[index]?.text,
      );
    }
    return chosen.get(key);
  };

  // Owner 2026-12-14 (screenshot): a stored answer's own "leave your number"
  // is a contact ask too: dropped when the number is known, declined, asked
  // three times, or asked in the last reply (ADR 108).
  const withoutUnwantedAsk = (passage: string): string => {
    const contact = input.contact;
    const unwanted =
      contact !== undefined &&
      (contact.hasPhone ||
        contact.givenNow === true ||
        customerDeclinedPhone(input.customerText, [], locales.all()) ||
        contactAsksSoFar() >= MAX_CONTACT_ASKS ||
        replyAlreadyAsksForPhone(recentAgentTexts(1)[0] ?? '', locales.all()));
    return unwanted ? withoutContactAsk(passage, locales.all()) : passage;
  };

  // The stored text is sent as it is only to a customer who writes its
  // language and script; anyone else gets it translated (D17).
  const inCustomerLanguage = async (stored: string): Promise<string> => {
    // The stored text was written for a first message: once the agent has
    // spoken, its opening "Salom!" would greet the customer a second time.
    const agentSpoke = input.history.some((entry) => entry.role === 'agent');
    const unasked = withoutUnwantedAsk(stored);
    const passage = agentSpoke
      ? withoutLeadingGreeting(unasked, locales.all())
      : unasked;
    const written = detectLanguage(passage);
    const source =
      written.language === 'unknown' || written.script === 'unknown'
        ? undefined
        : locales.find(written.language, written.script)?.id;
    if (!source || source === localeId) return passage;
    const translated = await stopwatch.time('respond', () =>
      translateStoredAnswer(llm, {
        passage,
        language: locale().promptName,
        maxOutputTokens: deps.maxOutputTokens.respond,
      }),
    );
    return translated ?? passage;
  };

  // ADR 105/108: the bot never offers, negotiates or promises a discount
  // itself (owner 2026-12-08). DISALLOW says so without claiming the business
  // has none. A question about payment terms (negotiation) or, when the
  // business shows verified discounts, a discount question is answered from
  // the knowledge when it has an answer (ADR 108); without one it goes to a
  // person as before.
  if (intent === 'discount' && commercial.discountHandling === 'DISALLOW') {
    route = 'discount_policy';
    return finish(
      unrepeated(locale().templates.discountUnavailable),
      'ANSWERED',
    );
  }
  let policyOutcome: ToolOutcome | undefined;
  if (
    (intent === 'negotiation' ||
      (intent === 'discount' &&
        commercial.discountHandling === 'SHOW_VERIFIED_DISCOUNT')) &&
    tools?.available().includes('knowledge_search') === true
  ) {
    try {
      const found = await stopwatch.time('search', () =>
        tools.searchKnowledge(
          knowledgeQuery(input.customerText, input.history),
          { discountQuestion: intent === 'discount' },
        ),
      );
      // A discount answer must state a discount itself; an unrelated passage
      // is no verified discount (ADR 108).
      const passages = facts
        .list()
        .flatMap((fact) =>
          fact.value.kind === 'knowledge' ? [fact.value.text] : [],
        );
      if (
        found.ok &&
        found.outcome === 'FOUND' &&
        passages.length > 0 &&
        (intent !== 'discount' || passages.some(statesDiscount)) &&
        // A VERBATIM pack answers only with a stored text that fits; without
        // one the question still goes to a person.
        (pack.knowledge.answerMode !== 'VERBATIM' ||
          (await storedAnswer(found, searchedAlone)) !== undefined)
      )
        policyOutcome = found;
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError)
        return handover(budgetHandoverReason(error.reason), {
          budgetStop: error.reason,
        });
      throw error;
    }
  }
  if (intent === 'discount' && !policyOutcome) {
    route = 'discount_policy';
    return handover('NEGOTIATION');
  }

  // 3. Handover intents and missing search information.
  const reason = intent ? HANDOVER_INTENTS[intent] : undefined;
  if (reason && !(intent === 'negotiation' && policyOutcome)) {
    route = 'intent_handover';
    // Owner screenshot 2026-12-08: "can I talk by phone, give me the number"
    // got only "request saved", twice. The business's own phone (profile,
    // rendered by code) lets the customer call while a person picks it up.
    const phone =
      reason === 'CUSTOMER_REQUEST'
        ? input.businessProfile?.phone?.trim()
        : undefined;
    return handover(
      reason,
      {},
      phone ? `${locale().templates.handover[reason]}\n☎️ ${phone}` : undefined,
    );
  }
  // A request to switch language is acknowledged in the new language by
  // code; its words ("ingliz tilida") are not what the customer asks about,
  // so nothing extracted from it is kept. The facts gate still applies: a
  // request never makes unreadable text understood.
  // ADR 073: a request the word lists missed (any wording or spelling) is
  // read by the extraction model. It is taken only for a supported locale,
  // never on a question about which languages are spoken, and never when
  // this message named an item (an item named after a language is not a request).
  if (asked === undefined && modelRequest !== undefined) {
    const target = modelRequestedLocale(
      modelRequest,
      language.script === 'Cyrl',
      input.supportedLocales,
    );
    const namedItem = pack.slots.some(
      (slot) =>
        slot.searchFilter?.kind === 'title' &&
        slots[slot.key] !== undefined &&
        before[slot.key]?.value !== slots[slot.key]?.value,
    );
    if (target && intent !== 'language_question' && !namedItem) {
      requested = target;
      localeId = target;
      spoken = { ...past, pinned: target };
    }
  }
  const previous = past.pinned ?? input.conversationLocale ?? past.established;
  let switchedFor: 'content' | 'repeat' | undefined;
  if (requested && requested !== previous) {
    const unclear = languageStop(
      decideBeforeFacts(
        languageAssessment,
        spoken,
        localeId,
        locales,
        modelLocale,
        languagePolicy,
      ),
    );
    if (unclear) return unclear;
    // ADR 073 (owner's test chat 2026-11-17): a switch that also asks for
    // something ("tell me about them, in Russian") is answered in the
    // new language; one that points back at a catalog list ("shuni rus
    // tilida bo'lsin") lists it again in the new language. Only a bare
    // request gets the acknowledgement.
    const lastAgent = [...input.history]
      .reverse()
      .find((entry) => entry.role === 'agent');
    const listedBefore =
      lastAgent !== undefined &&
      locales
        .all()
        .some((pack) => lastAgent.text.includes(pack.templates.catalogIntro));
    // "ingliz tilida gaplash" is often read as a search for an English
    // item: a search whose item name came from this very message is the
    // request's own words, so it is only acknowledged.
    const titleFromRequest = pack.slots.some(
      (slot) =>
        slot.searchFilter?.kind === 'title' &&
        slots[slot.key] !== undefined &&
        before[slot.key]?.value !== slots[slot.key]?.value,
    );
    if (
      intent !== undefined &&
      SWITCH_CONTENT_INTENTS.has(intent) &&
      !((intent === 'search' || intent === 'details') && titleFromRequest)
    )
      switchedFor = 'content';
    else if (listedBefore) switchedFor = 'repeat';
    else
      return finish(locale().templates.languageSwitched, 'ANSWERED', {
        slots: input.slots,
      });
    // The words of the request ("rus tilida") are not what the customer asks
    // about: nothing extracted from this message is kept.
    slots = before;
  }
  // "Answer in the language I write in": acknowledged by code in the language
  // of this message; nothing extracted from it is kept.
  if (mirror) {
    // The acknowledgement is in the language the message itself is written
    // in, weak evidence included; a request word proves nothing on its own.
    localeId = languageAssessment.localeId ?? past.established ?? localeId;
    const unclear = languageStop(
      decideBeforeFacts(
        languageAssessment,
        spoken,
        localeId,
        locales,
        modelLocale,
        languagePolicy,
      ),
    );
    if (unclear) return unclear;
    return finish(locale().templates.languageMirror, 'ANSWERED', {
      slots: input.slots,
    });
  }
  // Truthful AI disclosure when asked (addendum §3.10).
  if (intent === 'ai_question')
    return finish(locale().templates.aiDisclosure, 'ANSWERED');

  // Business action: started by a trigger intent or continued while its
  // fields are being collected. Questions and the proposal are code-rendered.
  const actionContext =
    fromComment || intent === 'attachment_question' ? undefined : input.action;
  const candidate = actionContext?.available.find(
    (entry) =>
      !schedulingTurn &&
      ((intent !== undefined &&
        (entry.spec.triggerIntents as readonly string[]).includes(intent)) ||
        entry.spec.key === actionContext.collecting),
  );
  if (actionContext && candidate) {
    const plan = planAction(candidate.spec, slots, actionContext.contact);
    if (plan.kind === 'ASK') {
      const field = plan.field;
      const question =
        field.from.kind === 'slot'
          ? pack.slots.find(
              (slot) => slot.key === (field.from as { slot: string }).slot,
            )?.questions[localeId]
          : field.from.field === 'phone'
            ? locale().templates.phoneRequest
            : locale().templates.actions.askName;
      return finish(
        question ?? locale().templates.notUnderstood,
        'ASKED_SLOT',
        {
          askedSlot: `${ACTION_SLOT_PREFIX}${candidate.spec.key}:${field.name}`,
        },
      );
    }
    return finish(
      renderProposal(candidate, plan.payload, locale()),
      'ACTION_PROPOSED',
      {
        action: {
          kind: 'PROPOSE',
          actionKey: candidate.spec.key,
          payload: plan.payload,
          digest: proposalDigest(
            actionContext.scope,
            candidate.spec.key,
            plan.payload,
          ),
          expiresAfterMinutes: candidate.spec.expiresAfterMinutes,
          ...(pending ? { supersedes: pending.id } : {}),
        },
      },
    );
  }

  // Every customer-facing draft passes this guardrail and display gate (also
  // the code-rendered fallback below).
  // ADR 073 A1/A2 (owner 2026-11-17: "xuddi inson bilan gaplashgandek"):
  // replies that carry no hard fact (small talk, what the assistant can do,
  // mild frustration, a request outside the business) are worded by the model
  // for this very message, with the next question asked in its own words.
  // The code still decides what to convey and which question comes next;
  // the draft passes the same guardrail and display gate, and the code
  // template is the fallback when the model fails, is out of budget, or the
  // draft is refused or identical to the previous bot message.
  // ADR 108: a reply that hands the question to a person instead of answering
  // it: a known whole phrase, or (structurally) a sentence that names a person
  // and a deferral verb without speaking of the contact.
  const defersToPerson = (text: string): boolean => {
    const normalized = normalizeForMatching(text);
    const has = (needles: readonly string[], within: string): boolean =>
      needles.some((n) => within.includes(normalizeForMatching(n)));
    return locales
      .all()
      .some(
        (l) =>
          has(l.deferStems, normalized) ||
          normalized
            .split(/[.!?…]+/u)
            .some(
              (sentence) =>
                has(l.deferPersons, sentence) &&
                has(l.deferVerbs, sentence) &&
                !has(l.contactWords, sentence),
            ),
      );
  };
  const conversationalReply = async (brief: {
    readonly kind:
      | 'small_talk'
      | 'capabilities'
      | 'frustration'
      | 'out_of_scope'
      | 'language_question'
      | 'attachment_question'
      | 'ask_detail'
      | 'conversation'
      | 'awaiting_contact'
      | 'knowledge_clarification'
      | 'price_policy'
      | 'request_sent';
    readonly convey: string;
    readonly ask: string;
  }): Promise<string | undefined> => {
    try {
      stopwatch.countRound();
      const prompt = withAttachmentContext(
        {
          system: conversationalSystemPrompt(
            pack,
            locale(),
            {
              ...brief,
              contactKnown: Boolean(
                input.contact?.hasPhone || input.contact?.givenNow,
              ),
            },
            input.businessProfile,
            input.ownerRules,
            pendingStep !== undefined,
          ),
          user: smallTalkUserMessage(
            input.history,
            input.customerText,
            storyOrigin(input),
          ),
        },
        input.attachment,
      );
      const reply = await stopwatch.time('respond', () =>
        llm.withTools({
          tier: 'FAST',
          purpose: 'respond',
          system: prompt.system,
          messages: [{ role: 'user', text: prompt.user }],
          tools: [],
          maxOutputTokens: deps.maxOutputTokens.respond,
        }),
      );
      if (reply.stopReason !== 'end' || !reply.text.trim()) return undefined;
      // The model's way to decline a question it cannot answer without facts.
      if (/\bNO_ANSWER\b/u.test(reply.text)) return undefined;
      // ADR 108: "a colleague will check" is no answer; the system hands over.
      if (brief.kind === 'conversation' && defersToPerson(reply.text))
        return undefined;
      const text = guard(reply.text).rendered?.trim();
      const last = [...input.history].reverse().find((h) => h.role === 'agent');
      if (!text || (last && last.text.trim() === text)) return undefined;
      return text;
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError || isLlmError(error))
        return undefined;
      throw error;
    }
  };
  const guard = (text: string): ReturnType<typeof checkDraft> =>
    stopwatch.timeSync('guardrail', () => {
      if (intent !== 'attachment_question') {
        facts.addClockIfReferenced(text, now(), deps.scope);
        facts.addProfileIfReferenced(
          text,
          input.businessProfile,
          deps.scope,
          now(),
        );
      }
      return checkDraft(text, {
        facts,
        locale: locale(),
        customerTexts: [
          input.customerText,
          ...input.history
            .filter((h) => h.role === 'customer')
            .map((h) => h.text),
        ],
        timeZone: input.timeZone,
        now: now(),
        evidence: {
          tenantId: deps.scope.tenantId,
          conversationId: deps.scope.conversationId,
          policy: displayPolicyFor(
            // Strictest policy when no connector is wired.
            deps.connector?.capabilities ?? {
              liveQuote: true,
              availability: true,
            },
            deps.displayPolicy,
          ),
        },
      });
    });

  if (intent === 'attachment_question') {
    const reply = await conversationalReply({
      kind: 'attachment_question',
      convey: '',
      ask: '',
    });
    return reply
      ? finish(reply, 'ANSWERED')
      : finish(locale().templates.videoAskQuestion, 'CLARIFICATION_REQUIRED');
  }

  // Catalog titles as fact references rendered by code (AUD-10): a title
  // that states a price or availability is left out.
  const titleLines = (items: readonly CatalogItem[], max: number): string[] =>
    items.slice(0, max).flatMap((item) => {
      if (titleCarriesHardFact(item.title, locale())) return [];
      const fact = [...facts.list()]
        .reverse()
        .find(
          (f) =>
            f.value.kind === 'title' &&
            f.value.text === item.title &&
            f.provenance.sourceEntityId === item.sourceEntityId,
        );
      return fact ? [`• {{${fact.id}}}`] : [];
    });
  // ADR 073: the catalog without a filter, as a guarded list between a lead
  // and a closing line. An empty list and a failed read need different replies.
  // ADR 109: a pack may collect the request instead of reporting "not found".
  const collectRequest =
    pack.noResults === 'collect_request' &&
    pack.slots.some((slot) => slot.requiredFor.includes('handover'));
  const catalogList = async (
    lead: readonly string[],
    close: readonly string[],
  ): Promise<
    | { kind: 'listed'; text: string; references: string[] }
    | { kind: 'empty' | 'unavailable' }
  > => {
    if (!tools || !tools.available().includes('search_catalog'))
      return { kind: 'unavailable' };
    const listed = await stopwatch.time('search', () =>
      tools.browseCatalog(Math.max(pack.maxOptionsShown, OVERVIEW_LIMIT)),
    );
    if (!listed.ok) return { kind: 'unavailable' };
    if (listed.items.length === 0) return { kind: 'empty' };
    const lines = titleLines(listed.items, OVERVIEW_LIMIT);
    if (lines.length === 0) return { kind: 'unavailable' };
    const checked = guard(
      [...lead, ...lines, ...close].filter((line) => line).join('\n'),
    );
    return checked.rendered
      ? {
          kind: 'listed',
          text: checked.rendered,
          references: [...(checked.references ?? [])],
        }
      : { kind: 'unavailable' };
  };

  // ADR 073: "which languages do you speak / can I write in X" is answered
  // from the locale's list of reply languages, worded by the model.
  if (intent === 'language_question' && switchedFor !== 'repeat') {
    const spokenLine = locale().templates.languagesSpoken;
    const next = firstMissing(pack, slots, 'search');
    const tail = next?.questions[localeId] ?? locale().templates.anythingElse;
    const worded = await conversationalReply({
      kind: 'language_question',
      convey: spokenLine,
      ask: tail,
    });
    return finish(
      worded ?? unrepeated(`${spokenLine} ${tail}`.trim()),
      'ANSWERED',
      {
        askedSlot: next?.key,
      },
    );
  }

  // ADR 060: no catalog tool but a knowledge tool: the business is described
  // by its knowledge texts, not by a catalog.
  const knowledgeOnly =
    !schedulingTurn &&
    tools !== undefined &&
    !tools.available().includes('search_catalog') &&
    tools.available().includes('knowledge_search');
  // Owner 2026-12-14: a VERBATIM pack answers from the business's own Q&A
  // first, whatever the intent label; only a relevant passage ends the turn.
  if (
    pack.knowledge.answerMode === 'VERBATIM' &&
    pack.knowledge.searchDetailsBeforeCatalog === true &&
    tools?.available().includes('knowledge_search') === true &&
    !fromComment &&
    !schedulingTurn &&
    !policyOutcome &&
    input.contact?.givenNow !== true &&
    !(intent !== undefined && NO_QUESTION_INTENTS.has(intent)) &&
    // A message that only states a detail ("I want to go to X") is a step.
    (!gaveSlot ||
      intent === 'details' ||
      QUESTION_MARKS.test(input.customerText))
  ) {
    // The message alone: the context a short follow-up gets below would
    // blur a short question against a stored one.
    let found: ToolOutcome;
    try {
      found = await stopwatch.time('search', () =>
        tools.searchKnowledge(normalizeQuery(input.customerText)),
      );
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError)
        return handover(budgetHandoverReason(error.reason), {
          budgetStop: error.reason,
        });
      throw error;
    }
    // Regulated information comes only from a current text the business
    // marked as official; otherwise the gate below hands it over.
    const official = facts
      .list()
      .flatMap((fact) =>
        fact.value.kind === 'knowledge' &&
        fact.value.regulated &&
        (fact.provenance.validUntil === undefined ||
          Date.parse(fact.provenance.validUntil) > now().getTime())
          ? [fact.value.text.trim()]
          : [],
      );
    const answer = await storedAnswer(found, true);
    const passage =
      intent === 'regulated_info' && !official.includes(answer ?? '')
        ? undefined
        : answer;
    if (passage) {
      route = 'answer_first';
      return (
        languageStop(
          decideBeforeFacts(
            languageAssessment,
            spoken,
            localeId,
            locales,
            modelLocale,
            languagePolicy,
          ),
        ) ?? finish(await inCustomerLanguage(passage), 'ANSWERED')
      );
    }
  }
  // ADR 041: "what can you do", small talk and mild frustration are answered
  // by code (no facts), followed by the next missing question. The customer
  // is talking, so these turns are progress and never count toward STUCK.
  // Frustration a second time in a row goes to a person.
  const opening = pack.greeting?.[localeId];
  if (
    opening &&
    !fromComment &&
    (intent === 'greeting' || intent === 'small_talk') &&
    !gaveSlot
  ) {
    // Owner 2026-12-07: "Yaxshi" after the greeting is small talk, not a
    // cue for request details; those wait for a real request (price, demo).
    if (lastAgentText === undefined) return finish(opening, 'ANSWERED');
  }
  const talkReply = async (
    kind: 'capabilities' | 'small_talk' | 'frustration',
  ): Promise<AgentTurnResult> => {
    const lead =
      kind === 'capabilities'
        ? (pack.capabilities[localeId] ?? locale().templates.capabilities)
        : kind === 'small_talk'
          ? locale().templates.smallTalk
          : locale().templates.frustration;
    const next = firstMissing(pack, slots, 'search');
    // Small talk asks only a detail the search needs, never "anything else?".
    const tail =
      next?.questions[localeId] ??
      (kind === 'small_talk' ? '' : locale().templates.anythingElse);
    const worded = await conversationalReply({
      kind,
      // Small talk answers the message itself; the template is only a
      // fallback, never something to convey.
      convey: kind === 'small_talk' ? '' : lead,
      ask: tail,
    });
    return finish(worded ?? unrepeated(`${lead} ${tail}`.trim()), 'ANSWERED', {
      askedSlot: kind === 'frustration' ? FRUSTRATION_MARK : next?.key,
    });
  };
  if (
    switchedFor !== 'repeat' &&
    // Owner 2026-12-02: without a catalog, capabilities and a frustrated
    // remark go through the knowledge search first and then a model reply
    // (below); small talk is answered there without a search (2026-12-07).
    // A lone frustration there never counts toward the COMPLAINT hand-over.
    !knowledgeOnly &&
    (intent === 'capabilities' ||
      intent === 'small_talk' ||
      intent === 'frustration')
  ) {
    const previous = input.progress?.priorTurns.at(-1);
    if (intent === 'frustration' && previous?.askedSlot === FRUSTRATION_MARK)
      return handover('COMPLAINT');
    return talkReply(intent);
  }

  // ADR 072: a request this business does not serve is said so, with what
  // the assistant can do and the next question, all rendered by code. The
  // slots win over the label: a message that gave a slot is not refused. The
  // second such request in a row offers a person instead of repeating.
  if (intent === 'out_of_scope' && !gaveSlot && switchedFor !== 'repeat') {
    const previous = input.progress?.priorTurns.at(-1);
    const again = previous?.askedSlot === OUT_OF_SCOPE_MARK;
    const lead = locale().templates.outOfScope;
    const what = pack.capabilities[localeId] ?? locale().templates.capabilities;
    const next = firstMissing(pack, slots, 'search');
    const tail = next?.questions[localeId] ?? locale().templates.anythingElse;
    const template = again
      ? `${lead} ${locale().templates.offerOperator}`
      : `${lead} ${what} ${tail}`.trim();
    const worded = await conversationalReply({
      kind: 'out_of_scope',
      convey: again
        ? `${lead} ${locale().templates.offerOperator}`
        : `${lead} ${what}`,
      ask: again ? '' : tail,
    });
    return finish(worded ?? unrepeated(template), 'ANSWERED', {
      askedSlot: OUT_OF_SCOPE_MARK,
    });
  }

  // A question about what the law or an authority requires is answered only
  // from verified, recent regulated knowledge; otherwise nobody answers it but
  // a person. No search slots are asked for it.
  const regulated = intent === 'regulated_info';
  const hasHandoverContact = input.contact?.hasPhone || input.contact?.givenNow;
  const waitingForRequiredContact =
    pack.requireHandoverContact && !hasHandoverContact;
  // Owner 2026-12-14 (screenshot): once the completion line was sent, later
  // messages are answered; "request accepted" is not repeated.
  // shortcut: looks back over the loaded history window only.
  const requestSent =
    input.contact?.givenNow !== true &&
    input.history.some(
      (entry) =>
        entry.role === 'agent' &&
        locales
          .all()
          .some(({ id, templates }) =>
            entry.text.includes(
              pack.handoverMessage?.[id] ?? templates.handover.REQUEST_COMPLETE,
            ),
          ),
    );
  const afterRequestSent = async (): Promise<AgentTurnResult> =>
    finish(
      (await conversationalReply({
        kind: 'request_sent',
        convey: '',
        ask: '',
      })) ?? unrepeated(locale().templates.anythingElse),
      'ANSWERED',
    );
  // Nothing to answer from: a passed-on request is not handed over again.
  const noData = async (): Promise<AgentTurnResult> =>
    requestSent ? afterRequestSent() : handover('NO_DATA');
  // A pack may opt in (slots with requiredFor 'handover') to be asked its
  // request details once each, then once for a phone number, before a person
  // takes over. Runs when `wanted`, when every detail is known, or (if
  // `afterAnswer`) right after a handover slot was answered. `lead` (e.g.
  // "nothing found") comes before the question it asks.
  const collectDetailsThenHandover = async (
    wanted: boolean,
    afterAnswer: boolean,
    lead = '',
    // False when the ask is appended to an answer the model writes anyway.
    wordAsk = true,
  ): Promise<AgentTurnResult | undefined> => {
    // A price question in a pack that hides prices first hears why no number
    // is given (owner 2026-12-07: a bare detail question read as ignoring it).
    const priceAsked = pack.hidePrices && intent === 'price';
    const opener =
      lead ||
      (priceAsked
        ? commercial.priceHandling === 'CUSTOM_QUOTE'
          ? locale().templates.customQuote
          : locale().templates.priceOnRequest
        : // A decline is acknowledged before the next detail is asked.
          collectRequest &&
            customerDeclinedPhone(input.customerText, [], locales.all())
          ? locale().templates.offerDeclined
          : '');
    const say = (text: string): string => (opener ? `${opener} ${text}` : text);
    const lastAsked = input.progress?.priorTurns.at(-1)?.askedSlot;
    const answeredHandoverSlot =
      afterAnswer &&
      pack.slots.some(
        (slot) =>
          slot.key === lastAsked &&
          slot.requiredFor.includes('handover') &&
          slots[slot.key] !== undefined,
      );
    // A pack that collects no details hands a wanted question over at once,
    // exactly as before ADR 102.
    if (!pack.slots.some((slot) => slot.requiredFor.includes('handover')))
      return wanted
        ? handover('NO_DATA', {}, say(locale().templates.handover.NO_DATA))
        : undefined;
    if (requestSent) return undefined;
    const complete = firstMissing(pack, slots, 'handover') === undefined;
    // Every detail known and this message gave a detail or a contact: on to
    // the phone step or the hand-over. Any other message (owner 2026-12-02:
    // "dastur haqida" after the phone question) is answered instead.
    const givenNow = input.contact?.givenNow === true;
    // Only a detail missing before counts: the extractor re-wording a known
    // one ("8" -> "8 nafar") is not new (sim soft-03 handed over on "why?").
    const gaveDetail = pack.slots.some(
      (slot) =>
        slot.requiredFor.includes('handover') &&
        before[slot.key] === undefined &&
        slots[slot.key] !== undefined,
    );
    if (
      !wanted &&
      !answeredHandoverSlot &&
      !((complete || pack.requireHandoverContact) && (gaveDetail || givenNow))
    )
      return undefined;
    const detail = firstMissing(pack, slots, 'handover');
    // Asked once and still missing: never loop, a person takes it from here.
    // shortcut: "once" looks back over the loaded prior turns (the stuck
    // window), not the whole chat; widen the query if a re-ask shows up later.
    const question = detail?.questions[localeId];
    // ADR 109: a pack that collects the request keeps asking a missing detail
    // (up to three times, also after a contact decline) before a person takes over.
    const askedBefore = collectRequest
      ? (input.progress?.priorTurns.filter(
          (turn) => turn.askedSlot === detail?.key,
        ).length ?? 0) >= 3
      : input.progress?.priorTurns.some(
          (turn) => turn.askedSlot === detail?.key,
        ) ||
        (question !== undefined &&
          recentAgentTexts(6).some((text) => text.includes(question)));
    if (detail && question && !askedBefore) {
      // Owner 2026-12-07 ("omon crmni olmoqchiman" -> a bare "which system?"):
      // the model reacts to the message and says why it asks; the pack's
      // question is the fallback.
      const worded = wordAsk
        ? await conversationalReply({
            kind: 'ask_detail',
            convey:
              opener ||
              'This detail helps prepare an offer that fits the customer.',
            ask: question,
          })
        : undefined;
      return finish(worded ?? say(question), 'ASKED_SLOT', {
        askedSlot: detail.key,
      });
    }
    // Owner 2026-12-07: never ask for a contact after a decline. The decline
    // itself gets a calm "fine, ask here"; later messages are answered as usual.
    if (
      !givenNow &&
      customerDeclinedPhone(input.customerText, input.history, locales.all())
    )
      // ADR 109: a collecting pack ends here with the no-contact handover.
      return !collectRequest &&
        customerDeclinedPhone(input.customerText, [], locales.all())
        ? finish(unrepeated(say(locale().templates.offerDeclined)), 'ANSWERED')
        : undefined;
    if (
      waitingForRequiredContact &&
      input.contact?.phoneRequested &&
      !gaveDetail
    ) {
      // Answer what the customer wrote; the canned line is only a fallback
      // and is never sent twice in a row. A price question gets the price
      // policy, never "it is needed so we can call you".
      const worded = await conversationalReply(
        priceAsked
          ? {
              kind: 'price_policy',
              convey: `${opener} Once the customer leaves a contact, we can send the exact offer; meanwhile they may keep asking questions here.`,
              ask: '',
            }
          : { kind: 'awaiting_contact', convey: '', ask: '' },
      );
      const answer =
        worded ??
        unrepeated(
          priceAsked ? opener : say(locale().templates.knowledgeClarification),
        );
      // ADR 108: a required contact is asked again (at most three asks in all),
      // after the answer, instead of waiting forever.
      // A question mark in the answer must not suppress the ask here, or a
      // required contact would never reach the cap (ADR 108).
      const again = contactAskFor(answer.replace(/[?？؟]/gu, '.'));
      return finish(again ? `${answer}\n\n${again}` : answer, 'ANSWERED', {
        ...(again ? { phoneRequested: true } : {}),
      });
    }
    if (
      input.contact &&
      !input.contact.hasPhone &&
      (!input.contact.phoneRequested || waitingForRequiredContact) &&
      !givenNow
    )
      return finish(
        say(
          pack.contactQuestion?.[localeId] ?? locale().templates.phoneRequest,
        ),
        'ANSWERED',
        { phoneRequested: true },
      );
    // Every detail collected: a distinct reason, and the pack may word the
    // customer text (ADR 102); missing details keep the generic NO_DATA.
    return detail || waitingForRequiredContact
      ? handover('NO_DATA')
      : handover('REQUEST_COMPLETE', {}, pack.handoverMessage?.[localeId]);
  };
  // ADR 060: no catalog tool but a knowledge tool = a knowledge turn. It
  // answers only from retrieved knowledge facts, so there is no catalog
  // search to ask search slots for.
  // A catalog pack with knowledge normally checks it first while a search
  // detail is missing. A pack may also opt in to a code-driven search after
  // those slots are filled, when its detail questions should prefer KB text.
  const completedHandoverDetailsWithKnowledge =
    pack.knowledge.searchDetailsBeforeCatalog === true &&
    input.contact?.givenNow !== true &&
    intent !== 'price' &&
    intent !== 'booking_interest' &&
    intent !== 'greeting' &&
    intent !== 'small_talk' &&
    firstMissing(pack, slots, 'handover') === undefined;
  const generalQuestion =
    !knowledgeOnly &&
    !schedulingTurn &&
    tools !== undefined &&
    tools.available().includes('knowledge_search') &&
    ((intent === 'details' &&
      (firstMissing(pack, slots, 'search') !== undefined ||
        pack.knowledge.searchDetailsBeforeCatalog === true)) ||
      completedHandoverDetailsWithKnowledge);
  const knowledgeTurn =
    !regulated &&
    (knowledgeOnly || generalQuestion || policyOutcome !== undefined);
  // A contact supplied in response to an earlier request completes the
  // handover even when the catalog has options and the latest intent is no
  // longer classified as a price question.
  if (
    pack.requireHandoverContact &&
    input.contact?.phoneRequested === true &&
    input.contact.givenNow === true &&
    !knowledgeTurn &&
    !regulated &&
    !schedulingTurn
  ) {
    const completed = await collectDetailsThenHandover(false, true);
    if (completed) return completed;
  }
  // ADR 073: "what do you have?" lists the catalog (titles rendered by code)
  // and then asks the next question, instead of asking for a detail the
  // customer just said they do not know yet. A message that named an item
  // (a title slot) searches by it as usual; other details ("markazda" read
  // as a format) are kept for later and do not stop the list.
  const namedItem = Object.entries(slots).some(
    ([key, entry]) =>
      before[key]?.value !== entry.value &&
      pack.slots.find((slot) => slot.key === key)?.searchFilter?.kind ===
        'title',
  );
  const titleKnown = pack.slots.some(
    (slot) =>
      slot.searchFilter?.kind === 'title' && slots[slot.key] !== undefined,
  );
  const overviewWanted =
    intent === 'catalog_overview' ||
    switchedFor === 'repeat' ||
    (switchedFor === 'content' &&
      (intent === 'search' || intent === 'details') &&
      !titleKnown);
  if (
    overviewWanted &&
    !namedItem &&
    !regulated &&
    !schedulingTurn &&
    !knowledgeTurn
  ) {
    const unsureLanguage = languageStop(
      decideBeforeFacts(
        languageAssessment,
        spoken,
        localeId,
        locales,
        modelLocale,
        languagePolicy,
      ),
    );
    if (unsureLanguage) return unsureLanguage;
    const next =
      firstMissing(pack, slots, 'search') ??
      firstMissing(pack, slots, 'handover');
    const listed = await catalogList(
      [locale().templates.catalogIntro],
      [next?.questions[localeId] ?? locale().templates.anythingElse],
    );
    if (listed.kind === 'listed')
      return finish(listed.text, 'ANSWERED', {
        askedSlot: next?.key,
        shownFactIds: listed.references,
      });
    if (intent === 'catalog_overview' && collectRequest) {
      // ADR 109: never "the catalog is empty": the business arranges any
      // destination, so the customer is asked where they want to go.
      const next = firstMissing(pack, slots, 'search');
      const question =
        next?.questions[localeId] ?? locale().templates.anythingElse;
      const worded = await conversationalReply({
        kind: 'ask_detail',
        convey:
          'The business can arrange the request through its partners and prepare suitable options. Never say a list or catalog is empty or missing.',
        ask: question,
      });
      return finish(worded ?? question, 'ANSWERED', { askedSlot: next?.key });
    }
    if (intent === 'catalog_overview') {
      const templates = locale().templates;
      const notice =
        listed.kind === 'empty'
          ? templates.catalogEmpty
          : templates.catalogUnavailable;
      return finish(`${notice} ${templates.offerOperator}`, 'NO_RESULTS');
    }
  }

  // A pack that hides prices collects details and contact for a price request.
  // Other requests must still reach the catalog so available options and
  // dates can be shown without a price.
  if (
    pack.hidePrices &&
    intent === 'price' &&
    !knowledgeTurn &&
    !regulated &&
    !schedulingTurn
  ) {
    // An answered detail is not a trigger here: the catalog answer comes
    // first and the next detail is asked after it (nextQuestion).
    const details = await collectDetailsThenHandover(intent === 'price', false);
    if (details) return details;
  }

  const missing =
    regulated || schedulingTurn || knowledgeTurn
      ? undefined
      : firstMissing(pack, slots, 'search');
  if (missing) {
    // ADR 072: the same question right after an answer that did not give the
    // slot is never repeated word for word: it says so and adds a hint.
    const askedAgain =
      intent !== 'greeting' &&
      input.progress?.priorTurns.at(-1)?.askedSlot === missing.key;
    const unclear = invalid.includes(missing.key) || askedAgain;
    const prefix = unclear
      ? `${locale().templates.notUnderstood} `
      : intent === 'greeting' ||
          (intent === undefined && input.history.length === 0)
        ? `${locale().templates.greeting} `
        : '';
    const hint = unclear ? (missing.retryHint?.[localeId] ?? '') : '';
    const question = `${missing.questions[localeId] ?? ''} ${hint}`.trim();
    // Owner 2026-11-30 ("the bot only sends the pack's text"): the model
    // answers the message and asks for the detail in its own words; the
    // pack's question is the fallback when it fails or breaks a rule.
    const worded = await conversationalReply({
      kind: 'ask_detail',
      convey: '',
      // The bare question: the small model copied the hint word for word.
      ask: missing.questions[localeId] ?? question,
    });
    // A greeting that already asks the question is not followed by it again.
    const fallback = prefix.includes(question)
      ? prefix
      : `${prefix}${question}`;
    return finish(worded ?? fallback.trim(), 'ASKED_SLOT', {
      askedSlot: missing.key,
    });
  }

  // A greeting once the search slots are known is answered as a greeting: it
  // asks nothing, so nothing is searched. (On staging, "hello" in a
  // conversation that already had a subject ran the catalog search and ended
  // in a NO_DATA hand-over.)
  if (intent === 'greeting')
    return finish(locale().templates.greeting, 'ANSWERED');

  // Commercial facts need a language the customer demonstrably uses.
  const unsure = languageStop(
    decideBeforeFacts(
      languageAssessment,
      spoken,
      localeId,
      locales,
      modelLocale,
      languagePolicy,
    ),
  );
  if (unsure) return unsure;

  // 4. Search early, then one relaxed search before giving up.
  let knowledgeOutcome: ToolOutcome | undefined;
  if (regulated) {
    // Regulated answers stay as before ADR 060: they need the connector-backed
    // tool set, so a knowledge-only tool set hands them over.
    if (
      !tools ||
      !deps.connector ||
      !tools.available().includes('knowledge_search')
    )
      return handover('LEGAL_UNVERIFIED');
    try {
      knowledgeOutcome = await stopwatch.time('search', () =>
        tools.searchKnowledge(input.customerText),
      );
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError)
        return handover(budgetHandoverReason(error.reason), {
          budgetStop: error.reason,
        });
      throw error;
    }
    // Verified = a regulated passage whose update date is still inside the
    // pack's limit (its validity ends at updatedAt + regulatedMaxAgeDays).
    const verified = facts
      .list()
      .some(
        (fact) =>
          fact.value.kind === 'knowledge' &&
          fact.value.regulated &&
          (fact.provenance.validUntil === undefined ||
            Date.parse(fact.provenance.validUntil) > now().getTime()),
      );
    if (
      !knowledgeOutcome.ok ||
      knowledgeOutcome.outcome !== 'FOUND' ||
      !verified
    )
      return handover('LEGAL_UNVERIFIED');
  } else if (knowledgeTurn) {
    // Owner 2026-12-07: "Yaxshi, rahmat" is answered as small talk; no
    // knowledge search and no request-detail question appended to it.
    if (intent === 'small_talk' && !gaveSlot) {
      const worded = await conversationalReply({
        kind: 'small_talk',
        convey: '',
        ask: '',
      });
      return finish(
        worded ?? unrepeated(locale().templates.smallTalk),
        'ANSWERED',
      );
    }
    // Commercial facts (price, availability, booking) exist only as catalog
    // or offer facts, which this tool set has none of: a person answers them.
    // The intent comes from the classifier, never from the customer's words.
    // A pack may opt in (slots with requiredFor 'handover') to be asked its
    // request details, then once for a phone number, before the hand-over.
    // Answer first (owner screenshot 2026-12-08): the extractor's intent, not
    // a "?", says whether the message asks something. A question ("do you
    // work on Sunday?" read as availability, sim soft-11) is answered from
    // the knowledge and the step follows; a wish to buy or enrol, or a message
    // that only gives a detail, gets the step (owner 2026-12-07: "I want to
    // buy it" hears a detail ask). Prices never come from knowledge (D1).
    // A bare phone or detail is a step: its text is never sent to a search.
    const answerFirst =
      completedHandoverDetailsWithKnowledge ||
      (intent !== 'price' &&
        intent !== 'booking_interest' &&
        ((intent !== undefined && QUESTION_INTENTS.has(intent)) ||
          (!gaveSlot && input.contact?.givenNow !== true)));
    route = answerFirst ? 'answer_first' : 'detail_step';
    const details = await collectDetailsThenHandover(
      (intent !== undefined && KNOWLEDGE_TURN_HANDOVER_INTENTS.has(intent)) ||
        (collectRequest && firstMissing(pack, slots, 'handover') !== undefined),
      true,
      '',
      !answerFirst,
    );
    if (details && !answerFirst) return details;
    // D4 bent lightly: code still decides the step; the model words the answer before it.
    if (details) pendingStep = details;
    try {
      knowledgeOutcome =
        policyOutcome ??
        (await stopwatch.time('search', () =>
          tools!.searchKnowledge(
            knowledgeQuery(input.customerText, input.history),
          ),
        ));
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError) {
        if (completedHandoverDetailsWithKnowledge)
          return (
            pendingStep ??
            (await collectDetailsThenHandover(true, true)) ??
            handover('NO_DATA')
          );
        return handover(budgetHandoverReason(error.reason), {
          budgetStop: error.reason,
        });
      }
      throw error;
    }
    // Nothing to answer from: a pack that collects request details still
    // asks them and the phone first, so the person who answers can call back.
    const knowledgeFound =
      knowledgeOutcome?.ok === true &&
      knowledgeOutcome.outcome === 'FOUND' &&
      (pack.knowledge.answerMode === 'VERBATIM'
        ? (await storedAnswer(knowledgeOutcome, searchedAlone)) !== undefined
        : facts.list().some((fact) => fact.value.kind === 'knowledge'));
    // ADR 117: a question the search could not answer is a gap even when the
    // reply goes on to ask a detail instead of handing over.
    knowledgeMissed =
      knowledgeOutcome?.ok === true &&
      !knowledgeFound &&
      !(intent !== undefined && NO_QUESTION_INTENTS.has(intent));
    if (knowledgeFound && pack.knowledge.answerMode === 'VERBATIM') {
      const passage =
        knowledgeOutcome &&
        (await storedAnswer(knowledgeOutcome, searchedAlone));
      if (!passage) return handover('NO_DATA');
      return finish(await inCustomerLanguage(passage), 'ANSWERED', {
        ...(pendingStep ? { askedSlot: pendingStep.askedSlot } : {}),
      });
    }
    if (completedHandoverDetailsWithKnowledge && !knowledgeFound) {
      return (
        pendingStep ??
        (await collectDetailsThenHandover(true, true)) ??
        (await noData())
      );
    }
    if (!completedHandoverDetailsWithKnowledge && !knowledgeFound) {
      if (intent === 'capabilities' || intent === 'catalog_overview')
        return talkReply('capabilities');
      // The code has already selected the next required request detail or
      // contact step. A KB miss must not replace that deterministic step with
      // a generic LLM clarification.
      if (pendingStep) {
        // The step stays; the model words it, so a worry or a question no
        // stored text answers is not met with the bare ask.
        const step = pendingStep;
        const question = pack.slots.find((slot) => slot.key === step.askedSlot)
          ?.questions[localeId];
        if (!question) return step;
        // Unset first: this reply carries the question itself.
        pendingStep = undefined;
        const worded = await conversationalReply({
          kind: 'ask_detail',
          convey: '',
          ask: question,
        });
        return worded
          ? finish(worded, 'ASKED_SLOT', { askedSlot: step.askedSlot })
          : step;
      }
      // Rule (owner 2026-12-02): nothing found is not yet "no data". The model
      // answers the message itself from the history and the business profile
      // (a question about the conversation, e.g. why a contact is wanted);
      // the guardrail blocks hard facts, and the model says NO_ANSWER when it
      // would need one. Only then does the old hand-over path run.
      const worded = await conversationalReply({
        kind: 'conversation',
        convey: '',
        ask: '',
      });
      if (worded) return finish(worded, 'ANSWERED');
      // A failed retrieval (provider outage, embedding model mismatch) is not
      // "nothing found": it keeps the old hand-over path, never a claim that
      // the knowledge was searched.
      // A second unconfirmed question in a row is not clarified again (no
      // loop): the old path offers a person, now a real next step.
      if (
        !knowledgeOutcome.ok ||
        input.progress?.priorTurns.at(-1)?.askedSlot === CLARIFY_MARK
      ) {
        // The contact was asked already: an unanswered question goes to a
        // person as a question ("no data, saved"), not as a done request.
        if (
          input.contact?.phoneRequested === true &&
          input.contact.givenNow !== true &&
          firstMissing(pack, slots, 'handover') === undefined
        )
          return noData();
        return (
          (await collectDetailsThenHandover(true, true)) ?? (await noData())
        );
      }
      // Small talk and a frustrated remark need no knowledge: a short human
      // reply, never "not confirmed".
      if (intent === 'small_talk' || intent === 'frustration')
        return finish(
          unrepeated(
            intent === 'small_talk'
              ? locale().templates.smallTalk
              : locale().templates.frustration,
          ),
          'ANSWERED',
        );
      // A pack that needs a detail to know what is wanted (a title slot,
      // e.g. a request without its subject) asks for that detail, not a
      // generic "what exactly do you mean?" (owner task 2026-12-07).
      const searchDetail = firstMissing(pack, slots, 'search');
      const searchQuestion = searchDetail?.questions[localeId];
      if (
        searchDetail &&
        searchQuestion &&
        input.progress?.priorTurns.at(-1)?.askedSlot !== searchDetail.key
      ) {
        const worded = await conversationalReply({
          kind: 'ask_detail',
          convey: 'This detail shows which option fits the customer.',
          ask: searchQuestion,
        });
        return finish(worded ?? searchQuestion, 'ASKED_SLOT', {
          askedSlot: searchDetail.key,
        });
      }
      // Owner 2026-12-07: a question the knowledge does not answer is not a
      // contact or operator moment. Say it is not confirmed and ask one
      // clarifying question; the chat goes on here.
      const clarified = await conversationalReply({
        kind: 'knowledge_clarification',
        convey: '',
        ask: '',
      });
      return finish(
        clarified ?? unrepeated(locale().templates.knowledgeClarification),
        'CLARIFICATION_REQUIRED',
        { askedSlot: CLARIFY_MARK },
      );
    }
  } else if (
    !schedulingTurn &&
    (!tools || !tools.available().includes('search_catalog'))
  ) {
    if (pack.requireHandoverContact)
      return (await collectDetailsThenHandover(true, true)) ?? (await noData());
    return handover('NO_DATA');
  }
  // A scheduling turn needs no catalog search: its context is the service
  // list and the customer's own appointments (facts), loaded below.
  let search: ToolOutcome = {
    ok: true,
    outcome: 'NOT_FOUND',
    summary: '',
    items: [],
  };
  const searchDone = stopwatch.begin('search');
  try {
    if (schedulingTurn) {
      search = { ...search, summary: await tools!.schedulingContext() };
    } else {
      search = knowledgeOutcome ?? (await tools!.searchBySlots(slots));
      if (!knowledgeOutcome && search.ok && search.items.length === 0) {
        // Same words, canonical Uzbek spelling: only the query is rewritten.
        const variant = tools!.searchByOrthographicVariant(slots);
        if (variant) {
          const alt = await variant;
          if (alt.ok && alt.items.length > 0) search = alt;
        }
      }
      if (!knowledgeOutcome && search.ok && search.items.length === 0) {
        const relaxed = await tools!.searchBySlots(slots, true);
        if (relaxed.ok) search = relaxed;
      }
      // "ingliz tili" read as "English": the catalog may use either name.
      const named = namedSlot(pack);
      for (const name of otherNames) {
        if (knowledgeOutcome || !search.ok || search.items.length > 0) break;
        if (!named || slots[named.key] === undefined) break;
        const other = await tools!.searchByName(slots, name);
        if (other.ok && other.items.length > 0) search = other;
      }
    }
  } catch (error: unknown) {
    if (error instanceof BudgetExhaustedError) {
      return handover(budgetHandoverReason(error.reason), {
        budgetStop: error.reason,
      });
    }
    throw error;
  } finally {
    searchDone();
  }
  if (!search.ok) {
    // CRM failure is distinct from missing data (addendum §3.4).
    return handover(
      CONNECTOR_FAILURES.has(search.code) ? 'CONNECTOR_UNAVAILABLE' : 'NO_DATA',
    );
  }
  // "manzil qayerda", "dostavka bormi" while an earlier choice matched
  // nothing: a question about the business, answered from the knowledge.
  const businessQuestion =
    intent === 'details' &&
    !gaveSlot &&
    input.contact?.givenNow !== true &&
    tools?.available().includes('knowledge_search') === true;
  if (
    !schedulingTurn &&
    !knowledgeOutcome &&
    search.items.length === 0 &&
    !businessQuestion
  ) {
    // ADR 073: the first time, nothing found is said together with what the
    // catalog does have and the question again, so the customer can choose;
    // the second empty search in a row (or nothing to list) goes to a person.
    // ADR 109: no "not found", no list: the request is collected for a person.
    if (collectRequest)
      return (
        (await collectDetailsThenHandover(true, true)) ??
        // Never "your details were sent" without a contact: a colleague
        // continues in this chat (ADR 109, owner contact policy).
        (requestSent
          ? await afterRequestSent()
          : hasHandoverContact
            ? handover('REQUEST_COMPLETE', {}, pack.handoverMessage?.[localeId])
            : handover('NO_DATA', {}, locale().templates.contactNotGiven))
      );
    const again =
      input.progress?.priorTurns.at(-1)?.askedSlot === NO_RESULTS_MARK;
    // ADR 108: a message that gave no slot and no contact (a contact decline, a
    // thanks, a question) is not the same empty search again: it is answered
    // as a normal message instead of repeating the no-results text.
    // The report may be older (a conversational reply sat between), but the
    // escape is bounded: two replies after the report, and never for a
    // message that is itself a search; then the old path (list, handover) runs.
    const turns = input.progress?.priorTurns ?? [];
    const markAt = turns.reduce(
      (at, t, i) => (t.askedSlot === NO_RESULTS_MARK ? i : at),
      -1,
    );
    const reported =
      markAt >= 0 && intent !== 'search' && turns.length - 1 - markAt <= 1;
    if (reported && !gaveSlot && input.contact?.givenNow !== true) {
      const worded = await conversationalReply({
        kind: 'conversation',
        convey: '',
        ask: '',
      });
      const unanswered =
        intent === 'price' ||
        intent === 'availability' ||
        intent === 'booking_interest'
          ? locale().templates.offerOperator
          : locale().templates.anythingElse;
      return finish(worded ?? unrepeated(unanswered), 'ANSWERED');
    }
    // A phone given after "not found" is not a reason to list the catalog again.
    if (input.contact?.givenNow === true && !gaveSlot)
      return (
        (await collectDetailsThenHandover(true, true)) ?? handover('NO_DATA')
      );
    const titleSlot = pack.slots.find(
      (slot) =>
        slot.requiredFor.includes('search') &&
        slot.searchFilter?.kind === 'title',
    );
    const alternatives = again
      ? undefined
      : await catalogList(
          [locale().templates.noResults, locale().templates.catalogIntro],
          [
            titleSlot?.questions[localeId] ?? '',
            // A pack that collects details and a contact before a person
            // takes over gets there step by step, not by an early offer.
            pack.requireHandoverContact ? '' : locale().templates.offerOperator,
          ],
        );
    if (alternatives?.kind === 'listed')
      return finish(alternatives.text, 'NO_RESULTS', {
        askedSlot: NO_RESULTS_MARK,
        shownFactIds: alternatives.references,
      });
    // A pack that collects request details asks them and the phone before a
    // person takes the request over, as on a knowledge turn.
    if (
      pack.slots.some((slot) => slot.requiredFor.includes('handover')) &&
      !(
        input.contact?.phoneRequested &&
        !hasHandoverContact &&
        firstMissing(pack, slots, 'handover') === undefined
      )
    ) {
      const details = await collectDetailsThenHandover(
        true,
        true,
        locale().templates.noResults,
      );
      if (details) return details;
    }
    return finish(
      `${locale().templates.noResults} ${locale().templates.offerOperator}`,
      'NO_RESULTS',
      { handover: 'NO_DATA' },
    );
  }

  // 6. Guardrail (also for the code-rendered fallback below), one
  // regeneration, then a safe code-rendered fallback.
  const quoteMissing =
    firstMissing(pack, slots, 'quote') ?? firstMissing(pack, slots, 'handover');
  // ADR 073 A2: a detail asked for in the previous reply and still missing is
  // not asked again; the reply offers the options or a person instead.
  const askedBefore =
    quoteMissing !== undefined &&
    input.progress?.priorTurns.at(-1)?.askedSlot === quoteMissing.key;
  const nextQuestion =
    askedBefore || pendingStep ? undefined : quoteMissing?.questions[localeId];
  const askedNow = (reply: string): Partial<AgentTurnResult> =>
    nextQuestion !== undefined && quoteMissing && /[?？؟]/u.test(reply)
      ? { askedSlot: quoteMissing.key }
      : {};
  const fallback = (extra: Partial<AgentTurnResult> = {}): AgentTurnResult => {
    const tail = nextQuestion ?? locale().templates.offerOperator;
    // AUD-10: options are title-fact references rendered by code and passed
    // through the same guardrail and display gate as a model draft; a title
    // that states a price or availability is left out.
    const lines = search.ok
      ? titleLines(search.items, pack.maxOptionsShown)
      : [];
    const checked =
      lines.length > 0
        ? guard([locale().templates.optionsIntro, ...lines, tail].join('\n'))
        : undefined;
    return finish(checked?.rendered ?? tail, 'FALLBACK', {
      ...extra,
      ...askedNow(tail),
      shownFactIds: [...(checked?.references ?? [])],
    });
  };

  // 5. Model-proposed tool calls and the reply draft. Items the code found
  // are already in the prompt (id, title, description, attributes), so
  // searching again or asking for their details only costs model rounds
  // (on staging a reply took four rounds and 25 s, two of them repeats).
  if (!knowledgeOutcome && search.ok && search.items.length > 0)
    tools!.withhold(['search_catalog', 'get_item_details']);
  // Same for knowledge: the code's search is in the prompt; on a question the
  // knowledge lacks (sim soft-08 "1C?") the model searched twice more and the
  // turn ran out of budget instead of answering or handing over.
  if (knowledgeOutcome?.ok && knowledgeOutcome.outcome === 'FOUND')
    tools!.withhold(['knowledge_search']);
  const nowDate = now();
  const today = {
    date: localDateIn(nowDate, input.timeZone),
    weekday: new Intl.DateTimeFormat('en', {
      weekday: 'long',
      timeZone: input.timeZone,
    }).format(nowDate),
  };
  const systemPrompt = schedulingTurn
    ? schedulingSystemPrompt(
        pack,
        locale(),
        today,
        input.businessProfile,
        input.ownerRules,
      )
    : responseSystemPrompt(
        pack,
        locale(),
        input.businessProfile,
        input.ownerRules,
        pendingStep !== undefined,
      );
  const replyPrompt = withAttachmentContext(
    {
      system: systemPrompt,
      user: schedulingTurn
        ? schedulingUserMessage({
            history: input.history,
            latest: input.customerText,
            origin: storyOrigin(input),
            schedulingContext: search.summary,
          })
        : responseUserMessage({
            history: input.history,
            latest: input.customerText,
            origin: storyOrigin(input),
            slots,
            searchResults: search.summary,
            nextQuestion,
            today,
          }),
    },
    schedulingTurn ? undefined : input.attachment,
  );
  const draft = await respond(
    deps,
    tools!,
    stopwatch,
    replyPrompt,
    intent === 'price'
      ? (): string | undefined => verifiedQuoteDraft(facts.list())
      : undefined,
  );
  // ADR 046: a tool prepared a booking, cancellation or move. Code asks the
  // customer to confirm it (D4); the model's own wording is dropped.
  const change = tools!.schedulingChange;
  if (change) {
    const scope = {
      tenantId: deps.scope.tenantId,
      conversationId: deps.scope.conversationId,
      packRef: `${pack.key}@${pack.version}`,
    };
    return finish(
      renderSchedulingProposal(
        { operation: change.operation, view: change.view },
        locale(),
        input.timeZone,
      ),
      'ACTION_PROPOSED',
      {
        askedSlot: SCHEDULING_MARK,
        action: {
          kind: 'PROPOSE_SCHEDULED',
          operation: change.operation,
          appointmentId: change.appointmentId,
          ...(change.replacesAppointmentId
            ? { replacesAppointmentId: change.replacesAppointmentId }
            : {}),
          digest: proposalDigest(
            scope,
            `scheduling.${change.operation}`,
            schedulingPayload(change),
          ),
          expiresAtIso: change.expiresAtIso,
          ...(pending ? { supersedes: pending.id } : {}),
        },
      },
    );
  }
  if (draft.kind === 'refusal') return handover('GUARDRAIL');
  if (draft.kind === 'budget') {
    const stop = llm.budget.snapshot.stopReason;
    // ADR 073 amendment 2026-12-01: a tool loop (round, tool-call or model-call
    // limit) on a non-price question still has the code's own search results;
    // show them instead of handing over.
    if (
      (stop === 'TOOL_ROUND_LIMIT' ||
        stop === 'TOOL_CALL_LIMIT' ||
        stop === 'CALL_LIMIT') &&
      intent !== 'price' &&
      search.ok &&
      search.items.length > 0
    )
      return fallback();
    return handover(budgetHandoverReason(stop));
  }
  if (draft.kind === 'error')
    return handover('LLM_UNAVAILABLE', { llmFailure: draft.code });
  // Truncated or empty drafts carry nothing to guard: use the code-rendered
  // option list, which contains only connector facts. The reason is kept so
  // logs and the simulation tell a cut-off reply from an empty one.
  if (draft.kind === 'truncated')
    return fallback({ llmFailure: 'LLM_TRUNCATED' });
  if (draft.kind !== 'draft' || draft.text.trim() === '')
    return fallback({ llmFailure: 'LLM_EMPTY_DRAFT' });

  // A deferral ("a colleague will clarify") next to knowledge that was found
  // is a wrong answer: reword once from the knowledge, else show the passage
  // itself (code-rendered); with no passage a person takes over.
  let draftText = draft.text;
  if (
    knowledgeOutcome?.ok &&
    knowledgeOutcome.outcome === 'FOUND' &&
    defersToPerson(draftText)
  ) {
    stopwatch.countRound();
    const retry = await stopwatch.time('respond', () =>
      llm.withTools({
        tier: 'STRONG',
        purpose: 'respond',
        system: replyPrompt.system,
        messages: [
          ...draft.messages,
          {
            role: 'user',
            text: 'The knowledge above answers this question. Answer it from the knowledge now; do not defer or promise a later answer.',
          },
        ],
        tools: [],
        maxOutputTokens: deps.maxOutputTokens.respond,
      }),
    );
    const passage = facts
      .list()
      .flatMap((fact) =>
        fact.value.kind === 'knowledge' ? [fact.value.text] : [],
      )[0];
    const reworded =
      retry.stopReason === 'end' && !defersToPerson(retry.text)
        ? retry.text
        : passage?.slice(0, 600);
    if (reworded === undefined || reworded.trim() === '')
      return handover('NO_DATA');
    draftText = reworded;
  }
  let checked = guard(draftText);
  const firstViolations = checked.violations;
  let regenerated = false;
  if (checked.violations.length > 0) {
    regenerated = true;
    const first = checked.violations;
    try {
      const correction: LlmMessage[] = [
        ...draft.messages,
        { role: 'user', text: regenerationMessage(first, locale()) },
      ];
      let retryText: string | undefined;
      if (first.includes('FACT_NOT_LIVE') && tools) {
        // A price that is not live needs a tool call (get_quote), so this retry
        // keeps the tools; the same rounds, budget and guardrail apply.
        const again = await respond(deps, tools, stopwatch, {
          system: replyPrompt.system,
          messages: correction,
        });
        if (again.kind === 'budget')
          return handover(
            budgetHandoverReason(llm.budget.snapshot.stopReason),
            {
              violations: first,
              regenerated,
            },
          );
        if (again.kind === 'error')
          return handover('LLM_UNAVAILABLE', {
            llmFailure: again.code,
            violations: first,
            regenerated,
          });
        if (again.kind === 'draft') retryText = again.text;
      } else {
        stopwatch.countRound();
        const retry = await stopwatch.time('respond', () =>
          llm.withTools({
            tier: 'STRONG',
            purpose: 'respond',
            system: replyPrompt.system,
            messages: correction,
            tools: [],
            maxOutputTokens: deps.maxOutputTokens.respond,
          }),
        );
        if (retry.stopReason === 'end') retryText = retry.text;
      }
      checked =
        retryText !== undefined ? guard(retryText) : { violations: first };
      if (checked.violations.length > 0)
        checked = {
          violations: [...new Set([...first, ...checked.violations])],
        };
    } catch (error: unknown) {
      if (error instanceof BudgetExhaustedError) {
        return handover(budgetHandoverReason(error.reason), {
          budgetStop: error.reason,
          violations: first,
          regenerated,
        });
      }
      if (!isLlmError(error)) throw error;
      return handover('LLM_UNAVAILABLE', {
        llmFailure: error.code,
        violations: first,
        regenerated,
      });
    }
  }
  if (!checked.rendered) {
    // The model could not word an acceptable reply, but a live confirmed quote
    // may exist: answer with just that verified fact, written by code and
    // checked by the same gates. Without one the turn is a handover.
    const verified = verifiedQuoteDraft(facts.list());
    if (verified !== undefined) {
      const safe = guard(verified);
      if (safe.rendered) checked = safe;
    }
  }
  // The model twice failed to word a reply from the verified facts, but the
  // catalog did find options: list them (titles only, rendered and checked by
  // code) instead of handing a plain "do you have X?" to a person (owner test
  // 2026-11-16). A price question still goes to a person, who can quote it;
  // so does any other finding (a forbidden or action claim, a leak, the wrong
  // language).
  if (
    !checked.rendered &&
    intent !== 'price' &&
    checked.violations.every((violation) => WORDING_ONLY.has(violation))
  ) {
    const listed = fallback({ violations: checked.violations, regenerated });
    if (listed.outcome !== 'FALLBACK' || listed.shownFactIds.length > 0)
      return listed;
  }
  // ADR 073 A2 (amended 2026-12-07): never one of the last two bot messages
  // again. The model rewrites once; a code fallback is the last resort.
  const normText = (t: string): string =>
    t.trim().replace(/\s+/gu, ' ').toLowerCase();
  const repeatsEarlier = (text: string | undefined): boolean =>
    text !== undefined &&
    recentAgentTexts(2).some((earlier) => normText(earlier) === normText(text));
  if (repeatsEarlier(checked.rendered)) {
    try {
      stopwatch.countRound();
      const retry = await stopwatch.time('respond', () =>
        llm.withTools({
          tier: 'STRONG',
          purpose: 'respond',
          system: replyPrompt.system,
          messages: [
            ...draft.messages,
            {
              role: 'user',
              text: 'Your draft repeats an earlier message. Answer the latest message differently or add something new.',
            },
          ],
          tools: [],
          maxOutputTokens: deps.maxOutputTokens.respond,
        }),
      );
      regenerated = true;
      const again = retry.stopReason === 'end' ? guard(retry.text) : undefined;
      if (again?.rendered && !repeatsEarlier(again.rendered)) checked = again;
    } catch (error: unknown) {
      if (!(error instanceof BudgetExhaustedError) && !isLlmError(error))
        throw error;
    }
  }
  if (checked.rendered !== undefined && repeatsEarlier(checked.rendered)) {
    const listed = fallback({ violations: checked.violations, regenerated });
    if (!repeatsEarlier(listed.reply)) return listed;
    return finish(unrepeated(checked.rendered), 'ANSWERED', { regenerated });
  }
  if (!checked.rendered) {
    return handover('GUARDRAIL', {
      violations: checked.violations,
      regenerated,
      safety: {
        status: 'ESCALATION_REQUIRED',
        gate: 'DISPLAY',
        reasonCodes: checked.violations,
        escalation: { reason: 'GUARDRAIL', operatorNotified: false },
      },
    });
  }
  // HIGH_VALUE: a confirmed quote at or above the pack's threshold is not
  // sent by the bot; a person confirms it. The verified quote stays in the
  // handover summary for the operator.
  const highValue = pack.highValue;
  if (
    highValue &&
    (checked.references ?? []).some((id) => {
      const fact = facts.get(id);
      return (
        fact?.value.kind === 'price' &&
        fact.value.confirmedQuote &&
        fact.value.money.currency === highValue.currency &&
        decimalAtLeast(fact.value.money.amount, highValue.minAmount)
      );
    })
  ) {
    return handover('HIGH_VALUE', {
      regenerated,
      safety: {
        status: 'ESCALATION_REQUIRED',
        gate: 'PROGRESS',
        reasonCodes: ['HIGH_VALUE_QUOTE'],
        escalation: { reason: 'HIGH_VALUE', operatorNotified: false },
      },
    });
  }
  // One polite request for a phone number, after value was delivered, no
  // other question is still pending in this reply, and the customer has not
  // declined sharing a phone or asked to continue in this chat.
  // A pack that collects request details asks for the phone itself, after
  // the details (collectDetailsThenHandover), and code always asks the next
  // detail when the model's reply did not.
  const collectsDetails = pack.slots.some((slot) =>
    slot.requiredFor.includes('handover'),
  );
  const replyAsksForPhone = replyAlreadyAsksForPhone(
    checked.rendered,
    locales.all(),
  );
  const reply =
    collectsDetails &&
    !schedulingTurn &&
    nextQuestion !== undefined &&
    // A quote-only detail (child ages) is not a request detail: an answer
    // that shows the item stays a plain answer.
    quoteMissing?.requiredFor.includes('handover') === true &&
    !/[?？؟]/u.test(checked.rendered)
      ? `${checked.rendered}\n\n${nextQuestion}`
      : checked.rendered;
  // A pack that collects details keeps its first phone step; later value
  // replies may re-ask under the shared rule.
  const phoneAsk =
    (checked.references?.length ?? 0) > 0 &&
    (!collectsDetails || input.contact?.phoneRequested === true)
      ? contactAskFor(reply)
      : undefined;
  const askPhone = phoneAsk !== undefined;
  return finish(askPhone ? `${reply}\n\n${phoneAsk}` : reply, 'ANSWERED', {
    shownFactIds: [...(checked.references ?? [])],
    ...(schedulingTurn ? { askedSlot: SCHEDULING_MARK } : askedNow(reply)),
    ...(askPhone || replyAsksForPhone ? { phoneRequested: true } : {}),
    regenerated,
    ...(firstViolations.length > 0
      ? {
          safety: {
            status: 'BLOCKED' as const,
            gate: 'DISPLAY' as const,
            reasonCodes: firstViolations,
          },
        }
      : {}),
  });
}

/** Local calendar date `YYYY-MM-DD` of an instant in a time zone. */
function localDateIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** True when the customer declined sharing a phone number or asked to continue in chat. */
function customerDeclinedPhone(
  latest: string,
  history: readonly HistoryEntry[],
  packs: readonly LocalePack[],
): boolean {
  const phrases = packs.flatMap((pack) => pack.phoneDeclinePhrases ?? []);
  if (phrases.length === 0) return false;
  const texts = [
    latest,
    ...history.filter((entry) => entry.role === 'customer').map((e) => e.text),
  ].map((text) => normalizeForMatching(text));
  return phrases.some((phrase) => {
    const key = normalizeForMatching(phrase);
    return texts.some((text) => text.includes(key));
  });
}

/**
 * The text without a greeting it opens with ("Salom! Hozirgi mavsumda…" →
 * "Hozirgi mavsumda…"). Only a greeting followed by ! . or , is cut (not "Hi
 * there"); a text that is nothing but the greeting is kept.
 */
export function withoutLeadingGreeting(
  text: string,
  packs: readonly LocalePack[],
): string {
  const openers = packs
    .flatMap((pack) => pack.greetingOpeners ?? [])
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  if (openers.length === 0) return text;
  const opening = new RegExp(`^(?:${openers.join('|')})[!.,]+\\s*`, 'iu');
  const rest = text.replace(opening, '');
  if (rest === text || rest.trim() === '') return text;
  const head = rest.charAt(0);
  return head.toUpperCase() + rest.slice(1);
}

/** The text without its "leave your number" sentences. */
function withoutContactAsk(text: string, packs: readonly LocalePack[]): string {
  const leaves = packs.flatMap((pack) => pack.phoneLeaveStems ?? []);
  const kept = text.split(/(?<=[.!?…]\s)/u).map((sentence) => {
    const key = normalizeForMatching(sentence);
    if (
      !replyAlreadyAsksForPhone(sentence, packs) ||
      !leaves.some((stem) => key.includes(normalizeForMatching(stem)))
    )
      return sentence;
    // "We will work it out — leave your number." keeps the first half.
    const head = sentence.slice(0, Math.max(0, sentence.lastIndexOf(' — ')));
    return head && !replyAlreadyAsksForPhone(head, packs) ? `${head}. ` : '';
  });
  // Nothing left: the ask is the answer ("when do you call if I leave it?").
  return kept.join('').trim() || text;
}

/** True when a rendered reply already asks for phone or contact details. */
function replyAlreadyAsksForPhone(
  reply: string,
  packs: readonly LocalePack[],
): boolean {
  const normalized = normalizeForMatching(reply);
  return packs.some((pack) =>
    (pack.phoneAskStems ?? []).some((stem) =>
      normalized.includes(normalizeForMatching(stem)),
    ),
  );
}

/** Bounded tool loop: every round and call is checked against the budget. */
async function respond(
  deps: AgentDependencies,
  tools: AgentTools,
  stopwatch: TurnStopwatch,
  prompt: { system: string } & (
    | { user: string; messages?: undefined }
    | { messages: readonly LlmMessage[]; user?: undefined }
  ),
  verifiedPrice?: () => string | undefined,
): Promise<Draft> {
  return stopwatch.time('respond', () =>
    respondLoop(deps, tools, stopwatch, prompt, verifiedPrice),
  );
}

async function respondLoop(
  deps: AgentDependencies,
  tools: AgentTools,
  stopwatch: TurnStopwatch,
  prompt: { system: string } & (
    | { user: string; messages?: undefined }
    | { messages: readonly LlmMessage[]; user?: undefined }
  ),
  verifiedPrice?: () => string | undefined,
): Promise<Draft> {
  const messages: LlmMessage[] = prompt.messages
    ? [...prompt.messages]
    : [{ role: 'user', text: prompt.user }];
  try {
    for (;;) {
      stopwatch.countRound();
      const result = await deps.llm.withTools({
        tier: 'STRONG',
        purpose: 'respond',
        system: prompt.system,
        messages,
        // Out of tool budget: ask for the answer instead of another round,
        // which would end the turn in a handover ("narxi qancha?").
        tools: deps.llm.budget.toolsSpent ? [] : tools.definitions(),
        maxOutputTokens: deps.maxOutputTokens.respond,
      });
      if (result.stopReason === 'refusal') return { kind: 'refusal' };
      if (result.stopReason === 'max_tokens') return { kind: 'truncated' };
      const assistant: LlmMessage = {
        role: 'assistant',
        text: result.text,
        toolCalls: result.toolCalls,
        providerContent: result.providerContent,
      };
      if (result.toolCalls.length === 0) {
        return {
          kind: 'draft',
          text: result.text,
          messages: [...messages, assistant],
        };
      }
      deps.llm.budget.beginToolRound();
      messages.push(assistant);
      const results = [];
      let onlyDuplicates = true;
      for (const call of result.toolCalls) {
        if (deps.llm.budget.toolCallsSpent) {
          results.push({
            toolCallId: call.id,
            content: 'Not run: no tool calls left. Answer with what you have.',
            isError: true,
          });
          continue;
        }
        stopwatch.countToolExecution();
        const outcome = await stopwatch.time('respondTool', () =>
          tools.run(call.name, call.input),
        );
        onlyDuplicates &&= !outcome.ok && outcome.code === 'DUPLICATE_CALL';
        results.push({
          toolCallId: call.id,
          content: outcome.summary,
          isError: !outcome.ok,
        });
      }
      messages.push({ role: 'tool_results', results });
      // A prepared scheduling change ends the turn: code asks for confirmation.
      if (tools.schedulingChange)
        return { kind: 'draft', text: '', messages: [...messages] };
      // Repeating completed tools cannot improve an already verified price.
      const verified = onlyDuplicates ? verifiedPrice?.() : undefined;
      if (verified)
        return { kind: 'draft', text: verified, messages: [...messages] };
    }
  } catch (error: unknown) {
    if (error instanceof BudgetExhaustedError) return { kind: 'budget' };
    if (isLlmError(error)) return { kind: 'error', code: error.code };
    throw error;
  }
}

/**
 * Result for a turn cut off by the caller's deadline: the same locale choice
 * as a normal turn, the input slots unchanged, and a handover template. Any
 * work still running in the background is ignored by the caller.
 */
export function interruptedTurnResult(
  input: AgentTurnInput,
  locales: LocaleRegistry,
  budget: BudgetSnapshot,
  reason: HandoverReason,
  llmFailure: string,
): AgentTurnResult {
  const language = detectLanguage(input.customerText);
  const localeId = replyLocale(
    input,
    locales,
    assessLanguage(input.customerText, locales, DEFAULT_LANGUAGE_POLICY),
    languageHistory(
      input.history,
      locales,
      DEFAULT_LANGUAGE_POLICY,
      input.supportedLocales,
    ).established,
  );
  return {
    reply: locales.get(localeId).templates.handover[reason],
    locale: localeId,
    slots: input.slots,
    outcome: 'HANDOVER',
    intent: undefined,
    handover: reason,
    facts: [],
    violations: [],
    regenerated: false,
    budget,
    budgetStop: budget.stopReason,
    tools: [],
    language,
    textFingerprint: textFingerprint(normalizeForMatching(input.customerText)),
    shownFactIds: [],
    llmFailure,
  };
}

/**
 * ADR 107: a customer who writes the updated Uzbek Latin alphabet is answered
 * in it. Conversion runs on the finished reply, after the guardrail and the
 * display gate have passed the legacy-alphabet draft, so hard facts are
 * checked as sourced; every fact title is protected and stays byte-identical
 * (digits, links and e-mails are protected inside the converter).
 */
export async function runAgentTurn(
  input: AgentTurnInput,
  deps: AgentDependencies,
): Promise<AgentTurnResult> {
  const customerTexts = [
    ...input.history.filter((h) => h.role === 'customer').map((h) => h.text),
    input.customerText,
  ];
  if (!usesUpdatedAlphabet(customerTexts))
    return runAgentTurnLegacyAlphabet(input, deps);
  // Earlier replies were sent converted; fold them back so repeat and
  // "already asked" checks compare like with like.
  const result = await runAgentTurnLegacyAlphabet(
    {
      ...input,
      history: input.history.map((h) =>
        h.role === 'agent' ? { ...h, text: updatedLatnToLegacy(h.text) } : h,
      ),
    },
    deps,
  );
  if (result.locale !== 'uz-Latn') return result;
  const protect = result.facts.flatMap((fact) =>
    fact.value.kind === 'title' ? [fact.value.text] : [],
  );
  return { ...result, reply: legacyToUpdatedLatn(result.reply, protect) };
}
