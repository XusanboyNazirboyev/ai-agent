import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { LoginForm } from './login-form';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

describe('sign-in stores the slot the server chose', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('uses the returned slot for this tab from then on', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ panel: 'app', slot: 2 }), {
          status: 200,
        }),
      ),
    );
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <LoginForm />
        </I18nProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(container.querySelector('input[type="email"]')!, {
      target: { value: 'a@b.co' },
    });
    fireEvent.change(container.querySelector('input[type="password"]')!, {
      target: { value: 'secret-pass' },
    });
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/today'));
    expect(sessionStorage.getItem('ac_slot')).toBe('2');
  });
});
