import { expect, test } from '@playwright/test';
import { fixtures, login, newSession } from './helpers';

// Owner 2026-12-01: one browser holds one sign-in. Signing in as someone
// else in a second tab must not leave the first tab showing the old
// person's menus while the server already acts as the new one.
test('a sign-in in another tab moves this tab to the new person', async ({
  browser,
}) => {
  const f = fixtures();
  const { page: ownerTab, context } = await newSession(
    browser,
    f.a.operators.admin.email,
  );
  try {
    const before = await ownerTab.getByTestId('operator').textContent();
    const otherTab = await context.newPage();
    await login(otherTab, f.a.operators.op1.email, f.password);
    const now = await otherTab.getByTestId('operator').textContent();
    expect(now).not.toBe(before);
    // The first tab reloads by itself and shows the same person.
    await expect(ownerTab.getByTestId('operator')).toHaveText(now!, {
      timeout: 10_000,
    });
  } finally {
    await context.close();
  }
});
