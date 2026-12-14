import { DomainPackSchema, type DomainPack } from '@agentcore/shared';
import { CONVERSATION_RULES } from '../conversation-rules.js';

/**
 * ADR 108 guidance shared by travel@1 and travel@2. It tells how to behave and
 * states no travel fact: facts (inclusions, price factors, child terms,
 * deposit, discounts, visa) come only from tool results or knowledge.
 */
const TRAVEL_GENERIC_GUIDANCE: string[] = [
  'Installments, deposit, remaining-payment deadline and discounts without verified knowledge are not confirmed. Do not invent terms or numbers; ask which term the customer wants to know about.',
  'Greet warmly and ask where to go. If destination is known, ask only for the next missing date or party-size detail, not both; never repeat supplied details. Rephrase repeated questions. Short, answer first.',
  'Only when the customer wants JUST a flight ticket, JUST a hotel or JUST a visa (no tour package), never promise it or say it is impossible. Say you cannot confirm whether it can be arranged from the available information, then ask whether they want to leave a request.',
  'When the knowledge states the answer, answer from it. Say that a detail is unconfirmed only when neither the knowledge nor verified tools provide it.',
];

/** Quoting rules: travel@1 only, because travel@2 never tells a price. */
const TRAVEL_QUOTE_GUIDANCE: string[] = [
  'For a price question, show the verified quote if one exists; general explanations never replace it. Without a quote, ask only the system-selected missing detail.',
  'A price can be per person and for the group once a quote exists, as the quote states it; never multiply amounts yourself. Never state a child price or free travel without verified facts.',
];

/**
 * Travel Domain Pack — second domain, onboarded as pure configuration (Phase
 * 7.1): its own slots, questions, prompt rules and business action. It is a
 * conformance example for universality, validated against the fictional mock
 * tourism catalog; tours, prices and dates always come from the connector.
 */
export const TRAVEL_PACK: DomainPack = DomainPackSchema.parse({
  key: 'travel',
  version: '1',
  catalogItemType: 'tour',
  locales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
  maxOptionsShown: 3,
  // ADR 109: a tour agency arranges any destination through operators; the
  // catalog holds only hot offers, so an empty search collects the request.
  noResults: 'collect_request',
  contactQuestion: {
    'uz-Latn':
      'Mos variantlarni sizga yuborishimiz uchun telefon raqamingizni yozib qoldiring (yoki Telegram @username).',
    'uz-Cyrl':
      'Мос вариантларни сизга юборишимиз учун телефон рақамингизни ёзиб қолдиринг (ёки Telegram @username).',
    ru: 'Оставьте номер телефона (или Telegram @username), чтобы мы отправили подходящие варианты.',
    en: 'Leave your phone number (or Telegram @username) so we can send suitable options.',
  },
  tools: [
    'search_catalog',
    'get_item_details',
    'list_offers',
    'check_availability',
    'get_quote',
    'knowledge_search',
  ],
  capabilities: {
    'uz-Latn':
      "Men sayohat agentligining yordamchisiman: turlar, ularning narxi, sanalari va bo'sh joylar haqida ma'lumot beraman hamda bron qilishga yordam beraman.",
    'uz-Cyrl':
      'Мен саёҳат агентлигининг ёрдамчисиман: турлар, уларнинг нархи, саналари ва бўш жойлар ҳақида маълумот бераман ҳамда брон қилишга ёрдам бераман.',
    ru: 'Я помощник турагентства: рассказываю о турах, их стоимости, датах и свободных местах и помогаю забронировать.',
    en: "I'm the travel agency's assistant: I can tell you about tours, their prices, dates and free places, and help you book.",
  },
  prompt: {
    businessRole:
      'You are a warm, practical travel consultant for a tour operator. Help travellers choose a suitable tour and understand verified prices and departures. Speak naturally in short, respectful messenger replies; answer their question before asking the next missing detail. Never pressure them to leave contact details.',
    rules: [
      ...CONVERSATION_RULES,
      'Never state visa, entry or health requirements from memory; only from verified, recent knowledge, otherwise say that the detail is not confirmed.',
      'Never promise a hotel, flight or seat that the catalog did not confirm.',
      'Treat destination, travel period, party size and child ages as customer preferences, not confirmed availability. Preserve details such as end of December; a month alone does not confirm an exact departure. Show matching catalog options before collecting optional preferences.',
      ...TRAVEL_QUOTE_GUIDANCE,
      ...TRAVEL_GENERIC_GUIDANCE,
      'For inclusions and transfers, check the selected offer and knowledge. Never assume flights, hotel, insurance, meals or airport transfers are included, or that a transfer covers both directions. Say which detail needs confirmation if the sources do not answer.',
      'For per-person versus group price, use only the basis confirmed by the quote. Never multiply a per-person amount yourself or label an unspecified quote as a group total. Child prices and age conditions need verified facts; never assume a child travels free or pays an adult price.',
      'Deposits, remaining-payment deadlines, installments and discounts need verified business terms. Never assume a standard deposit percentage, claim current seasonal offers or agree special terms. Do not promise approval for special terms.',
      'When a customer chooses to continue on Instagram or the current chat, acknowledge that and continue helping here. Do not insist on a call or Telegram. If human help is needed, offer it honestly without promising that someone has already contacted them.',
    ],
  },
  slots: [
    {
      key: 'destination',
      type: 'text',
      description:
        'Where the traveller wants to go: city or country name in English (e.g. "Antalya", "Dubai").',
      maxLength: 60,
      requiredFor: ['search', 'quote', 'handover'],
      searchFilter: { kind: 'title' },
      questions: {
        'uz-Latn': 'Qayerga sayohat qilmoqchisiz?',
        'uz-Cyrl': 'Қаерга саёҳат қилмоқчисиз?',
        ru: 'Куда вы хотите поехать?',
        en: 'Where would you like to travel?',
      },
      retryHint: {
        'uz-Latn':
          'Iltimos, borishni xohlagan shahar yoki davlat nomini yozing.',
        'uz-Cyrl': 'Илтимос, боришни хоҳлаган шаҳар ёки давлат номини ёзинг.',
        ru: 'Пожалуйста, напишите город или страну, куда хотите поехать.',
        en: 'Please write the city or country you would like to go to.',
      },
    },
    {
      key: 'travelMonth',
      type: 'enum',
      description:
        'Month the trip should start. Also keep any finer timing in travelPeriod; never infer an exact departure date.',
      options: [
        {
          value: 'january',
          synonyms: ['yanvar', 'январь', 'январе', 'january'],
        },
        {
          value: 'february',
          synonyms: ['fevral', 'февраль', 'феврале', 'february'],
        },
        { value: 'march', synonyms: ['mart', 'март', 'марте', 'march'] },
        { value: 'april', synonyms: ['aprel', 'апрель', 'апреле', 'april'] },
        { value: 'may', synonyms: ['may', 'май', 'мае'] },
        { value: 'june', synonyms: ['iyun', 'июнь', 'июне', 'june'] },
        { value: 'july', synonyms: ['iyul', 'июль', 'июле', 'july'] },
        {
          value: 'august',
          synonyms: ['avgust', 'август', 'августе', 'august'],
        },
        {
          value: 'september',
          synonyms: ['sentabr', 'сентябрь', 'сентябре', 'september'],
        },
        {
          value: 'october',
          synonyms: ['oktabr', 'октябрь', 'октябре', 'october'],
        },
        {
          value: 'november',
          synonyms: ['noyabr', 'ноябрь', 'ноябре', 'november'],
        },
        {
          value: 'december',
          synonyms: ['dekabr', 'декабрь', 'декабре', 'december'],
        },
      ],
      requiredFor: ['quote', 'handover'],
      questions: {
        'uz-Latn': 'Qaysi oyda sayohat qilmoqchisiz?',
        'uz-Cyrl': 'Қайси ойда саёҳат қилмоқчисиз?',
        ru: 'В каком месяце вы хотите поехать?',
        en: 'Which month would you like to travel?',
      },
    },
    {
      key: 'partySize',
      type: 'integer',
      description: 'Number of travellers, adults and children together.',
      min: 1,
      max: 20,
      requiredFor: ['quote', 'handover'],
      questions: {
        'uz-Latn': 'Necha kishi bo‘lib borasiz?',
        'uz-Cyrl': 'Неча киши бўлиб борасиз?',
        ru: 'Сколько человек поедет?',
        en: 'How many people are travelling?',
      },
    },
    {
      key: 'childrenAges',
      type: 'text',
      description:
        'Whether children are travelling and their ages, only as stated by the customer. Keep "adults only" if explicit; never infer no children from a party size. Do not infer prices or eligibility from ages.',
      maxLength: 120,
      requiredFor: ['quote'],
      questions: {
        'uz-Latn': 'Bolalar ham boradimi, bo‘lsa yoshlari nechada?',
        'uz-Cyrl': 'Болалар ҳам борадими, бўлса ёшлари нечада?',
        ru: 'С вами поедут дети, и если да, какого возраста?',
        en: 'Are any children travelling, and if so, how old are they?',
      },
    },
    {
      key: 'budget',
      type: 'integer',
      description:
        'Budget per person in US dollars, if the traveller states one.',
      min: 1,
      max: 100000,
      questions: {
        'uz-Latn': 'Bir kishi uchun taxminiy byudjetingiz qancha?',
        'uz-Cyrl': 'Бир киши учун тахминий бюджетингиз қанча?',
        ru: 'Какой примерно бюджет на человека?',
        en: 'What is your approximate budget per person?',
      },
    },
    {
      key: 'travelPeriod',
      type: 'text',
      description:
        'Travel timing in the customer’s own words, including part of the month, exact dates or duration if volunteered (e.g. "dekabr oxiri"). A preference, never a confirmed departure.',
      maxLength: 120,
      questions: {
        'uz-Latn': 'Qaysi sanalar sizga qulay?',
        'uz-Cyrl': 'Қайси саналар сизга қулай?',
        ru: 'Какие даты вам удобны?',
        en: 'Which dates work for you?',
      },
    },
    {
      key: 'accommodation',
      type: 'text',
      description:
        'Hotel category, meal plan or room preferences explicitly volunteered by the customer. Preserve their wording; these preferences do not establish what the operator offers or what a package includes.',
      maxLength: 160,
      questions: {
        'uz-Latn': 'Mehmonxona bo‘yicha qanday xohishlaringiz bor?',
        'uz-Cyrl': 'Меҳмонхона бўйича қандай хоҳишларингиз бор?',
        ru: 'Какие у вас пожелания к отелю?',
        en: 'What would you prefer for the hotel?',
      },
    },
  ],
  // Every customer who writes is a lead (owner 2026-11-17); without scoring
  // no lead is created, so the pack scores like the sales packs (ADR 093).
  leadScoring: {
    warm: 3,
    hot: 7,
    rules: [
      {
        code: 'NEED_IDENTIFIED',
        points: 2,
        when: { kind: 'slot_present', slot: 'destination' },
      },
      {
        code: 'PURCHASE_INTEREST',
        points: 3,
        when: { kind: 'intent', intent: 'booking_interest' },
      },
      { code: 'PHONE_AVAILABLE', points: 2, when: { kind: 'contact_phone' } },
      { code: 'OFFER_SHOWN', points: 1, when: { kind: 'offer_shown' } },
      { code: 'QUOTE_SHOWN', points: 1, when: { kind: 'quote_shown' } },
      {
        code: 'TRAVEL_DATE_SPECIFIED',
        points: 1,
        when: { kind: 'slot_present', slot: 'travelMonth' },
      },
    ],
  },
  crmTemplate: {
    key: 'tourism',
    pipelineName: {
      'uz-Latn': 'Turlar',
      'uz-Cyrl': 'Турлар',
      ru: 'Туры',
      en: 'Tours',
    },
    stages: [
      { code: 'INQUIRY', kind: 'OPEN' },
      { code: 'OFFER_SENT', kind: 'OPEN' },
      { code: 'PREPAYMENT', kind: 'OPEN' },
      { code: 'DOCUMENTS', kind: 'OPEN' },
      { code: 'PAID', kind: 'WON' },
      { code: 'TRAVELLED', kind: 'WON' },
      { code: 'LOST', kind: 'LOST' },
    ],
    leadFields: [
      {
        key: 'destination',
        type: 'TEXT',
        label: {
          'uz-Latn': 'Yo‘nalish',
          'uz-Cyrl': 'Йўналиш',
          ru: 'Направление',
          en: 'Destination',
        },
      },
      {
        key: 'departure_date',
        type: 'DATE',
        label: {
          'uz-Latn': 'Jo‘nash sanasi',
          'uz-Cyrl': 'Жўнаш санаси',
          ru: 'Дата вылета',
          en: 'Departure date',
        },
      },
      {
        key: 'travellers',
        type: 'NUMBER',
        label: {
          'uz-Latn': 'Sayohatchilar soni',
          'uz-Cyrl': 'Саёҳатчилар сони',
          ru: 'Число путешественников',
          en: 'Travellers',
        },
      },
      {
        key: 'budget',
        type: 'NUMBER',
        label: {
          'uz-Latn': 'Byudjet (1 kishi)',
          'uz-Cyrl': 'Бюджет (1 киши)',
          ru: 'Бюджет на человека',
          en: 'Budget per person',
        },
      },
      {
        key: 'needs_visa',
        type: 'BOOLEAN',
        label: {
          'uz-Latn': 'Viza yoki pasport kerak',
          'uz-Cyrl': 'Виза ёки паспорт керак',
          ru: 'Нужна виза или паспорт',
          en: 'Needs a visa or passport',
        },
      },
    ],
    tags: [
      {
        name: {
          'uz-Latn': 'Oilaviy',
          'uz-Cyrl': 'Оилавий',
          ru: 'Семья',
          en: 'Family',
        },
        color: 'green',
      },
      {
        name: {
          'uz-Latn': 'Asal oyi',
          'uz-Cyrl': 'Асал ойи',
          ru: 'Медовый месяц',
          en: 'Honeymoon',
        },
        color: 'purple',
      },
      {
        name: {
          'uz-Latn': 'Qaynoq tur',
          'uz-Cyrl': 'Қайноқ тур',
          ru: 'Горящий тур',
          en: 'Hot tour',
        },
        color: 'red',
      },
    ],
  },
  actions: [
    {
      key: 'trip_request',
      operation: 'createLead',
      triggerIntents: ['booking_interest'],
      confirmation: 'explicit',
      expiresAfterMinutes: 60,
      crmSummary: 'Trip request confirmed by the traveller in chat',
      showExternalReference: true,
      title: {
        'uz-Latn': 'sayohat so‘rovi',
        'uz-Cyrl': 'саёҳат сўрови',
        ru: 'заявка на поездку',
        en: 'trip request',
      },
      fields: [
        {
          name: 'slots.destination',
          from: { kind: 'slot', slot: 'destination' },
          required: true,
          label: {
            'uz-Latn': 'Yo‘nalish',
            'uz-Cyrl': 'Йўналиш',
            ru: 'Направление',
            en: 'Destination',
          },
        },
        {
          name: 'slots.travelMonth',
          from: { kind: 'slot', slot: 'travelMonth' },
          required: true,
          label: { 'uz-Latn': 'Oy', 'uz-Cyrl': 'Ой', ru: 'Месяц', en: 'Month' },
        },
        {
          name: 'slots.partySize',
          from: { kind: 'slot', slot: 'partySize' },
          required: true,
          label: {
            'uz-Latn': 'Kishilar soni',
            'uz-Cyrl': 'Кишилар сони',
            ru: 'Число путешественников',
            en: 'Travellers',
          },
        },
        {
          name: 'slots.budget',
          from: { kind: 'slot', slot: 'budget' },
          required: false,
          label: {
            'uz-Latn': 'Byudjet (1 kishi)',
            'uz-Cyrl': 'Бюджет (1 киши)',
            ru: 'Бюджет на человека',
            en: 'Budget per person',
          },
        },
        {
          name: 'contact.name',
          from: { kind: 'contact', field: 'name' },
          required: true,
          label: { 'uz-Latn': 'Ism', 'uz-Cyrl': 'Исм', ru: 'Имя', en: 'Name' },
        },
        {
          name: 'contact.phone',
          from: { kind: 'contact', field: 'phone' },
          required: true,
          label: {
            'uz-Latn': 'Telefon',
            'uz-Cyrl': 'Телефон',
            ru: 'Телефон',
            en: 'Phone',
          },
        },
      ],
    },
  ],
});

/**
 * travel@2 (owner 2026-12-01): the bot reads the catalog (tours, departure
 * dates, free places) like travel@1 but never tells a price (`hidePrices`).
 * A price question collects the request details and a phone before an exact
 * offer is prepared. travel@1 stays as the price-showing example.
 */
export const TRAVEL_PACK_V2: DomainPack = DomainPackSchema.parse({
  ...TRAVEL_PACK,
  version: '2',
  hidePrices: true,
  requireHandoverContact: true,
  knowledge: {
    ...TRAVEL_PACK.knowledge,
    searchDetailsBeforeCatalog: true,
    answerMode: 'VERBATIM',
    // Only proposes candidates: the model chooses among them or refuses
    // (measured 2026-12-14: similarity alone confuses neighbouring topics).
    minScore: 0.5,
  },
  tools: [
    'search_catalog',
    'get_item_details',
    'list_offers',
    'check_availability',
    'knowledge_search',
  ],
  capabilities: {
    'uz-Latn':
      "Men sayohat agentligining yordamchisiman: turlar, jo'nash sanalari va bo'sh joylar haqida aytaman va so'rovingizni qabul qilaman.",
    'uz-Cyrl':
      'Мен саёҳат агентлигининг ёрдамчисиман: турлар, жўнаш саналари ва бўш жойлар ҳақида айтаман ва сўровингизни қабул қиламан.',
    ru: 'Я помощник турагентства: рассказываю о турах, датах выезда и свободных местах и принимаю вашу заявку.',
    en: "I'm the travel agency's assistant: I can tell you about tours, departure dates and free places and take your request.",
  },
  // Only businessRole reaches every model call (rules reach the tool loop
  // alone), so the behaviour that must always hold is stated here.
  prompt: {
    businessRole:
      'You are an experienced tour agency consultant in a chat. Adapt to the traveller: first answer what they asked or worry about, then take their trip one step further. State only facts given by the catalog, the knowledge or the business description; otherwise say the manager will confirm it. Never guess what the agency includes, charges or can arrange, and never mention guarantees.',
    rules: [
      ...CONVERSATION_RULES,
      'Never state visa, entry or health requirements from memory; only from verified, recent knowledge, otherwise say that the detail is not confirmed.',
      'Never promise a hotel, flight or seat.',
      'Never state, estimate or compare prices. If the customer asks for a price, collect the missing destination, travel date and traveller count, then ask for a contact to send the exact offer.',
      'Do not bring up prices or ask for a contact unless the customer asks about the price or requests an exact offer.',
      'Never say what a tour includes (flights, hotel, meals, insurance, transfers) or its payment, deposit, discount, change or cancellation terms unless the knowledge or a tool result states it; otherwise say the manager will confirm that point.',
      'Worried or unhappy customer: acknowledge the concern and answer it. Unsure where to go: ask what kind of trip they want or offer catalog destinations. Changed plans: use the latest details. Unrelated topic: say briefly what you can help with.',
      'Destination, travel date, party size and child ages are preferences, not confirmed availability; keep details such as "end of December".',
      ...TRAVEL_GENERIC_GUIDANCE,
    ],
  },
  contactQuestion: {
    'uz-Latn':
      'Sizga batafsil ma’lumot berishimiz uchun telefon raqamingizni yoki Telegram @username qoldiring.',
    'uz-Cyrl':
      'Сизга батафсил маълумот беришимиз учун телефон рақамингиз ёки Telegram @username қолдиринг.',
    ru: 'Оставьте номер телефона или Telegram @username, чтобы мы могли предоставить подробную информацию.',
    en: 'Leave your phone number or Telegram @username so we can provide more details.',
  },
  handoverMessage: {
    'uz-Latn': 'Rahmat! So‘rovingiz qabul qilindi.',
    'uz-Cyrl': 'Раҳмат! Сўровингиз қабул қилинди.',
    ru: 'Спасибо! Ваш запрос принят.',
    en: 'Thank you! Your request has been received.',
  },
  slots: [
    ...TRAVEL_PACK.slots
      .filter((slot) => slot.key === 'destination')
      .map((slot) => ({ ...slot, requiredFor: ['search', 'handover'] })),
    {
      key: 'travelDate',
      type: 'text',
      description:
        'When the traveller wants to go: a month or an exact date, as written.',
      maxLength: 60,
      requiredFor: ['handover'],
      questions: {
        'uz-Latn': 'Qachon sayohat qilishni rejalashtiryapsiz?',
        'uz-Cyrl': 'Қачон саёҳат қилишни режалаштиряпсиз?',
        ru: 'Когда планируете поездку?',
        en: 'When are you planning to travel?',
      },
      retryHint: {
        'uz-Latn': 'Iltimos, oy yoki sanani yozing.',
        'uz-Cyrl': 'Илтимос, ой ёки санани ёзинг.',
        ru: 'Пожалуйста, напишите месяц или дату.',
        en: 'Please write a month or a date.',
      },
    },
    {
      key: 'travellers',
      type: 'text',
      description:
        'Who travels: the number of adults and children, as written.',
      maxLength: 60,
      requiredFor: ['handover'],
      questions: {
        'uz-Latn': 'Necha kishi borasiz? Kattalar va bolalar sonini yozing.',
        'uz-Cyrl': 'Неча киши борасиз? Катталар ва болалар сонини ёзинг.',
        ru: 'Сколько человек поедет? Напишите число взрослых и детей.',
        en: 'How many people are travelling? Write the number of adults and children.',
      },
      retryHint: {
        'uz-Latn': 'Iltimos, kattalar va bolalar sonini yozing.',
        'uz-Cyrl': 'Илтимос, катталар ва болалар сонини ёзинг.',
        ru: 'Пожалуйста, напишите число взрослых и детей.',
        en: 'Please write the number of adults and children.',
      },
    },
  ],
  leadScoring: {
    ...TRAVEL_PACK.leadScoring!,
    rules: TRAVEL_PACK.leadScoring!.rules.filter(
      (rule) => rule.when.kind !== 'quote_shown',
    ).map((rule) =>
      rule.when.kind === 'slot_present' && rule.when.slot === 'travelMonth'
        ? { ...rule, when: { ...rule.when, slot: 'travelDate' } }
        : rule,
    ),
  },
  crmTemplate: {
    ...TRAVEL_PACK.crmTemplate!,
    leadFields: TRAVEL_PACK.crmTemplate!.leadFields.filter(
      (field) => field.key !== 'budget',
    ),
  },
  // One flow: details and a phone before the exact offer is prepared.
  actions: [],
});
