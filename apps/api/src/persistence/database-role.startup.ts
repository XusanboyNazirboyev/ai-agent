import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '../config/environment.js';
import { PrismaService } from './prisma.service.js';
import { runAsProbe } from './tenant-context.js';

export type DatabaseRole = { superuser: boolean; bypassRls: boolean };

/** True when row-level security does not apply to this role (ADR 050). */
export const bypassesRls = (role: DatabaseRole): boolean =>
  role.superuser || role.bypassRls;

/**
 * Tenant policies use ENABLE (not FORCE) row-level security, so they bind only
 * a role that is neither the table owner nor a superuser. When the API runs as
 * such a role, the database no longer backs up the application's tenantId
 * filters. This warns about it, and with REQUIRE_RLS_APP_ROLE=true refuses to
 * start (the deploy sets it, so a host missing `.env.api` fails loudly).
 */
@Injectable()
export class DatabaseRoleStartupCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(DatabaseRoleStartupCheck.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const required = this.config.get('REQUIRE_RLS_APP_ROLE', { infer: true });
    let role: DatabaseRole | undefined;
    try {
      // Reads no tenant data: runs under the probe tenant, so RLS_CONTEXT_MODE
      // warn/strict neither reports nor refuses it.
      const rows = await runAsProbe(
        () =>
          this.prisma.$queryRaw<
            { superuser: boolean; bypass: boolean }[]
          >`SELECT rolsuper AS superuser, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`,
      );
      if (rows[0])
        role = { superuser: rows[0].superuser, bypassRls: rows[0].bypass };
    } catch (error: unknown) {
      // Not being able to look must not take the API down.
      this.logger.warn(
        JSON.stringify({
          event: 'db.role_check_failed',
          error: error instanceof Error ? error.name : 'unknown',
        }),
      );
      return;
    }
    if (!role || !bypassesRls(role)) return;
    const detail = {
      event: 'db.role_bypasses_rls',
      ...role,
      note: 'tenant isolation rests on application filters only; connect the API as the app role (deploy/.env.api, ADR 050)',
    };
    if (required) {
      this.logger.error(JSON.stringify(detail));
      throw new Error(
        'REQUIRE_RLS_APP_ROLE=true but the API database role bypasses row-level security',
      );
    }
    this.logger.warn(JSON.stringify(detail));
  }
}
