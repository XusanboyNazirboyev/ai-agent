import { randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { FaqSuggestion } from '../../generated/prisma/client.js';
import {
  TelegramBotApi,
  type InlineButton,
} from '../../handover/telegram-bot-api.js';
import { answerHasHardFact } from '../../core/knowledge/faq-extractor.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { linkLanguage, type LinkLanguage } from '../../team/telegram-link.js';
import {
  FaqWriter,
  FAQ_ANSWER_MAX,
  FAQ_QUESTION_MAX,
  FAQ_SOURCE_PREFIX,
} from '../../webinbox/faq-writer.service.js';
import {
  SuggestionDecisions,
  type DecisionResult,
} from '../../webinbox/suggestion-decisions.service.js';
import { parseAddText } from './knowledge-add.js';
import {
  ADD_MODE,
  KnowledgeEditState,
  type Draft,
  type EditState,
} from './knowledge-edit-state.js';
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
  | 'empty_answer'
  | 'cancelled'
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
  | 'source'
  | 'addAsk'
  | 'addFormat'
  | 'addQuestionLong'
  | 'addAnswerLong'
  | 'preview'
  | 'previewNote'
  | 'hardFact'
  | 'save'
  | 'redo'
  | 'discard'
  | 'saved'
  | 'limit'
  | 'summary'
  | 'summaryFaq'
  | 'summaryDocs'
  | 'summaryPending'
  | 'summaryHint';

const TEXT: Record<LinkLanguage, Record<Msg, string>> = {
  en: {
    help: 'Knowledge base\n/pending - review suggested answers\n/add - add a question and answer\n/knowledge - summary\n/help - this list',
    refused: 'Only an active owner or admin can do this.',
    empty: 'No pending suggestions.',
    noAnswer: 'No answer: hard fact, write your own',
    approved: 'Approved and published.',
    dismissed: 'Dismissed.',
    gone: 'Already handled or not found.',
    failed: 'Could not complete this now. Try again later.',
    editAsk: 'Reply with the new answer for:',
    empty_answer: 'The answer is empty. Send the answer text, or /cancel.',
    cancelled: 'Cancelled.',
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
    addAsk:
      'Send the question on the first line and the answer below it (or "Question? Answer"). Question up to 200, answer up to 600 characters. /cancel to stop.',
    addFormat:
      'Could not read this. Put the question on the first line and the answer below it, or write "Question? Answer".',
    addQuestionLong: 'The question is too long (at most 200 characters).',
    addAnswerLong: 'The answer is too long (at most 600 characters).',
    preview: 'New knowledge entry',
    previewNote:
      'The text is sent to the embedding provider and customers may be shown the answer as written.',
    hardFact:
      'Warning: the answer contains a number or date; the bot will quote it as written.',
    save: 'Save',
    redo: 'Edit',
    discard: 'Cancel',
    saved: 'Saved to the knowledge base.',
    limit: 'The knowledge base is full (500 entries).',
    summary: 'Knowledge base',
    summaryFaq: 'Questions and answers',
    summaryDocs: 'Other documents',
    summaryPending: 'Pending suggestions',
    summaryHint: 'Review them with /pending, add an entry with /add.',
  },
  ru: {
    help: 'База знаний\n/pending - проверить предложенные ответы\n/add - добавить вопрос и ответ\n/knowledge - сводка\n/help - этот список',
    refused: 'Это доступно только активному владельцу или администратору.',
    empty: 'Нет предложений на проверку.',
    noAnswer: 'Нет ответа: точные данные, напишите свой',
    approved: 'Одобрено и опубликовано.',
    dismissed: 'Отклонено.',
    gone: 'Уже обработано или не найдено.',
    failed: 'Сейчас не получилось. Попробуйте позже.',
    editAsk: 'Ответьте новым ответом на вопрос:',
    empty_answer: 'Ответ пустой. Пришлите текст ответа или /cancel.',
    cancelled: 'Отменено.',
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
    addAsk:
      'Пришлите вопрос в первой строке и ответ ниже (или «Вопрос? Ответ»). Вопрос до 200, ответ до 600 символов. /cancel - отмена.',
    addFormat:
      'Не получилось разобрать. Вопрос в первой строке, ответ ниже, или «Вопрос? Ответ».',
    addQuestionLong: 'Вопрос слишком длинный (не больше 200 символов).',
    addAnswerLong: 'Ответ слишком длинный (не больше 600 символов).',
    preview: 'Новая запись базы знаний',
    previewNote:
      'Текст отправляется провайдеру эмбеддингов, а клиентам ответ может показываться как написан.',
    hardFact:
      'Внимание: в ответе есть число или дата; бот будет приводить её как написано.',
    save: 'Сохранить',
    redo: 'Изменить',
    discard: 'Отмена',
    saved: 'Сохранено в базу знаний.',
    limit: 'База знаний заполнена (500 записей).',
    summary: 'База знаний',
    summaryFaq: 'Вопросы и ответы',
    summaryDocs: 'Другие документы',
    summaryPending: 'Предложений на проверку',
    summaryHint: 'Проверить: /pending, добавить запись: /add.',
  },
  uz: {
    help: 'Bilimlar bazasi\n/pending - taklif qilingan javoblarni ko‘rish\n/add - savol va javob qo‘shish\n/knowledge - qisqacha ma’lumot\n/help - shu ro‘yxat',
    refused: 'Buni faqat faol egasi yoki administrator qila oladi.',
    empty: 'Ko‘rib chiqiladigan takliflar yo‘q.',
    noAnswer: 'Javob yo‘q: aniq ma’lumot, o‘zingiz yozing',
    approved: 'Tasdiqlandi va e’lon qilindi.',
    dismissed: 'Rad etildi.',
    gone: 'Allaqachon ko‘rib chiqilgan yoki topilmadi.',
    failed: 'Hozir bajarib bo‘lmadi. Keyinroq urinib ko‘ring.',
    editAsk: 'Quyidagi savol uchun yangi javobni yozing:',
    empty_answer: 'Javob bo‘sh. Javob matnini yuboring yoki /cancel.',
    cancelled: 'Bekor qilindi.',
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
    addAsk:
      'Birinchi qatorga savolni, uning ostiga javobni yozing (yoki "Savol? Javob"). Savol 200, javob 600 belgigacha. To‘xtatish: /cancel.',
    addFormat:
      'O‘qib bo‘lmadi. Savol birinchi qatorda, javob uning ostida bo‘lsin, yoki "Savol? Javob" deb yozing.',
    addQuestionLong: 'Savol juda uzun (200 belgidan oshmasin).',
    addAnswerLong: 'Javob juda uzun (600 belgidan oshmasin).',
    preview: 'Bilimlar bazasiga yangi yozuv',
    previewNote:
      'Matn embedding provayderiga yuboriladi, mijozlarga javob yozilganidek ko‘rsatilishi mumkin.',
    hardFact:
      'Diqqat: javobda raqam yoki sana bor; bot uni yozilganidek keltiradi.',
    save: 'Saqlash',
    redo: 'Tahrirlash',
    discard: 'Bekor qilish',
    saved: 'Bilimlar bazasiga saqlandi.',
    limit: 'Bilimlar bazasi to‘lgan (500 ta yozuv).',
    summary: 'Bilimlar bazasi',
    summaryFaq: 'Savol-javoblar',
    summaryDocs: 'Boshqa hujjatlar',
    summaryPending: 'Ko‘rib chiqiladigan takliflar',
    summaryHint: 'Ko‘rish: /pending, yozuv qo‘shish: /add.',
  },
};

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly decisions: SuggestionDecisions,
    private readonly bot: TelegramBotApi,
    private readonly edits: KnowledgeEditState,
    private readonly writer: FaqWriter,
  ) {}

  /** True when the update was claimed (and answered); false leaves it to intake. */
  async handle(
    channel: { tenantId: string; channelAccountId: string },
    update: Update,
  ): Promise<boolean> {
    const command =
      update.kind === 'text' ? parseKnowledgeCommand(update.text) : undefined;
    const callback =
      update.kind === 'callback' && isKnowledgeCallback(update.data);
    if (update.chatId !== update.userId) return false;
    let state: EditState | undefined;
    if (update.kind === 'text') {
      const peeked = await this.edits.peek(
        channel.tenantId,
        update.userId,
        update.messageId,
      );
      // The text that answered an Edit prompt, delivered again: not customer text.
      if (peeked.seen) return true;
      state = peeked.state;
      // Any slash command ends an edit; /cancel is ours only while one is live.
      if (state && update.text.startsWith('/')) {
        await this.edits.clear(channel.tenantId, update.userId);
        if (command !== 'cancel') state = undefined;
      }
      if (command === 'cancel' && !state) return false;
    }
    const editing = state !== undefined && !command;
    if (!command && !callback && !editing) return false;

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
        await this.edits.clear(channel.tenantId, update.userId);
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
          );
        return true;
      }
      if (command === 'help') await reply(t.help);
      else if (command === 'cancel') await reply(t.cancelled);
      else if (command === 'pending') await this.page(by.tenantId, 0, t, reply);
      else if (command === 'knowledge')
        await this.summary(by.tenantId, t, reply);
      else if (command === 'add') {
        await this.edits.set(by.tenantId, update.userId, {
          tenantId: by.tenantId,
          operatorId: by.operatorId,
          suggestionId: ADD_MODE,
        });
        await reply(t.addAsk, { forceReply: true });
      } else if (update.kind === 'text' && state?.suggestionId === ADD_MODE)
        await this.consumeAdd(by, update, t, reply);
      else if (update.kind === 'text' && state)
        await this.consumeEdit(by, update, state, t, reply);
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

  private async action(
    by: { tenantId: string; operatorId: string },
    channelAccountId: string,
    action: KnowledgeAction,
    update: NormalizedTelegramCallback,
    t: Record<Msg, string>,
    reply: Reply,
    answer: (text: string) => Promise<void>,
  ): Promise<void> {
    if (action.kind === 'page') {
      await answer(`${t.page} ${action.page + 1}`);
      await this.page(by.tenantId, action.page, t, reply);
      return;
    }
    const done = async (
      result: DecisionResult | 'LIMIT',
      ok: string,
    ): Promise<void> => {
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
              : result === 'LIMIT'
                ? t.limit
                : t.gone,
      );
    };
    if (
      action.kind === 'save' ||
      action.kind === 'redo' ||
      action.kind === 'discard'
    )
      return this.draftAction(by, action, update, t, reply, answer, done);
    if (action.kind === 'approve')
      return done(await this.decisions.approve(by, action.id), t.approved);
    if (action.kind === 'dismiss')
      return done(await this.decisions.dismiss(by, action.id), t.dismissed);
    const row = await this.prisma.faqSuggestion.findFirst({
      where: { tenantId: by.tenantId, id: action.id, status: 'PENDING' },
      select: { id: true, question: true },
    });
    if (!row) return answer(t.gone);
    await this.edits.set(by.tenantId, update.userId, {
      tenantId: by.tenantId,
      operatorId: by.operatorId,
      suggestionId: row.id,
    });
    await answer(t.edit);
    await reply(`${t.editAsk}\n${row.question}`, { forceReply: true });
  }

  /** Save, Edit or Cancel on a `/add` preview (ADR 113). The draft is claimed by one delete, so a repeat finds nothing. */
  private async draftAction(
    by: { tenantId: string; operatorId: string },
    action: { kind: 'save' | 'redo' | 'discard'; id: string },
    update: NormalizedTelegramCallback,
    t: Record<Msg, string>,
    reply: Reply,
    answer: (text: string) => Promise<void>,
    done: (result: DecisionResult | 'LIMIT', ok: string) => Promise<void>,
  ): Promise<void> {
    const draft = await this.edits.takeDraft(by.tenantId, action.id);
    if (!draft) return answer(t.gone);
    if (draft.operatorId !== by.operatorId) {
      await this.edits.putDraft(by.tenantId, action.id, draft);
      return answer(t.refused);
    }
    if (action.kind === 'discard') return done('OK', t.cancelled);
    if (action.kind === 'redo') {
      await this.edits.set(by.tenantId, update.userId, {
        tenantId: by.tenantId,
        operatorId: by.operatorId,
        suggestionId: ADD_MODE,
      });
      await done('OK', t.redo);
      await reply(t.addAsk, { forceReply: true });
      return;
    }
    try {
      // The draft id is the entry id: a replay replaces the entry, never doubles it.
      await this.writer.create(
        by,
        { ...draft, language: null, regulated: false },
        action.id,
      );
    } catch (error) {
      if (
        error instanceof HttpException &&
        (error.getResponse() as { code?: string }).code === 'FAQ_LIMIT'
      ) {
        await this.edits.putDraft(by.tenantId, action.id, draft);
        return done('LIMIT', '');
      }
      await this.edits
        .putDraft(by.tenantId, action.id, draft)
        .catch(() => undefined);
      throw error;
    }
    return done('OK', t.saved);
  }

  private async consumeAdd(
    by: { tenantId: string; operatorId: string },
    update: NormalizedTelegramText,
    t: Record<Msg, string>,
    reply: Reply,
  ): Promise<void> {
    const parsed = parseAddText(update.text);
    if (!parsed.ok) {
      await reply(
        parsed.reason === 'question_long'
          ? t.addQuestionLong
          : parsed.reason === 'answer_long'
            ? t.addAnswerLong
            : t.addFormat,
      );
      return;
    }
    await this.edits.consume(by.tenantId, update.userId, update.messageId);
    const id = randomUUID();
    const draft: Draft = {
      ...by,
      question: parsed.question,
      answer: parsed.answer,
    };
    await this.edits.putDraft(by.tenantId, id, draft);
    const button = (
      text: string,
      kind: 'save' | 'redo' | 'discard',
    ): InlineButton => ({
      text,
      callbackData: encodeKnowledgeAction({ kind, id }),
    });
    // Plain text, no parse mode: nothing in the customer-facing text can be markup.
    await reply(
      [
        `${t.preview}`,
        `${t.question}: ${draft.question}`,
        `${t.answer}: ${draft.answer}`,
        ...(answerHasHardFact(draft.answer) ? [t.hardFact] : []),
        t.previewNote,
      ].join('\n'),
      {
        buttons: [
          [
            button(t.save, 'save'),
            button(t.redo, 'redo'),
            button(t.discard, 'discard'),
          ],
        ],
      },
    );
  }

  private async summary(
    tenantId: string,
    t: Record<Msg, string>,
    reply: Reply,
  ): Promise<void> {
    const active = { tenantId, status: 'ACTIVE' };
    const [faq, all, pending] = await Promise.all([
      this.prisma.knowledgeDocument.count({
        where: { ...active, source: { startsWith: FAQ_SOURCE_PREFIX } },
      }),
      this.prisma.knowledgeDocument.count({ where: active }),
      this.prisma.faqSuggestion.count({
        where: { tenantId, status: 'PENDING' },
      }),
    ]);
    await reply(
      [
        t.summary,
        `${t.summaryFaq}: ${faq}`,
        `${t.summaryDocs}: ${all - faq}`,
        `${t.summaryPending}: ${pending}`,
        t.summaryHint,
      ].join('\n'),
    );
  }

  private async consumeEdit(
    by: { tenantId: string; operatorId: string },
    update: NormalizedTelegramText,
    state: EditState,
    t: Record<Msg, string>,
    reply: Reply,
  ): Promise<void> {
    // The state names the person who asked; the sender must still be them.
    if (state.operatorId !== by.operatorId) return;
    const text = update.text.replace(/\s+/gu, ' ').trim();
    if (text.length === 0) {
      await reply(t.empty_answer);
      return;
    }
    if (text.length > FAQ_ANSWER_MAX) {
      await reply(t.tooLong);
      return;
    }
    await this.edits.consume(by.tenantId, update.userId, update.messageId);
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
