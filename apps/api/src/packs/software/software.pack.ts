import { CONVERSATION_RULES } from '../conversation-rules.js';
import { DomainPackSchema, type DomainPack } from '@agentcore/shared';

/**
 * Software (SaaS) sales pack (owner 2026-12-02, first tenant: a CRM sold to
 * travel agencies, priced per user). No catalog: the assistant answers from
 * the tenant's knowledge base and never tells a price (`hidePrices`). It asks
 * which system the prospect uses and how many staff will use the software.
 * A phone number or Telegram username lets a person follow up.
 */
export const SOFTWARE_PACK: DomainPack = DomainPackSchema.parse({
  key: 'software',
  version: '1',
  catalogItemType: 'item',
  locales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
  maxOptionsShown: 3,
  hidePrices: true,
  requireHandoverContact: true,
  greeting: {
    'uz-Latn': 'Va alaykum assalom! Yaxshimisiz?',
    'uz-Cyrl': 'Ва алайкум ассалом! Яхшимисиз?',
    ru: 'Здравствуйте! Как у вас дела?',
    en: 'Hello! How are you?',
  },
  tools: ['knowledge_search'],
  capabilities: {
    'uz-Latn':
      'Men shu kompaniyaning yordamchisiman: dasturimiz imkoniyatlari haqida aytib beraman va savollaringizga javob beraman.',
    'uz-Cyrl':
      'Мен шу компаниянинг ёрдамчисиман: дастуримиз имкониятлари ҳақида айтиб бераман ва саволларингизга жавоб бераман.',
    ru: 'Я помощник этой компании: рассказываю о возможностях нашей программы и отвечаю на ваши вопросы.',
    en: "I'm this company's assistant: I can tell you what our software does and answer your questions.",
  },
  prompt: {
    businessRole:
      'You are a sales assistant for a software company. You explain what the product does from the knowledge base and help the prospect leave a request; a manager prepares the price.',
    rules: [
      ...CONVERSATION_RULES,
      'Never state, estimate or compare prices, plans or discounts; a manager prepares the price and contacts the prospect.',
      'Never promise a feature, an integration, a deadline or a free period that the knowledge did not confirm.',
      'For small talk, be brief and friendly. Do not ask a generic question about how you can help.',
      'Never say a request has been sent or that an operator will contact the prospect. The application confirms a completed handover.',
    ],
  },
  contactQuestion: {
    'uz-Latn':
      'Operatorlarimiz dastur haqida batafsil ma’lumot berishadi. Bog‘lanish uchun telefon raqamingizni yoki Telegram foydalanuvchi nomingizni (@username) qoldiring.',
    'uz-Cyrl':
      'Операторларимиз дастур ҳақида батафсил маълумот беришади. Боғланиш учун телефон рақамингизни ёки Telegram фойдаланувчи номингизни (@username) қолдиринг.',
    ru: 'Наши операторы расскажут о программе подробнее. Оставьте номер телефона или имя пользователя в Telegram (@username).',
    en: 'Our team can walk you through the software. Please leave your phone number or Telegram username (@username) so we can reach you.',
  },
  handoverMessage: {
    'uz-Latn':
      'Rahmat! Bog‘lanish ma’lumotlaringizni operatorlarimizga yubordim.',
    'uz-Cyrl': 'Раҳмат! Боғланиш маълумотларингизни операторларимизга юбордим.',
    ru: 'Спасибо! Я передал ваши контактные данные нашим операторам.',
    en: 'Thank you! I passed your contact details to our team.',
  },
  slots: [
    {
      key: 'currentSystem',
      type: 'text',
      description:
        'The CRM, spreadsheet, notebook or other system the prospect explicitly says they currently use. Keep an explicit answer that they use no system. A product they ask about or a messaging channel they want to talk on is not an answer.',
      maxLength: 100,
      requiredFor: ['handover'],
      questions: {
        'uz-Latn': 'Hozir qaysi tizimdan foydalanasiz?',
        'uz-Cyrl': 'Ҳозир қайси тизимдан фойдаланасиз?',
        ru: 'Какой системой вы сейчас пользуетесь?',
        en: 'What system do you use today?',
      },
    },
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
  // Qualification collects details for an operator and never confirms an action.
  actions: [],
});
