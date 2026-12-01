import type { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { retireForeignBacklog } from './testing/outbox.js';
import type { AppEnvironment } from '../../config/environment.js';
import type { PrivilegedDatabase } from '../../persistence/privileged-database.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import { runWithTenant } from '../../persistence/tenant-context.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../../persistence/testing/test-clients.js';
import { TelegramProcessor } from './telegram-processor.js';
import { TelegramQueueRuntime } from './telegram-queue.runtime.js';
import {
  TelegramAmbiguousSendError,
  TelegramApiError,
  type TelegramSender,
} from './telegram-sender.js';
import type { VoiceReplyService } from '../voice/voice-reply.service.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';
import { normalizeTelegramUpdate } from './telegram-normalizer.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

loadEnv({ path: resolve(process.cwd(), '../../.env') });

if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Telegram integration tests require agentcore_test');
}

// RLS plan S8b: fixtures and checks on the owner (`prisma`); the code under
// test on the app role (`app`): an update accepted under the tenant its
// account routes to, outbox jobs processed under their tenant, the queue
// runtime publishing on the privileged handle.
const prisma = ownerClient();
const appDb = appClient();
const app = appDb as unknown as PrismaService;
const privileged = { db: prisma } as PrivilegedDatabase;

/** Telegram message id the fake sender returns for the queued reply. */
const REPLY_PROVIDER_MESSAGE_ID = '902';
/** How long the fake send takes, so the in-flight UNKNOWN state is seen (DEF-018). */
const SLOW_SEND_MS = 300;
/** A delivery still UNKNOWN after this long is stuck, not in flight. */
const UNKNOWN_SETTLE_MS = 2_000;

function config(
  values: Record<string, unknown>,
): ConfigService<AppEnvironment, true> {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService<AppEnvironment, true>;
}

type TelegramFixture = {
  tenantId: string;
  channelAccountId: string;
  service: Pick<TelegramWebhookService, 'accept'>;
};

/** As the webhook route: the update is accepted under its account's tenant. */
function routed(
  tenantId: string,
  webhook: TelegramWebhookService,
): Pick<TelegramWebhookService, 'accept'> {
  return {
    accept: (accountId, update) =>
      runWithTenant(tenantId, () => webhook.accept(accountId, update)),
  };
}

async function fixtures(
  rateLimit = 120,
  externalAccountId?: string,
): Promise<TelegramFixture> {
  const suffix = randomUUID();
  const tenant = await prisma.tenant.create({
    data: {
      slug: `telegram-${suffix}`,
      name: 'Telegram integration fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'Etc/UTC',
      packKey: 'integration-test',
      packVersion: '1',
    },
  });
  const account = await prisma.channelAccount.create({
    data: {
      tenantId: tenant.id,
      channelType: 'telegram',
      externalAccountId: externalAccountId ?? `telegram-${suffix}`,
      status: 'ACTIVE',
    },
  });
  return {
    tenantId: tenant.id,
    channelAccountId: account.id,
    service: routed(
      tenant.id,
      new TelegramWebhookService(
        app,
        config({
          TELEGRAM_CHANNEL_ACCOUNT_ID: account.id,
          TELEGRAM_WEBHOOK_SECRET: 'integration-secret',
          TELEGRAM_RATE_LIMIT_PER_MINUTE: rateLimit,
        }),
        undefined,
        privileged,
      ),
    ),
  };
}

async function enqueueReply(
  fixture: TelegramFixture,
  chatId: string,
  text: string,
  authorType: 'OPERATOR' | 'BOT' = 'OPERATOR',
): Promise<{
  outboxId: string;
  tenantId: string;
  type: string;
  payload: { messageId: string };
}> {
  const { tenantId, channelAccountId } = fixture;
  const conversation = await prisma.conversation.findFirstOrThrow({
    where: { tenantId, channelAccountId, providerChatId: chatId },
  });
  const reply = await prisma.message.create({
    data: {
      tenantId,
      channelAccountId,
      conversationId: conversation.id,
      authorType,
      direction: 'OUTBOUND',
      text,
      sequence: 2,
      providerChatId: chatId,
      deliveryState: 'PENDING',
      sendIdempotencyKey:
        authorType === 'BOT'
          ? `telegram-reply:${conversation.id}:1`
          : `operator-reply:${randomUUID()}`,
    },
  });
  const payload = { messageId: reply.id };
  const row = await prisma.outboxEvent.create({
    data: {
      tenantId,
      type: 'telegram.send',
      aggregateType: 'message',
      aggregateId: reply.id,
      idempotencyKey: `telegram.send:${reply.id}`,
      payload,
    },
  });
  return { tenantId, outboxId: row.id, type: row.type, payload };
}

function update(input: {
  updateId: number;
  messageId: number;
  chatId: number;
  userId?: number;
  text: string;
}): ReturnType<typeof normalizeTelegramUpdate> {
  return normalizeTelegramUpdate({
    update_id: input.updateId,
    message: {
      message_id: input.messageId,
      date: Math.floor(Date.now() / 1_000),
      chat: { id: input.chatId },
      from: { id: input.userId ?? 100 },
      text: input.text,
    },
  });
}

describe('Telegram persistence and processing integration', () => {
  beforeAll(async () => prisma.$connect());
  afterAll(async () => {
    await Promise.all([prisma.$disconnect(), appDb.$disconnect()]);
  });

  it('durably accepts concurrent duplicate webhook deliveries only once', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 1_001,
      messageId: 10,
      chatId: 700,
      text: 'hello',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        fixture.service.accept(fixture.channelAccountId, normalized),
      ),
    );
    expect(results.filter((result) => result === 'accepted')).toHaveLength(1);
    expect(results.filter((result) => result === 'duplicate')).toHaveLength(3);
    expect(
      await prisma.inboundEvent.count({
        where: { tenantId: fixture.tenantId, providerEventId: '1001' },
      }),
    ).toBe(1);
    expect(
      await prisma.message.count({
        where: {
          tenantId: fixture.tenantId,
          direction: 'INBOUND',
          providerMessageId: '10',
        },
      }),
    ).toBe(1);
  });

  it('enforces the database-backed per-channel rate limit', async () => {
    const fixture = await fixtures(1);
    const first = update({
      updateId: 1_101,
      messageId: 21,
      chatId: 710,
      text: 'one',
    });
    const second = update({
      updateId: 1_102,
      messageId: 22,
      chatId: 710,
      text: 'two',
    });
    if (first.kind !== 'text' || second.kind !== 'text') {
      throw new Error('Expected normalized text');
    }
    await expect(
      fixture.service.accept(fixture.channelAccountId, first),
    ).resolves.toBe('accepted');
    const error = await fixture.service
      .accept(fixture.channelAccountId, second)
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect(
      await prisma.inboundEvent.count({
        where: {
          tenantId: fixture.tenantId,
          channelAccountId: fixture.channelAccountId,
        },
      }),
    ).toBe(1);
  });

  it('keeps customer messages in the Inbox without queuing a reply when the assistant is OFF', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 2_001,
      messageId: 11,
      chatId: 701,
      text: 'first',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await expect(
      fixture.service.accept(fixture.channelAccountId, normalized),
    ).resolves.toBe('accepted');
    await expect(
      fixture.service.accept(fixture.channelAccountId, normalized),
    ).resolves.toBe('duplicate');

    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, type: 'telegram.inbound' },
    });
    const sender = { sendMessage: vi.fn() } as unknown as TelegramSender;
    const processor = tenantScoped(new TelegramProcessor(app, sender));
    const job = {
      outboxId: event.id,
      tenantId: event.tenantId,
      type: event.type,
      payload: event.payload,
    };
    await processor.process(job);
    await processor.process(job);

    expect(
      await prisma.message.findMany({
        where: { tenantId: fixture.tenantId },
        select: { direction: true, text: true },
      }),
    ).toEqual([{ direction: 'INBOUND', text: 'first' }]);
    expect(
      await prisma.inboundEvent.findFirstOrThrow({
        where: { tenantId: fixture.tenantId },
      }),
    ).toMatchObject({ status: 'PROCESSED' });
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: fixture.tenantId, type: 'telegram.send' },
      }),
    ).toBe(0);
    expect(sender.sendMessage).not.toHaveBeenCalled();
  });

  it('ADR 092: with the assistant OFF a business chat gets no echo', async () => {
    const fixture = await fixtures(
      120,
      `business:${Date.now()}${Math.floor(Math.random() * 1e6)}`,
    );
    const normalized = update({
      updateId: 2_101,
      messageId: 21,
      chatId: 711,
      text: 'hi',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, normalized);
    const [event] = await prisma.outboxEvent.findMany({
      where: { tenantId: fixture.tenantId, type: 'telegram.inbound' },
    });
    const sender = { sendMessage: vi.fn() } as unknown as TelegramSender;
    await tenantScoped(new TelegramProcessor(app, sender)).process({
      outboxId: event!.id,
      tenantId: fixture.tenantId,
      type: event!.type,
      payload: event!.payload,
    });
    expect(
      await prisma.message.count({
        where: { tenantId: fixture.tenantId, direction: 'OUTBOUND' },
      }),
    ).toBe(0);
    expect(
      await prisma.inboundEvent.findMany({
        where: { tenantId: fixture.tenantId },
        select: { status: true },
      }),
    ).toEqual([{ status: 'PROCESSED' }]);
    expect(sender.sendMessage).not.toHaveBeenCalled();
  });

  it('a reply delivered as voice sends no text; without voice the text goes (owner 2026-12-01)', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 3_101,
      messageId: 31,
      chatId: 703,
      text: 'hello',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, normalized);
    const processorWith = (
      voice: { providerMessageId: string | null } | null,
      sender: TelegramSender,
    ): TelegramProcessor =>
      tenantScoped(
        new TelegramProcessor(
          app,
          sender,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          {
            deliverAsVoice: vi.fn(async () => voice),
          } as unknown as VoiceReplyService,
        ),
      );

    const voiced = await enqueueReply(fixture, '703', 'Narxi 189 000');
    const quiet = { sendMessage: vi.fn() } as unknown as TelegramSender;
    await processorWith({ providerMessageId: '555' }, quiet).process(voiced);
    expect(quiet.sendMessage).not.toHaveBeenCalled();
    expect(
      await prisma.message.findUniqueOrThrow({
        where: { id: voiced.payload.messageId },
      }),
    ).toMatchObject({ deliveryState: 'SENT', providerMessageId: '555' });

    // A second customer: each conversation holds one queued reply here.
    const other = update({
      updateId: 3_102,
      messageId: 32,
      chatId: 704,
      text: 'hello',
    });
    if (other.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, other);
    const texted = await enqueueReply(fixture, '704', 'Narxi 189 000');
    const loud = {
      sendMessage: vi.fn(async () => ({ messageId: '556' })),
    } as unknown as TelegramSender;
    await processorWith(null, loud).process(texted);
    expect(loud.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not replay an ambiguous remote send after a network failure', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 3_001,
      messageId: 30,
      chatId: 702,
      text: 'hello',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, normalized);
    const sendEvent = await enqueueReply(fixture, '702', 'Operator reply');
    const sender = { sendMessage: vi.fn() } as unknown as TelegramSender;
    const processor = tenantScoped(new TelegramProcessor(app, sender));
    sender.sendMessage = vi
      .fn()
      .mockRejectedValue(new TelegramAmbiguousSendError());
    await processor.process(sendEvent);
    await processor.process(sendEvent);
    expect(sender.sendMessage).toHaveBeenCalledTimes(1);
    const { messageId } = sendEvent.payload;
    await expect(
      prisma.message.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, id: messageId },
      }),
    ).resolves.toMatchObject({
      deliveryState: 'UNKNOWN',
      deliveryErrorCode: 'telegram_ambiguous_outcome',
      deliveryAttempts: 1,
    });
  });

  it('never delivers a pending Phase 2 echo queued before the upgrade', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 3_002,
      messageId: 31,
      chatId: 703,
      text: 'legacy echo',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, normalized);
    const queuedEcho = await enqueueReply(fixture, '703', 'legacy echo', 'BOT');
    const sender = { sendMessage: vi.fn() } as unknown as TelegramSender;
    const processor = tenantScoped(new TelegramProcessor(app, sender));
    await processor.process(queuedEcho);
    await processor.process(queuedEcho);
    expect(sender.sendMessage).not.toHaveBeenCalled();
    expect(
      await prisma.message.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, id: queuedEcho.payload.messageId },
      }),
    ).toMatchObject({
      deliveryState: 'FAILED',
      deliveryErrorCode: 'telegram_echo_disabled',
      deliveryAttempts: 0,
    });
  });

  it('retries an explicit Telegram rate limit without changing the destination', async () => {
    const fixture = await fixtures();
    const normalized = update({
      chatId: 801,
      updateId: 4_001,
      messageId: 40,
      text: 'customer request',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, normalized);
    const queueEvent = await enqueueReply(fixture, '801', 'Operator reply');
    const senderMock = vi.fn().mockRejectedValue(new TelegramApiError(429, 2));
    const processor = tenantScoped(
      new TelegramProcessor(app, {
        sendMessage: senderMock,
      } as unknown as TelegramSender),
    );
    await expect(processor.process(queueEvent)).rejects.toBeInstanceOf(
      TelegramApiError,
    );
    const replyId = queueEvent.payload.messageId;
    await expect(
      prisma.message.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, id: replyId },
      }),
    ).resolves.toMatchObject({ deliveryState: 'PENDING', deliveryAttempts: 1 });

    senderMock.mockResolvedValue({ messageId: '444' });
    await processor.process(queueEvent);
    expect(senderMock).toHaveBeenCalledTimes(2);
    expect(senderMock).toHaveBeenLastCalledWith(
      '801',
      'Operator reply',
      fixture.channelAccountId,
    );
    await expect(
      prisma.message.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, id: replyId },
      }),
    ).resolves.toMatchObject({
      deliveryState: 'SENT',
      deliveryAttempts: 2,
      providerMessageId: '444',
    });
  });

  it('a shutdown during a send waits for the job: the reply ends SENT, not stuck in flight (AUD-06)', async () => {
    const fixture = await fixtures();
    const inbound = update({
      updateId: 5_101,
      messageId: 51,
      chatId: 903,
      text: 'customer message',
    });
    if (inbound.kind !== 'text') throw new Error('Expected normalized text');
    await fixture.service.accept(fixture.channelAccountId, inbound);
    await enqueueReply(fixture, '903', 'reply during shutdown');
    let started!: () => void;
    const sending = new Promise<void>((resolve) => (started = resolve));
    const sendMessage = vi.fn(
      (_chatId: string, _text: string, _channelAccountId?: string) => {
        started();
        return new Promise((resolve) =>
          setTimeout(
            () => resolve({ messageId: REPLY_PROVIDER_MESSAGE_ID }),
            SLOW_SEND_MS,
          ),
        );
      },
    );
    const processor = new TelegramProcessor(app, {
      sendMessage,
    } as unknown as TelegramSender);
    await retireForeignBacklog(prisma, [fixture.tenantId]);
    const runtime = new TelegramQueueRuntime(
      config({ REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' }),
      app,
      processor,
      privileged,
    );
    await runtime.onModuleInit();
    let closed = false;
    try {
      await sending;
      // SIGTERM arrives while the provider call is still out.
      await runtime.onModuleDestroy();
      closed = true;
      // This reply went out once. Jobs left in the shared Redis queue by
      // earlier specs may also reach this worker (other chats), so only
      // this chat is counted (flaked on CI 2026-12-01: 3 calls).
      expect(
        sendMessage.mock.calls.filter(([chatId]) => chatId === '903'),
      ).toHaveLength(1);
      expect(
        await prisma.message.findFirstOrThrow({
          where: {
            tenantId: fixture.tenantId,
            direction: 'OUTBOUND',
            text: 'reply during shutdown',
          },
          select: { deliveryState: true, providerMessageId: true },
        }),
      ).toEqual({
        deliveryState: 'SENT',
        providerMessageId: REPLY_PROVIDER_MESSAGE_ID,
      });
    } finally {
      if (!closed) await runtime.onModuleDestroy();
    }
  });

  it('publishes quiet inbound and operator replies to BullMQ and sends the reply once', async () => {
    const fixture = await fixtures();
    const normalized = update({
      updateId: 5_001,
      messageId: 50,
      chatId: 901,
      text: 'customer message',
    });
    if (normalized.kind !== 'text') throw new Error('Expected normalized text');
    expect(
      await fixture.service.accept(fixture.channelAccountId, normalized),
    ).toBe('accepted');
    expect(
      await fixture.service.accept(fixture.channelAccountId, normalized),
    ).toBe('duplicate');

    await enqueueReply(fixture, '901', 'operator reply');

    // A slow send keeps the reply in UNKNOWN (claimed, provider result not
    // yet back) long enough for the poll below to see it every run (DEF-018).
    const sendMessage = vi.fn(
      (_chatId: string, _text: string, _channelAccountId?: string) =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ messageId: REPLY_PROVIDER_MESSAGE_ID }),
            SLOW_SEND_MS,
          ),
        ),
    );
    // The runtime itself runs each job under its tenant.
    const processor = new TelegramProcessor(app, {
      sendMessage,
    } as unknown as TelegramSender);
    await retireForeignBacklog(prisma, [fixture.tenantId]);
    const runtime = new TelegramQueueRuntime(
      config({ REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' }),
      app,
      processor,
      privileged,
    );
    await runtime.onModuleInit();
    try {
      const deadline = Date.now() + 15_000;
      let reply = null;
      // UNKNOWN is also the in-flight state between the claim and the
      // provider result: it is a failure only when it does not settle.
      let unknownSince: number | null = null;
      while (Date.now() < deadline) {
        reply = await prisma.message.findFirst({
          where: {
            tenantId: fixture.tenantId,
            direction: 'OUTBOUND',
            authorType: 'OPERATOR',
          },
        });
        if (reply?.deliveryState === 'SENT') break;
        if (reply?.deliveryState === 'FAILED')
          throw new Error('Operator reply delivery ended in FAILED');
        if (reply?.deliveryState === 'UNKNOWN') {
          unknownSince ??= Date.now();
          if (Date.now() - unknownSince > UNKNOWN_SETTLE_MS)
            throw new Error('Operator reply delivery stuck in UNKNOWN');
        } else {
          unknownSince = null;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(unknownSince).not.toBeNull(); // the in-flight state was seen
      expect(reply).toMatchObject({
        text: 'operator reply',
        deliveryState: 'SENT',
        providerMessageId: REPLY_PROVIDER_MESSAGE_ID,
      });
      expect(
        sendMessage.mock.calls.filter(
          ([chatId, text]) => chatId === '901' && text === 'operator reply',
        ),
      ).toHaveLength(1);
      expect(
        await prisma.message.count({
          where: { tenantId: fixture.tenantId, direction: 'OUTBOUND' },
        }),
      ).toBe(1);
      expect(
        await prisma.inboundEvent.count({
          where: {
            tenantId: fixture.tenantId,
            providerEventId: '5001',
            status: 'PROCESSED',
          },
        }),
      ).toBe(1);
    } finally {
      await runtime.onModuleDestroy();
    }
  });
});
