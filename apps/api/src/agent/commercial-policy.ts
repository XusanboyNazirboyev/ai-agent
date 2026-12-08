import {
  DiscountHandlingSchema,
  packCommercialPolicy,
  PriceHandlingSchema,
  type CommercialOverride,
  type CommercialPolicy,
  type DomainPack,
} from '@agentcore/shared';

/** Where an effective setting came from (logged; no customer data). */
export type PolicySource = 'tenant' | 'pack' | 'fallback' | 'invalid';

export interface ResolvedCommercialPolicy extends CommercialPolicy {
  readonly source: {
    readonly price: PolicySource;
    readonly discount: PolicySource;
  };
}

/** No trusted discount source exists yet (no connector field or fact kind). */
export const DISCOUNT_SOURCE_AVAILABLE = false;

/** The tenant's own override from `config.commercialPolicy`: each valid field, bad ones dropped. */
export function storedCommercialOverride(config: unknown): CommercialOverride {
  const raw = (config as { commercialPolicy?: unknown } | null)
    ?.commercialPolicy as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== 'object') return {};
  const price = PriceHandlingSchema.safeParse(raw.priceHandling);
  const discount = DiscountHandlingSchema.safeParse(raw.discountHandling);
  return {
    ...(price.success ? { priceHandling: price.data } : {}),
    ...(discount.success ? { discountHandling: discount.data } : {}),
  };
}

/**
 * ADR 105: tenant override > pack default > safe fallback. A stored value
 * that does not parse never widens what the bot may say: it resolves to
 * HANDOVER. Pure: the shared pack object is never touched.
 */
export function resolveCommercialPolicy(
  pack: DomainPack | undefined,
  config: unknown,
): ResolvedCommercialPolicy {
  const raw = ((config as { commercialPolicy?: unknown } | null)
    ?.commercialPolicy ?? {}) as Record<string, unknown>;
  const defaults: CommercialPolicy | undefined = pack
    ? packCommercialPolicy(pack)
    : undefined;
  const pick = <T>(
    value: unknown,
    schema: {
      safeParse(v: unknown): { success: true; data: T } | { success: false };
    },
    fallback: T | undefined,
    safe: T,
  ): [T, PolicySource] => {
    if (value !== undefined && value !== null) {
      const parsed = schema.safeParse(value);
      return parsed.success ? [parsed.data, 'tenant'] : [safe, 'invalid'];
    }
    return fallback !== undefined ? [fallback, 'pack'] : [safe, 'fallback'];
  };
  const object = typeof raw === 'object' && raw !== null ? raw : {};
  const [priceHandling, price] = pick(
    object.priceHandling,
    PriceHandlingSchema,
    defaults?.priceHandling,
    'HANDOVER',
  );
  const [discountHandling, discount] = pick(
    object.discountHandling,
    DiscountHandlingSchema,
    defaults?.discountHandling,
    'HANDOVER',
  );
  return { priceHandling, discountHandling, source: { price, discount } };
}

/**
 * The pack as this tenant's turn sees it: a copy whose `hidePrices` follows
 * the effective price mode, so every existing consumer (tools, knowledge
 * filter, routing) enforces the tenant's choice. The registry's pack is never
 * mutated.
 */
export function packForTenant(
  pack: DomainPack,
  policy: CommercialPolicy,
): DomainPack {
  return {
    ...pack,
    hidePrices: policy.priceHandling !== 'SHOW_VERIFIED_PRICE',
    commercialPolicy: {
      priceHandling: policy.priceHandling,
      discountHandling: policy.discountHandling,
    },
  };
}
