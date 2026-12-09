import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SystemHealthSchema, type SystemHealth } from '@agentcore/shared';
import type { AppEnvironment } from '../config/environment.js';
import { systemHealth } from '../health/system-health.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { policyFrom } from './channel-summary.js';
import { SessionGuard, type InboxRequest } from './session.guard.js';

/**
 * ADR 106: the tenant's own health checks; every role may read, nothing
 * changes. Spend is analytics-grade (AnalyticsController is OWNER/ADMIN):
 * other roles get the checks without the cost check.
 */
@Controller('api/v1/system-health')
@UseGuards(SessionGuard)
export class SystemHealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  @Get()
  async get(@Req() request: InboxRequest): Promise<SystemHealth> {
    const principal = request.principal!;
    const result = await systemHealth(
      this.prisma,
      principal.tenantId,
      new Date(),
      {
        policy: policyFrom(this.config),
        serverBudgetUsd: this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', {
          infer: true,
        }),
      },
    );
    const manager = principal.role === 'OWNER' || principal.role === 'ADMIN';
    return SystemHealthSchema.parse(
      manager
        ? result
        : { ...result, checks: result.checks.filter((c) => c.key !== 'cost') },
    );
  }
}
