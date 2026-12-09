import { Injectable, Logger } from '@nestjs/common';
import type { FaqSuggestion } from '../../generated/prisma/client.js';
import {
  TelegramBotApi,
  type InlineButton,
} from '../../handover/telegram-bot-api.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { linkLanguage, type LinkLanguage } from '../../team/telegram-link.js';
import {
  FAQ_ANSWER_MAX,
  FAQ_QUESTION_MAX,
} from '../../webinbox/faq-writer.service.js';
import {
  SuggestionDecisions,
  type DecisionResult,
} from '../../webinbox/suggestion-decisions.service.js';
import {
  encodeKnowledgeAction,
  isKnowledgeCallback,
  parseKnowledgeAction,
  parseKnowledgeCommand,
  type KnowledgeAction,
} from './knowledge-callbacks.js';
import type {
  NormalizedTelegramCallback,
  NormalizedTelegramText,
} from './telegram-normalizer.js';

export const PAGE_SIZE = 5;
export const EDIT_TTL_MS = 10 * 60 * 1000;
const MAX_STATE = 500;

type Msg =
  | 'help'
  | 'refused'
  | 'empty'
  | 'noAnswer'
  | 'approved'
  | 'dismissed'
  | 'gone'
  | 'failed'
  | 'editAsk'
  | 'edited'
  | 'tooLong'
  | 'duplicate'
  | 'approve'
  | 'edit'
  | 'dismiss'
  | 'prev'
  | 'next'
  | 'page'
  | 'question'
  | 'answer'
  | 'language'
  | 'evidence'
  | 'source';

const TEXT: Record<LinkLanguage, Record<Msg, string>> = {
  en: {
    help: 'Knowledge suggestions\n/pending - review suggested answers\n/help - this list',
    refused: 'Only an active owner or admin can do this.',
    empty: 'No pending suggestions.',
    noAnswer: 'No answer: hard fact, write your own',
    approved: 'Approved and published.',
    dismissed: 'Dismissed.',
    gone: 'Already handled or not found.',
    failed: 'Could not complete this now. Try again later.',
    editAsk: 'Reply with the new answer for:',
    edited: 'Answer saved. Approve it?',
    tooLong:
      'Too long: the answer is at most 600 characters. Send a shorter one.',
    duplicate: 'A suggestion with this question already exists.',
    approve: 'Approve',
    edit: 'Edit',
    dismiss: 'Dismiss',
    prev: 'Previous',
    next: 'Next',
    page: 'Page',
    question: 'Question',
    answer: 'Answer',
    language: 'Language',
    evidence: 'Evidence',
    source: 'Source',
  },
  ru: {
    help: 'Предложения для базы знаний\n/pending - проверить предложенные ответы\n/help - этот список',
    refused: 'Это доступно только активному владельцу или администратору.',
    empty: 'Нет предложений на проверку.',
    noAnswer: 'Нет ответа: точные данные, напишите свой',
    approved: 'Одобрено и опубликовано.',
    dismissed: 'Отклонено.',
    gone: 'Уже обработано или не найдено.',
    failed: 'Сейчас не получилось. Попробуйте позже.',
    editAsk: 'Ответьте новым ответом на вопрос:',
    edited: 'Ответ сохранён. Одобрить?',
    tooLong: 'Слишком длинно: ответ не больше 600 символов. Пришлите короче.',
    duplicate: 'Предложение с таким вопросом уже есть.',
    approve: 'Одобрить',
    edit: 'Изменить',
    dismiss: 'Отклонить',
    prev: 'Назад',
    next: 'Далее',
    page: 'Страница',
    question: 'Вопрос',
    answer: 'Ответ',
    language: 'Язык',
    evidence: 'Подтверждений',
    source: 'Источник',
  },
  uz: {
    help: 'Bilimlar bazasi takliflari\n/pending - taklif qilingan javoblarni ko‘rish\n/help - shu ro‘yxat',
    refused: 'Buni faqat faol egasi yoki administrator qila oladi.',
    empty: 'Ko‘rib chiqiladigan takliflar yo‘q.',
    noAnswer: 'Javob yo‘q: aniq ma’lumot, o‘zingiz yozing',
    approved: 'Tasdiqlandi va e’lon qilindi.',
    dismissed: 'Rad etildi.',
    gone: 'Allaqachon ko‘rib chiqilgan yoki topilmadi.',
    failed: 'Hozir bajarib bo‘lmadi. Keyinroq urinib ko‘ring.',
    editAsk: 'Quyidagi savol uchun yangi javobni yozing:',
    edited: 'Javob saqlandi. Tasdiqlaysizmi?',
    tooLong: 'Juda uzun: javob 600 belgidan oshmasin. Qisqaroq yuboring.',
    duplicate: 'Bu savolga ega taklif allaqachon bor.',
    approve: 'Tasdiqlash',
    edit: 'Tahrirlash',
    dismiss: 'Rad etish',
    prev: 'Oldingi',
    next: 'Keyingi',
    page: 'Sahifa',
    question: 'Savol',
    answer: 'Javob',
    language: 'Til',
    evidence: 'Dalillar',
    source: 'Manba',
  },
};

interface EditState {
  readonly suggestionId: string;
  readonly operatorId: string;
  readonly expiresAt: number;
}

type Update = NormalizedTelegramText | NormalizedTelegramCallback;
type Reply = (
  text: string,
  options?: { buttons?: InlineButton[][]; forceReply?: boolean },
) => Promise<unknown>;

/**
 * ADR 111: a linked OWNER/ADMIN reviews FAQ suggestions in a private chat
 * with the tenant's own bot. It only claims `/help`, `/pending`, callbacks
 * with our prefix, and the one message that answers an Edit prompt; everything
 * else stays customer intake. Identity is `Operator.telegramUserId`
 * re-loaded under the route's tenant at every action; ids in text or callback
 * data are pointers, never authority.
 */
@Injectable()
export class TelegramKnowledgeRouter {
  private readonly logger = new Logger(TelegramKnowledgeRouter.name);
  // shortcut: in-process state; a second API instance would not see it, so an
  // edit reply must reach the instance that asked (single instance today).
  private readonly edits = new Map<string, EditState>();
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly decisions: SuggestionDecisions,
    private readonly bot: TelegramBotApi,
  ) {}

  /** True when the update was claimed (and answered); false leaves it to intake. */
  async handle(
    channel: { tenantId: string; channelAccountId: string },
    update: Update,
    now: number = Date.now(),
  ): Promise<boolean> {
    const stateKey = `${channel.tenantId}:${update.userId}`;
    const command =
      update.kind === 'text' ? parseKnowledgeCommand(update.text) : undefined;
    const callback =
      update.kind === 'callback' && isKnowledgeCallback(update.data);
    const editing =
      update.kind === 'text' &&
      !command &&
      this.liveEdit(stateKey, now) !== undefined;
    // The text that answered an Edit prompt, delivered again: not customer text.
    const redelivered =
      update.kind === 'text' &&
      this.seenAlready(`${stateKey}:${update.messageId}`, now);
    if (redelivered) return true;
    if (!command && !callback && !editing) return false;
    if (update.chatId !== update.userId) return false;

    const lang = linkLanguage(update.languageCode);
    const t = TEXT[lang];
    const reply: Reply = (text, options) =>
      this.bot.sendMessage({
        chatId: update.chatId,
        text,
        channelAccountId: channel.channelAccountId,
        ...options,
      });
    const answer = (text: string): Promise<void> =>
      update.kind === 'callback'
        ? this.bot.answerCallbackQuery(
            update.callbackId,
            text,
            channel.channelAccountId,
          )
        : reply(text).then(() => undefined);
    try {
      const operator = await this.prisma.operator.findFirst({
        where: { tenantId: channel.tenantId, telegramUserId: update.userId },
        select: { id: true, role: true, isActive: true },
      });
      if (!operator) {
        if (!callback) return false;
        await answer(t.refused);
        return true;
      }
      if (
        !operator.isActive ||
        (operator.role !== 'OWNER' && operator.role !== 'ADMIN')
      ) {
        this.edits.delete(stateKey);
        await answer(t.refused);
        return true;
      }
      const by = { tenantId: channel.tenantId, operatorId: operator.id };
      if (update.kind === 'callback') {
        const action = parseKnowledgeAction(update.data);
        if (!action) await answer(t.gone);
        else
          await this.action(
            by,
            channel.channelAccountId,
            action,
            update,
            t,
            reply,
            answer,
            stateKey,
            now,
          );
        return true;
      }
      if (command === 'help') await reply(t.help);
      else if (command === 'pending') await this.page(by.tenantId, 0, t, reply);
      else await this.consumeEdit(by, update, stateKey, t, reply, now);
    } catch (error) {
      // Code only: never answer text, ids or provider messages in logs.
      this.logger.warn(
        JSON.stringify({
          event: 'telegram.knowledge_router_failed',
          channelAccount: channel.channelAccountId,
          error: error instanceof Error ? error.name : 'unknown',
        }),
      );
      await answer(t.failed).catch(() => undefined);
    }
    return true;
  }

  private liveEdit(key: string, now: number): EditState | undefined {
    const state = this.edits.get(key);
    if (state && state.expiresAt <= now) this.edits.delete(key);
    return this.edits.get(key);
  }

  private setEdit(key: string, state: EditState, now: number): void {
    for (const [k, v] of this.edits)
      if (v.expiresAt <= now) this.edits.delete(k);
    if (this.edits.size >= MAX_STATE)
      this.edits.delete(this.edits.keys().next().value!);
    this.edits.set(key, state);
  }

  private async action(
    by: { tenantId: string; operatorId: string },
    channelAccountId: string,
    action: KnowledgeAction,
    update: NormalizedTelegramCallback,
    t: Record<Msg, string>,
    reply: Reply,
    answer: (text: string) => Promise<void>,
    stateKey: string,
    now: number,
  ): Promise<void> {
    if (action.kind === 'page') {
      await answer(`${t.page} ${action.page + 1}`);
      await this.page(by.tenantId, action.page, t, reply);
      return;
    }
    const done = async (result: DecisionResult, ok: string): Promise<void> => {
      if (result === 'OK') {
        await this.bot
          .editReplyMarkup(
            update.chatId,
            update.messageId,
            [],
            channelAccountId,
          )
          .catch(() => undefined);
      }
      await answer(
        result === 'OK'
          ? ok
          : result === 'ANSWER_REQUIRED'
            ? t.noAnswer
            : result === 'DUPLICATE'
              ? t.duplicate
              : t.gone,
      );
    };
    if (action.kind === 'approve')
      return done(await this.decisions.approve(by, action.id), t.approved);
    if (action.kind === 'dismiss')
      return done(await this.decisions.dismiss(by, action.id), t.dismissed);
    const row = await this.prisma.faqSuggestion.findFirst({
      where: { tenantId: by.tenantId, id: action.id, status: 'PENDING' },
      select: { id: true, question: true },
    });
    if (!row) return answer(t.gone);
    this.setEdit(
      stateKey,
      {
        suggestionId: row.id,
        operatorId: by.operatorId,
        expiresAt: now + EDIT_TTL_MS,
      },
      now,
    );
    await answer(t.edit);
    await reply(`${t.editAsk}\n${row.question}`, { forceReply: true });
  }

  private async consumeEdit(
    by: { tenantId: string; operatorId: string },
    update: NormalizedTelegramText,
    stateKey: string,
    t: Record<Msg, string>,
    reply: Reply,
    now: number,
  ): Promise<void> {
    const state = this.liveEdit(stateKey, now);
    if (!state || state.operatorId !== by.operatorId) return;
    const text = update.text.replace(/\s+/gu, ' ').trim();
    if (text.length > FAQ_ANSWER_MAX) {
      await reply(t.tooLong);
      return;
    }
    this.edits.delete(stateKey);
    this.seen.set(`${stateKey}:${update.messageId}`, now + EDIT_TTL_MS);
    const result = await this.decisions.edit(by, state.suggestionId, {
      answer: text,
    });
    if (result !== 'OK') {
      await reply(t.gone);
      return;
    }
    await reply(t.edited);
    const row = await this.prisma.faqSuggestion.findFirst({
      where: { tenantId: by.tenantId, id: state.suggestionId },
    });
    if (row) await reply(...this.cardArgs(row, t));
  }

  private seenAlready(key: string, now: number): boolean {
    for (const [k, v] of this.seen) if (v <= now) this.seen.delete(k);
    return this.seen.has(key);
  }

  private cardArgs(
    row: FaqSuggestion,
    t: Record<Msg, string>,
  ): [string, { buttons: InlineButton[][] }] {
    const lines = [
      `${t.question}: ${row.question.slice(0, FAQ_QUESTION_MAX)}`,
      `${t.answer}: ${row.answer ?? t.noAnswer}`,
      `${t.language}: ${row.language} | ${t.evidence}: ${row.evidenceCount} | ${t.source}: ${row.source.toLowerCase()}`,
    ];
    const button = (
      label: string,
      kind: 'approve' | 'edit' | 'dismiss',
    ): InlineButton => ({
      text: label,
      callbackData: encodeKnowledgeAction({ kind, id: row.id }),
    });
    return [
      lines.join('\n'),
      {
        buttons: [
          [
            ...(row.answer ? [button(t.approve, 'approve')] : []),
            button(t.edit, 'edit'),
            button(t.dismiss, 'dismiss'),
          ],
        ],
      },
    ];
  }

  private async page(
    tenantId: string,
    requested: number,
    t: Record<Msg, string>,
    reply: Reply,
  ): Promise<void> {
    const where = { tenantId, status: 'PENDING' as const };
    const total = await this.prisma.faqSuggestion.count({ where });
    if (total === 0) {
      await reply(t.empty);
      return;
    }
    const pages = Math.ceil(total / PAGE_SIZE);
    const page = Math.min(requested, pages - 1);
    const rows = await this.prisma.faqSuggestion.findMany({
      where,
      orderBy: [
        { evidenceCount: 'desc' },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      skip: page * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    for (const row of rows) await reply(...this.cardArgs(row, t));
    const nav: InlineButton[] = [
      ...(page > 0
        ? [
            {
              text: t.prev,
              callbackData: encodeKnowledgeAction({
                kind: 'page',
                page: page - 1,
              }),
            },
          ]
        : []),
      ...(page < pages - 1
        ? [
            {
              text: t.next,
              callbackData: encodeKnowledgeAction({
                kind: 'page',
                page: page + 1,
              }),
            },
          ]
        : []),
    ];
    await reply(
      `${t.page} ${page + 1}/${pages}`,
      nav.length > 0 ? { buttons: [nav] } : undefined,
    );
  }
}
