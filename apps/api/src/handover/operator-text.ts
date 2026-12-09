/**
 * Operator-facing wording for the Telegram group (not customer text). Beta:
 * not reviewed by native speakers, like the customer locale packs. The
 * language follows the tenant's default locale.
 */
export type OperatorLocale = 'en' | 'ru' | 'uz-Latn';

interface Strings {
  handover: string;
  contact: string;
  language: string;
  slots: string;
  lead: string;
  shown: string;
  last: string;
  none: string;
  take: string;
  returnToBot: string;
  close: string;
  reasons: Record<string, string>;
  taken: (name: string) => string;
  alreadyTaken: string;
  forbidden: string;
  illegal: string;
  notAssigned: string;
  done: string;
  duplicate: string;
  replied: string;
  noted: string;
  needReply: string;
  slaAlert: (minutes: number) => string;
  customer: string;
  digestTitle: (date: string) => string;
  digestEmpty: string;
  digestWaiting: (count: number) => string;
  /** ADR 091: questions the bot could not answer in the last day. */
  digestGaps: (count: number) => string;
  alertBudget: (percent: number, month: string) => string;
  alertCrmFailures: (count: number) => string;
  alertHealthFail: (family: string, code: string) => string;
  alertSubscriptionEnding: (date: string, daysLeft: number) => string;
  taskDue: (task: {
    title: string;
    lead: string;
    assignee: string | null;
    due: string;
  }) => string;
  alertLeadLimit: (percent: number, count: number, limit: number) => string;
}

/** ADR 106: plain-language health alerts; an unknown code falls back to its family, then to `other`. */
interface HealthTexts {
  codes: Record<string, string>;
  family: Record<string, string>;
  other: string;
  more: string;
}
const healthAlert = (t: HealthTexts, family: string, code: string): string =>
  `${t.codes[code] ?? t.family[family] ?? t.other} ${t.more}`;

const HEALTH_EN: HealthTexts = {
  codes: {
    BOT_HELD:
      '⚠️ The assistant is stopped on one of your channels, so customers get no replies. Check the channel settings.',
    SEND_FAILING:
      '⚠️ Replies on one of your channels are not reaching customers: several messages failed to send. Reconnect the channel in Channels.',
    AI_FAILING:
      '⚠️ The assistant cannot answer customers right now. Until this is fixed, operators should answer waiting chats themselves.',
    NO_DOCUMENTS:
      '⚠️ The assistant has no ready knowledge documents, so it cannot answer questions about your business. Add documents in Knowledge.',
    SEARCH_UNAVAILABLE:
      '⚠️ The assistant cannot search your knowledge documents right now and may not answer questions about your business.',
    STALLED:
      '⚠️ Learning from your chat history got stuck and did not finish. Start it again.',
  },
  family: {
    learning:
      '⚠️ Learning from your chat history failed. Try again later; if it keeps failing, reconnect the channel.',
  },
  other: '⚠️ A system check found a problem.',
  more: 'Details: Settings → System health.',
};

const HEALTH_RU: HealthTexts = {
  codes: {
    BOT_HELD:
      '⚠️ На одном из ваших каналов ассистент остановлен, клиенты не получают ответов. Проверьте настройки канала.',
    SEND_FAILING:
      '⚠️ На одном из ваших каналов ответы не доходят до клиентов: несколько сообщений не отправлено. Переподключите канал в разделе «Каналы».',
    AI_FAILING:
      '⚠️ Ассистент сейчас не может отвечать клиентам. Пока это не исправлено, операторы должны сами отвечать в ожидающих чатах.',
    NO_DOCUMENTS:
      '⚠️ В базе знаний ассистента нет готовых документов, поэтому он не может отвечать на вопросы о вашем бизнесе. Добавьте документы в разделе «Знания».',
    SEARCH_UNAVAILABLE:
      '⚠️ Ассистент сейчас не может искать в базе знаний и может не ответить на вопросы о вашем бизнесе.',
    STALLED:
      '⚠️ Обучение на истории чатов зависло и не завершилось. Запустите его заново.',
  },
  family: {
    learning:
      '⚠️ Обучение на истории чатов завершилось с ошибкой. Попробуйте позже; если повторится, переподключите канал.',
  },
  other: '⚠️ Проверка системы обнаружила проблему.',
  more: 'Подробнее: Настройки → Состояние системы.',
};

const HEALTH_UZ: HealthTexts = {
  codes: {
    BOT_HELD:
      '⚠️ Kanallaringizdan birida yordamchi to‘xtab qolgan, mijozlar javob olmayapti. Kanal sozlamalarini tekshiring.',
    SEND_FAILING:
      '⚠️ Kanallaringizdan birida javoblar mijozlarga yetib bormayapti: bir nechta xabar yuborilmadi. Kanallar bo‘limida kanalni qayta ulang.',
    AI_FAILING:
      '⚠️ Yordamchi hozir mijozlarga javob bera olmayapti. Muammo hal bo‘lguncha kutayotgan chatlarga operatorlar o‘zlari javob bersin.',
    NO_DOCUMENTS:
      '⚠️ Yordamchining bilimlar bazasida tayyor hujjat yo‘q, shuning uchun biznesingiz haqidagi savollarga javob bera olmaydi. Bilimlar bo‘limiga hujjat qo‘shing.',
    SEARCH_UNAVAILABLE:
      '⚠️ Yordamchi hozir bilimlar bazasidan qidira olmayapti, shuning uchun biznesingiz haqidagi savollarga javob bermasligi mumkin.',
    STALLED:
      '⚠️ Chatlar tarixidan o‘rganish to‘xtab qoldi va tugamadi. Uni qaytadan ishga tushiring.',
  },
  family: {
    learning:
      '⚠️ Chatlar tarixidan o‘rganish xato bilan tugadi. Keyinroq qayta urinib ko‘ring; takrorlansa, kanalni qayta ulang.',
  },
  other: '⚠️ Tizim tekshiruvi muammo topdi.',
  more: 'Batafsil: Sozlamalar → Tizim holati.',
};

const EN: Strings = {
  handover: 'Handover',
  contact: 'Contact',
  language: 'Language',
  slots: 'Collected',
  lead: 'Lead',
  shown: 'Shown to customer',
  last: 'Last messages',
  none: 'none',
  take: 'Take over',
  returnToBot: 'Return to bot',
  close: 'Close',
  reasons: {},
  taken: (name) => `Taken by ${name}`,
  alreadyTaken: 'Already taken by someone else',
  forbidden: 'You are not an active operator of this team',
  illegal: 'Not possible in the current state',
  notAssigned: 'This conversation is assigned to another operator',
  done: 'Done',
  duplicate: 'Already done',
  replied: 'Sent to the customer',
  noted: 'Note saved',
  needReply: 'Reply to the handover message to send text to the customer',
  slaAlert: (minutes) => `Nobody has taken this handover for ${minutes} min`,
  customer: 'Customer',
  digestTitle: (date) => `Morning digest ${date}`,
  digestEmpty: 'No new hot or warm leads.',
  digestWaiting: (count) => `Waiting for an operator: ${count}`,
  digestGaps: (count) =>
    `Questions the bot could not answer: ${count} (Knowledge \u2192 Unanswered)`,
  alertBudget: (percent, month) =>
    `Alert: ${percent}% of the monthly AI budget is used (${month})`,
  alertCrmFailures: (count) =>
    `Alert: ${count} leads could not be sent to the CRM in the last hour`,
  alertHealthFail: (family, code) => healthAlert(HEALTH_EN, family, code),
  alertSubscriptionEnding: (date, daysLeft) =>
    `Reminder: the subscription ends on ${date} (${daysLeft === 1 ? 'in 1 day' : `in ${daysLeft} days`}). The owner or an admin should renew it so the assistant keeps answering.`,
  taskDue: ({ title, lead, assignee, due }) =>
    `⏰ Task is due: ${title}\nCustomer: ${lead}\nAssignee: ${assignee ?? 'unassigned'}\nDue: ${due}`,
  alertLeadLimit: (percent, count, limit) =>
    percent >= 100
      ? `Notice: the plan's monthly limit of new leads is reached (${count} of ${limit}). Nothing is blocked; consider a bigger plan.`
      : `Notice: ${percent}% of the plan's monthly new leads is used (${count} of ${limit}).`,
};

const RU: Strings = {
  ...EN,
  handover: 'Передача оператору',
  contact: 'Контакт',
  language: 'Язык',
  slots: 'Собрано',
  lead: 'Лид',
  shown: 'Показано клиенту',
  last: 'Последние сообщения',
  none: 'нет',
  take: 'Взять',
  returnToBot: 'Вернуть боту',
  close: 'Закрыть',
  taken: (name) => `Взял(а): ${name}`,
  alreadyTaken: 'Уже взял другой оператор',
  forbidden: 'Вы не активный оператор этой команды',
  illegal: 'Сейчас это невозможно',
  notAssigned: 'Диалог закреплён за другим оператором',
  done: 'Готово',
  duplicate: 'Уже выполнено',
  replied: 'Отправлено клиенту',
  noted: 'Заметка сохранена',
  needReply: 'Ответьте на сообщение о передаче, чтобы написать клиенту',
  slaAlert: (minutes) => `Передачу никто не взял уже ${minutes} мин`,
  customer: 'Клиент',
  digestTitle: (date) => `Утренняя сводка ${date}`,
  digestEmpty: 'Новых горячих и тёплых лидов нет.',
  digestWaiting: (count) => `Ждут оператора: ${count}`,
  digestGaps: (count) =>
    `Вопросы, на которые бот не ответил: ${count} (Знания \u2192 Без ответа)`,
  alertBudget: (percent, month) =>
    `Внимание: использовано ${percent}% месячного бюджета ИИ (${month})`,
  alertCrmFailures: (count) =>
    `Внимание: ${count} лидов не удалось передать в CRM за последний час`,
  alertHealthFail: (family, code) => healthAlert(HEALTH_RU, family, code),
  alertSubscriptionEnding: (date, daysLeft) =>
    `Напоминание: подписка заканчивается ${date} (осталось дней: ${daysLeft}). Владельцу или администратору нужно её продлить, чтобы ассистент продолжал отвечать.`,
  taskDue: ({ title, lead, assignee, due }) =>
    `⏰ Пора выполнить задачу: ${title}\nКлиент: ${lead}\nОтветственный: ${assignee ?? 'не назначен'}\nСрок: ${due}`,
  alertLeadLimit: (percent, count, limit) =>
    percent >= 100
      ? `Внимание: достигнут месячный лимит новых лидов по тарифу (${count} из ${limit}). Ничего не блокируется; подумайте о тарифе побольше.`
      : `Внимание: использовано ${percent}% месячного лимита новых лидов по тарифу (${count} из ${limit}).`,
};

const UZ: Strings = {
  ...EN,
  handover: 'Operatorga uzatish',
  contact: 'Mijoz',
  language: 'Til',
  slots: 'Yig‘ilgan',
  lead: 'Lid',
  shown: 'Mijozga ko‘rsatilgan',
  last: 'Oxirgi xabarlar',
  none: 'yo‘q',
  take: 'Olish',
  returnToBot: 'Botga qaytarish',
  close: 'Yopish',
  taken: (name) => `Oldi: ${name}`,
  alreadyTaken: 'Boshqa operator allaqachon oldi',
  forbidden: 'Siz bu jamoaning faol operatori emassiz',
  illegal: 'Hozirgi holatda mumkin emas',
  notAssigned: 'Suhbat boshqa operatorga biriktirilgan',
  done: 'Bajarildi',
  duplicate: 'Allaqachon bajarilgan',
  replied: 'Mijozga yuborildi',
  noted: 'Eslatma saqlandi',
  needReply: 'Mijozga yozish uchun uzatish xabariga javob bering',
  slaAlert: (minutes) => `Uzatishni ${minutes} daqiqadan beri hech kim olmadi`,
  customer: 'Mijoz',
  digestTitle: (date) => `Ertalabki xulosa ${date}`,
  digestEmpty: 'Yangi issiq va iliq lidlar yo\u2018q.',
  digestWaiting: (count) => `Operatorni kutayotganlar: ${count}`,
  digestGaps: (count) =>
    `Bot javob topa olmagan savollar: ${count} (Bilimlar \u2192 Javobsiz)`,
  alertBudget: (percent, month) =>
    `Diqqat: oylik AI byudjetining ${percent}% ishlatildi (${month})`,
  alertCrmFailures: (count) =>
    `Diqqat: oxirgi bir soatda ${count} ta lid CRMga yuborilmadi`,
  alertHealthFail: (family, code) => healthAlert(HEALTH_UZ, family, code),
  alertSubscriptionEnding: (date, daysLeft) =>
    `Eslatma: obuna ${date} kuni tugaydi (${daysLeft} kun qoldi). Yordamchi javob berishda davom etishi uchun egasi yoki administrator uni uzaytirsin.`,
  taskDue: ({ title, lead, assignee, due }) =>
    `⏰ Vazifa vaqti keldi: ${title}\nMijoz: ${lead}\nMas’ul: ${assignee ?? 'biriktirilmagan'}\nMuddat: ${due}`,
  alertLeadLimit: (percent, count, limit) =>
    percent >= 100
      ? `Diqqat: tarifdagi oylik yangi lidlar limiti tugadi (${count}/${limit}). Hech narsa bloklanmaydi; kattaroq tarifni ko\u2018rib chiqing.`
      : `Diqqat: tarifdagi oylik yangi lidlar limitining ${percent}% ishlatildi (${count}/${limit}).`,
};

export function operatorStrings(locale: string): Strings {
  return locale === 'ru' ? RU : locale.startsWith('uz') ? UZ : EN;
}

/** Marker that routes an operator's Telegram reply back to its handover. */
export function refLine(handoverId: string): string {
  return `ref:${handoverId}`;
}

export function parseRef(text: string | undefined): string | undefined {
  const match =
    /ref:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/u.exec(
      text ?? '',
    );
  return match?.[1];
}
