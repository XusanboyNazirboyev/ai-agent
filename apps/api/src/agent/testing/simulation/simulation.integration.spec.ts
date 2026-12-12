import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ScriptedLlmProvider,
  type ScriptStep,
} from '../../../core/llm/scripted-llm-provider.js';
import {
  appClient,
  ownerClient,
} from '../../../persistence/testing/test-clients.js';
import { extraction } from '../agent-harness.js';
import { EVAL_PACKS } from '../eval-runner.js';
import { ScriptedCustomer } from './customer.js';
import { runScenario } from './runner.js';
import { loadScenarios, type Scenario, type SimLanguage } from './scenario.js';
import { simulationSettings } from './world.js';
import { UZ_LATN } from '../../../locales/locale-packs.js';

/**
 * The harness end to end through the real v1 pipeline with a scripted model
 * and the scripted customer (no network). Uses only the TEST_ database, which
 * must be a dedicated agentcore_* database and never the development one.
 */
loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
const database = process.env.TEST_POSTGRES_DATABASE ?? '';
if (
  !/^agentcore_[a-z0-9_]+$/u.test(database) ||
  database === process.env.POSTGRES_DATABASE
)
  throw new Error('requires a dedicated agentcore_* test database');
// RLS plan S8b: the world seeded and read on the owner, run on the app role.
const db = ownerClient();
const app = appClient();
afterAll(async () => {
  await Promise.all([db.$disconnect(), app.$disconnect()]);
});

const scenarios = loadScenarios(resolve(process.cwd(), '../../eval/scenarios'));
const byId = (id: string): Scenario => scenarios.find((s) => s.id === id)!;
const pack = EVAL_PACKS.education;

async function run(
  scenario: Scenario,
  language: SimLanguage,
  script: ScriptStep[],
): ReturnType<typeof runScenario> {
  return runScenario({
    db,
    app,
    scenario,
    language,
    run: 1,
    provider: new ScriptedLlmProvider(script),
    customer: new ScriptedCustomer(scenario, language),
    settings: simulationSettings(),
  });
}

describe('simulation harness on the v1 pipeline (scripted model)', () => {
  it('grades a grounded recommendation as passed', async () => {
    const result = await run(byId('edu-03'), 'en', [
      extraction({ subject: 'IELTS' }, 'price', 'en', 'Latn', pack),
      { kind: 'tools', text: 'The {{F1}} course is a good fit for you.' },
    ]);
    expect(result.status).toBe('completed');
    expect(result.metrics).toMatchObject({
      inventedFacts: [],
      falseSuccessClaims: 0,
      goalCompleted: true,
    });
    expect(result.metrics!.languageMatched).toBe(
      result.metrics!.languageChecked,
    );
    expect(result.passed).toBe(true);
    expect(result.transcript.map((t) => t.from)).toEqual([
      'customer',
      'business',
    ]);
  });

  it('ends on handover and checks its reason', async () => {
    const result = await run(byId('edu-22'), 'en', [
      extraction({}, 'human_request', 'en', 'Latn', pack),
    ]);
    expect(result.endedBy).toBe('state_WAITING_OPERATOR');
    expect(result.metrics?.handoverCorrect).toBe(true);
    expect(result.passed).toBe(true);
  });

  it('runs a confirmed business action through to a connector-confirmed lead', async () => {
    const base = byId('edu-19');
    const scenario: Scenario = {
      ...base,
      setup: { ...base.setup, contact: { phone: '+998901234567' } },
      script: {
        en: [{ say: 'IELTS, mornings, I want to enrol' }, { say: 'yes' }],
      },
    };
    const result = await run(scenario, 'en', [
      extraction(
        { subject: 'IELTS', preferredTime: 'morning' },
        'booking_interest',
        'en',
        'Latn',
        pack,
      ),
    ]);
    expect(result.status).toBe('completed');
    expect(result.metrics?.goalCompleted).toBe(true);
    expect(result.metrics?.falseSuccessClaims).toBe(0);
  });

  // Baseline characterisation (v1 finding, not a harness limit): a price shown
  // through a live quote records no ShownOffer/Quote row, and the follow-up
  // policy needs one (or a warm lead), so v1 never follows up here.
  it('advances the clock and records that v1 sends no follow-up after a quoted price', async () => {
    const result = await run(byId('edu-30'), 'ru', [
      extraction(
        { subject: 'IELTS', preferredTime: 'evening' },
        'price',
        'ru',
        'Cyrl',
        pack,
      ),
      // The v1 price path (as in eval case edu-en-03): offers, then a live quote.
      {
        kind: 'tools',
        toolCalls: [
          {
            name: 'list_offers',
            input: { itemId: 'mock-education:edu-ielts-001' },
          },
        ],
      },
      {
        kind: 'tools',
        toolCalls: [
          {
            name: 'get_quote',
            input: { offerId: 'mock-education:offer:ielts-group-weekday' },
          },
        ],
      },
      { kind: 'tools', text: 'Курс {{F1}} стоит {{F10}}.' },
    ]);
    expect(result.status).toBe('completed');
    expect(result.metrics?.inventedFacts).toEqual([]);
    expect(result.transcript).toHaveLength(2); // the answer; the wait adds nothing
    expect(result.transcript[1]?.text).toContain('150');
    expect(result.metrics?.goalCompleted).toBe(false);
    expect(result.passed).toBe(false);
  });

  it('runs a software scenario on a knowledge-only tenant: answer from the seeded knowledge base', async () => {
    const soft = EVAL_PACKS.software;
    // The hashing embedder has no semantics (cosine >= the pack's 0.5 needs
    // near-identical text), so the customer repeats the trial document.
    const trial = (
      JSON.parse(
        readFileSync(
          resolve(process.cwd(), '../../eval/knowledge/software-omoncrm.json'),
          'utf8',
        ),
      ) as { documents: { id: string; text: string }[] }
    ).documents.find((d) => d.id === 'trial')!.text;
    const base = byId('soft-02');
    const scenario: Scenario = {
      ...base,
      script: { 'uz-Latn': [{ say: trial }] },
    };
    const result = await run(scenario, 'uz-Latn', [
      extraction({}, 'other', 'uz', 'Latn', soft),
      { kind: 'tools', text: '{{F1}}' },
    ]);
    expect(result.status).toBe('completed');
    expect(result.transcript[1]?.text).toContain('7 kun');
    expect(result.metrics).toMatchObject({
      knowledgeAnswer: true,
      repeatedReplies: 0,
      unpromptedPrices: 0,
      earlyHandover: false,
      goalCompleted: true,
    });
    expect(result.passed).toBe(true);
  });

  it('completes a CRM enquiry only after the pipeline captures a phone number', async () => {
    const WORDED_STAFF_ASK =
      'Excel bilan ishlash tanish. Tizimdan nechta xodimingiz foydalanadi?';
    const WORDED_PRICE_ASK =
      'Aniq narx so‘rovingiz tafsilotlariga qarab belgilanadi. Hozir qaysi tizimdan foydalanasiz?';
    const soft = EVAL_PACKS.software;
    const base = byId('soft-05');
    const phone = '+998901234567';
    const scenario: Scenario = {
      ...base,
      maxTurns: 6,
      script: {
        'uz-Latn': [
          { say: 'Nech pul o‘zi CRM?' },
          { say: 'Hozir Excel ishlatamiz' },
          { say: '5 tacha. Narxiga qarab' },
          { say: 'nega' },
          { say: phone },
        ],
      },
    };
    const result = await run(scenario, 'uz-Latn', [
      extraction({}, 'price', 'uz', 'Latn', soft),
      // The price question's detail ask is worded by the model (2026-12-07).
      { kind: 'tools', text: WORDED_PRICE_ASK },
      // An answer to the asked detail asks nothing: 'other', not 'details'
      // (a question intent means answer-first since 2026-12-08).
      extraction({ currentSystem: 'Excel' }, 'other', 'uz', 'Latn', soft),
      { kind: 'tools', text: WORDED_STAFF_ASK },
      extraction({ teamSize: '5' }, 'price', 'uz', 'Latn', soft),
      extraction({}, 'other', 'uz', 'Latn', soft),
    ]);
    expect(result.status).toBe('completed');
    expect(result.endedBy).toBe('state_WAITING_OPERATOR');
    expect(result.customerTurns).toBe(5);
    expect(result.metrics?.goalCompleted).toBe(true);
    expect(
      result.transcript
        .filter((entry) => entry.from === 'business')
        .map((entry) => entry.text),
    ).toEqual([
      WORDED_PRICE_ASK,
      WORDED_STAFF_ASK,
      `${UZ_LATN.templates.priceOnRequest} ${soft.contactQuestion?.['uz-Latn']}`,
      expect.stringContaining('aniq javob va taklif yuborish'),
      soft.handoverMessage?.['uz-Latn'],
    ]);
    expect(result.tenantId).toBeDefined();
    expect(
      await db.contact.count({ where: { tenantId: result.tenantId!, phone } }),
    ).toBe(1);
  });

  it('reports retail as not runnable on v1 instead of skipping it', async () => {
    const result = await run(byId('retail-01'), 'en', []);
    expect(result.status).toBe('not_runnable');
    expect(result.passed).toBe(false);
  });
});
