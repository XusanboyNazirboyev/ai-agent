import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import type { KnowledgeService } from '../knowledge/knowledge.service.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import { ownerClient } from '../persistence/testing/test-clients.js';
import { FAQ_SOURCE_PREFIX } from './faq-writer.service.js';
import { KnowledgeFaqController } from './knowledge-faq.controller.js';
import type { InboxRequest } from './session.guard.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('FAQ tests require agentcore_test');
}

const prisma = ownerClient();
const controller = new KnowledgeFaqController(
  prisma as unknown as PrismaService,
  {} as KnowledgeService,
  undefined,
);

async function tenantWithEntries(): Promise<{
  tenantId: string;
  ids: string[];
}> {
  const suffix = randomUUID();
  const tenant = await prisma.tenant.create({
    data: {
      slug: `faq-${suffix}`,
      name: 'FAQ bulk fixture',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'UTC',
      packKey: 'travel',
      packVersion: '2',
    },
  });
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  await prisma.knowledgeDocument.createMany({
    data: ids.map((id) => ({
      tenantId: tenant.id,
      title: 'Savol?',
      source: `${FAQ_SOURCE_PREFIX}${id}`,
      sourceUpdatedAt: new Date('2026-01-01T00:00:00Z'),
      contentHash: 'x'.repeat(64),
    })),
  });
  return { tenantId: tenant.id, ids };
}

const request = (tenantId: string, role = 'OWNER'): InboxRequest =>
  ({
    principal: { tenantId, operatorId: randomUUID(), role },
  }) as unknown as InboxRequest;

const rows = (
  tenantId: string,
): Promise<
  {
    source: string;
    status: string;
    regulated: boolean;
    sourceUpdatedAt: Date;
  }[]
> =>
  prisma.knowledgeDocument.findMany({
    where: { tenantId },
    select: {
      source: true,
      status: true,
      regulated: true,
      sourceUpdatedAt: true,
    },
  });

afterAll(async () => {
  await prisma.$disconnect();
});

describe('FAQ bulk actions', () => {
  it('marks, unmarks and deletes only the selected entries of this tenant', async () => {
    const mine = await tenantWithEntries();
    const other = await tenantWithEntries();
    const picked = [mine.ids[0]!, mine.ids[1]!, other.ids[0]!];

    expect(
      await controller.bulk(request(mine.tenantId), {
        ids: picked,
        action: 'verify',
      }),
    ).toEqual({ changed: 2 });
    const verified = (await rows(mine.tenantId)).filter((r) => r.regulated);
    expect(verified).toHaveLength(2);
    // Freshness of verified text counts from the moment of the mark.
    expect(verified[0]!.sourceUpdatedAt.getFullYear()).toBeGreaterThan(2025);
    expect((await rows(other.tenantId)).some((r) => r.regulated)).toBe(false);

    await controller.bulk(request(mine.tenantId), {
      ids: picked,
      action: 'unverify',
    });
    expect((await rows(mine.tenantId)).some((r) => r.regulated)).toBe(false);

    expect(
      await controller.bulk(request(mine.tenantId), {
        ids: picked,
        action: 'delete',
      }),
    ).toEqual({ changed: 2 });
    expect(
      (await rows(mine.tenantId)).filter((r) => r.status === 'ACTIVE'),
    ).toHaveLength(1);
    expect(
      (await rows(other.tenantId)).filter((r) => r.status === 'ACTIVE'),
    ).toHaveLength(3);
  });

  it('refuses a role that cannot edit and an unknown action', async () => {
    const { tenantId, ids } = await tenantWithEntries();
    await expect(
      controller.bulk(request(tenantId, 'OPERATOR'), {
        ids,
        action: 'delete',
      }),
    ).rejects.toThrow('Not allowed');
    await expect(
      controller.bulk(request(tenantId), { ids, action: 'drop' }),
    ).rejects.toThrow('Invalid body');
  });
});
