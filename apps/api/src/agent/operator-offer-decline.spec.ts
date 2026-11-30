import { describe, expect, it } from 'vitest';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import type { PriorTurnSignal } from '../core/agent/stuck.js';
import { INITIAL_LOCALE_PACKS } from '../locales/locale-packs.js';
import { GENERAL_PACK } from '../packs/general/general.pack.js';
import { extraction, runTurn } from './testing/agent-harness.js';

const uz = INITIAL_LOCALE_PACKS.find((locale) => locale.id === 'uz-Latn')!;
const offered = [
  { role: 'customer' as const, text: 'narxi qancha' },
  {
    role: 'agent' as const,
    text: `${uz.templates.noResults} ${uz.templates.offerOperator}`,
  },
];

describe('a plain "no" after the operator offer (owner 2026-11-30)', () => {
  it.each(["yo'q", 'yòq', 'Yóq!', 'yõq', 'yo‘q, rahmat', 'kerak emas'])(
    '%j is answered by code, without a model call or a handover',
    async (text) => {
      const provider = new ScriptedLlmProvider([]);
      const { result } = await runTurn({
        provider,
        text,
        input: { conversationLocale: 'uz-Latn', history: offered },
      });
      expect(result.reply).toBe(uz.templates.offerDeclined);
      expect(result.outcome).toBe('ANSWERED');
      expect(result.handover).toBeUndefined();
      expect(provider.calls).toHaveLength(0);
    },
  );

  it('without an offer before it, "no" goes to the model as usual', async () => {
    const provider = new ScriptedLlmProvider([extraction({}, 'other')]);
    const { result } = await runTurn({
      provider,
      text: "yo'q",
      input: {
        conversationLocale: 'uz-Latn',
        history: [{ role: 'agent', text: uz.templates.greeting }],
      },
    });
    expect(provider.calls.length).toBeGreaterThan(0);
    expect(result.reply).not.toBe(uz.templates.offerDeclined);
  });

  it.each(['ha', 'Xa!', 'ok'])(
    '%j after the offer hands the conversation to an operator',
    async (text) => {
      const provider = new ScriptedLlmProvider([]);
      const { result } = await runTurn({
        provider,
        text,
        input: { conversationLocale: 'uz-Latn', history: offered },
      });
      expect(result.outcome).toBe('HANDOVER');
      expect(result.handover).toBe('CUSTOMER_REQUEST');
      expect(provider.calls).toHaveLength(0);
    },
  );

  it('"no" to an open question stops asking it (staging test chat)', async () => {
    const need = GENERAL_PACK.slots.find((slot) => slot.key === 'need')!;
    const asked: PriorTurnSignal = {
      outcome: 'ASKED_SLOT',
      askedSlot: 'need',
      slotsFilled: 0,
      textFingerprint: 'a',
    };
    const provider = new ScriptedLlmProvider([]);
    const { result } = await runTurn({
      provider,
      pack: GENERAL_PACK,
      text: 'yoq',
      input: {
        conversationLocale: 'uz-Latn',
        history: [{ role: 'agent', text: need.questions['uz-Latn']! }],
        progress: { priorTurns: [asked] },
      },
    });
    expect(result.reply).toBe(uz.templates.offerDeclined);
    expect(provider.calls).toHaveLength(0);
  });

  it('"yes" to an open question is not a handover', async () => {
    const provider = new ScriptedLlmProvider([extraction({}, 'other')]);
    const { result } = await runTurn({
      provider,
      pack: GENERAL_PACK,
      text: 'ha',
      input: {
        conversationLocale: 'uz-Latn',
        progress: {
          priorTurns: [
            {
              outcome: 'ASKED_SLOT',
              askedSlot: 'need',
              slotsFilled: 0,
              textFingerprint: 'a',
            },
          ],
        },
      },
    });
    expect(result.handover).toBeUndefined();
  });
});
