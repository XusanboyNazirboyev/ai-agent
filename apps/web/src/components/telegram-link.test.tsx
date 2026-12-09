import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { TelegramLink } from './telegram-link';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(): void {
    this.open = false;
  };
});

function mount(props: Partial<Parameters<typeof TelegramLink>[0]> = {}): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <TelegramLink
          memberId="m1"
          name="Ali"
          linked={false}
          canLink
          canUnlink
          {...props}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function stubFetch(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('TelegramLink (ADR 110)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the t.me link once the API issues it', async () => {
    const fetchMock = stubFetch({
      code: 'c'.repeat(43),
      expiresAt: '2026-12-11T10:10:00.000Z',
      botUsername: 'tezda_bot',
      url: `https://t.me/tezda_bot?start=${'c'.repeat(43)}`,
    });
    mount();
    fireEvent.click(screen.getByTestId('telegram-link-open'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('telegram-link-create'));
    });
    expect(await screen.findByTestId('telegram-link-url')).toHaveValue(
      `https://t.me/tezda_bot?start=${'c'.repeat(43)}`,
    );
    expect(String(fetchMock.mock.calls[0]![0])).toContain(
      '/api/v1/team/operators/m1/telegram-link',
    );
  });

  it('falls back to the /start message when the bot has no username', async () => {
    stubFetch({
      code: 'd'.repeat(43),
      expiresAt: '2026-12-11T10:10:00.000Z',
      botUsername: null,
      url: null,
    });
    mount();
    fireEvent.click(screen.getByTestId('telegram-link-open'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('telegram-link-create'));
    });
    expect(await screen.findByTestId('telegram-link-command')).toHaveValue(
      `/start ${'d'.repeat(43)}`,
    );
  });

  it('shows linked status with an unlink action, and hides actions that are not allowed', () => {
    mount({ linked: true, canLink: false, canUnlink: true });
    expect(screen.getByTestId('telegram-linked')).toBeInTheDocument();
    expect(screen.getByTestId('telegram-unlink')).toBeInTheDocument();
    expect(screen.queryByTestId('telegram-link-open')).toBeNull();
    cleanup();
    mount({ linked: true, canLink: false, canUnlink: false });
    expect(screen.queryByTestId('telegram-unlink')).toBeNull();
  });
});
