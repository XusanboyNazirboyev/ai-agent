import type { HealthCheck } from '@agentcore/shared';
import {
  effectiveAgentModeWithReason,
  type AgentModePolicy,
  type AgentModeValue,
} from '../agent/agent-mode.js';
import { monthStart } from '../agent/llm-budget-ledger.js';
import { monthlyLlmBudgetNano, openPlanLimits } from '../access/plan-limits.js';
import { DOMAIN_PACKS } from '../packs/registry.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import type { ScanRecord } from '../learning/learning-state.js';

/** ADR 106: every number that turns a fact into a status, in one place. */
export const HEALTH_THRESHOLDS = {
  hourMs: 3_600_000,
  dayMs: 86_400_000,
  /** A channel with no inbound message for this long is IDLE. */
  channelIdleDays: 7,
  /** Outbound FAILED rows in 24 h that, with nothing sent since, make a channel FAIL. */
  sendFailures: 3,
  /** Fewer turns than this never reach a percentage verdict. */
  minSample: 4,
  aiFailShare: 0.5,
  aiWarnShare: 0.1,
  aiFailLastTurns: 3,
  knowledgeUnavailableFailShare: 0.5,
  knowledgeNotFoundWarnShare: 0.6,
  handoverWarnShare: 0.5,
  budgetWarnShare: 0.8,
  budgetFailShare: 1,
  scanStalledMinutes: 30,
  /** A turn that ended in one of these handovers counts as an AI failure. */
  aiFailureHandovers: [
    'LLM_UNAVAILABLE',
    'BUDGET_EXCEEDED',
  ] as readonly string[],
} as const;

export type { HealthCheck };
export interface SystemHealthResult {
  generatedAt: string;
  checks: HealthCheck[];
}
export interface SystemHealthDeps {
  policy: AgentModePolicy;
  /** `LLM_TENANT_MONTHLY_BUDGET_USD`, used when the plan sets no budget. */
  serverBudgetUsd?: string | undefined;
}

type Facts = HealthCheck['facts'];
const iso = (date: Date | null | undefined): string | null =>
  date ? date.toISOString() : null;
const check = (
  key: string,
  status: HealthCheck['status'],
  code: string,
  facts: Facts,
): HealthCheck => ({ key, status, code, facts });

// ---------------------------------------------------------------- pure rules

export interface ChannelFacts {
  now: Date;
  lastInboundAt: Date | null;
  failedInbound24h: number;
  lastSentAt: Date | null;
  failedOutbound24h: number;
  firstFailedAt: Date | null;
  held: boolean;
}

export function channelStatus(f: ChannelFacts): {
  status: HealthCheck['status'];
  code: string;
} {
  const t = HEALTH_THRESHOLDS;
  if (f.held) return { status: 'FAIL', code: 'BOT_HELD' };
  if (
    f.failedOutbound24h >= t.sendFailures &&
    (!f.lastSentAt || !f.firstFailedAt || f.lastSentAt < f.firstFailedAt)
  )
    return { status: 'FAIL', code: 'SEND_FAILING' };
  if (f.failedInbound24h > 0) return { status: 'WARN', code: 'INBOUND_ERRORS' };
  if (
    !f.lastInboundAt ||
    f.now.getTime() - f.lastInboundAt.getTime() > t.channelIdleDays * t.dayMs
  )
    return { status: 'IDLE', code: 'NO_RECENT_MESSAGES' };
  return { status: 'OK', code: 'OK' };
}

export interface AiTurn {
  failed: boolean;
}
/** `turns` newest first. */
export function aiStatus(turns: readonly AiTurn[]): {
  status: HealthCheck['status'];
  code: string;
} {
  const t = HEALTH_THRESHOLDS;
  if (turns.length === 0) return { status: 'IDLE', code: 'NO_TURNS' };
  const failed = turns.filter((x) => x.failed).length;
  const share = failed / turns.length;
  if (
    (turns.length >= t.aiFailLastTurns &&
      turns.slice(0, t.aiFailLastTurns).every((x) => x.failed)) ||
    (turns.length >= t.minSample && share >= t.aiFailShare)
  )
    return { status: 'FAIL', code: 'AI_FAILING' };
  if (share >= t.aiWarnShare) return { status: 'WARN', code: 'AI_ERRORS' };
  return { status: 'OK', code: 'OK' };
}

export interface KnowledgeFacts {
  readyDocuments: number;
  searches: number;
  unavailable: number;
  notFound: number;
}
export function knowledgeStatus(f: KnowledgeFacts): {
  status: HealthCheck['status'];
  code: string;
} {
  const t = HEALTH_THRESHOLDS;
  if (f.readyDocuments === 0) return { status: 'FAIL', code: 'NO_DOCUMENTS' };
  if (f.searches === 0) return { status: 'IDLE', code: 'NO_SEARCHES' };
  if (
    f.searches >= t.minSample &&
    f.unavailable / f.searches >= t.knowledgeUnavailableFailShare
  )
    return { status: 'FAIL', code: 'SEARCH_UNAVAILABLE' };
  if (
    f.searches >= t.minSample &&
    f.notFound / f.searches >= t.knowledgeNotFoundWarnShare
  )
    return { status: 'WARN', code: 'MOSTLY_NOT_FOUND' };
  return { status: 'OK', code: 'OK' };
}

export function handoverStatus(
  turns: number,
  handovers: number,
): { status: HealthCheck['status']; code: string } {
  const t = HEALTH_THRESHOLDS;
  if (turns === 0) return { status: 'IDLE', code: 'NO_TURNS' };
  if (turns >= t.minSample && handovers / turns > t.handoverWarnShare)
    return { status: 'WARN', code: 'MANY_HANDOVERS' };
  return { status: 'OK', code: 'OK' };
}

export function costStatus(
  spentNano: number,
  budgetNano: number | undefined,
): { status: HealthCheck['status']; code: string } {
  const t = HEALTH_THRESHOLDS;
  if (!budgetNano || budgetNano <= 0)
    return { status: 'OK', code: 'NO_BUDGET' };
  const share = spentNano / budgetNano;
  if (share >= t.budgetFailShare)
    return { status: 'FAIL', code: 'BUDGET_EXCEEDED' };
  if (share >= t.budgetWarnShare)
    return { status: 'WARN', code: 'BUDGET_NEAR' };
  return { status: 'OK', code: 'OK' };
}

export function learningStatus(
  scan: ScanRecord,
  now: Date,
): { status: HealthCheck['status']; code: string } {
  const t = HEALTH_THRESHOLDS;
  if (scan.status === 'FAILED')
    return { status: 'FAIL', code: scan.error ?? 'ERROR' };
  if (scan.status === 'QUEUED' || scan.status === 'RUNNING') {
    const since = Date.parse(scan.startedAt ?? scan.requestedAt ?? '');
    return Number.isFinite(since) &&
      now.getTime() - since > t.scanStalledMinutes * 60_000
      ? { status: 'FAIL', code: 'STALLED' }
      : { status: 'OK', code: scan.status };
  }
  if ((scan.suggestions ?? 0) > 0) return { status: 'OK', code: 'DONE' };
  if (scan.conversations === 0)
    return { status: 'OK', code: 'NO_CONVERSATIONS' };
  if (scan.pairs === undefined) return { status: 'OK', code: 'UNKNOWN_REASON' };
  return {
    status: 'OK',
    code: scan.pairs === 0 ? 'NO_STAFF_ANSWERS' : 'NO_REPEATED_QUESTIONS',
  };
}

// -------------------------------------------------------------------- loader

interface ToolCall {
  name?: unknown;
  status?: unknown;
  outcome?: unknown;
}

export async function systemHealth(
  prisma: PrismaService,
  tenantId: string,
  now: Date,
  deps: SystemHealthDeps,
): Promise<SystemHealthResult> {
  const t = HEALTH_THRESHOLDS;
  const day = new Date(now.getTime() - t.dayMs);
  const week = new Date(now.getTime() - 7 * t.dayMs);
  const checks: HealthCheck[] = [];

  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { packKey: true, packVersion: true, config: true },
  });
  const accounts = await prisma.channelAccount.findMany({
    where: { tenantId, status: 'ACTIVE' },
    select: {
      id: true,
      channelType: true,
      agentMode: true,
      isTestAccount: true,
      operatorChatId: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  // channel:<accountId>
  for (const account of accounts) {
    const own = { tenantId, channelAccountId: account.id };
    const [lastIn, failedIn, lastSent, failedOut] = await Promise.all([
      prisma.inboundEvent.aggregate({
        where: own,
        _max: { receivedAt: true },
      }),
      prisma.inboundEvent.count({
        where: { ...own, status: 'FAILED', receivedAt: { gte: day } },
      }),
      prisma.message.aggregate({
        where: { ...own, direction: 'OUTBOUND', deliveryState: 'SENT' },
        _max: { createdAt: true },
      }),
      prisma.message.aggregate({
        where: {
          ...own,
          direction: 'OUTBOUND',
          deliveryState: 'FAILED',
          createdAt: { gte: day },
        },
        _count: { _all: true },
        _min: { createdAt: true },
      }),
    ]);
    const effective = effectiveAgentModeWithReason(
      account.agentMode as AgentModeValue,
      deps.policy,
      account,
    );
    const facts: ChannelFacts = {
      now,
      lastInboundAt: lastIn._max.receivedAt,
      failedInbound24h: failedIn,
      lastSentAt: lastSent._max.createdAt,
      failedOutbound24h: failedOut._count._all,
      firstFailedAt: failedOut._min.createdAt,
      held: account.agentMode === 'LIVE' && effective.mode === 'HOLD',
    };
    const verdict = channelStatus(facts);
    checks.push(
      check(`channel:${account.id}`, verdict.status, verdict.code, {
        channelType: account.channelType,
        agentMode: account.agentMode,
        effectiveMode: effective.mode,
        lastInboundAt: iso(facts.lastInboundAt),
        lastSentAt: iso(facts.lastSentAt),
        failedInbound24h: facts.failedInbound24h,
        failedOutbound24h: facts.failedOutbound24h,
      }),
    );
  }

  // ai + knowledge searches share the 24 h turns
  const turns = await prisma.agentTurn.findMany({
    where: {
      tenantId,
      createdAt: { gte: day },
      status: { in: ['COMMITTED', 'FAILED'] },
    },
    select: {
      status: true,
      handoverReason: true,
      createdAt: true,
      toolCalls: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  });
  const aiTurns = turns.map((turn) => ({
    failed:
      turn.status === 'FAILED' ||
      (turn.handoverReason !== null &&
        t.aiFailureHandovers.includes(turn.handoverReason)),
    at: turn.createdAt,
  }));
  const ai = aiStatus(aiTurns);
  checks.push(
    check('ai', ai.status, ai.code, {
      turns24h: aiTurns.length,
      failed24h: aiTurns.filter((x) => x.failed).length,
      lastGoodTurnAt: iso(aiTurns.find((x) => !x.failed)?.at),
    }),
  );

  // knowledge (only for packs that search it)
  const pack = DOMAIN_PACKS.get(`${tenant.packKey}@${tenant.packVersion}`);
  if (pack?.tools.includes('knowledge_search')) {
    const ready = await prisma.knowledgeDocument.count({
      where: { tenantId, status: 'ACTIVE' },
    });
    let searches = 0;
    let unavailable = 0;
    let notFound = 0;
    for (const turn of turns)
      if (Array.isArray(turn.toolCalls))
        for (const call of turn.toolCalls as ToolCall[]) {
          if (call?.name !== 'knowledge_search') continue;
          searches++;
          if (call.status === 'error' || call.outcome === 'UNAVAILABLE')
            unavailable++;
          else if (call.outcome === 'NOT_FOUND') notFound++;
        }
    const k = knowledgeStatus({
      readyDocuments: ready,
      searches,
      unavailable,
      notFound,
    });
    checks.push(
      check('knowledge', k.status, k.code, {
        readyDocuments: ready,
        searches24h: searches,
        unavailable24h: unavailable,
        notFound24h: notFound,
      }),
    );
  }

  // handover, 7 days
  const week7 = await prisma.agentTurn.groupBy({
    by: ['handoverReason'],
    where: { tenantId, createdAt: { gte: week }, status: 'COMMITTED' },
    _count: { _all: true },
  });
  const weekTurns = week7.reduce((sum, row) => sum + row._count._all, 0);
  const reasons = week7
    .filter((row) => row.handoverReason !== null)
    .sort((a, b) => b._count._all - a._count._all);
  const handovers = reasons.reduce((sum, row) => sum + row._count._all, 0);
  const h = handoverStatus(weekTurns, handovers);
  checks.push(
    check('handover', h.status, h.code, {
      turns7d: weekTurns,
      handovers7d: handovers,
      ...Object.fromEntries(
        reasons.slice(0, 3).flatMap((row, i) => [
          [`topReason${i + 1}`, row.handoverReason],
          [`topReason${i + 1}Count`, row._count._all],
        ]),
      ),
    }),
  );

  // cost
  const [plan, spent, weekCost, weekConversations] = await Promise.all([
    openPlanLimits(prisma, tenantId),
    prisma.llmUsageRecord.aggregate({
      where: { tenantId, createdAt: { gte: monthStart(now) } },
      _sum: { costNano: true },
    }),
    prisma.agentTurn.aggregate({
      where: { tenantId, createdAt: { gte: week }, status: 'COMMITTED' },
      _sum: { actualCostNano: true },
    }),
    prisma.agentTurn.groupBy({
      by: ['conversationId'],
      where: { tenantId, createdAt: { gte: week }, status: 'COMMITTED' },
    }),
  ]);
  const budget = monthlyLlmBudgetNano(plan, deps.serverBudgetUsd);
  const spentNano = Number(spent._sum.costNano ?? 0n);
  const perConversation =
    weekConversations.length > 0
      ? Math.round(
          Number(weekCost._sum.actualCostNano ?? 0n) / weekConversations.length,
        )
      : null;
  const c = costStatus(spentNano, budget);
  checks.push(
    check('cost', c.status, c.code, {
      monthSpentNano: spentNano,
      monthBudgetNano: budget ?? null,
      costPerConversation7dNano: perConversation,
      conversations7d: weekConversations.length,
    }),
  );

  // learning:<accountId>
  const stored = (
    tenant.config as {
      learning?: { scans?: Record<string, ScanRecord> };
    } | null
  )?.learning?.scans;
  for (const account of accounts) {
    const scan = stored?.[account.id];
    if (!scan) continue;
    const l = learningStatus(scan, now);
    checks.push(
      check(`learning:${account.id}`, l.status, l.code, {
        scanStatus: scan.status,
        startedAt: scan.startedAt ?? scan.requestedAt ?? null,
        finishedAt: scan.finishedAt ?? null,
        conversations: scan.conversations ?? null,
        pairs: scan.pairs ?? null,
        suggestions: scan.suggestions ?? null,
      }),
    );
  }

  return { generatedAt: now.toISOString(), checks };
}
