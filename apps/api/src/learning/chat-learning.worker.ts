import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import type { AppEnvironment } from '../config/environment.js';
import { newTraceId, runWithLogContext } from '../observability/log-context.js';
import { runWithTenant } from '../persistence/tenant-context.js';
import { redisOptions } from '../queue/redis-options.js';
import {
  CHAT_LEARNING_QUEUE,
  type ChatLearningJob,
} from './chat-learning.queue.js';
import { ChatLearningScanner } from './chat-learning.scanner.js';

/** Runs queued chat import scans, one at a time (ADR 104). */
@Injectable()
export class ChatLearningWorker implements OnModuleInit, OnModuleDestroy {
  private worker: Worker<ChatLearningJob> | undefined;

  constructor(
    private readonly config: ConfigService<AppEnvironment, true>,
    private readonly scanner: ChatLearningScanner,
  ) {}

  onModuleInit(): void {
    this.worker = new Worker<ChatLearningJob>(
      CHAT_LEARNING_QUEUE,
      (job) =>
        runWithTenant(job.data.tenantId, () =>
          runWithLogContext(
            { traceId: job.id ?? newTraceId(), tenantId: job.data.tenantId },
            () =>
              this.scanner.run(job.data.tenantId, job.data.channelAccountId),
          ),
        ),
      {
        connection: redisOptions(this.config.get('REDIS_URL', { infer: true })),
        concurrency: 1,
      },
    );
    // A worker error is logged by BullMQ's default handler; jobs are retried.
    this.worker.on('error', () => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
