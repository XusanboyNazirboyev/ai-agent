import { expect, test } from '@playwright/test';
import { consoleSession, fixtures, login } from './helpers';

test('the console header fits a phone and shares the account, display and notification controls', async ({
  browser,
}) => {
  const { page, context } = await consoleSession(
    browser,
    fixtures().platform.owner.email,
    {
      viewport: { width: 320, height: 760 },
      colorScheme: 'light',
    },
  );
  try {
    await page.clock.setFixedTime(new Date('2026-11-26T12:00:00Z'));
    await page.reload();
    const header = page.getByRole('banner');
    const language = header.getByRole('combobox');
    await expect(language.getByRole('option')).toHaveText(['UZ', 'RU', 'EN']);
    await language.selectOption('uz-Latn');
    await header.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const bell = header.getByTestId('notification-bell');
    await expect(header.getByTestId('notification-count')).toHaveText('1');
    await bell.click();
    const panel = header.getByTestId('notification-panel');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    const notes = panel.getByTestId('notification-item');
    await expect(notes).toHaveCount(1);
    await expect(notes).toContainText('konsolning yuqori panelida');
    await notes.click();
    await page.waitForURL('**/console/overview');
    await expect(header.getByTestId('notification-count')).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 760 });
    const account = header.getByTestId('user-menu');
    await expect(account).toContainText('Platforma egasi');
    await expect(header.getByTestId('logout')).toHaveCount(0);
    await account.click();
    await expect(header.getByRole('menu')).toBeVisible();
    await header.getByTestId('logout').click();
    await page.waitForURL('**/login');
  } finally {
    await context.close();
  }
});

test('the console overview fits its metrics and charts into a compact layout', async ({
  browser,
}) => {
  const { page, context } = await consoleSession(
    browser,
    fixtures().platform.owner.email,
    {
      viewport: { width: 1280, height: 760 },
    },
  );
  try {
    await page.goto('/console/overview');
    const metric = page.getByTestId('kpi-companies');
    const chart = page.getByTestId('chart-companies').getByRole('img');
    await expect(metric).toBeVisible();
    await expect(chart).toBeVisible();
    expect((await metric.boundingBox())!.height).toBeLessThan(106);
    expect((await chart.boundingBox())!.height).toBeLessThanOrEqual(176);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 760 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      const usage = page.locator('[aria-labelledby="overview-usage"]');
      expect(
        await usage.evaluate((card) => card.scrollWidth),
      ).toBeLessThanOrEqual((await usage.boundingBox())!.width);
    }
  } finally {
    await context.close();
  }
});

test('owner and console themes survive reload independently in the same browser', async ({
  browser,
}) => {
  const f = fixtures();
  const { page: consolePage, context } = await consoleSession(
    browser,
    f.platform.owner.email,
    { colorScheme: 'light' },
  );
  try {
    const ownerPage = await context.newPage();
    await login(ownerPage, f.a.operators.owner.email, f.password);
    await ownerPage.getByTestId('theme-toggle').click();
    const ownerTheme = ownerPage.locator('html');
    await expect(ownerTheme).toHaveAttribute('data-theme', 'dark');

    await consolePage.reload();
    const consoleToggle = consolePage.getByTestId('theme-toggle');
    await expect(consoleToggle).toBeVisible();
    const consoleTheme = consolePage.locator('html');
    await expect(consoleTheme).not.toHaveAttribute('data-theme');
    await consoleToggle.click();
    await expect(consoleTheme).toHaveAttribute('data-theme', 'dark');
    await consoleToggle.click();
    await expect(consoleTheme).toHaveAttribute('data-theme', 'light');

    await ownerPage.reload();
    await expect(ownerTheme).toHaveAttribute('data-theme', 'dark');
    await consolePage.reload();
    await expect(consoleTheme).toHaveAttribute('data-theme', 'light');
  } finally {
    await context.close();
  }
});
