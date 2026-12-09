import { Controller, Get, Logger, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { agentModePolicyFrom } from '../agent/agent-mode.js';
import type { AppEnvironment } from '../config/environment.js';
import { systemHealth } from '../health/system-health.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { PrivilegedDatabase } from '../persistence/privileged-database.js';
import { runWithTenant } from '../persistence/tenant-context.js';
import { parseBody } from './platform-http.js';
import { PlatformSessionGuard } from './platform-session.guard.js';

const FAMILIES = [
  'channel',
  'ai',
  'knowledge',
  'handover',
  'cost',
  'learning',
] as const;
type Status = 'OK' | 'WARN' | 'FAIL' | 'IDLE';
const RANK: Record<Status, number> = { IDLE: 0, OK: 1, WARN: 2, FAIL: 3 };
const Query_ = z.strictObject({ tenantId: z.string().uuid().optional() });
/** shortcut: first N tenants, checked one by one; page or queue the sweep past this. */
const TENANT_CAP = 200;

export interface PlatformHealthTenant {
  tenantId: string;
  name: string;
  slug: string;
  families: Record<string, { status: Status; codes: string[] } | null>;
  error?: true;
}

/**
 * ADR 106: worst status per check family for every active tenant. Tenants
 * are listed on the privileged connection; each one's checks then run under
 * its own tenant context, as the alert scan does. Facts only.
 */
@Controller('api/v1/platform/health')
@UseGuards(PlatformSessionGuard)
export class PlatformHealthController {
  private readonly logger = new Logger(PlatformHealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly privileged: PrivilegedDatabase,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  @Get()
  async list(@Query() raw: unknown): Promise<{
    generatedAt: string;
    tenants: PlatformHealthTenant[];
  }> {
    const { tenantId } = parseBody(Query_, raw);
    const now = new Date();
    const rows = await this.privileged.db.tenant.findMany({
      where: { status: 'ACTIVE', ...(tenantId ? { id: tenantId } : {}) },
      orderBy: { createdAt: 'asc' },
      take: TENANT_CAP,
      select: { id: true, name: true, slug: true },
    });
    const deps = {
      policy: agentModePolicyFrom(this.config),
      serverBudgetUsd: this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', {
        infer: true,
      }),
    };
    const tenants: PlatformHealthTenant[] = [];
    for (const row of rows) {
      const entry: PlatformHealthTenant = {
        tenantId: row.id,
        name: row.name,
        slug: row.slug,
        families: Object.fromEntries(FAMILIES.map((f) => [f, null])),
      };
      try {
        const { checks } = await runWithTenant(row.id, () =>
          systemHealth(this.prisma, row.id, now, deps),
        );
        for (const c of checks) {
          const family = c.key.split(':')[0] ?? c.key;
          if (!(family in entry.families)) continue;
          const cur = entry.families[family];
          if (!cur || RANK[c.status] > RANK[cur.status])
            entry.families[family] = { status: c.status, codes: [c.code] };
          else if (
            RANK[c.status] === RANK[cur.status] &&
            !cur.codes.includes(c.code)
          )
            cur.codes.push(c.code);
        }
      } catch (error) {
        entry.error = true; // one tenant's failure never hides the others
        this.logger.warn(
          JSON.stringify({
            event: 'platform.health_failed',
            tenantId: row.id,
            error: error instanceof Error ? error.name : 'unknown',
          }),
        );
      }
      tenants.push(entry);
    }
    return { generatedAt: now.toISOString(), tenants };
  }
}
