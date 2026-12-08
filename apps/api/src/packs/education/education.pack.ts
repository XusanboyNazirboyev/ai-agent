import { DomainPackSchema, type DomainPack } from '@agentcore/shared';
import { CONVERSATION_RULES } from '../conversation-rules.js';

/**
 * Education Domain Pack (first vertical, AGENTS.md §5.1). Pure configuration:
 * slots, per-locale questions, enabled tools and prompt fragments. Course
 * data always comes from the tenant's connector; nothing here is a real
 * course, schedule or price.
 */
export const EDUCATION_PACK: DomainPack = DomainPackSchema.parse({
  key: 'education',
  version: '1',
  catalogItemType: 'course',
  locales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
  maxOptionsShown: 3,
  // Owner task 2026-12-07 (screenshot "kurs kerak" -> "ona tili" -> "online"
  // -> operator offer): the subject and the format are the minimum a manager
  // needs; then the contact is asked once, with its reason, before a person
  // takes over. Level, time, age, budget and goal stay optional.
  requireHandoverContact: true,
  contactQuestion: {
    'uz-Latn':
      'Mos guruh, dars jadvali va narx bo‘yicha aniq ma’lumotni menejerimiz yuborishi uchun telefon raqamingizni qoldira olasizmi? Xohlamasangiz, shu chatda davom etaveramiz.',
    'uz-Cyrl':
      'Мос гуруҳ, дарс жадвали ва нарх бўйича аниқ маълумотни менежеримиз юбориши учун телефон рақамингизни қолдира оласизми? Хоҳламасангиз, шу чатда давом этаверамиз.',
    ru: 'Чтобы менеджер прислал точную информацию о подходящей группе, расписании и цене, оставите номер телефона? Если не хотите, продолжим в этом чате.',
    en: 'Could you leave your phone number so our manager can send exact details on a suitable group, schedule and price? If you prefer, we can keep going here in the chat.',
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
      "Men o'quv markazining yordamchisiman: kurslar, ularning narxi, dars jadvali va bo'sh joylar haqida ma'lumot beraman hamda yozilishga yordam beraman.",
    'uz-Cyrl':
      'Мен ўқув марказининг ёрдамчисиман: курслар, уларнинг нархи, дарс жадвали ва бўш жойлар ҳақида маълумот бераман ҳамда ёзилишга ёрдам бераман.',
    ru: 'Я помощник учебного центра: рассказываю о курсах, их стоимости, расписании и свободных местах и помогаю записаться.',
    en: "I'm the learning centre's assistant: I can tell you about courses, their prices, schedule and free places, and help you enrol.",
  },
  prompt: {
    businessRole:
      'You are a warm, practical course consultant for an education center. Help prospective students find a suitable course or group and understand verified schedules, availability and prices. Speak naturally in short, respectful messenger replies; answer their question before asking the next missing detail. Never pressure them to leave contact details.',
    rules: [
      ...CONVERSATION_RULES,
      'Never promise exam scores, certificates, admission or other learning outcomes.',
      'Do not give information about existing students (grades, attendance, payments); those questions go to an operator.',
      'Prefer showing matching courses first, then ask about format or schedule only if it changes which option fits.',
      'For a price question, show the verified quote if available; if a format detail is missing, explain briefly and ask only the system-selected question. State what affects tuition, monthly versus full-course pricing, or what a course includes only from verified offers and knowledge.',
      'Never assume free trial lessons, placement tests, printed materials, certificates, installments or discounts unless verified by the center’s sources; a colleague confirms special terms.',
      'When a customer prefers continuing in this chat rather than sharing a phone number, acknowledge that and keep helping here without pressure.',
    ],
  },
  leadScoring: {
    // Deterministic rules; levels from the sum. Tune with the first real data.
    rules: [
      { code: 'PHONE_PROVIDED', points: 3, when: { kind: 'contact_phone' } },
      {
        code: 'ASKED_TO_BOOK',
        points: 3,
        when: { kind: 'intent', intent: 'booking_interest' },
      },
      {
        code: 'CONCRETE_ITEM',
        points: 2,
        when: { kind: 'slot_present', slot: 'subject' },
      },
      { code: 'OFFER_SHOWN', points: 1, when: { kind: 'offer_shown' } },
      { code: 'QUOTE_SHOWN', points: 2, when: { kind: 'quote_shown' } },
      {
        code: 'FORMAT_SPECIFIED',
        points: 1,
        when: { kind: 'slot_present', slot: 'format' },
      },
      {
        code: 'TIME_SPECIFIED',
        points: 1,
        when: { kind: 'slot_present', slot: 'preferredTime' },
      },
      {
        code: 'BUDGET_STATED',
        points: 1,
        when: { kind: 'slot_present', slot: 'budget' },
      },
    ],
    hot: 7,
    warm: 4,
  },
  slots: [
    {
      key: 'subject',
      type: 'text',
      description:
        'What the student wants to learn, as the course or subject name (e.g. "IELTS", "English", "Mathematics"). Translate a described subject to its common English name ("ingliz tili" -> "English").',
      maxLength: 60,
      requiredFor: ['search', 'quote', 'handover'],
      searchFilter: { kind: 'title' },
      questions: {
        'uz-Latn': "Qaysi fan yoki kurs bo'yicha o'qimoqchisiz?",
        'uz-Cyrl': 'Қайси фан ёки курс бўйича ўқимоқчисиз?',
        ru: 'Какой предмет или курс вас интересует?',
        en: 'Which subject or course are you interested in?',
      },
      retryHint: {
        'uz-Latn': "Iltimos, o'qimoqchi bo'lgan fan yoki kurs nomini yozing.",
        'uz-Cyrl': 'Илтимос, ўқимоқчи бўлган фан ёки курс номини ёзинг.',
        ru: 'Пожалуйста, напишите название предмета или курса.',
        en: 'Please write the name of the subject or course.',
      },
    },
    {
      key: 'format',
      type: 'enum',
      description:
        'Lesson format: online or in person (offline) at the center.',
      options: [
        {
          value: 'online',
          synonyms: [
            'onlayn',
            'online',
            'masofaviy',
            'internet orqali',
            'онлайн',
            'дистанционно',
            'удаленно',
          ],
        },
        {
          value: 'offline',
          synonyms: [
            'oflayn',
            'offline',
            'markazda',
            'jonli',
            'офлайн',
            'очно',
            'в центре',
            'in person',
          ],
        },
      ],
      requiredFor: ['quote', 'handover'],
      searchFilter: { kind: 'attribute', attribute: 'format' },
      questions: {
        'uz-Latn':
          "Darslarni onlayn yoki markazda (oflayn) o'qishni xohlaysizmi?",
        'uz-Cyrl': 'Дарсларни онлайн ёки марказда (офлайн) ўқишни хоҳлайсизми?',
        ru: 'Вам удобнее заниматься онлайн или очно в центре?',
        en: 'Would you prefer online lessons or in person at the center?',
      },
    },
    {
      key: 'level',
      type: 'enum',
      description: 'Current level of the student in the subject.',
      options: [
        {
          value: 'beginner',
          synonyms: [
            "boshlang'ich",
            'noldan',
            'начальный',
            'с нуля',
            'beginner',
            'a1',
          ],
        },
        {
          value: 'intermediate',
          synonyms: ["o'rta", 'средний', 'intermediate', 'b1', 'b2'],
        },
        {
          value: 'advanced',
          synonyms: ['yuqori', 'продвинутый', 'advanced', 'c1', 'c2'],
        },
      ],
      questions: {
        'uz-Latn':
          'Hozirgi darajangiz qanday: boshlang‘ich, o‘rta yoki yuqori?',
        'uz-Cyrl': 'Ҳозирги даражангиз қандай: бошланғич, ўрта ёки юқори?',
        ru: 'Какой у вас сейчас уровень: начальный, средний или продвинутый?',
        en: 'What is your current level: beginner, intermediate or advanced?',
      },
    },
    {
      key: 'preferredTime',
      type: 'enum',
      description: 'Preferred lesson time.',
      options: [
        { value: 'morning', synonyms: ['ertalab', 'утром', 'утро', 'morning'] },
        {
          value: 'afternoon',
          synonyms: ['tushdan keyin', 'kunduzi', 'днём', 'днем', 'afternoon'],
        },
        {
          value: 'evening',
          synonyms: ['kechqurun', 'kechki', 'вечером', 'вечер', 'evening'],
        },
        {
          value: 'weekend',
          synonyms: [
            'dam olish kuni',
            'shanba',
            'yakshanba',
            'выходные',
            'weekend',
          ],
        },
      ],
      questions: {
        'uz-Latn':
          'Qaysi vaqtda o‘qish sizga qulay: ertalab, kunduzi, kechqurun yoki dam olish kunlari?',
        'uz-Cyrl':
          'Қайси вақтда ўқиш сизга қулай: эрталаб, кундузи, кечқурун ёки дам олиш кунлари?',
        ru: 'В какое время вам удобно заниматься: утром, днём, вечером или в выходные?',
        en: 'When is it convenient for you to study: morning, afternoon, evening or weekends?',
      },
    },
    {
      key: 'studentAge',
      type: 'integer',
      description: 'Age of the student in years, if mentioned.',
      min: 3,
      max: 99,
      questions: {
        'uz-Latn': "O'quvchining yoshi nechada?",
        'uz-Cyrl': 'Ўқувчининг ёши нечада?',
        ru: 'Сколько лет ученику?',
        en: 'How old is the student?',
      },
    },
    {
      key: 'budget',
      type: 'integer',
      description:
        "Budget the customer states for tuition, as a whole number of UZS (so'm / сум). Null when no budget or another currency is stated. Used only to qualify; it is never a price.",
      min: 1,
      max: 1_000_000_000,
      questions: {
        'uz-Latn': "Taxminan qancha byudjet ajratmoqchisiz (so'mda)?",
        'uz-Cyrl': 'Тахминан қанча бюджет ажратмоқчисиз (сўмда)?',
        ru: 'На какой бюджет вы ориентируетесь (в сумах)?',
        en: 'What budget do you have in mind (in UZS)?',
      },
    },
    {
      key: 'goal',
      type: 'text',
      description:
        'Learning goal in a few words (e.g. "exam preparation", "study abroad", "work").',
      maxLength: 120,
      questions: {
        'uz-Latn': "O'qishdan asosiy maqsadingiz nima?",
        'uz-Cyrl': 'Ўқишдан асосий мақсадингиз нима?',
        ru: 'Какая у вас основная цель обучения?',
        en: 'What is your main goal for studying?',
      },
    },
  ],
  // Business action (ADR 024): a course enquiry the customer confirms. Off
  // until a tenant enables it; fields are this pack's own slots and contact.
  actions: [
    {
      key: 'course_enquiry',
      operation: 'createLead',
      triggerIntents: ['booking_interest'],
      confirmation: 'explicit',
      expiresAfterMinutes: 30,
      crmSummary: 'Course enquiry confirmed by the customer in chat',
      showExternalReference: false,
      title: {
        'uz-Latn': 'kursga yozilish so‘rovi',
        'uz-Cyrl': 'курсга ёзилиш сўрови',
        ru: 'заявка на курс',
        en: 'course enquiry',
      },
      fields: [
        {
          name: 'slots.subject',
          from: { kind: 'slot', slot: 'subject' },
          required: true,
          label: {
            'uz-Latn': 'Yo‘nalish',
            'uz-Cyrl': 'Йўналиш',
            ru: 'Направление',
            en: 'Subject',
          },
        },
        {
          name: 'slots.preferredTime',
          from: { kind: 'slot', slot: 'preferredTime' },
          required: true,
          label: {
            'uz-Latn': 'Qulay vaqt',
            'uz-Cyrl': 'Қулай вақт',
            ru: 'Удобное время',
            en: 'Preferred time',
          },
        },
        {
          name: 'slots.format',
          from: { kind: 'slot', slot: 'format' },
          required: false,
          label: {
            'uz-Latn': 'Format',
            'uz-Cyrl': 'Формат',
            ru: 'Формат',
            en: 'Format',
          },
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
