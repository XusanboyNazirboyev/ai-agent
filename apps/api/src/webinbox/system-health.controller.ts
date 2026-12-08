import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SystemHealthSchema, type SystemHealth } from '@agentcore/shared';
import type { AppEnvironment } from '../config/environment.js';
import { systemHealth } from '../health/system-health.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { policyFrom } from './channel-summary.js';
import { SessionGuard, type InboxRequest } from './session.guard.js';

/** ADR 106: the tenant's own health checks; every role may read, nothing changes. */
@Controller('api/v1/system-health')
@UseGuards(SessionGuard)
export class SystemHealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  @Get()
  async get(@Req() request: InboxRequest): Promise<SystemHealth> {
    const result = await systemHealth(
      this.prisma,
      request.principal!.tenantId,
      new Date(),
      {
        policy: policyFrom(this.config),
        serverBudgetUsd: this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', {
          infer: true,
        }),
      },
    );
    return SystemHealthSchema.parse(result);
  }
}
