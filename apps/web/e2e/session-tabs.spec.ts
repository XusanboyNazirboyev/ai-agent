import { expect, test, type Page } from '@playwright/test';
import { fixtures, login, newSession } from './helpers';

// Owner 2026-12-02: several accounts in one browser (session slots). A
// sign-in in one tab must not change what another tab shows; every tab
// names its own slot to the API.
async function whoAmI(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const slot = sessionStorage.getItem('ac_slot') ?? '0';
    const res = await fetch('/api/v1/auth/me', {
      headers: { 'x-session-slot': slot },
    });
    const body = (await res.json()) as { operator?: { email?: string } };
    return `${res.status}:${body.operator?.email ?? ''}`;
  });
}

test('each tab keeps its own account in one browser', async ({ browser }) => {
  const f = fixtures();
  const owner = f.a.operators.admin.email;
  const operator = f.a.operators.op1.email;
  const { page: tabA, context } = await newSession(browser, owner);
  try {
    expect(await whoAmI(tabA)).toBe(`200:${owner}`);
    const slotA = await tabA.evaluate(() => sessionStorage.getItem('ac_slot'));

    // A new tab, /login typed by hand, another account (owner 2026-12-02).
    const tabB = await context.newPage();
    await login(tabB, operator, f.password);
    expect(await whoAmI(tabB)).toBe(`200:${operator}`);
    expect(
      await tabB.evaluate(() => sessionStorage.getItem('ac_slot')),
    ).not.toBe(slotA);

    // A reloads and is still the owner; both tabs show their own name.
    await tabA.reload();
    expect(await whoAmI(tabA)).toBe(`200:${owner}`);
    await expect(tabA.getByTestId('operator')).not.toHaveText(
      (await tabB.getByTestId('operator').textContent()) ?? '',
    );

    // A tab without its own slot falls back to the last-used one (A, which reloaded last).
    const tabC = await context.newPage();
    await tabC.goto('/inbox');
    await tabC.evaluate(() => sessionStorage.removeItem('ac_slot'));
    await tabC.reload();
    await tabC.waitForURL(/\/inbox/u);
    expect(await whoAmI(tabC)).toBe(`200:${owner}`);

    // The owner of another workspace in a third account, A unchanged.
    const otherOwner = f.b.operators.admin.email;
    const tabD = await context.newPage();
    await login(tabD, otherOwner, f.password);
    expect(await whoAmI(tabD)).toBe(`200:${otherOwner}`);
    await tabA.reload();
    expect(await whoAmI(tabA)).toBe(`200:${owner}`);

    // B logs out: B goes to /login, A stays signed in.
    await tabB.getByTestId('user-menu').click();
    await tabB.getByTestId('logout').click();
    await tabB.waitForURL(/\/login/u);
    await tabA.reload();
    expect(await whoAmI(tabA)).toBe(`200:${owner}`);
  } finally {
    await context.close();
  }
});
