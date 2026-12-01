import { config as loadEnv } from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { traceRequests } from '../observability/trace-requests.js';
import {
  appModuleEnvironment,
  ownerClient,
} from '../persistence/testing/test-clients.js';
import { hashPassword } from '../webinbox/password.js';
import { PLATFORM_COOKIE } from './platform-session.guard.js';

/**
 * Owner 2026-12-01: a console admin without a second factor signs in with
 * the password alone and is offered two-step sign-in; nothing is forced.
 */
loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test')
  throw new Error('Sign-in tests require agentcore_test');
for (const key of [
  'HOST',
  'PORT',
  'DATABASE',
  'USER',
  'PASSWORD',
  'SSL_MODE',
]) {
  const value = process.env[`TEST_POSTGRES_${key}`];
  if (value !== undefined) process.env[`POSTGRES_${key}`] = value;
}
Object.assign(process.env, appModuleEnvironment());
process.env.NODE_ENV = 'test';
// ADR 048 amendment (owner 2026-12-01): offered, not forced.
process.env.PLATFORM_MFA_REQUIRED = 'false';
process.env.SECRETS_MASTER_KEY = randomBytes(32).toString('base64');
process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '1000';
process.env.WEB_ORIGINS = 'http://localhost:3000';
delete process.env.WEB_PROXY_SECRET;

const FAST = { N: 1024, r: 8, p: 1 };
const PASSWORD = 'sign-in test password';
const db = ownerClient();
const suffix = randomUUID().slice(0, 8);
let app: INestApplication;
let base = '';

beforeAll(async () => {
  await db.tenant.create({
    data: {
      slug: `mfa-optional-${suffix}`,
      name: 'MFA optional test',
      defaultLocale: 'en',
      supportedLocales: ['en'],
      timezone: 'Asia/Tashkent',
      packKey: 'education',
      packVersion: '1',
    },
  });
  const { AppModule } = await import('../app.module.js');
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.use(traceRequests);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await app?.close();
  await db.$disconnect();
});

it('signs a console admin in without a second factor and offers it', async () => {
  const address = `optional-${suffix}@example.test`;
  await db.platformAdmin.create({
    data: {
      email: address,
      displayName: address,
      role: 'PLATFORM_OWNER',
      isActive: true,
      passwordHash: await hashPassword(PASSWORD, FAST),
    },
  });
  const response = await fetch(`${base}/api/v1/auth/sign-in`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: address, password: PASSWORD }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toMatchObject({ panel: 'console', mfaSuggested: true });
  expect(body).not.toHaveProperty('mfaEnrollmentRequired');
  const cookies = response.headers.getSetCookie();
  expect(cookies.some((c) => c.startsWith(`${PLATFORM_COOKIE}=`))).toBe(true);
  // The status says it is optional, so the admin may also turn it off later.
  const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
  const status = await fetch(`${base}/api/v1/platform/auth/mfa`, {
    headers: { cookie: cookieHeader },
  });
  expect(status.status).toBe(200);
  expect(await status.json()).toMatchObject({
    enabled: false,
    required: false,
  });
});
