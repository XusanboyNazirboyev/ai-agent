import { describe, expect, it } from 'vitest';
import { mentionsSelfHarm } from '../core/agent/crisis.js';
import { INITIAL_LOCALE_PACKS, UZ_LATN } from '../locales/locale-packs.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { runTurn } from './testing/agent-harness.js';

describe('self-harm wording', () => {
  it.each([
    'juda yomon ahvoldaman, yashagim kelmayapti',
    "o'zimni o'ldirmoqchiman",
    'жуда ёмон, яшагим келмаяпти',
    'я не хочу жить',
    'мне так плохо, хочу покончить с собой',
    'I want to die.',
  ])('is recognised: %s', (text) => {
    expect(mentionsSelfHarm(text, INITIAL_LOCALE_PACKS)).toBe(true);
  });

  it.each([
    'bu uyda yashagim kelmayapti',
    'не хочу жить на первом этаже',
    'narxi qancha',
    'I want to die hard poster',
  ])('leaves an ordinary message alone: %s', (text) => {
    expect(mentionsSelfHarm(text, INITIAL_LOCALE_PACKS)).toBe(false);
  });

  it('answers with the ambulance number and a person, without the model', async () => {
    const provider = new ScriptedLlmProvider([]);
    const { result } = await runTurn({
      provider,
      text: 'yashagim kelmayapti',
    });
    expect(result).toMatchObject({
      outcome: 'HANDOVER',
      handover: 'CUSTOMER_REQUEST',
      reply: UZ_LATN.templates.crisis,
    });
    expect(provider.calls).toHaveLength(0);
  });
});
