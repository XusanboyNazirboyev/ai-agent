import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../../core/knowledge/passage.js';
import type { LocaleId } from '../../core/locales/locale-pack.js';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import { extraction, runTurn } from '../../agent/testing/agent-harness.js';
import { UZ_LATN } from '../../locales/locale-packs.js';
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
