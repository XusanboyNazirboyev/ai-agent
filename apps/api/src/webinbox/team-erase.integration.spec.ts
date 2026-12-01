/* eslint-disable @typescript-eslint/explicit-function-return-type -- test fixtures */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import type { OperatorInviteService } from '../team/operator-invite.service.js';
import type { PasswordResetService } from '../team/password-reset.service.js';
import { TeamController } from './team.controller.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Team erase tests require agentcore_test');
}
const db = ownerClient();
const app = appClient();
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const invites = {
  listPending: async () => [],
  seatLimit: async () => undefined,
  seatsUsed: async () => 0,
} as unknown as OperatorInviteService;
const controller = tenantScoped(
  new TeamController(
    app as unknown as PrismaService,
    invites,
    {} as PasswordResetService,
  ),
);

type Role = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';

async function world() {
  const t = await db.tenant.create({
    data: {
      slug: `erase-${randomUUID()}`,
      name: 'Erase fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'Asia/Tashkent',
      packKey: 'general',
      packVersion: '1',
    },
  });
  const person = async (role: Role, isActive = true) => {
    const op = await db.operator.create({
      data: { tenantId: t.id, displayName: `${role} person`, role, isActive },
    });
    await db.operatorCredential.create({
      data: {
        tenantId: t.id,
        operatorId: op.id,
        email: `${randomUUID()}@example.test`,
        passwordHash: 'x',
      },
    });
    await db.operatorSession.create({
      data: {
        tenantId: t.id,
        operatorId: op.id,
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        csrfHash: 'c'.repeat(64),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    return op;
  };
  const as = (op: { id: string; role: Role }) =>
    ({
      principal: {
        tenantId: t.id,
        operatorId: op.id,
        role: op.role,
        sessionId: randomUUID(),
      },
    }) as never;
  return { tenantId: t.id, person, as };
}

const statusOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
    return 200;
  } catch (error) {
    const e = error as { getStatus(): number; getResponse(): { code: string } };
    return `${e.getStatus()} ${e.getResponse().code}`;
  }
};

describe('erasing a team member (owner 2026-12-01)', () => {
  it('erases a deactivated person: sign-in gone, history kept, audited', async () => {
    const w = await world();
    const owner = await w.person('OWNER');
    const karl = await w.person('OPERATOR', false);
    expect(await controller.erase(w.as(owner), karl.id)).toEqual({
      erased: true,
    });
    expect(await db.operator.count({ where: { id: karl.id } })).toBe(0);
    expect(
      await db.operatorCredential.count({ where: { operatorId: karl.id } }),
    ).toBe(0);
    expect(
      await db.operatorSession.count({ where: { operatorId: karl.id } }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({
        where: {
          tenantId: w.tenantId,
          action: 'team.operator_erased',
          entityId: karl.id,
        },
      }),
    ).toBe(1);
  });

  it('refuses an active person, oneself, an owner for an admin, and non-managers', async () => {
    const w = await world();
    const owner = await w.person('OWNER');
    const admin = await w.person('ADMIN');
    const active = await w.person('OPERATOR');
    const oldOwner = await w.person('OWNER', false);
    const viewer = await w.person('VIEWER');
    const gone = await w.person('OPERATOR', false);
    expect(await statusOf(() => controller.erase(w.as(owner), active.id))).toBe(
      '403 STILL_ACTIVE',
    );
    expect(await statusOf(() => controller.erase(w.as(admin), admin.id))).toBe(
      '403 SELF_EDIT',
    );
    expect(
      await statusOf(() => controller.erase(w.as(admin), oldOwner.id)),
    ).toBe('403 OWNER_ONLY');
    expect(await statusOf(() => controller.erase(w.as(viewer), gone.id))).toBe(
      '403 FORBIDDEN',
    );
    expect(await db.operator.count({ where: { tenantId: w.tenantId } })).toBe(
      6,
    );
  });

  it('keeps an anonymous row when a contact merge names the person, and hides it', async () => {
    const w = await world();
    const owner = await w.person('OWNER');
    const karl = await w.person('OPERATOR', false);
    const [a, b] = await Promise.all([
      db.person.create({ data: { tenantId: w.tenantId } }),
      db.person.create({ data: { tenantId: w.tenantId } }),
    ]);
    await db.personMerge.create({
      data: {
        tenantId: w.tenantId,
        survivorId: a.id,
        mergedId: b.id,
        contactIds: [],
        byOperatorId: karl.id,
        reason: 'same person',
      },
    });
    await controller.erase(w.as(owner), karl.id);
    const row = await db.operator.findUniqueOrThrow({ where: { id: karl.id } });
    expect(row).toMatchObject({ displayName: '—', isActive: false });
    expect(
      await db.operatorCredential.count({ where: { operatorId: karl.id } }),
    ).toBe(0);
    const listed = await controller.list(w.as(owner));
    expect(listed.operators.map((op) => op.id)).toEqual([owner.id]);
  });
});
