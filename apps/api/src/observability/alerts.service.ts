import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { monthlyLlmBudgetNano, openPlanLimits } from '../access/plan-limits.js';
import { agentModePolicyFrom } from '../agent/agent-mode.js';
import { monthStart } from '../agent/llm-budget-ledger.js';
import type { AppEnvironment } from '../config/environment.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { systemHealth } from '../health/system-health.js';
import type { ScheduledScan } from '../handover/handover-runtime.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { PrivilegedDatabase } from '../persistence/privileged-database.js';
import { runWithTenant } from '../persistence/tenant-context.js';

export const OPERATOR_ALERT_EVENT = 'alert.operator';

export type OperatorAlert =
  | {
      readonly kind: 'BUDGET_NEAR_LIMIT';
      readonly percent: number;
      readonly month: string;
    }
  | { readonly kind: 'CRM_SYNC_FAILURES'; readonly count: number }
  /** ADR 047 amendment "reminder": queued by the subscription scan. */
  | {
      readonly kind: 'SUBSCRIPTION_ENDING';
      readonly periodEnd: string;
      readonly daysLeft: number;
    }
  /** ADR 068 amendment: a task's time came (text is read from the row). */
  | { readonly kind: 'TASK_DUE'; readonly taskId: string }
  /** ADR 080: queued by the lead limit scan at 80 % and 100 %. */
  | {
      readonly kind: 'LEAD_LIMIT';
      readonly percent: number;
      readonly count: number;
      readonly limit: number;
      readonly month: string;
    }
  /** ADR 106: a health check of one family is FAIL (code is a machine code). */
  | {
      readonly kind: 'HEALTH_FAIL';
      readonly family: string;
      readonly check: string;
      readonly code: string;
    };

/** ADR 106: families that alert; handover and cost stay on the page. */
const ALERT_FAMILIES = new Set(['channel', 'ai', 'knowledge', 'learning']);
const HOUR_MS = 3_600_000;
/** Health checks cost ~15 queries per tenant; alerts are daily, so every 10 minutes is enough. */
const HEALTH_SCAN_MS = 10 * 60_000;

/**
 * In-process alerts (Phase 7.3, ADR 030). Off unless ALERTS_ENABLED=true.
 *
 * Per tenant, through the tenant's Telegram operator group (outbox event
 * `alert.operator`, so delivery retries like the digest):
 * - the month-to-date LLM spend reached ALERT_BUDGET_PERCENT of
 *   the tenant's monthly AI budget (the plan's, else
 *   LLM_TENANT_MONTHLY_BUDGET_USD; once per tenant and UTC month);
 * - at least ALERT_CRM_FAILURES_PER_HOUR leads failed CRM sync in the last
 *   hour (once per tenant and UTC hour).
 * The outbox idempotency key makes repeated or concurrent scans harmless.
 *
 * Platform-wide, as `alert.*` log lines for the host to collect (they are
 * not one tenant's business): outbox events waiting longer than
 * ALERT_OUTBOX_BACKLOG_MINUTES, and at least ALERT_FAILED_TURNS_PER_HOUR
 * failed agent turns in the last hour. Each is logged at most once per
 * UTC hour by this process.
 */
@Injectable()
export class AlertsService implements ScheduledScan {
  private readonly logger = new Logger(AlertsService.name);
  private readonly logged = new Set<string>();
  /** shortcut: in-memory, per process; a restart may log a FAIL again, move to Redis if that matters. */
  private readonly healthLogged = new Map<string, number>();
  private lastHealthScan = Number.NEGATIVE_INFINITY;

  /** RLS plan S7: finds due work of every tenant; the work runs per tenant. */
  private readonly crossTenant: PrismaClient;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
    // Optional only so specs can build it by hand; Nest always provides it.
    @Optional() privileged?: PrivilegedDatabase,
  ) {
    this.crossTenant = privileged?.db ?? prisma;
  }

  async scanDue(now: Date): Promise<number> {
    if (this.config.get('ALERTS_ENABLED', { infer: true }) !== true) return 0;
    let queued = 0;
    const healthDue = now.getTime() - this.lastHealthScan >= HEALTH_SCAN_MS;
    const tenants = await this.crossTenant.channelAccount.findMany({
      where: {
        operatorChatId: { not: null },
        status: 'ACTIVE',
        tenant: { status: 'ACTIVE' },
      },
      distinct: ['tenantId'],
      select: { tenantId: true },
    });
    for (const { tenantId } of tenants) {
      queued += await runWithTenant(tenantId, async () => {
        return (
          (await this.budget(tenantId, now)) +
          (await this.crmFailures(tenantId, now)) +
          (healthDue ? await this.healthFailures(tenantId, now) : 0)
        );
      });
    }
    if (healthDue) this.lastHealthScan = now.getTime(); // only after a scan that ran
    await this.platform(now);
    return queued;
  }

  private async budget(tenantId: string, now: Date): Promise<number> {
    const cap = monthlyLlmBudgetNano(
      await openPlanLimits(this.prisma, tenantId),
      this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', { infer: true }),
    );
    if (cap === undefined) return 0;
    const capNano = BigInt(cap);
    if (capNano <= 0n) return 0;
    const start = monthStart(now);
    const spent = await this.prisma.llmUsageRecord.aggregate({
      where: { tenantId, createdAt: { gte: start, lte: now } },
      _sum: { costNano: true },
    });
    const spentNano = spent._sum.costNano ?? 0n;
    const threshold = BigInt(
      this.config.get('ALERT_BUDGET_PERCENT', { infer: true }),
    );
    if (spentNano * 100n < capNano * threshold) return 0;
    const month = start.toISOString().slice(0, 7);
    const percent = Number((spentNano * 100n) / capNano);
    return this.queue(tenantId, `alert:budget:${tenantId}:${month}`, {
      kind: 'BUDGET_NEAR_LIMIT',
      percent,
      month,
    });
  }

  private async crmFailures(tenantId: string, now: Date): Promise<number> {
    const count = await this.prisma.lead.count({
      where: {
        tenantId,
        archivedAt: null,
        crmSyncStatus: 'FAILED',
        updatedAt: { gt: new Date(now.getTime() - HOUR_MS), lte: now },
      },
    });
    if (count < this.config.get('ALERT_CRM_FAILURES_PER_HOUR', { infer: true }))
      return 0;
    return this.queue(tenantId, `alert:crm:${tenantId}:${hourKey(now)}`, {
      kind: 'CRM_SYNC_FAILURES',
      count,
    });
  }

  /** ADR 106: one alert per tenant, check and UTC day; one tenant's error never stops the scan. */
  private async healthFailures(tenantId: string, now: Date): Promise<number> {
    let queued = 0;
    try {
      const { checks } = await systemHealth(this.prisma, tenantId, now, {
        policy: agentModePolicyFrom(this.config),
        serverBudgetUsd: this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', {
          infer: true,
        }),
      });
      for (const c of checks) {
        const family = c.key.split(':')[0] ?? c.key;
        if (c.status !== 'FAIL' || !ALERT_FAMILIES.has(family)) continue;
        this.logHealthFail(tenantId, c.key, c.code, now);
        queued += await this.queue(
          tenantId,
          `alert:health:${tenantId}:${c.key}:${now.toISOString().slice(0, 10)}`,
          { kind: 'HEALTH_FAIL', family, check: c.key, code: c.code },
        );
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'alert.health_scan_failed',
          tenantId,
          error: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
    return queued;
  }

  private logHealthFail(
    tenantId: string,
    check: string,
    code: string,
    now: Date,
  ): void {
    const key = `${tenantId}:${check}`;
    const last = this.healthLogged.get(key);
    if (last !== undefined && now.getTime() - last < HOUR_MS) return;
    if (this.healthLogged.size > 5_000) this.healthLogged.clear();
    this.healthLogged.set(key, now.getTime());
    this.logger.error(
      JSON.stringify({ event: 'alert.health_fail', tenantId, check, code }),
    );
  }

  private async queue(
    tenantId: string,
    idempotencyKey: string,
    alert: OperatorAlert,
  ): Promise<number> {
    const created = await this.prisma.outboxEvent.createMany({
      data: [
        {
          tenantId,
          type: OPERATOR_ALERT_EVENT,
          aggregateType: 'tenant',
          aggregateId: tenantId,
          idempotencyKey,
          payload: alert satisfies Prisma.InputJsonObject,
        },
      ],
      skipDuplicates: true,
    });
    return created.count;
  }

  private async platform(now: Date): Promise<void> {
    const hour = hourKey(now);
    const backlogMinutes = this.config.get('ALERT_OUTBOX_BACKLOG_MINUTES', {
      infer: true,
    });
    const waiting = await this.crossTenant.outboxEvent.aggregate({
      where: {
        status: 'PENDING',
        availableAt: { lte: new Date(now.getTime() - backlogMinutes * 60_000) },
      },
      _count: { _all: true },
      _min: { availableAt: true },
    });
    if (waiting._count._all > 0)
      this.once(`backlog:${hour}`, 'warn', {
        event: 'alert.outbox_backlog',
        waiting: waiting._count._all,
        oldestMinutes: Math.floor(
          (now.getTime() - (waiting._min.availableAt ?? now).getTime()) /
            60_000,
        ),
      });

    const failed = await this.crossTenant.agentTurn.count({
      where: {
        status: 'FAILED',
        completedAt: { gt: new Date(now.getTime() - HOUR_MS), lte: now },
      },
    });
    if (
      failed >= this.config.get('ALERT_FAILED_TURNS_PER_HOUR', { infer: true })
    )
      this.once(`failed-turns:${hour}`, 'error', {
        event: 'alert.failed_turns',
        failedLastHour: failed,
      });
  }

  private once(
    key: string,
    level: 'warn' | 'error',
    record: Record<string, string | number>,
  ): void {
    if (this.logged.has(key)) return;
    if (this.logged.size > 1_000) this.logged.clear();
    this.logged.add(key);
    this.logger[level](JSON.stringify(record));
  }
}

/** UTC hour, e.g. 2026-10-28T10. */
function hourKey(now: Date): string {
  return now.toISOString().slice(0, 13);
}
