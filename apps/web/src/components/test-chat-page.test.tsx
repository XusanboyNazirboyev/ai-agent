import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { api } from '@/lib/api';
import { TestChatPage } from './test-chat-page';

vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  errorKey: () => 'errors.generic',
}));
vi.mock('./app-shell', () => ({
  useShell: () => ({
    operator: { id: 'owner-1', displayName: 'Owner', role: 'OWNER' },
    packKey: 'travel',
  }),
}));
vi.mock('./agent-section-nav', () => ({
  AgentSubPage: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('TestChatPage', () => {
  it('keeps handover reason details out of the test conversation', async () => {
    vi.mocked(api).mockResolvedValue({
      reply: 'Xabaringiz jamoamiz uchun saqlandi.',
      outcome: 'HANDOVER',
      handover: 'LOW_LANG_CONFIDENCE',
      language: 'uz',
      script: 'Latn',
      slots: {},
      toolsUsed: [],
      askedSlot: null,
    });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <I18nProvider>
          <TestChatPage />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const input = await screen.findByTestId('test-chat-input');
    fireEvent.change(input, { target: { value: '+9989000000000' } });
    fireEvent.click(screen.getByTestId('test-chat-send'));

    expect(
      await screen.findByText('Xabaringiz jamoamiz uchun saqlandi.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Bu suhbatni odamga uzatadi/u)).toBeNull();
  });

  it('empties the input on send and gives the text back when sending fails', async () => {
    let fail: (reason: Error) => void = () => undefined;
    vi.mocked(api).mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
        }
      >
        <I18nProvider>
          <TestChatPage />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const input =
      await screen.findByTestId<HTMLTextAreaElement>('test-chat-input');
    fireEvent.change(input, { target: { value: 'i wanna go to usa' } });
    fireEvent.click(screen.getByTestId('test-chat-send'));

    expect(await screen.findByTestId('test-chat-thinking')).toBeTruthy();
    expect(input.value).toBe('');

    fail(new Error('offline'));
    expect(await screen.findByTestId('test-chat-error')).toBeTruthy();
    expect(input.value).toBe('i wanna go to usa');
  });
});
