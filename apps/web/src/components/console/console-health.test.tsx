import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { platformApi } from '@/lib/api';
import { ConsoleHealth } from './console-health';

vi.mock('@/i18n', () => ({
  useI18n: () => ({ locale: 'en', t: (key: string) => key }),
}));
vi.mock('@/lib/api', () => ({
  platformApi: vi.fn(),
  errorKey: () => 'errors.UNKNOWN',
}));

afterEach(cleanup);

describe('console system health (ADR 106)', () => {
  it('lists tenants with worst status and codes, links them, and marks failed checks', async () => {
    vi.mocked(platformApi).mockResolvedValue({
      generatedAt: '2026-12-08T10:00:00Z',
      tenants: [
        {
          tenantId: 't1',
          name: 'Acme',
          slug: 'acme',
          families: {
            channel: { status: 'FAIL', codes: ['SEND_FAILING', 'BOT_HELD'] },
            ai: { status: 'OK', codes: ['OK'] },
            knowledge: null,
          },
        },
        {
          tenantId: 't2',
          name: 'Broken',
          slug: 'broken',
          families: {},
          error: true,
        },
      ],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConsoleHealth />
      </QueryClientProvider>,
    );
    const rows = await screen.findAllByTestId('health-row');
    expect(rows).toHaveLength(2);
    const acme = within(rows[0]!);
    expect(acme.getByRole('link', { name: /Acme/ }).getAttribute('href')).toBe(
      '/console/tenants/t1',
    );
    expect(acme.getByText('health.c.channel.SEND_FAILING.title')).toBeTruthy();
    expect(acme.queryByText('SEND_FAILING')).toBeNull();
    expect(acme.getByText('health.status.FAIL')).toBeTruthy();
    expect(within(rows[1]!).getByTestId('health-error')).toBeTruthy();
  });
});
