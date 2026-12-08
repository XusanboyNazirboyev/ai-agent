import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import {
  CommercialPolicyCard,
  parseCommercialPolicy,
  type CommercialPolicyView,
} from './commercial-policy-card';

vi.mock('@/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('./ui/toast', () => ({ useToast: () => vi.fn() }));
vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  errorKey: () => 'errors.UNKNOWN',
}));

const PATH = '/api/v1/business-profile/commercial-policy';
const DEFAULTS: CommercialPolicyView = {
  effective: {
    priceHandling: 'SHOW_VERIFIED_PRICE',
    discountHandling: 'HANDOVER',
  },
  packDefault: {
    priceHandling: 'SHOW_VERIFIED_PRICE',
    discountHandling: 'HANDOVER',
  },
  override: {},
  discountSourceAvailable: false,
};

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

describe('commercial policy card (ADR 105)', () => {
  it('rejects an answer that is not a policy view', () => {
    expect(parseCommercialPolicy(DEFAULTS)).toEqual(DEFAULTS);
    for (const bad of [
      null,
      { ...DEFAULTS, discountSourceAvailable: 'no' },
      {
        ...DEFAULTS,
        effective: { priceHandling: 'FREE', discountHandling: 'HANDOVER' },
      },
      { ...DEFAULTS, override: { discountHandling: 'MAYBE' } },
    ])
      expect(() => parseCommercialPolicy(bad)).toThrow('INVALID_RESPONSE');
  });

  it('shows the default, saves a change, and sends a default choice as "use default"', async () => {
    vi.mocked(api).mockImplementation(
      (_path, init) =>
        Promise.resolve(
          init?.method === 'PUT'
            ? {
                ...DEFAULTS,
                effective: { ...DEFAULTS.effective, priceHandling: 'HANDOVER' },
                override: { priceHandling: 'HANDOVER' },
              }
            : DEFAULTS,
        ) as never,
    );
    view(<CommercialPolicyCard canChange />);
    await waitFor(() =>
      expect(
        screen.getByTestId('commercial-price-SHOW_VERIFIED_PRICE'),
      ).toBeChecked(),
    );
    expect(screen.getByTestId('commercial-source')).toHaveTextContent(
      'agent.commercial.default',
    );
    // No verified discount source: that option cannot be chosen.
    expect(
      screen.getByTestId('commercial-discount-SHOW_VERIFIED_DISCOUNT'),
    ).toBeDisabled();
    expect(screen.getByTestId('commercial-save')).toBeDisabled();
    expect(screen.queryByTestId('commercial-reset')).toBeNull();
    fireEvent.click(screen.getByTestId('commercial-price-HANDOVER'));
    fireEvent.click(screen.getByTestId('commercial-save'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(PATH, {
        method: 'PUT',
        body: { priceHandling: 'HANDOVER', discountHandling: null },
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('commercial-source')).toHaveTextContent(
        'agent.commercial.custom',
      ),
    );
    fireEvent.click(screen.getByTestId('commercial-reset'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(PATH, {
        method: 'PUT',
        body: { priceHandling: null, discountHandling: null },
      }),
    );
  });

  it('a non-manager sees the policy but cannot change it', async () => {
    vi.mocked(api).mockResolvedValue(DEFAULTS as never);
    view(<CommercialPolicyCard canChange={false} />);
    await waitFor(() =>
      expect(screen.getByTestId('commercial-price-HANDOVER')).toBeDisabled(),
    );
    expect(screen.queryByTestId('commercial-save')).toBeNull();
  });

  it('shows an error when the policy cannot be loaded', async () => {
    vi.mocked(api).mockResolvedValue({ nope: true } as never);
    view(<CommercialPolicyCard canChange />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'agent.commercial.loadError',
      ),
    );
  });
});
