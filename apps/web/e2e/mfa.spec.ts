import { createHmac } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fixtures, nextClientAddress } from './helpers';

/**
 * ADR 048 end to end: an operator turns on two-step sign-in from Settings →
 * Security and then needs a code to sign in; a console admin without a second
 * factor signs in and is offered one (owner 2026-12-01, PLATFORM_MFA_REQUIRED
 * off). Codes are computed here
 * from the secret the page shows (an independent RFC 6238 implementation).
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const character of text.toUpperCase()) {
    value = (value << 5) | ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** TOTP (SHA-1, 6 digits, 30 s) for the step `stepsAhead` after now. */
function codeAtStep(secret: string, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', base32Decode(secret))
    .update(message)
    .digest();
  const offset = hmac[hmac.length - 1]! & 15;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    (hmac[offset + 1]! << 16) |
    (hmac[offset + 2]! << 8) |
    hmac[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

function currentStep(): number {
  return Math.floor(Date.now() / 30_000);
}

/** TOTP (SHA-1, 6 digits, 30 s) for a step relative to now. */
function code(secret: string, stepsAhead = 0): string {
  return codeAtStep(secret, currentStep() + stepsAhead);
}

async function context(browser: Browser): Promise<Page> {
  const created = await browser.newContext({
    baseURL: 'http://127.0.0.1:3010',
    extraHTTPHeaders: { 'x-forwarded-for': nextClientAddress() },
  });
  return created.newPage();
}

test('an operator enrols, signs in with a code, then turns MFA off', async ({
  browser,
}) => {
  const f = fixtures();
  const email = f.a.operators.mfa.email;
  const page = await context(browser);
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(f.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/today/u);
  await page.goto('/inbox');

  await page.goto('/settings/security');
  await expect(page.getByTestId('mfa-state')).toContainText('is off');
  await page.getByTestId('mfa-start').click();
  const secret = await page.getByTestId('mfa-secret').inputValue();
  expect(secret).toMatch(/^[A-Z2-7]{32}$/u);
  await expect(page.getByTestId('mfa-uri')).toHaveValue(
    new RegExp(`^otpauth://totp/tezda:.+secret=${secret}&issuer=tezda$`, 'u'),
  );
  // Consume a prior step so the later login can use the current step without
  // depending on whether this browser run crosses a 30-second boundary.
  let enrollmentStep = currentStep() - 1;
  await page
    .getByTestId('mfa-enroll-code')
    .fill(codeAtStep(secret, enrollmentStep));
  await page.getByRole('button', { name: 'Turn on' }).click();
  const recovery = page.getByTestId('mfa-recovery');
  const enabledOnFirstCode = await recovery
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(
      () => true,
      () => false,
    );
  if (!enabledOnFirstCode) {
    // If the prior step expired between rendering the secret and submitting,
    // retry once with the current step.
    enrollmentStep = currentStep();
    await page
      .getByTestId('mfa-enroll-code')
      .fill(codeAtStep(secret, enrollmentStep));
    await page.getByRole('button', { name: 'Turn on' }).click();
  }
  await expect(recovery).toBeVisible();
  await expect(
    page.getByTestId('mfa-recovery-codes').locator('li'),
  ).toHaveCount(10);
  await page.getByTestId('mfa-recovery-done').click();
  await expect(page.getByTestId('mfa-state')).toContainText('is on');

  // A fresh browser: the password alone no longer opens a session.
  const other = await context(browser);
  await other.goto('/login');
  await other.getByLabel('Email').fill(email);
  await other.getByLabel('Password').fill(f.password);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByTestId('mfa-form')).toBeVisible();
  await other.goto('/inbox');
  await other.waitForURL(/\/login/u);

  await other.getByLabel('Email').fill(email);
  await other.getByLabel('Password').fill(f.password);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await other.getByTestId('mfa-code').fill('000000');
  await other.getByRole('button', { name: 'Verify' }).click();
  await expect(other.getByTestId('mfa-form').getByRole('alert')).toContainText(
    'not valid',
  );
  // A later step is valid after the enrollment code has been consumed.
  const loginStep = Math.max(currentStep(), enrollmentStep + 1);
  await other.getByTestId('mfa-code').fill(codeAtStep(secret, loginStep));
  await other.getByRole('button', { name: 'Verify' }).click();
  await other.waitForURL(/\/today/u);
  await other.goto('/inbox');

  // The original session can turn MFA off only with the current password and a
  // fresh authenticator code. A later password-only login must then succeed.
  await page.goto('/settings/security');
  // The login step may be the next step in the server's allowed TOTP window.
  // Use exactly its successor; max(currentStep(), loginStep + 1) can jump two
  // steps ahead and be rejected when the clocks have not crossed a boundary.
  const manageStep = loginStep + 1;
  await page
    .getByTestId('mfa-manage-code')
    .fill(codeAtStep(secret, manageStep));
  await page.getByTestId('mfa-manage-password').fill(f.password);
  await page.getByTestId('mfa-disable').click();
  await expect(page.getByTestId('mfa-state')).toContainText('is off');
  await expect(page.getByTestId('mfa-disable')).toHaveCount(0);

  const direct = await context(browser);
  await direct.goto('/login');
  await direct.getByLabel('Email').fill(email);
  await direct.getByLabel('Password').fill(f.password);
  await direct.getByRole('button', { name: 'Sign in' }).click();
  await direct.waitForURL(/\/today/u);
  await expect(direct.getByTestId('mfa-form')).toHaveCount(0);
});

test('a console admin without a second factor signs in and is offered it (owner 2026-12-01)', async ({
  browser,
}) => {
  const f = fixtures();
  const page = await context(browser);
  await page.goto('/login');
  await page.getByLabel('Email').fill(f.platform.fresh.email);
  await page.getByLabel('Password').fill(f.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('login-mfa-suggest')).toBeVisible();
  await expect(page.getByTestId('mfa-enroll')).toHaveCount(0);
  // "Later" opens the console: the session already exists.
  await page.getByTestId('login-mfa-suggest-later').click();
  await page.waitForURL(/\/console$/u);

  // Turning it on from Security works as before.
  await page.goto('/console/security');
  await page.getByTestId('mfa-start').click();
  const secret = await page.getByTestId('mfa-secret').inputValue();
  await page.getByTestId('mfa-enroll-code').fill(code(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByTestId('mfa-recovery')).toBeVisible();
  await page.getByTestId('mfa-recovery-done').click();
  await expect(page.getByTestId('mfa-state')).toContainText('is on');
});
