import { describe, expect, it } from 'vitest';
import { ScriptedLlmProvider } from '../../core/llm/scripted-llm-provider.js';
import {
  extraction,
  runTurn,
  tourismConnector,
} from '../../agent/testing/agent-harness.js';
import { TRAVEL_PACK } from './travel.pack.js';

const locales = [
  {
    id: 'uz-Latn',
    language: 'uz',
    script: 'Latn',
    text: 'Dekabr oxiri, Antalyaga 5 kishi, bolam 5 yoshda.',
    period: 'dekabr oxiri',
    ages: '5 yosh',
    hotel: 'All Inclusive',
  },
  {
    id: 'uz-Cyrl',
    language: 'uz',
    script: 'Cyrl',
    text: 'Декабрь охири, Антальяга 5 киши, болам 5 ёшда.',
    period: 'декабрь охири',
    ages: '5 ёш',
    hotel: 'ҳаммаси киритилган',
  },
  {
    id: 'ru',
    language: 'ru',
    script: 'Cyrl',
    text: 'В конце декабря в Анталью, нас 5, ребёнку 5 лет.',
    period: 'конец декабря',
    ages: '5 лет',
    hotel: 'всё включено',
  },
  {
    id: 'en',
    language: 'en',
    script: 'Latn',
    text: 'Antalya at the end of December, 5 travellers, my child is 5.',
    period: 'end of December',
    ages: '5 years',
    hotel: 'All Inclusive',
  },
] as const;

// Scripted extraction checks storage and slot flow, not the model's tone or accuracy.
describe('travel conversation preferences', () => {
  it.each(locales)(
    'retains volunteered preferences across a follow-up in $id',
    async (locale) => {
      const first = await runTurn({
        pack: TRAVEL_PACK,
        connector: tourismConnector(),
        text: locale.text,
        input: { conversationLocale: locale.id },
        provider: new ScriptedLlmProvider([
          extraction(
            {
              destination: 'Antalya',
              travelMonth: 'december',
              partySize: '5',
              travelPeriod: locale.period,
              childrenAges: locale.ages,
            },
            'search',
            locale.language,
            locale.script,
            TRAVEL_PACK,
          ),
          { kind: 'tools', text: '{{F1}}' },
        ]),
      });
      expect(first.result.outcome).toBe('ANSWERED');
      expect(first.result.slots.partySize?.value).toBe(5);
      expect(first.result.slots.travelPeriod?.value).toBe(locale.period);
      expect(first.result.slots.childrenAges?.value).toBe(locale.ages);
      const next = await runTurn({
        pack: TRAVEL_PACK,
        connector: tourismConnector(),
        text: locale.hotel,
        input: {
          conversationLocale: locale.id,
          slots: first.result.slots,
          history: [
            { role: 'customer', text: locale.text },
            { role: 'agent', text: first.result.reply },
          ],
        },
        provider: new ScriptedLlmProvider([
          extraction(
            { accommodation: locale.hotel },
            'details',
            locale.language,
            locale.script,
            TRAVEL_PACK,
          ),
          { kind: 'tools', text: '{{F1}}' },
        ]),
      });
      expect(next.result.slots).toMatchObject({
        ...first.result.slots,
        accommodation: { value: locale.hotel, source: 'customer' },
      });
      expect(next.result.handover).toBeUndefined();
    },
  );

  it('keeps new preferences optional for search, quotes and trip requests, with localized fallback questions', () => {
    for (const key of ['travelPeriod', 'accommodation']) {
      const slot = TRAVEL_PACK.slots.find((entry) => entry.key === key)!;
      expect(slot.requiredFor).toEqual([]);
      expect(slot.searchFilter).toBeUndefined();
      for (const locale of TRAVEL_PACK.locales)
        expect(slot.questions[locale]).toBeTruthy();
      for (const action of TRAVEL_PACK.actions)
        expect(
          action.fields.some((field) => field.name === `slots.${key}`),
        ).toBe(false);
    }
  });

  it('asks party details for a tailored quote without making them search prerequisites', () => {
    for (const key of ['partySize', 'childrenAges']) {
      const slot = TRAVEL_PACK.slots.find((entry) => entry.key === key)!;
      // ADR 109: party size is also a request detail for a manager.
      expect(slot.requiredFor).not.toContain('search');
      expect(slot.requiredFor).toContain('quote');
      for (const locale of TRAVEL_PACK.locales)
        expect(slot.questions[locale]).toBeTruthy();
    }
  });
});
