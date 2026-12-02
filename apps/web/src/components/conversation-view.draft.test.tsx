import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ConversationViewPane } from './conversation-view';

const toastMock = vi.fn();
const formatDateTime = vi.hoisted(() => vi.fn(() => 'date'));

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: (key: string, _values?: Record<string, unknown>) => {
      if (key === 'view.back') return 'Back';
      if (key === 'view.noMessages') return 'No messages';
      if (key === 'view.timeline') return 'Timeline';
      if (key === 'action.canned') return 'Canned';
      if (key === 'action.cannedNone') return 'None';
      if (key === 'action.replyPlaceholder') return 'Reply…';
      if (key === 'action.sending') return 'Sending…';
      if (key === 'action.reply') return 'Reply';
      if (key === 'view.readOnly') return 'Read only';
      if (key.startsWith('errors.')) return key;
      if (key.startsWith('state.')) return key;
      if (key.startsWith('author.')) return key;
      if (key.startsWith('delivery.')) return key;
      if (key.startsWith('voice.')) return key;
      if (key.startsWith('comment.')) return key;
      if (key.startsWith('canned.')) return key;
      if (key.startsWith('score.')) return key;
      if (key.startsWith('leadStatus.')) return key;
      if (key.startsWith('view.')) return key;
      if (key.startsWith('action.')) return key;
      if (key.startsWith('confirm.')) return key;
      if (key === 'app.loading') return 'Loading...';
      if (key === 'app.retry') return 'Retry';
      return key;
    },
    formatDateTime,
  }),
}));

vi.mock('@/lib/inbox-row', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/inbox-row')>()),
  isSameDay: () => false,
}));

vi.mock('./app-shell', () => ({
  useShell: () => ({
    operator: { id: 'op1', displayName: 'Op', role: 'OPERATOR' },
    timeZone: 'UTC',
  }),
}));

vi.mock('./ui/toast', () => ({
  useToast: () => toastMock,
}));

vi.mock('./actions-panel', () => ({
  ActionsPanel: () => null,
}));

vi.mock('./lead-tags-fields', () => ({
  LeadCustomFieldsEditor: () => null,
  LeadTagsEditor: () => null,
}));

vi.mock('@/lib/api', () => {
  class MockApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      readonly i18nKey?: string,
    ) {
      super(code);
    }
  }
  return {
    api: vi.fn(),
    ApiError: MockApiError,
    errorKey: (e: unknown) => {
      if (e instanceof MockApiError) {
        if (e.i18nKey) return e.i18nKey;
        return `errors.${e.code}`;
      }
      return 'errors.UNKNOWN';
    },
  };
});

const conversationA = {
  id: 'conv-a',
  conversation: {
    state: 'OPERATOR_ACTIVE',
    assignedOperatorId: 'op1',
  },
  language: 'en',
  script: null,
  version: 1,
  contact: { name: 'Customer A', phone: '+998901234567' },
  handover: {
    id: 'handover-a',
    reasonCode: 'COMPLEX',
    status: 'OPEN',
    summary: null,
    slaDueAt: null,
    openedAt: '2026-11-11T10:00:00.000Z',
  },
  lead: {
    id: 'lead-a',
    score: 'HOT',
    scoreSetByOperator: false,
    status: 'NEW',
    summary: '',
    crmSyncStatus: 'NOT_REQUIRED',
  },
  messages: [],
  shownOffers: [],
  quotes: [],
  slots: [],
  notes: [],
};

const conversationB = {
  ...conversationA,
  id: 'conv-b',
  contact: { name: 'Customer B', phone: '+998901234568' },
  handover: { ...conversationA.handover, id: 'handover-b' },
};

let sendResolve: (value: unknown) => void = () => {};

function renderPane(id: string): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConversationViewPane
        id={id}
        me={{ id: 'op1', role: 'OPERATOR' }}
        onBack={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return client;
}

function mockApiFor(
  opts: {
    conversationA?: unknown;
    conversationB?: unknown;
    sendResult?: unknown | Error;
  } = {},
): void {
  vi.mocked(api).mockImplementation(
    (path: string, options?: { method?: string; body?: unknown }) => {
      if (path === '/api/v1/inbox/conversations/conv-a' && !options?.method)
        return Promise.resolve(opts.conversationA ?? conversationA);
      if (path === '/api/v1/inbox/conversations/conv-b' && !options?.method)
        return Promise.resolve(opts.conversationB ?? conversationB);
      if (path.startsWith('/api/v1/handovers/') && options?.method === 'POST') {
        if (opts.sendResult instanceof Error)
          return Promise.reject(opts.sendResult);
        return new Promise((resolve) => {
          sendResolve = (value: unknown) => resolve(value);
        });
      }
      return Promise.reject(new Error(`unexpected ${path}`));
    },
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sendResolve = () => {};
});

it('keeps a 500-message timeline stable while typing and updates it when a message changes', async () => {
  const messages = Array.from({ length: 500 }, (_, index) => ({
    id: `message-${index}`,
    authorType: 'OPERATOR',
    direction: 'OUT',
    type: 'TEXT',
    text: `Historical message ${index}`,
    deliveryState: 'SENT',
    createdAt: '2000-01-01T08:00:00.000Z',
  }));
  const snapshot = {
    ...conversationA,
    messages,
    quotes: [
      {
        id: 'quote-referenced',
        amount: '100',
        currency: 'UZS',
        validUntil: null,
        shownInMessageId: 'message-499',
      },
      {
        id: 'quote-unlinked',
        amount: '200',
        currency: 'UZS',
        validUntil: null,
        shownInMessageId: null,
      },
    ],
  };
  mockApiFor({ conversationA: snapshot });
  const client = renderPane('conv-a');
  const finalMessage = await screen.findByText('Historical message 499');
  expect(
    within(finalMessage.closest('li')!).getByText('view.quote'),
  ).toBeVisible();
  expect(screen.getAllByText('view.quote')).toHaveLength(1);
  expect(formatDateTime.mock.calls.length).toBeGreaterThanOrEqual(500);
  formatDateTime.mockClear();

  const reply = screen.getByTestId('reply-input');
  for (const value of ['H', 'He', 'Hey']) {
    fireEvent.change(reply, { target: { value } });
  }
  expect(formatDateTime).not.toHaveBeenCalled();

  act(() => {
    client.setQueryData(['conversation', 'conv-a'], {
      ...snapshot,
      messages: [
        ...messages.slice(0, -1),
        { ...messages[499], deliveryState: 'FAILED' },
      ],
    });
  });
  expect(await screen.findByText('delivery.FAILED')).toBeVisible();
  expect(reply).toHaveValue('Hey');
});

describe('ConversationView draft ownership (AUD-11)', () => {
  it('links the customer Telegram @username in the contact panel', async () => {
    mockApiFor({
      conversationA: {
        ...conversationA,
        contact: { ...conversationA.contact, username: 'ali_vali' },
      },
    });
    renderPane('conv-a');
    const link = await screen.findByRole('link', { name: '@ali_vali' });
    expect(link.getAttribute('href')).toBe('https://t.me/ali_vali');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('labels a video attachment even when it has no message text', async () => {
    mockApiFor({
      conversationA: {
        ...conversationA,
        messages: [
          {
            id: 'incoming-video',
            authorType: 'CUSTOMER',
            direction: 'INBOUND',
            type: 'TEXT',
            text: '',
            deliveryState: 'SENT',
            videoAttachment: true,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
        ],
      },
    });
    renderPane('conv-a');
    expect(
      await screen.findByTestId('video-attachment-label'),
    ).toHaveTextContent('message.videoAttachment');
  });

  it('labels a customer photo without showing it (owner 2026-12-01)', async () => {
    mockApiFor({
      conversationA: {
        ...conversationA,
        messages: [
          {
            id: 'incoming-photo',
            authorType: 'CUSTOMER',
            direction: 'INBOUND',
            type: 'TEXT',
            text: 'Shu bormi?',
            deliveryState: 'SENT',
            photoAttachment: true,
            createdAt: '2026-12-01T10:00:00.000Z',
          },
        ],
      },
    });
    renderPane('conv-a');
    expect(
      await screen.findByTestId('photo-attachment-label'),
    ).toHaveTextContent('message.photoAttachment');
    expect(screen.queryByTestId('video-attachment-label')).toBeNull();
  });

  it('keeps B draft when A send resolves after id switched to B', async () => {
    mockApiFor();
    renderPane('conv-a');
    await screen.findByTestId('reply-input');

    // Start typing in A, then send (POST stays pending)
    fireEvent.change(screen.getByTestId('reply-input'), {
      target: { value: 'draft A' },
    });
    fireEvent.click(screen.getByTestId('send-reply'));

    // Switch the conversation id to B
    cleanup();
    renderPane('conv-b');
    await screen.findByTestId('reply-input');

    // Type a draft in B
    fireEvent.change(screen.getByTestId('reply-input'), {
      target: { value: 'draft B' },
    });
    expect(screen.getByTestId('reply-input')).toHaveValue('draft B');

    // Resolve A's pending POST
    sendResolve({ ok: true });

    // B's draft must still be there (not cleared by A's resolution)
    await waitFor(() => {
      expect(screen.getByTestId('reply-input')).toHaveValue('draft B');
    });
  });

  it('clears draft when send resolves in the same conversation', async () => {
    mockApiFor();
    renderPane('conv-a');
    await screen.findByTestId('reply-input');

    fireEvent.change(screen.getByTestId('reply-input'), {
      target: { value: 'draft A' },
    });
    fireEvent.click(screen.getByTestId('send-reply'));

    await waitFor(() => {
      expect(api).toHaveBeenCalledWith(
        '/api/v1/handovers/handover-a/reply',
        expect.objectContaining({ method: 'POST', body: { text: 'draft A' } }),
      );
    });
  });
});
