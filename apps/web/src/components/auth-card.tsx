'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { AuthSalesPanel } from './auth-sales-panel';
import { LocaleSwitcher } from './locale-switcher';
import { BrandLogo } from './ui/brand';

/**
 * Centered sign-in style card (console sign-in, invite acceptance). `sales`
 * adds the same gradient pitch panel as the sign-in page (desktop only, for
 * an entry point meant to convert a visitor, e.g. signup) — off by default,
 * so an operational flow (reset, invite) stays a plain, fast card.
 */
export function AuthCard(props: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  sales?: boolean;
  children: ReactNode;
}): ReactNode {
  const { t } = useI18n();
  return (
    <main
      className={`flex min-h-dvh flex-col bg-canvas ${props.sales ? 'lg:grid lg:grid-cols-[1.05fr_1fr]' : ''}`}
    >
      {props.sales ? <AuthSalesPanel /> : null}
      <div
        className={`flex flex-1 flex-col px-4 py-6 sm:px-8 ${props.sales ? 'relative overflow-hidden' : ''}`}
      >
        {props.sales ? (
          <div
            aria-hidden="true"
            className="site-hero-glow pointer-events-none opacity-40"
          />
        ) : null}
        <div className="relative flex justify-end">
          <LocaleSwitcher />
        </div>
        <div className="site-hero-in relative mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6">
          <div className="flex flex-col gap-2">
            <span className="flex flex-wrap items-center gap-2">
              <BrandLogo name={t('app.brand')} />
              {props.badge}
            </span>
            <h1 className="text-2xl font-semibold tracking-tight">
              {props.title}
            </h1>
            {props.subtitle ? (
              <p className="text-sm text-muted">{props.subtitle}</p>
            ) : null}
          </div>
          {props.children}
        </div>
      </div>
    </main>
  );
}
