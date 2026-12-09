import { Injectable } from '@nestjs/common';
import type { PrismaService } from '../persistence/prisma.service.js';
import type { ChatLearningJob } from './chat-learning.queue.js';
import type { LearningState, ScanRecord } from './learning-state.js';

/** The consent is missing: nothing was read or queued. */
export class LearningConsentRequiredError extends Error {
  constructor() {
    super('Learning from chats needs the owner consent');
    this.name = 'LearningConsentRequiredError';
  }
}

/** Consent, scan requests and status (ADR 104 step 3). */
@Injectable()
export class ChatLearningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly state: LearningState,
    private readonly queue: { enqueue(job: ChatLearningJob): Promise<void> },
  ) {}

  async grantConsent(tenantId: string, operatorId: string): Promise<void> {
    await this.state.grant(tenantId, operatorId);
  }

  /** Queues a scan of an Instagram or Facebook account of the tenant. */
  async request(tenantId: string, channelAccountId: string): Promise<void> {
    const account = await this.prisma.channelAccount.findFirst({
      where: {
        id: channelAccountId,
        tenantId,
        channelType: { in: ['instagram', 'facebook'] },
      },
      select: { id: true },
    });
    if (!account) throw new Error('NOT_FOUND');
    if (!(await this.state.consentAt(tenantId)))
      throw new LearningConsentRequiredError();
    await this.state.setScan(tenantId, channelAccountId, {
      status: 'QUEUED',
      requestedAt: new Date().toISOString(),
    });
    await this.queue.enqueue({ tenantId, channelAccountId });
  }

  /** After a connect: scans only when consent already exists; never throws. */
  async onConnected(tenantId: string, channelAccountId: string): Promise<void> {
    try {
      if (await this.state.consentAt(tenantId))
        await this.request(tenantId, channelAccountId);
    } catch {
      // The connect succeeded; a scan can be started by hand.
    }
  }

  async setWeekly(
    tenantId: string,
    on: boolean,
    operatorId: string,
  ): Promise<void> {
    await this.state.setWeekly(tenantId, on, operatorId);
  }

  async setNotifyAdmins(
    tenantId: string,
    on: boolean,
    operatorId: string,
  ): Promise<void> {
    await this.state.setNotifyAdmins(tenantId, on, operatorId);
  }

  async status(tenantId: string): Promise<{
    consentAt: string | null;
    weekly: boolean;
    notifyAdmins: boolean;
    scans: Record<string, ScanRecord>;
  }> {
    return {
      consentAt: (await this.state.consentAt(tenantId)) ?? null,
      weekly: await this.state.weekly(tenantId),
      notifyAdmins: await this.state.notifyAdmins(tenantId),
      scans: await this.state.scans(tenantId),
    };
  }
}
