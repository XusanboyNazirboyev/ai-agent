import { expect, test } from '@playwright/test';
import { fixtures, newSession } from './helpers';

test('an operator confirms closing other sessions and keeps the current session', async ({
  browser,
}) => {
  const { a } = fixtures();
  const current = await newSession(browser, a.operators.op1.email, {
    viewport: { width: 320, height: 760 },
  });
  const other = await newSession(browser, a.operators.op1.email);
  try {
    const session = (await current.context.cookies()).find(
      (cookie) => cookie.name === 'ac_session',
    );
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe('Strict');
    const ttlSeconds = (session?.expires ?? 0) - Math.floor(Date.now() / 1000);
    expect(ttlSeconds).toBeGreaterThan(12 * 60 * 60 - 45);
    expect(ttlSeconds).toBeLessThanOrEqual(12 * 60 * 60);
    const denied = await current.context.request.post(
      '/api/v1/auth/sessions/revoke-others',
    );
    expect(denied.status()).toBe(403);

    await current.page.goto('/settings/security');
    const action = current.page.getByTestId('revoke-other-sessions');
    await action.click();
    const dialog = current.page.getByRole('dialog', {
      name: 'Sign out of other sessions',
    });
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('confirm-cancel').click();
    expect((await other.context.request.get('/api/v1/auth/me')).status()).toBe(
      200,
    );

    await action.click();
    await dialog.getByTestId('confirm-accept').click();
    await expect(
      current.page.getByText('Signed out of other sessions.'),
    ).toBeVisible();
    expect(
      (await current.context.request.get('/api/v1/auth/me')).status(),
    ).toBe(200);
    expect((await other.context.request.get('/api/v1/auth/me')).status()).toBe(
      401,
    );
  } finally {
    await Promise.all([current.context.close(), other.context.close()]);
  }
});
