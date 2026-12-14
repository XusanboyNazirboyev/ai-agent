import type { DomainPack } from '@agentcore/shared';
import type { CrmConnector } from '../../connectors/interfaces/crm-connector.js';
import { MockConnector } from '../../connectors/mock/mock-connector.js';
import { salesFixtures, type SalesFixturePack } from './sales-fixtures.js';
import { allFixtures } from '../../connectors/mock/mock-fixtures.js';
import { INITIAL_LOCALE_PACKS } from '../../locales/locale-packs.js';
import { EDUCATION_PACK } from '../../packs/education/education.pack.js';
import { TurnBudget, type BudgetLimits } from '../../core/llm/budget.js';
import type { LlmProvider } from '../../core/llm/llm-provider.js';
import type { KnowledgeSearch } from '../../core/knowledge/passage.js';
import { MeteredLlm, type LlmUsageEntry } from '../../core/llm/metered-llm.js';
import { usdToNano } from '../../core/llm/pricing.js';
import {
  DEFAULT_PRICING_VERSION,
  PRICING_CATALOG,
} from '../../llm/pricing-catalog.js';
import {
  LocaleRegistry,
  type LocaleId,
} from '../../core/locales/locale-pack.js';
import {
  runAgentTurn,
  type AgentTurnInput,
  type AgentTurnResult,
} from '../../core/agent/agent-turn.js';

/** Test-only wiring of the agent core with fictional data. */

export const TEST_LIMITS: BudgetLimits = {
  maxTurnCostNano: usdToNano('0.02'),
  maxConversationCostNano: usdToNano('0.25'),
  maxCallsPerTurn: 6,
  maxToolRoundsPerTurn: 3,
  maxToolCallsPerTurn: 6,
  maxOutputTokensPerCall: 1_024,
  maxInputBytesPerCall: 48_000,
};

export const LOCALES = new LocaleRegistry(INITIAL_LOCALE_PACKS);

export function educationConnector(
  overrides: Partial<ConstructorParameters<typeof MockConnector>[1]> = {},
): MockConnector {
  return new MockConnector(
    { tenantId: 'tenant-eval', connectorKey: 'mock' },
    {
      sourceSystem: 'mock-education',
      items: allFixtures('mock-education'),
      ...overrides,
    },
  );
}

/** The fictional tourism catalog (second-domain conformance example). */
/** The fictional general shop and service catalog (ADR 087). */
export function generalConnector(
  overrides: Partial<ConstructorParameters<typeof MockConnector>[1]> = {},
): MockConnector {
  return new MockConnector(
    { tenantId: 'tenant-eval', connectorKey: 'mock' },
    {
      sourceSystem: 'mock-general',
      items: allFixtures('mock-general'),
      ...overrides,
    },
  );
}

/** A sales pack's fictional catalog (`mock-<pack key>`). */
export function salesConnector(
  packKey: string,
  overrides: Partial<ConstructorParameters<typeof MockConnector>[1]> = {},
): MockConnector {
  const sourceSystem = `mock-${packKey}`;
  return new MockConnector(
    { tenantId: 'tenant-eval', connectorKey: 'mock' },
    {
      sourceSystem,
      items: salesFixtures(packKey as SalesFixturePack),
      ...overrides,
    },
  );
}

export function tourismConnector(
  overrides: Partial<ConstructorParameters<typeof MockConnector>[1]> = {},
): MockConnector {
  return new MockConnector(
    { tenantId: 'tenant-eval', connectorKey: 'mock' },
    {
      sourceSystem: 'mock-tourism',
      items: allFixtures('mock-tourism'),
      ...overrides,
    },
  );
}

export interface TurnRun {
  readonly result: AgentTurnResult;
  readonly usage: readonly LlmUsageEntry[];
  readonly budget: TurnBudget;
}

export async function runTurn(options: {
  provider: LlmProvider;
  text: string;
  connector?: CrmConnector | null;
  pack?: DomainPack;
  limits?: Partial<BudgetLimits>;
  conversationSpentNano?: number;
  /** Spend already counted against `limits.tenantMonthlyBudgetNano`. */
  tenantMonthSpentNano?: number;
  /** Tokens already counted against `limits.maxConversationTokens`. */
  conversationTokensUsed?: number;
  /** Pricing snapshot for the provider's models (default: Anthropic). */
  pricingVersion?: string;
  input?: Partial<AgentTurnInput>;
  now?: Date;
  knowledge?: KnowledgeSearch;
  /** Default 200 ms; a live search over the network needs more. */
  toolTimeoutMs?: number;
  /** Locale packs (default: all); mutation tests replace them. */
  locales?: LocaleRegistry;
  /** Monotonic clock for stage timings (default performance.now). */
  clock?: () => number;
  /** Tenant and conversation of the turn (default: fictional ids). A connector that
   * reads a real tenant's data stamps facts with that tenant, so the turn must run in it. */
  scope?: { tenantId: string; conversationId: string };
}): Promise<TurnRun> {
  const scope = options.scope ?? {
    tenantId: 'tenant-eval',
    conversationId: 'conversation-eval',
  };
  const usage: LlmUsageEntry[] = [];
  const budget = new TurnBudget(
    { ...TEST_LIMITS, ...options.limits },
    {
      conversationSpentNano: options.conversationSpentNano ?? 0,
      tenantMonthSpentNano: options.tenantMonthSpentNano ?? 0,
      conversationTokensUsed: options.conversationTokensUsed ?? 0,
    },
  );
  const llm = new MeteredLlm(
    options.provider,
    PRICING_CATALOG.snapshot(options.pricingVersion ?? DEFAULT_PRICING_VERSION),
    budget,
    { record: async (entry): Promise<void> => void usage.push(entry) },
    {
      tenantId: scope.tenantId,
      conversationId: scope.conversationId,
      turnKey: 'turn-1',
    },
  );
  const now = options.now ?? new Date('2026-10-23T10:00:00Z');
  const result = await runAgentTurn(
    {
      turnKey: 'turn-1',
      customerText: options.text,
      history: [],
      slots: {},
      supportedLocales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'] satisfies LocaleId[],
      defaultLocale: 'uz-Latn',
      timeZone: 'Asia/Tashkent',
      ...options.input,
    },
    {
      pack: options.pack ?? EDUCATION_PACK,
      locales: options.locales ?? LOCALES,
      connector:
        options.connector === null
          ? undefined
          : (options.connector ?? educationConnector()),
      llm,
      ...(options.knowledge ? { knowledge: options.knowledge } : {}),
      scope,
      toolTimeoutMs: options.toolTimeoutMs ?? 200,
      maxOutputTokens: { extract: 600, respond: 900 },
      now: () => now,
      ...(options.clock ? { clock: options.clock } : {}),
    },
  );
  return { result, usage, budget };
}

/** A schema-valid extraction with the given slots and intent (any pack). */
export function extraction(
  slots: Record<string, string | null>,
  intent = 'search',
  language = 'uz',
  script = 'Latn',
  pack: DomainPack = EDUCATION_PACK,
): { kind: 'structured'; value: unknown } {
  const all = Object.fromEntries(pack.slots.map((slot) => [slot.key, null]));
  return {
    kind: 'structured',
    value: { language, script, intent, slots: { ...all, ...slots } },
  };
}
