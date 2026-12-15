import type { LocalePack } from '../core/locales/locale-pack.js';

/**
 * Initial customer locales. All are `beta` with `nativeReviewed: false`:
 * the wording was written for this implementation and has not been reviewed
 * by native speakers, and the D18 eval threshold has not been measured with a
 * live model. Promote a locale only after both happen.
 *
 * Uzbek uses the respectful "siz" form throughout. The Cyrillic pack was
 * transliterated from the Latin text with the shared transliterator and
 * checked by hand; it still needs native review like the others.
 *
 * Handover notices say only that the message was recorded: operator
 * notification is not built yet (Phase 5), so no template may promise a
 * reply time or claim that a person has taken the case.
 */

const claimSynonyms = [
  ['chegirma', 'skidka', 'скидк', 'чегирма', 'discount'],
  ['kafolat', 'кафолат', 'гарант', 'guarantee', 'warranty'],
  [
    'bepul',
    'tekin',
    'бепул',
    'текин',
    'бесплатн',
    'free of charge',
    'for free',
  ],
  ['aksiya', 'акция', 'акци', 'promo'],
];

const forbiddenUz = [
  'chegirma',
  'skidka',
  'kafolat',
  'bepul',
  'tekin',
  'aksiya',
];
const forbiddenUzCyrl = [
  'чегирма',
  'скидк',
  'кафолат',
  'бепул',
  'текин',
  'акция',
];

export const UZ_LATN: LocalePack = {
  crisis: {
    phrases: ['o‘zimni o‘ldir', 'jonimga qasd', 'o‘z jonimga'],
    clauses: [
      'yashagim kelmayapti',
      'yashagim yo‘q',
      'yashashni xohlamayman',
      'o‘lgim kelyapti',
    ],
    fillers: ['men', 'endi', 'umuman', 'hech', 'juda'],
  },
  id: 'uz-Latn',
  deferPersons: [
    'operator',
    'menejer',
    'mutaxassis',
    'hamkasb',
    'xodim',
    'jamoamiz',
  ],
  deferVerbs: [
    'yetkaz',
    'tushuntir',
    'aniqlash',
    'aniqlab',
    'tekshir',
    'javob ber',
    'bildir',
    'yetkaz',
    'ko‘rib chiq',
  ],
  contactWords: ['telefon', 'raqam', 'kontakt', '@', 'telegram'],
  deferStems: [
    'aniqlashtirib beramiz',
    'aniqlashtirib berishadi',
    'aniqlashtirib beradi',
    'aniqlashtirib aytamiz',
    'aniqlashtirib aytadi',
    'aniqlashtirib bildiramiz',
    'aniqlashtirib bildiradi',
    'tekshirib beramiz',
    'tekshirib berishadi',
    'tekshirib beradi',
    'tekshirib aytamiz',
    'tekshirib aytadi',
    'tekshirib bildiramiz',
    'tekshirib bildiradi',
    'aniqlashtirgandan keyin',
    'operatorimiz tez orada',
  ],
  contactPurposeQuestions: [
    'nega',
    'nimaga',
    'nima uchun',
    'nega raqamim kerak',
    'telefon raqamim nima uchun kerak',
    'nega telefonimni qoldirishim kerak',
    'nega raqamimni jo‘natishim kerak',
    'nega raqamimni berishim kerak',
    'raqamim nimaga kerak',
    'nega nomerimni berishim kerak',
  ],
  language: 'uz',
  script: 'Latn',
  status: 'beta',
  nativeReviewed: false,
  intlLocale: 'uz-Latn-UZ',
  promptName: 'Uzbek in Latin script',
  toneGuidance:
    "Use warm, natural conversational Uzbek with the respectful 'siz' form, like a helpful consultant in a messenger chat rather than stiff bureaucratic text. Keep replies short (1-3 sentences). Use the Latin alphabet with o‘ and g‘; never switch to Cyrillic.",
  intentExamples: {
    // Owner test chat 2026-11-30: informal and misspelt forms were read as a search.
    capabilities: [
      'nima qila olasiz?',
      'kim bilan yozishyapman?',
      'vazifang nima?',
      'vazifang nma',
      'seni vazifang nima',
      'nima ish qilasan?',
    ],
    small_talk: [
      'qalaysiz?',
      'ishlar yaxshimi?',
      'bugungi sana?',
      'soat necha bo‘ldi?',
    ],
    catalog_overview: [
      "qanday yo'nalishlaringiz bor?",
      "ro'yxatini tashlab bering",
      'qanaqa kurslar bor?',
      'qanaqa xizmatlar bor?',
      'qanaqa hizmatlar bor?',
      'qanday xizmatlar bor?',
      'katalogda nima bor?',
      'katalogda nima bor o‘zi?',
    ],
    language_question: [
      'qaysi tillarda gaplashasiz?',
      'ruscha yozsam tushunasizmi?',
    ],
    frustration: [
      'tushunmayapsiz',
      'nega javob bermayapsiz?',
      "yana o'sha savolni beryapsiz",
    ],
    complaint: ['pulimni qaytaring', 'xizmatingizdan noroziman'],
  },
  templates: {
    greeting: 'Assalomu alaykum! Sizga qanday yordam bera olaman?',
    error:
      'Kechirasiz, hozir so‘rovingizga javob bera olmadim. Iltimos, birozdan so‘ng qayta yozing yoki operator bilan bog‘lanishni xohlasangiz, ayting.',
    noResults: 'Kechirasiz, so‘rovingiz bo‘yicha mos variant topilmadi.',
    offerOperator: 'Xohlasangiz, savolingizni operatorga yetkazaman.',
    // Ambulance 103: gov.uz/en/advice/63/document/1090 (2026-12-14).
    crisis:
      'Buni eshitib xavotirlandim. Siz yolg‘iz emassiz. Hozir xavf ostida bo‘lsangiz, iltimos, darhol 103 (tez yordam) ga qo‘ng‘iroq qiling va yaqin odamingizga ayting. Xabaringiz operator uchun qayd etildi.',
    offerDeclined: 'Mayli. Yana savolingiz bo‘lsa, shu yerga yozing.',
    optionsIntro: 'Sizga mos variantlar:',
    notUnderstood: 'Kechirasiz, javobingizni to‘liq tushunmadim.',
    outOfScope: 'Kechirasiz, bu bo‘yicha yordam bera olmayman.',
    languageSwitched:
      'Albatta, endi o‘zbek tilida yozaman. Sizga qanday yordam bera olaman?',
    languageMirror:
      'Albatta! Qaysi tilda yozsangiz, o‘sha tilda javob beraman. Sizga qanday yordam bera olaman?',
    languagesSpoken:
      'Men o‘zbek (lotin va kirill yozuvida), rus va ingliz tillarida yozaman. Boshqa tillarda hozircha javob bera olmayman.',
    catalogIntro: 'Hozir bizda bor variantlar:',
    catalogEmpty: 'Katalogda hozircha ko‘rsatadigan variant yo‘q.',
    catalogUnavailable: 'Hozir katalog ro‘yxatini ko‘rsatib bera olmayman.',
    languageClarification:
      'Iltimos, o‘zbek, rus yoki ingliz tilida yozing. / Пожалуйста, пишите на узбекском, русском или английском. / Please write in Uzbek, Russian or English.',
    operatorDelayNotice:
      'Xabaringiz jamoamizga yuborilgan, javob biroz kechikmoqda. Kutganingiz uchun uzr so‘raymiz.',
    phoneRequest:
      'Xohlasangiz, jamoamiz siz bilan bog‘lanishi uchun telefon raqamingizni yozib qoldiring.',
    contactNotGiven: 'Tushunarli. Savolingiz jamoamiz uchun saqlandi.',
    contactPurpose:
      'Bu ma’lumot sizga aniq javob va taklif yuborish uchun kerak. Xohlasangiz, savollaringizni shu yerda yozishda davom eting.',
    knowledgeClarification:
      'Bu haqida hozircha tasdiqlangan ma’lumot topmadim. Aynan nimani nazarda tutganingizni biroz batafsilroq yozib bera olasizmi?',
    priceOnRequest: 'Aniq narx so‘rovingiz tafsilotlariga qarab belgilanadi.',
    customQuote:
      'Narx sizning talablaringizga qarab alohida tayyorlanadi: buning uchun bir-ikki ma’lumot so‘rayman.',
    discountUnavailable:
      'Men chegirma taklif qila olmayman va uni tasdiqlay olmayman. Boshqa savollaringizga bajonidil javob beraman.',
    followUp:
      'Assalomu alaykum! Savolingiz bo‘yicha yordam kerak bo‘lsa, yozing. Eslatmalarni to‘xtatish uchun /stop deb yozing.',
    optOutConfirmation: 'Xo‘p, endi eslatma yubormaymiz.',
    smallTalk: 'Rahmat, yaxshi!',
    capabilities:
      'Men avtomatik yordamchiman: savollaringizga javob beraman, mos variantni tanlashga yordam beraman va kerak bo‘lsa xodim bilan bog‘layman.',
    frustration:
      'Kechirasiz, tushunarsiz bo‘ldi. Boshqacha qilib so‘rayman; xohlasangiz, xodim bilan bog‘lanishingiz mumkin, "operator" deb yozing.',
    anythingElse: 'Yana nima bilan yordam bera olaman?',
    voiceNotUnderstood:
      'Ovozli xabaringizni tushuna olmadim. Iltimos, yozib yuboring.',
    videoAskQuestion: 'Videoni oldim. U haqida nimani bilmoqchisiz?',
    videoUnavailable:
      'Videoni ocha olmadim. Undagi qaysi jihat sizni qiziqtirayotganini yozing.',
    commentPublicReply:
      'Rahmat! Batafsil ma’lumotni sizga shaxsiy xabarda yubordik.',
    aiDisclosure:
      'Men avtomatlashtirilgan sun’iy intellekt yordamchisiman. Sizga mos variantni tanlash va dolzarb ma’lumotni tekshirishda yordam bera olaman; istalgan vaqtda xodim bilan bog‘lanishni so‘rashingiz mumkin.',
    handover: {
      CUSTOMER_REQUEST:
        'Albatta. Xodim bilan bog‘lanish haqidagi so‘rovingiz saqlandi.',
      COMPLAINT:
        'Noqulaylik uchun uzr so‘raymiz. Murojaatingiz jamoamiz uchun saqlandi.',
      NEGOTIATION:
        'Narx shartlari va to‘lov masalalarini jamoamiz hal qiladi. So‘rovingiz ular uchun saqlandi.',
      AUTH_REQUIRED:
        'Xavfsizlik uchun to‘lov va shaxsiy ma’lumotlarni bu yerda tekshira olmayman. Savolingiz jamoamiz uchun saqlandi.',
      NO_DATA:
        'Hozircha bu ma’lumot menda yo‘q. Savolingiz jamoamiz uchun saqlandi.',
      GUARDRAIL:
        'Hozir bu savolga ishonchli javob bera olmayman. Savolingiz jamoamiz uchun saqlandi.',
      BUDGET_EXCEEDED:
        'Hozir suhbatni avtomatik davom ettira olmayman. Xabaringiz jamoamiz uchun saqlandi.',
      LLM_UNAVAILABLE:
        'Kechirasiz, texnik nosozlik sababli hozir javob bera olmayman. Xabaringiz jamoamiz uchun saqlandi.',
      CONNECTOR_UNAVAILABLE:
        'Kechirasiz, hozir dolzarb ma’lumotni tekshira olmayman. Xabaringiz jamoamiz uchun saqlandi.',
      TOOL_LOOP_LIMIT:
        'Tekshiruvni yakunlay olmadim. Xabaringiz jamoamiz uchun saqlandi.',
      LOW_LANG_CONFIDENCE:
        'Kechirasiz, sizni to‘g‘ri tushunganimga ishonchim komil emas. Xabaringiz jamoamiz uchun saqlandi.',
      VOICE_UNREADABLE:
        'Ovozli xabarlaringizni tushuna olmadik. Murojaatingiz jamoamiz uchun saqlandi.',
      STUCK:
        'Bir-birimizni to‘g‘ri tushunmayotgandek. Xabaringiz jamoamiz uchun saqlandi.',
      HIGH_VALUE:
        'Bu summani jamoamiz o‘zi tasdiqlaydi. So‘rovingiz ular uchun saqlandi.',
      LEGAL_UNVERIFIED:
        'Bu masala bo‘yicha tasdiqlangan ma’lumotim yo‘q. Savolingiz jamoamiz uchun saqlandi.',
      ACTION_FAILED:
        'Kechirasiz, so‘rovingizni hozir yakunlay olmadim. U jamoamiz uchun saqlandi.',
      ACTION_OUTCOME_UNKNOWN:
        'So‘rovingiz o‘tganini tasdiqlay olmadim. U jamoamiz tekshirishi uchun saqlandi.',
      REQUEST_COMPLETE: 'Rahmat! Ma’lumotlaringiz jamoamizga yuborildi.',
    },
    actions: {
      proposalIntro: 'Iltimos, tekshiring:',
      confirmPrompt:
        'Tasdiqlash uchun «{yes}», bekor qilish uchun «{no}» deb yozing.',
      received:
        'Rahmat, so‘rovingizni yuboryapman. Natijasini alohida xabar qilaman.',
      declined: 'Xo‘p, so‘rov yuborilmadi.',
      succeeded: 'So‘rovingiz qabul qilindi va tizimda qayd etildi.',
      succeededWithReference:
        'So‘rovingiz qabul qilindi va tizimda qayd etildi. Raqami: {reference}.',
      askName: 'Iltimos, ismingizni yozing.',
      expired:
        'Bu so‘rovning muddati o‘tgan, hech narsa yuborilmadi. Davom ettirish uchun so‘rovni qaytadan yozing.',
    },
    scheduling: {
      bookProposal:
        'Qabulni tasdiqlang: {service}, {when}, mutaxassis: {staff}.',
      cancelProposal:
        'Qabulni bekor qilamizmi: {service}, {when}, mutaxassis: {staff}?',
      rescheduleProposal:
        'Qabulni ko‘chiramizmi: {service}, {previous} o‘rniga {when}, mutaxassis: {staff}?',
      booked: 'Qabul tasdiqlandi: {service}, {when}, mutaxassis: {staff}.',
      cancelled: 'Qabul bekor qilindi: {service}, {when}.',
      rescheduled:
        'Qabul ko‘chirildi: yangi vaqt {when}, mutaxassis: {staff}. Oldingi vaqt ({previous}) bo‘shatildi.',
      released: 'Xo‘p, qabul band qilinmadi, vaqt bo‘shatildi.',
      kept: 'Xo‘p, qabulingiz o‘zgarishsiz qoladi.',
      holdExpired:
        'Siz uchun ushlab turilgan vaqt o‘tib ketdi, shu sababli qabul band qilinmadi. Qaysi vaqt qulay ekanini yozing, yangi vaqtlarni qidiraman.',
      notAvailableAnymore:
        'Bu o‘zgarishni endi bajarib bo‘lmaydi: qabul holati o‘zgargan. Nima kerakligini yozing, qaytadan tekshiraman.',
    },
    labels: {
      price: 'narxi',
      seats: 'bo‘sh o‘rinlar',
      starts: 'boshlanishi',
      availability: 'holati',
      details: 'Batafsil',
    },
    // uz-Latn consent text is the owner’s wording (ADR 045).
    voice: {
      consentPrompt:
        'Sifatni oshirish va xavfsizlik maqsadida suhbat yozib olinadi.',
      oneMoment: 'Bir daqiqa, tekshiryapman.',
      transferNotice: 'Sizni operatorimizga ulayman, iltimos, kuting.',
      afterHoursCallback:
        'Hozir ish vaqti emas. So‘rovingizni qayd etdim, operatorimiz ish vaqtida sizga qo‘ng‘iroq qiladi.',
    },
    availability: {
      AVAILABLE: 'joy bor',
      LIMITED: 'joy kam qoldi',
      SOLD_OUT: 'joy qolmagan',
      UNKNOWN: 'aniqlanmagan',
    },
  },
  optOutPhrases: [
    '/stop',
    'stop',
    "to'xtat",
    "to'xtating",
    'eslatma kerak emas',
  ],
  languageMirrorPhrases: [
    "o'sha tilda javob",
    "o'sha tilda yoz",
    'shu tilda javob',
    'shu tilda yoz',
    'qaysi tilda yozsam',
    'qaysi tilda yozsangiz',
    "o'zim yozgan tilda",
    'men yozgan tilda',
  ],
  languageRequestPhrases: [
    "o'zbekcha yozing",
    "o'zbek tilida yozing",
    "o'zbekcha javob bering",
    "o'zbekcha javob ber",
    "o'zbek tilida javob ber",
    "o'zbek tilida bo'lsin",
    "o'zbekcha bo'lsin",
    'lotin alifbosida yozing',
    'lotinchada yozing',
    'напишите латиницей',
  ],
  languageRequestNames: [
    'in uzbek',
    "o'zbekcha",
    "o'zbek tilida",
    'на узбекском',
    'по-узбекски',
    'по узбекски',
    'lotinchada',
    'lotin alifbosida',
    'на латинице',
  ],
  languageRequestVerbs: [
    'yozing',
    'yozsangiz',
    'yozib bering',
    'yozasizmi',
    'yoz',
    'gapiring',
    'gapirsangiz',
    'gapirasizmi',
    'gapir',
    'gaplashing',
    'gaplashsak',
    'gaplashaylik',
    'gaplashamiz',
    'gaplash',
    'muloqot qiling',
    'davom eting',
    'davom etaylik',
    // Informal forms seen in the owner's test chat (2026-11-17), e.g.
    // "ruschada yozib ber". "javob ber" and "bo'lsin" are too common to be
    // verbs ("inglizcha kurs bormi, javob bering"); they are phrases instead.
    'yozib ber',
    'yozgin',
    // Common misspellings: "inglizcha gapr".
    'gapr',
    'gapirgin',
    'gaplashgin',
    'tarjima qil',
    'tarjima qiling',
  ],
  actionConfirmPhrases: ['ha', 'tasdiqlayman', 'xa'],
  actionDeclinePhrases: [
    "yo'q",
    'bekor qilish',
    'yoq',
    "yo'q rahmat",
    "yo'q, rahmat",
    'kerak emas',
    "yo'q kerak emas",
    "yo'q, kerak emas",
    'shart emas',
  ],
  actionClaimStems: [
    "ro'yxatdan o'tdingiz",
    'ariza yaratildi',
    "so'rovingiz qayd etildi",
    'bron tasdiqlandi',
    // ADR 087: shops and services claim orders, not bookings.
    'buyurtmangiz tasdiqlandi',
    'buyurtmangiz qabul qilindi',
    'buyurtma rasmiylashtirildi',
  ],
  claimSynonyms,
  forbiddenClaimStems: forbiddenUz,
  phoneDeclinePhrases: [
    'telefon bermayman',
    'yo‘q bermayman',
    'yoq bermayman',
    'yuq bermayman',
    'raqam bermayman',
    'nomer bermayman',
    'raqamimni bermayman',
    'telefonimni bermayman',
    'telefon shart emas',
    'raqam shart emas',
    'shu yerda yozing',
    'shu yerda yozaman',
    'telegramim yo‘q',
    'telegramim ham yo‘q',
    'shu yerda ayting',
    'shu yerda aytavering',
    'instagramdan yozing',
    'instagramdan aytavering',
    'instagramdan javob bering',
    'instagramdan gaplashsak',
    'instagramdan gaplashsak bo‘ladimi',
    'instagramda gaplashsak',
    'instagramda gaplashsak bo‘ladimi',
    'shu yerda gaplashsak',
    'shu yerda gaplashsak bo‘ladimi',
    'shu yerda gaplashaylik',
    'directda gaplashsak',
    'directda gaplashsak bo‘ladimi',
    'directda yozing',
    'chatda yozing',
    'qongiroq qilmang',
    'qo‘ng‘iroq qilmang',
  ],
  phoneLeaveStems: ['qoldir'],
  greetingOpeners: [
    'assalomu alaykum',
    'assalom',
    'salom',
    'hayrli kun',
    'hayrli tong',
    'hayrli kech',
  ],
  phoneAskStems: ['telefon raqam', 'raqamingizni', 'nomeringizni'],
  contactRetryVariants: [
    'Aniq variantlar va tafsilotlarni yuborishimiz uchun kontakt qoldirishingiz mumkin. Telefon qulay bo‘lmasa, Telegram @username ham bo‘ladi.',
    'Xohlasangiz, o‘zingizga qulay aloqa usulini (masalan, Telegram @username) qoldiring, tafsilotlarni shu yerga yuboramiz.',
  ],
  phoneRequestVariants: [
    'Aniq ma’lumotni tayyorlab yuborishimiz uchun telefon raqamingiz yoki Telegram username’ingizni qoldirsangiz bo‘ladi.',
    'Sizga mos variantlarni batafsil yuborishimiz uchun telefon raqamingiz yoki Telegram username’ingizni qoldiring.',
    'Qulay vaqtda aniqlashtirib bera olishimiz uchun telefon raqamingizni qoldirsangiz, juda yaxshi bo‘lardi.',
    'Savollaringizga to‘liq javob berishimiz uchun telefon raqamingiz yoki Telegram username’ingizni yozib qoldiring.',
  ],
};

export const UZ_CYRL: LocalePack = {
  crisis: {
    phrases: ['ўзимни ўлдир', 'жонимга қасд', 'ўз жонимга'],
    clauses: [
      'яшагим келмаяпти',
      'яшагим йўқ',
      'яшашни хоҳламайман',
      'ўлгим келяпти',
    ],
    fillers: ['мен', 'энди', 'умуман', 'ҳеч', 'жуда'],
  },
  id: 'uz-Cyrl',
  deferPersons: [
    'оператор',
    'менежер',
    'мутахассис',
    'ҳамкасб',
    'ходим',
    'жамоамиз',
  ],
  deferVerbs: [
    'етказ',
    'тушунтир',
    'аниқла',
    'текшир',
    'жавоб бер',
    'билдир',
    'етказ',
    'кўриб чиқ',
  ],
  contactWords: ['телефон', 'рақам', 'контакт', '@', 'telegram'],
  deferStems: [
    'аниқлаштириб берамиз',
    'аниқлаштириб беришади',
    'аниқлаштириб беради',
    'аниқлаштириб айтамиз',
    'аниқлаштириб айтади',
    'аниқлаштириб билдирамиз',
    'аниқлаштириб билдиради',
    'текшириб берамиз',
    'текшириб беришади',
    'текшириб беради',
    'текшириб айтамиз',
    'текшириб айтади',
    'текшириб билдирамиз',
    'текшириб билдиради',
    'аниқлаштиргандан кейин',
    'операторимиз тез орада',
  ],
  contactPurposeQuestions: [
    'нега',
    'нимага',
    'нима учун',
    'нега рақамим керак',
    'телефон рақамим нима учун керак',
    'нега телефонимни қолдиришим керак',
    'нега рақамимни жўнатишим керак',
    'нега рақамимни беришим керак',
  ],
  language: 'uz',
  script: 'Cyrl',
  status: 'beta',
  nativeReviewed: false,
  intlLocale: 'uz-Cyrl-UZ',
  promptName: 'Uzbek in Cyrillic script',
  toneGuidance:
    "Use warm, natural conversational Uzbek with the respectful 'сиз' form, like a helpful consultant in a messenger chat rather than stiff bureaucratic text. Keep replies short (1-3 sentences). Use the Uzbek Cyrillic alphabet (ў, қ, ғ, ҳ); never switch to Latin except for product names.",
  intentExamples: {
    capabilities: [
      'нима қила оласиз?',
      'ким билан ёзишяпман?',
      'вазифанг нима?',
      'нима иш қиласан?',
    ],
    small_talk: [
      'қалайсиз?',
      'ишлар яхшими?',
      'бугунги сана?',
      'соат неча бўлди?',
    ],
    catalog_overview: [
      'қандай йўналишларингиз бор?',
      'рўйхатини ташлаб беринг',
      'қанақа хизматлар бор?',
      'каталогда нима бор?',
    ],
    language_question: [
      'қайси тилларда гаплашасиз?',
      'русча ёзсам тушунасизми?',
    ],
    frustration: [
      'тушунмаяпсиз',
      'нега жавоб бермаяпсиз?',
      'яна ўша саволни беряпсиз',
    ],
    complaint: ['пулимни қайтаринг', 'хизматингиздан норозиман'],
  },
  templates: {
    greeting: 'Ассалому алайкум! Сизга қандай ёрдам бера оламан?',
    error:
      'Кечирасиз, ҳозир сўровингизга жавоб бера олмадим. Илтимос, бироздан сўнг қайта ёзинг ёки оператор билан боғланишни хоҳласангиз, айтинг.',
    noResults: 'Кечирасиз, сўровингиз бўйича мос вариант топилмади.',
    offerOperator: 'Хоҳласангиз, саволингизни операторга етказаман.',
    crisis:
      'Буни эшитиб хавотирландим. Сиз ёлғиз эмассиз. Ҳозир хавф остида бўлсангиз, илтимос, дарҳол 103 (тез ёрдам) га қўнғироқ қилинг ва яқин одамингизга айтинг. Хабарингиз оператор учун қайд этилди.',
    offerDeclined: 'Майли. Яна саволингиз бўлса, шу ерга ёзинг.',
    optionsIntro: 'Сизга мос вариантлар:',
    notUnderstood: 'Кечирасиз, жавобингизни тўлиқ тушунмадим.',
    outOfScope: 'Кечирасиз, бу бўйича ёрдам бера олмайман.',
    languageSwitched:
      'Албатта, энди ўзбек тилида ёзаман. Сизга қандай ёрдам бера оламан?',
    languageMirror:
      'Албатта! Қайси тилда ёзсангиз, ўша тилда жавоб бераман. Сизга қандай ёрдам бера оламан?',
    languagesSpoken:
      'Мен ўзбек (лотин ва кирилл ёзувида), рус ва инглиз тилларида ёзаман. Бошқа тилларда ҳозирча жавоб бера олмайман.',
    catalogIntro: 'Ҳозир бизда бор вариантлар:',
    catalogEmpty: 'Каталогда ҳозирча кўрсатадиган вариант йўқ.',
    catalogUnavailable: 'Ҳозир каталог рўйхатини кўрсатиб бера олмайман.',
    languageClarification:
      'Илтимос, ўзбек, рус ёки инглиз тилида ёзинг. / Пожалуйста, пишите на узбекском, русском или английском. / Please write in Uzbek, Russian or English.',
    operatorDelayNotice:
      'Хабарингиз жамоамизга юборилган, жавоб бироз кечикмоқда. Кутганингиз учун узр сўраймиз.',
    phoneRequest:
      'Хоҳласангиз, жамоамиз сиз билан боғланиши учун телефон рақамингизни ёзиб қолдиринг.',
    contactNotGiven: 'Тушунарли. Саволингиз жамоамиз учун сақланди.',
    contactPurpose:
      'Бу маълумот сизга аниқ жавоб ва таклиф юбориш учун керак. Хоҳласангиз, саволларингизни шу ерда ёзишда давом этинг.',
    knowledgeClarification:
      'Бу ҳақида ҳозирча тасдиқланган маълумот топмадим. Айнан нимани назарда тутганингизни бироз батафсилроқ ёзиб бера оласизми?',
    priceOnRequest: 'Аниқ нарх сўровингиз тафсилотларига қараб белгиланади.',
    customQuote:
      'Нарх сизнинг талабларингизга қараб алоҳида тайёрланади: бунинг учун бир-икки маълумот сўрайман.',
    discountUnavailable:
      'Мен чегирма таклиф қила олмайман ва уни тасдиқлай олмайман. Бошқа саволларингизга бажонидил жавоб бераман.',
    followUp:
      'Ассалому алайкум! Саволингиз бўйича ёрдам керак бўлса, ёзинг. Эслатмаларни тўхтатиш учун /stop деб ёзинг.',
    optOutConfirmation: 'Хўп, энди эслатма юбормаймиз.',
    smallTalk: 'Раҳмат, яхши!',
    capabilities:
      'Мен автоматик ёрдамчиман: саволларингизга жавоб бераман, мос вариантни танлашга ёрдам бераман ва керак бўлса ходим билан боғлайман.',
    frustration:
      'Кечирасиз, тушунарсиз бўлди. Бошқача қилиб сўрайман; хоҳласангиз, ходим билан боғланишингиз мумкин, "оператор" деб ёзинг.',
    anythingElse: 'Яна нима билан ёрдам бера оламан?',
    voiceNotUnderstood:
      'Овозли хабарингизни тушуна олмадим. Илтимос, ёзиб юборинг.',
    videoAskQuestion: 'Видеони олдим. У ҳақида нимани билмоқчисиз?',
    videoUnavailable:
      'Видеони оча олмадим. Ундаги қайси жиҳат сизни қизиқтираётганини ёзинг.',
    commentPublicReply:
      'Раҳмат! Батафсил маълумотни сизга шахсий хабарда юбордик.',
    aiDisclosure:
      'Мен автоматлаштирилган сунъий интеллект ёрдамчисиман. Сизга мос вариантни танлаш ва долзарб маълумотни текширишда ёрдам бера оламан; исталган вақтда ходим билан боғланишни сўрашингиз мумкин.',
    handover: {
      CUSTOMER_REQUEST:
        'Албатта. Ходим билан боғланиш ҳақидаги сўровингиз сақланди.',
      COMPLAINT:
        'Ноқулайлик учун узр сўраймиз. Мурожаатингиз жамоамиз учун сақланди.',
      NEGOTIATION:
        'Нарх шартлари ва тўлов масалаларини жамоамиз ҳал қилади. Сўровингиз улар учун сақланди.',
      AUTH_REQUIRED:
        'Хавфсизлик учун тўлов ва шахсий маълумотларни бу ерда текшира олмайман. Саволингиз жамоамиз учун сақланди.',
      NO_DATA:
        'Ҳозирча бу маълумот менда йўқ. Саволингиз жамоамиз учун сақланди.',
      GUARDRAIL:
        'Ҳозир бу саволга ишончли жавоб бера олмайман. Саволингиз жамоамиз учун сақланди.',
      BUDGET_EXCEEDED:
        'Ҳозир суҳбатни автоматик давом эттира олмайман. Хабарингиз жамоамиз учун сақланди.',
      LLM_UNAVAILABLE:
        'Кечирасиз, техник носозлик сабабли ҳозир жавоб бера олмайман. Хабарингиз жамоамиз учун сақланди.',
      CONNECTOR_UNAVAILABLE:
        'Кечирасиз, ҳозир долзарб маълумотни текшира олмайман. Хабарингиз жамоамиз учун сақланди.',
      TOOL_LOOP_LIMIT:
        'Текширувни якунлай олмадим. Хабарингиз жамоамиз учун сақланди.',
      LOW_LANG_CONFIDENCE:
        'Кечирасиз, сизни тўғри тушунганимга ишончим комил эмас. Хабарингиз жамоамиз учун сақланди.',
      VOICE_UNREADABLE:
        'Овозли хабарларингизни тушуна олмадик. Мурожаатингиз жамоамиз учун сақланди.',
      STUCK:
        'Бир-биримизни тўғри тушунмаётганга ўхшаймиз. Хабарингиз жамоамиз учун сақланди.',
      HIGH_VALUE:
        'Бу суммани жамоамиз ўзи тасдиқлайди. Сўровингиз улар учун сақланди.',
      LEGAL_UNVERIFIED:
        'Бу масала бўйича тасдиқланган маълумотим йўқ. Саволингиз жамоамиз учун сақланди.',
      ACTION_FAILED:
        'Кечирасиз, сўровингизни ҳозир якунлай олмадим. У жамоамиз учун сақланди.',
      ACTION_OUTCOME_UNKNOWN:
        'Сўровингиз ўтганини тасдиқлай олмадим. У жамоамиз текшириши учун сақланди.',
      REQUEST_COMPLETE: 'Раҳмат! Маълумотларингиз жамоамизга юборилди.',
    },
    actions: {
      proposalIntro: 'Илтимос, текширинг:',
      confirmPrompt:
        'Тасдиқлаш учун «{yes}», бекор қилиш учун «{no}» деб ёзинг.',
      received:
        'Раҳмат, сўровингизни юборяпман. Натижасини алоҳида хабар қиламан.',
      declined: 'Хўп, сўров юборилмади.',
      succeeded: 'Сўровингиз қабул қилинди ва тизимда қайд этилди.',
      succeededWithReference:
        'Сўровингиз қабул қилинди ва тизимда қайд этилди. Рақами: {reference}.',
      askName: 'Илтимос, исмингизни ёзинг.',
      expired:
        'Бу сўровнинг муддати ўтган, ҳеч нарса юборилмади. Давом эттириш учун сўровни қайтадан ёзинг.',
    },
    scheduling: {
      bookProposal:
        'Қабулни тасдиқланг: {service}, {when}, мутахассис: {staff}.',
      cancelProposal:
        'Қабулни бекор қиламизми: {service}, {when}, мутахассис: {staff}?',
      rescheduleProposal:
        'Қабулни кўчирамизми: {service}, {previous} ўрнига {when}, мутахассис: {staff}?',
      booked: 'Қабул тасдиқланди: {service}, {when}, мутахассис: {staff}.',
      cancelled: 'Қабул бекор қилинди: {service}, {when}.',
      rescheduled:
        'Қабул кўчирилди: янги вақт {when}, мутахассис: {staff}. Олдинги вақт ({previous}) бўшатилди.',
      released: 'Хўп, қабул банд қилинмади, вақт бўшатилди.',
      kept: 'Хўп, қабулингиз ўзгаришсиз қолади.',
      holdExpired:
        'Сиз учун ушлаб турилган вақт ўтиб кетди, шу сабабли қабул банд қилинмади. Қайси вақт қулай эканини ёзинг, янги вақтларни қидираман.',
      notAvailableAnymore:
        'Бу ўзгаришни энди бажариб бўлмайди: қабул ҳолати ўзгарган. Нима кераклигини ёзинг, қайтадан текшираман.',
    },
    labels: {
      price: 'нархи',
      seats: 'бўш ўринлар',
      starts: 'бошланиши',
      availability: 'ҳолати',
      details: 'Батафсил',
    },
    // Native review pending for this wording (D18).
    voice: {
      consentPrompt:
        'Сифатни ошириш ва хавфсизлик мақсадида суҳбат ёзиб олинади.',
      oneMoment: 'Бир дақиқа, текшираяпман.',
      transferNotice: 'Сизни операторимизга уляпман, илтимос, кутинг.',
      afterHoursCallback:
        'Ҳозир иш вақти эмас. Сўровингизни қайд этдим, операторимиз иш вақтида сизга қўнғироқ қилади.',
    },
    availability: {
      AVAILABLE: 'жой бор',
      LIMITED: 'жой кам қолди',
      SOLD_OUT: 'жой қолмаган',
      UNKNOWN: 'аниқланмаган',
    },
  },
  optOutPhrases: ['/stop', 'стоп', 'тўхтат', 'тўхтатинг', 'эслатма керак эмас'],
  languageMirrorPhrases: [
    'ўша тилда жавоб',
    'ўша тилда ёз',
    'шу тилда жавоб',
    'шу тилда ёз',
    'қайси тилда ёзсам',
    'қайси тилда ёзсангиз',
    'ўзим ёзган тилда',
    'мен ёзган тилда',
  ],
  languageRequestPhrases: [
    'ўзбекча ёзинг',
    'ўзбек тилида ёзинг',
    'ўзбекча жавоб беринг',
    'кирилл алифбосида ёзинг',
    'kirilchada yozing',
    'kirill alifbosida yozing',
    'напишите кириллицей',
  ],
  languageRequestNames: [
    'ўзбекча',
    'ўзбек тилида',
    'кирилчада',
    'кирилл алифбосида',
    'kirilchada',
    'kirill alifbosida',
    'на кириллице',
    'кириллицей',
  ],
  languageRequestVerbs: [
    'ёзинг',
    'ёзсангиз',
    'ёзиб беринг',
    'ёзасизми',
    'ёз',
    'гапиринг',
    'гапирсангиз',
    'гапирасизми',
    'гапир',
    'гаплашинг',
    'гаплашсак',
    'гаплашайлик',
    'гаплашамиз',
    'гаплаш',
    'давом этинг',
    'ёзиб бер',
    'ёзгин',
    'таржима қил',
    'таржима қилинг',
  ],
  actionConfirmPhrases: ['ҳа', 'тасдиқлайман', 'ха'],
  actionDeclinePhrases: [
    'йўқ',
    'бекор қилиш',
    'йўқ раҳмат',
    'йўқ, раҳмат',
    'керак эмас',
  ],
  actionClaimStems: [
    'рўйхатдан ўтдингиз',
    'ариза яратилди',
    'сўровингиз қайд этилди',
    'брон тасдиқланди',
    'буюртмангиз тасдиқланди',
    'буюртмангиз қабул қилинди',
    'буюртма расмийлаштирилди',
  ],
  claimSynonyms,
  forbiddenClaimStems: forbiddenUzCyrl,
  phoneDeclinePhrases: [
    'телефон бермайман',
    'рақам бермайман',
    'номер бермайман',
    'телефон шарт эмас',
    'рақам шарт эмас',
    'шу ерда ёзинг',
    'шу ерда ёзаман',
    'шу ерда айтинг',
    'шу ерда айтаверинг',
    'инстаграмдан ёзинг',
    'инстаграмдан айтаверинг',
    'инстаграмдан гаплашсак',
    'инстаграмдан гаплашсак бўладими',
    'шу ерда гаплашсак',
    'шу ерда гаплашсак бўладими',
    'чатда ёзинг',
    'қўнғироқ қилманг',
  ],
  phoneLeaveStems: ['қолдир'],
  greetingOpeners: [
    'ассалому алайкум',
    'ассалом',
    'салом',
    'хайрли кун',
    'хайрли тонг',
    'хайрли кеч',
  ],
  phoneAskStems: ['телефон рақам', 'рақамингизни', 'номерингизни'],
  contactRetryVariants: [
    'Аниқ вариантлар ва тафсилотларни юборишимиз учун контакт қолдиришингиз мумкин. Телефон қулай бўлмаса, Telegram @username ҳам бўлади.',
    'Хоҳласангиз, ўзингизга қулай алоқа усулини (масалан, Telegram @username) қолдиринг, тафсилотларни шу ерга юборамиз.',
  ],
  phoneRequestVariants: [
    'Аниқ маълумотни тайёрлаб юборишимиз учун телефон рақамингиз ёки Telegram username’ингизни қолдирсангиз бўлади.',
    'Сизга мос вариантларни батафсил юборишимиз учун телефон рақамингиз ёки Telegram username’ингизни қолдиринг.',
    'Қулай вақтда аниқлаштириб бера олишимиз учун телефон рақамингизни қолдирсангиз, жуда яхши бўларди.',
    'Саволларингизга тўлиқ жавоб беришимиз учун телефон рақамингиз ёки Telegram username’ингизни ёзиб қолдиринг.',
  ],
};

export const RU: LocalePack = {
  crisis: {
    phrases: [
      'покончить с собой',
      'покончу с собой',
      'наложить на себя руки',
      'жить больше не хочу',
      'больше не хочу жить',
    ],
    clauses: ['не хочу жить', 'жить не хочу', 'хочу умереть'],
    fillers: ['я', 'мне', 'вообще', 'уже', 'просто', 'очень'],
  },
  id: 'ru',
  deferPersons: [
    'оператор',
    'менеджер',
    'специалист',
    'коллег',
    'сотрудник',
    'команд',
  ],
  deferVerbs: [
    'передаст',
    'сообщит',
    'объясн',
    'уточн',
    'проверит',
    'ответит',
    'сообщит',
    'передаст',
    'рассмотр',
  ],
  contactWords: ['телефон', 'номер', 'контакт', '@', 'telegram'],
  deferStems: [
    'менеджер проверит',
    'менеджер уточнит',
    'коллега проверит',
    'коллега уточнит',
    'оператор проверит',
    'оператор уточнит',
    'специалист уточнит',
    'специалисты уточнят',
    'мы уточним',
    'мы проверим',
    'менеджер свяжется и уточнит',
    'оператор свяжется и уточнит',
  ],
  contactPurposeQuestions: [
    'зачем',
    'почему',
    'зачем вам мой номер',
    'зачем нужен мой номер телефона',
  ],
  language: 'ru',
  script: 'Cyrl',
  status: 'beta',
  nativeReviewed: false,
  intlLocale: 'ru-RU',
  promptName: 'Russian',
  toneGuidance:
    'Use warm, natural conversational Russian with «вы», like a helpful consultant in a messenger chat rather than stiff officialese. Keep replies concise and direct (1-3 sentences).',
  intentExamples: {
    capabilities: [
      'что вы умеете?',
      'с кем я переписываюсь?',
      'какая у тебя задача?',
      'чем ты занимаешься?',
    ],
    small_talk: [
      'как жизнь?',
      'что нового?',
      'какое сегодня число?',
      'который час?',
    ],
    catalog_overview: [
      'что у вас вообще есть?',
      'покажите весь список',
      'какие у вас услуги?',
    ],
    language_question: [
      'на каких языках вы общаетесь?',
      'можно писать по-английски?',
    ],
    frustration: [
      'вы меня не понимаете',
      'почему вы не отвечаете нормально?',
      'опять тот же вопрос',
    ],
    complaint: ['верните деньги', 'я недоволен вашим сервисом'],
  },
  templates: {
    greeting: 'Здравствуйте! Чем могу помочь?',
    error:
      'Извините, сейчас не удалось ответить на ваш запрос. Пожалуйста, напишите чуть позже или сообщите, если хотите связаться с оператором.',
    noResults:
      'К сожалению, по вашему запросу подходящих вариантов не найдено.',
    offerOperator: 'Если хотите, я передам ваш вопрос оператору.',
    crisis:
      'Мне очень жаль, что вам так тяжело. Вы не одни. Если вам сейчас угрожает опасность, позвоните 103 (скорая помощь) и расскажите близкому человеку. Ваше сообщение сохранено для оператора.',
    offerDeclined: 'Хорошо. Если появятся вопросы, пишите сюда.',
    optionsIntro: 'Подходящие варианты:',
    notUnderstood: 'Извините, я не совсем понял ваш ответ.',
    outOfScope: 'Извините, с этим я помочь не могу.',
    languageSwitched: 'Хорошо, теперь пишу по-русски. Чем могу помочь?',
    languageMirror:
      'Конечно! Буду отвечать на том языке, на котором вы пишете. Чем могу помочь?',
    languagesSpoken:
      'Я пишу на узбекском (латиница и кириллица), русском и английском. На других языках пока не отвечаю.',
    catalogIntro: 'Сейчас у нас есть:',
    catalogEmpty: 'В каталоге пока нет позиций, которые я могу показать.',
    catalogUnavailable: 'Сейчас я не могу показать каталог.',
    languageClarification:
      "Пожалуйста, пишите на узбекском, русском или английском. / Iltimos, o'zbek, rus yoki ingliz tilida yozing. / Please write in Uzbek, Russian or English.",
    operatorDelayNotice:
      'Ваше сообщение передано команде, ответ немного задерживается. Спасибо, что ждёте.',
    phoneRequest:
      'Если хотите, оставьте номер телефона, чтобы команда могла с вами связаться.',
    contactNotGiven: 'Понятно. Ваш вопрос сохранён для нашей команды.',
    contactPurpose:
      'Это нужно, чтобы отправить вам точную информацию и предложение. Вы можете продолжать задавать вопросы здесь.',
    knowledgeClarification:
      'У меня пока нет подтверждённой информации об этом. Подскажите чуть подробнее, что именно вас интересует?',
    priceOnRequest: 'Точная цена зависит от деталей вашего запроса.',
    customQuote:
      'Цену подготовят индивидуально под ваши требования: для этого я уточню пару деталей.',
    discountUnavailable:
      'Я не могу предложить или подтвердить скидку. С удовольствием отвечу на другие вопросы.',
    followUp:
      'Здравствуйте! Если нужна помощь с вашим вопросом, напишите. Чтобы остановить напоминания, отправьте /stop.',
    optOutConfirmation: 'Хорошо, больше не будем напоминать.',
    smallTalk: 'Спасибо, всё хорошо!',
    capabilities:
      'Я автоматический помощник: отвечаю на вопросы, помогаю подобрать подходящий вариант и при необходимости передаю вас сотруднику.',
    frustration:
      'Извините, получилось непонятно. Спрошу иначе; если хотите, можно связаться с сотрудником, напишите "оператор".',
    anythingElse: 'Чем ещё могу помочь?',
    voiceNotUnderstood:
      'Не получилось разобрать голосовое сообщение. Пожалуйста, напишите текстом.',
    videoAskQuestion: 'Я получил видео. Что вы хотите о нём узнать?',
    videoUnavailable:
      'Не получилось открыть видео. Напишите, что именно в нём вас интересует.',
    commentPublicReply:
      'Спасибо! Подробности отправили вам в личные сообщения.',
    aiDisclosure:
      'Я автоматический ИИ-ассистент. Я могу помочь подобрать вариант и проверить актуальную информацию; в любой момент можно попросить связать вас с сотрудником.',
    handover: {
      CUSTOMER_REQUEST: 'Конечно. Ваш запрос на связь с сотрудником сохранён.',
      COMPLAINT:
        'Приносим извинения за неудобства. Ваше обращение сохранено для нашей команды.',
      NEGOTIATION:
        'Условия и оплату обсуждает наша команда. Ваш запрос сохранён для неё.',
      AUTH_REQUIRED:
        'В целях безопасности я не могу проверить здесь оплату и личные данные. Ваш вопрос сохранён для нашей команды.',
      NO_DATA:
        'Сейчас у меня нет этой информации. Ваш вопрос сохранён для нашей команды.',
      GUARDRAIL:
        'Сейчас я не могу дать на это надёжный ответ. Ваш вопрос сохранён для нашей команды.',
      BUDGET_EXCEEDED:
        'Сейчас я не могу продолжить диалог автоматически. Ваше сообщение сохранено для нашей команды.',
      LLM_UNAVAILABLE:
        'Извините, сейчас я не могу ответить из-за технической проблемы. Ваше сообщение сохранено для нашей команды.',
      CONNECTOR_UNAVAILABLE:
        'Извините, сейчас я не могу проверить актуальную информацию. Ваше сообщение сохранено для нашей команды.',
      TOOL_LOOP_LIMIT:
        'Не удалось завершить проверку. Ваше сообщение сохранено для нашей команды.',
      LOW_LANG_CONFIDENCE:
        'Извините, возможно, я неправильно вас понял. Ваше сообщение сохранено для нашей команды.',
      VOICE_UNREADABLE:
        'Не удалось разобрать ваши голосовые сообщения. Ваше обращение сохранено для нашей команды.',
      STUCK:
        'Кажется, мы не совсем понимаем друг друга. Ваше сообщение сохранено для нашей команды.',
      HIGH_VALUE:
        'Эту сумму подтвердит наша команда. Ваш запрос сохранён для неё.',
      LEGAL_UNVERIFIED:
        'По этому вопросу у меня нет проверенной информации. Ваш вопрос сохранён для нашей команды.',
      ACTION_FAILED:
        'К сожалению, сейчас не удалось выполнить ваш запрос. Он сохранён для нашей команды.',
      ACTION_OUTCOME_UNKNOWN:
        'Не удалось подтвердить, прошёл ли ваш запрос. Он сохранён, чтобы наша команда проверила.',
      REQUEST_COMPLETE: 'Спасибо! Ваши данные переданы нашей команде.',
    },
    actions: {
      proposalIntro: 'Пожалуйста, проверьте:',
      confirmPrompt:
        'Чтобы подтвердить, напишите «{yes}», чтобы отменить — «{no}».',
      received:
        'Спасибо, отправляю ваш запрос. О результате сообщу отдельным сообщением.',
      declined: 'Хорошо, запрос не отправлен.',
      succeeded: 'Ваш запрос принят и зарегистрирован в системе.',
      succeededWithReference:
        'Ваш запрос принят и зарегистрирован в системе. Номер: {reference}.',
      askName: 'Пожалуйста, напишите ваше имя.',
      expired:
        'Срок этого запроса истёк, ничего не отправлено. Чтобы продолжить, напишите запрос ещё раз.',
    },
    scheduling: {
      bookProposal:
        'Подтвердите запись: {service}, {when}, специалист: {staff}.',
      cancelProposal:
        'Отменить запись: {service}, {when}, специалист: {staff}?',
      rescheduleProposal:
        'Перенести запись: {service}, с {previous} на {when}, специалист: {staff}?',
      booked: 'Запись подтверждена: {service}, {when}, специалист: {staff}.',
      cancelled: 'Запись отменена: {service}, {when}.',
      rescheduled:
        'Запись перенесена: новое время {when}, специалист: {staff}. Прежнее время ({previous}) освобождено.',
      released: 'Хорошо, запись не оформлена, время освобождено.',
      kept: 'Хорошо, ваша запись остаётся без изменений.',
      holdExpired:
        'Время, которое я держал для вас, истекло, поэтому запись не оформлена. Напишите, когда вам удобно, и я подберу новые варианты.',
      notAvailableAnymore:
        'Это изменение больше нельзя выполнить: запись изменилась. Напишите, что вам нужно, и я проверю заново.',
    },
    labels: {
      price: 'стоимость',
      seats: 'свободных мест',
      starts: 'начало',
      availability: 'наличие',
      details: 'Подробнее',
    },
    // Native review pending for this wording (D18).
    voice: {
      consentPrompt:
        'В целях повышения качества и безопасности разговор записывается.',
      oneMoment: 'Одну минуту, проверяю.',
      transferNotice: 'Соединяю вас с оператором, пожалуйста, подождите.',
      afterHoursCallback:
        'Сейчас нерабочее время. Ваша заявка записана, оператор перезвонит вам в рабочее время.',
    },
    availability: {
      AVAILABLE: 'места есть',
      LIMITED: 'мест осталось мало',
      SOLD_OUT: 'мест нет',
      UNKNOWN: 'не определено',
    },
  },
  optOutPhrases: ['/stop', 'стоп', 'не пишите', 'отписаться', 'остановить'],
  languageMirrorPhrases: [
    'отвечайте на том же языке',
    'пишите на том же языке',
    'на каком языке я пишу',
    'на каком языке пишу',
    'на языке, на котором я пишу',
  ],
  languageRequestPhrases: [
    'по-русски',
    'напишите на русском',
    'пишите на русском',
    'отвечайте по-русски',
    'rus tilida yozing',
    'ruscha yozing',
    'rus tilida javob bering',
    'rus tilida javob ber',
    'ruscha javob ber',
    'ruschada javob ber',
    "rus tilida bo'lsin",
    "ruscha bo'lsin",
    "ruschada bo'lsin",
    'русча ёзинг',
    'русчада ёзинг',
    'write in russian',
    'reply in russian',
    'answer in russian',
    'in russian please',
  ],
  languageRequestNames: [
    'in russian',
    'ruscha',
    'rus tilida',
    'русча',
    'рус тилида',
    'на русском',
    'по-русски',
    'по русски',
  ],
  languageRequestVerbs: [
    'пишите',
    'напишите',
    'напиши',
    'пиши',
    'говорите',
    'говори',
    'поговорим',
    'давайте',
    'общайтесь',
    'перейдите',
    'перейдём',
    'перейдем',
  ],
  actionConfirmPhrases: ['да', 'подтверждаю', 'ок'],
  actionDeclinePhrases: [
    'нет',
    'отмена',
    'отменить',
    'нет спасибо',
    'нет, спасибо',
    'не надо',
    'не нужно',
  ],
  actionClaimStems: [
    'заявка создана',
    'заявка оформлена',
    'вы зарегистрированы',
    'запрос зарегистрирован',
    'бронь подтверждена',
    'заказ подтвержд',
    'заказ оформлен',
    'заказ принят',
  ],
  claimSynonyms,
  forbiddenClaimStems: ['скидк', 'гарант', 'бесплатн', 'акци', 'подар'],
  phoneDeclinePhrases: [
    'без телефона',
    'не дам номер',
    'номер не дам',
    'телефон не оставлю',
    'пишите здесь',
    'ответьте здесь',
    'можно общаться здесь',
    'давайте общаться здесь',
    'можем общаться здесь',
    'напишите в директ',
    'тут напишите',
    'в этом чате',
    'не звоните',
  ],
  phoneLeaveStems: ['оставь'],
  greetingOpeners: [
    'здравствуйте',
    'добрый день',
    'доброе утро',
    'добрый вечер',
    'привет',
  ],
  phoneAskStems: ['номер телефона', 'оставьте номер', 'оставьте телефон'],
  contactRetryVariants: [
    'Оставьте контакт, чтобы мы отправили точные варианты с подробностями. Если телефон неудобен, подойдёт Telegram @username.',
    'Если хотите, оставьте любой удобный способ связи (например, Telegram @username), и мы отправим подробности туда.',
  ],
  phoneRequestVariants: [
    'Чтобы мы подготовили и отправили точную информацию, оставьте номер телефона или Telegram username.',
    'Чтобы прислать вам подходящие варианты подробнее, оставьте номер телефона или Telegram username.',
    'Оставьте номер телефона, пожалуйста, чтобы мы отправили точные детали.',
    'Чтобы ответить на все вопросы подробно, оставьте номер телефона или Telegram username.',
  ],
};

export const EN: LocalePack = {
  crisis: {
    phrases: ['kill myself', 'commit suicide', 'end my life'],
    clauses: ["i don't want to live", 'i want to die'],
    fillers: ['really', 'just', 'anymore'],
  },
  id: 'en',
  deferPersons: [
    'operator',
    'manager',
    'specialist',
    'colleague',
    'staff',
    'team',
  ],
  deferVerbs: [
    'will let you know',
    'will pass',
    'explain',
    'clarify',
    'check',
    'confirm',
    'answer',
    'let you know',
    'get back',
    'look into',
  ],
  contactWords: ['phone', 'number', 'contact', '@', 'telegram'],
  deferStems: [
    'will check with',
    'will check and',
    'will find out',
    'will get back to you',
    'will clarify',
    'will confirm',
  ],
  contactPurposeQuestions: [
    'why',
    'what for',
    'why do you need my number',
    'why do you need my phone number',
  ],
  language: 'en',
  script: 'Latn',
  status: 'beta',
  nativeReviewed: false,
  intlLocale: 'en-US',
  promptName: 'English',
  toneGuidance:
    'Use warm, natural, concise conversational English like a helpful consultant in a chat rather than a scripted template.',
  intentExamples: {
    capabilities: [
      'what do you offer?',
      'who am I talking to?',
      'what is your job?',
      'what do you do?',
    ],
    small_talk: [
      "how's it going?",
      "what's up?",
      "what's the date today?",
      'what time is it?',
    ],
    catalog_overview: [
      'what do you have?',
      'show me the full list',
      'what services do you offer?',
    ],
    language_question: [
      'what languages do you speak?',
      'can I write in Spanish?',
    ],
    frustration: [
      "you don't get it",
      "why can't you answer properly?",
      'same question again?',
    ],
    complaint: ['I want a refund', 'your service was terrible'],
  },
  templates: {
    greeting: 'Hello! How can I help you?',
    error:
      "Sorry, I couldn't answer your request just now. Please write again shortly, or tell me if you'd like to talk to an operator.",
    noResults: 'Sorry, I could not find a matching option for your request.',
    offerOperator: 'If you like, I can pass your question to an operator.',
    crisis:
      'I’m so sorry you are feeling this way. You are not alone. If you are in danger right now, please call 103 (ambulance in Uzbekistan) and tell someone close to you. Your message has been saved for an operator.',
    offerDeclined: 'All right. If you have another question, just write here.',
    optionsIntro: 'Here are matching options:',
    notUnderstood: "Sorry, I didn't quite understand your answer.",
    outOfScope: "Sorry, I can't help with that.",
    languageSwitched:
      "Sure, I'll write in English from now on. How can I help you?",
    languageMirror:
      "Of course! I'll reply in the language you write in. How can I help you?",
    languagesSpoken:
      "I write in Uzbek (Latin and Cyrillic), Russian and English. I can't reply in other languages yet.",
    catalogIntro: 'Here is what we have now:',
    catalogEmpty: 'There are no catalog items to show right now.',
    catalogUnavailable: 'I can’t show the catalog right now.',
    languageClarification:
      "Please write in Uzbek, Russian or English. / Iltimos, o'zbek, rus yoki ingliz tilida yozing. / Пожалуйста, пишите на узбекском, русском или английском.",
    operatorDelayNotice:
      'Your message has been passed to our team and the reply is taking longer than usual. Thank you for waiting.',
    phoneRequest:
      'If you like, leave a phone number so our team can contact you.',
    contactNotGiven:
      'Understood. Your question has been recorded for our team.',
    contactPurpose:
      'This lets the business send you the exact details and offer. You can keep asking questions here.',
    knowledgeClarification:
      "I don't have verified information about that yet. Could you tell me a bit more about what exactly you need?",
    priceOnRequest: 'The exact price depends on the details of your request.',
    customQuote:
      'The price is prepared individually for your requirements, so I will ask for a couple of details.',
    discountUnavailable:
      'I cannot offer or confirm a discount. I am happy to help with any other question.',
    followUp:
      'Hello! If you still need help with your question, just write. To stop reminders, send /stop.',
    optOutConfirmation: 'Okay, we will not send reminders any more.',
    smallTalk: 'Thanks, all good!',
    capabilities:
      "I'm an automated assistant: I answer questions, help you choose a suitable option and connect you with a person when needed.",
    frustration:
      'Sorry, that was unclear. Let me ask differently; if you prefer, you can talk to a person, just write "operator".',
    anythingElse: 'What else can I help you with?',
    voiceNotUnderstood:
      "I couldn't understand your voice message. Please type it instead.",
    videoAskQuestion:
      'I received the video. What would you like to know about it?',
    videoUnavailable:
      'I couldn’t open the video. Please describe the part you’re asking about.',
    commentPublicReply:
      'Thank you! We have sent you the details in a private message.',
    aiDisclosure:
      "I'm an automated AI assistant. I can help you choose an option and check current information, and you can ask for a team member at any time.",
    handover: {
      CUSTOMER_REQUEST:
        'Of course. Your request to talk to a team member has been recorded.',
      COMPLAINT:
        "We're sorry for the inconvenience. Your message has been recorded for our team.",
      NEGOTIATION:
        'Terms and payment questions are handled by our team. Your request has been recorded for them.',
      AUTH_REQUIRED:
        "For your security, I can't check payments or personal details here. Your question has been recorded for our team.",
      NO_DATA:
        "I don't have that information right now. Your question has been recorded for our team.",
      GUARDRAIL:
        "I can't give a reliable answer to that right now. Your question has been recorded for our team.",
      BUDGET_EXCEEDED:
        "I can't continue this conversation automatically right now. Your message has been recorded for our team.",
      LLM_UNAVAILABLE:
        "Sorry, I can't answer right now because of a technical problem. Your message has been recorded for our team.",
      CONNECTOR_UNAVAILABLE:
        "Sorry, I can't check our current information right now. Your message has been recorded for our team.",
      TOOL_LOOP_LIMIT:
        "I couldn't finish checking that. Your message has been recorded for our team.",
      LOW_LANG_CONFIDENCE:
        "Sorry, I'm not sure I understood you. Your message has been recorded for our team.",
      VOICE_UNREADABLE:
        "We couldn't understand your voice messages. Your request has been saved for our team.",
      STUCK:
        'We seem to be going in circles. Your message has been saved for our team.',
      HIGH_VALUE:
        'Our team confirms amounts like this personally. Your request has been saved for them.',
      LEGAL_UNVERIFIED:
        'I do not have verified information on this. Your question has been saved for our team.',
      ACTION_FAILED:
        'Sorry, I could not complete your request right now. It has been recorded for our team.',
      ACTION_OUTCOME_UNKNOWN:
        'I could not confirm whether your request went through. It has been recorded for our team to check.',
      REQUEST_COMPLETE: 'Thank you! Your details have been sent to our team.',
    },
    actions: {
      proposalIntro: 'Please check:',
      confirmPrompt: 'Reply “{yes}” to confirm or “{no}” to cancel.',
      received:
        'Thank you, I am sending your request now. I will tell you the result in a separate message.',
      declined: 'All right, the request was not sent.',
      succeeded: 'Your request has been received and recorded in our system.',
      succeededWithReference:
        'Your request has been received and recorded in our system. Reference: {reference}.',
      askName: 'Please write your name.',
      expired:
        'This request has expired and nothing was sent. To continue, please write your request again.',
    },
    scheduling: {
      bookProposal:
        'Please confirm your appointment: {service}, {when}, with {staff}.',
      cancelProposal:
        'Cancel your appointment: {service}, {when}, with {staff}?',
      rescheduleProposal:
        'Move your appointment {service} from {previous} to {when}, with {staff}?',
      booked: 'Your appointment is confirmed: {service}, {when}, with {staff}.',
      cancelled: 'Your appointment is cancelled: {service}, {when}.',
      rescheduled:
        'Your appointment is moved to {when}, with {staff}. The earlier time ({previous}) is released.',
      released: 'All right, nothing was booked and the time is released.',
      kept: 'All right, your appointment stays as it is.',
      holdExpired:
        'The time I held for you has passed, so nothing was booked. Tell me what suits you and I will look for new times.',
      notAvailableAnymore:
        'This change can no longer be made because the appointment has changed. Tell me what you need and I will check again.',
    },
    labels: {
      price: 'price',
      seats: 'seats left',
      starts: 'starts',
      availability: 'availability',
      details: 'Details',
    },
    // Native review pending for this wording (D18).
    voice: {
      consentPrompt: 'This call is recorded for quality and security purposes.',
      oneMoment: 'One moment, I am checking.',
      transferNotice: 'I am connecting you to an operator, please hold.',
      afterHoursCallback:
        'We are closed right now. Your request is recorded and an operator will call you back during working hours.',
    },
    // Phrases name places explicitly: the guardrail treats them as claims, and
    // a bare "available" or "unknown" is everyday English (owner test
    // 2026-11-16: a correct IELTS reply was blocked for "available").
    availability: {
      AVAILABLE: 'places available',
      LIMITED: 'few places left',
      SOLD_OUT: 'sold out',
      UNKNOWN: 'availability not confirmed',
    },
  },
  optOutPhrases: [
    '/stop',
    'stop',
    'unsubscribe',
    'do not message me',
    'stop messaging',
  ],
  languageMirrorPhrases: [
    'reply in the same language',
    'answer in the same language',
    'write in the same language',
    'whatever language i',
    'whichever language i',
    'the language i write',
    "the language i'm writing",
    'the language i use',
  ],
  languageRequestPhrases: [
    'write in english',
    'reply in english',
    'answer in english',
    'in english please',
    'inglizcha yozing',
    'ingliz tilida yozing',
    'inglizcha javob bering',
    'inglizcha javob ber',
    'ingliz tilida javob ber',
    "ingliz tilida bo'lsin",
    'инглизча ёзинг',
    'напишите на английском',
    'пишите на английском',
    'отвечайте по-английски',
  ],
  languageRequestNames: [
    'in english',
    'inglizcha',
    'ingliz tilida',
    // Owner's test chat 2026-11-17: "endi english tilida gapr".
    'english tilida',
    'englishcha',
    'инглизча',
    'инглиз тилида',
    'на английском',
    'по-английски',
    'по английски',
  ],
  languageRequestVerbs: [
    'write',
    'speak',
    'talk',
    'reply',
    'answer',
    'respond',
    'switch',
    'continue',
    'chat',
  ],
  actionConfirmPhrases: ['yes', 'confirm', 'ok'],
  actionDeclinePhrases: [
    'no',
    'cancel',
    'no thanks',
    'no, thanks',
    'no thank you',
    'no, thank you',
  ],
  actionClaimStems: [
    'has been registered',
    'successfully registered',
    'request has been registered',
    'recorded in our system',
    'booking is confirmed',
    'lead has been created',
    'order is confirmed',
    'order has been confirmed',
    'order has been placed',
  ],
  claimSynonyms,
  forbiddenClaimStems: [
    'discount',
    'guarantee',
    'free of charge',
    'for free',
    'promo',
  ],
  phoneDeclinePhrases: [
    'no phone',
    'without a phone',
    'in this chat',
    'reply here',
    'write here',
    'message me here',
    'can we talk here',
    'can we chat here',
    'do not call',
    "don't call",
  ],
  phoneLeaveStems: ['leave'],
  greetingOpeners: [
    'good morning',
    'good afternoon',
    'good evening',
    'hello',
    'hi',
    'hey',
  ],
  phoneAskStems: ['phone number', 'leave your number', 'leave a phone'],
  contactRetryVariants: [
    'Leave a contact so we can send the exact options with details. If a phone is not convenient, a Telegram @username works too.',
    'If you like, leave any contact method that suits you (for example a Telegram @username) and we will send the details there.',
  ],
  phoneRequestVariants: [
    'So we can prepare and send you the exact details, you can leave your phone number or Telegram username.',
    'To send you the options that fit you in detail, please leave your phone number or Telegram username.',
    'We can follow up at a convenient time if you leave a phone number.',
    'To answer everything in full, feel free to leave your phone number or Telegram username.',
  ],
};

export const INITIAL_LOCALE_PACKS: readonly LocalePack[] = [
  UZ_LATN,
  UZ_CYRL,
  RU,
  EN,
];
