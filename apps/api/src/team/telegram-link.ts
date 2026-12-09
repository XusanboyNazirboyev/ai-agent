import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import { canManageTeam, type TeamRole } from './team-rules.js';
import { generateInviteToken, hashInviteToken } from './invite-token.js';

/**
 * ADR 110: a personal Telegram link for an OWNER or ADMIN. The web session
 * makes a one-time challenge; the person sends `/start <code>` to the
 * tenant's own bot in a private chat; Telegram's `from.id` (never text) is
 * then stored on the operator. Only the code's hash is kept; the code is
 * 32 random bytes (43 base64url characters), so it can never be mistaken for
 * the 48-character operator-group code.
 */
export const TELEGRAM_LINK_TTL_MS = 10 * 60 * 1000;

const CODE = /^[A-Za-z0-9_-]{43}$/u;
const BOT_NAME = /^@([A-Za-z0-9_]{5,64})$/u;

export function generateLinkCode(): string {
  return generateInviteToken();
}
export const hashLinkCode = hashInviteToken;

export function plausibleLinkCode(code: unknown): code is string {
  return typeof code === 'string' && CODE.test(code);
}

export function linkExpiry(now: Date): Date {
  return new Date(now.getTime() + TELEGRAM_LINK_TTL_MS);
}

/** The bot's username from the channel account's shown name ("@name"). */
export function botUsername(displayName: string | null): string | null {
  return BOT_NAME.exec(displayName ?? '')?.[1] ?? null;
}

export function linkDeepLink(username: string, code: string): string {
  return `https://t.me/${username}?start=${code}`;
}

export type LinkLanguage = 'uz' | 'ru' | 'en';

/** Telegram's `language_code` (IETF tag) to one of the UI languages. */
export function linkLanguage(languageCode: string | undefined): LinkLanguage {
  const base = (languageCode ?? '').toLowerCase().split('-')[0];
  return base === 'uz' || base === 'ru' ? base : 'en';
}

export type LinkReply = 'linked' | 'invalid' | 'taken';

const REPLIES: Record<LinkLanguage, Record<LinkReply, string>> = {
  uz: {
    linked: '✅ Telegram hisobingiz ulandi.',
    invalid:
      'Havola eskirgan yoki allaqachon ishlatilgan. Jamoa sahifasidan yangisini oling.',
    taken: 'Bu Telegram hisobi allaqachon boshqa xodimga ulangan.',
  },
  ru: {
    linked: '✅ Ваш аккаунт Telegram подключён.',
    invalid:
      'Ссылка устарела или уже использована. Получите новую на странице «Команда».',
    taken: 'Этот аккаунт Telegram уже подключён к другому сотруднику.',
  },
  en: {
    linked: '✅ Your Telegram account is linked.',
    invalid:
      'This link has expired or was already used. Get a new one on the Team page.',
    taken: 'This Telegram account is already linked to another team member.',
  },
};

export function linkReplyText(
  reply: LinkReply,
  languageCode: string | undefined,
): string {
  return REPLIES[linkLanguage(languageCode)][reply];
}

export type CreateLinkRefusal =
  'FORBIDDEN' | 'OWNER_ONLY' | 'NOT_FOUND' | 'NOT_LINKABLE';

export interface CreatedLink {
  /** The plain code: returned once, never stored or logged. */
  readonly code: string;
  readonly expiresAt: Date;
  readonly botUsername: string | null;
  readonly url: string | null;
}

const MANAGER_ROLES: TeamRole[] = ['OWNER', 'ADMIN'];

/**
 * A challenge for `targetOperatorId`: the actor themselves, or (OWNER only,
 * so an ADMIN cannot take over an OWNER's identity) another active OWNER or
 * ADMIN. Earlier open challenges of that person are revoked.
 */
export async function createTelegramLink(
  prisma: PrismaService,
  input: {
    readonly tenantId: string;
    readonly actor: { readonly operatorId: string; readonly role: TeamRole };
    readonly targetOperatorId: string;
    readonly now?: Date;
  },
): Promise<CreatedLink | CreateLinkRefusal> {
  const { tenantId, actor, targetOperatorId } = input;
  const now = input.now ?? new Date();
  if (!canManageTeam(actor.role)) return 'FORBIDDEN';
  if (targetOperatorId !== actor.operatorId && actor.role !== 'OWNER')
    return 'OWNER_ONLY';
  const code = generateLinkCode();
  const expiresAt = linkExpiry(now);
  return prisma.$transaction(async (tx) => {
    const target = await tx.operator.findFirst({
      where: { tenantId, id: targetOperatorId },
      select: { role: true, isActive: true },
    });
    if (!target) return 'NOT_FOUND' as const;
    if (!target.isActive || !MANAGER_ROLES.includes(target.role))
      return 'NOT_LINKABLE' as const;
    const account = await tx.channelAccount.findFirst({
      where: {
        tenantId,
        channelType: 'telegram',
        status: 'ACTIVE',
        displayName: { startsWith: '@' },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, displayName: true },
    });
    const username = botUsername(account?.displayName ?? null);
    await tx.operatorTelegramLink.updateMany({
      where: {
        tenantId,
        operatorId: targetOperatorId,
        usedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    const row = await tx.operatorTelegramLink.create({
      data: {
        tenantId,
        operatorId: targetOperatorId,
        channelAccountId: username ? (account?.id ?? null) : null,
        codeHash: hashLinkCode(code),
        expiresAt,
        createdByOperatorId: actor.operatorId,
      },
      select: { id: true },
    });
    await tx.auditEvent.create({
      data: {
        tenantId,
        actorType: 'OPERATOR',
        actorId: actor.operatorId,
        action: 'team.telegram_link_created',
        entityType: 'operator',
        entityId: targetOperatorId,
        safeInputSummary: {
          linkId: row.id,
          forSelf: String(targetOperatorId === actor.operatorId),
        },
      },
    });
    return {
      code,
      expiresAt,
      botUsername: username,
      url: username ? linkDeepLink(username, code) : null,
    };
  });
}

export type ConsumeResult = 'linked' | 'invalid' | 'taken' | 'unmatched';

/**
 * A private-chat `/start <code>` for the account `channelAccountId` of
 * `tenantId` (both from the webhook route, never from the text). `unmatched`
 * means no challenge has this code in this tenant: the caller treats the
 * message as ordinary customer text. Everything else is answered and never
 * reaches customer intake.
 */
export async function consumeTelegramLink(
  prisma: PrismaService,
  input: {
    readonly tenantId: string;
    readonly channelAccountId: string;
    readonly telegramUserId: string;
    readonly code: string;
    readonly now?: Date;
  },
): Promise<ConsumeResult> {
  const { tenantId, channelAccountId, telegramUserId } = input;
  const now = input.now ?? new Date();
  if (!plausibleLinkCode(input.code)) return 'unmatched';
  const link = await prisma.operatorTelegramLink.findFirst({
    where: { tenantId, codeHash: hashLinkCode(input.code) },
    select: {
      id: true,
      operatorId: true,
      channelAccountId: true,
      expiresAt: true,
      usedAt: true,
      revokedAt: true,
    },
  });
  if (!link) return 'unmatched';
  // The refusal is audited once per challenge: it is retired on the first
  // refusal that writes it, so repeated attempts cannot flood the audit log.
  const refuse = async (
    reason: string,
    result: 'invalid' | 'taken',
    retire = true,
  ): Promise<ConsumeResult> => {
    const first =
      !retire ||
      (
        await prisma.operatorTelegramLink.updateMany({
          where: { id: link.id, tenantId, revokedAt: null, usedAt: null },
          data: { revokedAt: now },
        })
      ).count === 1;
    if (first)
      await prisma.auditEvent.create({
        data: {
          tenantId,
          actorType: 'SYSTEM',
          action: 'team.telegram_link_refused',
          entityType: 'operator',
          entityId: link.operatorId,
          safeInputSummary: { linkId: link.id, reason },
        },
      });
    return result;
  };
  if (link.usedAt) {
    // Telegram redelivered the update that already linked this person:
    // answer "linked" again instead of "already used".
    const same = await prisma.operator.findFirst({
      where: { tenantId, id: link.operatorId, telegramUserId },
      select: { id: true },
    });
    return same ? 'linked' : 'invalid';
  }
  if (link.revokedAt) return 'invalid';
  if (link.expiresAt <= now) return refuse('expired', 'invalid');
  if (link.channelAccountId && link.channelAccountId !== channelAccountId)
    return 'invalid';
  let outcome: 'linked' | 'taken' | 'operator' | 'raced';
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const operator = await tx.operator.findFirst({
        where: {
          tenantId,
          id: link.operatorId,
          isActive: true,
          role: { in: MANAGER_ROLES },
        },
        select: { id: true },
      });
      if (!operator) return 'operator' as const;
      const other = await tx.operator.findFirst({
        where: { tenantId, telegramUserId, NOT: { id: link.operatorId } },
        select: { id: true },
      });
      if (other) return 'taken' as const;
      const claimed = await tx.operatorTelegramLink.updateMany({
        where: {
          id: link.id,
          tenantId,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) return 'raced' as const;
      await tx.operator.updateMany({
        where: { tenantId, id: link.operatorId },
        data: { telegramUserId },
      });
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorType: 'OPERATOR',
          actorId: link.operatorId,
          action: 'team.telegram_linked',
          entityType: 'operator',
          entityId: link.operatorId,
          safeInputSummary: { linkId: link.id },
        },
      });
      return 'linked' as const;
    });
  } catch (error) {
    // A concurrent link of the same Telegram id lost the unique index race.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      return refuse('duplicate_id', 'taken', false);
    throw error;
  }
  if (outcome === 'linked') return 'linked';
  if (outcome === 'taken') return refuse('duplicate_id', 'taken', false);
  return refuse(
    outcome === 'operator' ? 'operator_unavailable' : 'raced',
    'invalid',
  );
}

/** Clears an operator's Telegram id. OWNER/ADMIN; an ADMIN cannot touch an OWNER. */
export async function unlinkTelegram(
  prisma: PrismaService,
  input: {
    readonly tenantId: string;
    readonly actor: { readonly operatorId: string; readonly role: TeamRole };
    readonly targetOperatorId: string;
  },
): Promise<'OK' | 'FORBIDDEN' | 'OWNER_ONLY' | 'NOT_FOUND'> {
  const { tenantId, actor, targetOperatorId } = input;
  if (!canManageTeam(actor.role)) return 'FORBIDDEN';
  return prisma.$transaction(async (tx) => {
    const target = await tx.operator.findFirst({
      where: { tenantId, id: targetOperatorId },
      select: { role: true, telegramUserId: true },
    });
    if (!target) return 'NOT_FOUND' as const;
    if (target.role === 'OWNER' && actor.role !== 'OWNER')
      return 'OWNER_ONLY' as const;
    const now = new Date();
    await tx.operatorTelegramLink.updateMany({
      where: {
        tenantId,
        operatorId: targetOperatorId,
        usedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    if (target.telegramUserId === null) return 'OK' as const;
    await tx.operator.updateMany({
      where: { tenantId, id: targetOperatorId },
      data: { telegramUserId: null },
    });
    await tx.auditEvent.create({
      data: {
        tenantId,
        actorType: 'OPERATOR',
        actorId: actor.operatorId,
        action: 'team.telegram_unlinked',
        entityType: 'operator',
        entityId: targetOperatorId,
        safeInputSummary: {
          forSelf: String(targetOperatorId === actor.operatorId),
        },
      },
    });
    return 'OK' as const;
  });
}
