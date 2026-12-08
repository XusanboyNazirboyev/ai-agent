'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api, errorKey } from '@/lib/api';
import { Button } from './ui/button';
import { Icon } from './ui/icons';
import { useToast } from './ui/toast';

export const PRICE_MODES = [
  'SHOW_VERIFIED_PRICE',
  'HANDOVER',
  'CUSTOM_QUOTE',
] as const;
export const DISCOUNT_MODES = [
  'SHOW_VERIFIED_DISCOUNT',
  'HANDOVER',
  'DISALLOW',
] as const;
type PriceMode = (typeof PRICE_MODES)[number];
type DiscountMode = (typeof DISCOUNT_MODES)[number];
interface Policy {
  priceHandling: PriceMode;
  discountHandling: DiscountMode;
}
export interface CommercialPolicyView {
  effective: Policy;
  packDefault: Policy;
  override: Partial<Policy>;
  discountSourceAvailable: boolean;
}

const PATH = '/api/v1/business-profile/commercial-policy';

/**
 * Runtime check of the API answer. Mirrors `CommercialPolicyViewSchema` in
 * `@agentcore/shared` without importing it (the web app does not depend on
 * that package). Throws on anything else, so a bad answer shows the error state.
 */
export function parseCommercialPolicy(value: unknown): CommercialPolicyView {
  const policy = (v: unknown, partial: boolean): Policy => {
    const o = v as Record<string, unknown> | null;
    if (!o || typeof o !== 'object') throw new Error('INVALID_RESPONSE');
    const price = o.priceHandling;
    const discount = o.discountHandling;
    const okPrice =
      (partial && price === undefined) ||
      PRICE_MODES.includes(price as PriceMode);
    const okDiscount =
      (partial && discount === undefined) ||
      DISCOUNT_MODES.includes(discount as DiscountMode);
    if (!okPrice || !okDiscount) throw new Error('INVALID_RESPONSE');
    return o as unknown as Policy;
  };
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o.discountSourceAvailable !== 'boolean')
    throw new Error('INVALID_RESPONSE');
  return {
    effective: policy(o.effective, false),
    packDefault: policy(o.packDefault, false),
    override: policy(o.override, true),
    discountSourceAvailable: o.discountSourceAvailable,
  };
}

/**
 * ADR 105: how this business's assistant handles price questions and
 * discount requests. The code enforces the choice; owner rules cannot widen
 * it. A choice equal to the default is saved as "use default".
 */
export function CommercialPolicyCard({
  canChange,
}: {
  canChange: boolean;
}): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['commercial-policy'],
    queryFn: async () => parseCommercialPolicy(await api<unknown>(PATH)),
  });
  const [draft, setDraft] = useState<Policy | undefined>();
  useEffect(() => {
    if (query.data) setDraft(query.data.effective);
  }, [query.data]);
  const save = useMutation({
    mutationFn: async (body: {
      priceHandling: PriceMode | null;
      discountHandling: DiscountMode | null;
    }) =>
      parseCommercialPolicy(await api<unknown>(PATH, { method: 'PUT', body })),
    onSuccess: (saved) => {
      toast(t('agent.commercial.saved'));
      queryClient.setQueryData(['commercial-policy'], saved);
    },
  });
  const view = query.data;
  const busy = !canChange || !view || save.isPending;
  const custom = view ? Object.keys(view.override).length > 0 : false;
  const changed =
    view !== undefined &&
    draft !== undefined &&
    (draft.priceHandling !== view.effective.priceHandling ||
      draft.discountHandling !== view.effective.discountHandling);

  function group<M extends string>(
    kind: 'price' | 'discount',
    modes: readonly M[],
    selected: M | undefined,
    fallback: M | undefined,
    choose: (mode: M) => void,
    unavailable: (mode: M) => boolean,
  ): ReactNode {
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          {t(`agent.commercial.${kind}.label`)}
        </legend>
        <div
          role="radiogroup"
          aria-label={t(`agent.commercial.${kind}.label`)}
          className="grid grid-cols-1 gap-2 md:grid-cols-3"
        >
          {modes.map((mode) => {
            const isSelected = selected === mode;
            const off = unavailable(mode);
            const disabled = busy || off;
            return (
              <label
                key={mode}
                className={`relative flex min-w-0 flex-col gap-1.5 rounded-xl border p-3 transition-colors ${
                  isSelected
                    ? 'border-primary bg-primary-soft'
                    : 'border-line bg-canvas'
                } ${disabled && !isSelected ? 'opacity-70' : 'cursor-pointer hover:border-primary'}`}
              >
                <input
                  type="radio"
                  name={`commercial-${kind}`}
                  value={mode}
                  data-testid={`commercial-${kind}-${mode}`}
                  checked={isSelected}
                  disabled={disabled}
                  onChange={() => choose(mode)}
                  className="peer sr-only"
                />
                <span className="pointer-events-none absolute inset-0 rounded-xl peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring" />
                <span className="flex items-center justify-between gap-2 font-medium">
                  {t(`agent.commercial.${kind}.${mode}`)}
                  {isSelected ? (
                    <Icon
                      name="check"
                      className="h-4 w-4 shrink-0 text-primary-fg"
                    />
                  ) : null}
                </span>
                <span className="text-sm text-muted">
                  {t(`agent.commercial.${kind}.${mode}.hint`)}
                </span>
                {fallback === mode ? (
                  <span className="text-xs font-medium text-muted">
                    {t('agent.commercial.defaultBadge')}
                  </span>
                ) : null}
                {off ? (
                  <span className="text-xs text-muted">
                    {t('agent.commercial.discountSourceMissing')}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  }

  return (
    <section
      data-testid="commercial-policy"
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{t('agent.commercial.title')}</h2>
        <p className="text-sm text-muted">{t('agent.commercial.intro')}</p>
      </div>
      {query.isError ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-fg"
        >
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
          {t('agent.commercial.loadError')}
        </p>
      ) : null}
      {query.isLoading ? (
        <p className="text-sm text-muted">{t('agent.commercial.loading')}</p>
      ) : null}
      {view && draft ? (
        <>
          {group(
            'price',
            PRICE_MODES,
            draft.priceHandling,
            view.packDefault.priceHandling,
            (priceHandling) => setDraft({ ...draft, priceHandling }),
            () => false,
          )}
          {group(
            'discount',
            DISCOUNT_MODES,
            draft.discountHandling,
            view.packDefault.discountHandling,
            (discountHandling) => setDraft({ ...draft, discountHandling }),
            (mode) =>
              mode === 'SHOW_VERIFIED_DISCOUNT' &&
              !view.discountSourceAvailable,
          )}
          <p data-testid="commercial-source" className="text-sm text-muted">
            {t(custom ? 'agent.commercial.custom' : 'agent.commercial.default')}{' '}
            {t('agent.commercial.now', {
              price: t(
                `agent.commercial.price.${view.effective.priceHandling}`,
              ),
              discount: t(
                `agent.commercial.discount.${view.effective.discountHandling}`,
              ),
            })}
          </p>
          {save.isError ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-fg"
            >
              <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
              {t(errorKey(save.error))}
            </p>
          ) : null}
          {canChange ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                loading={save.isPending}
                disabled={!changed}
                data-testid="commercial-save"
                onClick={() =>
                  save.mutate({
                    priceHandling:
                      draft.priceHandling === view.packDefault.priceHandling
                        ? null
                        : draft.priceHandling,
                    discountHandling:
                      draft.discountHandling ===
                      view.packDefault.discountHandling
                        ? null
                        : draft.discountHandling,
                  })
                }
              >
                {t('profile.save')}
              </Button>
              {custom ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={save.isPending}
                  data-testid="commercial-reset"
                  onClick={() =>
                    save.mutate({ priceHandling: null, discountHandling: null })
                  }
                >
                  {t('agent.commercial.reset')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
