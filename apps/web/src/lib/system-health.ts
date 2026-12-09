/** Mirrors `SystemHealthSchema` in `@agentcore/shared` (the web app does not import it). */
export interface HealthCheck {
  key: string;
  status: 'OK' | 'WARN' | 'FAIL' | 'IDLE';
  code: string;
  facts: Record<string, number | string | null>;
}
export interface SystemHealth {
  generatedAt: string;
  checks: HealthCheck[];
}

/** One tenant of GET /api/v1/platform/health. */
export interface PlatformHealthTenant {
  tenantId: string;
  name: string;
  slug: string;
  families: Record<
    string,
    { status: HealthCheck['status']; codes: string[] } | null
  >;
  error?: true;
}
export type HealthFamily =
  'channel' | 'ai' | 'knowledge' | 'handover' | 'cost' | 'learning';

/** ADR 106: every code the API can return per check family (a test reads the API source). */
export const HEALTH_CODES: Record<HealthFamily, readonly string[]> = {
  channel: [
    'OK',
    'BOT_HELD',
    'SEND_FAILING',
    'INBOUND_ERRORS',
    'NO_RECENT_MESSAGES',
  ],
  ai: ['OK', 'NO_TURNS', 'AI_FAILING', 'AI_ERRORS'],
  knowledge: [
    'OK',
    'NO_DOCUMENTS',
    'NO_SEARCHES',
    'SEARCH_UNAVAILABLE',
    'MOSTLY_NOT_FOUND',
  ],
  handover: ['OK', 'NO_TURNS', 'MANY_HANDOVERS'],
  cost: ['OK', 'NO_BUDGET', 'BUDGET_NEAR', 'BUDGET_EXCEEDED'],
  learning: [
    'OK',
    'QUEUED',
    'RUNNING',
    'DONE',
    'STALLED',
    'ERROR',
    'NOT_FOUND',
    'NO_CONSENT',
    'DATA_PROTECTION',
    'NOT_CONFIGURED',
    'LLM_UNAVAILABLE',
    'META_rate_limited',
    'META_temporary',
    'META_token',
    'META_permission',
    'META_rejected',
    'NO_CONVERSATIONS',
    'NO_STAFF_ANSWERS',
    'NO_REPEATED_QUESTIONS',
    'UNKNOWN_REASON',
  ],
};

export const FAMILIES = Object.keys(HEALTH_CODES) as HealthFamily[];

export function familyOf(key: string): HealthFamily | undefined {
  const family = key.split(':')[0];
  return FAMILIES.find((f) => f === family);
}

/** `health.c.<family>.<code>`; a code this web build does not know falls back to the family's generic text. */
export function codeKey(family: HealthFamily, code: string): string {
  return HEALTH_CODES[family].includes(code)
    ? `health.c.${family}.${code}`
    : `health.c.${family}.${family === 'learning' ? 'ERROR' : 'OK'}`;
}

export type FactKind = 'count' | 'time' | 'usd';

/** The facts shown per family, in order. Null values are skipped. */
export const FACTS: Record<HealthFamily, readonly [string, FactKind][]> = {
  channel: [
    ['lastInboundAt', 'time'],
    ['lastSentAt', 'time'],
    ['failedInbound24h', 'count'],
    ['failedOutbound24h', 'count'],
  ],
  ai: [
    ['turns24h', 'count'],
    ['failed24h', 'count'],
    ['lastGoodTurnAt', 'time'],
  ],
  knowledge: [
    ['readyDocuments', 'count'],
    ['searches24h', 'count'],
    ['unavailable24h', 'count'],
    ['notFound24h', 'count'],
  ],
  handover: [
    ['turns7d', 'count'],
    ['handovers7d', 'count'],
  ],
  cost: [
    ['monthSpentNano', 'usd'],
    ['monthBudgetNano', 'usd'],
    ['costPerConversation7dNano', 'usd'],
    ['conversations7d', 'count'],
  ],
  learning: [
    ['startedAt', 'time'],
    ['finishedAt', 'time'],
    ['conversations', 'count'],
    ['pairs', 'count'],
    ['suggestions', 'count'],
  ],
};

/** Nano-dollars (the API's unit for LLM cost) as dollars. */
export const nanoToUsd = (nano: number): number => nano / 1e9;

const RANK = { FAIL: 0, WARN: 1, OK: 2, IDLE: 3 } as const;

/** Problems first, then the order the API gave. */
export function sortChecks(checks: readonly HealthCheck[]): HealthCheck[] {
  return checks
    .map((check, index) => ({ check, index }))
    .sort(
      (a, b) =>
        RANK[a.check.status] - RANK[b.check.status] || a.index - b.index,
    )
    .map((x) => x.check);
}
