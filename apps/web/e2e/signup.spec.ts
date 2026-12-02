import { randomInt, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
} from '@playwright/test';
import { platformWebhookPathSecret } from '../../api/src/signup/signup-rules';
import { E2E_ENV, FAKE_TELEGRAM_PORT } from '../playwright.config';
import { findOverflow, fixtures, nextClientAddress } from './helpers';

const packs = [
  'education',
  'travel',
  'home-appliances',
  'auto-sales',
  'real-estate',
  'services',
  'furniture',
  'construction-materials',
  'wholesale',
  'event-rental',
  'logistics',
  'auto-parts',
  'general',
  'software',
] as const;
const locales = ['uz-Latn', 'en', 'ru'] as const;
const header = E2E_ENV.PLATFORM_TELEGRAM_WEBHOOK_SECRET;
const webhook = `http://127.0.0.1:${E2E_ENV.PORT}/webhooks/platform-telegram/${platformWebhookPathSecret(header)}`;

let telegram: Server;
const contactPrompts = new Set<number>();
const channelBots = new Map<
  string,
  { id: number; username: string; webhook?: string }
>();

test.beforeAll(async () => {
  telegram = createServer((request, response) => {
    const [, token, method] =
      /^\/bot([^/]+)\/(\w+)$/u.exec(request.url ?? '') ?? [];
    const platformSend =
      token === E2E_ENV.PLATFORM_TELEGRAM_BOT_TOKEN && method === 'sendMessage';
    const channel = token ? channelBots.get(token) : undefined;
    if (request.method !== 'POST' || (!platformSend && !channel)) {
      response.writeHead(404).end();
      return;
    }
    request.setEncoding('utf8');
    let payload = '';
    request.on('data', (chunk: string) => (payload += chunk));
    request.on('end', () => {
      const body = (payload ? JSON.parse(payload) : {}) as {
        chat_id: number;
        reply_markup?: { keyboard?: { request_contact?: boolean }[][] };
        url?: string;
      };
      const reply = (result: unknown): void => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ ok: true, result }));
      };
      if (platformSend) {
        if (
          body.reply_markup?.keyboard?.some((row) =>
            row.some((button) => button.request_contact),
          )
        )
          contactPrompts.add(body.chat_id);
        reply({ message_id: 1 });
      } else if (channel && method === 'getMe') {
        reply({
          id: channel.id,
          is_bot: true,
          first_name: 'Signup test bot',
          username: channel.username,
        });
      } else if (channel && method === 'setWebhook' && body.url) {
        channel.webhook = body.url;
        reply(true);
      } else if (channel && method === 'getWebhookInfo') {
        reply({ url: channel.webhook, pending_update_count: 0 });
      } else {
        response.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    telegram
      .once('error', reject)
      .listen(FAKE_TELEGRAM_PORT, '127.0.0.1', resolve);
  });
});

test.afterAll(async () => {
  if (telegram?.listening)
    await new Promise<void>((resolve) => telegram.close(() => resolve()));
});

async function confirmInTelegram(
  request: APIRequestContext,
  signupLink: URL,
  locale: (typeof locales)[number],
): Promise<void> {
  expect(signupLink.origin).toBe('https://t.me');
  expect(signupLink.pathname).toBe(
    `/${E2E_ENV.PLATFORM_TELEGRAM_BOT_USERNAME}`,
  );
  const token = signupLink.searchParams.get('start');
  expect(token).toBeTruthy();

  const userId = randomInt(10_000_000_000, 100_000_000_000);
  const updateId = randomInt(1, 2_000_000_000);
  const date = Math.floor(Date.now() / 1_000);
  const incoming = {
    date,
    from: { id: userId, language_code: locale === 'uz-Latn' ? 'uz' : locale },
    chat: { id: userId, type: 'private' },
  };
  const send = (
    id: number,
    body: Record<string, unknown>,
  ): Promise<APIResponse> =>
    request.post(webhook, {
      headers: { 'x-telegram-bot-api-secret-token': header },
      data: {
        update_id: updateId + id,
        message: { ...incoming, message_id: id, ...body },
      },
    });

  expect((await send(1, { text: `/start ${token}` })).status()).toBe(200);
  expect(contactPrompts.delete(userId)).toBe(true);
  expect(
    (
      await send(2, {
        contact: { user_id: userId, phone_number: `+999${userId}` },
      })
    ).status(),
  ).toBe(200);
}

for (const [index, pack] of packs.entries()) {
  test(`${pack} signs up, connects Telegram and runs the first test chat`, async ({
    browser,
    baseURL,
  }) => {
    const locale = locales[index % locales.length]!;
    const mobile = index % 2 === 0;
    const context = await browser.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': nextClientAddress() },
      viewport: mobile
        ? { width: 320, height: 720 }
        : { width: 1280, height: 800 },
      colorScheme: index % 3 === 1 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      await page.addInitScript(
        (value) => localStorage.setItem('ac_locale', value),
        locale,
      );
      await page.goto('/');
      // The first visible card is always a real active public plan. The
      // fixture adds one when the test database has no other public plan.
      await page.getByTestId('site-plan').first().getByRole('link').click();
      await expect(page).toHaveURL(/\/signup\?plan=/u);
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        locale === 'uz-Latn' ? 'uz' : locale,
      );

      const type = page.getByTestId('signup-type');
      await expect(type).toBeEnabled();
      const visiblePacks = await type
        .locator('option')
        .evaluateAll((options) =>
          options
            .map((item) => (item as HTMLOptionElement).value)
            .filter(Boolean),
        );
      expect(visiblePacks.sort()).toEqual([...packs].sort());
      await type.selectOption(pack);
      await page.getByTestId('signup-business').fill(`E2E ${pack}`);
      await page.getByTestId('signup-name').fill('Test owner');
      await page
        .getByTestId('signup-email')
        .fill(`signup-${randomUUID()}@example.test`);
      await page.getByTestId('signup-password').fill(fixtures().password);
      expect(await findOverflow(page)).toEqual([]);
      await page.getByTestId('signup-submit').click();

      await expect(page.getByTestId('signup-waiting')).toBeVisible();
      const href = await page
        .getByTestId('signup-telegram')
        .getAttribute('href');
      await confirmInTelegram(context.request, new URL(href ?? ''), locale);
      await expect(page).toHaveURL(/\/today\?welcome=1$/u);
      const session = await context.request.get('/api/v1/auth/me');
      expect(session.status()).toBe(200);
      expect(await session.json()).toMatchObject({
        operator: { role: 'OWNER' },
        tenant: { packKey: pack },
        access: { state: 'ok' },
      });
      const trial = await context.request.get('/api/v1/subscription');
      expect(trial.status()).toBe(200);
      const { subscription } = (await trial.json()) as {
        subscription: {
          status: string;
          currentPeriodStart: string;
          currentPeriodEnd: string;
        };
      };
      expect(subscription.status).toBe('TRIAL');
      expect(
        Date.parse(subscription.currentPeriodEnd) -
          Date.parse(subscription.currentPeriodStart),
      ).toBe(7 * 86_400_000);

      const guide = page.getByTestId('setup-guide-channel');
      await expect(guide).toBeVisible();
      await expect(page.getByTestId('today-setup')).toHaveCount(0);
      expect(await findOverflow(page)).toEqual([]);
      const channel = mobile ? 'telegram' : 'instagram';
      await guide.locator(`a[href="/channels/${channel}"]`).click();
      await expect(page).toHaveURL(new RegExp(`/channels/${channel}$`, 'u'));

      if (channel !== 'telegram') await page.goto('/channels/telegram');
      const botId = randomInt(10_000_000_000, 100_000_000_000);
      const token = `${botId}:AAH-${randomUUID()}`;
      const bot = { id: botId, username: `e2e_signup_${botId}` };
      channelBots.set(token, bot);
      await page.getByTestId('connect-telegram').click();
      await page.getByTestId('connect-token').fill(token);
      await page.getByTestId('connect-submit').click();
      await page.getByTestId('connect-enable').click();
      const account = page.getByTestId('channel-account').filter({
        hasText: `@${bot.username}`,
      });
      await expect(
        account.getByTestId('channel-assistant-mode'),
      ).toHaveAttribute('data-mode', 'OFF');
      await account.getByTestId('account-test').click();
      expect(channelBots.get(token)?.webhook).toContain('/webhooks/telegram/');
      await expect(account.getByTestId('test-result')).toBeVisible();

      await page.goto('/today');
      const catalog = page.getByTestId('setup-guide-content');
      await catalog.locator('a[href="/agent/prices"]').click();
      await expect(page).toHaveURL(/\/agent\/prices$/u);
      await page.getByTestId('sheet-file').setInputFiles({
        name: 'prices.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'Product,Price,Currency,Stock\nDemo item,25,USD,3\n',
        ),
      });
      await expect(page.getByTestId('sheet-save')).toBeEnabled();
      await page.getByTestId('sheet-save').click();
      await expect(page.getByTestId('sheet-bound')).toBeVisible();

      await page.goto('/agent/test');
      const reply = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/v1/assistant/test-chat' &&
          response.request().method() === 'POST',
      );
      await page.getByTestId('test-chat-starter-hello').click();
      expect((await reply).ok()).toBe(true);
      await expect(page.getByTestId('test-chat-assistant')).toBeVisible();
    } finally {
      await context.close();
    }
  });
}
