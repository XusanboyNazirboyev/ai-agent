import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AgentConversationService } from '../agent/agent-conversation.service.js';
import {
  InstagramApiError,
  type ConversationsTarget,
  type InstagramGraphClient,
} from '../channels/instagram/instagram-graph.js';
import { readInstagramCredential } from '../channels/instagram/instagram-credential.js';
import type { AppEnvironment } from '../config/environment.js';
import {
  extractFaqSuggestions,
  type FaqCandidate,
  type Transcript,
} from '../core/knowledge/faq-extractor.js';
import type { LlmProvider } from '../core/llm/llm-provider.js';
import type { MeteredLlm } from '../core/llm/metered-llm.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import type { ChannelSecretStore } from '../secrets/channel-secret-store.js';
import { storeSuggestionsReport } from './faq-suggestion-store.js';
import { enqueueProposalNotices } from './knowledge-proposals.js';
import type { LearningState } from './learning-state.js';

export const MAX_CONVERSATIONS = 200;
const MAX_CANDIDATES = 100;

/** Why a scan did not read anything (stored as the scan's `error`). */
export type ScanRefusal = 'NO_CONSENT' | 'DATA_PROTECTION' | 'NOT_CONFIGURED';

/** Customer messages directly answered by staff: what the extractor can learn from (ADR 106). */
export function countPairs(transcripts: readonly Transcript[]): number {
  let pairs = 0;
  for (const { messages } of transcripts)
    messages.forEach((m, i) => {
      if (m.from === 'customer' && messages[i + 1]?.from === 'staff') pairs++;
    });
  return pairs;
}

/**
 * ADR 104 step 3: reads a connected Instagram account or Facebook Page's
 * recent conversations and stores FAQ candidates as PENDING suggestions.
 * Nothing is read without the tenant's consent and the data-protection gate.
 */
export class ChatLearningScanner {
  private readonly logger = new Logger(ChatLearningScanner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: Pick<ConfigService<AppEnvironment, true>, 'get'>,
    private readonly state: LearningState,
    private readonly graph: Pick<
      InstagramGraphClient,
      'listConversations' | 'conversationMessages'
    >,
    private readonly agent: Pick<AgentConversationService, 'tenantStructured'>,
    private readonly provider: Pick<LlmProvider, 'providerId'>,
    private readonly secrets?: ChannelSecretStore,
  ) {}

  /** Same rule as chat retrieval (agent-conversation.service): trusted provider, test account, or explicit env switch. */
  gateOpen(isTestAccount: boolean): boolean {
    const trusted =
      this.config.get('LLM_TRUSTED_PROVIDERS', { infer: true }) ?? [];
    return (
      trusted.includes(this.provider.providerId) ||
      isTestAccount ||
      this.config.get('LLM_ALLOW_REAL_CUSTOMER_DATA', { infer: true }) === true
    );
  }

  private async target(
    tenantId: string,
    channelAccountId: string,
    account: { channelType: string; externalAccountId: string },
  ): Promise<ConversationsTarget | ScanRefusal> {
    if (!this.secrets?.configured) return 'NOT_CONFIGURED';
    const owner = { tenantId, channelAccountId };
    try {
      if (account.channelType === 'facebook') {
        const token = await this.secrets.get(
          owner,
          'facebook_page_access_token',
        );
        return token
          ? {
              platform: 'messenger',
              accountId: account.externalAccountId,
              token,
            }
          : 'NOT_CONFIGURED';
      }
      const credential = await readInstagramCredential(this.secrets, owner);
      if (!credential) return 'NOT_CONFIGURED';
      // Both kinds are documented: an Instagram User token on
      // graph.instagram.com, a Unified-login token on graph.facebook.com
      // (migration guide, read 2026-12-02). `platform=instagram` on the
      // Unified host is unverified.
      return {
        platform: 'instagram',
        accountId: account.externalAccountId,
        token: credential.token,
        ...(credential.kind === 'unified' ? { unified: true } : {}),
      };
    } catch {
      return 'NOT_CONFIGURED';
    }
  }

  private async transcripts(target: ConversationsTarget): Promise<{
    transcripts: Transcript[];
    conversations: number;
  }> {
    // shortcut: Meta's rate limit stops the reading and the scan learns from
    // what was read; a resumable scan would fetch the rest later.
    const limited = (error: unknown): boolean =>
      error instanceof InstagramApiError && error.kind === 'rate_limited';
    const ids: string[] = [];
    let next: string | undefined;
    do {
      let page: Awaited<ReturnType<InstagramGraphClient['listConversations']>>;
      try {
        page = await this.graph.listConversations(target, next);
      } catch (error) {
        if (limited(error) && ids.length > 0) break;
        throw error;
      }
      ids.push(...page.ids);
      next = page.next;
    } while (next && ids.length < MAX_CONVERSATIONS);
    const transcripts: Transcript[] = [];
    for (const id of ids.slice(0, MAX_CONVERSATIONS)) {
      let messages: Awaited<
        ReturnType<InstagramGraphClient['conversationMessages']>
      >;
      try {
        messages = await this.graph.conversationMessages(target, id);
      } catch (error) {
        if (limited(error) && transcripts.length > 0) break;
        throw error;
      }
      if (messages.some((m) => m.from === 'customer'))
        transcripts.push({ messages });
    }
    return {
      transcripts,
      conversations: Math.min(ids.length, MAX_CONVERSATIONS),
    };
  }

  /** Runs the extractor through the tenant's metered LLM; `calls` is how many model calls were made. */
  async extract(
    tenantId: string,
    keyPrefix: string,
    transcripts: Transcript[],
    locales: readonly string[],
  ): Promise<{
    candidates: FaqCandidate[];
    skippedBatches: number;
    calls: number;
  }> {
    const runId = randomUUID();
    let call = 0;
    // The extractor only needs `.value`; tenantStructured meters it on the tenant's budget.
    const llm = {
      structured: async (request: never) => ({
        value: await this.agent.tenantStructured(
          tenantId,
          `${keyPrefix}:${runId}:${call++}`,
          request,
        ),
      }),
    } as unknown as Pick<MeteredLlm, 'structured'>;
    const { candidates, skippedBatches } = await extractFaqSuggestions(
      llm,
      transcripts,
      {
        maxCandidates: MAX_CANDIDATES,
        localeHints: locales.map((l) => l.split('-')[0]!),
      },
    );
    return { candidates, skippedBatches, calls: call };
  }

  /** Runs one scan inside the tenant's context; failures are recorded, retryable Meta errors are rethrown. */
  async run(tenantId: string, channelAccountId: string): Promise<void> {
    const startedAt = new Date().toISOString();
    const fail = (error: string): Promise<void> =>
      this.state.setScan(tenantId, channelAccountId, {
        status: 'FAILED',
        startedAt,
        finishedAt: new Date().toISOString(),
        error,
      });
    const account = await this.prisma.channelAccount.findFirst({
      where: {
        id: channelAccountId,
        tenantId,
        channelType: { in: ['instagram', 'facebook'] },
      },
      select: {
        channelType: true,
        externalAccountId: true,
        isTestAccount: true,
      },
    });
    if (!account) return fail('NOT_FOUND');
    if (!(await this.state.consentAt(tenantId))) return fail('NO_CONSENT');
    if (!this.gateOpen(account.isTestAccount)) return fail('DATA_PROTECTION');
    const target = await this.target(tenantId, channelAccountId, account);
    if (typeof target === 'string') return fail(target);

    await this.state.setScan(tenantId, channelAccountId, {
      status: 'RUNNING',
      startedAt,
    });
    try {
      const { transcripts, conversations } = await this.transcripts(target);
      const tenant = await this.prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { supportedLocales: true },
      });
      const { candidates, skippedBatches, calls } = await this.extract(
        tenantId,
        `learn:${channelAccountId}`,
        transcripts,
        tenant.supportedLocales,
      );
      if (transcripts.length > 0 && skippedBatches === calls && calls > 0)
        return await fail('LLM_UNAVAILABLE');
      const source =
        target.platform === 'instagram'
          ? 'IMPORT_INSTAGRAM'
          : 'IMPORT_FACEBOOK';
      const { stored: suggestions, fresh } = await storeSuggestionsReport(
        this.prisma,
        tenantId,
        channelAccountId,
        source,
        candidates,
      );
      await enqueueProposalNotices(
        this.prisma,
        this.state,
        tenantId,
        `scan:${channelAccountId}:${startedAt}`,
        source,
        fresh,
      );
      await this.state.setScan(tenantId, channelAccountId, {
        status: 'DONE',
        startedAt,
        finishedAt: new Date().toISOString(),
        conversations,
        pairs: countPairs(transcripts),
        suggestions,
      });
    } catch (error) {
      const code =
        error instanceof InstagramApiError ? `META_${error.kind}` : 'ERROR';
      // The error name says where it broke (2026-12-07: a bare "ERROR" hid
      // a RangeError on a non-numeric message id); never the message text.
      this.logger.error(
        JSON.stringify({
          event: 'chat_learning_failed',
          code,
          error: error instanceof Error ? error.name : typeof error,
          ...(error instanceof InstagramApiError
            ? { metaCode: error.code, usage: error.usage }
            : {}),
        }),
      );
      await fail(code);
      if (error instanceof InstagramApiError && error.retryable) throw error;
    }
  }
}
