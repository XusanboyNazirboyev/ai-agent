import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { SystemHealthPage } from './system-health-page';

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}|${Object.values(values).join(',')}` : key,
  }),
}));
vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  errorKey: () => 'errors.UNKNOWN',
}));
vi.mock('./settings-section-nav', () => ({
  SettingsSubPage: (p: { children: React.ReactNode }) => (
    <div>{p.children}</div>
  ),
}));

afterEach(cleanup);

describe('System health page (ADR 106)', () => {
  it('shows problems first with text, next step and facts', async () => {
    const recent = new Date(Date.now() - 3 * 3_600_000).toISOString();
    vi.mocked(api).mockImplementation((path: string) =>
      Promise.resolve(
        path.includes('system-health')
          ? {
              generatedAt: new Date().toISOString(),
              checks: [
                { key: 'ai', status: 'OK', code: 'OK', facts: { turns24h: 5 } },
                {
                  key: 'channel:a1',
                  status: 'FAIL',
                  code: 'SEND_FAILING',
                  facts: {
                    channelType: 'telegram',
                    lastSentAt: recent,
                    failedOutbound24h: 4,
                  },
                },
              ],
            }
          : {
              items: [
                { id: 'a1', channelType: 'telegram', displayName: 'Shop bot' },
              ],
            },
      ),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SystemHealthPage />
      </QueryClientProvider>,
    );
    const first = await screen.findByTestId('health-channel:a1');
    expect(first.getAttribute('data-status')).toBe('FAIL');
    expect(first.compareDocumentPosition(screen.getByTestId('health-ai'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const card = within(first);
    expect(card.getByText('health.c.channel.SEND_FAILING.title')).toBeTruthy();
    expect(card.getByText('health.c.channel.SEND_FAILING.next')).toBeTruthy();
    expect(card.getByText('leads.createdElapsed.hours|3')).toBeTruthy();
    expect(card.getByText('health.family.channel|Shop bot')).toBeTruthy();
  });
});
