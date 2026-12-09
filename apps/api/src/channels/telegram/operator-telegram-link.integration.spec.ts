import { config as loadEnv } from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { PrivilegedDatabase } from '../../persistence/privileged-database.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../../persistence/testing/test-clients.js';
import { runWithTenant } from '../../persistence/tenant-context.js';
import { PrismaChannelSecretStore } from '../../secrets/channel-secret-store.js';
import { createKeyring, SecretCipher } from '../../secrets/secret-cipher.js';
import { hashLinkCode } from '../../team/telegram-link.js';
import { TeamController } from '../../webinbox/team.controller.js';
import type { InboxRequest } from '../../webinbox/session.guard.js';
import { TelegramCredentials } from './telegram-credentials.js';
import { TelegramWebhookController } from './telegram-webhook.controller.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';

/**
 * ADR 110: personal Telegram link, end to end on the real database: the Team
 * controller makes the challenge, a raw private-chat `/start <code>` update
 * goes through the webhook controller (secret check, normalizer, routing,
 * link consumption or customer intake). The bot is a recorder.
 */
loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Telegram link tests require agentcore_test');
}
const db = ownerClient();
const app = appClient();
const prisma = app as unknown as PrismaService;
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

let nextUpdate = 5_000;
const telegramId = (): string =>
  String(1_000_000_000 + Math.floor(Math.random() * 8_000_000_000));

interface TeamActions {
  telegramLink: TeamController['telegramLink'] extends (
    r: InboxRequest,
    id: string,
  ) => infer R
    ? (id: string) => R
    : never;
  telegramUnlink: (id: string) => Promise<void>;
}

interface Rig {
  tenantId: string;
  otherTenantId: string;
  accounts: { a: string; a2: string; other: string };
  secrets: Record<string, string>;
  owner: string;
  admin: string;
  admin2: string;
  viewer: string;
  otherOwner: string;
  send: (
    accountId: string,
    userId: string,
    text: string,
    languageCode?: string,
  ) => Promise<unknown>;
  sent: Array<{ chatId: string; text: string }>;
  team: (tenantId: string, operatorId: string, role: string) => TeamActions;
}

async function rig(): Promise<Rig> {
  const suffix = randomUUID();
  const mkTenant = (name: string): Promise<{ id: string }> =>
    db.tenant.create({
      data: {
        slug: `otl-${name}-${suffix}`,
        name: `Link fixture ${name}`,
        defaultLocale: 'en',
        supportedLocales: ['en'],
        timezone: 'UTC',
        packKey: 'education',
        packVersion: '1',
      },
    });
  const [tenant, other] = [await mkTenant('a'), await mkTenant('b')];
  const mkAccount = (tenantId: string, name: string): Promise<{ id: string }> =>
    db.channelAccount.create({
      data: {
        tenantId,
        channelType: 'telegram',
        externalAccountId: `otl-${name}-${suffix}`,
        displayName: `@otl_${name}_bot`,
        status: 'ACTIVE',
      },
    });
  const a = await mkAccount(tenant.id, 'a');
  const a2 = await mkAccount(tenant.id, 'second');
  const otherAccount = await mkAccount(other.id, 'other');
  const mkOperator = async (
    tenantId: string,
    role: 'OWNER' | 'ADMIN' | 'VIEWER',
    telegramUserId?: string,
  ): Promise<string> =>
    (
      await db.operator.create({
        data: {
          tenantId,
          displayName: role,
          role,
          ...(telegramUserId ? { telegramUserId } : {}),
        },
      })
    ).id;
  const owner = await mkOperator(tenant.id, 'OWNER');
  const admin = await mkOperator(tenant.id, 'ADMIN');
  const admin2 = await mkOperator(tenant.id, 'ADMIN');
  const viewer = await mkOperator(tenant.id, 'VIEWER');
  const otherOwner = await mkOperator(other.id, 'OWNER');

  const store = new PrismaChannelSecretStore(
    prisma,
    new SecretCipher(
      createKeyring({ SECRETS_MASTER_KEY: randomBytes(32).toString('base64') }),
    ),
  );
  const secrets: Record<string, string> = {};
  for (const [tenantId, account] of [
    [tenant.id, a.id],
    [tenant.id, a2.id],
    [other.id, otherAccount.id],
  ] as const) {
    secrets[account] = randomBytes(24).toString('base64url');
    await tenantScoped(store).put(
      { tenantId, channelAccountId: account },
      'webhook_secret',
      secrets[account]!,
    );
  }
  const sent: Rig['sent'] = [];
  const bot = {
    sendMessage: vi.fn((input: { chatId: string; text: string }) => {
      sent.push({ chatId: input.chatId, text: input.text });
      return Promise.resolve({ messageId: '1' });
    }),
  };
  const config = { get: () => undefined } as never;
  const credentials = new TelegramCredentials(prisma, config, store);
  const controller = new TelegramWebhookController(
    new TelegramWebhookService(prisma, config, credentials, {
      db,
    } as PrivilegedDatabase),
    undefined,
    bot as never,
  );
  return {
    tenantId: tenant.id,
    otherTenantId: other.id,
    accounts: { a: a.id, a2: a2.id, other: otherAccount.id },
    secrets,
    owner,
    admin,
    admin2,
    viewer,
    otherOwner,
    sent,
    send: (accountId, userId, text, languageCode) =>
      controller.receive(accountId, secrets[accountId], {
        update_id: nextUpdate++,
        message: {
          message_id: nextUpdate,
          date: Math.floor(Date.now() / 1_000),
          chat: { id: Number(userId), type: 'private' },
          from: {
            id: Number(userId),
            first_name: 'Person',
            ...(languageCode ? { language_code: languageCode } : {}),
          },
          text,
        },
      }),
    team: (tenantId, operatorId, role): TeamActions => {
      const controller = new TeamController(prisma, {} as never, {} as never);
      const request = {
        principal: { tenantId, operatorId, role },
      } as unknown as InboxRequest;
      return {
        // Production sets the tenant at the HTTP edge; strict RLS needs it here.
        telegramLink: (id) =>
          runWithTenant(tenantId, () => controller.telegramLink(request, id)),
        telegramUnlink: (id) =>
          runWithTenant(tenantId, () => controller.telegramUnlink(request, id)),
      };
    },
  };
}

const operatorOf = (id: string): Promise<{ telegramUserId: string | null }> =>
  db.operator.findUniqueOrThrow({
    where: { id },
    select: { telegramUserId: true },
  });
const audits = async (tenantId: string): Promise<string[]> =>
  (
    await db.auditEvent.findMany({
      where: { tenantId, action: { startsWith: 'team.telegram' } },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    })
  ).map((row) => row.action);

describe('personal Telegram link (ADR 110)', () => {
  it('links the sender once, in their language, storing only a hash', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.owner)) as { code: string; url: string };
    expect(made.url).toBe(`https://t.me/otl_a_bot?start=${made.code}`);
    const stored = await db.operatorTelegramLink.findMany({
      where: { tenantId: r.tenantId },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.codeHash).toBe(hashLinkCode(made.code));
    expect(JSON.stringify(stored)).not.toContain(made.code);

    const person = telegramId();
    await expect(
      r.send(r.accounts.a, person, `/start ${made.code}`, 'uz'),
    ).resolves.toEqual({ accepted: false, ignored: true });
    expect((await operatorOf(r.owner)).telegramUserId).toBe(person);
    expect(r.sent.at(-1)!.text).toContain('ulandi');
    expect(await db.message.count({ where: { tenantId: r.tenantId } })).toBe(0);

    // Replay by someone else: refused, nothing changes.
    const thief = telegramId();
    await r.send(r.accounts.a, thief, `/start ${made.code}`);
    expect((await operatorOf(r.owner)).telegramUserId).toBe(person);
    expect(r.sent.at(-1)!.text).toContain('expired');
    // A used code is refused without an audit row (no flood).
    expect(await audits(r.tenantId)).toEqual([
      'team.telegram_link_created',
      'team.telegram_linked',
    ]);
    const audit = JSON.stringify(
      await db.auditEvent.findMany({ where: { tenantId: r.tenantId } }),
    );
    expect(audit).not.toContain(made.code);
    expect(audit).not.toContain(person);
  });

  it('refuses an expired code', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.admin, 'ADMIN')
      .telegramLink(r.admin)) as { code: string };
    await db.operatorTelegramLink.updateMany({
      where: { tenantId: r.tenantId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await r.send(r.accounts.a, telegramId(), `/start ${made.code}`);
    expect((await operatorOf(r.admin)).telegramUserId).toBeNull();
    expect(r.sent.at(-1)!.text).toContain('expired');
  });

  it('refuses another workspace code: no link, the text is ordinary customer text there', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.owner)) as { code: string };
    const person = telegramId();
    await r.send(r.accounts.other, person, `/start ${made.code}`);
    expect((await operatorOf(r.owner)).telegramUserId).toBeNull();
    const link = await db.operatorTelegramLink.findFirstOrThrow({
      where: { tenantId: r.tenantId },
    });
    expect(link.usedAt).toBeNull();
    expect(
      await db.message.count({ where: { tenantId: r.otherTenantId } }),
    ).toBe(1);
  });

  it('refuses the same tenant code sent to a different bot of that tenant', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.owner)) as { code: string };
    await r.send(r.accounts.a2, telegramId(), `/start ${made.code}`);
    expect((await operatorOf(r.owner)).telegramUserId).toBeNull();
    expect(r.sent.at(-1)!.text).toContain('expired');
  });

  it('refuses a Telegram id already linked to another team member', async () => {
    const r = await rig();
    const person = telegramId();
    await db.operator.update({
      where: { id: r.admin2 },
      data: { telegramUserId: person },
    });
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.admin)) as { code: string };
    await r.send(r.accounts.a, person, `/start ${made.code}`, 'ru');
    expect((await operatorOf(r.admin)).telegramUserId).toBeNull();
    expect((await operatorOf(r.admin2)).telegramUserId).toBe(person);
    expect(r.sent.at(-1)!.text).toContain('уже подключён');
    expect(await audits(r.tenantId)).toContain('team.telegram_link_refused');
  });

  it('keeps a customer /start with an unrelated payload as customer intake', async () => {
    const r = await rig();
    await r.send(r.accounts.a, telegramId(), '/start promo2026');
    await r.send(r.accounts.a, telegramId(), `/start ${'x'.repeat(43)}`);
    expect(await db.message.count({ where: { tenantId: r.tenantId } })).toBe(2);
    expect(r.sent).toHaveLength(0);
    expect(await audits(r.tenantId)).toEqual([]);
  });

  it('allows only managers; only an OWNER links someone else; ADMIN cannot unlink an OWNER', async () => {
    const r = await rig();
    const asViewer = r.team(r.tenantId, r.viewer, 'VIEWER');
    await expect(asViewer.telegramLink(r.viewer)).rejects.toMatchObject({
      status: 403,
    });
    const asAdmin = r.team(r.tenantId, r.admin, 'ADMIN');
    await expect(asAdmin.telegramLink(r.admin2)).rejects.toMatchObject({
      status: 403,
    });
    await expect(asAdmin.telegramLink(r.viewer)).rejects.toMatchObject({
      status: 403,
    });
    const asOwner = r.team(r.tenantId, r.owner, 'OWNER');
    await expect(asOwner.telegramLink(r.viewer)).rejects.toMatchObject({
      status: 409,
    });
    await expect(asOwner.telegramLink(r.otherOwner)).rejects.toMatchObject({
      status: 404,
    });
    await expect(asOwner.telegramLink(r.admin)).resolves.toMatchObject({
      botUsername: 'otl_a_bot',
    });

    const person = telegramId();
    await db.operator.update({
      where: { id: r.owner },
      data: { telegramUserId: person },
    });
    await expect(asAdmin.telegramUnlink(r.owner)).rejects.toMatchObject({
      status: 403,
    });
    expect((await operatorOf(r.owner)).telegramUserId).toBe(person);
    await asOwner.telegramUnlink(r.owner);
    expect((await operatorOf(r.owner)).telegramUserId).toBeNull();
    expect(await audits(r.tenantId)).toContain('team.telegram_unlinked');
  });

  it('answers "linked" again when Telegram redelivers the linking update, and audits an expired code once', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.owner)) as { code: string };
    const person = telegramId();
    await r.send(r.accounts.a, person, `/start ${made.code}`, 'en');
    await r.send(r.accounts.a, person, `/start ${made.code}`, 'en');
    expect(r.sent).toHaveLength(2);
    expect(r.sent.every((m) => m.text.includes('linked'))).toBe(true);
    expect(r.sent.some((m) => m.text.includes('expired'))).toBe(false);

    const second = (await r
      .team(r.tenantId, r.admin, 'ADMIN')
      .telegramLink(r.admin)) as { code: string };
    await db.operatorTelegramLink.updateMany({
      where: { tenantId: r.tenantId, operatorId: r.admin },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    for (let i = 0; i < 3; i++)
      await r.send(r.accounts.a, telegramId(), `/start ${second.code}`);
    const refused = (await audits(r.tenantId)).filter(
      (a) => a === 'team.telegram_link_refused',
    );
    expect(refused).toHaveLength(1);
  });

  it('refuses a code whose operator was demoted or deactivated after creation', async () => {
    const r = await rig();
    const asOwner = r.team(r.tenantId, r.owner, 'OWNER');
    const demoted = (await asOwner.telegramLink(r.admin)) as { code: string };
    await db.operator.update({
      where: { id: r.admin },
      data: { role: 'VIEWER' },
    });
    await r.send(r.accounts.a, telegramId(), `/start ${demoted.code}`);
    expect((await operatorOf(r.admin)).telegramUserId).toBeNull();
    const off = (await asOwner.telegramLink(r.admin2)) as { code: string };
    await db.operator.update({
      where: { id: r.admin2 },
      data: { isActive: false },
    });
    await r.send(r.accounts.a, telegramId(), `/start ${off.code}`);
    expect((await operatorOf(r.admin2)).telegramUserId).toBeNull();
    expect(r.sent.every((m) => m.text.includes('expired'))).toBe(true);
  });

  it('lets exactly one of two concurrent consumes of one code win', async () => {
    const r = await rig();
    const made = (await r
      .team(r.tenantId, r.owner, 'OWNER')
      .telegramLink(r.owner)) as { code: string };
    const [one, two] = [telegramId(), telegramId()];
    await Promise.all([
      r.send(r.accounts.a, one, `/start ${made.code}`),
      r.send(r.accounts.a, two, `/start ${made.code}`),
    ]);
    const linked = (await operatorOf(r.owner)).telegramUserId;
    expect([one, two]).toContain(linked);
    expect(
      (await audits(r.tenantId)).filter((a) => a === 'team.telegram_linked'),
    ).toHaveLength(1);
  });

  it('lets exactly one of two concurrent links of one Telegram id win', async () => {
    const r = await rig();
    const asOwner = r.team(r.tenantId, r.owner, 'OWNER');
    const a = (await asOwner.telegramLink(r.admin)) as { code: string };
    const b = (await asOwner.telegramLink(r.admin2)) as { code: string };
    const person = telegramId();
    await Promise.all([
      r.send(r.accounts.a, person, `/start ${a.code}`),
      r.send(r.accounts.a, person, `/start ${b.code}`),
    ]);
    const holders = [
      (await operatorOf(r.admin)).telegramUserId,
      (await operatorOf(r.admin2)).telegramUserId,
    ].filter((id) => id === person);
    expect(holders).toHaveLength(1);
    expect(
      r.sent.filter((m) => m.text.includes('already linked')),
    ).toHaveLength(1);
  });
});
