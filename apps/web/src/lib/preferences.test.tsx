import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { PreferencesProvider, usePreferences } from './preferences';

let pathname = '/today';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

function ThemeOptions(): ReactNode {
  const { setTheme } = usePreferences();
  return (
    <>
      <button onClick={() => setTheme('light')}>Light</button>
      <button onClick={() => setTheme('system')}>System</button>
    </>
  );
}

function view(): ReactNode {
  return (
    <PreferencesProvider>
      <ThemeOptions />
    </PreferencesProvider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

it('keeps the old choice as each panel’s starting theme and isolates later changes across client navigation and reload', () => {
  localStorage.setItem('ac_theme', 'dark');
  const html = document.documentElement;
  const page = render(view());
  expect(html).toHaveAttribute('data-theme', 'dark');
  fireEvent.click(screen.getByRole('button', { name: 'Light' }));
  expect(html).toHaveAttribute('data-theme', 'light');

  pathname = '/console';
  page.rerender(view());
  expect(html).toHaveAttribute('data-theme', 'dark');
  fireEvent.click(screen.getByRole('button', { name: 'System' }));
  expect(html).not.toHaveAttribute('data-theme');

  pathname = '/today';
  page.rerender(view());
  expect(html).toHaveAttribute('data-theme', 'light');
  page.unmount();

  pathname = '/console/overview';
  render(view());
  expect(html).not.toHaveAttribute('data-theme');
});
