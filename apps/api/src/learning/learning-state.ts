import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../persistence/prisma.service.js';

export type ScanStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
export interface ScanRecord {
  status: ScanStatus;
  requestedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  conversations?: number;
  /** Customer messages answered by staff that the scan collected (ADR 106); absent on older records. */
  pairs?: number;
  suggestions?: number;
  /** A short code, never provider or customer text. */
  error?: string;
}
interface LearningConfig {
  consentAt?: string;
  consentBy?: string;
  /** Weekly learning from conversations; on unless explicitly false. */
  weekly?: boolean;
  /** ADR 112: admins also get knowledge proposals in Telegram; off unless true. */
  notifyAdmins?: boolean;
  lastWeeklyAt?: string;
  scans?: Record<string, ScanRecord>;
}

/**
 * ADR 104: consent and last scan per channel account live in
 * `tenant.config.learning` (JSON, no migration).
 * shortcut: read-modify-write without a row lock; two writers at the same
 * instant can lose one status update. Move to a table if scans overlap.
 */
export class LearningState {
  constructor(private readonly prisma: PrismaService) {}

  private async read(tenantId: string): Promise<{
    config: Record<string, unknown>;
    learning: LearningConfig;
  }> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { config: true },
    });
    const config = (tenant.config as Record<string, unknown> | null) ?? {};
    return { config, learning: (config.learning as LearningConfig) ?? {} };
  }

  private async write(
    tenantId: string,
    change: (learning: LearningConfig) => LearningConfig,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const { config, learning } = await this.read(tenantId);
    await (tx ?? this.prisma).tenant.update({
      where: { id: tenantId },
      data: {
        config: {
          ...config,
          learning: change(learning),
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async consentAt(tenantId: string): Promise<string | undefined> {
    return (await this.read(tenantId)).learning.consentAt;
  }

  async grant(tenantId: string, operatorId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.write(
        tenantId,
        (l) => ({
          ...l,
          consentAt: l.consentAt ?? new Date().toISOString(),
          consentBy: l.consentBy ?? operatorId,
        }),
        tx,
      );
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorType: 'OPERATOR',
          actorId: operatorId,
          action: 'knowledge.learning_consent_granted',
          entityType: 'tenant',
          entityId: tenantId,
          safeInputSummary: {},
        },
      });
    });
  }

  async scans(tenantId: string): Promise<Record<string, ScanRecord>> {
    return (await this.read(tenantId)).learning.scans ?? {};
  }

  async setScan(
    tenantId: string,
    channelAccountId: string,
    record: ScanRecord,
  ): Promise<void> {
    await this.write(tenantId, (l) => ({
      ...l,
      scans: { ...l.scans, [channelAccountId]: record },
    }));
  }

  async weekly(tenantId: string): Promise<boolean> {
    return (await this.read(tenantId)).learning.weekly !== false;
  }

  async notifyAdmins(tenantId: string): Promise<boolean> {
    return (await this.read(tenantId)).learning.notifyAdmins === true;
  }

  /** One atomic jsonb update: it cannot overwrite a concurrent scan status write. */
  async setNotifyAdmins(
    tenantId: string,
    on: boolean,
    operatorId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "tenants" SET "config" = jsonb_set(COALESCE("config", '{}'::jsonb), '{learning}', COALESCE("config"->'learning', '{}'::jsonb) || jsonb_build_object('notifyAdmins', ${on}::boolean), true) WHERE "id" = ${tenantId}::uuid`;
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorType: 'OPERATOR',
          actorId: operatorId,
          action: 'knowledge.proposal_admins_changed',
          entityType: 'tenant',
          entityId: tenantId,
          safeInputSummary: { notifyAdmins: on },
        },
      });
    });
  }

  async lastWeeklyAt(tenantId: string): Promise<string | undefined> {
    return (await this.read(tenantId)).learning.lastWeeklyAt;
  }

  async markWeekly(tenantId: string, at: Date): Promise<void> {
    await this.write(tenantId, (l) => ({
      ...l,
      lastWeeklyAt: at.toISOString(),
    }));
  }

  async setWeekly(
    tenantId: string,
    on: boolean,
    operatorId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.write(tenantId, (l) => ({ ...l, weekly: on }), tx);
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorType: 'OPERATOR',
          actorId: operatorId,
          action: 'knowledge.weekly_learning_changed',
          entityType: 'tenant',
          entityId: tenantId,
          safeInputSummary: { weekly: on },
        },
      });
    });
  }
}
