import { expect, test } from '@playwright/test';
import { fixtures, newSession } from './helpers';

test('measures CRM navigation time to the first visible lead column', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.op1.email,
    { viewport: { width: 1440, height: 900 } },
  );
  await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('en');

  const durations: number[] = [];
  for (let run = 1; run <= 5; run += 1) {
    await page.goto('/today');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Today' }),
    ).toBeVisible();

    const rail = page.getByRole('navigation', { name: 'Main navigation' });
    const started = Date.now();
    await rail.getByRole('link', { name: 'CRM' }).click();
    await expect(page.getByTestId('lead-column-NEW')).toBeVisible();
    durations.push(Date.now() - started);
  }

  const ordered = [...durations].sort((a, b) => a - b);
  const median = ordered[Math.floor(ordered.length / 2)]!;
  const worst = ordered[ordered.length - 1]!;
  console.log(
    `leads navigation ms (5 runs): ${durations.join(', ')}; median=${median}; worst=${worst}`,
  );

  expect(durations).toHaveLength(5);
  await context.close();
});
