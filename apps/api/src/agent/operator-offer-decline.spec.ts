import { describe, expect, it } from 'vitest';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { INITIAL_LOCALE_PACKS } from '../locales/locale-packs.js';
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
});
