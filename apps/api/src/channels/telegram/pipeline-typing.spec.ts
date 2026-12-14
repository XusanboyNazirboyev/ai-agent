import { describe, expect, it, vi } from 'vitest';
import type { AgentConversationService } from '../../agent/agent-conversation.service.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import type { InstagramSender } from '../instagram/instagram-sender.js';
import { TelegramAgentPipeline } from './telegram-agent-pipeline.js';

const settings: Record<string, unknown> = {
  NODE_ENV: 'development',
  LLM_PROVIDER: 'mock',
  LLM_TRUSTED_PROVIDERS: ['mock'],
};

async function startedFor(
  channelType: string,
  state = 'BOT_ACTIVE',
): Promise<ReturnType<typeof vi.fn>> {
  const prisma = {
    conversation: {
      findFirst: vi.fn().mockResolvedValue({
        state,
        providerChatId: 'customer-1',
        channelAccountId: 'account-1',
        channelAccount: {
          channelType,
          agentMode: 'LIVE',
          isTestAccount: false,
          operatorChatId: null,
        },
      }),
    },
  } as unknown as PrismaService;
  const sendTyping = vi.fn().mockResolvedValue(undefined);
  const pipeline = new TelegramAgentPipeline(
    prisma,
    {} as AgentConversationService,
    { get: (key: string) => settings[key] } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { sendTyping } as unknown as InstagramSender,
  );
  const stop = await pipeline.typingIfAnswering('tenant-1', 'conversation-1');
  stop?.();
  return sendTyping;
}

describe('typing while a reply is prepared', () => {
  it('shows it to an Instagram customer the bot will answer', async () => {
    const sendTyping = await startedFor('instagram');
    expect(sendTyping).toHaveBeenCalledExactlyOnceWith(
      'tenant-1',
      'account-1',
      'customer-1',
    );
  });

  it('shows nothing when a person has the chat, or on other channels', async () => {
    expect(
      await startedFor('instagram', 'OPERATOR_ACTIVE'),
    ).not.toHaveBeenCalled();
    expect(await startedFor('web')).not.toHaveBeenCalled();
  });
});
