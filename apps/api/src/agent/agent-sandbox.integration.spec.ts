/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { ConfigService } from '@nestjs/config';
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AppEnvironment } from '../config/environment.js';
import { createConnectorRegistry } from '../connectors/connectors.module.js';
import { TenantConnectorLoader } from '../connectors/sync/tenant-connector-loader.js';
import { extraction } from './testing/agent-harness.js';
import { SOFTWARE_PACK } from '../packs/software/software.pack.js';
import { TRAVEL_PACK_V2 } from '../packs/travel/travel.pack.js';
import { ScriptedLlmProvider } from '../core/llm/scripted-llm-provider.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import {
  appClient,
  ownerClient,
  tenantScoped,
} from '../persistence/testing/test-clients.js';
import { AgentConversationService } from './agent-conversation.service.js';
import { LlmBudgetLedger } from './llm-budget-ledger.js';
import { LlmUsageStore } from './llm-usage.store.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });
if (process.env.TEST_POSTGRES_DATABASE !== 'agentcore_test') {
  throw new Error('Agent sandbox tests require agentcore_test');
}

// RLS plan S8b: fixtures and checks on the owner (`prisma`); the agent on
// the app role, each turn under the tenant it names, as the queue job runs it.
const prisma = ownerClient();
const app = appClient();
const database = app as unknown as PrismaService;
const scopedAgent = (
  ...args: ConstructorParameters<typeof AgentConversationService>
): AgentConversationService =>
  tenantScoped(new AgentConversationService(...args));

const settings: Partial<AppEnvironment> = {
  LLM_PROVIDER: 'mock',
  LLM_FAST_MODEL: 'claude-haiku-5-5',
  LLM_STRONG_MODEL: 'claude-haiku-5-5',
  LLM_EFFORT: 'low',
  LLM_PRICING_VERSION: 'anthropic-2026-10-23',
  LLM_REQUEST_TIMEOUT_MS: 20_000,
  LLM_MAX_RETRIES: 2,
  LLM_MAX_OUTPUT_TOKENS: 1_024,
  LLM_MAX_INPUT_BYTES: 48_000,
  LLM_MAX_CALLS_PER_TURN: 6,
  LLM_MAX_TOOL_ROUNDS: 3,
  LLM_MAX_TOOL_CALLS_PER_TURN: 6,
  LLM_TURN_BUDGET_USD: '0.02',
  LLM_CONVERSATION_BUDGET_USD: '0.25',
  AGENT_TOOL_TIMEOUT_MS: 2_000,
  AGENT_HISTORY_MESSAGES: 8,
  AGENT_TURN_TIMEOUT_MS: 10_000,
  AGENT_TURN_LEASE_MS: 30_000,
};

function service(
  provider: ScriptedLlmProvider,
  overrides: Partial<AppEnvironment> = {},
): AgentConversationService {
  const values = { ...settings, ...overrides };
  const config = {
    get: (key: keyof AppEnvironment) => values[key],
  } as unknown as ConfigService<AppEnvironment, true>;
  const registry = createConnectorRegistry({
    NODE_ENV: 'test',
    CONNECTOR_OUTBOUND_POLICY: 'strict',
  });
  return scopedAgent(
    database,
    new TenantConnectorLoader(database, registry),
    new LlmUsageStore(database),
    new LlmBudgetLedger(database),
    provider,
    config,
  );
}

async function fixture(): Promise<{
  tenantId: string;
  conversationId: string;
}> {
  const suffix = randomUUID();
  const tenant = await prisma.tenant.create({
    data: {
      slug: `agent-${suffix}`,
      name: 'Agent integration fixture',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
      timezone: 'Asia/Tashkent',
      packKey: 'education',
      packVersion: '1',
    },
  });
  await prisma.tenantConnector.create({
    data: {
      tenantId: tenant.id,
      connectorKey: 'mock',
      status: 'ACTIVE',
      config: { sourceSystem: 'mock-education' },
    },
  });
  const account = await prisma.channelAccount.create({
    data: {
      tenantId: tenant.id,
      channelType: 'telegram',
      externalAccountId: `agent-${suffix}`,
      status: 'ACTIVE',
    },
  });
  const contact = await prisma.contact.create({
    data: {
      tenantId: tenant.id,
      channelAccountId: account.id,
      providerUserId: `user-${suffix}`,
    },
  });
  const conversation = await prisma.conversation.create({
    data: {
      tenantId: tenant.id,
      channelAccountId: account.id,
      contactId: contact.id,
      providerChatId: `chat-${suffix}`,
    },
  });
  return { tenantId: tenant.id, conversationId: conversation.id };
}

afterAll(async () => {
  await Promise.all([prisma.$disconnect(), app.$disconnect()]);
});

async function tenantOnly(): Promise<string> {
  const suffix = randomUUID();
  const tenant = await prisma.tenant.create({
    data: {
      slug: `sandbox-${suffix}`,
      name: 'Sandbox fixture',
      defaultLocale: 'uz-Latn',
      supportedLocales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
      timezone: 'Asia/Tashkent',
      packKey: 'education',
      packVersion: '1',
    },
  });
  await prisma.tenantConnector.create({
    data: {
      tenantId: tenant.id,
      connectorKey: 'mock',
      status: 'ACTIVE',
      config: { sourceSystem: 'mock-education' },
    },
  });
  return tenant.id;
}

const countRows = async (tenantId: string) => ({
  conversations: await prisma.conversation.count({ where: { tenantId } }),
  contacts: await prisma.contact.count({ where: { tenantId } }),
  messages: await prisma.message.count({ where: { tenantId } }),
  slots: await prisma.conversationSlots.count({ where: { tenantId } }),
  turns: await prisma.agentTurn.count({ where: { tenantId } }),
  handovers: await prisma.handover.count({ where: { tenantId } }),
  leads: await prisma.lead.count({ where: { tenantId } }),
  channels: await prisma.channelAccount.count({ where: { tenantId } }),
});

describe('test chat sandbox (ADR 065)', () => {
  it('answers from the caller-held dialogue and writes no conversation data at all', async () => {
    const tenantId = await tenantOnly();
    const conversationId = randomUUID();
    const agent = service(
      new ScriptedLlmProvider([
        extraction({ subject: 'IELTS' }, 'search', 'uz', 'Cyrl'),
        {
          kind: 'tools',
          text: 'Сизга {{F1}} курси мос келади. Онлайн ёки марказда ўқийсизми?',
        },
      ]),
    );
    const computed = await agent.compute({
      tenantId,
      conversationId,
      turnKey: `sandbox-${randomUUID()}`,
      text: 'Ассалому алайкум, IELTS курс керак эди',
      readOnly: true,
      sandbox: { history: [], slots: {} },
    });
    expect(computed.result.outcome).toBe('ANSWERED');
    expect(computed.result.reply).toContain('IELTS Preparation');
    expect(computed.result.slots).toMatchObject({
      subject: { value: 'IELTS' },
    });
    // Nothing a customer conversation would leave behind exists.
    expect(await countRows(tenantId)).toEqual({
      conversations: 0,
      contacts: 0,
      messages: 0,
      slots: 0,
      turns: 0,
      handovers: 0,
      leads: 0,
      channels: 0,
    });
    // Only the cost is metered, under the sandbox key.
    const usage = await prisma.llmUsageRecord.findMany({ where: { tenantId } });
    expect(usage.length).toBeGreaterThan(0);
    expect(usage.every((row) => row.conversationId === conversationId)).toBe(
      true,
    );
  });

  it('takes history, slots and language from the request, never from a stored conversation', async () => {
    const real = await fixture();
    // Give the real conversation a slot and a message the sandbox must not see.
    await prisma.conversationSlots.create({
      data: {
        tenantId: real.tenantId,
        conversationId: real.conversationId,
        version: 1,
        slots: {
          version: 1,
          slots: { subject: { value: 'IELTS', source: 'customer' } },
        },
      },
    });
    const agent = service(
      new ScriptedLlmProvider([
        extraction({}, 'greeting', 'en', 'Latn'),
        { kind: 'tools', text: 'Hello! How can I help?' },
      ]),
    );
    const before = await countRows(real.tenantId);
    const computed = await agent.compute({
      tenantId: real.tenantId,
      conversationId: real.conversationId,
      turnKey: `sandbox-${randomUUID()}`,
      text: 'Hello',
      readOnly: true,
      sandbox: { history: [], slots: {}, language: 'en', script: 'Latn' },
    });
    // The stored slot of that conversation was not used as the starting point.
    expect(computed.slotsBefore).toEqual({});
    expect(await countRows(real.tenantId)).toEqual(before);
  });

  it('a test chat sees its own earlier phone question and does not ask it again (owner 2026-12-02)', async () => {
    const tenant = await prisma.tenant.create({
      data: {
        slug: `sandbox-${randomUUID()}`,
        name: 'Sandbox travel fixture',
        defaultLocale: 'en',
        supportedLocales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
        timezone: 'Asia/Tashkent',
        packKey: 'travel',
        packVersion: '2',
      },
    });
    await prisma.tenantConnector.create({
      data: {
        tenantId: tenant.id,
        connectorKey: 'mock',
        status: 'ACTIVE',
        config: { sourceSystem: 'mock-tourism' },
      },
    });
    const all = { destination: 'Antalya', travelDate: 'July', travellers: '2' };
    const slots = Object.fromEntries(
      Object.entries(all).map(([key, value]) => [
        key,
        { value, source: 'customer' as const },
      ]),
    );
    const turn = (history: { role: 'agent' | 'customer'; text: string }[]) =>
      service(
        new ScriptedLlmProvider([
          extraction(all, 'price', 'en', 'Latn', TRAVEL_PACK_V2),
        ]),
      ).compute({
        tenantId: tenant.id,
        conversationId: randomUUID(),
        turnKey: `sandbox-${randomUUID()}`,
        text: 'How much is it?',
        readOnly: true,
        sandbox: { history, slots, language: 'en', script: 'Latn' },
      });
    const asked = TRAVEL_PACK_V2.contactQuestion!['en']!;
    const first = await turn([]);
    expect(first.result.reply).toBe(
      `The exact price depends on the details of your request. ${asked}`,
    );
    expect(first.result.phoneRequested).toBe(true);
    // An ask worded by a stored answer is an ask too.
    const stored = await turn([
      { role: 'agent', text: 'Telefon raqamingizni qoldiring, batafsil.' },
    ]);
    expect(stored.result.phoneRequested).toBeFalsy();
    // A number typed earlier in the test chat is known: no new ask.
    const given = await turn([{ role: 'customer', text: '+998 90 123 45 67' }]);
    expect(given.result.phoneRequested).toBeFalsy();
    const again = await turn([{ role: 'agent', text: asked }]);
    expect(again.result.handover).toBeUndefined();
    expect(again.result.outcome).toBe('ANSWERED');
  });

  it('a test chat sends back what a reply asked, so a worded question is not asked again (owner 2026-12-07)', async () => {
    const tenant = await prisma.tenant.create({
      data: {
        slug: `sandbox-${randomUUID()}`,
        name: 'Sandbox software fixture',
        defaultLocale: 'uz-Latn',
        supportedLocales: ['uz-Latn', 'uz-Cyrl', 'ru', 'en'],
        timezone: 'Asia/Tashkent',
        packKey: 'software',
        packVersion: '1',
      },
    });
    const result = await service(
      new ScriptedLlmProvider([
        extraction({}, 'price', 'uz', 'Latn', SOFTWARE_PACK),
      ]),
    ).compute({
      tenantId: tenant.id,
      conversationId: randomUUID(),
      turnKey: `sandbox-${randomUUID()}`,
      text: 'menn narxini soradim',
      readOnly: true,
      sandbox: {
        history: [
          { role: 'customer', text: 'narxi qancha' },
          {
            role: 'agent',
            text: 'Narx so‘rovingizga bog‘liq. Hozir qanday tizimda ishlaysiz?',
            askedSlot: 'currentSystem',
          },
        ],
        slots: {},
        language: 'uz',
        script: 'Latn',
      },
    });
    expect(result.result.reply).not.toContain(
      SOFTWARE_PACK.slots[0]!.questions['uz-Latn'],
    );
    expect(result.result.reply).toContain(
      SOFTWARE_PACK.contactQuestion!['uz-Latn'],
    );
  });

  it('refuses an unknown workspace like any other turn', async () => {
    const agent = service(new ScriptedLlmProvider([]));
    await expect(
      agent.compute({
        tenantId: randomUUID(),
        conversationId: randomUUID(),
        turnKey: 'x',
        text: 'Hello',
        sandbox: { history: [], slots: {} },
      }),
    ).rejects.toThrow('Unknown tenant');
  });
});
