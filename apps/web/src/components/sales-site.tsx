'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import {
  planLimitLines,
  safeContactUrl,
  signupHref,
  type PublicPlans,
} from '@/lib/public-site';
import { SITE_CLIENTS } from '@/lib/site-clients';
import { ThemeToggle } from './header-controls';
import { LegalLinks } from './legal-page';
import { LocaleSwitcher } from './locale-switcher';
import { SiteContactForm } from './site-contact-form';
import { BrandLogo } from './ui/brand';
import { Button } from './ui/button';
import { Icon } from './ui/icons';

const CTA =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-center font-semibold text-white shadow-card transition-all hover:bg-primary-hover hover:shadow-pop';
const CTA_SECONDARY =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 py-2.5 text-center font-semibold text-fg transition-colors hover:border-primary/50 hover:bg-surface-2';
const CARD =
  'flex min-w-0 flex-col gap-3 rounded-2xl border border-line p-6 shadow-card transition-shadow hover:shadow-pop sm:p-7';
const CONTAINER = 'mx-auto w-full max-w-7xl px-4 sm:px-8 lg:px-12';
const HEADING = 'text-3xl font-semibold tracking-tight sm:text-5xl';
const SECTORS = [
  'travel',
  'education',
  'appliances',
  'auto',
  'property',
  'services',
  'furniture',
  'construction',
  'wholesale',
  'rental',
  'logistics',
  'parts',
] as const;

const IMAGE_SUFFIX = { 'uz-Latn': '', en: '-en', ru: '-ru' } as const;

/** A signed-in person goes to the app; a visitor stays on the sales page. */
function useSessionRedirect(): void {
  const router = useRouter();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<unknown>('/api/v1/auth/me'),
    retry: false,
  });
  useEffect(() => {
    if (me.isSuccess) router.replace('/today');
  }, [me.isSuccess, router]);
}

function PilotClients(): ReactNode {
  const { t } = useI18n();
  const middle = Math.ceil(SITE_CLIENTS.length / 2);
  const rows = [SITE_CLIENTS.slice(0, middle), SITE_CLIENTS.slice(middle)];

  return (
    <section
      aria-labelledby="site-clients"
      data-testid="site-clients"
      className="flex min-w-0 flex-col gap-5"
    >
      <div className="flex min-w-0 flex-col gap-2">
        <h2 id="site-clients" className={HEADING}>
          {t('site.clients.title')}
        </h2>
        <p className="text-base text-muted">{t('site.clients.intro')}</p>
      </div>
      <div className="site-client-rows">
        {rows.map((row, index) => (
          <div key={index} className="site-client-window">
            <div className="site-marquee" data-testid="site-client-track">
              {[false, true].map((copy) => (
                <ul
                  key={String(copy)}
                  aria-hidden={copy || undefined}
                  role="list"
                >
                  {/* Compact cards, the row twice so a copy spans the window; screen readers hear each name once. */}
                  {[0, 1].flatMap((round) =>
                    row.map(({ name, logo }) => (
                      <li
                        key={`${round}-${name}`}
                        aria-hidden={(!copy && round > 0) || undefined}
                      >
                        {/* The name is the label; the logo only shows the brand. */}
                        <img
                          src={logo}
                          alt=""
                          width={96}
                          height={96}
                          loading="lazy"
                          decoding="async"
                          className="site-client-logo"
                        />
                        <span>{name}</span>
                      </li>
                    )),
                  )}
                </ul>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function SalesSite(): ReactNode {
  const { t, locale } = useI18n();
  useSessionRedirect();
  const plans = useQuery({
    queryKey: ['public-plans'],
    queryFn: () => api<PublicPlans>('/api/v1/public/plans'),
    retry: false,
    staleTime: 60_000,
  });
  const list = plans.data?.plans ?? [];
  const [visiblePlanCount, setVisiblePlanCount] = useState(6);
  const visiblePlans = list.slice(0, visiblePlanCount);
  const contact = safeContactUrl(
    plans.data?.contactUrl,
    process.env.NEXT_PUBLIC_SALES_CONTACT_URL,
  );
  const video = safeContactUrl(plans.data?.videoUrl, undefined);
  const steps = [1, 2, 3];
  const imageSuffix = IMAGE_SUFFIX[locale];
  return (
    <div className="min-h-dvh bg-surface text-fg">
      <header className="border-b border-line">
        <div
          className={`${CONTAINER} grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 pt-3 sm:gap-x-3 lg:grid-cols-[1fr_auto_1fr] lg:py-4`}
        >
          <Link
            href="/"
            aria-label={t('app.brand')}
            className="justify-self-start rounded-lg"
          >
            <BrandLogo
              name={t('app.brand')}
              className="max-sm:gap-1 max-sm:[&>span]:text-xl max-sm:[&>svg]:w-8"
            />
          </Link>
          <nav
            aria-label={t('site.nav')}
            className="col-span-2 row-start-2 flex flex-wrap items-center gap-x-5 text-sm font-semibold text-muted lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:gap-x-8"
          >
            <a
              href="#product"
              className="flex min-h-11 items-center hover:text-brand"
            >
              {t('site.nav.product')}
            </a>
            <a
              href="#pricing"
              className="flex min-h-11 items-center hover:text-brand"
            >
              {t('site.plans.title')}
            </a>
            <a
              href="#faq"
              className="flex min-h-11 items-center hover:text-brand"
            >
              {t('site.nav.faq')}
            </a>
          </nav>
          <div className="col-start-2 row-start-1 flex items-center justify-self-end gap-0 min-[360px]:gap-1 sm:gap-2 lg:col-start-3">
            <ThemeToggle showOnMobile />
            <LocaleSwitcher compact />
            <Link
              href="/login"
              className="flex min-h-11 items-center rounded-lg px-1 text-sm font-semibold hover:text-brand sm:px-2"
            >
              {t('site.signIn')}
            </Link>
          </div>
        </div>
      </header>
      <main>
        <section className="relative overflow-hidden border-b border-line bg-canvas">
          <div
            aria-hidden="true"
            className="site-hero-glow pointer-events-none"
          />
          <div
            className={`${CONTAINER} relative grid items-center gap-9 py-12 sm:gap-12 sm:py-20 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.35fr)] lg:py-20`}
          >
            <div className="site-hero-in flex flex-col items-start gap-5 sm:gap-7">
              <p className="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1.5 text-sm font-semibold text-primary-fg">
                <Icon name="bolt" className="h-4 w-4" />
                {t('site.hero.eyebrow')}
              </p>
              <h1 className="text-[clamp(2.25rem,4vw,4rem)] leading-[1.08] font-semibold tracking-[-0.045em] text-balance">
                {t('site.hero.title')}{' '}
                <span className="block bg-gradient-to-r from-brand to-primary bg-clip-text text-transparent">
                  {t('site.hero.accent')}
                </span>
              </h1>
              <p className="max-w-lg text-base leading-relaxed text-fg/85 sm:text-lg">
                {t('site.hero.subtitle')}
              </p>
              <div className="flex w-full flex-wrap gap-3 max-sm:[&>*]:w-full">
                <Link
                  href={signupHref()}
                  className={CTA}
                  data-testid="site-cta"
                >
                  {t('site.cta')}
                  <Icon name="chevronRight" className="h-4 w-4 shrink-0" />
                </Link>
                <a
                  href="#workflow"
                  className={CTA_SECONDARY}
                  data-testid="site-workflow-link"
                >
                  {t('site.workflow.cta')}
                </a>
              </div>
              <p className="text-sm text-muted">{t('site.hero.note')}</p>
            </div>
            <figure className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-pop transition-transform duration-300 hover:-translate-y-1">
              <div className="border-b border-line px-4 py-3 text-sm font-semibold">
                {t('site.preview.leadsTitle')}
              </div>
              <a
                href={`/product/tezda-leads${imageSuffix}.webp`}
                className="block cursor-zoom-in"
              >
                <img
                  src={`/product/tezda-leads${imageSuffix}.webp`}
                  width={1140}
                  height={600}
                  alt={t('site.preview.leadsAlt')}
                  data-testid="site-leads-preview"
                  fetchPriority="high"
                  className="h-auto w-full"
                />
              </a>
              <figcaption className="border-t border-line px-4 py-2.5 text-sm text-muted">
                {t('site.preview.caption')}
              </figcaption>
            </figure>
          </div>
        </section>

        <div
          className={`${CONTAINER} flex flex-col gap-16 py-16 sm:gap-24 sm:py-24`}
        >
          <section
            id="workflow"
            aria-labelledby="site-workflow"
            className="grid scroll-mt-6 gap-6 rounded-2xl border border-line bg-canvas p-5 shadow-card sm:p-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center"
          >
            <div className="flex flex-col gap-4">
              <h2 id="site-workflow" className={HEADING}>
                {t('site.workflow.title')}
              </h2>
              <p className="border-l-2 border-primary pl-4 text-lg font-semibold">
                {t('site.workflow.question')}
              </p>
              <p className="text-base leading-relaxed text-muted">
                {t('site.workflow.body')}
              </p>
              <a
                href="#contact"
                className="inline-flex min-h-11 items-center self-start font-semibold text-brand underline underline-offset-4"
              >
                {t('site.contact.cta')}
              </a>
            </div>
            <figure className="overflow-hidden self-start rounded-xl border border-line bg-surface">
              <a
                href={`/product/tezda-handoff${imageSuffix}.webp`}
                className="block cursor-zoom-in"
              >
                <img
                  src={`/product/tezda-handoff${imageSuffix}.webp`}
                  width={854}
                  height={locale === 'ru' ? 232 : 208}
                  alt={t('site.preview.handoffAlt')}
                  data-testid="site-handoff-preview"
                  loading="lazy"
                  className="h-auto w-full"
                />
              </a>
              <figcaption className="border-t border-line px-3 py-2 text-sm text-muted">
                {t('site.preview.handoffCaption')}
              </figcaption>
            </figure>
          </section>

          {SITE_CLIENTS.length > 0 ? <PilotClients /> : null}

          <section
            id="product"
            aria-labelledby="site-audience"
            className="flex scroll-mt-6 flex-col gap-7 rounded-2xl border border-line bg-canvas p-5 shadow-card sm:p-9"
          >
            <h2 id="site-audience" className={HEADING}>
              {t('site.audience.title')}
            </h2>
            <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
              {SECTORS.map((sector) => (
                <li key={sector} className="min-w-0 border-t border-line pt-4">
                  <h3 className="font-semibold">
                    {t(`site.audience.${sector}.title`)}
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    {t(`site.audience.${sector}.body`)}
                  </p>
                </li>
              ))}
            </ul>
            {video ? (
              <video
                data-testid="site-video"
                src={video}
                playsInline
                controls
                preload="none"
                aria-label={t('site.demo.video')}
                className="max-h-[28rem] w-full rounded-xl bg-canvas object-contain"
              />
            ) : null}
          </section>

          <section aria-labelledby="site-steps" className="flex flex-col gap-7">
            <h2 id="site-steps" className={HEADING}>
              {t('site.steps.title')}
            </h2>
            <ol className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {steps.map((n) => (
                <li
                  key={n}
                  className="flex min-w-0 flex-col gap-3 border-t border-line pt-5"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary-soft font-mono text-sm font-semibold text-primary-fg"
                  >
                    {String(n).padStart(2, '0')}
                  </span>
                  <h3 className="text-xl font-semibold tracking-tight">
                    {t(`site.step${n}.title`)}
                  </h3>
                  <p className="text-sm leading-relaxed text-muted">
                    {t(`site.step${n}.body`)}
                  </p>
                </li>
              ))}
            </ol>
          </section>

          <section
            id="pricing"
            aria-labelledby="site-plans"
            className="flex scroll-mt-6 flex-col gap-6 rounded-[2rem] bg-canvas p-4 shadow-card sm:p-8 lg:p-10"
          >
            <div className="flex flex-col gap-3">
              <h2 id="site-plans" className={HEADING}>
                {t('site.plans.title')}
              </h2>
              <p className="text-base text-muted">{t('site.plans.subtitle')}</p>
              <p className="max-w-2xl text-sm leading-relaxed text-muted">
                {t('site.plans.explanation')}
              </p>
            </div>
            {plans.isPending ? (
              <p role="status" className="text-sm text-muted">
                {t('site.plans.loading')}
              </p>
            ) : null}
            <ul
              data-testid="site-plans"
              className={`grid gap-4 ${visiblePlans.length > 1 ? 'md:grid-cols-2' : ''} ${visiblePlans.length > 2 ? 'lg:grid-cols-3' : ''}`}
            >
              {visiblePlans.map((plan) => {
                const price = formatMoney(
                  Number(plan.priceMinor),
                  plan.currency,
                  locale,
                );
                return (
                  <li
                    key={plan.code}
                    data-testid="site-plan"
                    data-code={plan.code}
                    className={`${CARD} bg-surface`}
                  >
                    <h3 className="text-lg font-semibold [overflow-wrap:anywhere]">
                      {plan.name}
                    </h3>
                    <p className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">
                      {plan.periodDays === 30
                        ? t('site.plans.perMonth', { price })
                        : t('site.plans.perPeriod', {
                            price,
                            days: plan.periodDays,
                          })}
                    </p>
                    <ul className="flex flex-1 flex-col gap-2 text-sm">
                      {planLimitLines(plan.limits).map((line) => (
                        <li key={line.key} className="flex items-start gap-2">
                          <Icon
                            name="check"
                            className="mt-0.5 h-4 w-4 shrink-0 text-brand"
                          />
                          {t(line.key, { count: line.count })}
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted">{t('site.plans.free')}</p>
                    <Link
                      href={signupHref(plan.code)}
                      className={CTA}
                      aria-label={t('site.plans.choose', { name: plan.name })}
                    >
                      {t('site.cta')}
                    </Link>
                  </li>
                );
              })}
              <li
                data-testid="site-enterprise"
                className={`${CARD} col-span-full bg-primary-soft sm:flex-row sm:items-center sm:justify-between sm:gap-6`}
              >
                <div className="flex min-w-0 flex-col gap-2">
                  <h3 className="text-sm font-semibold text-primary-fg">
                    {t('site.enterprise.name')}
                  </h3>
                  <p className="text-2xl font-semibold tracking-tight">
                    {t('site.enterprise.price')}
                  </p>
                  <p className="text-sm text-muted">
                    {t('site.enterprise.body')}
                  </p>
                </div>
                <a
                  href="#contact"
                  data-testid="site-enterprise-contact"
                  className={`${CTA_SECONDARY} shrink-0`}
                >
                  {t('site.enterprise.contact')}
                </a>
              </li>
            </ul>
            {visiblePlans.length < list.length ? (
              <Button
                data-testid="site-plans-more"
                className="self-center"
                onClick={() => setVisiblePlanCount((count) => count + 6)}
              >
                {t('list.loadMore')}
              </Button>
            ) : null}
            {list.length === 0 && !plans.isPending ? (
              <div>
                <Link href={signupHref()} className={CTA}>
                  {t('site.cta')}
                </Link>
              </div>
            ) : null}
          </section>

          <section
            id="faq"
            aria-labelledby="site-faq"
            className="grid scroll-mt-6 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-14"
          >
            <h2 id="site-faq" className={HEADING}>
              {t('site.faq.title')}
            </h2>
            <div className="divide-y divide-line border-y border-line">
              {[7, 8, 4, 6].map((n) => (
                <div key={n} className="flex flex-col gap-2 py-4">
                  <h3 className="font-semibold">{t(`site.faq${n}.q`)}</h3>
                  <p className="text-sm leading-relaxed text-muted">
                    {t(`site.faq${n}.a`)}
                  </p>
                </div>
              ))}
              {[9, 1, 2, 3, 5].map((n) => (
                <details key={n} className="group">
                  <summary className="-mx-2 flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-lg px-2 py-4 font-semibold transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
                    {t(`site.faq${n}.q`)}
                    <Icon
                      name="plus"
                      className="size-5 shrink-0 text-brand group-open:rotate-45"
                    />
                  </summary>
                  <p className="pb-5 pr-8 text-sm leading-relaxed text-muted">
                    {t(`site.faq${n}.a`)}
                  </p>
                </details>
              ))}
            </div>
          </section>

          <section
            id="contact"
            aria-labelledby="site-contact-title"
            className="grid scroll-mt-6 items-center gap-7 rounded-[2rem] border border-line bg-primary-soft px-5 py-8 shadow-card sm:p-10 lg:grid-cols-2 lg:gap-12 lg:p-14"
          >
            <div className="flex flex-col gap-4">
              <h2 id="site-contact-title" className={`${HEADING} text-balance`}>
                {t('site.contact.title')}
              </h2>
              <p className="max-w-md text-base leading-relaxed text-fg">
                {t('site.contact.body')}
              </p>
            </div>
            {plans.data?.inquiryForm ? (
              <div className="min-w-0 rounded-2xl bg-surface p-4 text-fg sm:p-6">
                <SiteContactForm telegramUrl={contact} />
              </div>
            ) : (
              // Owner 2026-11-24: until the form reaches a Telegram chat, people
              // write to the sales account themselves.
              <div className="flex flex-col items-start justify-center gap-3">
                {contact ? (
                  <a
                    href={contact}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="site-contact"
                    className={`${CTA} gap-2 text-lg`}
                  >
                    <Icon name="send" className="h-5 w-5" />
                    {t('site.contact.telegramCta')}
                  </a>
                ) : null}
                <Link href={signupHref()} className={CTA_SECONDARY}>
                  {t('site.cta')}
                </Link>
              </div>
            )}
          </section>
        </div>
      </main>
      <footer className="border-t border-line bg-canvas">
        <div
          className={`${CONTAINER} flex flex-wrap items-center justify-between gap-x-7 gap-y-3 py-6`}
        >
          <BrandLogo name={t('app.brand')} />
          <LegalLinks />
          {contact ? (
            <a
              href={contact}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
            >
              {t('site.contact.telegramCta')}
            </a>
          ) : null}
          <Link
            href="/login"
            className="flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
          >
            {t('site.footer.signIn')}
          </Link>
        </div>
      </footer>
    </div>
  );
}
