/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { SystemHealthController } from '../webinbox/system-health.controller.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('System health tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const settings: Record<string, unknown> = {
  NODE_ENV: 'test',
  LLM_PROVIDER: 'scripted',
  LLM_TRUSTED_PROVIDERS: [],
  LLM_ALLOW_REAL_CUSTOMER_DATA: false,
};
const controller = tenantScoped(
  new SystemHealthController(
    app as unknown as PrismaService,
    {
      get: (key: string) => settings[key],
    } as unknown as ConfigService<never, true>,
  ),
);
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const SECRET_PHONE = '+998901234567';

async function world() {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `health-${id}`,
      name: 'Health',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'travel',
      packVersion: '1',
    },
  });
  const operator = await db.operator.create({
    data: { tenantId: t.id, displayName: 'v', role: 'VIEWER' },
  });
  const account = await db.channelAccount.create({
    data: {
      tenantId: t.id,
      channelType: 'telegram',
      externalAccountId: `h-${id}`,
      status: 'ACTIVE',
    },
  });
  const contact = await db.contact.create({
    data: {
      tenantId: t.id,
      channelAccountId: account.id,
      providerUserId: `u-${id}`,
      name: 'Customer',
    },
  });
  const conversation = await db.conversation.create({
    data: {
      tenantId: t.id,
      channelAccountId: account.id,
      contactId: contact.id,
      providerChatId: `c-${id}`,
    },
  });
  const message = (
    sequence: number,
    direction: 'INBOUND' | 'OUTBOUND',
    deliveryState: 'SENT' | 'FAILED' | 'UNKNOWN',
    text = 'hello',
  ) =>
    db.message.create({
      data: {
        tenantId: t.id,
        conversationId: conversation.id,
        channelAccountId: account.id,
        authorType: direction === 'INBOUND' ? 'CUSTOMER' : 'BOT',
        direction,
        deliveryState,
        text,
        sequence,
        providerChatId: `c-${id}`,
      },
    });
  const turn = (status: 'COMMITTED' | 'FAILED') =>
    db.agentTurn.create({
      data: {
        tenantId: t.id,
        conversationId: conversation.id,
        channelAccountId: account.id,
        idempotencyKey: `t-${randomUUID()}`,
        attempt: 1,
        mode: 'LIVE',
        status,
        claimToken: 'x',
        leaseExpiresAt: new Date(Date.now() + 60_000),
        answeredSequence: 1,
        seenInboundSequence: 1,
        conversationVersion: 1,
        inboundEventIds: [],
        correlationId: 'c',
      },
    });
  const as = (role: 'OWNER' | 'VIEWER' = 'VIEWER') =>
    ({
      principal: {
        tenantId: t.id,
        operatorId: operator.id,
        role,
        sessionId: 's',
      },
    }) as never;
  return { tenantId: t.id, accountId: account.id, message, turn, as };
}

describe('system health (ADR 106)', () => {
  it('each tenant sees only its own channels and turns; any role reads', async () => {
    const a = await world();
    const b = await world();
    await a.turn('COMMITTED');
    await a.turn('COMMITTED');
    const [ra, rb] = await Promise.all([
      controller.get(a.as()),
      controller.get(b.as()),
    ]);
    const keys = (r: { checks: { key: string }[] }) =>
      r.checks.map((c) => c.key);
    expect(keys(ra)).toContain(`channel:${a.accountId}`);
    expect(keys(ra)).not.toContain(`channel:${b.accountId}`);
    expect(keys(rb)).not.toContain(`channel:${a.accountId}`);
    expect(ra.checks.find((c) => c.key === 'ai')?.facts.turns24h).toBe(2);
    expect(rb.checks.find((c) => c.key === 'ai')?.status).toBe('IDLE');
  });

  it('spend is shown to managers only, as in analytics', async () => {
    const w = await world();
    const keys = async (role: 'OWNER' | 'VIEWER') =>
      (await controller.get(w.as(role))).checks.map((c) => c.key);
    expect(await keys('OWNER')).toContain('cost');
    expect(await keys('VIEWER')).not.toContain('cost');
    expect(await keys('VIEWER')).toContain('ai');
  });

  it('three failed deliveries with nothing sent make the channel FAIL', async () => {
    const w = await world();
    await w.message(1, 'OUTBOUND', 'FAILED');
    await w.message(2, 'OUTBOUND', 'FAILED');
    await w.message(3, 'OUTBOUND', 'FAILED');
    const result = await controller.get(w.as());
    const row = result.checks.find((c) => c.key === `channel:${w.accountId}`);
    expect(row).toMatchObject({ status: 'FAIL', code: 'SEND_FAILING' });
    expect(row?.facts.failedOutbound24h).toBe(3);
  });

  it('three failed turns make ai FAIL', async () => {
    const w = await world();
    for (let i = 0; i < 3; i++) await w.turn('FAILED');
    const result = await controller.get(w.as());
    expect(result.checks.find((c) => c.key === 'ai')?.status).toBe('FAIL');
  });

  it('facts never carry message text', async () => {
    const w = await world();
    await w.message(1, 'INBOUND', 'UNKNOWN', `call me ${SECRET_PHONE}`);
    await w.message(2, 'OUTBOUND', 'FAILED', `reply to ${SECRET_PHONE}`);
    const result = await controller.get(w.as());
    expect(JSON.stringify(result)).not.toContain('998901234567');
    expect(JSON.stringify(result)).not.toContain('call me');
  });
});
