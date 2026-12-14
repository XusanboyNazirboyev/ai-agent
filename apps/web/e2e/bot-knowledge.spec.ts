import { expect, test } from '@playwright/test';
import { findOverflow, fixtures, newSession } from './helpers';

test.describe('Assistant page', () => {
  test('an admin switches the assistant; On waits for the setup; an operator can only look', async ({
    browser,
  }) => {
    const f = fixtures();
    const admin = await newSession(browser, f.a.operators.admin.email);
    await admin.page.goto('/agent');
    const current = admin.page.getByTestId('bot-current');
    await expect(current).toHaveAttribute('data-mode', 'OFF');
    // The setup list loads after the page and pushes it down: wait for it, or a
    // forced click lands on whatever moved under the old spot (CI 2026-11-23).
    await expect(admin.page.getByTestId('bot-setup')).toBeVisible();

    // The first click can land before hydration on a slow CI runner (it was
    // lost once in CI on 2026-11-17): retry it until the state changes.
    await expect(async () => {
      await admin.page.getByTestId('bot-mode-SHADOW').click({ force: true });
      await expect(current).toHaveAttribute('data-mode', 'SHADOW', {
        timeout: 2_000,
      });
    }).toPass({ timeout: 15_000 });

    // "On" asks first; cancelling changes nothing.
    await admin.page.getByTestId('bot-mode-LIVE').click({ force: true });
    await expect(admin.page.getByRole('dialog')).toBeVisible();
    await admin.page.getByTestId('confirm-cancel').click();
    await expect(current).toHaveAttribute('data-mode', 'SHADOW');

    // ADR 086: no real catalog and no business phone, so "On" is refused and
    // the page says what is missing.
    await expect(admin.page.getByTestId('bot-setup-CATALOG')).toBeVisible();
    await expect(admin.page.getByTestId('bot-setup-PROFILE')).toBeVisible();
    await admin.page.getByTestId('bot-mode-LIVE').click({ force: true });
    await admin.page.getByTestId('confirm-accept').click();
    await expect(admin.page.getByTestId('bot-error')).toBeVisible();
    await expect(current).toHaveAttribute('data-mode', 'SHADOW');

    // The profile item leads to the Rules tab; filling the phone there clears
    // it, and the catalog stays missing.
    await admin.page.getByTestId('bot-setup-PROFILE').getByRole('link').click();
    await admin.page.waitForURL(/\/agent\/rules$/u);
    await admin.page.getByTestId('profile-phone').fill('+998 90 123 45 67');
    await admin.page.getByTestId('profile-save').click();
    await expect(admin.page.getByTestId('profile-error')).toHaveCount(0);
    await admin.page.getByTestId('agent-tab-dashboard').click();
    await admin.page.waitForURL(/\/agent$/u);
    await expect(admin.page.getByTestId('bot-setup-PROFILE')).toHaveCount(0);
    await expect(admin.page.getByTestId('bot-setup-CATALOG')).toBeVisible();

    // An operator sees the state but every choice is disabled.
    const operator = await newSession(browser, f.a.operators.op1.email);
    await operator.page.goto('/agent');
    await expect(operator.page.getByTestId('bot-current')).toHaveAttribute(
      'data-mode',
      'SHADOW',
    );
    await expect(operator.page.getByTestId('bot-mode-OFF')).toBeDisabled();
    await expect(operator.page.getByTestId('bot-mode-SHADOW')).toBeDisabled();
    await operator.context.close();

    await admin.page.getByTestId('bot-mode-OFF').click({ force: true });
    await expect(current).toHaveAttribute('data-mode', 'OFF');
    await admin.context.close();
  });
});

test.describe('Knowledge page', () => {
  test('an admin adds, edits, searches and deletes a question; an operator can read only', async ({
    browser,
  }) => {
    const f = fixtures();
    const stamp = Date.now();
    const question = `How long is the course ${stamp}?`;
    const admin = await newSession(browser, f.a.operators.admin.email);
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('faq-add').click();
    await admin.page.getByTestId('faq-question').fill(question);
    await admin.page.getByTestId('faq-answer').fill('Three months.');
    // Saving is blocked until the provider notice is acknowledged.
    await expect(admin.page.getByTestId('faq-save')).toBeDisabled();
    await admin.page.getByTestId('faq-consent').check();
    await admin.page.getByTestId('faq-save').click();
    const item = admin.page
      .getByTestId('faq-item')
      .filter({ hasText: question });
    await expect(item).toContainText('Three months.');

    await item.getByTestId('faq-edit').click();
    await expect(admin.page.getByTestId('faq-answer')).toHaveValue(
      'Three months.',
    );
    await admin.page.getByTestId('faq-answer').fill('Four months.');
    await admin.page.getByTestId('faq-consent').check();
    await admin.page.getByTestId('faq-save').click();
    await expect(item).toContainText('Four months.');

    await admin.page
      .getByLabel('Search questions')
      .fill('no-such-text-anywhere');
    await expect(item).toHaveCount(0);
    await admin.page.getByLabel('Search questions').fill(String(stamp));
    await expect(item).toHaveCount(1);

    const operator = await newSession(browser, f.a.operators.op1.email);
    await operator.page.goto('/agent/knowledge');
    await expect(
      operator.page.getByTestId('faq-item').filter({ hasText: question }),
    ).toBeVisible();
    await expect(operator.page.getByTestId('faq-add')).toHaveCount(0);
    await expect(operator.page.getByTestId('faq-delete')).toHaveCount(0);
    await operator.context.close();

    // Another tenant never sees it.
    const other = await newSession(browser, f.b.operators.op1.email);
    await other.page.goto('/agent/knowledge');
    await expect(other.page.getByTestId('faq-count')).toBeVisible();
    await expect(
      other.page.getByTestId('faq-item').filter({ hasText: question }),
    ).toHaveCount(0);
    await other.context.close();

    await item.getByTestId('faq-delete').click();
    await admin.page.getByTestId('confirm-accept').click();
    await expect(item).toHaveCount(0);
    await admin.context.close();
  });

  test('the form fits a 320px screen', async ({ browser }) => {
    const f = fixtures();
    const admin = await newSession(browser, f.a.operators.admin.email, {
      viewport: { width: 320, height: 640 },
    });
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('faq-add').click();
    await expect(admin.page.getByTestId('faq-dialog')).toBeVisible();
    await admin.page.getByTestId('faq-question').fill('Ж'.repeat(150));
    expect(await findOverflow(admin.page)).toEqual([]);
    await admin.context.close();
  });
});

test.describe('FAQ file import', () => {
  test('a CSV file is imported, a second upload updates instead of duplicating, bad rows are reported', async ({
    browser,
  }) => {
    const f = fixtures();
    const stamp = Date.now();
    const q1 = `Import one ${stamp}?`;
    const q2 = `Import two ${stamp}?`;
    const csv = (answer: string): Buffer =>
      Buffer.from(
        `question,answer,language\n"${q1}","${answer}",en\n"${q2}","Second, with a comma.",ru\nx,too short question,\n`,
      );
    const admin = await newSession(browser, f.a.operators.admin.email);
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('faq-import').click();
    await admin.page.getByTestId('faq-import-file').setInputFiles({
      name: 'faq.csv',
      mimeType: 'text/csv',
      buffer: csv('First answer.'),
    });
    await expect(admin.page.getByTestId('faq-import-summary')).toContainText(
      '2 questions are ready to import',
    );
    await expect(admin.page.getByTestId('faq-import-summary')).toContainText(
      'Row 3',
    );
    await expect(admin.page.getByTestId('faq-import-start')).toBeDisabled();
    await admin.page.getByTestId('faq-import-consent').check();
    await admin.page.getByTestId('faq-import-start').click();
    await expect(admin.page.getByTestId('faq-import-result')).toContainText(
      '2 new, 0 updated',
    );

    await admin.page.getByTestId('faq-import-file').setInputFiles({
      name: 'faq.csv',
      mimeType: 'text/csv',
      buffer: csv('Changed answer.'),
    });
    await admin.page.getByTestId('faq-import-consent').check();
    await admin.page.getByTestId('faq-import-start').click();
    await expect(admin.page.getByTestId('faq-import-result')).toContainText(
      '0 new, 2 updated',
    );
    await admin.page.getByTestId('faq-import-close').click();
    const items = admin.page
      .getByTestId('faq-item')
      .filter({ hasText: String(stamp) });
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText(
      /Changed answer\.|Second, with a comma\./u,
    );
    // Clean up so the shared tenant keeps its size.
    await admin.page.getByTestId('faq-select-all').check();
    await expect(admin.page.getByTestId('faq-selected')).toBeVisible();
    await admin.page.getByTestId('faq-select-all').uncheck();
    await expect(admin.page.getByTestId('faq-selected')).toHaveCount(0);
    for (let i = 0; i < 2; i += 1) {
      await items.nth(i).getByTestId('faq-select').check();
    }
    await expect(admin.page.getByTestId('faq-selected')).toContainText('2');
    await admin.page.getByTestId('faq-bulk-delete').click();
    // Only the open dialog: the single-delete one stays in the page, closed.
    await admin.page.getByRole('dialog').getByTestId('confirm-accept').click();
    await expect(items).toHaveCount(0);
    await admin.context.close();
  });

  test('the import dialog fits a 320px screen', async ({ browser }) => {
    const f = fixtures();
    const admin = await newSession(browser, f.a.operators.admin.email, {
      viewport: { width: 320, height: 640 },
    });
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('faq-import').click();
    await admin.page.getByTestId('faq-import-file').setInputFiles({
      name: 'bad.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('foo,bar\n1,2\n'),
    });
    await expect(admin.page.getByTestId('faq-import-summary')).toBeVisible();
    expect(await findOverflow(admin.page)).toEqual([]);
    await admin.context.close();
  });
});

test.describe('Knowledge documents', () => {
  test('a text file is uploaded, replaced by title, listed with passages and withdrawn', async ({
    browser,
  }) => {
    const f = fixtures();
    const title = `Refund policy ${Date.now()}`;
    const long = `Refunds are possible within 14 days. ${'Details of the policy. '.repeat(70)}`;
    const admin = await newSession(browser, f.a.operators.admin.email);
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('knowledge-tab-documents').click();
    await admin.page.getByTestId('document-upload').click();
    await admin.page.getByTestId('document-file').setInputFiles({
      name: `${title}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(long),
    });
    await expect(admin.page.getByTestId('document-title')).toHaveValue(title);
    await expect(admin.page.getByTestId('document-save')).toBeDisabled();
    await admin.page.getByTestId('document-consent').check();
    await admin.page.getByTestId('document-save').click();
    const item = admin.page
      .getByTestId('document-item')
      .filter({ hasText: title });
    await expect(item).toContainText('Refunds are possible');
    await expect(item).toContainText(/\d+ passages/u);

    // Same title again replaces it: still one document, now one passage.
    await admin.page.getByTestId('document-upload').click();
    await admin.page.getByTestId('document-title').fill(title);
    await admin.page.getByTestId('document-text').fill('Short new text.');
    await admin.page.getByTestId('document-consent').check();
    await admin.page.getByTestId('document-save').click();
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Short new text.');
    await expect(item).toContainText('1 passage');

    const operator = await newSession(browser, f.a.operators.op1.email);
    await operator.page.goto('/agent/knowledge');
    await operator.page.getByTestId('knowledge-tab-documents').click();
    await expect(
      operator.page.getByTestId('document-item').filter({ hasText: title }),
    ).toBeVisible();
    await expect(operator.page.getByTestId('document-upload')).toHaveCount(0);
    await operator.context.close();

    await item.getByTestId('document-delete').click();
    await admin.page.getByTestId('confirm-accept').click();
    await expect(item).toHaveCount(0);
    await admin.context.close();
  });

  test('a document is opened prefilled, edited and saved under a new title', async ({
    browser,
  }) => {
    const f = fixtures();
    const stamp = Date.now();
    const title = `Edit me ${stamp}`;
    const renamed = `Edited ${stamp}`;
    const admin = await newSession(browser, f.a.operators.admin.email);
    const { page } = admin;
    await page.goto('/agent/knowledge');
    await page.getByTestId('knowledge-tab-documents').click();
    await page.getByTestId('document-upload').click();
    await page.getByTestId('document-title').fill(title);
    await page.getByTestId('document-text').fill('First text.');
    await page.getByTestId('document-consent').check();
    await page.getByTestId('document-save').click();
    const item = page.getByTestId('document-item').filter({ hasText: title });
    await expect(item).toHaveCount(1);

    await item.getByTestId('document-edit').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('document-title')).toHaveValue(title);
    await expect(dialog.getByTestId('document-text')).toHaveValue(
      'First text.',
    );
    await dialog.getByTestId('document-title').fill(renamed);
    await dialog.getByTestId('document-text').fill('Second text.');
    await dialog.getByTestId('document-consent').check();
    await dialog.getByTestId('document-save').click();
    const edited = page
      .getByTestId('document-item')
      .filter({ hasText: renamed });
    await expect(edited).toContainText('Second text.');
    await expect(item).toHaveCount(0);

    await edited.getByTestId('document-delete').click();
    await page.getByRole('dialog').getByTestId('confirm-accept').click();
    await expect(edited).toHaveCount(0);
    await admin.context.close();
  });

  test('the upload form fits a 320px screen', async ({ browser }) => {
    const f = fixtures();
    const admin = await newSession(browser, f.a.operators.admin.email, {
      viewport: { width: 320, height: 640 },
    });
    await admin.page.goto('/agent/knowledge');
    await admin.page.getByTestId('knowledge-tab-documents').click();
    await admin.page.getByTestId('document-upload').click();
    await admin.page.getByTestId('document-title').fill('Ж'.repeat(120));
    expect(await findOverflow(admin.page)).toEqual([]);
    await admin.context.close();
  });
});

test('the language switcher keeps icon, label and chevron apart', async ({
  browser,
}) => {
  const f = fixtures();
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  await page.getByLabel('Language', { exact: true }).selectOption('uz-Latn');
  const row = page.locator('header span:has(> select)').first();
  // The select's box reaches under the icon and the chevron so a click there
  // opens it (owner report 2026-11-16); its text area, inside the padding,
  // is what must stay clear of them.
  const boxes = await row.evaluate((element) => {
    const rect = (node: Element): { l: number; r: number } => {
      const box = node.getBoundingClientRect();
      if (node.tagName !== 'SELECT') return { l: box.left, r: box.right };
      const style = getComputedStyle(node);
      return {
        l: box.left + parseFloat(style.paddingLeft),
        r: box.right - parseFloat(style.paddingRight),
      };
    };
    return Array.from(element.children).map(rect);
  });
  expect(boxes).toHaveLength(3);
  for (let i = 1; i < boxes.length; i += 1)
    expect(boxes[i].l).toBeGreaterThanOrEqual(boxes[i - 1].r - 0.5);
  await context.close();
});
