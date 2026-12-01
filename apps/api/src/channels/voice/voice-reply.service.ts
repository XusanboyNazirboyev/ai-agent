import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  monthlyLlmBudgetNano,
  openPlanLimits,
} from '../../access/plan-limits.js';
import { LlmBudgetLedger } from '../../agent/llm-budget-ledger.js';
import type { AppEnvironment } from '../../config/environment.js';
import { usdToNano } from '../../core/llm/pricing.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import {
  ElevenLabsReplyTts,
  type ReplyTts,
} from '../../speech/elevenlabs-reply-tts.js';
import {
  FirstReplyTts,
  GeminiReplyTts,
  sdkTtsCall,
} from '../../speech/gemini-reply-tts.js';
import { NeuronAiReplyTts } from '../../speech/neuronai-reply-tts.js';
import { encodeToAac } from '../../speech/ogg-opus-encoder.js';
import { InstagramSender } from '../instagram/instagram-sender.js';
import { VoiceMediaStore } from './voice-media.js';
import {
  ELEVENLABS_PRICING,
  ttsCostNano,
} from '../../speech/elevenlabs-pricing.js';
import {
  TelegramApiError,
  TelegramSender,
} from '../telegram/telegram-sender.js';

/** Optional override of the reply speech engine (tests). */
export const REPLY_TTS = Symbol('REPLY_TTS');

/** ElevenLabs language codes for the conversation languages we speak. */
const LANGUAGE: Readonly<Record<string, string>> = {
  uz: 'uz',
  ru: 'ru',
  en: 'en',
};

// Owner 2026-11-23 (second call): voice only for the turn that asked for it,
// in a voice note or in text. Uzbek (Latin and Cyrillic), Russian, English.
const VOICE_REQUEST =
  /ovozli|ovoz\s*(bilan|orqali|xabar|habar|yubor|jo['ʻ‘’`]?nat)|овозли|голосов|голосом|\bvoice\b|\baudio\b|аудио/iu;

/**
 * The customer messages this reply answers: newest first, the earlier parts
 * of the same bot reply skipped, up to the previous outbound message.
 */
export function currentTurn<T extends { direction: string }>(
  recent: readonly T[],
): T[] {
  const start = recent.findIndex((m) => m.direction === 'INBOUND');
  if (start < 0) return [];
  const end = recent.findIndex(
    (m, i) => i > start && m.direction !== 'INBOUND',
  );
  return recent.slice(start, end < 0 ? undefined : end);
}

/**
 * The reply as it should be spoken (owner 2026-11-23: list bullets and clock
 * times were read wrong). Locale-neutral: list markers and markup go, line
 * breaks become sentence pauses, `18:30` becomes `18 30` (NeuronAI read
 * "18:30 da" as "18 dan 30"), and `[...]` becomes `(...)` because NeuronAI
 * acts out square-bracket tags. Prices and dates keep their digits.
 */
export function speechText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:[•·▪◦‣*-]|\d{1,2}[.)])\s+/u, '')
        .replace(/[*_#`~]/gu, '')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .map((line) => (/[.!?…:;,]$/u.test(line) ? line : `${line}.`))
    .join(' ')
    .replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/gu, '$1 $2')
    .replace(/\[/gu, '(')
    .replace(/\]/gu, ')');
}

/** A voice reply: this turn has a voice note, or asks for voice in text. */
export function wantsVoice(
  turn: ReadonlyArray<{ type: string; text: string | null }>,
): boolean {
  return turn.some(
    (message) =>
      message.type === 'VOICE' ||
      (message.type === 'TEXT' && VOICE_REQUEST.test(message.text ?? '')),
  );
}

/**
 * Voice replies (owner 2026-11-21; Instagram 2026-11-23): a customer whose
 * message was a voice note, or who asked for voice in that message, gets the
 * reply as speech. Owner 2026-12-01: speech instead of the text, not after
 * it; the text is sent only when no voice could be made or delivered
 * (quota, budget, network, a customer who refuses voice). The caller has
 * claimed the message, so it runs once per reply.
 */
@Injectable()
export class VoiceReplyService {
  private readonly logger = new Logger('VoiceReplies');
  private readonly tts: ReplyTts | null;
  private readonly mode: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: TelegramSender,
    private readonly config: ConfigService<AppEnvironment, true>,
    @Optional() @Inject(REPLY_TTS) tts?: ReplyTts,
    @Optional() private readonly ledger?: LlmBudgetLedger,
    @Optional() private readonly instagram?: InstagramSender,
    @Optional() private readonly media?: VoiceMediaStore,
  ) {
    const mode = config.get('VOICE_REPLIES', { infer: true });
    const apiKey = config.get('ELEVENLABS_API_KEY', { infer: true });
    const voiceId = config.get('VOICE_REPLY_VOICE_ID', { infer: true });
    const geminiKey = config.get('GEMINI_API_KEY', { infer: true });
    const neuronKey = config.get('NEURONAI_API_KEY', { infer: true });
    const eleven =
      apiKey && voiceId ? new ElevenLabsReplyTts({ apiKey, voiceId }) : null;
    // Owner 2026-11-21: NeuronAI's native Uzbek voice first (mode
    // `neuronai`), then Gemini, then ElevenLabs; the first audio wins.
    const neuron =
      mode === 'neuronai' && neuronKey
        ? new NeuronAiReplyTts({
            apiKey: neuronKey,
            voice: config.get('NEURONAI_TTS_VOICE', { infer: true }),
          })
        : null;
    const gemini =
      (mode === 'gemini' || mode === 'neuronai') && geminiKey
        ? new GeminiReplyTts({
            call: sdkTtsCall(geminiKey),
            model: config.get('GEMINI_TTS_MODEL', { infer: true }),
            voice: config.get('GEMINI_TTS_VOICE', { infer: true }),
          })
        : null;
    this.mode = mode;
    const chain: ReplyTts[] = [neuron, gemini, eleven].filter(
      (engine) => engine !== null,
    );
    this.tts =
      tts ??
      (neuron || gemini
        ? new FirstReplyTts(chain)
        : mode === 'elevenlabs'
          ? eleven
          : null);
  }

  async deliverAsVoice(
    tenantId: string,
    messageId: string,
  ): Promise<{ readonly providerMessageId: string | null } | null> {
    if (!this.tts) return null;
    try {
      const reply = await this.prisma.message.findFirst({
        where: { id: messageId, tenantId, authorType: 'BOT' },
        select: {
          text: true,
          sequence: true,
          conversationId: true,
          providerChatId: true,
          channelAccountId: true,
          conversation: { select: { language: true } },
          channelAccount: { select: { channelType: true } },
        },
      });
      if (!reply?.text) return null;
      const channel = reply.channelAccount.channelType;
      // Telegram and Instagram speak (owner 2026-11-23); Instagram needs a
      // public URL for the audio, so nothing is synthesized without one.
      if (
        channel !== 'telegram' &&
        !(channel === 'instagram' && this.instagram && this.media)
      )
        return null;
      const recent = await this.prisma.message.findMany({
        where: {
          tenantId,
          conversationId: reply.conversationId,
          sequence: { lt: reply.sequence },
        },
        orderBy: { sequence: 'desc' },
        take: 20,
        select: { direction: true, type: true, text: true },
      });
      if (!wantsVoice(currentTurn(recent))) return null;
      const language = reply.conversation.language?.split('-')[0];
      const audio = await this.meteredSynthesize(
        tenantId,
        reply.conversationId,
        messageId,
        speechText(reply.text),
        language ? LANGUAGE[language] : undefined,
      );
      if (audio === 'BUDGET') {
        this.logger.warn(
          JSON.stringify({ event: 'voice_reply.skipped', reason: 'budget' }),
        );
        return null;
      }
      if (!audio) {
        this.logger.warn(
          JSON.stringify({ event: 'voice_reply.skipped', reason: 'tts' }),
        );
        return null;
      }
      if (channel === 'instagram') {
        const aac = await encodeToAac(audio);
        const url = aac ? await this.media!.put(aac) : null;
        if (!url) {
          this.logger.warn(
            JSON.stringify({ event: 'voice_reply.skipped', reason: 'media' }),
          );
          return null;
        }
        const sent = await this.instagram!.sendAudio(
          tenantId,
          reply.channelAccountId,
          reply.providerChatId,
          url,
        );
        return { providerMessageId: sent.messageId };
      }
      const voice = await this.sender.sendVoice(
        reply.providerChatId,
        audio,
        reply.channelAccountId,
      );
      return { providerMessageId: voice.messageId };
    } catch (error) {
      // The provider's code and reason (no customer data) say why it failed,
      // e.g. a customer who does not accept voice messages.
      this.logger.warn(
        JSON.stringify({
          event: 'voice_reply.skipped',
          reason: 'send',
          error: error instanceof Error ? error.name : 'unknown',
          ...(error instanceof TelegramApiError
            ? { code: error.errorCode, description: error.description }
            : {}),
        }),
      );
    }
    return null;
  }

  /**
   * Speech counts on the same tenant-month and conversation caps as model
   * calls: reserved before the provider call, settled after it. A refusal
   * means text only.
   * shortcut: every engine is priced at ElevenLabs' $0.04/1K chars, the
   * dearest rate in the chain (Gemini TTS ~4x cheaper; NeuronAI 0.3 UZS per
   * char, also below it); price per engine once FirstReplyTts reports which
   * engine spoke.
   */
  private async meteredSynthesize(
    tenantId: string,
    conversationId: string,
    messageId: string,
    text: string,
    languageCode: string | undefined,
  ): Promise<Uint8Array | null | 'BUDGET'> {
    const tts = this.tts!;
    if (!this.ledger) return tts.synthesize(text, languageCode);
    const monthlyCapNano = monthlyLlmBudgetNano(
      await openPlanLimits(this.prisma, tenantId),
      this.config.get('LLM_TENANT_MONTHLY_BUDGET_USD', { infer: true }),
    );
    const conversation = this.config.get('LLM_CONVERSATION_BUDGET_USD', {
      infer: true,
    });
    const costNano = ttsCostNano(ELEVENLABS_PRICING, text.length);
    const turnKey = `voice-reply:${messageId}`;
    const reservation = await this.ledger.reserve({
      tenantId,
      conversationId,
      baseInvocationId: `${turnKey}:0`,
      worstCaseNano: costNano,
      worstCaseTokens: 0,
      ...(monthlyCapNano !== undefined ? { monthlyCapNano } : {}),
      ...(conversation ? { conversationCapNano: usdToNano(conversation) } : {}),
    });
    if (!reservation.granted) return 'BUDGET';
    const started = Date.now();
    const audio = await tts.synthesize(text, languageCode).catch(() => null);
    if (!audio) {
      // Every engine failed before producing audio: nothing billable known.
      await this.ledger.release(tenantId, reservation.reservationId);
      return null;
    }
    await this.ledger.settle(tenantId, reservation.reservationId, {
      tenantId,
      conversationId,
      turnKey,
      callIndex: 0,
      purpose: 'speak',
      tier: 'FAST',
      providerId: 'reply-tts',
      model: this.mode,
      responseId: turnKey,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        estimated: true,
      },
      costNano,
      reservedNano: costNano,
      usageBasis: 'estimated',
      pricingVersion: ELEVENLABS_PRICING.version,
      durationMs: Date.now() - started,
      attempts: 1,
      outcome: 'ok',
    });
    return audio;
  }
}
