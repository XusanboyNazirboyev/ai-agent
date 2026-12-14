import { isStoryReply } from '../channels/instagram/instagram-story.js';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConversationSlotsSchema, type DomainPack } from '@agentcore/shared';
import type { AppEnvironment } from '../config/environment.js';
import {
  DEFAULT_STUCK_WINDOW_MINUTES,
  selectEpisode,
} from '../core/agent/stuck.js';
import type { CrmConnector } from '../connectors/interfaces/crm-connector.js';
import { ConnectorSelector } from '../connectors/connector-selector.js';
import { TenantConnectorLoader } from '../connectors/sync/tenant-connector-loader.js';
import {
  interruptedTurnResult,
  runAgentTurn,
  type AgentTurnInput,
  type AgentTurnResult,
} from '../core/agent/agent-turn.js';
import { PROMPT_VERSION, type HistoryEntry } from '../core/agent/prompts.js';
import type { SlotState } from '../core/agent/slots.js';
import { TurnBudget } from '../core/llm/budget.js';
import type {
  LlmProvider,
  StructuredGenerationRequest,
} from '../core/llm/llm-provider.js';
import { MeteredLlm, type LlmUsageEntry } from '../core/llm/metered-llm.js';
import {
  pricingAgeDays,
  pricingDaysLeft,
  type PricingSnapshot,
} from '../core/llm/pricing.js';
import { LocaleRegistry, type LocaleId } from '../core/locales/locale-pack.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  PRICING_CATALOG,
  PRICING_EXPIRY_WARN_DAYS,
  PRICING_MAX_AGE_DAYS,
} from '../llm/pricing-catalog.js';
import { INITIAL_LOCALE_PACKS } from '../locales/locale-packs.js';
import { DOMAIN_PACKS } from '../packs/registry.js';
import { packForTenant, resolveCommercialPolicy } from './commercial-policy.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { budgetLimits, llmEnvironment } from './llm.factory.js';
import { monthlyLlmBudgetNano, openPlanLimits } from '../access/plan-limits.js';
import type { BudgetLedger } from '../core/llm/budget-ledger.js';
import type { EmbeddingProvider } from '../core/knowledge/embedding.js';
import { EMBEDDING_PROVIDER } from '../knowledge/embedding.factory.js';
import { SchedulingActionsService } from '../scheduling/scheduling-actions.service.js';
import { KnowledgeRetriever } from '../knowledge/knowledge-retriever.js';
// A value import: Nest reads the class from decorator metadata (a type-only
// import left knowledge search off in every chat until 2026-12-02).
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { ActionService } from '../actions/action.service.js';
import { LlmBudgetLedger } from './llm-budget-ledger.js';
import { businessProfileOf, ownerRulesOf } from './business-profile.js';
import { LlmUsageStore } from './llm-usage.store.js';
import {
  phoneFromCustomerText,
  usernameFromCustomerText,
} from '../leads/phone.js';

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export { DOMAIN_PACKS } from '../packs/registry.js';

export class AgentConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentConfigurationError';
  }
}

/** A phone request is repeated at most once a day (owner 2026-11-23). */
export const PHONE_ASK_AGAIN_MS = 24 * 60 * 60 * 1000;

export interface TurnRequest {
  readonly tenantId: string;
  readonly conversationId: string;
  /** Metering key: usage records of this attempt carry it as turnKey. */
  readonly turnKey: string;
  /** The customer text being answered (one or more merged messages). */
  readonly text: string;
  readonly attachment?: AgentTurnInput['attachment'];
  /**
   * The text contains a speech-to-text transcript (ADR 042): digits in it
   * are not taken as a phone number while `VOICE_DIGITS_POLICY` is `typed`.
   */
  readonly fromSpeech?: boolean;
  /**
   * History is read from messages strictly below this sequence, so the
   * answered messages are not repeated as history. Omit to use all.
   */
  readonly beforeSequence?: number;
  /**
   * SHADOW and other non-LIVE runs must not write anything (ADR 024): the
   * scheduling tools, which hold appointment slots, are then not offered.
   */
  readonly readOnly?: boolean;
  /**
   * Test chat (ADR 065): the dialogue lives in the caller, not in the
   * database. History, slots and language come from here, nothing is read from
   * or written to conversation rows, no business action or appointment is
   * offered, and the run is read only. `conversationId` is only a metering key.
   */
  readonly sandbox?: SandboxTurn;
}

export interface SandboxTurn {
  readonly history: ReadonlyArray<{
    readonly role: 'customer' | 'agent';
    readonly text: string;
    /** What that assistant reply asked for (sent back by the test chat). */
    readonly askedSlot?: string;
  }>;
  readonly slots: SlotState;
  readonly language?: string;
  readonly script?: string;
}

/** Everything a commit needs; computing it has no side effects but usage. */
export interface ComputedTurn {
  readonly result: AgentTurnResult;
  readonly slotsBefore: SlotState;
  readonly usage: readonly LlmUsageEntry[];
  readonly latencyMs: number;
  readonly providerId: string;
  readonly pricingVersion: string;
  readonly promptVersion: string;
  readonly packRef: string;
  /** The turn deadline fired; the result is a LLM_UNAVAILABLE handover. */
  readonly timedOut: boolean;
}

type TransactionClient = Prisma.TransactionClient;

/**
 * Loads tenant-scoped context with short reads and runs one agent turn
 * without holding a transaction, a row lock or a pooled connection while
 * the model and tools work. Its only writes are LLM usage records (one per
 * billed provider response). Slots, language, messages and handovers are
 * written by the caller's commit step via `applyTurnState`.
 */
@Injectable()
export class AgentConversationService implements OnModuleInit {
  /**
   * ADR 042: whether the answered batch (sequences from `beforeSequence`) has
   * a voice note that could not be transcribed, and how many failed voice
   * notes came right before it. Only asked when the batch text is empty.
   */
  private async voiceSignal(
    tenantId: string,
    conversationId: string,
    text: string,
    beforeSequence: number | undefined,
  ): Promise<{ failed: true; failedBefore: number } | undefined> {
    if (text.trim() !== '' || beforeSequence === undefined) return undefined;
    const failedInBatch = await this.prisma.message.count({
      where: {
        tenantId,
        conversationId,
        direction: 'INBOUND',
        type: 'VOICE',
        voiceStatus: 'FAILED',
        sequence: { gte: beforeSequence },
      },
    });
    if (failedInBatch === 0) return undefined;
    const earlier = await this.prisma.message.findMany({
      where: {
        tenantId,
        conversationId,
        direction: 'INBOUND',
        sequence: { lt: beforeSequence },
      },
      orderBy: { sequence: 'desc' },
      take: 5,
      select: { type: true, voiceStatus: true },
    });
    let failedBefore = 0;
    for (const message of earlier) {
      if (message.type !== 'VOICE' || message.voiceStatus !== 'FAILED') break;
      failedBefore += 1;
    }
    return { failed: true, failedBefore };
  }

  /**
   * ADR 043: the answered batch is made only of public comments (no direct
   * message from the customer among them). ADR 090: otherwise, a batch with
   * a reply to one of the business's Instagram stories.
   */
  private async batchOrigin(
    tenantId: string,
    conversationId: string,
    beforeSequence: number | undefined,
  ): Promise<'public_comment' | 'story_reply' | undefined> {
    if (beforeSequence === undefined) return undefined;
    const batch = await this.prisma.message.findMany({
      where: {
        tenantId,
        conversationId,
        direction: 'INBOUND',
        sequence: { gte: beforeSequence },
      },
      select: { type: true, richContent: true },
    });
    if (batch.length === 0) return undefined;
    if (batch.every((message) => message.type === 'COMMENT'))
      return 'public_comment';
    return batch.some((message) => isStoryReply(message.richContent))
      ? 'story_reply'
      : undefined;
  }

  private readonly logger = new Logger(AgentConversationService.name);
  private readonly locales = new LocaleRegistry(INITIAL_LOCALE_PACKS);
  private readonly pricing: PricingSnapshot;
  private readonly selector: ConnectorSelector;

  constructor(
    private readonly prisma: PrismaService,
    private readonly loader: TenantConnectorLoader,
    private readonly usage: LlmUsageStore,
    private readonly ledger: LlmBudgetLedger,
    @Inject(LLM_PROVIDER) private readonly provider: LlmProvider,
    private readonly config: ConfigService<AppEnvironment, true>,
    @Optional() private readonly knowledgeStore?: KnowledgeService,
    @Optional()
    @Inject(EMBEDDING_PROVIDER)
    private readonly embedder?: EmbeddingProvider,
    @Optional() private readonly actions?: ActionService,
    @Optional() private readonly scheduling?: SchedulingActionsService,
  ) {
    this.selector = new ConnectorSelector(prisma, loader);
    this.pricing = PRICING_CATALOG.snapshot(
      this.config.get('LLM_PRICING_VERSION', { infer: true }),
    );
  }

  onModuleInit(): void {
    // A price list past its end date undercounts every call, so the budget
    // guards stop too late: said loudly at every start until it is replaced.
    const left = pricingDaysLeft(this.pricing, new Date());
    if (left !== null && left < 0)
      this.logger.error(
        JSON.stringify({
          event: 'llm.pricing_expired',
          pricingVersion: this.pricing.version,
          validUntil: this.pricing.validUntil,
        }),
      );
    else if (left !== null && left <= PRICING_EXPIRY_WARN_DAYS)
      this.logger.warn(
        JSON.stringify({
          event: 'llm.pricing_expiring',
          pricingVersion: this.pricing.version,
          validUntil: this.pricing.validUntil,
          daysLeft: left,
        }),
      );
    const age = pricingAgeDays(this.pricing, new Date());
    if (age > PRICING_MAX_AGE_DAYS) {
      this.logger.warn(
        JSON.stringify({
          event: 'llm.pricing_stale',
          pricingVersion: this.pricing.version,
          asOf: this.pricing.asOf,
          ageDays: age,
          source: this.pricing.source,
        }),
      );
    }
  }

  get localeRegistry(): LocaleRegistry {
    return this.locales;
  }

  /**
   * One structured model call that belongs to no conversation (ADR 085 call
   * summary), metered on the tenant's monthly budget and ledger like a turn.
   * Returns undefined when the model refused, truncated or failed validation;
   * budget and provider errors are thrown.
   */
  async tenantStructured<T>(
    tenantId: string,
    turnKey: string,
    request: Omit<StructuredGenerationRequest<T>, 'signal' | 'ambiguity'>,
    signal?: AbortSignal,
  ): Promise<T | undefined> {
    const [monthSpent, monthExposure, planLimits] = await Promise.all([
      this.usage.tenantMonthSpendNano(tenantId),
      this.ledger.tenantMonthExposureNano(tenantId),
      openPlanLimits(this.prisma, tenantId),
    ]);
    const environment = llmEnvironment(this.config);
    const budget = new TurnBudget(
      budgetLimits(
        environment,
        monthlyLlmBudgetNano(
          planLimits,
          environment.LLM_TENANT_MONTHLY_BUDGET_USD,
        ),
      ),
      {
        conversationSpentNano: 0,
        tenantMonthSpentNano: monthSpent,
        tenantMonthExposureNano: monthExposure,
      },
    );
    const llm = new MeteredLlm(
      this.provider,
      this.pricing,
      budget,
      { record: (entry): Promise<boolean> => this.usage.record(entry) },
      { tenantId, turnKey, ...(signal ? { signal } : {}) },
      (error) =>
        this.logger.error(
          JSON.stringify({
            event: 'agent.usage_record_failed',
            tenant: tenantId,
            name: (error as Error).name,
          }),
        ),
      this.ledger,
    );
    return (await llm.structured(request)).value;
  }

  /** Runs one turn. Throws AgentConfigurationError for unusable tenants. */
  async compute(request: TurnRequest): Promise<ComputedTurn> {
    const started = Date.now();
    const { tenantId, conversationId } = request;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new AgentConfigurationError('Unknown tenant');
    const packRef = `${tenant.packKey}@${tenant.packVersion}`;
    const registered = DOMAIN_PACKS.get(packRef);
    if (!registered)
      throw new AgentConfigurationError(
        `Domain pack ${packRef} is not registered`,
      );
    // ADR 105: read on every turn, so a saved change applies to the next
    // message; the turn gets a copy, the registry's pack is never changed.
    const commercial = resolveCommercialPolicy(registered, tenant.config);
    const pack = packForTenant(registered, commercial);
    const sandbox = request.sandbox;
    const conversation = sandbox
      ? {
          language: sandbox.language ?? null,
          script: sandbox.script ?? null,
          contactId: '',
          channelAccountId: '',
        }
      : await this.prisma.conversation.findFirst({
          where: { tenantId, id: conversationId },
        });
    if (!conversation)
      throw new AgentConfigurationError('Unknown conversation');

    const supported = tenant.supportedLocales.filter(
      (id): id is LocaleId => this.locales.has(id) && pack.locales.includes(id),
    );
    if (supported.length === 0)
      throw new AgentConfigurationError('Tenant has no supported agent locale');
    const defaultLocale = supported.includes(tenant.defaultLocale as LocaleId)
      ? (tenant.defaultLocale as LocaleId)
      : supported[0];
    const current =
      conversation.language && conversation.script
        ? this.locales.find(
            conversation.language as 'uz',
            conversation.script as 'Latn',
          )?.id
        : undefined;

    const [
      slotRow,
      recent,
      connector,
      conversationSpent,
      monthSpent,
      conversationTokens,
      conversationExposure,
      monthExposure,
      planLimits,
    ] = await Promise.all([
      sandbox
        ? Promise.resolve(null)
        : this.prisma.conversationSlots.findFirst({
            where: { tenantId, conversationId },
            orderBy: { version: 'desc' },
          }),
      sandbox
        ? Promise.resolve([])
        : this.prisma.message.findMany({
            where: {
              tenantId,
              conversationId,
              ...(request.beforeSequence !== undefined
                ? { sequence: { lt: request.beforeSequence } }
                : {}),
            },
            orderBy: { sequence: 'desc' },
            take: this.config.get('AGENT_HISTORY_MESSAGES', { infer: true }),
            select: { direction: true, text: true },
          }),
      this.connectorFor(tenantId, pack),
      this.usage.conversationSpendNano(tenantId, conversationId),
      this.usage.tenantMonthSpendNano(tenantId),
      this.usage.conversationTokens(tenantId, conversationId),
      this.ledger.conversationExposure(tenantId, conversationId),
      this.ledger.tenantMonthExposureNano(tenantId),
      openPlanLimits(this.prisma, tenantId),
    ]);
    const slots = sandbox ? sandbox.slots : slotState(slotRow?.slots);
    const history: HistoryEntry[] = sandbox
      ? sandbox.history
          .slice(-this.config.get('AGENT_HISTORY_MESSAGES', { infer: true }))
          .map((entry) => ({ role: entry.role, text: entry.text }))
      : recent.reverse().map((message) => ({
          role: message.direction === 'INBOUND' ? 'customer' : 'agent',
          text: message.text,
        }));

    const environment = llmEnvironment(this.config);
    const budget = new TurnBudget(
      budgetLimits(
        environment,
        monthlyLlmBudgetNano(
          planLimits,
          environment.LLM_TENANT_MONTHLY_BUDGET_USD,
        ),
      ),
      {
        conversationSpentNano: conversationSpent,
        tenantMonthSpentNano: monthSpent,
        conversationTokensUsed: conversationTokens,
        conversationExposureNano: conversationExposure.nano,
        conversationExposureTokens: conversationExposure.tokens,
        tenantMonthExposureNano: monthExposure,
      },
    );
    const deadline = new AbortController();
    const entries: LlmUsageEntry[] = [];
    // The turn keeps every usage entry, persisted or not.
    const ledger: BudgetLedger = {
      reserve: (request) => this.ledger.reserve(request),
      settle: (tenant, id, entry) => {
        entries.push(entry);
        return this.ledger.settle(tenant, id, entry);
      },
      markUnknown: (tenant, id, entry) => {
        entries.push(entry);
        return this.ledger.markUnknown(tenant, id, entry);
      },
      release: (tenant, id) => this.ledger.release(tenant, id),
    };
    const llm = new MeteredLlm(
      this.provider,
      this.pricing,
      budget,
      {
        record: async (entry): Promise<boolean> => {
          entries.push(entry);
          return this.usage.record(entry);
        },
      },
      {
        tenantId,
        conversationId,
        turnKey: request.turnKey,
        signal: deadline.signal,
      },
      (error) =>
        this.logger.error(
          JSON.stringify({
            event: 'agent.usage_record_failed',
            tenant: tenantId,
            name: (error as Error).name,
          }),
        ),
      ledger,
    );

    // Progress and contact signals for the STUCK trigger and the one-time
    // phone request: stored per-turn signals, never raw customer text.
    const stuckLimit =
      this.config.get('STUCK_REPEAT_LIMIT', { infer: true }) ?? 2;
    const stuckWindowMs =
      (this.config.get('STUCK_WINDOW_MINUTES', { infer: true }) ??
        DEFAULT_STUCK_WINDOW_MINUTES) * 60_000;
    // ADR 102: a pack may ask for the contact in its own words.
    const phoneAskTexts = [
      ...INITIAL_LOCALE_PACKS.map((locale) => locale.templates.phoneRequest),
      ...Object.values(pack.contactQuestion ?? {}),
      // A stored or model-worded ask ("...raqamingizni qoldiring") counts too.
      ...INITIAL_LOCALE_PACKS.flatMap((locale) => locale.phoneAskStems ?? []),
    ].filter((text): text is string => text !== undefined);
    // ADR 108: every wording of a contact ask, counted over the whole stored
    // conversation (the history window is too short for the three-ask cap).
    const contactAskTexts = [
      ...phoneAskTexts,
      ...INITIAL_LOCALE_PACKS.flatMap((locale) => [
        ...locale.phoneRequestVariants,
        ...locale.contactRetryVariants,
      ]),
    ];
    const holds = (texts: readonly string[], reply: string): boolean =>
      texts.some((text) => reply.toLowerCase().includes(text.toLowerCase()));
    const [priorTurns, lastHandover, contactRow, phoneAsked, asksSoFar] =
      sandbox
        ? [
            // A test chat keeps no turn rows: its replies say what they asked,
            // so "asked once, never again" works there as in a real chat.
            sandbox.history
              .filter((entry) => entry.role === 'agent')
              .slice(-stuckLimit)
              .reverse()
              .map((entry) => ({
                outcome: entry.askedSlot ? 'ASKED_SLOT' : 'ANSWERED',
                askedSlot: entry.askedSlot ?? null,
                slotsFilled: null,
                textFingerprint: null,
                intent: null,
                completedAt: new Date(),
              })),
            null,
            null,
            // A test chat keeps no rows: its own history says what was asked.
            sandbox.history.some(
              (entry) =>
                entry.role === 'agent' && holds(phoneAskTexts, entry.text),
            ),
            sandbox.history.filter(
              (entry) =>
                entry.role === 'agent' && holds(contactAskTexts, entry.text),
            ).length,
          ]
        : await Promise.all([
            this.prisma.agentTurn.findMany({
              where: { tenantId, conversationId, status: 'COMMITTED' },
              orderBy: { completedAt: 'desc' },
              take: stuckLimit,
              select: {
                outcome: true,
                askedSlot: true,
                slotsFilled: true,
                textFingerprint: true,
                intent: true,
                completedAt: true,
              },
            }),
            // A human handover ends the dialogue the bot had before it.
            this.prisma.handover.findFirst({
              where: { tenantId, conversationId },
              orderBy: { openedAt: 'desc' },
              select: { openedAt: true, resolvedAt: true },
            }),
            this.prisma.contact.findFirst({
              where: { tenantId, id: conversation.contactId },
              select: { phone: true, name: true },
            }),
            this.prisma.message.findFirst({
              where: {
                tenantId,
                conversationId,
                direction: 'OUTBOUND',
                // Owner 2026-11-23: ask again after a day, not never again; a
                // returning customer without a phone is asked once more.
                createdAt: { gte: new Date(Date.now() - PHONE_ASK_AGAIN_MS) },
                OR: phoneAskTexts.map((text) => ({
                  text: { contains: text, mode: 'insensitive' as const },
                })),
              },
              select: { id: true },
            }),
            this.prisma.message.count({
              where: {
                tenantId,
                conversationId,
                direction: 'OUTBOUND',
                OR: contactAskTexts.map((text) => ({
                  text: { contains: text, mode: 'insensitive' as const },
                })),
              },
            }),
          ]);

    // Retrieval sends the customer's question to the embedding provider, so
    // it follows the chat data-protection rule: a trusted provider, a test
    // account, or the owner's explicit consent.
    // A test chat is typed by the signed-in admin, never by a customer.
    const account = sandbox
      ? { isTestAccount: true }
      : await this.prisma.channelAccount.findFirst({
          where: { tenantId, id: conversation.channelAccountId },
          select: { isTestAccount: true },
        });
    const knowledgeAllowed =
      this.embedder !== undefined &&
      this.knowledgeStore !== undefined &&
      ((environment.LLM_TRUSTED_PROVIDERS ?? []).includes(
        this.embedder.providerId,
      ) ||
        account?.isTestAccount === true ||
        environment.LLM_ALLOW_REAL_CUSTOMER_DATA === true);
    // Why a knowledge pack runs without retrieval, as a code only (no text).
    const knowledgeOff = !pack.tools.includes('knowledge_search')
      ? undefined
      : this.embedder === undefined
        ? 'EMBEDDER_NOT_CONFIGURED'
        : this.knowledgeStore === undefined
          ? 'KNOWLEDGE_STORE_NOT_INJECTED'
          : knowledgeAllowed
            ? undefined
            : 'PROVIDER_NOT_TRUSTED_FOR_CUSTOMER_DATA';
    if (knowledgeOff)
      this.logger.warn(
        JSON.stringify({
          event: 'agent.knowledge_off',
          tenant: tenantId,
          reason: knowledgeOff,
        }),
      );
    const knowledge =
      knowledgeAllowed && this.embedder && this.knowledgeStore
        ? new KnowledgeRetriever(
            this.knowledgeStore,
            this.embedder,
            llm,
            tenantId,
            // ADR 114: a VERBATIM pack chooses among more candidates.
            pack.knowledge.answerMode === 'VERBATIM' ? 6 : 4,
          )
        : undefined;

    // Business actions (ADR 024): only what the tenant enabled and the
    // connector can do now; the pending proposal is looked up from storage.
    const action =
      this.actions && !sandbox
        ? await this.actions.turnContext({
            tenantId,
            conversationId,
            pack,
            packRef,
            contact: { name: contactRow?.name, phone: contactRow?.phone },
            customerText: request.text,
            phoneFromText: !(
              request.fromSpeech &&
              this.config.get('VOICE_DIGITS_POLICY', { infer: true }) !==
                'accept'
            ),
          })
        : undefined;

    // Appointment scheduling (ADR 046): only when the tenant has service
    // types and staff, and never in a run that must not write.
    const schedulingPort =
      this.scheduling && !request.readOnly && !sandbox
        ? await this.scheduling.portFor({
            tenantId,
            conversationId,
            turnKey: request.turnKey,
            timeZone: tenant.timezone,
          })
        : undefined;

    const voice = sandbox
      ? undefined
      : await this.voiceSignal(
          tenantId,
          conversationId,
          request.text,
          request.beforeSequence,
        );
    const origin = sandbox
      ? undefined
      : await this.batchOrigin(
          tenantId,
          conversationId,
          request.beforeSequence,
        );
    const maxOutput = environment.LLM_MAX_OUTPUT_TOKENS;
    const contactIn = (text: string, fromSpeech = false): string | undefined =>
      phoneFromCustomerText(text, {
        fromSpeech,
        speechDigits: this.config.get('VOICE_DIGITS_POLICY', { infer: true }),
      }) ?? usernameFromCustomerText(text, pack.requireHandoverContact);
    const input: AgentTurnInput = {
      ...(action ? { action } : {}),
      ...(voice ? { voice } : {}),
      ...(origin ? { origin } : {}),
      ...(request.attachment ? { attachment: request.attachment } : {}),
      progress: {
        priorTurns: selectEpisode(
          priorTurns,
          new Date(),
          stuckWindowMs,
          lastHandover
            ? (lastHandover.resolvedAt ?? lastHandover.openedAt)
            : undefined,
        ).map((turn) => ({ ...turn, outcome: turn.outcome ?? 'UNKNOWN' })),
        stuck: { repeatLimit: stuckLimit },
      },
      contact: {
        // A number or username typed earlier counts: a test chat stores no
        // contact, and a stored contact keeps no username.
        hasPhone:
          Boolean(contactRow?.phone) ||
          history.some(
            (entry) =>
              entry.role === 'customer' && contactIn(entry.text) !== undefined,
          ),
        phoneRequested: Boolean(phoneAsked),
        asksSoFar: Number(asksSoFar),
        givenNow: Boolean(contactIn(request.text, request.fromSpeech === true)),
      },
      turnKey: request.turnKey,
      customerText: request.text,
      history,
      slots,
      conversationLocale: current,
      supportedLocales: supported,
      defaultLocale,
      timeZone: tenant.timezone,
      businessProfile: businessProfileOf(tenant),
      ownerRules: ownerRulesOf(tenant),
    };
    const timeoutMs = this.config.get('AGENT_TURN_TIMEOUT_MS', { infer: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([
      runAgentTurn(input, {
        pack,
        locales: this.locales,
        connector,
        llm,
        scope: { tenantId, conversationId },
        ...(knowledge ? { knowledge } : {}),
        ...(schedulingPort ? { scheduling: schedulingPort } : {}),
        toolTimeoutMs: this.config.get('AGENT_TOOL_TIMEOUT_MS', {
          infer: true,
        }),
        maxOutputTokens: {
          extract: Math.min(600, maxOutput),
          respond: maxOutput,
        },
      }),
      timedOut,
    ]).finally(() => clearTimeout(timer));
    let result: AgentTurnResult;
    if (outcome === 'timeout') {
      // Abort in-flight provider calls; late tool or model results are
      // discarded. Usage already billed stays recorded.
      deadline.abort();
      result = interruptedTurnResult(
        input,
        this.locales,
        budget.snapshot,
        'LLM_UNAVAILABLE',
        'TURN_TIMEOUT',
      );
    } else {
      result = outcome;
    }

    this.logger.log(
      JSON.stringify({
        event: 'agent.turn_computed',
        tenant: tenantId,
        conversation: conversationId,
        turn: request.turnKey,
        outcome: result.outcome,
        locale: result.locale,
        handover: result.handover,
        intent: result.intent,
        // Codes and counts only: no customer text, passage or phone.
        routing: result.routing,
        commercial: {
          price: commercial.priceHandling,
          discount: commercial.discountHandling,
          source: `${commercial.source.price}/${commercial.source.discount}`,
        },
        askedSlot: result.askedSlot,
        contactRequested: result.phoneRequested === true,
        costNano: result.budget.spentNano,
        calls: result.budget.calls,
        toolCalls: result.budget.toolCalls,
        budgetStop: result.budgetStop,
        llmFailure: result.llmFailure,
        violations: result.violations,
        safety: result.safety
          ? {
              status: result.safety.status,
              gate: result.safety.gate,
              reasonCodes: result.safety.reasonCodes,
            }
          : undefined,
        unknownExposureNano: result.budget.unknownExposureNano,
        overshootNano: result.budget.overshootNano,
        timedOut: outcome === 'timeout',
      }),
    );
    return {
      result,
      slotsBefore: slots,
      usage: entries,
      latencyMs: Date.now() - started,
      providerId: this.provider.providerId,
      pricingVersion: this.pricing.version,
      promptVersion: PROMPT_VERSION,
      packRef,
      timedOut: outcome === 'timeout',
    };
  }

  /**
   * Persists the turn's slots (new version only when they changed) and the
   * conversation's language/script. Called inside the commit transaction.
   */
  async applyTurnState(
    tx: TransactionClient,
    tenantId: string,
    conversationId: string,
    computed: ComputedTurn,
  ): Promise<void> {
    const { result } = computed;
    const locale = this.locales.get(result.locale);
    if (JSON.stringify(computed.slotsBefore) !== JSON.stringify(result.slots)) {
      const latest = await tx.conversationSlots.findFirst({
        where: { tenantId, conversationId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const next = (latest?.version ?? 0) + 1;
      await tx.conversationSlots.create({
        data: {
          tenantId,
          conversationId,
          version: next,
          slots: ConversationSlotsSchema.parse({
            version: next,
            slots: result.slots,
          }),
        },
      });
    }
    await tx.conversation.updateMany({
      where: { tenantId, id: conversationId },
      data: { language: locale.language, script: locale.script },
    });
  }

  /** Compute and persist in one call (tests and non-channel callers). */
  async handleCustomerMessage(request: TurnRequest): Promise<AgentTurnResult> {
    const computed = await this.compute(request);
    await this.prisma.$transaction((tx) =>
      this.applyTurnState(
        tx,
        request.tenantId,
        request.conversationId,
        computed,
      ),
    );
    return computed.result;
  }

  /** The connector bound to the catalog role, or the only capable one (ADR 059). */
  private async connectorFor(
    tenantId: string,
    pack: DomainPack,
  ): Promise<CrmConnector | undefined> {
    const connector = await this.selector.select(tenantId, 'CATALOG');
    if (!connector || !pack.tools.includes('search_catalog'))
      await this.logCatalogUnavailable(tenantId, pack);
    return connector;
  }

  /**
   * ADR 060: once per turn when no catalog tool will exist. Ids and a reason
   * code only; never customer text.
   */
  private async logCatalogUnavailable(
    tenantId: string,
    pack: DomainPack,
  ): Promise<void> {
    let reason:
      'NO_CONNECTOR' | 'AMBIGUOUS' | 'UNAVAILABLE' | 'PACK_HAS_NO_CATALOG' =
      'NO_CONNECTOR';
    if (!pack.tools.includes('search_catalog')) {
      reason = 'PACK_HAS_NO_CATALOG';
    } else {
      try {
        const resolution = await this.selector.resolve(tenantId, 'CATALOG');
        if (resolution.kind === 'UNAVAILABLE') reason = 'UNAVAILABLE';
        else if (
          resolution.kind === 'UNBOUND' &&
          resolution.candidates.length > 1
        )
          reason = 'AMBIGUOUS';
      } catch {
        // The reason stays NO_CONNECTOR; the log must never fail a turn.
      }
    }
    this.logger.warn(
      JSON.stringify({
        event: 'agent.catalog_unavailable',
        tenant: tenantId,
        pack: `${pack.key}@${pack.version}`,
        reason,
      }),
    );
  }
}

function slotState(raw: unknown): SlotState {
  const parsed = ConversationSlotsSchema.safeParse(raw);
  if (!parsed.success) return {};
  const state: Record<string, SlotState[string]> = {};
  for (const [key, entry] of Object.entries(parsed.data.slots)) {
    if (
      (entry.source === 'customer' || entry.source === 'inferred') &&
      (typeof entry.value === 'string' || typeof entry.value === 'number')
    ) {
      state[key] = { value: entry.value, source: entry.source };
    }
  }
  return state;
}
