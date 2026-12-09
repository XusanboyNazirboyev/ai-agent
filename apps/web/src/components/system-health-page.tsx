'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { channelName } from '@/lib/channel-names';
import { leadCreatedTime } from '@/lib/lead-created-time';
import { formatUsd } from '@/lib/money';
import { channelsQuery } from '@/lib/queries';
import {
  codeKey,
  FACTS,
  familyOf,
  nanoToUsd,
  sortChecks,
  type FactKind,
  type HealthCheck,
  type SystemHealth,
} from '@/lib/system-health';
import { useNow } from '@/lib/use-now';
import { Badge, type Tone } from './ui/badge';
import { Button } from './ui/button';
import { EmptyState, QueryState } from './ui/error-note';
import { SettingsSubPage } from './settings-section-nav';

const TONE: Record<HealthCheck['status'], Tone> = {
  OK: 'success',
  WARN: 'warning',
  FAIL: 'danger',
  IDLE: 'neutral',
};

/** "5 minutes ago" from an ISO time. */
export function useAgo(): (iso: string) => string {
  const { t, locale } = useI18n();
  const now = useNow();
  return (iso) => {
    const ago = leadCreatedTime(iso, now, locale);
    return ago
      ? t(`leads.createdElapsed.${ago.elapsed}`, { count: ago.count })
      : iso;
  };
}

function CheckCard(props: {
  check: HealthCheck;
  /** Account name for per-account checks. */
  name: string | undefined;
}): ReactNode {
  const { t, locale } = useI18n();
  const ago = useAgo();
  const { check } = props;
  const family = familyOf(check.key);
  if (!family) return null;
  const base = codeKey(family, check.code);
  const value = (name: string, kind: FactKind): string | null => {
    const raw = check.facts[name];
    if (raw === null || raw === undefined) return null;
    if (kind === 'time') return ago(String(raw));
    if (kind === 'usd') return formatUsd(nanoToUsd(Number(raw)), locale);
    return String(raw);
  };
  const facts = FACTS[family].flatMap(([name, kind]) => {
    const text = value(name, kind);
    return text === null ? [] : [{ name, text }];
  });
  return (
    <li
      data-testid={`health-${check.key}`}
      data-status={check.status}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 font-semibold break-words">
          {t(`health.family.${family}`, {
            name:
              props.name ?? channelName(String(check.facts.channelType ?? '')),
          })}
        </h2>
        <Badge tone={TONE[check.status]} dot data-testid="health-status">
          {t(`health.status.${check.status}`)}
        </Badge>
      </div>
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t(`${base}.title`)}</p>
        <p className="text-sm text-muted">{t(`${base}.text`)}</p>
      </div>
      <p className="rounded-xl bg-surface-2 p-3 text-sm">
        <span className="font-medium">{t('health.next')}: </span>
        {t(`${base}.next`)}
      </p>
      {facts.length > 0 ? (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.name} className="flex min-w-0 justify-between gap-2">
              <dt className="text-muted">{t(`health.fact.${fact.name}`)}</dt>
              <dd className="text-right font-medium tabular-nums">
                {fact.text}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

/** Settings → System health (ADR 106): each check in plain words, with what to do next. */
export function SystemHealthPage(): ReactNode {
  const { t } = useI18n();
  const ago = useAgo();
  const health = useQuery({
    queryKey: ['system-health'],
    queryFn: () => api<SystemHealth>('/api/v1/system-health'),
    refetchInterval: 60_000,
  });
  const channels = useQuery(channelsQuery);
  const names = new Map(
    (channels.data?.items ?? []).map((a) => [
      a.id,
      a.displayName ?? channelName(a.channelType),
    ]),
  );
  const checks = sortChecks(health.data?.checks ?? []);
  const problems = checks.filter(
    (c) => c.status === 'FAIL' || c.status === 'WARN',
  ).length;
  return (
    <SettingsSubPage active="health">
      <div
        role="region"
        tabIndex={0}
        aria-label={t('health.title')}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:p-6">
          <p className="text-sm text-muted">{t('health.intro')}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm font-medium">
              {health.data
                ? problems > 0
                  ? t('health.problems', { count: problems })
                  : t('health.allGood')
                : null}
            </p>
            <span className="flex items-center gap-3 text-sm text-muted">
              {health.data
                ? t('health.updated', { time: ago(health.data.generatedAt) })
                : null}
              <Button
                variant="secondary"
                icon="clock"
                onClick={() => void health.refetch()}
                disabled={health.isFetching}
              >
                {t('health.refresh')}
              </Button>
            </span>
          </div>
          <QueryState
            pending={health.isPending}
            error={health.error}
            onRetry={() => void health.refetch()}
          />
          {health.isSuccess && checks.length === 0 ? (
            <EmptyState icon="info" text={t('health.empty')} />
          ) : null}
          <ul className="flex flex-col gap-3">
            {checks.map((check) => (
              <CheckCard
                key={check.key}
                check={check}
                name={names.get(check.key.split(':')[1] ?? '')}
              />
            ))}
          </ul>
        </div>
      </div>
    </SettingsSubPage>
  );
}
