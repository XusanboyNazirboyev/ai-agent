import { DomainPackSchema } from '@agentcore/shared';
import { describe, expect, it } from 'vitest';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import {
  educationConnector,
  extraction,
  generalConnector,
  runTurn,
  salesConnector,
} from '../agent/testing/agent-harness.js';
import { UZ_LATN } from '../locales/locale-packs.js';
import { CONVERSATION_RULES } from './conversation-rules.js';
import { EDUCATION_PACK } from './education/education.pack.js';
import { GENERAL_PACK } from './general/general.pack.js';
import { DOMAIN_PACKS } from './registry.js';
import { AUTO_SALES_PACK } from './auto-sales/auto-sales.pack.js';
import { FURNITURE_PACK } from './furniture/furniture.pack.js';
import { REAL_ESTATE_PACK } from './real-estate/real-estate.pack.js';

describe('domain packs conversation quality', () => {
  it('equips every registered pack with shared conversation rules and valid schema bounds', () => {
    expect(DOMAIN_PACKS.size).toBe(15);
    for (const pack of DOMAIN_PACKS.values()) {
      expect(() => DomainPackSchema.parse(pack)).not.toThrow();
      for (const rule of CONVERSATION_RULES) {
        expect(pack.prompt.rules, `${pack.key} missing shared rule`).toContain(
          rule,
        );
      }
      expect(pack.prompt.businessRole.length).toBeLessThanOrEqual(400);
    }
  });

  it('answers education price directly in Uzbek chat after declining phone, without inventing discounts', async () => {
    const provider = new ScriptedLlmProvider([
      extraction({ subject: 'IELTS', format: 'offline' }, 'price'),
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
      { kind: 'tools', text: 'Albatta, shu yerda aytaman: {{F1}} — {{F10}}.' },
    ]);
    const { result } = await runTurn({
      pack: EDUCATION_PACK,
      connector: educationConnector(),
      provider,
      text: 'Telefon bermayman, shu yerda IELTS narxini ayting.',
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
      },
    });
    expect(result.outcome).toBe('ANSWERED');
    expect(result.reply).toContain('IELTS');
    expect(result.reply).toContain('150');
    expect(result.reply).not.toContain(UZ_LATN.templates.phoneRequest);
  });

  it('answers general and sales packs cleanly in Uzbek chat while refusing invented installment terms', async () => {
    const generalProvider = new ScriptedLlmProvider([
      extraction({ need: 'Nova' }, 'price', 'uz', 'Latn', GENERAL_PACK),
      {
        kind: 'tools',
        toolCalls: [
          {
            name: 'list_offers',
            input: { itemId: 'mock-general:gen-phone-001' },
          },
        ],
      },
      {
        kind: 'tools',
        toolCalls: [
          {
            name: 'get_quote',
            input: { offerId: 'mock-general:offer:nova-black' },
          },
        ],
      },
      { kind: 'tools', text: 'Shu yerda yozaman: {{F1}} narxi {{F8}}.' },
    ]);
    const generalResult = await runTurn({
      pack: GENERAL_PACK,
      connector: generalConnector(),
      provider: generalProvider,
      text: 'Instagramdan aytavering, Nova narxi qancha?',
      input: {
        conversationLocale: 'uz-Latn',
        contact: { hasPhone: false, phoneRequested: false },
      },
    });
    expect(generalResult.result.outcome).toBe('ANSWERED');
    expect(generalResult.result.reply).toContain('Smartphone Nova');
    expect(generalResult.result.reply).not.toContain(
      UZ_LATN.templates.phoneRequest,
    );

    for (const [pack, primary, slotValue, query] of [
      [AUTO_SALES_PACK, 'vehicle', 'Voltrix', 'Voltrix narxi qancha?'],
      [FURNITURE_PACK, 'furniture', 'Sofa Karo', 'Sofa Karo narxi qancha?'],
      [
        REAL_ESTATE_PACK,
        'property',
        'Apartment Lumix',
        'Apartment Lumix narxi qancha?',
      ],
    ] as const) {
      const connector = salesConnector(pack.key);
      const { result } = await runTurn({
        pack,
        connector,
        text: `${query} Oldindan to'lov qancha?`,
        provider: new ScriptedLlmProvider([
          extraction({ [primary]: slotValue }, 'details', 'uz', 'Latn', pack),
          { kind: 'tools', text: 'Oldindan 30% to‘lov qilasiz.' },
          {
            kind: 'tools',
            text: '{{F1}} bo‘yicha oldindan to‘lov shartlarini operatorimiz aniqlashtirib beradi.',
          },
        ]),
        input: {
          conversationLocale: 'uz-Latn',
          contact: { hasPhone: false, phoneRequested: false },
        },
      });
      expect(result.outcome).toBe('ANSWERED');
      expect(result.reply).not.toContain('30');
    }
  });
});
