/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, expect, it } from 'vitest';
import { DomainPackSchema, packCommercialPolicy } from '@agentcore/shared';
import { DOMAIN_PACKS } from '../packs/registry.js';
import { SOFTWARE_PACK } from '../packs/software/software.pack.js';
import { PLAIN_EDUCATION_PACK } from './testing/plain-education-pack.js';
import {
  packForTenant,
  resolveCommercialPolicy,
  storedCommercialOverride,
} from './commercial-policy.js';
import { statesDiscount } from '../core/agent/guardrails.js';

describe('commercial policy resolver (ADR 105)', () => {
  it('tenant override > pack default > safe fallback', () => {
    expect(
      resolveCommercialPolicy(PLAIN_EDUCATION_PACK, {
        commercialPolicy: { priceHandling: 'CUSTOM_QUOTE' },
      }),
    ).toEqual({
      priceHandling: 'CUSTOM_QUOTE',
      discountHandling: 'HANDOVER',
      source: { price: 'tenant', discount: 'pack' },
    });
    expect(resolveCommercialPolicy(PLAIN_EDUCATION_PACK, {})).toMatchObject({
      priceHandling: 'SHOW_VERIFIED_PRICE',
      source: { price: 'pack', discount: 'pack' },
    });
    expect(resolveCommercialPolicy(undefined, null)).toEqual({
      priceHandling: 'HANDOVER',
      discountHandling: 'HANDOVER',
      source: { price: 'fallback', discount: 'fallback' },
    });
  });

  it('a bad stored value never widens what the bot may say', () => {
    for (const commercialPolicy of [
      { priceHandling: 'FREE', discountHandling: 7 },
      { priceHandling: 'show_verified_price', discountHandling: '' },
    ])
      expect(
        resolveCommercialPolicy(PLAIN_EDUCATION_PACK, { commercialPolicy }),
      ).toEqual({
        priceHandling: 'HANDOVER',
        discountHandling: 'HANDOVER',
        source: { price: 'invalid', discount: 'invalid' },
      });
    // A non-object setting is ignored: the pack default applies.
    expect(
      resolveCommercialPolicy(PLAIN_EDUCATION_PACK, { commercialPolicy: 'x' })
        .source,
    ).toEqual({ price: 'pack', discount: 'pack' });
  });

  it('one tenant never sees another tenant’s choice; the pack is never changed', () => {
    const before = JSON.stringify(PLAIN_EDUCATION_PACK);
    const a = resolveCommercialPolicy(PLAIN_EDUCATION_PACK, {
      commercialPolicy: {
        priceHandling: 'HANDOVER',
        discountHandling: 'HANDOVER',
      },
    });
    const b = resolveCommercialPolicy(PLAIN_EDUCATION_PACK, {
      commercialPolicy: { discountHandling: 'DISALLOW' },
    });
    const packA = packForTenant(PLAIN_EDUCATION_PACK, a);
    const packB = packForTenant(PLAIN_EDUCATION_PACK, b);
    expect(packA.hidePrices).toBe(true);
    expect(packB.hidePrices).toBe(false);
    expect(packB.commercialPolicy).toEqual({
      priceHandling: 'SHOW_VERIFIED_PRICE',
      discountHandling: 'DISALLOW',
    });
    expect(JSON.stringify(PLAIN_EDUCATION_PACK)).toBe(before);
    // Removing the override (reset) gives the pack default back.
    expect(resolveCommercialPolicy(PLAIN_EDUCATION_PACK, {})).toMatchObject(
      packCommercialPolicy(PLAIN_EDUCATION_PACK),
    );
  });

  it('every registered pack keeps its hidePrices behaviour (no silent change)', () => {
    expect(DOMAIN_PACKS.size).toBeGreaterThan(5);
    for (const [ref, pack] of DOMAIN_PACKS) {
      const policy = resolveCommercialPolicy(pack, {});
      expect(policy.priceHandling, ref).toBe(
        pack.hidePrices ? 'HANDOVER' : 'SHOW_VERIFIED_PRICE',
      );
      // Discounts stay with a person, exactly as the negotiation handover did.
      expect(policy.discountHandling, ref).toBe('HANDOVER');
      expect(packForTenant(pack, policy).hidePrices, ref).toBe(pack.hidePrices);
    }
    expect(packCommercialPolicy(SOFTWARE_PACK).priceHandling).toBe('HANDOVER');
  });

  it('a pack whose price mode disagrees with hidePrices is rejected', () => {
    const parse = (hidePrices: boolean, priceHandling: string) =>
      DomainPackSchema.safeParse({
        ...PLAIN_EDUCATION_PACK,
        hidePrices,
        commercialPolicy: { priceHandling },
      }).success;
    expect(parse(true, 'SHOW_VERIFIED_PRICE')).toBe(false);
    expect(parse(false, 'HANDOVER')).toBe(false);
    expect(parse(true, 'CUSTOM_QUOTE')).toBe(true);
    expect(parse(false, 'SHOW_VERIFIED_PRICE')).toBe(true);
  });

  it('the settings view keeps every valid field of a partly bad override', () => {
    expect(
      storedCommercialOverride({
        commercialPolicy: {
          priceHandling: 'HANDOVER',
          discountHandling: 'X',
          extra: 1,
        },
      }),
    ).toEqual({ priceHandling: 'HANDOVER' });
    expect(storedCommercialOverride({ commercialPolicy: 'x' })).toEqual({});
  });

  it('discount words are found in every locale, shares are not', () => {
    for (const text of [
      'Talabalarga chegirma bor',
      'Кўп олсак чегирма',
      'Есть скидка?',
      'skidka bormi',
      'Акция до конца месяца',
      'Any discount?',
      'promokod bormi',
    ])
      expect(statesDiscount(text), text).toBe(true);
    for (const text of ['Акционер компании', 'Darslar haftada uch marta'])
      expect(statesDiscount(text), text).toBe(false);
  });
});
