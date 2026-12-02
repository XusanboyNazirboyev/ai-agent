import type { PrismaClient } from '../generated/prisma/client.js';

/**
 * Owner 2026-12-02: an account another workspace disconnected (switched off,
 * its tokens deleted) goes to the workspace that proves control of it now.
 * The old row keeps its conversations under a released id, which frees the
 * (channelType, externalAccountId) key. Returns false when the account is
 * still that workspace's: the caller refuses ALREADY_CONNECTED, as before.
 */
export async function releaseDisconnected(
  db: Pick<PrismaClient, 'channelAccount' | 'channelSecret'>,
  account: { id: string; tenantId: string; status: string },
  tokenPurposes: readonly string[],
): Promise<boolean> {
  if (account.status !== 'DISABLED') return false;
  const tokens = await db.channelSecret.count({
    where: {
      tenantId: account.tenantId,
      channelAccountId: account.id,
      purpose: { in: [...tokenPurposes] },
    },
  });
  if (tokens > 0) return false;
  const released = await db.channelAccount.updateMany({
    where: { id: account.id, tenantId: account.tenantId, status: 'DISABLED' },
    data: { externalAccountId: `released:${account.id}` },
  });
  return released.count === 1;
}
