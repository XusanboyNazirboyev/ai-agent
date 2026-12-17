import type { ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { BrandLogo } from './ui/brand';
import { Icon } from './ui/icons';
import { SiteChatDemo } from './site-chat-demo';

/**
 * The gradient panel beside the sign-in/sign-up form (desktop only): the
 * product's pitch, so the account flow still sells. The self-typing sample
 * conversation (`SiteChatDemo`, already built for the sales page but never
 * placed anywhere) stands in for a hero image — it is the real product's own
 * UI animating itself, not a stock or generated picture. Shared so every
 * entry point uses the same panel instead of each page building its own.
 */
export function AuthSalesPanel(): ReactNode {
  const { t } = useI18n();
  return (
    <aside
      aria-hidden="true"
      className="relative hidden flex-col justify-between gap-8 overflow-hidden bg-linear-to-br from-[#0b2f8f] via-primary to-[#2d68f2] p-12 text-white lg:flex"
    >
      <div className="site-hero-glow pointer-events-none opacity-70" />
      <BrandLogo name={t('app.brand')} inverse className="relative text-3xl" />
      <div className="relative flex w-full max-w-md flex-col gap-5 self-center">
        <p className="text-2xl leading-tight font-semibold text-balance">
          {t('login.tagline')}
        </p>
        <div className="rounded-[1.75rem] bg-white/10 p-3 shadow-pop ring-1 ring-white/15 backdrop-blur-sm">
          <SiteChatDemo />
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-2">
          {['login.point1', 'login.point2', 'login.point3'].map((key) => (
            <li
              key={key}
              className="flex items-center gap-1.5 text-sm text-on-primary-muted"
            >
              <Icon name="check" className="h-3.5 w-3.5 shrink-0" />
              {t(key)}
            </li>
          ))}
        </ul>
      </div>
      <p className="relative text-sm text-on-primary-muted">
        {t('login.taglineHint')}
      </p>
    </aside>
  );
}
