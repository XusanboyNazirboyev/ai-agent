import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, type RedisOptions } from 'bullmq';
import type { AppEnvironment } from '../config/environment.js';
import { redisOptions } from '../queue/redis-options.js';

export const CHAT_LEARNING_QUEUE = 'agentcore-chat-learning';
export interface ChatLearningJob {
  readonly tenantId: string;
  readonly channelAccountId: string;
}

/**
 * BullMQ producer for the chat import scan (status lives in
 * tenant.config.learning). The worker is ChatLearningWorker, in its own module:
 * the producer must not depend on the agent (module cycle through WebInbox).
 */
@Injectable()
export class ChatLearningQueue implements OnModuleInit, OnModuleDestroy {
  private readonly connection: RedisOptions;
  private queue: Queue<ChatLearningJob> | undefined;

  constructor(config: ConfigService<AppEnvironment, true>) {
    this.connection = redisOptions(config.get('REDIS_URL', { infer: true }));
  }

  onModuleInit(): void {
    this.queue = new Queue<ChatLearningJob>(CHAT_LEARNING_QUEUE, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }

  /** A queued or running scan of the same account absorbs the request. */
  async enqueue(job: ChatLearningJob): Promise<void> {
    if (!this.queue) throw new Error('Chat learning queue is not started');
    await this.queue.add('chat.learning', job, {
      deduplication: {
        id: `chat-learning:${job.tenantId}:${job.channelAccountId}`,
      },
    });
  }
}
