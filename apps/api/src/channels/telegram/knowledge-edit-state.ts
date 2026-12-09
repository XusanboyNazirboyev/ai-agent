import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { AppEnvironment } from '../../config/environment.js';
import { redisOptions } from '../../queue/redis-options.js';

export const EDIT_TTL_SECONDS = 10 * 60;
const TIMEOUT_MS = 3_000;
const PREFIX = 'agentcore:kb-edit:';

/** The few Redis commands used, so tests can fake them. */
export interface EditRedis {
  get(key: string): Promise<string | null>;
  mget(...keys: string[]): Promise<Array<string | null>>;
  set(key: string, value: string, ex: 'EX', seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  quit(): Promise<unknown>;
}

export interface EditState {
  readonly tenantId: string;
  readonly operatorId: string;
  readonly suggestionId: string;
}

/**
 * ADR 111: "the next message of this person answers the Edit prompt", kept in
 * the app's Redis (10-minute TTL) so a restart, a deploy or a second instance
 * does not turn the owner's answer into customer text. Keyed by tenant and
 * Telegram user. A Redis failure reads as "no edit in progress" (fail open to
 * the old behaviour) and is logged by error name only.
 */
@Injectable()
export class KnowledgeEditState implements OnModuleDestroy {
  private readonly logger = new Logger(KnowledgeEditState.name);
  private client?: EditRedis;

  constructor(private readonly config: ConfigService<AppEnvironment, true>) {}

  /** Overridden in tests with a fake client. */
  protected connect(url: string): EditRedis {
    return new Redis({
      ...redisOptions(url),
      maxRetriesPerRequest: 1,
      connectTimeout: TIMEOUT_MS,
      lazyConnect: true,
    }) as unknown as EditRedis;
  }

  private redis(): EditRedis {
    this.client ??= this.connect(this.config.get('REDIS_URL', { infer: true }));
    return this.client;
  }

  private async guarded<T>(run: (redis: EditRedis) => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        run(this.redis()),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private key = (tenantId: string, userId: string): string =>
    `${PREFIX}${tenantId}:${userId}`;
  private seenKey = (tenantId: string, userId: string, id: string): string =>
    `${this.key(tenantId, userId)}:seen:${id}`;

  /** The live edit of this person and whether this message was already consumed. */
  async peek(
    tenantId: string,
    userId: string,
    messageId: string,
  ): Promise<{ state?: EditState; seen: boolean }> {
    try {
      const [raw, seen] = await this.guarded((r) =>
        r.mget(
          this.key(tenantId, userId),
          this.seenKey(tenantId, userId, messageId),
        ),
      );
      let state: EditState | undefined;
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<EditState>;
        if (
          parsed.tenantId === tenantId &&
          typeof parsed.operatorId === 'string' &&
          typeof parsed.suggestionId === 'string'
        )
          state = parsed as EditState;
      }
      return { ...(state ? { state } : {}), seen: seen !== null };
    } catch (error) {
      this.fail(error);
      return { seen: false };
    }
  }

  set(tenantId: string, userId: string, state: EditState): Promise<unknown> {
    return this.guarded((r) =>
      r.set(
        this.key(tenantId, userId),
        JSON.stringify(state),
        'EX',
        EDIT_TTL_SECONDS,
      ),
    );
  }

  /** Ends the edit and remembers the message that answered it (redelivery). */
  async consume(
    tenantId: string,
    userId: string,
    messageId: string,
  ): Promise<void> {
    await this.guarded(async (r) => {
      await r.set(
        this.seenKey(tenantId, userId, messageId),
        '1',
        'EX',
        EDIT_TTL_SECONDS,
      );
      await r.del(this.key(tenantId, userId));
    });
  }

  async clear(tenantId: string, userId: string): Promise<void> {
    await this.guarded((r) => r.del(this.key(tenantId, userId))).catch((e) =>
      this.fail(e),
    );
  }

  private fail(error: unknown): void {
    this.logger.warn(
      JSON.stringify({
        event: 'telegram.knowledge_edit_state_failed',
        error: error instanceof Error ? error.name : 'unknown',
      }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.quit().catch(() => undefined);
  }
}
