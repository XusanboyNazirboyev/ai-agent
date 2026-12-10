import { Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { redactPii } from '../core/agent/redaction.js';
import { encodeKnowledgeAction } from '../channels/telegram/knowledge-callbacks.js';
import { outboxWritten } from '../channels/telegram/outbox-signal.js';
import { TelegramApiError } from '../channels/telegram/telegram-sender.js';
import type { InlineButton } from '../handover/telegram-bot-api.js';
import type { OperatorNotifier } from '../handover/operator-notifier.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import type { SuggestionSource } from './faq-suggestion-store.js';
import type { LearningState } from './learning-state.js';

/**
 * ADR 112: one Telegram notice per learning run per recipient, sent through
 * the outbox. The message carries a count, the source and up to three
 * redacted question titles; never answers, transcripts or contacts.
 */
export const KNOWLEDGE_PROPOSALS_EVENT = 'knowledge.proposals';
const MAX_TITLES = 3;
const TITLE_LENGTH = 70;
const logger = new Logger('KnowledgeProposals');

type Lang = 'uz' | 'ru' | 'en';
const TEXT: Record<
  Lang,
  { head: (n: number, source: string) => string; open: string }
> = {
  uz: {
    head: (n, s) => `Bilimlar bazasi uchun yangi takliflar: ${n} (${s})`,
    open: 'Takliflarni ko‘rish',
  },
  ru: {
    head: (n, s) => `Новые предложения для базы знаний: ${n} (${s})`,
    open: 'Открыть предложения',
  },
  en: {
    head: (n, s) => `New knowledge suggestions: ${n} (${s})`,
    open: 'Review suggestions',
  },
};
const SOURCE: Record<SuggestionSource, string> = {
  IMPORT_INSTAGRAM: 'Instagram',
  IMPORT_FACEBOOK: 'Facebook',
  CONVERSATIONS: 'chats',
};
const CHATS: Record<Lang, string> = {
  uz: 'suhbatlar',
  ru: 'чаты',
  en: 'chats',
};

export function proposalMessage(
  lang: Lang,
  input: {
    count: number;
    source: SuggestionSource;
    titles: readonly string[];
  },
): { text: string; buttons: InlineButton[][] } {
  const t = TEXT[lang];
  const source =
    input.source === 'CONVERSATIONS' ? CHATS[lang] : SOURCE[input.source];
  const lines = input.titles.slice(0, MAX_TITLES).map((q) => {
    const clean = redactPii(q.replace(/\s+/gu, ' ').trim(), TITLE_LENGTH);
    return `• ${clean}`;
  });
  return {
    text: [t.head(input.count, source), ...lines].join('\n'),
    buttons: [
      [
        {
          text: t.open,
          callbackData: encodeKnowledgeAction({ kind: 'page', page: 0 }),
        },
      ],
    ],
  };
}

const audit = (
  prisma: PrismaService,
  tenantId: string,
  action: string,
  entityId: string,
  summary: Prisma.InputJsonObject,
): Promise<unknown> =>
  prisma.auditEvent.create({
    data: {
      tenantId,
      actorType: 'SYSTEM',
      action,
      entityType: 'knowledge_proposals',
      entityId,
      safeInputSummary: summary,
    },
  });

/**
 * Called after the learning writes committed (it never runs inside their
 * transaction). A failure here only logs a code: the run is already done.
 */
export async function enqueueProposalNotices(
  prisma: PrismaService,
  state: LearningState,
  tenantId: string,
  runId: string,
  source: SuggestionSource,
  fresh: readonly string[],
): Promise<void> {
  if (fresh.length === 0) return;
  try {
    const admins = await state.notifyAdmins(tenantId);
    const recipients = await prisma.operator.findMany({
      where: {
        tenantId,
        isActive: true,
        telegramUserId: { not: null },
        role: { in: admins ? ['OWNER', 'ADMIN'] : ['OWNER'] },
      },
      select: { id: true },
    });
    if (recipients.length === 0) {
      await audit(prisma, tenantId, 'knowledge.proposals_skipped', runId, {
        code: 'NO_RECIPIENT',
        count: fresh.length,
      });
      return;
    }
    const created = await prisma.outboxEvent.createMany({
      data: recipients.map((r) => ({
        tenantId,
        type: KNOWLEDGE_PROPOSALS_EVENT,
        aggregateType: 'tenant',
        aggregateId: tenantId,
        idempotencyKey: `kproposals:${tenantId}:${runId}:${r.id}:proposals`,
        payload: {
          operatorId: r.id,
          source,
          count: fresh.length,
          ids: fresh.slice(0, MAX_TITLES),
        } satisfies Prisma.InputJsonObject,
      })),
      skipDuplicates: true,
    });
    if (created.count > 0) {
      await audit(prisma, tenantId, 'knowledge.proposals_queued', runId, {
        count: fresh.length,
        source,
        recipients: created.count,
      });
      outboxWritten();
    }
  } catch {
    logger.warn(
      JSON.stringify({ event: 'knowledge_proposals_enqueue_failed' }),
    );
  }
}

/** Delivers one queued notice; throws only for retryable send failures. */
export async function deliverProposalNotice(
  prisma: PrismaService,
  notifier: OperatorNotifier,
  event: { outboxId: string; tenantId: string; payload: Prisma.JsonValue },
): Promise<void> {
  const { tenantId, outboxId } = event;
  const done = await prisma.auditEvent.findFirst({
    where: {
      tenantId,
      entityId: outboxId,
      action: {
        in: ['knowledge.proposals_sent', 'knowledge.proposals_failed'],
      },
    },
    select: { id: true },
  });
  if (done) return; // a redelivered job never posts twice
  const fail = (code: string): Promise<unknown> =>
    audit(prisma, tenantId, 'knowledge.proposals_failed', outboxId, { code });
  const p = (
    event.payload && typeof event.payload === 'object' ? event.payload : {}
  ) as {
    operatorId?: unknown;
    source?: unknown;
    count?: unknown;
    ids?: unknown;
  };
  const source = p.source as SuggestionSource;
  if (
    typeof p.operatorId !== 'string' ||
    typeof p.source !== 'string' ||
    !(source in SOURCE) ||
    !Array.isArray(p.ids)
  ) {
    await fail('BAD_PAYLOAD');
    return;
  }
  // Role, status and link are re-checked now, not trusted from enqueue time.
  const operator = await prisma.operator.findFirst({
    where: { tenantId, id: p.operatorId },
    select: { role: true, isActive: true, telegramUserId: true },
  });
  let allowed = operator?.role === 'OWNER';
  if (operator?.role === 'ADMIN') {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { config: true },
    });
    allowed =
      (tenant.config as { learning?: { notifyAdmins?: boolean } } | null)
        ?.learning?.notifyAdmins === true;
  }
  if (!operator || !operator.isActive || !operator.telegramUserId || !allowed) {
    await fail('RECIPIENT_INELIGIBLE');
    return;
  }
  const link = await prisma.operatorTelegramLink.findFirst({
    where: { tenantId, operatorId: p.operatorId, usedAt: { not: null } },
    orderBy: { usedAt: 'desc' },
    select: { channelAccountId: true },
  });
  const accounts = await prisma.channelAccount.findMany({
    where: { tenantId, channelType: 'telegram', status: 'ACTIVE' },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const account =
    accounts.find((a) => a.id === link?.channelAccountId) ?? accounts[0];
  if (!account) {
    await fail('NO_BOT');
    return;
  }
  const rows = await prisma.faqSuggestion.findMany({
    where: {
      tenantId,
      id: { in: p.ids.filter((i): i is string => typeof i === 'string') },
      status: 'PENDING',
    },
    select: { question: true },
    orderBy: { id: 'asc' },
  });
  if (rows.length === 0) {
    await fail('NOTHING_PENDING');
    return;
  }
  // shortcut: no recipient language is stored (ADR 110 keeps none); Uzbek Latin is the default.
  const count = typeof p.count === 'number' ? p.count : rows.length;
  const { text, buttons } = proposalMessage('uz', {
    count,
    source,
    titles: rows.map((r) => r.question),
  });
  try {
    await notifier.postDirect(
      operator.telegramUserId,
      text,
      account.id,
      buttons,
    );
  } catch (error) {
    if (
      error instanceof TelegramApiError &&
      error.errorCode !== 429 &&
      error.errorCode < 500
    ) {
      await fail(`telegram_api_${error.errorCode}`);
      return;
    }
    throw error;
  }
  // The message is out: a failed audit write must not make the job retry and send it twice.
  await audit(prisma, tenantId, 'knowledge.proposals_sent', outboxId, {
    count,
    source,
  }).catch(() => logger.warn('knowledge.proposals_sent audit write failed'));
}

export async function proposalNoticeExhausted(
  prisma: PrismaService,
  event: { outboxId: string; tenantId: string },
): Promise<void> {
  await audit(
    prisma,
    event.tenantId,
    'knowledge.proposals_failed',
    event.outboxId,
    { code: 'retries_exhausted' },
  );
}
