import { describe, expect, it } from 'vitest';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import { INITIAL_LOCALE_PACKS } from '../locales/locale-packs.js';
import { GENERAL_PACK } from '../packs/general/general.pack.js';
import { extraction, runTurn } from './testing/agent-harness.js';

describe('the general pack asks an open question (owner 2026-12-02)', () => {
  it.each([
    ['uz-Latn', 'Salom', 'uz', 'Latn'],
    ['uz-Cyrl', 'Салом', 'uz', 'Cyrl'],
    ['ru', 'Привет', 'ru', 'Cyrl'],
    ['en', 'Hi', 'en', 'Latn'],
  ])(
    '%s: a greeting is answered once, without the same question again',
    async (localeId, text, language, script) => {
      const locale = INITIAL_LOCALE_PACKS.find((l) => l.id === localeId)!;
      const need = GENERAL_PACK.slots.find((slot) => slot.key === 'need')!;
      expect(locale.templates.greeting).toContain(need.questions[localeId]);
      const { result } = await runTurn({
        provider: new ScriptedLlmProvider([
          extraction({}, 'greeting', language, script, GENERAL_PACK),
        ]),
        pack: GENERAL_PACK,
        text,
      });
      expect(result.outcome).toBe('ASKED_SLOT');
      expect(result.reply).toBe(locale.templates.greeting);
    },
  );
});
