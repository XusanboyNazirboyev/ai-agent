import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../../core/knowledge/passage.js';
import type { LocaleId } from '../../core/locales/locale-pack.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import { extraction, runTurn } from '../../agent/testing/agent-harness.js';
import { UZ_LATN } from '../../locales/locale-packs.js';
import { MockConnector } from '../../connectors/mock/mock-connector.js';
import { EDUCATION_PACK as pack } from './education.pack.js';

// Owner task 2026-12-07, screenshot: "kurs kerak" -> "ona tili" ->
// "online o‘qiyman" got "Xohlasangiz, savolingizni operatorga yetkazaman".
// All course facts below are synthetic.
const port = (result: KnowledgeSearchResult): KnowledgeSearch => ({
  search: (): Promise<KnowledgeSearchResult> => Promise.resolve(result),
});
const empty = port({ ok: true, passages: [] });
const failing = port({ ok: false, code: 'EMBEDDING_UNAVAILABLE' });
const DURATION = 'Ona tili kursi 6 oy davom etadi, darslar haftasiga 3 marta.';
const withDuration = port({
  ok: true,
  passages: [
    {
      documentId: 'doc-duration',
      text: DURATION,
      title: 'Kurs davomiyligi',
      source: 'Kurs davomiyligi',
      updatedAt: '2026-12-01T00:00:00.000Z',
      regulated: false,
      topic: null,
      score: 0.9,
    },
  ],
});
const question = (key: string, locale: LocaleId = 'uz-Latn'): string =>
  pack.slots.find((slot) => slot.key === key)!.questions[locale]!;
const CONTACT = pack.contactQuestion!['uz-Latn']!;
const OPERATOR = UZ_LATN.templates.offerOperator;

type Turn = Awaited<ReturnType<typeof runTurn>>['result'];
interface Step {
  text: string;
  slots?: Record<string, string>;
  intent?: string;
  /** The pipeline's contact view for this message (a phone given now). */
  contact?: Record<string, unknown>;
}
interface Options {
  mode: 'catalog' | 'knowledge';
  knowledge?: KnowledgeSearch | 'off';
  locale?: LocaleId;
  contact?: Record<string, unknown>;
  steps?: { kind: 'tools'; text: string }[];
}

/** Runs a dialog turn by turn, carrying slots, history and the asked slot. */
async function dialog(turns: Step[], options: Options): Promise<Turn[]> {
  const locale = options.locale ?? 'uz-Latn';
  const [language, script] =
    locale === 'uz-Cyrl'
      ? ['uz', 'Cyrl']
      : locale === 'uz-Latn'
        ? ['uz', 'Latn']
        : [locale, 'Latn'];
  const results: Turn[] = [];
  let slots = {};
  let phoneRequested = false;
  const history: { role: 'agent' | 'customer'; text: string }[] = [];
  let prior: { outcome: Turn['outcome']; askedSlot?: string }[] = [];
  for (const step of turns) {
    const knowledge =
      options.knowledge === 'off'
        ? {}
        : { knowledge: options.knowledge ?? empty };
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          step.slots ?? {},
          step.intent ?? 'search',
          language,
          script,
          pack,
        ),
        ...(options.steps ?? []),
      ]),
      text: step.text,
      pack,
      ...(options.mode === 'knowledge'
        ? { connector: null, ...knowledge }
        : {}),
      input: {
        conversationLocale: locale,
        slots,
        history: [...history],
        contact: {
          hasPhone: false,
          phoneRequested,
          ...options.contact,
          ...step.contact,
        },
        progress: {
          priorTurns: prior.map((turn) => ({
            outcome: turn.outcome as never,
            ...(turn.askedSlot ? { askedSlot: turn.askedSlot } : {}),
            slotsFilled: 0,
            textFingerprint: 'x',
          })),
        },
      },
    });
    results.push(result);
    slots = result.slots;
    phoneRequested ||= result.phoneRequested === true;
    history.push(
      { role: 'customer', text: step.text },
      { role: 'agent', text: result.reply },
    );
    prior = [{ outcome: result.outcome, askedSlot: result.askedSlot }];
  }
  return results;
}

const SCREENSHOT: Step[] = [
  { text: 'kurs kerak' },
  { text: 'ona tili', slots: { subject: 'Native language' } },
  { text: 'online o‘qiyman', slots: { format: 'online' } },
];

describe('education@1: screenshot dialog (owner task 2026-12-07)', () => {
  it('declares subject and format as the details for a manager, then one contact ask', () => {
    expect(
      pack.slots
        .filter((slot) => slot.requiredFor.includes('handover'))
        .map((slot) => slot.key),
    ).toEqual(['subject', 'format']);
    expect(pack.requireHandoverContact).toBe(true);
    for (const locale of pack.locales)
      expect(pack.contactQuestion?.[locale]).toBeTruthy();
    // Optional details stay optional: no questionnaire.
    for (const key of [
      'level',
      'preferredTime',
      'studentAge',
      'budget',
      'goal',
    ])
      expect(pack.slots.find((s) => s.key === key)!.requiredFor).toEqual([]);
  });

  it.each(['knowledge', 'catalog'] as const)(
    '%s: asks the subject, then the format, then the contact once; never an operator offer',
    async (mode) => {
      const [first, second, third] = await dialog(SCREENSHOT, { mode });
      for (const turn of [first, second, third]) {
        expect(turn!.outcome).not.toBe('HANDOVER');
        expect(turn!.reply).not.toContain(OPERATOR);
      }
      expect(first!.askedSlot).toBe('subject');
      expect(first!.reply).toContain(question('subject'));
      expect(third!.slots.format?.value).toBe('online');
      expect(third!.slots.subject?.value).toBe('Native language');
      expect(third!.reply).not.toContain(question('format'));
      expect(third!.reply).not.toContain(question('subject'));
      expect(third!.reply).toContain(CONTACT);
      expect(third!.phoneRequested).toBe(true);
      if (mode === 'knowledge') {
        expect(second!.askedSlot).toBe('format');
        expect(second!.reply).toBe(question('format'));
      }
    },
  );

  it('a phone after the contact ask hands the request over, once', async () => {
    const turns = await dialog(
      [
        ...SCREENSHOT,
        {
          text: '+998901234567',
          intent: 'other',
          contact: { givenNow: true },
        },
      ],
      { mode: 'knowledge' },
    );
    const last = turns.at(-1)!;
    expect(last.outcome).toBe('HANDOVER');
    expect(last.handover).toBe('REQUEST_COMPLETE');
    expect(last.reply).not.toContain(CONTACT);
  });

  it('a bare phone is never sent to the knowledge search (PII)', async () => {
    const queries: string[] = [];
    await dialog(
      [
        ...SCREENSHOT,
        { text: '+998901234567', intent: 'other', contact: { givenNow: true } },
      ],
      {
        mode: 'knowledge',
        knowledge: {
          search: (query: string): Promise<KnowledgeSearchResult> => {
            queries.push(query);
            return Promise.resolve({ ok: true, passages: [] });
          },
        },
      },
    );
    expect(queries.some((q) => q.includes('998901234567'))).toBe(false);
  });

  it('a declined contact is not asked again and nothing is forced to a person', async () => {
    const turns = await dialog(
      [
        ...SCREENSHOT,
        { text: 'telefon bermayman, shu yerda ayting', intent: 'other' },
      ],
      { mode: 'knowledge' },
    );
    const last = turns.at(-1)!;
    expect(last.outcome).not.toBe('HANDOVER');
    expect(last.reply).not.toContain(CONTACT);
    expect(last.phoneRequested).toBeFalsy();
  });
});

describe('education@1: knowledge answers and missing facts', () => {
  it('answers a duration question from the knowledge instead of offering a person', async () => {
    const [turn] = await dialog(
      [
        {
          text: 'Ona tili kursi qancha davom etadi?',
          slots: { subject: 'Native language' },
          intent: 'details',
        },
      ],
      {
        mode: 'knowledge',
        knowledge: withDuration,
        steps: [{ kind: 'tools', text: '{{F1}}' }],
      },
    );
    expect(turn!.outcome).not.toBe('HANDOVER');
    expect(turn!.reply).toContain(DURATION);
    expect(turn!.reply).not.toContain(OPERATOR);
  });

  it('a price the knowledge does not state gets no number and no early hand-over', async () => {
    const [turn] = await dialog(
      [
        {
          text: 'Narxi qancha?',
          slots: { subject: 'Native language' },
          intent: 'price',
        },
      ],
      { mode: 'knowledge' },
    );
    expect(turn!.outcome).not.toBe('HANDOVER');
    expect(turn!.reply).not.toMatch(/\d/u);
    expect(turn!.askedSlot).toBe('format');
  });

  it.each([
    ['knowledge off', 'off' as const],
    ['retrieval failure', failing],
    ['nothing found', empty],
  ])(
    '%s: a course request asks the subject, not a person',
    async (_name, knowledge) => {
      const [turn] = await dialog([{ text: 'kurs kerak' }], {
        mode: 'knowledge',
        knowledge,
      });
      expect(turn!.outcome).not.toBe('HANDOVER');
      expect(turn!.reply).toContain(question('subject'));
      expect(turn!.reply).not.toContain(OPERATOR);
    },
  );
});

describe('education@1: every locale', () => {
  it.each([
    ['uz-Cyrl', 'курс керак', 'онлайн'],
    ['ru', 'нужен курс', 'онлайн'],
    ['en', 'I need a course', 'online'],
    ['uz-Latn', 'kurs kerak', 'online'],
  ] as const)(
    '%s: subject, format, contact in the customer’s locale',
    async (locale, ask, format) => {
      const turns = await dialog(
        [
          { text: ask },
          { text: 'Mathematics', slots: { subject: 'Mathematics' } },
          { text: format, slots: { format: 'online' } },
        ],
        { mode: 'knowledge', locale },
      );
      expect(turns[0]!.reply).toBe(question('subject', locale));
      expect(turns[1]!.reply).toBe(question('format', locale));
      expect(turns[2]!.reply).toBe(pack.contactQuestion![locale]);
      expect(turns.every((turn) => turn.outcome !== 'HANDOVER')).toBe(true);
    },
  );
});

// Master task 2026-12-08: understand -> answer from the knowledge -> one next
// detail -> contact only when needed. Synthetic catalog text only.
const COURSES =
  'Sintetik demo: kurslar — General English, IELTS tayyorgarligi, matematika.';
const IELTS =
  'Sintetik demo: IELTS kursida listening, reading, writing va speaking bo‘limlari o‘tiladi.';
const passage = (text: string): KnowledgeSearch =>
  port({
    ok: true,
    passages: [
      {
        documentId: `doc-${text.length}`,
        text,
        title: 'Kurslar',
        source: 'Kurslar',
        updatedAt: '2026-12-01T00:00:00.000Z',
        regulated: false,
        topic: null,
        score: 0.9,
      },
    ],
  });
const ANSWER = [{ kind: 'tools' as const, text: '{{F1}}' }];
const one = async (step: Step, options: Options): Promise<Turn> =>
  (await dialog([step], options))[0]!;

describe('education@1: twelve owner scenarios (2026-12-08)', () => {
  it.each(['Qanaqa kurslar bor', 'Qanaqa kurslar bor?'])(
    '1-2. %j lists the courses from the knowledge, not the generic capabilities text',
    async (text) => {
      const turn = await one(
        { text, intent: 'catalog_overview' },
        { mode: 'knowledge', knowledge: passage(COURSES), steps: ANSWER },
      );
      expect(turn.reply).toContain(COURSES);
      expect(turn.reply).not.toContain(UZ_LATN.templates.capabilities);
      expect(turn.outcome).not.toBe('HANDOVER');
      expect(turn.phoneRequested).toBeFalsy();
    },
  );

  it('3. choosing IELTS asks the next detail (format), not a phone', async () => {
    const turn = await one(
      { text: 'IELTS kursini tanlayman', slots: { subject: 'IELTS' } },
      { mode: 'knowledge' },
    );
    expect(turn.askedSlot).toBe('format');
    expect(turn.reply).not.toContain(CONTACT);
    expect(turn.phoneRequested).toBeFalsy();
  });

  it.each([
    'IELTS kursida nimalar o‘tiladi',
    'IELTS kursida nimalar o‘tiladi?',
  ])(
    '4. %j: the content from the knowledge first, then the format',
    async (text) => {
      const turn = await one(
        { text, slots: { subject: 'IELTS' }, intent: 'details' },
        { mode: 'knowledge', knowledge: passage(IELTS), steps: ANSWER },
      );
      expect(turn.reply.indexOf(IELTS)).toBe(0);
      expect(turn.reply).toContain(question('format'));
      expect(turn.reply).not.toContain(CONTACT);
    },
  );

  it('5. "online bormi" is answered from the knowledge', async () => {
    const ONLINE = 'Sintetik demo: darslar online va markazda o‘tadi.';
    const turn = await one(
      { text: 'online bormi', intent: 'details' },
      { mode: 'knowledge', knowledge: passage(ONLINE), steps: ANSWER },
    );
    expect(turn.reply).toContain(ONLINE);
    expect(turn.outcome).not.toBe('HANDOVER');
  });

  it('6. a beginner level is kept and the subject is asked, no phone', async () => {
    const turn = await one(
      { text: 'men boshlang‘ich darajadaman', slots: { level: 'beginner' } },
      { mode: 'knowledge' },
    );
    expect(turn.slots.level?.value).toBe('beginner');
    expect(turn.askedSlot).toBe('subject');
    expect(turn.phoneRequested).toBeFalsy();
  });

  it('7. a price with no price in the knowledge: no number, the next detail', async () => {
    const turn = await one(
      { text: 'narxi qancha', slots: { subject: 'IELTS' }, intent: 'price' },
      { mode: 'knowledge' },
    );
    expect(turn.reply).not.toMatch(/\d/u);
    expect(turn.askedSlot).toBe('format');
    expect(turn.outcome).not.toBe('HANDOVER');
  });

  it('8. enrolling with the details known asks the phone once, with the reason', async () => {
    const turns = await dialog(
      [
        { text: 'IELTS', slots: { subject: 'IELTS' } },
        { text: 'online', slots: { format: 'online' } },
        { text: 'yozilmoqchiman', intent: 'booking_interest' },
      ],
      { mode: 'knowledge' },
    );
    expect(turns[1]!.reply).toBe(CONTACT);
    // The reason is in the ask itself; the next message is not asked again.
    expect(CONTACT).toMatch(/uchun/u);
    expect(turns[2]!.reply).not.toContain(CONTACT);
  });

  it('9. a declined phone is respected and never asked again', async () => {
    const turns = await dialog(
      [
        { text: 'IELTS', slots: { subject: 'IELTS' } },
        { text: 'online', slots: { format: 'online' } },
        { text: 'raqam bermayman', intent: 'other' },
        { text: 'darslar qachon boshlanadi', intent: 'details' },
      ],
      { mode: 'knowledge' },
    );
    for (const turn of turns.slice(2)) {
      expect(turn.reply).not.toContain(CONTACT);
      expect(turn.outcome).not.toBe('HANDOVER');
    }
  });

  it('10. an unknown course (SAT) is never invented: one neutral clarification', async () => {
    const turn = await one(
      { text: 'SAT kursi bormi', intent: 'details' },
      { mode: 'knowledge' },
    );
    expect(turn.reply).not.toContain('SAT');
    expect(turn.outcome).not.toBe('HANDOVER');
    expect(turn.phoneRequested).toBeFalsy();
  });

  it('11. a second unknown in a row does not repeat the same clarification', async () => {
    const turns = await dialog(
      [
        { text: 'SAT kursi bormi', intent: 'details' },
        { text: 'GMAT chi', intent: 'details' },
      ],
      { mode: 'knowledge' },
    );
    expect(turns[1]!.reply).not.toBe(turns[0]!.reply);
  });

  it('12. "Rahmat" is small talk: no question, no phone, no hand-over', async () => {
    const turn = await one(
      { text: 'Rahmat', intent: 'small_talk' },
      { mode: 'knowledge' },
    );
    expect(turn.reply).toBe(UZ_LATN.templates.smallTalk);
    expect(turn.outcome).not.toBe('HANDOVER');
    expect(turn.phoneRequested).toBeFalsy();
  });
});

describe('education@1: the business phone (owner screenshot 2026-12-08)', () => {
  const PHONE = '+998 71 000 00 00';
  const ask = async (intent: string, phone?: string): Promise<Turn> =>
    (
      await runTurn({
        provider: new ScriptedLlmProvider([
          extraction({}, intent, 'uz', 'Latn', pack),
          { kind: 'tools', text: 'Markaz telefoni: {{F903}}' },
        ]),
        text: 'telefon orqali gaplashsam bo‘ladimi. raqam bera olasanmi',
        pack,
        connector: null,
        knowledge: empty,
        input: {
          conversationLocale: 'uz-Latn',
          ...(phone ? { businessProfile: { phone } } : {}),
        },
      })
    ).result;

  it('a request for a person also gets the business phone, rendered by code', async () => {
    const turn = await ask('human_request', PHONE);
    expect(turn.handover).toBe('CUSTOMER_REQUEST');
    expect(turn.reply).toContain(PHONE);
    expect(turn.reply).toContain(UZ_LATN.templates.handover.CUSTOMER_REQUEST);
  });

  it('without a profile phone the hand-over text is unchanged', async () => {
    const turn = await ask('human_request');
    expect(turn.reply).toBe(UZ_LATN.templates.handover.CUSTOMER_REQUEST);
  });

  it('asking for the phone as a detail answers it from the profile, no hand-over', async () => {
    const turn = await ask('details', PHONE);
    expect(turn.outcome).not.toBe('HANDOVER');
    expect(turn.reply).toContain(PHONE);
  });
});

describe('education: a catalog titled in another language than the subject slot', () => {
  const connector = new MockConnector(
    { tenantId: 'tenant-eval', connectorKey: 'mock' },
    {
      sourceSystem: 'mock-education-uz',
      items: ['Ingliz tili (boshlang‘ich)', 'Matematika'].map((title, i) => ({
        sourceEntityId: `uz-${i}`,
        itemType: 'course',
        title,
        attributes: {},
        offers: [],
      })),
    },
  );
  const ask = async (names?: string[]): Promise<Turn> => {
    const scripted = extraction(
      { subject: 'English' },
      'search',
      'uz',
      'Latn',
      pack,
    );
    return (
      await runTurn({
        provider: new ScriptedLlmProvider([
          {
            ...scripted,
            value: { ...(scripted.value as object), ...(names && { names }) },
          },
          { kind: 'tools', text: 'Ha, bunday kurs bor.' },
        ]),
        text: 'ingliz tili kursi bormi?',
        pack,
        connector,
      })
    ).result;
  };

  it('searches again by the name the model gives in other languages', async () => {
    const result = await ask(['ingliz tili', 'английский язык', 'English']);
    expect(result.outcome).not.toBe('NO_RESULTS');
    expect(result.slots.subject?.value).toBe('English');
  });

  it('still reports nothing found when no name matches', async () => {
    expect((await ask(['koreys tili'])).outcome).toBe('NO_RESULTS');
  });
});
