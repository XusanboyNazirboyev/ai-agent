import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = 3010;
const API_PORT = 4010;

/**
 * Only the TEST_POSTGRES_* values are taken from the developer's .env (never
 * exported, so no Telegram or LLM secret can reach the servers below). In CI
 * they come from the environment.
 */
function fromDotenv(): Record<string, string> {
  const file = resolve(import.meta.dirname, '../../.env');
  const values: Record<string, string> = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^(TEST_POSTGRES_[A-Z_]+|REDIS_URL)=(.*)$/u.exec(line.trim());
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/gu, '');
  }
  return values;
}
const source = { ...fromDotenv(), ...process.env } as Record<
  string,
  string | undefined
>;
const pg = (name: string, fallback = ''): string =>
  source[`TEST_POSTGRES_${name}`] ?? fallback;

/** A throwaway secret per test run, shared by the web server and the API. */
const PROXY_SECRET =
  process.env.E2E_PROXY_SECRET ??
  (process.env.E2E_PROXY_SECRET = randomBytes(24).toString('hex'));

/** Encrypts the bot tokens saved by the channel-connection e2e; thrown away with the run. */
const SECRETS_KEY =
  process.env.E2E_SECRETS_KEY ??
  (process.env.E2E_SECRETS_KEY = randomBytes(32).toString('base64'));

/** The fake api.telegram.org of the e2e (started by e2e/channels-connect.spec.ts). */
export const FAKE_TELEGRAM_PORT = 4020;
/** Fake Meta Graph API used by the channel e2e specs. */
export const FAKE_INSTAGRAM_PORT = 4021;
/** The fake Bitrix24 portal of the e2e (started by e2e/crm-connect.spec.ts). */
export const FAKE_BITRIX24_PORT = 4022;
/** Fake Meta consent dialog used by the Business Login e2e specs. */
export const FAKE_INSTAGRAM_OAUTH_PORT = 4023;

/** The fake docs.google.com of the e2e (started by e2e/catalog-sheet-link.spec.ts). */
export const FAKE_GOOGLE_SHEETS_PORT = 4024;

export const E2E_ENV = {
  SECRETS_MASTER_KEY: SECRETS_KEY,
  // The fixtures seed their own leads; the one-time backfill would add more.
  LEAD_BACKFILL_ENABLED: 'false',
  PUBLIC_BASE_URL: 'https://e2e.example.test',
  // Run signup against the test-only loopback Telegram provider.
  PLATFORM_TELEGRAM_BOT_USERNAME: 'tezda_e2e_bot',
  PLATFORM_TELEGRAM_BOT_TOKEN:
    process.env.E2E_PLATFORM_BOT_TOKEN ??
    (process.env.E2E_PLATFORM_BOT_TOKEN = `fake:${randomBytes(16).toString('hex')}`),
  PLATFORM_TELEGRAM_WEBHOOK_SECRET:
    process.env.E2E_PLATFORM_WEBHOOK_SECRET ??
    (process.env.E2E_PLATFORM_WEBHOOK_SECRET = randomBytes(24).toString('hex')),
  // The sales page shows its contact form only when requests reach a chat.
  SALES_INQUIRY_CHAT_ID: '1000',
  TELEGRAM_API_BASE_URL: `http://127.0.0.1:${FAKE_TELEGRAM_PORT}`,
  INSTAGRAM_API_BASE_URL: `http://127.0.0.1:${FAKE_INSTAGRAM_PORT}/v26.0`,
  // Generated per run: enabling an Instagram account needs both on the server.
  INSTAGRAM_APP_SECRET: randomBytes(16).toString('hex'),
  INSTAGRAM_VERIFY_TOKEN: randomBytes(16).toString('hex'),
  INSTAGRAM_APP_ID: '1234567890',
  INSTAGRAM_LOGIN_CONFIG_ID: '9876543210',
  FACEBOOK_LOGIN_CONFIG_ID: '4567890123',
  FACEBOOK_OAUTH_REDIRECT_URI: `http://127.0.0.1:${WEB_PORT}/channels/facebook/callback`,
  INSTAGRAM_OAUTH_REDIRECT_URI: `http://127.0.0.1:${WEB_PORT}/channels/instagram/callback`,
  INSTAGRAM_OAUTH_BASE_URL: `http://127.0.0.1:${FAKE_INSTAGRAM_OAUTH_PORT}`,
  BITRIX24_TEST_BASE_URL: `http://127.0.0.1:${FAKE_BITRIX24_PORT}`,
  GOOGLE_SHEETS_TEST_BASE_URL: `http://127.0.0.1:${FAKE_GOOGLE_SHEETS_PORT}`,
  WEB_PROXY_SECRET: PROXY_SECRET,
  ENV_FILE: resolve(import.meta.dirname, 'e2e/empty.env'),
  NODE_ENV: 'development',
  PORT: String(API_PORT),
  API_HOST: '127.0.0.1',
  SESSION_COOKIE_SECURE: 'false',
  WEB_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
  // Streams are recycled quickly so the tests exercise real reconnects.
  INBOX_STREAM_MAX_MS: '6000',
  // Each browser context is a distinct client (see helpers: X-Forwarded-For
  // as set by a simulated edge proxy), so a realistic limit can stay on.
  LOGIN_RATE_LIMIT_PER_MINUTE: '10',
  LLM_PROVIDER: 'mock',
  // The offline test embedder lets the FAQ page save without any provider.
  KNOWLEDGE_EMBEDDINGS: 'hashing',
  LLM_TRUSTED_PROVIDERS: 'mock',
  POSTGRES_HOST: pg('HOST', 'localhost'),
  POSTGRES_PORT: pg('PORT', '5432'),
  POSTGRES_DATABASE: pg('DATABASE', 'agentcore_test'),
  POSTGRES_USER: pg('USER'),
  POSTGRES_PASSWORD: pg('PASSWORD'),
  POSTGRES_SSL_MODE: pg('SSL_MODE', 'disable'),
  REDIS_URL: source.REDIS_URL ?? 'redis://localhost:6379',
};

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/u,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
    locale: 'en-US',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: resolve(import.meta.dirname, '../api'),
      url: `http://127.0.0.1:${API_PORT}/health`,
      env: E2E_ENV,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'next build && node server.mjs',
      cwd: import.meta.dirname,
      url: `http://127.0.0.1:${WEB_PORT}/login`,
      env: {
        API_URL: `http://127.0.0.1:${API_PORT}`,
        NODE_ENV: 'production',
        PORT: String(WEB_PORT),
        HOSTNAME: '127.0.0.1',
        WEB_PROXY_SECRET: PROXY_SECRET,
        // The tests play the part of one edge proxy that appends the client.
        TRUSTED_PROXY_HOPS: '1',
      },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
