import { expect, test, type Page } from '@playwright/test';
import { fixtures, newSession } from './helpers';

/** ADR 104: the API is mocked; routes match by pathname, never by glob with a query. */
const BASE = '/api/v1/knowledge/suggestions';
const ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a1';

interface Seen {
  scanBody?: unknown;
  approved: string[];
  patched: unknown[];
}

interface Row {
  id: string;
  question: string;
  answer: string | null;
}

async function fake(page: Page, seen: Seen): Promise<void> {
  let rows: Row[] = [
    { id: 's1', question: 'Do you deliver?', answer: 'Yes.' },
    { id: 's2', question: 'Is there parking?', answer: 'Yes, behind.' },
  ];
  let consentAt: string | null = null;
  await page.route(
    (url) =>
      url.pathname.startsWith(BASE) || url.pathname === '/api/v1/channels',
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/v1/channels')
        return route.fulfill({
          json: {
            capabilities: {
              secretsConfigured: true,
              publicUrlConfigured: true,
            },
            items: [
              {
                id: ACCOUNT_ID,
                channelType: 'instagram',
                status: 'ACTIVE',
                agentMode: 'OFF',
                effectiveMode: 'OFF',
                modeRefusals: {},
                displayName: '@e2e_learn',
                credentialSource: 'ui',
                webhookUrl: null,
                isTestAccount: true,
                credentialsConfigured: true,
                operatorGroupConfigured: false,
                everEnabled: true,
                createdAt: '2026-12-02T10:00:00Z',
              },
            ],
          },
        });
      if (path === `${BASE}/scan-status`)
        return route.fulfill({
          json: {
            consentAt,
            weekly: true,
            scans: seen.scanBody
              ? {
                  [ACCOUNT_ID]: {
                    status: 'DONE',
                    conversations: 9,
                    suggestions: 2,
                  },
                }
              : {},
          },
        });
      if (path === `${BASE}/scan`) {
        seen.scanBody = request.postDataJSON();
        consentAt = '2026-12-02T10:00:00Z';
        return route.fulfill({ status: 202, json: { queued: true } });
      }
      if (path === `${BASE}/approve-all`) {
        const approved = rows.length;
        rows = [];
        return route.fulfill({
          json: { approved, skippedNoAnswer: 0, failed: 0 },
        });
      }
      const match =
        /^\/api\/v1\/knowledge\/suggestions\/([^/]+)(\/approve)?$/u.exec(path);
      if (match && request.method() === 'PATCH') {
        seen.patched.push(request.postDataJSON());
        return route.fulfill({ json: { id: match[1] } });
      }
      if (match?.[2]) {
        seen.approved.push(match[1]!);
        rows = rows.filter((row) => row.id !== match[1]);
        return route.fulfill({ json: { id: match[1], faqDocumentId: 'd1' } });
      }
      return route.fulfill({
        json: {
          items: rows.map((row) => ({
            ...row,
            source: 'IMPORT_INSTAGRAM',
            language: 'en',
            evidenceCount: 3,
            hasHardFact: false,
            status: 'PENDING',
            createdAt: '2026-12-02T10:00:00Z',
          })),
        },
      });
    },
  );
}

test('an admin edits and approves one suggestion, then approves the rest', async ({
  browser,
}) => {
  const f = fixtures();
  const seen: Seen = { approved: [], patched: [] };
  const { page, context } = await newSession(
    browser,
    f.a.operators.admin.email,
  );
  await fake(page, seen);
  await page.goto('/agent/knowledge');
  await page.getByTestId('knowledge-tab-suggestions').click();
  const first = page.getByTestId('sugg-item').first();
  await expect(first).toContainText('seen 3 times');
  await first.getByTestId('sugg-answer').fill('Yes, free delivery in town.');
  await first.getByTestId('sugg-approve').click();
  await expect(page.getByTestId('sugg-item')).toHaveCount(1);
  expect(seen.patched[0]).toMatchObject({
    answer: 'Yes, free delivery in town.',
  });
  expect(seen.approved).toEqual(['s1']);
  await page.getByTestId('sugg-approve-all').click();
  await expect(page.getByTestId('sugg-approve-all-result')).toContainText(
    'Approved 1',
  );
  await expect(page.getByTestId('sugg-empty')).toBeVisible();
  await context.close();
});

test('the first scan asks for consent and sends the confirmation flag', async ({
  browser,
}) => {
  const f = fixtures();
  const seen: Seen = { approved: [], patched: [] };
  const { page, context } = await newSession(
    browser,
    f.a.operators.admin.email,
  );
  await fake(page, seen);
  await page.goto('/channels/instagram');
  await page.getByTestId('learn-scan').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByTestId('learn-from-chats')
    .getByTestId('confirm-accept')
    .click();
  await expect(page.getByTestId('learn-status')).toContainText('9');
  expect(seen.scanBody).toEqual({
    channelAccountId: ACCOUNT_ID,
    confirmProviderMayReadText: true,
  });
  await context.close();
});

test('an operator does not see the suggestions or the learn button', async ({
  browser,
}) => {
  const f = fixtures();
  const seen: Seen = { approved: [], patched: [] };
  const { page, context } = await newSession(browser, f.a.operators.op1.email);
  await fake(page, seen);
  await page.goto('/agent/knowledge');
  await expect(page.getByTestId('knowledge-tab-faq')).toBeVisible();
  await expect(page.getByTestId('knowledge-tab-suggestions')).toHaveCount(0);
  await page.goto('/channels/instagram');
  await expect(page.getByTestId('channel-account')).toBeVisible();
  await expect(page.getByTestId('learn-scan')).toHaveCount(0);
  await context.close();
});
