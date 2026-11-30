import type { ConfigService } from '@nestjs/config';
import { isBusinessAccountKey } from '../channels/telegram/telegram-business.js';
import {
  effectiveAgentModeWithReason,
  modeRefusalCode,
  type AgentModePolicy,
  type AgentModeValue,
  type EffectiveAgentMode,
  type ModeRefusalCode,
} from '../agent/agent-mode.js';
import type { AppEnvironment } from '../config/environment.js';
import type { PrismaService } from '../persistence/prisma.service.js';

export type ChannelModeRefusal = ModeRefusalCode | 'CHANNEL_INACTIVE';

const MODES: AgentModeValue[] = ['OFF', 'SHADOW', 'LIVE'];

/** Where an account's bot credentials come from (never the credentials). */
export type CredentialSource = 'ui' | 'environment' | 'none';

export interface ChannelAccountSummary {
  id: string;
  /** Instagram only (ADR 043 amendment): comment auto-replies and their words. */
  commentReplies?: boolean;
  commentKeywords?: string[];
  channelType: string;
  /** For Telegram the bot's @username, when known. */
  displayName: string | null;
  status: 'ACTIVE' | 'DISABLED';
  agentMode: AgentModeValue;
  /**
   * What the pipeline really does now, computed by the same function it
   * calls. HOLD: no model call and nothing is sent, so customers get no reply.
   */
  effectiveMode: EffectiveAgentMode;
  /** Why effectiveMode differs from agentMode (absent when it does not). */
  effectiveReason?: ModeRefusalCode;
  /** Why a mode cannot be selected right now (absent: it can). */
  modeRefusals: Partial<Record<AgentModeValue, ChannelModeRefusal>>;
  isTestAccount: boolean;
  credentialSource: CredentialSource;
  credentialsConfigured: boolean;
  /** Where Telegram delivers updates for this account; null until the server knows its public URL. */
  webhookUrl: string | null;
  operatorGroupConfigured: boolean;
  /**
   * The account was enabled from the web before (an audited enable). The
   * first enable drops the updates Telegram queued by default; later ones
   * keep them.
   */
  everEnabled: boolean;
  /** ADR 092: the owner's Telegram Business account, run by the platform bot. */
  business?: true;
  createdAt: Date;
}

/** Audit action of a web enable; its history decides `everEnabled`. */
export const TELEGRAM_ENABLED_ACTION = 'channel.telegram_enabled';

/** Ids among `ids` (one tenant) that were enabled from the web before. */
export async function enabledBefore(
  prisma: Pick<PrismaService, 'auditEvent'>,
  tenantId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.auditEvent.findMany({
    where: {
      tenantId,
      action: TELEGRAM_ENABLED_ACTION,
      entityType: 'channel_account',
      entityId: { in: [...ids] },
    },
    select: { entityId: true },
    distinct: ['entityId'],
  });
  return new Set(rows.map((row) => row.entityId));
}

export interface ChannelRow {
  id: string;
  channelType: string;
  displayName: string | null;
  status: 'ACTIVE' | 'DISABLED';
  agentMode: AgentModeValue;
  isTestAccount: boolean;
  operatorChatId: string | null;
  commentReplies?: boolean;
  commentKeywords?: string[];
  externalAccountId?: string;
  createdAt: Date;
}

/** The one policy source (agent-mode.ts), under the name the controllers use. */
export { agentModePolicyFrom as policyFrom } from '../agent/agent-mode.js';

/**
 * Credentials count as "ui" only with both secrets saved (token and webhook
 * secret); the environment bot counts for the one account it names. An
 * Instagram account has only its saved access token (no environment source).
 */
export function credentialSource(
  row: { id: string; channelType?: string },
  savedPurposes: ReadonlySet<string>,
  config: ConfigService<AppEnvironment, true>,
): CredentialSource {
  if (row.channelType === 'facebook')
    return savedPurposes.has('facebook_page_access_token') ? 'ui' : 'none';
  if (row.channelType === 'instagram')
    return savedPurposes.has('instagram_access_token') ||
      savedPurposes.has('instagram_system_user_token')
      ? 'ui'
      : 'none';
  if (savedPurposes.has('bot_token') && savedPurposes.has('webhook_secret'))
    return 'ui';
  const served = config.get('TELEGRAM_CHANNEL_ACCOUNT_ID', { infer: true });
  const token = config.get('TELEGRAM_BOT_TOKEN', { infer: true });
  return served === row.id && token ? 'environment' : 'none';
}

export function channelModeRefusal(
  mode: AgentModeValue,
  policy: AgentModePolicy,
  account: Pick<ChannelRow, 'status' | 'isTestAccount'>,
): ChannelModeRefusal | undefined {
  if (mode !== 'OFF' && account.status !== 'ACTIVE') return 'CHANNEL_INACTIVE';
  return modeRefusalCode(mode, policy, account);
}

export function summarizeChannel(
  row: ChannelRow,
  policy: AgentModePolicy,
  source: CredentialSource,
  publicBaseUrl?: string,
  everEnabled = false,
): ChannelAccountSummary {
  const modeRefusals: ChannelAccountSummary['modeRefusals'] = {};
  for (const mode of MODES) {
    const code = channelModeRefusal(mode, policy, row);
    if (code) modeRefusals[mode] = code;
  }
  const agentMode = row.status === 'ACTIVE' ? row.agentMode : 'OFF';
  const effective = effectiveAgentModeWithReason(agentMode, policy, row);
  const business = isBusinessAccountKey(row.externalAccountId ?? '');
  return {
    id: row.id,
    channelType: row.channelType,
    displayName: row.displayName,
    status: row.status,
    agentMode,
    effectiveMode: effective.mode,
    ...(effective.reason ? { effectiveReason: effective.reason } : {}),
    modeRefusals,
    isTestAccount: row.isTestAccount,
    credentialSource: source,
    credentialsConfigured: source !== 'none',
    webhookUrl:
      row.channelType === 'telegram' && publicBaseUrl && !business
        ? `${publicBaseUrl.replace(/\/+$/u, '')}/webhooks/telegram/${row.id}`
        : null,
    operatorGroupConfigured: Boolean(row.operatorChatId),
    everEnabled,
    ...(business ? { business: true as const } : {}),
    ...(row.channelType === 'instagram'
      ? {
          commentReplies: row.commentReplies ?? false,
          commentKeywords: row.commentKeywords ?? [],
        }
      : {}),
    createdAt: row.createdAt,
  };
}
