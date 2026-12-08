/* eslint-disable @typescript-eslint/explicit-function-return-type */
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
import { businessProfileOf } from '../agent/business-profile.js';
import { BusinessProfileController } from './business-profile.controller.js';
import { resolveCommercialPolicy } from '../agent/commercial-policy.js';
import { DOMAIN_PACKS } from '../packs/registry.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Business profile tests require agentcore_test');
const db = ownerClient();
const app = appClient();
const controller = tenantScoped(
  new BusinessProfileController(app as unknown as PrismaService),
);
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

type Role = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';

async function world() {
  const id = randomUUID();
  const t = await db.tenant.create({
    data: {
      slug: `profile-${id}`,
      name: 'Old name',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn'],
      timezone: 'Asia/Tashkent',
      packKey: 'travel',
      packVersion: '1',
      config: { billing: { required: true } },
    },
  });
  const ops = {} as Record<Role, string>;
  for (const role of ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'] as Role[])
    ops[role] = (
      await db.operator.create({
        data: { tenantId: t.id, displayName: role, role },
      })
    ).id;
  const as = (role: Role) =>
    ({
      principal: {
        tenantId: t.id,
        operatorId: ops[role],
        role,
        sessionId: 's',
      },
    }) as never;
  return { tenantId: t.id, as };
}

const status = async (work: () => Promise<unknown>) => {
  try {
    await work();
    return 200;
  } catch (error) {
    return (error as { status?: number }).status ?? 500;
  }
};

const body = {
  name: ' Sayohat  Tour ',
  address: 'Toshkent, Amir Temur ko‘chasi 1',
  phone: '+998 90 123 45 67',
  hours: '',
  website: 'https://sayohat.example',
};

describe('business profile (owner 2026-11-23)', () => {
  it('managers save it, everyone reads it, the bot gets only filled fields, the audit holds no values', async () => {
    const w = await world();
    for (const role of ['OPERATOR', 'VIEWER'] as const)
      expect(await status(() => controller.put(w.as(role), body))).toBe(403);
    expect(
      await status(() =>
        controller.put(w.as('OWNER'), { ...body, website: 'javascript:x' }),
      ),
    ).toBe(400);
    expect(
      await status(() => controller.put(w.as('OWNER'), { ...body, name: 'a' })),
    ).toBe(400);
    const saved = await controller.put(w.as('ADMIN'), body);
    expect(saved).toEqual({ ...body, name: 'Sayohat Tour' });
    expect(await controller.get(w.as('VIEWER'))).toEqual(saved);
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: w.tenantId },
    });
    // Other config keys survive the save.
    expect(tenant.config).toMatchObject({ billing: { required: true } });
    expect(businessProfileOf(tenant)).toEqual({
      name: 'Sayohat Tour',
      address: body.address,
      phone: body.phone,
      website: body.website,
    });
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { tenantId: w.tenantId, action: 'tenant.profile.updated' },
    });
    expect(audit.safeInputSummary).toEqual({
      filled: 'name,address,phone,website',
    });
    expect(JSON.stringify(audit.safeInputSummary)).not.toContain('998');
  });

  it('owner rules: managers save up to ten, everyone reads, the audit holds only the count', async () => {
    const w = await world();
    const rules = [
      'Chegirma so‘ralsa, operatorga ulang',
      '',
      'Always answer politely',
    ];
    expect(
      await status(() => controller.putRules(w.as('OPERATOR'), { rules })),
    ).toBe(403);
    expect(
      await status(() =>
        controller.putRules(w.as('OWNER'), { rules: Array(11).fill('a') }),
      ),
    ).toBe(400);
    expect(
      await status(() =>
        controller.putRules(w.as('OWNER'), { rules: ['x'.repeat(301)] }),
      ),
    ).toBe(400);
    await controller.put(w.as('OWNER'), body);
    const saved = await controller.putRules(w.as('ADMIN'), { rules });
    expect(saved.rules).toEqual([
      'Chegirma so‘ralsa, operatorga ulang',
      'Always answer politely',
    ]);
    expect((await controller.rules(w.as('VIEWER'))).rules).toEqual(saved.rules);
    // The profile saved before stays.
    expect((await controller.get(w.as('VIEWER'))).phone).toBe(body.phone);
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { tenantId: w.tenantId, action: 'tenant.agent_rules.updated' },
    });
    expect(audit.safeInputSummary).toEqual({ count: 2 });
  });

  it('bot schedule (ADR 089): always by default, managers change it, rules survive', async () => {
    const w = await world();
    expect((await controller.schedule(w.as('VIEWER'))).mode).toBe('always');
    const schedule = {
      mode: 'off_hours',
      days: [5, 1, 1, 2],
      from: '09:00',
      to: '18:00',
    };
    expect(
      await status(() => controller.putSchedule(w.as('OPERATOR'), schedule)),
    ).toBe(403);
    for (const bad of [
      { ...schedule, days: [] },
      { ...schedule, to: '09:00' },
      { ...schedule, from: '24:00' },
      { ...schedule, days: [0] },
      { ...schedule, mode: 'sometimes' },
    ])
      expect(
        await status(() => controller.putSchedule(w.as('OWNER'), bad)),
      ).toBe(400);
    await controller.putRules(w.as('OWNER'), { rules: ['Qoida'] });
    expect(await controller.putSchedule(w.as('ADMIN'), schedule)).toEqual({
      ...schedule,
      days: [1, 2, 5],
    });
    expect((await controller.schedule(w.as('VIEWER'))).days).toEqual([1, 2, 5]);
    expect((await controller.rules(w.as('VIEWER'))).rules).toEqual(['Qoida']);
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { tenantId: w.tenantId, action: 'tenant.bot_schedule.updated' },
    });
    expect(audit.safeInputSummary).toMatchObject({
      mode: 'off_hours',
      days: '1,2,5',
    });
  });

  it('commercial policy (ADR 105): per tenant, managers only, default stored as nothing, audited', async () => {
    const a = await world();
    const b = await world();
    const travel = DOMAIN_PACKS.get('travel@1')!;
    const packBefore = JSON.stringify(travel);
    expect(await controller.commercialPolicy(a.as('VIEWER'))).toEqual({
      effective: {
        priceHandling: 'SHOW_VERIFIED_PRICE',
        discountHandling: 'HANDOVER',
      },
      packDefault: {
        priceHandling: 'SHOW_VERIFIED_PRICE',
        discountHandling: 'HANDOVER',
      },
      override: {},
      discountSourceAvailable: false,
    });
    const choice = { priceHandling: 'HANDOVER', discountHandling: 'HANDOVER' };
    for (const role of ['OPERATOR', 'VIEWER'] as const)
      expect(
        await status(() => controller.putCommercialPolicy(a.as(role), choice)),
      ).toBe(403);
    for (const bad of [
      { priceHandling: 'FREE', discountHandling: null },
      { priceHandling: null },
      { ...choice, extra: 1 },
      // No connector verifies discounts yet: never offered as possible.
      { priceHandling: null, discountHandling: 'SHOW_VERIFIED_DISCOUNT' },
    ])
      expect(
        await status(() => controller.putCommercialPolicy(a.as('OWNER'), bad)),
      ).toBe(400);
    await controller.putRules(a.as('OWNER'), { rules: ['Qoida'] });
    const saved = await controller.putCommercialPolicy(a.as('OWNER'), choice);
    expect(saved.effective).toEqual(choice);
    // HANDOVER for discounts is the pack default: not stored as an override.
    expect(saved.override).toEqual({ priceHandling: 'HANDOVER' });
    await controller.putCommercialPolicy(b.as('ADMIN'), {
      priceHandling: 'SHOW_VERIFIED_PRICE',
      discountHandling: 'DISALLOW',
    });
    // Each tenant sees only its own choice; the shared pack is untouched.
    expect(
      (await controller.commercialPolicy(a.as('VIEWER'))).effective,
    ).toEqual(choice);
    expect(
      (await controller.commercialPolicy(b.as('VIEWER'))).effective,
    ).toEqual({
      priceHandling: 'SHOW_VERIFIED_PRICE',
      discountHandling: 'DISALLOW',
    });
    expect(JSON.stringify(travel)).toBe(packBefore);
    const rowA = await db.tenant.findUniqueOrThrow({
      where: { id: a.tenantId },
    });
    expect(resolveCommercialPolicy(travel, rowA.config).source).toEqual({
      price: 'tenant',
      discount: 'pack',
    });
    // Other settings survive; resetting returns to the pack default.
    expect((await controller.rules(a.as('VIEWER'))).rules).toEqual(['Qoida']);
    const reset = await controller.putCommercialPolicy(a.as('OWNER'), {
      priceHandling: null,
      discountHandling: null,
    });
    expect(reset.override).toEqual({});
    expect(reset.effective.priceHandling).toBe('SHOW_VERIFIED_PRICE');
    const after = await db.tenant.findUniqueOrThrow({
      where: { id: a.tenantId },
    });
    expect(after.config).not.toHaveProperty('commercialPolicy');
    expect(after.config).toHaveProperty('billing');
    expect(
      (await controller.commercialPolicy(b.as('VIEWER'))).effective
        .discountHandling,
    ).toBe('DISALLOW');
    const audit = await db.auditEvent.findFirstOrThrow({
      where: {
        tenantId: a.tenantId,
        action: 'tenant.commercial_policy.updated',
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.actorId).not.toBeNull();
    expect(audit.safeInputSummary).toEqual({
      previousPrice: 'SHOW_VERIFIED_PRICE',
      newPrice: 'HANDOVER',
      previousDiscount: 'HANDOVER',
      newDiscount: 'HANDOVER',
      priceOverride: 'HANDOVER',
      discountOverride: 'default',
    });
    expect(
      await db.auditEvent.count({
        where: {
          tenantId: b.tenantId,
          action: 'tenant.commercial_policy.updated',
        },
      }),
    ).toBe(1);
  });
});
