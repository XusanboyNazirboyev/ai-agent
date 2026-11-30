import { expect, test } from '@playwright/test';
import { fixtures, newHandover, newSession } from './helpers';

test('operator completes see → take over → reply → return in the browser', async ({
  browser,
}) => {
  const f = fixtures();
  const handover = newHandover(f.a.tenantId, `Flow ${Date.now()}`);
  const { page, context } = await newSession(browser, f.a.operators.op1.email);

  const item = page
    .getByTestId('conversation-item')
    .filter({ hasText: handover.contactName });
  await expect(item).toBeVisible();
  await item.click();
  const state = page.getByTestId('state');
  await expect(state).toHaveAttribute('data-state', 'WAITING_OPERATOR');
  await expect(page.getByTestId('timeline')).toContainText('New customer');
  await expect(
    page.getByRole('group', { name: 'Conversation actions' }),
  ).toContainText('Take over');
  await expect(page.getByTestId('take-over')).not.toHaveAttribute(
    'aria-checked',
  );

  await page.getByRole('button', { name: 'Take over' }).click();
  await expect(state).toHaveAttribute('data-state', 'OPERATOR_ACTIVE');
  await expect(page.getByRole('radio', { name: 'Operator' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await page.getByTestId('reply-input').fill('Hello, how can I help?');
  await page.getByTestId('send-reply').click();
  await expect(page.getByTestId('timeline')).toContainText(
    'Hello, how can I help?',
  );
  await expect(page.getByTestId('reply-input')).toHaveValue('');

  // Notes are a closed accordion row until someone has written one; its
  // summary already says there are none.
  const notesRow = page
    .locator('summary')
    .filter({ hasText: 'Internal notes' });
  await expect(notesRow).toContainText('No notes');
  await notesRow.click();
  await page
    .getByRole('textbox', { name: /Internal note/u })
    .fill('Customer prefers evenings');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByTestId('notes')).toContainText(
    'Customer prefers evenings',
  );

  await page.getByRole('tab', { name: 'All' }).click();
  await expect(
    page
      .getByTestId('conversation-item')
      .filter({ hasText: handover.contactName }),
  ).toHaveCount(1);

  await page
    .getByTestId('conversation-item')
    .filter({ hasText: handover.contactName })
    .click();
  await page.getByTestId('return-to-bot').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByTestId('confirm-accept').click();
  await expect(state).toHaveAttribute('data-state', 'BOT_ACTIVE');
  await context.close();
});

test('closing a conversation moves it to the closed view', async ({
  browser,
}) => {
  const f = fixtures();
  const handover = newHandover(f.a.tenantId, `Close ${Date.now()}`);
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  await page
    .getByTestId('conversation-item')
    .filter({ hasText: handover.contactName })
    .click();
  await page.getByTestId('take-over').click();
  await page.getByTestId('close').click();
  // Cancelling (button or Escape) changes nothing; only the confirmation closes.
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByTestId('close').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByTestId('state')).toHaveAttribute(
    'data-state',
    'OPERATOR_ACTIVE',
  );
  await page.getByTestId('close').click();
  await page.getByTestId('confirm-accept').click();
  await expect(page.getByTestId('state')).toHaveAttribute(
    'data-state',
    'CLOSED',
  );
  await page.getByRole('tab', { name: 'Closed' }).click();
  await expect(
    page
      .getByTestId('conversation-item')
      .filter({ hasText: handover.contactName }),
  ).toBeVisible();
  await context.close();
});

test('changes the lead status and searches by contact name and message text', async ({
  browser,
}) => {
  const f = fixtures();
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  const first = f.a.conversations[0];
  await page.getByRole('tab', { name: 'All' }).click();
  // Find the seeded conversation deterministically via search instead of
  // scanning the first page of the All list (leftover rows push it off-page).
  await page
    .getByLabel('Search name, phone or message')
    .fill(first.contactName);
  await expect(
    page
      .getByTestId('conversation-item')
      .filter({ hasText: first.contactName }),
  ).toHaveCount(1);
  await page
    .getByTestId('conversation-item')
    .filter({ hasText: first.contactName })
    .click();
  await expect(page.getByTestId('conversation-view')).toContainText('Hot');
  await page.getByLabel('Lead status').selectOption('IN_PROGRESS');
  await expect(page.getByLabel('Lead status')).toHaveValue('IN_PROGRESS');
  await page.reload();
  await expect(page.getByLabel('Lead status')).toHaveValue('IN_PROGRESS');

  await page.getByLabel('Search name, phone or message').fill('need a person');
  await expect(page.getByTestId('conversation-item')).toHaveCount(1);
  await expect(page.getByTestId('conversation-item')).toContainText('Bob');
  await page
    .getByLabel('Search name, phone or message')
    .fill(first.contactName);
  await expect(page.getByTestId('conversation-item')).toHaveCount(1);
  await context.close();
});

test('shows the SLA banner for an overdue handover', async ({ browser }) => {
  const f = fixtures();
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  await expect(page.getByTestId('sla-banner')).toContainText(
    'past the response deadline',
  );
  await context.close();
});

test('a quick reply is inserted into the composer', async ({ browser }) => {
  const f = fixtures();
  const handover = newHandover(f.a.tenantId, `Canned ${Date.now()}`);
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  await page
    .getByTestId('conversation-item')
    .filter({ hasText: handover.contactName })
    .click();
  await page.getByTestId('take-over').click();
  await page.getByLabel('Quick replies').selectOption('builtin:thanks');
  await expect(page.getByTestId('reply-input')).toHaveValue(
    'Thank you for your patience.',
  );
  await context.close();
});
