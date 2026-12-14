import { expect, test } from '@playwright/test';
import { findOverflow, fixtures, newHandover, newSession } from './helpers';

/**
 * Layout gate: no page may overflow horizontally or let content spill out of
 * its box, at any common width, in any language (Russian and Uzbek labels are
 * the longest). Intentional truncation (text-overflow: ellipsis) and
 * scroll containers are allowed; anything else that spills is a defect.
 */
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
  { width: 700, height: 900 },
  { width: 768, height: 900 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];
const LANGUAGES = ['en', 'ru', 'uz-Latn'] as const;

test('the overflow check itself reports a real overflow (sensitivity check)', async ({
  page,
}) => {
  await page.goto('/login');
  await page.evaluate(() => {
    // Set through the CSSOM: the page's CSP refuses inline style attributes.
    const wide = document.createElement('div');
    wide.textContent = 'wide';
    wide.style.width = '3000px';
    wide.style.height = '10px';
    document.body.append(wide);
  });
  expect((await findOverflow(page)).length).toBeGreaterThan(0);
});

test('hidden text far down a scrolling list never makes the page scroll', async ({
  browser,
}) => {
  const f = fixtures();
  newHandover(f.a.tenantId, `Scroll ${Date.now()}`);
  const { page, context } = await newSession(browser, f.a.operators.op1.email, {
    viewport: { width: 375, height: 640 },
  });
  try {
    const row = page.getByTestId('conversation-item').first();
    await expect(row).toBeVisible();
    // Rows below the fold carry screen-reader text ("Assistant:", "Operator:").
    await row.evaluate((element) => {
      const tall = document.createElement('li');
      // CSSOM, not an inline style attribute: the page's CSP refuses those.
      tall.style.height = '3000px';
      const hidden = document.createElement('span');
      hidden.className = 'sr-only';
      hidden.textContent = 'hidden';
      const last = document.createElement('li');
      // Indented like a real row: a box left of x=0 adds no scroll area.
      last.style.paddingLeft = '60px';
      last.append(hidden);
      element.closest('ul')!.append(tall, last);
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      ),
    ).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test.describe('no overflow in the signed-in pages', () => {
  // One long unbroken customer name for the whole spec (few rows are added
  // to the shared tenant, so other specs' list assumptions stay valid).
  let longName = '';
  test.beforeAll(() => {
    longName = newHandover(
      fixtures().a.tenantId,
      `Layout ${'Ж'.repeat(40)} ${Date.now()}`,
    ).contactName;
  });

  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: inbox, conversation, leads, settings in en, ru and uz`, async ({
      browser,
    }) => {
      const f = fixtures();
      const { page, context } = await newSession(
        browser,
        f.a.operators.op1.email,
        { viewport },
      );
      for (const language of LANGUAGES) {
        await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption(language);
        await expect(page.getByTestId('conversation-list')).toBeVisible();
        expect(await findOverflow(page), `inbox ${language}`).toEqual([]);

        await page
          .getByTestId('conversation-item')
          .filter({ hasText: longName.slice(0, 20) })
          .first()
          .click();
        await expect(page.getByTestId('conversation-view')).toBeVisible();
        expect(await findOverflow(page), `conversation ${language}`).toEqual(
          [],
        );

        await page.goto('/leads?view=funnel');
        await expect(page.getByTestId('lead-column-NEW')).toBeAttached();
        await expect(
          page.locator('[data-testid^="lead-column"] [role="status"]'),
        ).toHaveCount(0);
        expect(await findOverflow(page), `leads ${language}`).toEqual([]);

        for (const path of [
          '/leads?view=list',
          '/more',
          '/agent',
          '/agent/knowledge',
          '/settings/pipeline',
          '/settings/crm',
          '/settings/health',
          '/analytics',
        ]) {
          await page.goto(path);
          // An operator opening /analytics gets the "not allowed" notice (026),
          // not a region: wait for whichever page state belongs to the role.
          await expect(
            page
              .locator(
                path === '/analytics'
                  ? '#app-main [role="region"], #app-main [role="alert"]'
                  : '#app-main [role="region"]',
              )
              .first(),
          ).toBeVisible();
          expect(await findOverflow(page), `${path} ${language}`).toEqual([]);
        }

        await page.goto('/channels/telegram');
        await expect(page.getByTestId('channel-account').first()).toBeVisible();
        expect(await findOverflow(page), `channels ${language}`).toEqual([]);

        await page.goto('/settings');
        await expect(page.getByRole('radiogroup')).toBeVisible();
        expect(await findOverflow(page), `settings ${language}`).toEqual([]);

        await page.goto('/inbox');
        await expect(page.getByTestId('conversation-list')).toBeVisible();
      }
      await context.close();
    });
  }

  // Another machine's fonts are wider than this one's (the CI runner's Linux
  // fonts are). Adding letter spacing to everything stands in for them, so the
  // gate does not pass only because of the developer's fonts.
  for (const width of [375, 768, 1024, 1280] as const) {
    test(`${width}px with wider letters: inbox, conversation, leads`, async ({
      browser,
    }) => {
      const f = fixtures();
      const { page, context } = await newSession(
        browser,
        f.a.operators.op1.email,
        { viewport: { width, height: 900 } },
      );
      await page.getByLabel(/^(Language|Язык|Til)$/u).selectOption('ru');
      await page.evaluate(() => {
        document.documentElement.style.letterSpacing = '0.07em';
      });
      expect(await findOverflow(page), 'inbox').toEqual([]);
      await page
        .getByTestId('conversation-item')
        .filter({ hasText: longName.slice(0, 20) })
        .first()
        .click();
      await expect(page.getByTestId('conversation-view')).toBeVisible();
      expect(await findOverflow(page), 'conversation').toEqual([]);
      await page.goto('/leads?view=funnel');
      await expect(page.getByTestId('lead-column-NEW')).toBeAttached();
      await page.evaluate(() => {
        document.documentElement.style.letterSpacing = '0.07em';
      });
      expect(await findOverflow(page), 'leads').toEqual([]);
      await page.getByTestId('lead-card-open').first().click();
      await expect(page.getByTestId('lead-page')).toBeVisible();
      expect(await findOverflow(page), 'lead panel').toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight - window.innerHeight,
        ),
        'the lead page scrolls inside itself',
      ).toBeLessThanOrEqual(0);
      await context.close();
    });
  }

  test('login and the not-found page fit at the narrowest width', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3010',
      viewport: { width: 320, height: 640 },
    });
    const page = await context.newPage();
    for (const path of ['/login', '/no-such-page']) {
      await page.goto(path);
      for (const language of LANGUAGES) {
        await page.evaluate(
          (value) => localStorage.setItem('ac_locale', value),
          language,
        );
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute(
          'lang',
          language === 'uz-Latn' ? 'uz' : language,
        );
        expect(await findOverflow(page), `${path} ${language}`).toEqual([]);
      }
    }
    await context.close();
  });
});
