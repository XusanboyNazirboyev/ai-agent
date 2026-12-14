// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FaqPanel } from './knowledge-page';

const calls = vi.hoisted(() => [] as { path: string; body?: unknown }[]);
vi.mock('@/lib/api', () => ({
  errorKey: () => 'errors.generic',
  api: (path: string, options?: { body?: unknown }) => {
    calls.push({ path, body: options?.body });
    return Promise.resolve(
      path.endsWith('/bulk')
        ? { changed: 2 }
        : {
            embeddingsConfigured: true,
            limits: { question: 200, answer: 600 },
            items: ['a', 'b'].map((id) => ({
              id,
              question: `Savol ${id}`,
              answer: 'Javob',
              language: null,
              regulated: false,
              updatedAt: '2026-12-01T00:00:00Z',
            })),
          },
    );
  },
}));
vi.mock('@/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, formatDateTime: () => '' }),
}));
vi.mock('./app-shell', () => ({
  useShell: () => ({ operator: { role: 'OWNER' }, timeZone: 'UTC' }),
}));
vi.mock('./ui/toast', () => ({ useToast: () => () => undefined }));

// jsdom has no dialog methods.
HTMLDialogElement.prototype.showModal = function showModal(): void {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close(): void {
  this.open = false;
};

describe('FaqPanel bulk selection', () => {
  it('selects every entry and deletes them after a confirmation', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FaqPanel />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId('faq-select-all'));
    expect(screen.getByTestId('faq-selected').textContent).toBe(
      'knowledge.selected',
    );
    const toolbar = screen.getByTestId('faq-selected').parentElement!;
    fireEvent.click(within(toolbar).getByText('knowledge.delete'));
    fireEvent.click(screen.getByText('knowledge.bulk.confirm'));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/api/v1/knowledge/faq/bulk',
        body: { ids: ['a', 'b'], action: 'delete' },
      }),
    );
  });
});
