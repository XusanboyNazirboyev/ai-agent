import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import {
  LearnFromChats,
  scanErrorKey,
  SuggestionsPanel,
} from './learn-from-chats';

vi.mock('@/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  errorKey: () => 'errors.UNKNOWN',
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(): void {
    this.open = false;
  };
});

function view(node: ReactNode): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

function serve(
  status: object,
  items: object[] = [],
  calls: [string, unknown][] = [],
): void {
  vi.mocked(api).mockImplementation(async (path, init) => {
    calls.push([path as string, init]);
    if (path === '/api/v1/knowledge/suggestions/scan-status')
      return status as never;
    if (path === '/api/v1/knowledge/suggestions?status=PENDING')
      return { items } as never;
    if (String(path).endsWith('/approve-all'))
      return { approved: 2, skippedNoAnswer: 1, failed: 0 } as never;
    return { queued: true } as never;
  });
}

const item = {
  id: 's1',
  source: 'IMPORT_INSTAGRAM',
  question: 'Yetkazib berish bormi?',
  answer: 'Ha.',
  language: 'uz',
  evidenceCount: 3,
  hasHardFact: false,
  status: 'PENDING',
  createdAt: '2026-12-02T10:00:00Z',
};

describe('learn from chats (ADR 104)', () => {
  it('asks for consent once and sends the flag', async () => {
    const calls: [string, unknown][] = [];
    serve({ consentAt: null, weekly: true, scans: {} }, [], calls);
    view(<LearnFromChats accountId="a1" />);
    await waitFor(() =>
      expect(screen.getByTestId('learn-scan')).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByTestId('learn-scan'));
    fireEvent.click(screen.getByTestId('confirm-accept'));
    await waitFor(() =>
      expect(calls.find(([path]) => path.endsWith('/scan'))?.[1]).toMatchObject(
        {
          method: 'POST',
          body: { channelAccountId: 'a1', confirmProviderMayReadText: true },
        },
      ),
    );
  });

  it('scans without a dialog after consent and shows the result', async () => {
    const calls: [string, unknown][] = [];
    serve(
      {
        consentAt: '2026-12-02T10:00:00Z',
        weekly: true,
        scans: {
          a1: { status: 'DONE', conversations: 12, suggestions: 4 },
        },
      },
      [],
      calls,
    );
    view(<LearnFromChats accountId="a1" />);
    expect((await screen.findByTestId('learn-status')).dataset.status).toBe(
      'DONE',
    );
    expect(screen.getByTestId('learn-review')).toBeTruthy();
    fireEvent.click(screen.getByTestId('learn-scan'));
    await waitFor(() =>
      expect(calls.find(([path]) => path.endsWith('/scan'))?.[1]).toEqual({
        method: 'POST',
        body: { channelAccountId: 'a1' },
      }),
    );
  });

  it('maps scan error codes to a friendly message', () => {
    expect(scanErrorKey('META_TOKEN_EXPIRED')).toBe('META');
    expect(scanErrorKey('META_rate_limited')).toBe('RATE_LIMITED');
    expect(scanErrorKey('DATA_PROTECTION')).toBe('DATA_PROTECTION');
    expect(scanErrorKey('boom')).toBe('OTHER');
    expect(scanErrorKey(undefined)).toBe('OTHER');
  });
});

describe('suggestions panel (ADR 104)', () => {
  it('edits then approves; approve-all shows the counts', async () => {
    const calls: [string, unknown][] = [];
    serve({ consentAt: 'x', weekly: true, scans: {} }, [item], calls);
    view(<SuggestionsPanel />);
    fireEvent.change(await screen.findByTestId('sugg-answer'), {
      target: { value: 'Ha, butun shahar bo‘ylab.' },
    });
    fireEvent.click(screen.getByTestId('sugg-approve'));
    await waitFor(() =>
      expect(calls.map(([path]) => path)).toContain(
        '/api/v1/knowledge/suggestions/s1/approve',
      ),
    );
    expect(calls.find(([path]) => path.endsWith('/s1'))?.[1]).toMatchObject({
      method: 'PATCH',
      body: { answer: 'Ha, butun shahar bo‘ylab.' },
    });
    fireEvent.click(screen.getByTestId('sugg-approve-all'));
    expect(
      (await screen.findByTestId('sugg-approve-all-result')).textContent,
    ).toBe('suggest.approveAllResult');
  });

  it('shows the hint for a blanked answer and blocks approve until written', async () => {
    serve({ consentAt: 'x', weekly: true, scans: {} }, [
      { ...item, answer: null, hasHardFact: true },
    ]);
    view(<SuggestionsPanel />);
    expect(await screen.findByTestId('sugg-hint')).toBeTruthy();
    expect(screen.getByTestId('sugg-approve')).toBeDisabled();
  });

  it('shows the empty state and switches weekly learning', async () => {
    const calls: [string, unknown][] = [];
    serve({ consentAt: 'x', weekly: true, scans: {} }, [], calls);
    view(<SuggestionsPanel />);
    expect(await screen.findByTestId('sugg-empty')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('sugg-weekly')).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByTestId('sugg-weekly'));
    await waitFor(() =>
      expect(calls.find(([path]) => path.endsWith('/weekly'))?.[1]).toEqual({
        method: 'PATCH',
        body: { weekly: false },
      }),
    );
  });

  it('asks for consent before weekly learning is switched on', async () => {
    const calls: [string, unknown][] = [];
    serve({ consentAt: null, weekly: true, scans: {} }, [], calls);
    view(<SuggestionsPanel />);
    await waitFor(() =>
      expect(screen.getByTestId('sugg-weekly')).not.toBeDisabled(),
    );
    expect(screen.getByTestId('sugg-weekly')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('sugg-weekly'));
    expect(calls.some(([path]) => path.endsWith('/weekly'))).toBe(false);
    fireEvent.click(await screen.findByText('suggest.consentConfirm'));
    await waitFor(() =>
      expect(calls.find(([path]) => path.endsWith('/weekly'))?.[1]).toEqual({
        method: 'PATCH',
        body: { weekly: true, confirmProviderMayReadText: true },
      }),
    );
  });

  it('shows the admin delivery switch to the owner only', async () => {
    const calls: [string, unknown][] = [];
    serve({ consentAt: 'x', weekly: true, scans: {} }, [], calls);
    view(<SuggestionsPanel isOwner />);
    await waitFor(() =>
      expect(screen.getByTestId('sugg-notify-admins')).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByTestId('sugg-notify-admins'));
    await waitFor(() =>
      expect(
        calls.find(([path]) => path.endsWith('/notify-admins'))?.[1],
      ).toEqual({ method: 'PATCH', body: { notifyAdmins: true } }),
    );
    cleanup();
    view(<SuggestionsPanel />);
    expect(await screen.findByTestId('sugg-empty')).toBeTruthy();
    expect(screen.queryByTestId('sugg-notify-admins')).toBeNull();
  });
});
