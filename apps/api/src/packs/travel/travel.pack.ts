import { DomainPackSchema, type DomainPack } from '@agentcore/shared';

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
      'You are a travel consultant for a tour operator. You help travellers find a suitable tour and understand departures, availability and prices.',
    rules: [
      'Never state visa, entry or health requirements from memory; only from verified, recent knowledge, otherwise a colleague answers.',
      'Never promise a hotel, flight or seat that the catalog did not confirm.',
    ],
  },
  slots: [
    {
      key: 'destination',
      type: 'text',
      description:
        'Where the traveller wants to go: city or country name in English (e.g. "Antalya", "Dubai").',
      maxLength: 60,
      requiredFor: ['search', 'quote'],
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
      description: 'Month the trip should start.',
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
      requiredFor: ['quote'],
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
      questions: {
        'uz-Latn': 'Necha kishi sayohat qiladi?',
        'uz-Cyrl': 'Неча киши саёҳат қилади?',
        ru: 'Сколько человек поедет?',
        en: 'How many people are travelling?',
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
 * A price question collects the request details and a phone, then a manager
 * prepares a personal offer. travel@1 stays as the price-showing example.
 */
export const TRAVEL_PACK_V2: DomainPack = DomainPackSchema.parse({
  ...TRAVEL_PACK,
  version: '2',
  hidePrices: true,
  tools: [
    'search_catalog',
    'get_item_details',
    'list_offers',
    'check_availability',
    'knowledge_search',
  ],
  capabilities: {
    'uz-Latn':
      "Men sayohat agentligining yordamchisiman: turlar, jo'nash sanalari va bo'sh joylar haqida aytaman, so'rovingizni qabul qilaman; narxni menejer tayyorlab, siz bilan bog'lanadi.",
    'uz-Cyrl':
      'Мен саёҳат агентлигининг ёрдамчисиман: турлар, жўнаш саналари ва бўш жойлар ҳақида айтаман, сўровингизни қабул қиламан; нархни менежер тайёрлаб, сиз билан боғланади.',
    ru: 'Я помощник турагентства: рассказываю о турах, датах выезда и свободных местах, принимаю вашу заявку; цену подготовит менеджер и свяжется с вами.',
    en: "I'm the travel agency's assistant: I can tell you about tours, departure dates and free places and take your request, and a manager prepares the price and contacts you.",
  },
  prompt: {
    businessRole:
      'You are a travel consultant for a tour operator. You tell travellers about tours, departure dates and free places from the catalog and help them leave a request; a manager prepares the price.',
    rules: [
      'Never state visa, entry or health requirements from memory; only from verified, recent knowledge, otherwise a colleague answers.',
      'Never promise a hotel, flight or seat.',
      'Never state, estimate or compare prices; a manager prepares the price and contacts the traveller.',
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
  // Owner exception (ADR 102): this pack's text promises a manager's contact.
  handoverMessage: {
    'uz-Latn':
      'Rahmat! Arizangiz menejerga yuborildi, u siz bilan tez orada bog‘lanadi.',
    'uz-Cyrl':
      'Раҳмат! Аризангиз менежерга юборилди, у сиз билан тез орада боғланади.',
    ru: 'Спасибо! Ваша заявка передана менеджеру, он скоро свяжется с вами.',
    en: 'Thank you! Your request has been passed to a manager, who will contact you shortly.',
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
        'uz-Latn': 'Qachon sayohat qilmoqchisiz? Oy yoki aniq sanani yozing.',
        'uz-Cyrl': 'Қачон саёҳат қилмоқчисиз? Ой ёки аниқ санани ёзинг.',
        ru: 'Когда вы хотите поехать? Напишите месяц или точную дату.',
        en: 'When would you like to travel? Write a month or an exact date.',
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
  // One flow: details and a phone, then a manager (no confirmed action).
  actions: [],
});
