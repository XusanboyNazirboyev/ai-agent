import { describe, expect, it } from 'vitest';
import type {
  KnowledgeSearch,
  KnowledgeSearchResult,
} from '../core/knowledge/passage.js';
import type { CrmConnector } from '../connectors/interfaces/crm-connector.js';
import type { DomainPack } from '@agentcore/shared';
import type { LocaleId } from '../core/locales/locale-pack.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import {
  educationConnector,
  extraction,
  generalConnector,
  runTurn,
  salesConnector,
  tourismConnector,
} from './testing/agent-harness.js';
import { EDUCATION_PACK } from '../packs/education/education.pack.js';
import { TRAVEL_PACK } from '../packs/travel/travel.pack.js';
import { SOFTWARE_PACK } from '../packs/software/software.pack.js';
import { GENERAL_PACK } from '../packs/general/general.pack.js';
import { AUTO_SALES_PACK } from '../packs/auto-sales/auto-sales.pack.js';

// Owner screenshot 2026-12-08: "bilimlar bazasida qanaqa kurslar bor" got a
// bare detail question, the same text with "?" got the knowledge list. The
// root cause was a "?" regex choosing the route. The same words with any
// punctuation or case must take the same route, search and next step.
// The scripted extractor gives every form the same intent, so this proves the
// code's routing; the live extractor's labels are checked by the simulation.
// Synthetic facts only.
const FACT = 'Sintetik demo: ro‘yxat — A, B va C yo‘nalishlari.';

const searchPort = (): KnowledgeSearch & { queries: string[] } => {
  const queries: string[] = [];
  return {
    queries,
    search: (query): Promise<KnowledgeSearchResult> => {
      queries.push(query);
      return Promise.resolve({
        ok: true,
        passages: [
          {
            documentId: 'doc-list',
            text: FACT,
            title: 'Ro‘yxat',
            source: 'Ro‘yxat',
            updatedAt: '2026-12-01T00:00:00.000Z',
            regulated: false,
            topic: null,
            score: 0.8,
          },
        ],
      });
    },
  };
};

const variants = (base: string): string[] => [
  base,
  `${base}?`,
  `${base}!`,
  `${base}.`,
  `${base}???`,
  base.toUpperCase(),
  `${base.toUpperCase()}?!`,
];

const LANG: Record<LocaleId, [string, string]> = {
  'uz-Latn': ['uz', 'Latn'],
  'uz-Cyrl': ['uz', 'Cyrl'],
  ru: ['ru', 'Latn'],
  en: ['en', 'Latn'],
};

interface Case {
  readonly name: string;
  readonly pack: DomainPack;
  readonly connector: () => CrmConnector | null;
}
const CASES: readonly Case[] = [
  {
    name: 'education (knowledge only)',
    pack: EDUCATION_PACK,
    connector: () => null,
  },
  {
    name: 'education (catalog)',
    pack: EDUCATION_PACK,
    connector: () => educationConnector(),
  },
  { name: 'travel', pack: TRAVEL_PACK, connector: () => tourismConnector() },
  { name: 'software', pack: SOFTWARE_PACK, connector: () => null },
  { name: 'general', pack: GENERAL_PACK, connector: () => generalConnector() },
  {
    name: 'sales',
    pack: AUTO_SALES_PACK,
    connector: () => salesConnector('auto-sales'),
  },
];
const INTENTS = [
  'catalog_overview',
  'search',
  'details',
  'availability',
  'booking_interest',
  'price',
  'other',
  'capabilities',
  'small_talk',
] as const;

/** Everything a customer or an operator can see of the turn's route. */
async function route(
  c: Case,
  text: string,
  intent: string,
  locale: LocaleId = 'uz-Latn',
): Promise<unknown> {
  const knowledge = searchPort();
  const [language, script] = LANG[locale];
  const provider = new ScriptedLlmProvider([
    extraction({}, intent, language, script, c.pack),
    { kind: 'tools', text: '{{F1}}' },
    { kind: 'tools', text: '{{F1}}' },
  ]);
  const { result } = await runTurn({
    provider,
    text,
    pack: c.pack,
    connector: c.connector(),
    knowledge,
    input: {
      conversationLocale: locale,
      contact: { hasPhone: false, phoneRequested: false },
    },
  });
  return {
    outcome: result.outcome,
    askedSlot: result.askedSlot,
    handover: result.handover,
    phoneRequested: result.phoneRequested,
    reply: result.reply,
    queries: knowledge.queries,
    calls: provider.calls.length,
    routing: result.routing,
  };
}

describe('punctuation never changes the route (owner screenshot 2026-12-08)', () => {
  for (const c of CASES)
    it.each(INTENTS)(`${c.name}: %s`, async (intent) => {
      const [first, ...rest] = await Promise.all(
        variants('bilimlar bazasida qanaqa kurslar bor').map((text) =>
          route(c, text, intent),
        ),
      );
      for (const other of rest) expect(other).toEqual(first);
    });

  it.each([
    ['uz-Latn', 'qanaqa kurslar bor'],
    ['uz-Cyrl', 'қандай курслар бор'],
    ['ru', 'какие курсы у вас есть'],
    ['en', 'what courses do you have'],
  ] as const)('%s: the same route for every form', async (locale, base) => {
    for (const intent of ['catalog_overview', 'availability', 'details']) {
      const [first, ...rest] = await Promise.all(
        variants(base).map((text) => route(CASES[0]!, text, intent, locale)),
      );
      for (const other of rest) expect(other).toEqual(first);
    }
  });

  // The screenshot itself: a list question labelled availability is answered
  // from the knowledge with or without "?", never hidden behind the detail ask.
  it.each(['catalog_overview', 'availability', 'details'])(
    'the screenshot question (%s) is answered from the knowledge',
    async (intent) => {
      for (const text of variants('bilimlar bazasida qanaqa kurslar bor')) {
        const r = (await route(CASES[0]!, text, intent)) as {
          reply: string;
          queries: string[];
          routing: { decision: string; retrieval?: { outcome: string } };
        };
        expect(r.reply).toContain(FACT);
        expect(r.queries).toEqual(['bilimlar bazasida qanaqa kurslar bor']);
        expect(r.routing.decision).toBe('answer_first');
        expect(r.routing.retrieval?.outcome).toBe('FOUND');
      }
    },
  );
});
