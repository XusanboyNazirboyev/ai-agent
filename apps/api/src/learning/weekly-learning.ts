import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Transcript } from '../core/knowledge/faq-extractor.js';
import { newTraceId, runWithLogContext } from '../observability/log-context.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  runWithoutTenant,
  runWithTenant,
} from '../persistence/tenant-context.js';
import { storeSuggestionsReport } from './faq-suggestion-store.js';
import { enqueueProposalNotices } from './knowledge-proposals.js';
import type { LearningState } from './learning-state.js';
import {
  MAX_CONVERSATIONS,
  type ChatLearningScanner,
} from './chat-learning.scanner.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const DISMISSED_KEEP = 90 * DAY;
const MAX_MESSAGES = 20;
const TENANT_BATCH = 100;

/**
 * ADR 104 step 4: once a week, learn FAQ suggestions from the tenant's own
 * conversations in which an operator answered after a handover, and delete
 * DISMISSED suggestions older than 90 days.
 */
export class WeeklyLearning {
  private readonly logger = new Logger(WeeklyLearning.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crossTenant: Pick<PrismaClient, 'tenant'>,
    private readonly state: LearningState,
    private readonly scanner: Pick<ChatLearningScanner, 'extract' | 'gateOpen'>,
  ) {}

  /** Every active tenant, one at a time inside its own context. */
  async sweep(now: Date = new Date()): Promise<void> {
    let cursor: string | undefined;
    for (;;) {
      const tenants = await this.crossTenant.tenant.findMany({
        where: { status: { not: 'ARCHIVED' } },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: TENANT_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const t of tenants) {
        try {
          await runWithTenant(t.id, () => this.runTenant(t.id, now));
        } catch {
          this.logger.warn(JSON.stringify({ event: 'weekly_learning_failed' }));
        }
      }
      if (tenants.length < TENANT_BATCH) return;
      cursor = tenants[tenants.length - 1]!.id;
    }
  }

  /** Returns the number of suggestions stored (0 when skipped). */
  async runTenant(tenantId: string, now: Date): Promise<number> {
    await this.prisma.faqSuggestion.deleteMany({
      where: {
        tenantId,
        status: 'DISMISSED',
        decidedAt: { lt: new Date(now.getTime() - DISMISSED_KEEP) },
      },
    });
    if (!(await this.state.consentAt(tenantId))) return 0;
    if (!(await this.state.weekly(tenantId))) return 0;
    const last = await this.state.lastWeeklyAt(tenantId);
    if (last && now.getTime() - Date.parse(last) < WEEK) return 0;

    const open = this.scanner.gateOpen(false);
    const since = new Date(now.getTime() - WEEK);
    const conversations = await this.prisma.conversation.findMany({
      where: {
        tenantId,
        ...(open ? {} : { channelAccount: { isTestAccount: true } }),
        handovers: { some: {} },
        messages: {
          some: { authorType: 'OPERATOR', createdAt: { gte: since, lte: now } },
        },
      },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
      take: MAX_CONVERSATIONS,
    });
    const transcripts: Transcript[] = [];
    for (const c of conversations) {
      const rows = await this.prisma.message.findMany({
        where: {
          tenantId,
          conversationId: c.id,
          // Bot and system lines are not what humans answered.
          authorType: { in: ['CUSTOMER', 'OPERATOR'] },
        },
        select: { authorType: true, text: true },
        orderBy: { sequence: 'desc' },
        take: MAX_MESSAGES,
      });
      const messages = rows
        .reverse()
        .filter((m) => m.text.trim() !== '')
        .map((m) => ({
          from:
            m.authorType === 'OPERATOR'
              ? ('staff' as const)
              : ('customer' as const),
          text: m.text,
        }));
      if (messages.some((m) => m.from === 'customer'))
        transcripts.push({ messages });
    }
    let stored = 0;
    if (transcripts.length > 0) {
      const tenant = await this.prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { supportedLocales: true },
      });
      const { candidates, skippedBatches, calls } = await this.scanner.extract(
        tenantId,
        'learn:weekly',
        transcripts,
        tenant.supportedLocales,
      );
      if (calls > 0 && skippedBatches === calls) return 0; // retried on the next tick
      const report = await storeSuggestionsReport(
        this.prisma,
        tenantId,
        null,
        'CONVERSATIONS',
        candidates,
      );
      stored = report.stored;
      await enqueueProposalNotices(
        this.prisma,
        this.state,
        tenantId,
        `weekly:${now.toISOString()}`,
        'CONVERSATIONS',
        report.fresh,
      );
    }
    await this.state.markWeekly(tenantId, now);
    return stored;
  }
}

/** In-process 6-hour tick (same pattern as HandoverRuntime); each tenant runs at most weekly. */
@Injectable()
export class WeeklyLearningScheduler implements OnModuleInit, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly weekly: WeeklyLearning) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), DAY / 4);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await runWithoutTenant(() =>
        runWithLogContext({ traceId: newTraceId() }, () => this.weekly.sweep()),
      );
    } catch {
      // Logged per tenant; the next tick retries.
    } finally {
      this.running = false;
    }
  }
}
