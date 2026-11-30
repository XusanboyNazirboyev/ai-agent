import { expect, test } from '@playwright/test';
import { fixtures, newSession } from './helpers';

test('wide workspace navigation can collapse and the page keeps its context', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.admin.email,
    { viewport: { width: 1440, height: 960 } },
  );
  try {
    await page.goto('/agent/test');
    const header = page.getByRole('banner');
    await expect(
      header.getByRole('heading', { name: 'AI agent' }),
    ).toBeVisible();
    await expect(header.getByText('Test', { exact: true })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const workspace = nav.getByRole('group', { name: 'Workspace' });
    const agent = workspace.getByRole('link', { name: 'AI agent' });
    await expect(agent).toHaveAttribute('aria-current', 'page');
    await expect(
      nav.getByRole('group', { name: 'Administration' }),
    ).toContainText('Settings');
    expect((await nav.boundingBox())!.width).toBeGreaterThan(180);

    await nav.getByRole('button', { name: 'Collapse navigation' }).click();
    expect((await nav.boundingBox())!.width).toBeLessThanOrEqual(76);
    await expect(agent).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('button', { name: 'Expand navigation' }).click();
    expect((await nav.boundingBox())!.width).toBeGreaterThan(180);

    await page.setViewportSize({ width: 1195, height: 760 });
    expect((await nav.boundingBox())!.width).toBeLessThanOrEqual(76);
    await expect(agent).toBeVisible();

    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByLabel('Language').selectOption('uz-Latn');
    await page.goto('/leads');
    const title = header.getByRole('heading', { name: 'CRM' });
    await expect(title).toBeVisible();
    expect(
      await title.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  } finally {
    await context.close();
  }
});
