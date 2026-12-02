import { randomBytes, randomInt } from 'node:crypto';
import http from 'node:http';
import { expect, test } from '@playwright/test';
import {
  E2E_ENV,
  FAKE_INSTAGRAM_OAUTH_PORT,
  FAKE_INSTAGRAM_PORT,
} from '../playwright.config';
import { fixtures, newSession } from './helpers';

const PAGE_ID = String(randomInt(10 ** 10, 10 ** 11 - 1));
const PAGE_NAME = `Messenger E2E ${PAGE_ID}`;
const CODE = `code-${randomBytes(12).toString('hex')}`;
const USER_TOKEN = `test-${randomBytes(16).toString('hex')}`;
const PAGE_TOKEN = `test-${randomBytes(16).toString('hex')}`;
const graphPath = new URL(E2E_ENV.INSTAGRAM_API_BASE_URL).pathname;
const servers: http.Server[] = [];

function listen(port: number, handler: http.RequestListener): Promise<void> {
  const server = http.createServer(handler);
  servers.push(server);
  return new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
}

test.beforeAll(async () => {
  await listen(FAKE_INSTAGRAM_OAUTH_PORT, (request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake.facebook');
    const state = url.searchParams.get('state');
    if (
      url.pathname !== '/v27.0/dialog/oauth' ||
      !state ||
      url.searchParams.get('config_id') !== E2E_ENV.FACEBOOK_LOGIN_CONFIG_ID ||
      url.searchParams.get('redirect_uri') !==
        E2E_ENV.FACEBOOK_OAUTH_REDIRECT_URI
    ) {
      response.writeHead(400).end();
      return;
    }
    const back = new URL(E2E_ENV.FACEBOOK_OAUTH_REDIRECT_URI);
    back.searchParams.set('code', CODE);
    back.searchParams.set('state', state);
    response.writeHead(302, { location: back.toString() }).end();
  });

  await listen(FAKE_INSTAGRAM_PORT, (request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake.graph');
    const send = (status: number, body: unknown): void => {
      response
        .writeHead(status, { 'content-type': 'application/json' })
        .end(JSON.stringify(body));
    };
    if (
      request.method === 'GET' &&
      url.pathname === `${graphPath}/oauth/access_token`
    ) {
      const query = url.searchParams;
      const exchange =
        query.get('code') === CODE &&
        query.get('redirect_uri') === E2E_ENV.FACEBOOK_OAUTH_REDIRECT_URI;
      const extend =
        query.get('grant_type') === 'fb_exchange_token' &&
        query.get('fb_exchange_token') === USER_TOKEN;
      if (exchange || extend) return send(200, { access_token: USER_TOKEN });
    }
    if (
      request.method === 'GET' &&
      url.pathname === `${graphPath}/me/accounts` &&
      url.searchParams.get('access_token') === USER_TOKEN
    ) {
      return send(200, {
        data: [{ id: PAGE_ID, name: PAGE_NAME, access_token: PAGE_TOKEN }],
      });
    }
    if (
      request.method === 'POST' &&
      url.pathname === `${graphPath}/${PAGE_ID}/subscribed_apps`
    ) {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        const form = new URLSearchParams(body);
        const ok =
          form.get('access_token') === PAGE_TOKEN &&
          form.get('subscribed_fields') === 'messages,message_echoes';
        send(ok ? 200 : 400, { success: ok });
      });
      return;
    }
    send(404, { error: { code: 100 } });
  });
});

test.afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
});

test('an owner enables a Messenger Page, disconnects it and reconnects it', async ({
  browser,
}) => {
  const { page, context } = await newSession(
    browser,
    fixtures().a.operators.owner.email,
  );
  const card = page
    .getByTestId('channel-account')
    .filter({ hasText: PAGE_NAME });
  const openCallback = async (): Promise<void> => {
    await page.getByTestId('connect-facebook').click();
    await expect(page.getByTestId('ig-callback-done')).toContainText(PAGE_NAME);
  };
  await page.goto('/channels/facebook');
  await openCallback();
  await page.getByTestId('ig-callback-enable').click();
  await expect(page.getByTestId('ig-callback-enabled')).toBeVisible();
  await page.getByTestId('ig-callback-back').click();
  await expect(card.getByTestId('account-disable')).toBeVisible();

  await card.getByTestId('account-disconnect').click();
  await expect(card.getByRole('dialog')).toHaveAccessibleName(
    'Disconnect this Facebook Page?',
  );
  await card.getByRole('dialog').getByTestId('confirm-cancel').click();
  await expect(card.getByTestId('account-disable')).toBeVisible();
  await card.getByTestId('account-disconnect').click();
  await card.getByRole('dialog').getByTestId('confirm-accept').click();
  await expect(card).toHaveCount(0);

  await openCallback();
  await page.getByTestId('ig-callback-back').click();
  await expect(card.getByTestId('account-enable')).toBeVisible();
  await context.close();
});
