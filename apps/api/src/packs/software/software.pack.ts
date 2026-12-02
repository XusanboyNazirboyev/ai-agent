import { DomainPackSchema, type DomainPack } from '@agentcore/shared';

/**
 * Software (SaaS) sales pack (owner 2026-12-02, first tenant: a CRM sold to
 * travel agencies, priced per user). No catalog: the assistant answers from
 * the tenant's knowledge base and never tells a price (`hidePrices`). It asks
 * one detail, how many staff will use the system, then once for a phone
 * number (or Telegram @username), and a manager prepares the price.
 */
export const SOFTWARE_PACK: DomainPack = DomainPackSchema.parse({
  key: 'software',
  version: '1',
  catalogItemType: 'item',
  locales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
  maxOptionsShown: 3,
  hidePrices: true,
  tools: ['knowledge_search'],
  capabilities: {
    'uz-Latn':
      'Men shu kompaniyaning yordamchisiman: dasturimiz imkoniyatlari haqida aytib beraman va arizangizni qabul qilaman; narxni menejer hisoblab, siz bilan bog‘lanadi.',
    'uz-Cyrl':
      'Мен шу компаниянинг ёрдамчисиман: дастуримиз имкониятлари ҳақида айтиб бераман ва аризангизни қабул қиламан; нархни менежер ҳисоблаб, сиз билан боғланади.',
    ru: 'Я помощник этой компании: рассказываю о возможностях нашей программы и принимаю вашу заявку; цену рассчитает менеджер и свяжется с вами.',
    en: "I'm this company's assistant: I can tell you what our software does and take your request, and a manager prepares the price and contacts you.",
  },
  prompt: {
    businessRole:
      'You are a sales assistant for a software company. You explain what the product does from the knowledge base and help the prospect leave a request; a manager prepares the price.',
    rules: [
      'Never state, estimate or compare prices, plans or discounts; a manager prepares the price and contacts the prospect.',
      'Never promise a feature, an integration, a deadline or a free period that the knowledge did not confirm.',
    ],
  },
  contactQuestion: {
    'uz-Latn':
      'Menejerimiz siz bilan bog‘lanishi uchun telefon raqamingizni yozib qoldiring (yoki Telegram @username).',
    'uz-Cyrl':
      'Менежеримиз сиз билан боғланиши учун телефон рақамингизни ёзиб қолдиринг (ёки Telegram @username).',
    ru: 'Чтобы менеджер связался с вами, напишите номер телефона (или Telegram @username).',
    en: 'So that our manager can contact you, please leave your phone number (or Telegram @username).',
  },
  // Owner exception (ADR 102, as travel@2): the pack's text promises a manager's contact.
  handoverMessage: {
    'uz-Latn':
      'Rahmat! Arizangiz menejerga yuborildi, u siz bilan tez orada bog‘lanadi.',
    'uz-Cyrl':
      'Раҳмат! Аризангиз менежерга юборилди, у сиз билан тез орада боғланади.',
    ru: 'Спасибо! Ваша заявка передана менеджеру, он скоро свяжется с вами.',
    en: 'Thank you! Your request has been passed to a manager, who will contact you shortly.',
  },
  slots: [
    {
      key: 'teamSize',
      type: 'text',
      description:
        'How many of the prospect’s staff will use the software (users or agents), as written.',
      maxLength: 40,
      requiredFor: ['handover'],
      questions: {
        'uz-Latn': 'Tizimdan nechta xodimingiz foydalanadi?',
        'uz-Cyrl': 'Тизимдан нечта ходимингиз фойдаланади?',
        ru: 'Сколько сотрудников будут работать в системе?',
        en: 'How many of your staff will use the system?',
      },
      retryHint: {
        'uz-Latn': 'Iltimos, xodimlar sonini yozing.',
        'uz-Cyrl': 'Илтимос, ходимлар сонини ёзинг.',
        ru: 'Пожалуйста, напишите число сотрудников.',
        en: 'Please write the number of staff.',
      },
    },
  ],
  leadScoring: {
    warm: 3,
    hot: 7,
    rules: [
      {
        code: 'TEAM_SIZE_KNOWN',
        points: 2,
        when: { kind: 'slot_present', slot: 'teamSize' },
      },
      {
        code: 'PURCHASE_INTEREST',
        points: 3,
        when: { kind: 'intent', intent: 'booking_interest' },
      },
      {
        code: 'PRICE_INTEREST',
        points: 2,
        when: { kind: 'intent', intent: 'price' },
      },
      { code: 'PHONE_AVAILABLE', points: 2, when: { kind: 'contact_phone' } },
    ],
  },
  crmTemplate: {
    key: 'sales',
    pipelineName: {
      'uz-Latn': 'Sotuvlar',
      'uz-Cyrl': 'Сотувлар',
      ru: 'Продажи',
      en: 'Sales',
    },
    stages: [
      { code: 'NEW', kind: 'OPEN' },
      { code: 'CONTACTED', kind: 'OPEN' },
      { code: 'QUALIFIED', kind: 'OPEN' },
      { code: 'PROPOSAL', kind: 'OPEN' },
      { code: 'NEGOTIATION', kind: 'OPEN' },
      { code: 'WON', kind: 'WON' },
      { code: 'LOST', kind: 'LOST' },
    ],
    leadFields: [
      {
        key: 'team_size',
        type: 'TEXT',
        label: {
          'uz-Latn': 'Xodimlar soni',
          'uz-Cyrl': 'Ходимлар сони',
          ru: 'Число сотрудников',
          en: 'Staff count',
        },
      },
    ],
  },
  // One flow: the detail and a phone, then a manager (no confirmed action).
  actions: [],
});
