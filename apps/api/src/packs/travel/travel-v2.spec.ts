import { describe, expect, it } from 'vitest';
import { goLiveGaps } from '../../agent/go-live.js';
import { DOMAIN_PACKS, packByKey } from '../registry.js';
import { TRAVEL_PACK_V2 } from './travel.pack.js';

describe('travel@2 (no prices, owner 2026-12-01)', () => {
  it('is the newest travel pack and travel@1 stays registered', () => {
    expect(packByKey('travel')?.version).toBe('2');
    expect(DOMAIN_PACKS.has('travel@1')).toBe(true);
    expect(DOMAIN_PACKS.get('travel@2')).toBe(TRAVEL_PACK_V2);
  });

  it('reads the catalog but hides prices, has no budget and no price-dependent scoring', () => {
    expect(TRAVEL_PACK_V2.hidePrices).toBe(true);
    expect(TRAVEL_PACK_V2.tools).toContain('search_catalog');
    expect(TRAVEL_PACK_V2.tools).not.toContain('get_quote');
    expect(TRAVEL_PACK_V2.slots.map((s) => s.key)).toEqual([
      'destination',
      'travelDate',
      'travellers',
    ]);
    expect(TRAVEL_PACK_V2.slots.map((s) => s.requiredFor)).toEqual([
      ['search', 'handover'],
      ['handover'],
      ['handover'],
    ]);
    const codes = TRAVEL_PACK_V2.leadScoring!.rules.map((r) => r.code);
    expect(codes).not.toContain('QUOTE_SHOWN');
    expect(TRAVEL_PACK_V2.actions).toEqual([]);
    expect(TRAVEL_PACK_V2.knowledge.searchDetailsBeforeCatalog).toBe(true);
    expect(TRAVEL_PACK_V2.contactQuestion?.['uz-Latn']).toContain('@username');
  });

  it('go-live: catalog is optional for a travel@2 tenant', async () => {
    const prisma = {
      tenant: {
        findUniqueOrThrow: (): Promise<unknown> =>
          Promise.resolve({
            name: 'Tour',
            config: { profile: { phone: '+998 90 123 45 67' } },
            packKey: 'travel',
            packVersion: '2',
          }),
      },
    };
    const selector = {
      resolve: (): Promise<never> =>
        Promise.reject(new Error('catalog must not be resolved')),
    };
    expect(
      await goLiveGaps(prisma as never, selector as never, 't', {
        testAccount: false,
      }),
    ).toEqual([]);
  });
});
