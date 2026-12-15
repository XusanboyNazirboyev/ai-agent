import type {
  AvailabilityStatus,
  Money,
} from '../../connectors/contracts/canonical.js';

/**
 * Locale Pack contract (AGENTS.md §6.2). Adding a language means adding a
 * pack; the core never contains customer-facing wording.
 *
 * `status` follows D18: a locale is `stable` only after its eval threshold is
 * met with native-speaker review. `nativeReviewed` records whether that
 * review actually happened; it is never assumed.
 */

export type LocaleId = 'uz-Latn' | 'uz-Cyrl' | 'ru' | 'en';
export type LanguageCode = 'uz' | 'ru' | 'en';
export type ScriptCode = 'Latn' | 'Cyrl';
export type LocaleStatus = 'stable' | 'beta' | 'planned';

/**
 * Handover reasons the agent core can raise (AGENTS.md §7.4). Failure
 * reasons are distinct so an operator can tell a missing record (NO_DATA)
 * from an unreachable CRM (CONNECTOR_UNAVAILABLE) or model (LLM_UNAVAILABLE).
 */
export const HANDOVER_REASONS = [
  'CUSTOMER_REQUEST',
  'COMPLAINT',
  'NEGOTIATION',
  'AUTH_REQUIRED',
  'NO_DATA',
  'GUARDRAIL',
  'BUDGET_EXCEEDED',
  'LLM_UNAVAILABLE',
  'CONNECTOR_UNAVAILABLE',
  'TOOL_LOOP_LIMIT',
  'LOW_LANG_CONFIDENCE',
  /** ADR 042: voice notes could not be understood twice in a row. */
  'VOICE_UNREADABLE',
  'STUCK',
  'HIGH_VALUE',
  'LEGAL_UNVERIFIED',
  /** A confirmed action could not be completed (connector refused or failed). */
  'ACTION_FAILED',
  /** A confirmed action may or may not have been applied; a person checks. */
  'ACTION_OUTCOME_UNKNOWN',
  /** A pack's request details are all collected; a person takes the request. */
  'REQUEST_COMPLETE',
] as const;
export type HandoverReason = (typeof HANDOVER_REASONS)[number];

export interface LocaleTemplates {
  readonly greeting: string;
  readonly error: string;
  readonly noResults: string;
  readonly offerOperator: string;
  /** Reply to self-harm wording: care, the ambulance number, a person. */
  readonly crisis: string;
  /** Answer to a plain "no" to offerOperator or to an open question: no handover, no promise. */
  readonly offerDeclined: string;
  readonly optionsIntro: string;
  readonly notUnderstood: string;
  /**
   * ADR 072: opens the answer to a request this business does not serve
   * (followed by the pack's capabilities). No facts, no promises.
   */
  readonly outOfScope: string;
  /**
   * Asks the customer to write in a supported language. Must not promise
   * anything and must be understandable to a customer whose language we
   * could not identify, so it names every supported language.
   */
  readonly languageClarification: string;
  /**
   * Acknowledges an explicit request to switch to THIS locale ("speak
   * English") and invites the customer to continue.
   */
  readonly languageSwitched: string;
  /**
   * Acknowledges a request to be answered in whatever language the customer
   * writes in ("o'zbekcha yozsam o'zbekcha yozing"), written in THIS locale.
   */
  readonly languageMirror: string;
  /**
   * Answers "which languages do you speak / can I write in X": names every
   * language the assistant replies in, and says others are not supported.
   */
  readonly languagesSpoken: string;
  /**
   * Introduces a code-rendered list of catalog titles when the customer asks
   * what there is, or when a search found nothing and other items exist.
   */
  readonly catalogIntro: string;
  readonly catalogEmpty: string;
  readonly catalogUnavailable: string;
  /**
   * Sent once when no operator has picked up a handover within the SLA and
   * the operators were reached. It must not promise a time or a reply.
   */
  readonly operatorDelayNotice: string;
  /**
   * Asks for a phone number after value was delivered. Appended at most once
   * per conversation; never contains digits or promises.
   */
  readonly phoneRequest: string;
  /** Explains why the previous reply asked for contact information. */
  readonly contactPurpose: string;
  /** ADR 108: after the third unanswered contact ask; calm, promises no reply. */
  readonly contactNotGiven: string;
  /**
   * Said when the knowledge has no verified passage for a question: no
   * feature is asserted, one clarifying question, no operator or contact ask.
   */
  readonly knowledgeClarification: string;
  /** A pack that hides prices: why no number is given (no amount, no promise). */
  readonly priceOnRequest: string;
  /** ADR 105 CUSTOM_QUOTE: a person prepares an individual offer (no number). */
  readonly customQuote: string;
  /**
   * ADR 105 DISALLOW: the assistant cannot offer or confirm a discount. Never
   * claims the business has no discounts at all.
   */
  readonly discountUnavailable: string;
  /**
   * One gentle message to a customer who went silent after the bot spoke.
   * No commercial facts, no promises, and it tells how to stop messages.
   */
  readonly followUp: string;
  /** Confirms that no more reminders will be sent. */
  readonly optOutConfirmation: string;
  /** Truthful answer when the customer asks whether they talk to a bot. */
  readonly aiDisclosure: string;
  /**
   * ADR 041: short answers rendered by code, never with facts. `smallTalk`
   * answers "how are you"; `capabilities` is the generic "what I can help
   * with" when the domain pack has none; `frustration` apologises, promises
   * to ask differently and says how to reach a person; `anythingElse` closes
   * an answer when nothing is missing.
   */
  readonly smallTalk: string;
  readonly capabilities: string;
  readonly frustration: string;
  readonly anythingElse: string;
  /** ADR 042: a voice note could not be understood; asks to type. */
  readonly voiceNotUnderstood: string;
  /** A video arrived without a question. */
  readonly videoAskQuestion: string;
  readonly videoUnavailable: string;
  /**
   * ADR 043: the public reply under a comment after the private answer was
   * sent. Visible to everyone: no facts, prices or personal data.
   */
  readonly commentPublicReply: string;
  /**
   * Customer-facing handover notices. They must not claim that a person or
   * the CRM has accepted anything: until operator notification exists they
   * may only say that the message was recorded.
   */
  readonly handover: Readonly<Record<HandoverReason, string>>;
  /**
   * Business-action wording (ADR 024), always rendered by code. Outcome texts
   * state only what the connector confirmed; `received` is sent right after
   * confirmation and must not claim success.
   */
  readonly actions: {
    readonly proposalIntro: string;
    /** `{yes}` / `{no}` are replaced by the first confirm/decline phrase. */
    readonly confirmPrompt: string;
    readonly received: string;
    readonly declined: string;
    readonly succeeded: string;
    /** `{reference}` is the external id, only when the pack allows showing it. */
    readonly succeededWithReference: string;
    readonly askName: string;
    /** The confirmed proposal had expired or changed; nothing was sent. */
    readonly expired: string;
  };
  /**
   * ADR 046: appointment scheduling texts, rendered by code. Placeholders
   * `{service}`, `{when}`, `{staff}` and `{previous}` are replaced with
   * values from the scheduling facts (never typed by the model).
   */
  readonly scheduling: {
    readonly bookProposal: string;
    readonly cancelProposal: string;
    readonly rescheduleProposal: string;
    readonly booked: string;
    readonly cancelled: string;
    readonly rescheduled: string;
    /** The customer declined a booking or reschedule; the held time is released. */
    readonly released: string;
    /** The customer declined a cancellation. */
    readonly kept: string;
    /** The hold lapsed before the customer confirmed; new times are offered. */
    readonly holdExpired: string;
    readonly notAvailableAnymore: string;
  };
  readonly labels: {
    readonly price: string;
    readonly seats: string;
    readonly starts: string;
    readonly availability: string;
    /** ADR 044: a card button label ("more about this item"). */
    readonly details: string;
  };
  /**
   * ADR 045: spoken phrases of a voice call. Rendered by code and sent to
   * text-to-speech; plain sentences, no markup.
   */
  readonly voice: {
    /** Said first on every call, before anything else (recording consent). */
    readonly consentPrompt: string;
    /** Short filler while a tool call or slow step runs. */
    readonly oneMoment: string;
    /** Said right before a SIP transfer to an operator. */
    readonly transferNotice: string;
    /** Said outside working hours when a callback request is recorded. */
    readonly afterHoursCallback: string;
  };
  readonly availability: Readonly<Record<AvailabilityStatus, string>>;
}

export interface LocalePack {
  readonly contactPurposeQuestions: readonly string[];
  /**
   * ADR 108: lower-case whole phrases of a reply that defers to a person ("a
   * colleague will check"); such a 'conversation' reply is treated as
   * NO_ANSWER. Never a bare verb: "Уточните" or "javob beradi" are normal.
   */
  readonly deferStems: readonly string[];
  /**
   * ADR 108: structural deferral. A sentence naming a person (stem) together
   * with a deferral verb (stem), and no contact word, hands the question to a
   * person without answering it; in a 'conversation' reply that is NO_ANSWER.
   */
  readonly deferPersons: readonly string[];
  readonly deferVerbs: readonly string[];
  /** Words of a legitimate "why we ask for your contact" sentence. */
  readonly contactWords: readonly string[];
  readonly id: LocaleId;
  readonly language: LanguageCode;
  readonly script: ScriptCode;
  readonly status: LocaleStatus;
  readonly nativeReviewed: boolean;
  /** BCP-47 tag for Intl number/date/currency formatting. */
  readonly intlLocale: string;
  /** How the language is named in model instructions. */
  readonly promptName: string;
  /** Tone and register guidance for the response model. */
  readonly toneGuidance: string;
  readonly templates: LocaleTemplates;
  /** Whole-message replies that confirm / decline an open action proposal. */
  readonly actionConfirmPhrases: readonly string[];
  readonly actionDeclinePhrases: readonly string[];
  /**
   * Phrases that claim a business action was completed. A model draft may
   * never contain them: only code reports outcomes, from connector evidence.
   */
  readonly actionClaimStems: readonly string[];
  /**
   * Stems of claims the bot may never make on its own (discounts, free
   * extras, guarantees); matched case-insensitively in model-written text.
   */
  readonly forbiddenClaimStems: readonly string[];
  /**
   * The same claim across languages: a tenant's "kafolat" passage also covers
   * a reply that says "гарантия".
   */
  readonly claimSynonyms: readonly (readonly string[])[];
  /**
   * Self-harm wording: `phrases` match anywhere, `clauses` only as a whole
   * clause (ignoring `fillers`), because they also describe a place.
   */
  readonly crisis: {
    readonly phrases: readonly string[];
    readonly clauses: readonly string[];
    readonly fillers: readonly string[];
  };
  /**
   * Imperative phrases, in any supported language, with which a customer asks
   * to be answered in THIS locale ("write in Russian"). Deliberately not bare
   * language names, which can also be a subject of the conversation. Matched
   * case-insensitively after apostrophe unification.
   */
  readonly languageRequestPhrases: readonly string[];
  /**
   * ADR 041: a few customer messages per intent in THIS language, shown to the
   * extraction model as examples. They must not appear in the eval cases.
   */
  readonly intentExamples?: Readonly<
    Partial<
      Record<
        | 'capabilities'
        | 'small_talk'
        | 'frustration'
        | 'complaint'
        | 'catalog_overview'
        | 'language_question',
        readonly string[]
      >
    >
  >;
  /**
   * "In THIS language" forms, in any supported language ("in English",
   * "ingliz tilida"). A request is a name together with any pack's
   * `languageRequestVerbs`; a name alone may be what the customer asks about.
   */
  readonly languageRequestNames: readonly string[];
  /**
   * Phrases, in THIS locale's language, with which a customer asks to be
   * answered in the language they write in ("o'sha tilda yozing", "same
   * language"). Naming two languages with a request verb means the same.
   */
  readonly languageMirrorPhrases: readonly string[];
  /**
   * Verb forms, in THIS locale's language, with which a customer asks how to
   * be answered ("gaplashing", "write"), matched as whole words. No generic
   * verbs such as "javob bering" (answer!), which also follow a question
   * about something taught in that language.
   */
  readonly languageRequestVerbs: readonly string[];
  /**
   * Whole-message phrases (after normalization) with which a customer stops
   * reminders, in any supported language. Deliberately short and exact: a
   * sentence containing "stop" is not an opt-out.
   */
  readonly optOutPhrases: readonly string[];
  /** Phrases indicating the customer declines sharing a phone number or prefers continuing in this chat. */
  readonly phoneDeclinePhrases?: readonly string[];
  /** Stems showing a reply already asks for phone/contact details, avoiding duplicate requests. */
  readonly phoneAskStems?: readonly string[];
  /** A sentence with one of these and a phoneAskStem asks for the number. */
  readonly phoneLeaveStems?: readonly string[];
  /**
   * Words a greeting starts with ("salom", "hello"). A stored answer that
   * opens with one is sent without it once the agent has already spoken.
   */
  readonly greetingOpeners?: readonly string[];
  /**
   * Other wordings of `phoneRequest`, each with a short reason; every one
   * contains a phoneAskStem so an earlier ask is always recognised.
   */
  readonly phoneRequestVariants: readonly string[];
  /** ADR 108: second and third contact ask (reason + an easier channel); never used first. */
  readonly contactRetryVariants: readonly string[];
}

export class LocaleRegistry {
  private readonly packs = new Map<LocaleId, LocalePack>();

  constructor(packs: readonly LocalePack[]) {
    for (const pack of packs) {
      if (this.packs.has(pack.id))
        throw new Error(`Duplicate locale ${pack.id}`);
      if (pack.status === 'stable' && !pack.nativeReviewed) {
        throw new Error(
          `Locale ${pack.id} cannot be stable without native review`,
        );
      }
      this.packs.set(pack.id, pack);
    }
  }

  get(id: LocaleId): LocalePack {
    const pack = this.packs.get(id);
    if (!pack) throw new Error(`Unknown locale ${id}`);
    return pack;
  }

  has(id: string): id is LocaleId {
    return this.packs.has(id as LocaleId);
  }

  find(language: LanguageCode, script: ScriptCode): LocalePack | undefined {
    for (const pack of this.packs.values()) {
      if (pack.language === language && pack.script === script) return pack;
    }
    return undefined;
  }

  all(): LocalePack[] {
    return [...this.packs.values()];
  }
}

/**
 * Code-side rendering of hard facts in the customer's locale (D5). The
 * decimal string is formatted exactly (Intl accepts numeric strings), with
 * the source's precision: never rounded, never routed through a float.
 */
export function formatMoney(locale: LocalePack, money: Money): string {
  const decimals = (money.amount.split('.')[1] ?? '').replace(/0+$/, '').length;
  const digits = decimals === 0 ? 0 : Math.max(decimals, 2);
  const formatter = new Intl.NumberFormat(locale.intlLocale, {
    style: 'currency',
    currency: money.currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  // ES2023 Intl accepts decimal strings exactly; the bundled lib typings
  // only declare number | bigint.
  return (formatter.format as unknown as (value: string) => string)(
    money.amount,
  );
}

/**
 * A date with the full month name (ADR 108: "15-iyun, 2027", not "15-iyn");
 * the time is added only when it is not midnight in the business time zone,
 * because a date-only departure is stored as 00:00.
 */
export function formatDateTime(
  locale: LocalePack,
  isoDateTime: string,
  timeZone: string,
  dateStyle: 'long' | 'medium' = 'long',
): string {
  const instant = new Date(isoDateTime);
  const clockIn = (zone: string): string =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    }).format(instant);
  // A date-only value is stored as midnight in the business zone or in UTC
  // (connectors differ). shortcut: a real slot at exactly 00:00 (either zone)
  // loses its time; scheduling slots are offered inside opening hours, never
  // at midnight, so this cannot hide a real appointment time today.
  const clock =
    clockIn(timeZone) === '00:00' || clockIn('UTC') === '00:00'
      ? '00:00'
      : clockIn(timeZone);
  return new Intl.DateTimeFormat(locale.intlLocale, {
    dateStyle,
    ...(clock === '00:00' ? {} : { timeStyle: 'short' as const }),
    timeZone,
  }).format(instant);
}

export function formatInteger(locale: LocalePack, value: number): string {
  return new Intl.NumberFormat(locale.intlLocale, {
    maximumFractionDigits: 0,
  }).format(value);
}
