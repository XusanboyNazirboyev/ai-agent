/**
 * ElevenLabs TTS for voice replies (ADR 042): spend is recorded at a pinned
 * pricing version, basis `estimated`.
 * Prices: https://elevenlabs.io/pricing/api read 2026-11-09: Scribe v2
 * Realtime $0.39 per hour; v4 Turbo TTS $0.04 per 1K characters (same on
 * every plan tier listed). A new version is needed when the page changes.
 */
/** ElevenLabs TTS model used for voice replies (ADR 042). */
export const ELEVENLABS_TTS_MODEL = 'eleven_v4_turbo';

export interface SpeechPricing {
  readonly version: string;
  /** nano-USD per hour of streamed STT audio. */
  readonly sttNanoPerHour: number;
  /** nano-USD per 1,000 characters synthesized. */
  readonly ttsNanoPer1kChars: number;
}

export const ELEVENLABS_PRICING: SpeechPricing = {
  version: 'elevenlabs-2026-11-09',
  sttNanoPerHour: 390_000_000,
  ttsNanoPer1kChars: 40_000_000,
};

export function ttsCostNano(
  pricing: SpeechPricing,
  characters: number,
): number {
  return Math.ceil((characters * pricing.ttsNanoPer1kChars) / 1_000);
}
