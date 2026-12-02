import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { PreferencesProvider } from '@/lib/preferences';
import { SalesSite } from './sales-site';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/',
}));

function answer(plans: unknown, meOk = false): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const ok = url.includes('/public/plans') || meOk;
      const body = url.includes('/public/plans') ? plans : { operator: {} };
      return Promise.resolve({
        ok,
        status: ok ? 200 : 401,
        text: () => Promise.resolve(JSON.stringify(ok ? body : {})),
      });
    }),
  );
}

function view(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <PreferencesProvider>
          <SalesSite />
        </PreferencesProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  replace.mockClear();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('SalesSite', () => {
  it('restores the selected theme when the site reopens', () => {
    answer({ contactUrl: null, plans: [] });
    view();
    const html = document.documentElement;
    expect(html).not.toHaveAttribute('data-theme');
    fireEvent.click(screen.getByTestId('theme-toggle'));
    expect(html).toHaveAttribute('data-theme', 'dark');
    cleanup();

    view();
    expect(html).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(screen.getByTestId('theme-toggle'));
    expect(html).toHaveAttribute('data-theme', 'light');
  });

  it('shows plans from the API with signup links, limits and no contact button without a link', async () => {
    answer({
      contactUrl: null,
      plans: [
        {
          code: 'basic',
          name: 'Basic',
          priceMinor: '19900000',
          currency: 'UZS',
          periodDays: 30,
          limits: { monthlyNewLeads: 500 },
        },
      ],
    });
    view();
    expect(await screen.findByTestId('site-plan')).toHaveTextContent('Basic');
    expect(screen.getByTestId('site-plan')).toHaveTextContent(
      '500 new customer enquiries',
    );
    expect(screen.getByRole('link', { name: /Choose Basic/ })).toHaveAttribute(
      'href',
      '/signup?plan=basic',
    );
    expect(screen.getByTestId('site-enterprise')).toHaveTextContent(
      'Price by agreement',
    );
    expect(screen.queryByTestId('site-contact')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('shows only the enterprise card and the CTA when there are no plans, with the contact button when given', async () => {
    answer({ plans: [], contactUrl: 'https://t.me/tezda' });
    view();
    expect(await screen.findByTestId('site-contact')).toHaveAttribute(
      'href',
      'https://t.me/tezda',
    );
    expect(screen.queryAllByTestId('site-plan')).toHaveLength(0);
    // Owner 2026-11-24: no chat for the form yet, so Telegram only.
    expect(screen.queryByTestId('site-contact-form')).toBeNull();
    expect(
      screen.getAllByRole('link', { name: 'Try 7 days free' }).length,
    ).toBeGreaterThan(1);
  });

  it('renders large plan lists progressively', async () => {
    answer({
      contactUrl: null,
      plans: Array.from({ length: 8 }, (_, index) => ({
        code: `plan-${index}`,
        name: `Plan ${index}`,
        priceMinor: '1000',
        currency: 'UZS',
        periodDays: 30,
        limits: {},
      })),
    });
    view();
    expect(await screen.findAllByTestId('site-plan')).toHaveLength(6);
    fireEvent.click(screen.getByTestId('site-plans-more'));
    expect(screen.getAllByTestId('site-plan')).toHaveLength(8);
    expect(screen.queryByTestId('site-plans-more')).toBeNull();
  });

  // Keep the product preview visible whether a demo video is configured or not.
  it('uses product previews, supports an optional demo video, and shows pilot agencies', async () => {
    answer({
      plans: [],
      contactUrl: null,
      videoUrl: 'https://cdn.example/demo.mp4',
    });
    view();
    expect(await screen.findByTestId('site-video')).toHaveAttribute(
      'src',
      'https://cdn.example/demo.mp4',
    );
    expect(screen.getByTestId('site-leads-preview')).toHaveAttribute(
      'src',
      '/product/tezda-leads-en.webp',
    );
    cleanup();
    answer({
      plans: [],
      contactUrl: null,
      videoUrl: 'http://plain.example',
      inquiryForm: true,
    });
    view();
    expect(
      screen.getByRole('link', { name: 'See how it works' }),
    ).toHaveAttribute('href', '#workflow');
    expect(
      screen.getByRole('region', { name: 'From an enquiry to a manager' }),
    ).toContainElement(screen.getByTestId('site-handoff-preview'));
    expect(screen.queryByTestId('site-video')).toBeNull();
    expect(await screen.findByTestId('site-contact-form')).toBeTruthy();
    const pilots = screen.getByTestId('site-clients');
    expect(pilots).toHaveTextContent('SM Travel');
    expect(pilots).toHaveTextContent('Flyfartravel');
    expect(pilots.querySelector('a')).toBeNull();
    // Each agency shows its logo beside its name; the name is the label.
    const logos = [...pilots.querySelectorAll('img')];
    expect(logos.map((img) => img.getAttribute('src'))).toContain(
      '/clients/sm-travel.jpg',
    );
    expect(logos.every((img) => img.getAttribute('alt') === '')).toBe(true);
    expect(
      screen.getByRole('heading', {
        name: 'What if the AI gives the wrong answer?',
      }),
    ).toBeVisible();
    expect(screen.getByText(/Allow about 10 minutes/)).toBeVisible();
  });

  it('sends a signed-in person to Today', async () => {
    answer({ plans: [], contactUrl: null }, true);
    view();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/today'));
  });
});
