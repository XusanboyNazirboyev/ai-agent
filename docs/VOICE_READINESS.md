# Voice readiness (Open Question 8)

Last source review: 2026-12-01. Voice-note transcription and optional spoken replies are implemented in the current source for Telegram and Instagram. This does **not** establish that STT or TTS is enabled in a deployed environment, that current provider credentials work, or that Uzbek voice quality is production-ready. Runtime environment values were not inspected.

## What exists

- Telegram and Instagram voice messages enter the inbound pipeline as pending messages. `VoiceTranscriptionService` applies clip checks, bounded downloads, tenant-budget reservation and typed outcomes before the agent can use a transcript.
- The shared clip policy is 5 MiB, 60 seconds, OGG/MPEG/MP4/AAC/WAV, a 20-second provider timeout and a two-character minimum. After two consecutive failures the core policy recommends handover.
- `STT_PROVIDER` supports `none`, `gemini`, `groq`, `deepgram` and `ovozai`; the configured primary and available fallback keys determine the chain. The source default is `none`, so a fresh environment asks the customer to type unless configured.
- The default digit policy is `VOICE_DIGITS_POLICY=typed`: a phone number heard in a transcript is not accepted as typed contact data.
- Spoken replies are optional and default to `VOICE_REPLIES=off`; voice output requires a configured TTS mode and provider credentials. Since 2026-12-01 (owner, ADR 042 amendment) a reply that is delivered as voice is not also sent as text; the text goes only when no voice could be made or delivered.
- Provider calls, deployed settings and real-channel behavior were not tested during this review. No customer audio or paid provider call was used.
- `TranscriptionResult` may include confidence, and the core policy can mark low/unknown-confidence text for confirmation. The live inbound path currently stores usable transcript text without passing that confidence or confirmation state into the agent. This remains a correctness gap; the phone-number policy does not confirm other extracted slots or intent.

## Uzbek quality evidence and limits

- The historical nine-recording comparison in `docs/PROGRESS.md` measured Gemini `gemini-3.5-transcribe` at roughly 35–37% WER overall and 47% for Uzbek Latin; the Russian subset was roughly 9–18%. This was a small, single-speaker sample and is not a current-head provider benchmark.
- The current source comment and commit `d5f35ba5` record an owner decision to use OvozAI first after a sample comparison. A reproducible current OvozAI WER report is not present in the repository, so that comparison and any claim of word-for-word Uzbek accuracy remain unverified here.
- No Uzbek Cyrillic, mixed-language, noise-stratified or current-provider acceptance result is available in this audit. No voice language is promoted to stable by this document.

## Required before claiming support

1. Re-run the versioned comparison against consented or synthetic recordings, recording provider/model, language, script, noise, exact references, WER, slot accuracy, latency and cost.
2. Verify each provider's current API behavior, data handling, retention and pricing from its official documentation; record source URLs and access dates before changing provider configuration.
3. Confirm the deployment's selected provider and fallback configuration without exposing secret values, then run a controlled test account flow. Do not send test messages to real customers.
4. Keep failed, timed-out, empty or unsupported transcriptions out of the customer-message text; verify typed fallback and handover behavior.

## Owner decisions still needed

| Decision | Needed before |
|---|---|
| Approved current recording set and budget for a new provider comparison | Publishing current WER or latency claims |
| Data-region, retention and provider-training requirements for each configured STT/TTS service | Enabling a provider for customer audio |
| Per-tenant voice budget and rollout threshold | Enabling voice broadly |

The earlier statement that no provider was selected or that voice notes were not implemented is stale and superseded by the current source. Runtime enablement and production-quality verification remain open.
