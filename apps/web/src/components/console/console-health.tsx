'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { platformApi } from '@/lib/api';
import {
  codeKey,
  FAMILIES,
  type HealthCheck,
  type HealthFamily,
  type PlatformHealthTenant,
} from '@/lib/system-health';
import { Badge, type Tone } from '../ui/badge';
import { EmptyState, QueryState } from '../ui/error-note';

const TONE: Record<HealthCheck['status'], Tone> = {
  OK: 'success',
  WARN: 'warning',
  FAIL: 'danger',
  IDLE: 'neutral',
};

function Cell(props: {
  family: HealthFamily;
  value: PlatformHealthTenant['families'][string] | undefined;
}): ReactNode {
  const { t } = useI18n();
  if (!props.value)
    return <span className="text-muted">{t('console.health.none')}</span>;
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <Badge tone={TONE[props.value.status]} dot>
        {t(`health.status.${props.value.status}`)}
      </Badge>
      {props.value.codes.map((code) => (
        <span
          key={code}
          title={t(`${codeKey(props.family, code)}.title`)}
          className="font-mono text-xs text-muted [overflow-wrap:anywhere]"
        >
          {code}
        </span>
      ))}
    </span>
  );
}

/** Console → System health (ADR 106): worst status per check family for every active company. */
export function ConsoleHealth(): ReactNode {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['platform', 'health'],
    queryFn: () =>
      platformApi<{ tenants: PlatformHealthTenant[] }>(
        '/api/v1/platform/health',
      ),
    refetchInterval: 60_000,
  });
  const tenants = query.data?.tenants ?? [];
  return (
    <div className="flex flex-col gap-4" data-testid="console-health">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t('console.health.title')}</h1>
        <p className="text-sm text-muted">{t('console.health.intro')}</p>
      </div>
      <QueryState
        pending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
      {query.isSuccess && tenants.length === 0 ? (
        <EmptyState icon="users" text={t('console.health.empty')} />
      ) : null}
      {tenants.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  {t('console.health.company')}
                </th>
                {FAMILIES.map((family) => (
                  <th key={family} scope="col" className="p-3 font-medium">
                    {t(`console.health.family.${family}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tenants.map((tenant) => (
                <tr
                  key={tenant.tenantId}
                  data-testid="health-row"
                  data-slug={tenant.slug}
                  className="border-t border-line align-top"
                >
                  <th scope="row" className="min-w-0 p-3 font-medium">
                    <Link
                      href={`/console/tenants/${tenant.tenantId}`}
                      className="hover:underline"
                    >
                      {tenant.name}
                    </Link>
                    <span className="block font-mono text-xs font-normal text-muted">
                      {tenant.slug}
                    </span>
                  </th>
                  {tenant.error ? (
                    <td
                      colSpan={FAMILIES.length}
                      className="p-3"
                      data-testid="health-error"
                    >
                      <Badge tone="danger" dot>
                        {t('console.health.error')}
                      </Badge>
                    </td>
                  ) : (
                    FAMILIES.map((family) => (
                      <td key={family} className="p-3">
                        <Cell family={family} value={tenant.families[family]} />
                      </td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
