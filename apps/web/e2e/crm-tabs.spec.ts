import { expect, test } from '@playwright/test';
import { fixtures, newSession } from './helpers';

test('CRM sections share one accessible row with the existing routes', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.op1.email,
    { viewport: { width: 1440, height: 900 } },
  );
  await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');
  await page.goto('/leads');

  const nav = page.getByTestId('crm-tabs');
  const links = nav.getByRole('link');
  await expect(links).toHaveText(['Leads', 'People', 'Tasks']);
  await expect(links.nth(0)).toHaveAttribute('href', '/leads');
  await expect(links.nth(1)).toHaveAttribute('href', '/leads?view=list');
  await expect(links.nth(2)).toHaveAttribute('href', '/tasks');
  await expect(links.nth(0)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('tablist')).toHaveCount(0);

  await links.nth(0).focus();
  await page.keyboard.press('Tab');
  await expect(links.nth(1)).toBeFocused();
  await links.nth(1).click();
  await expect(page).toHaveURL(/\/leads\?view=list$/u);
  await expect(links.nth(1)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('people-tab-list')).toBeVisible();
  await context.close();
});

test('owner-only CRM sections remain visible to admins', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.admin.email,
  );
  await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');
  await page.goto('/leads');

  await expect(page.getByTestId('crm-tabs').getByRole('link')).toHaveText([
    'Leads',
    'People',
    'Tasks',
    'Calls',
    'Report',
  ]);
  await context.close();
});

test('shared small text is 15px on Today, Inbox and CRM', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.op1.email,
    { viewport: { width: 1440, height: 900 } },
  );
  await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');

  await page.goto('/today');
  const todayText = page
    .getByTestId('today-waiting')
    .locator('.text-sm')
    .first();
  await expect(todayText).toBeVisible();
  await expect(todayText).toHaveCSS('font-size', '15px');

  await page.goto('/inbox');
  const inboxText = page.locator('#app-main .text-sm').first();
  await expect(inboxText).toBeVisible();
  await expect(inboxText).toHaveCSS('font-size', '15px');

  await page.goto('/leads');
  await expect(page.getByTestId('lead-column-NEW')).toBeVisible();
  await expect(page.getByTestId('crm-tab-leads')).toHaveCSS(
    'font-size',
    '15px',
  );
  await context.close();
});
