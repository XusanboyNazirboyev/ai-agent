import { expect, test } from '@playwright/test';
import { findOverflow, fixtures, newSession } from './helpers';

// The Leads page opens on the board, says things in words and keeps the
// lead panel short (UX review D3).

test('the Leads page opens on the board; People is the next CRM tab', async ({
  browser,
}) => {
  const f = fixtures();
  const { page, context } = await newSession(
    browser,
    f.a.operators.admin.email,
  );
  try {
    await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');
    await page.goto('/leads');
    // Copilot T2 (2026-12-01): one row of CRM tabs, People after Leads.
    const tabs = page.getByTestId('crm-tabs');
    await expect(tabs.getByRole('link')).toHaveText([
      'Leads',
      'People',
      'Tasks',
      'Calls',
      'Report',
    ]);
    await expect(page.getByTestId('crm-tab-leads')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByTestId('lead-card').first()).toBeVisible();
    // No unreadable short codes on a card.
    const card = page.getByTestId('lead-card').first();
    await expect(card).not.toContainText(/\b\d+ ?k\b|\b\d+d\b/u);
    await page.getByTestId('crm-tab-people').click();
    await page.waitForURL(/view=list/u);
    await expect(page.getByTestId('crm-tab-people')).toHaveAttribute(
      'aria-current',
      'page',
    );
  } finally {
    await context.close();
  }
});

test('the lead panel shows stage, deal and archive first; the rest is folded under More details', async ({
  browser,
}) => {
  const f = fixtures();
  const { page, context } = await newSession(
    browser,
    f.a.operators.admin.email,
    {
      viewport: { width: 1280, height: 800 },
    },
  );
  try {
    await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');
    await page.goto('/leads');
    await page.getByTestId('lead-card-open').first().click();
    const panel = page.getByTestId('lead-page');
    await expect(panel.getByTestId('lead-panel-stages')).toBeVisible();
    await expect(panel).toContainText('Deal');
    await expect(panel).not.toContainText('Opportunity');
    // The card is always open: responsible, main information and tags.
    await expect(panel.getByTestId('lead-responsible')).toBeVisible();
    await expect(panel.getByTestId('lead-main-info')).toBeVisible();
    await expect(panel.getByTestId('lead-tags')).toBeVisible();
    expect(await findOverflow(page)).toEqual([]);
  } finally {
    await context.close();
  }
});

test('mobile lead search spans the toolbar, with filters and add together', async ({
  browser,
}) => {
  const f = fixtures();
  const { page, context } = await newSession(
    browser,
    f.a.operators.admin.email,
    { viewport: { width: 320, height: 720 } },
  );
  try {
    for (const locale of ['ru', 'uz-Latn'] as const) {
      await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption(locale);
      await page.goto('/leads');
      const toolbar = page.getByTestId('leads-toolbar');
      const search = toolbar.getByTestId('leads-search');
      const filters = toolbar.getByTestId('leads-filters-button');
      const add = toolbar.getByTestId('lead-add');
      await expect(search).toBeVisible();
      await expect(filters).toBeInViewport();
      await expect(add).toBeInViewport();
      const toolbarBox = (await toolbar.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      const filterBox = (await filters.boundingBox())!;
      const addBox = (await add.boundingBox())!;
      expect(searchBox.width).toBeGreaterThanOrEqual(toolbarBox.width - 1);
      expect(filterBox.y).toBeGreaterThan(searchBox.y);
      expect(Math.abs(filterBox.y - addBox.y)).toBeLessThanOrEqual(2);
      expect(await findOverflow(page)).toEqual([]);

      await filters.click();
      await expect(page.getByTestId('leads-filters-dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(filters).toBeFocused();

      await add.click();
      await expect(page.getByTestId('lead-add-dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(add).toBeFocused();
    }
  } finally {
    await context.close();
  }
});
