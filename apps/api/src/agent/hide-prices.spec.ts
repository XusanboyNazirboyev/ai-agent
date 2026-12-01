import { describe, expect, it } from 'vitest';
import { AgentTools } from '../core/agent/tools.js';
import { FactStore } from '../core/agent/facts.js';
import { TurnBudget } from '../core/llm/budget.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { TRAVEL_PACK, TRAVEL_PACK_V2 } from '../packs/travel/travel.pack.js';
import {
  extraction,
  runTurn,
  TEST_LIMITS,
  tourismConnector,
} from './testing/agent-harness.js';

const pack = TRAVEL_PACK_V2;
const noPhone = { hasPhone: false, phoneRequested: false };
const asked = (askedSlot: string): Record<string, unknown> => ({
  priorTurns: [
    {
      outcome: 'ASKED_SLOT',
      askedSlot,
      slotsFilled: 1,
      textFingerprint: 'x',
      completedAt: new Date('2026-10-23T09:59:00Z'),
    },
  ],
});

async function offersOf(
  forPack: typeof TRAVEL_PACK,
): Promise<{ tools: AgentTools; facts: FactStore; summary: string }> {
  const connector = tourismConnector();
  const facts = new FactStore();
  const tools = new AgentTools({
    connector,
    pack: forPack,
    facts,
    budget: new TurnBudget(TEST_LIMITS, {
      conversationSpentNano: 0,
      tenantMonthSpentNano: 0,
    }),
    timeoutMs: 200,
    now: (): Date => new Date('2026-10-23T10:00:00Z'),
    scope: { tenantId: 'tenant-eval', conversationId: 'c' },
  });
  const search = await tools.searchBySlots({});
  const itemId = search.ok
    ? (search.items[0] as { id?: string } | undefined)?.id
    : undefined;
  const out = await tools.run('list_offers', { itemId });
  return { tools, facts, summary: out.ok ? out.summary : '' };
}

describe('hidePrices pack (travel@2)', () => {
  it('list_offers keeps dates and seats but gives no price fact or field', async () => {
    const { facts, summary } = await offersOf(pack);
    expect(summary).not.toBe('');
    expect(summary).not.toMatch(/price/iu);
    expect(facts.list().some((f) => f.value.kind === 'price')).toBe(false);
    expect(facts.list().some((f) => f.value.kind === 'availability')).toBe(
      true,
    );
  });

  it('the same connector with travel@1 does list prices', async () => {
    const { facts } = await offersOf(TRAVEL_PACK);
    expect(facts.list().some((f) => f.value.kind === 'price')).toBe(true);
  });

  it('get_quote is never available, even if a pack lists it', async () => {
    const withQuote = { ...pack, tools: [...pack.tools, 'get_quote' as const] };
    const { tools } = await offersOf(withQuote);
    expect(tools.available()).not.toContain('get_quote');
    const out = await tools.run('get_quote', { offerId: 'x' });
    expect(out.ok).toBe(false);
  });

  it('a price question collects details, then a phone, then hands over without the model replying', async () => {
    const run = (
      slots: Record<string, string | null>,
      input: Record<string, unknown>,
    ): ReturnType<typeof runTurn> => {
      const provider = new ScriptedLlmProvider([
        extraction(slots, 'price', 'en', 'Latn', pack),
      ]);
      return runTurn({
        provider,
        text: 'How much is Antalya?',
        pack,
        connector: tourismConnector(),
        input: { conversationLocale: 'en', contact: noPhone, ...input },
      });
    };
    const first = await run({ destination: 'Antalya' }, {});
    expect(first.result.outcome).toBe('ASKED_SLOT');
    expect(first.result.askedSlot).toBe('travelMonth');
    expect(first.usage.length).toBe(1); // extraction only
    const phone = await run(
      { destination: 'Antalya', travelMonth: 'July' },
      { progress: asked('partySize') },
    );
    expect(phone.result.phoneRequested).toBe(true);
    const done = await run(
      { destination: 'Antalya', travelMonth: 'July', partySize: '2' },
      { contact: { hasPhone: false, phoneRequested: true } },
    );
    expect(done.result.handover).toBe('NO_DATA');
    expect(done.result.facts.some((f) => f.value.kind === 'price')).toBe(false);
  });

  it('an availability question keeps the normal catalog flow (searches)', async () => {
    const { result } = await runTurn({
      provider: new ScriptedLlmProvider([
        extraction(
          { destination: 'Antalya' },
          'availability',
          'en',
          'Latn',
          pack,
        ),
        { kind: 'tools', text: 'ok' },
      ]),
      text: 'Are there places to Antalya?',
      pack,
      connector: tourismConnector(),
      input: { conversationLocale: 'en', contact: noPhone },
    });
    expect(result.askedSlot).not.toBe('travelMonth');
    expect(result.facts.some((f) => f.value.kind === 'price')).toBe(false);
  });
});
