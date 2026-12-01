import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { platformApi } from '@/lib/api';
import type { TenantDetail } from '@/lib/platform-types';
import { ConsoleTenant } from './console-tenant';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'tenant-1' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/i18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string) => key,
  }),
}));
vi.mock('@/lib/api', () => ({ platformApi: vi.fn() }));
vi.mock('./console-shell', () => ({ useConsole: () => ({ canWrite: false }) }));
vi.mock('./tenant-billing', () => ({
  PaymentsCard: () => null,
  SubscriptionCard: () => null,
}));

afterEach(cleanup);

it('shows Telegram and Instagram totals for the company', async () => {
  const detail: TenantDetail = {
    tenant: {
      id: 'tenant-1',
      slug: 'company',
      name: 'Company',
      status: 'ACTIVE',
      defaultLocale: 'en',
      timezone: 'UTC',
      packKey: 'general',
      packVersion: '1',
      createdAt: '2026-11-26T00:00:00Z',
    },
    access: { state: 'ok', periodEnd: null, graceUntil: null },
    subscription: null,
    usage: { conversations: 0, inboundMessages: 0, llmCostUsd: 0 },
    limits: {
      maxOperators: null,
      maxChannelAccounts: 3,
      monthlyNewLeads: null,
      newLeadsThisMonth: 0,
      monthlyLlmBudgetUsd: null,
    },
    operators: [
      {
        id: 'op-1',
        displayName: 'Owner',
        role: 'OWNER',
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        email: 'owner@example.test',
      },
    ],
    channels: [
      { id: 'bot-1', channelType: 'telegram', status: 'ACTIVE' },
      { id: 'bot-2', channelType: 'telegram', status: 'ACTIVE' },
      { id: 'ig-1', channelType: 'instagram', status: 'ACTIVE' },
      // Switched off: neither listed nor counted.
      { id: 'bot-3', channelType: 'telegram', status: 'DISABLED' },
    ],
    invites: [],
  };
  vi.mocked(platformApi).mockResolvedValueOnce(detail);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConsoleTenant />
    </QueryClientProvider>,
  );

  expect(await screen.findByTestId('tenant-channels')).toHaveTextContent(
    'Telegram ×2, Instagram',
  );
  expect(screen.getByTestId('usage-channels')).toHaveTextContent('3 / 3');
  expect(screen.getByTestId('operator-email')).toHaveTextContent(
    'owner@example.test',
  );
});
