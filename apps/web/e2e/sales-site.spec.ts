import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { findOverflow } from './helpers';

const SCRATCH = process.env.SITE_SHOTS;

for (const [width, language, colorScheme] of [
  [320, 'uz-Latn', 'light'],
  [1280, 'en', 'light'],
  [390, 'ru', 'dark'],
] as const) {
  test(`the sales page at ${width}px in ${language}: navigation, product previews and contact`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      reducedMotion: 'reduce',
      colorScheme,
    });
    const page = await context.newPage();
    try {
      await page.goto('/');
      await page.getByRole('combobox').selectOption(language);
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        language === 'uz-Latn' ? 'uz' : language,
      );
      await expect(page.getByTestId('site-cta')).toHaveAttribute(
        'href',
        '/signup',
      );
      const preview = page.getByTestId('site-leads-preview');
      await expect(preview).toBeVisible();
      await expect
        .poll(() =>
          preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
        )
        .toBe(1140);
      await expect(page.getByTestId('site-handoff-preview')).toBeVisible();
      const pilots = page.getByTestId('site-clients');
      const pilotCards = pilots.getByRole('listitem');
      await expect(pilotCards).toHaveCount(6);
      await expect(pilots.getByRole('button')).toHaveCount(0);
      for (const card of await pilotCards.all()) {
        await expect(card).toBeVisible();
      }
      await expect(page.locator('#faq h3')).toHaveCount(4);
      expect(await findOverflow(page)).toEqual([]);
      // The CI runner's fonts are wider (the demo logo spilled there at
      // 320px only); letter spacing stands in for them, as in layout.spec.ts.
      await page.evaluate(() => {
        document.documentElement.style.letterSpacing = '0.07em';
      });
      expect(await findOverflow(page)).toEqual([]);
      await page.evaluate(() => {
        document.documentElement.style.letterSpacing = '';
      });
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        result.violations.map(
          (v) =>
            `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
        ),
      ).toEqual([]);
      if (SCRATCH)
        await page.screenshot({
          path: `${SCRATCH}/site-${width}.png`,
          fullPage: true,
        });

      await page.getByTestId('site-workflow-link').click();
      await expect(page).toHaveURL(/#workflow$/u);
      await expect(
        page.locator('#workflow').getByTestId('site-handoff-preview'),
      ).toBeInViewport();
      for (const target of ['product', 'pricing', 'faq']) {
        await page.locator(`header a[href="#${target}"]`).click();
        await expect(page).toHaveURL(new RegExp(`#${target}$`, 'u'));
      }
      const question = page.locator('#faq details').first();
      await question.locator('summary').click();
      await expect(question.locator('p')).toBeVisible();
      await page.getByTestId('site-enterprise-contact').click();
      await expect(page).toHaveURL(/#contact$/u);

      await page.getByTestId('site-contact-name').fill('E2E Visitor');
      await page
        .getByTestId('site-contact-phone')
        .fill(`+998 90 ${String(Date.now()).slice(-7)}`);
      await page.getByTestId('site-contact-submit').click();
      await expect(page.getByTestId('site-contact-done')).toBeVisible();
    } finally {
      await context.close();
    }
  });
}

test('a visitor can override the system theme and keep the choice after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('combobox').selectOption('en');
  const html = page.locator('html');
  const toggle = page.getByTestId('theme-toggle');
  await expect(toggle).toHaveAccessibleName('Light theme');
  await toggle.click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await toggle.click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await findOverflow(page)).toEqual([]);
});

test('pilot rows cover the viewport, move in opposite directions and stop under the pointer', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');

  const pilots = page.getByTestId('site-clients');
  const tracks = pilots.getByTestId('site-client-track');
  await expect(pilots.getByRole('listitem')).toHaveCount(6);
  await expect(tracks).toHaveCount(2);
  await expect(tracks.first()).toHaveCSS('animation-direction', 'normal');
  await expect(tracks.last()).toHaveCSS('animation-direction', 'reverse');

  for (const track of await tracks.all()) {
    const coversWindow = await track.evaluate((element) => {
      // Both sides as fractional boxes; clientWidth rounds to whole pixels.
      const windowWidth = element.parentElement!.getBoundingClientRect().width;
      return [...element.children].every(
        (copy) => copy.getBoundingClientRect().width >= windowWidth - 1,
      );
    });
    expect(coversWindow).toBe(true);
  }

  const before = await tracks
    .first()
    .evaluate((element) => getComputedStyle(element).transform);
  await expect
    .poll(() =>
      tracks.first().evaluate((element) => getComputedStyle(element).transform),
    )
    .not.toBe(before);
  // Resting the pointer on an agency stops both rows; leaving starts them.
  // force: a moving card never counts as stable for Playwright.
  await pilots.getByRole('listitem').first().hover({ force: true });
  await expect(tracks.first()).toHaveCSS('animation-play-state', 'paused');
  await expect(tracks.last()).toHaveCSS('animation-play-state', 'paused');
  await page.mouse.move(0, 0);
  await expect(tracks.first()).toHaveCSS('animation-play-state', 'running');
  await expect(tracks.last()).toHaveCSS('animation-play-state', 'running');
  // Each agency shows the logo it supplied.
  await expect(
    pilots.locator('img[src="/clients/sm-travel.jpg"]').first(),
  ).toBeVisible();

  if (SCRATCH) await pilots.screenshot({ path: `${SCRATCH}/pilots.png` });

  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth === window.innerWidth,
    ),
  ).toBe(true);
});
