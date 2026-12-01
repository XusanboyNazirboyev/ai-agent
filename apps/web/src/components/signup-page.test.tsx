import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { SetupGuide } from './setup-guide';
import { ConfirmStep, SignupPage } from './signup-page';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const checklist = {
  channelConnected: false,
  hasContent: false,
  teamInvited: false,
  operatorGroup: false,
  testedAssistant: false,
  selfSignup: true,
};

let statuses: unknown[] = [];
let posts: unknown[] = [];
let optionsStatus = 200;
let pollFailure = false;
const businessTypes = [
  ['travel', 'Travel agency'],
  ['home-appliances', 'Home appliance shop'],
  ['auto-sales', 'Car dealership or vehicle seller'],
  ['real-estate', 'Real estate sales'],
  ['services', 'Service business'],
  ['furniture', 'Furniture and custom manufacturing'],
  ['construction-materials', 'Building materials'],
  ['wholesale', 'Wholesale trade'],
  ['event-rental', 'Event equipment rental'],
  ['logistics', 'Logistics and freight'],
  ['auto-parts', 'Auto parts'],
  ['general', 'Other business'],
  ['new-business', 'New business from the API'],
] as const;

beforeEach(() => {
  statuses = [{ status: 'PENDING' }];
  posts = [];
  optionsStatus = 200;
  pollFailure = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: { method?: string; body?: string }) => {
      const reply = (status: number, body: unknown): Promise<unknown> =>
        Promise.resolve({
          ok: status < 400,
          status,
          text: () => Promise.resolve(JSON.stringify(body)),
        });
      if (url.includes('/auth/me')) return reply(401, {});
      if (url.includes('/public/plans'))
        return reply(200, { plans: [{ code: 'premium', name: 'Premium' }] });
      if (url.endsWith('/public/signups/options'))
        return reply(optionsStatus, {
          businessTypes: businessTypes.map(([key, label]) => ({
            key,
            label: { 'uz-Latn': label, ru: label, en: label },
          })),
        });
      if (init?.method === 'POST') {
        posts.push(JSON.parse(init.body ?? '{}'));
        return reply(201, {
          id: '11111111-1111-4111-8111-111111111111',
          telegramUrl: 'https://t.me/tezda_bot?start=tok',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        });
      }
      if (url.includes('/public/signups/') && pollFailure)
        return reply(503, { code: 'TEMPORARY_ERROR' });
      return reply(200, statuses.length > 1 ? statuses.shift() : statuses[0]);
    }),
  );
  window.history.replaceState(null, '', '/signup?plan=basic');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  replace.mockClear();
});

function view(node: React.ReactNode): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

async function fill(): Promise<void> {
  await screen.findByRole('option', { name: 'Travel agency' });
  for (const [id, value] of [
    ['signup-business', 'My Shop'],
    ['signup-type', 'travel'],
    ['signup-name', 'Ali'],
    ['signup-email', 'ali@example.com'],
    ['signup-password', '0123456789'],
  ] as const)
    fireEvent.change(screen.getByTestId(id), { target: { value } });
}

describe('SignupPage', () => {
  it('shows the plan and seven-day trial and refuses an incomplete form', async () => {
    view(<SignupPage />);
    expect(screen.getByText(/try tezda free for 7 days/i)).toBeInTheDocument();
    expect(await screen.findByTestId('signup-plan')).toHaveTextContent('basic');
    fireEvent.click(screen.getByTestId('signup-submit'));
    expect(await screen.findByTestId('signup-error')).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it('goes to step 2, polls, and opens /today?welcome=1 once signed in', async () => {
    statuses = [{ status: 'PENDING' }, { status: 'CONFIRMED', signedIn: true }];
    view(<SignupPage />);
    await screen.findByTestId('signup-form');
    await fill();
    fireEvent.click(screen.getByTestId('signup-submit'));
    const open = await screen.findByTestId('signup-telegram');
    expect(open).toHaveAttribute('href', 'https://t.me/tezda_bot?start=tok');
    expect(posts[0]).toMatchObject({
      planCode: 'basic',
      packKey: 'travel',
      email: 'ali@example.com',
    });
    await waitFor(
      () => expect(replace).toHaveBeenCalledWith('/today?welcome=1'),
      {
        timeout: 7000,
      },
    );
  }, 12000);

  it('tells the person when the trial was already used', async () => {
    statuses = [{ status: 'REFUSED', reason: 'TRIAL_USED' }];
    view(<SignupPage />);
    await screen.findByTestId('signup-form');
    await fill();
    fireEvent.click(screen.getByTestId('signup-submit'));
    expect(
      await screen.findByTestId('signup-refused', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
  }, 10000);

  it('shows a polling error and clears it after a successful retry', async () => {
    pollFailure = true;
    view(
      <ConfirmStep
        created={{
          id: '11111111-1111-4111-8111-111111111111',
          telegramUrl: 'https://t.me/tezda_bot?start=tok',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }}
        onSignedIn={vi.fn()}
        onRestart={vi.fn()}
      />,
    );
    expect(
      await screen.findByTestId('signup-poll-error', undefined, {
        timeout: 3500,
      }),
    ).toBeInTheDocument();

    pollFailure = false;
    await waitFor(
      () => expect(screen.queryByTestId('signup-poll-error')).toBeNull(),
      { timeout: 3500 },
    );
  }, 8000);
});

describe('SignupPage business type (owner 2026-11-23)', () => {
  it.each(businessTypes)(
    'offers %s from the API and sends its pack key',
    async (key, label) => {
      statuses = [{ status: 'PENDING' }];
      view(<SignupPage />);
      await screen.findByTestId('signup-form');
      expect(await screen.findByRole('option', { name: label })).toHaveValue(
        key,
      );
      await fill();
      fireEvent.change(screen.getByTestId('signup-type'), {
        target: { value: key },
      });
      fireEvent.click(screen.getByTestId('signup-submit'));
      await screen.findByTestId('signup-telegram');
      expect(posts[0]).toMatchObject({ packKey: key });
    },
  );

  it('keeps the form and lets the person retry when business options fail', async () => {
    optionsStatus = 503;
    view(<SignupPage />);
    fireEvent.change(screen.getByTestId('signup-business'), {
      target: { value: 'My Furniture Shop' },
    });
    const retry = await screen.findByRole('button', { name: /try again/i });
    expect(screen.getByTestId('signup-type')).toBeDisabled();
    optionsStatus = 200;
    fireEvent.click(retry);
    expect(
      await screen.findByRole('option', { name: /furniture/i }),
    ).toHaveValue('furniture');
    expect(screen.getByTestId('signup-business')).toHaveValue(
      'My Furniture Shop',
    );
  });
});

describe('SetupGuide', () => {
  it('starts with the channel choice and saves skipped steps per operator', async () => {
    view(
      <SetupGuide
        operatorId="owner-one"
        checklist={checklist}
        light="none"
        welcome={false}
      />,
    );
    expect(
      await screen.findByTestId('setup-guide-channel'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Telegram' })).toHaveAttribute(
      'href',
      '/channels/telegram',
    );
    expect(screen.getByRole('link', { name: 'Instagram' })).toHaveAttribute(
      'href',
      '/channels/instagram',
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('setup-guide-skip'));
    });
    expect(
      screen.getByRole('link', { name: 'Add common answers' }),
    ).toHaveAttribute('href', '/agent/knowledge');
    cleanup();
    view(
      <SetupGuide
        operatorId="owner-two"
        checklist={checklist}
        light="none"
        welcome={false}
      />,
    );
    expect(
      await screen.findByTestId('setup-guide-channel'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('setup-guide-progress')).toHaveTextContent(
      '0 of 4',
    );
  });

  it('stays hidden for an ordinary workspace', async () => {
    view(
      <SetupGuide
        operatorId="another-owner"
        checklist={{ ...checklist, selfSignup: false }}
        light="none"
        welcome={false}
      />,
    );
    await waitFor(() => expect(screen.queryByTestId('setup-guide')).toBeNull());
  });

  it('shows for ?welcome=1 and uses the server state for done steps', async () => {
    view(
      <SetupGuide
        operatorId="another-owner"
        checklist={{ ...checklist, selfSignup: false, channelConnected: true }}
        light="none"
        welcome
      />,
    );
    expect(await screen.findByTestId('setup-guide-progress')).toHaveTextContent(
      '1 of 4',
    );
  });
});
