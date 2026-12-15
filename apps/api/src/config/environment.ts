import { z } from 'zod';
import { ANY_MODEL, usdToNano } from '../core/llm/pricing.js';
import { MOCK_MODEL } from '../core/llm/scripted-llm-provider.js';
import { PRICING_CATALOG } from '../llm/pricing-catalog.js';
import { postgresEnvironmentSchema } from './postgres-config.js';
import { NEURONAI_VOICES } from '../speech/neuronai-reply-tts.js';

/** USD amount as a decimal string ("0.02"), validated exactly. */
const usdAmount = z
  .string()
  .regex(/^\d{1,6}(\.\d{1,9})?$/, 'must be a USD amount such as 0.02')
  .refine((value) => usdToNano(value) > 0, 'must be greater than zero');

const environmentSchema = postgresEnvironmentSchema
  .extend({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    /** Interface the API listens on. Deployment default stays 0.0.0.0. */
    API_HOST: z.string().min(1).default('0.0.0.0'),
    /**
     * A stream is closed after this long so proxies and load balancers never
     * keep a stale connection; the browser reconnects with Last-Event-ID.
     */
    INBOX_STREAM_MAX_MS: z.coerce
      .number()
      .int()
      .min(2000)
      .max(24 * 60 * 60 * 1000)
      .default(15 * 60 * 1000),
    /**
     * Shared secret the web server presents with the client address it
     * computed (ADR 021). Without it, logins are attributed to the TCP peer.
     */
    WEB_PROXY_SECRET: z.string().min(32).max(512).optional(),
    /** ADR 080: where "All included" enterprise enquiries go (https link, e.g. a Telegram chat). */
    PUBLIC_SALES_CONTACT_URL: z.url({ protocol: /^https$/u }).optional(),
    /** Owner 2026-11-24: the demo video at the top of the sales page (https). */
    PUBLIC_SALES_VIDEO_URL: z.url({ protocol: /^https$/u }).optional(),
    /** Owner 2026-11-24: Telegram chat the platform bot sends sales-page requests to. */
    SALES_INQUIRY_CHAT_ID: z
      .string()
      .regex(/^-?\d{1,20}$/u)
      .optional(),
    /** Login attempts allowed per client address and minute. */
    LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(20),
    /** Browser origins allowed to make state-changing inbox requests. */
    WEB_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    /** `Secure` flag of the session cookie; off only for plain-http local development. */
    SESSION_COOKIE_SECURE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    REDIS_URL: z.url().default('redis://localhost:6379'),
    TELEGRAM_CHANNEL_ACCOUNT_ID: z.uuid().optional(),
    TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,256}$/)
      .optional(),
    /**
     * ADR 080: the platform bot (tezda's own, not a tenant bot) that confirms
     * self-serve signups. All three are set together or the signup is
     * unavailable (503 SIGNUP_UNAVAILABLE). Server secrets, never logged.
     */
    PLATFORM_TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
    PLATFORM_TELEGRAM_BOT_USERNAME: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]{3,31}$/u)
      .optional(),
    PLATFORM_TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,256}$/)
      .optional(),
    /**
     * ADR 082: subscription payments through Click. SERVICE_ID, MERCHANT_ID
     * and SECRET_KEY are set together; without them the pay button is hidden
     * and the callbacks answer -8. Server secrets, never logged or returned.
     */
    CLICK_SERVICE_ID: z
      .string()
      .regex(/^\d{1,12}$/u)
      .optional(),
    CLICK_MERCHANT_ID: z
      .string()
      .regex(/^\d{1,12}$/u)
      .optional(),
    CLICK_SECRET_KEY: z.string().min(1).max(200).optional(),
    CLICK_MERCHANT_USER_ID: z
      .string()
      .regex(/^\d{1,12}$/u)
      .optional(),
    /**
     * ADR 084: Payme checkout and Merchant API. All three are set together;
     * LOGIN and KEY are server-only Basic Auth credentials and are never
     * logged or returned.
     */
    PAYME_MERCHANT_ID: z
      .string()
      .regex(/^[^;=\s]{1,100}$/u)
      .optional(),
    PAYME_LOGIN: z
      .string()
      .regex(/^[^:\s]{1,100}$/u)
      .optional(),
    PAYME_KEY: z.string().min(1).max(200).optional(),
    /**
     * The Meta app's App Secret (App Dashboard → Settings → Basic): signs the
     * Instagram webhooks and buys Unified login tokens. Server only.
     */
    INSTAGRAM_APP_SECRET: z.string().min(1).optional(),
    INSTAGRAM_VERIFY_TOKEN: z.string().min(1).optional(),
    /** Test setting for a fake Meta server; refused in production. */
    INSTAGRAM_API_BASE_URL: z.url().optional(),
    /**
     * Instagram API with Unified login (ADR 031 amendment 2026-11-05): the
     * Meta app's App ID (Settings → Basic) and the redirect URI registered in
     * the Unified login configuration (the web page
     * `/channels/instagram/callback`). With INSTAGRAM_LOGIN_CONFIG_ID and the
     * App Secret, one-click connect works; otherwise only a pasted token can
     * connect an account.
     */
    INSTAGRAM_APP_ID: z
      .string()
      .regex(/^[0-9]{1,30}$/u)
      .optional(),
    INSTAGRAM_OAUTH_REDIRECT_URI: z.url().optional(),
    /** Test setting: a fake www.facebook.com login dialog; refused in production. */
    INSTAGRAM_OAUTH_BASE_URL: z.url().optional(),
    /**
     * Configuration ID of the "Instagram API (Unified Login)" configuration
     * (App Dashboard → Instagram API → API setup with Unified login →
     * Configure your app). Required for one-click connect.
     */
    INSTAGRAM_LOGIN_CONFIG_ID: z
      .string()
      .regex(/^[0-9]{1,30}$/u)
      .optional(),
    /**
     * Messenger (ADR 040): Configuration ID of a Facebook Login for Business
     * configuration that grants Pages for Messenger (token type "User access
     * token"), and the redirect URI registered for it (the web page
     * `/channels/facebook/callback`). The Meta app's App ID and App Secret
     * are INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET (one Meta app).
     */
    FACEBOOK_LOGIN_CONFIG_ID: z
      .string()
      .regex(/^[0-9]{1,30}$/u)
      .optional(),
    FACEBOOK_OAUTH_REDIRECT_URI: z.url().optional(),
    TELEGRAM_RATE_LIMIT_PER_MINUTE: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(120),
    /**
     * Channel queue jobs (inbound turns and sends of every channel) one API
     * process works on at once. The 2026-11-18 load test (mock model, 1.5 s
     * per call) saturated at 8 with 50 customers; mind the LLM provider's
     * rate limit and the database pool before raising it.
     */
    TELEGRAM_QUEUE_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(64)
      .default(8),
    /**
     * Outbound policy for CRM connectors. `permissive` (private/loopback
     * destinations and plain http, still DNS-pinned) is for a developer's own
     * machine only and is refused in production.
     */
    CONNECTOR_OUTBOUND_POLICY: z
      .enum(['strict', 'permissive'])
      .default('strict'),
    /**
     * `on` registers the mock connector (fictional courses and prices) even
     * with NODE_ENV=production, for a staging server that holds test data
     * only (ADR 035 amendment 6). Never on a server real customers write to.
     */
    CONNECTOR_DEMO_CATALOG: z.enum(['off', 'on']).default('off'),
    /** Scheduled catalog sync per active connector; 0 disables scheduling. */
    CATALOG_SYNC_INTERVAL_MINUTES: z.coerce
      .number()
      .int()
      .min(0)
      .max(1_440)
      .default(60),
    /** A running sync without a heartbeat for this long is recovered as FAILED. */
    CATALOG_SYNC_STALE_AFTER_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3_600)
      .default(300),
    /** Catalogs larger than this fail instead of being truncated. */
    CATALOG_SYNC_MAX_ITEMS: z.coerce
      .number()
      .int()
      .min(1)
      .max(100_000)
      .default(5_000),
    /**
     * LLM provider. `mock` is deterministic and offline (development, CI);
     * `anthropic` calls the Claude API and requires ANTHROPIC_API_KEY. There
     * is no automatic fallback between providers.
     */
    LLM_PROVIDER: z
      .enum(['mock', 'anthropic', 'openai-compatible', 'routed'])
      .default('mock'),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /**
     * openai-compatible: Chat Completions base URL (".../chat/completions"
     * is appended), optional bearer key, and the model per tier.
     */
    /** routed: optional JSON routing policy replacing the built-in default. */
    LLM_ROUTING_POLICY_FILE: z.string().min(1).optional(),
    LLM_BASE_URL: z.url().optional(),
    LLM_API_KEY: z.string().min(1).optional(),
    /**
     * ADR 042: speech-to-text for customer voice notes. `none` (default)
     * answers every voice note with "please type"; `gemini` uses
     * gemini-3.5-transcribe with STT_API_KEY (a paid-tier Gemini key);
     * `groq` (owner 2026-11-21) uses Groq Whisper first and falls back to
     * Gemini, then ElevenLabs, when Groq fails or hears nothing.
     */
    STT_PROVIDER: z
      .enum(['none', 'gemini', 'groq', 'deepgram', 'ovozai'])
      .default('none'),
    /** `deepgram`: Nova-3 forced to Uzbek first, then Groq, then Gemini. */
    DEEPGRAM_API_KEY: z.string().min(1).optional(),
    /** `ovozai`: OvozAI first, then the Deepgram (or Groq, Gemini) chain. */
    OVOZAI_API_KEY: z.string().min(1).optional(),
    /** Groq key (also read by the `groq` LLM provider preset). */
    GROQ_API_KEY: z.string().min(1).optional(),
    STT_MODEL: z.string().min(1).max(100).default('gemini-3.5-transcribe'),
    STT_API_KEY: z.string().min(1).optional(),
    /**
     * The project's Gemini key (also read by the `gemini` provider preset).
     * Voice-note STT uses it when STT_API_KEY is not set; it must be a
     * paid-tier key (the free tier may use content to improve products).
     */
    GEMINI_API_KEY: z.string().min(1).optional(),
    /**
     * ADR 048 amendment (owner 2026-12-01): console admins are offered two-
     * step sign-in instead of being forced; `true` restores the old rule.
     */
    PLATFORM_MFA_REQUIRED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    INSTAGRAM_VIDEO_ANALYSIS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /**
     * Owner 2026-12-01: customer photos (Instagram, Telegram) are described by
     * paid Gemini Flash-Lite at medium resolution (about 560 tokens a photo).
     */
    IMAGE_ANALYSIS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Accounts whose operators have enabled paid Gemini video analysis. */
    INSTAGRAM_VIDEO_ANALYSIS_ACCOUNT_IDS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.uuid()).max(1_000)),
    /**
     * REV-03: worst-case cost per audio minute reserved on the tenant's LLM
     * budget before each transcription (4x the provider's own ~$0.005/min
     * estimate); the reported tokens are recorded afterwards.
     */
    STT_WORST_CASE_USD_PER_MINUTE: usdAmount.default('0.02'),
    /**
     * ADR 042: digits a machine heard. `typed` (default): a phone number is
     * taken only from text the customer typed, never from a voice-note
     * transcript; `accept`: transcripts are used like typed text.
     */
    VOICE_DIGITS_POLICY: z.enum(['typed', 'accept']).default('typed'),
    /**
     * ADR 042: backup speech-to-text when Gemini errors or times out.
     * `elevenlabs` (default) is active only when ELEVENLABS_API_KEY is set.
     */
    STT_FALLBACK: z.enum(['none', 'elevenlabs']).default('elevenlabs'),
    ELEVENLABS_API_KEY: z.string().min(1).optional(),
    /**
     * Voice replies (owner 2026-11-21): when the customer's last message was a
     * voice note, the bot's text reply is also sent as speech. `elevenlabs`
     * needs ELEVENLABS_API_KEY and VOICE_REPLY_VOICE_ID; `off` by default.
     */
    VOICE_REPLIES: z
      .enum(['off', 'elevenlabs', 'gemini', 'neuronai'])
      .default('off'),
    /**
     * `neuronai`: NeuronAI's native Uzbek voice first (Uzbek replies only),
     * then Gemini TTS when GEMINI_API_KEY is set, then ElevenLabs.
     */
    NEURONAI_API_KEY: z.string().min(1).optional(),
    NEURONAI_TTS_VOICE: z.enum(NEURONAI_VOICES).default('kamola'),
    /** `gemini`: Gemini TTS first (paid GEMINI_API_KEY), ElevenLabs after it. */
    GEMINI_TTS_MODEL: z
      .string()
      .min(1)
      .max(100)
      .default('gemini-3.8-flash-lite-tts'),
    GEMINI_TTS_VOICE: z
      .string()
      .regex(/^[A-Za-z]{2,40}$/u)
      .default('Kore'),
    VOICE_REPLY_VOICE_ID: z
      .string()
      .regex(/^[A-Za-z0-9]{10,40}$/u)
      .optional(),
    LLM_MODEL_FAST: z.string().min(1).max(100).optional(),
    LLM_MODEL_STRONG: z.string().min(1).max(100).optional(),
    LLM_STRUCTURED_OUTPUT: z
      .enum(['json_schema', 'json_object'])
      .default('json_schema'),
    LLM_MAX_TOKENS_PARAM: z
      .enum(['max_tokens', 'max_completion_tokens'])
      .default('max_tokens'),
    /**
     * openai-compatible only: sent as `reasoning_effort` when set. Gemini's
     * OpenAI-compatible endpoint documents minimal, low, medium and high
     * (https://aistudio.google.com/docs/openai, read 2026-11-04). Unset, the
     * model's default thinking applies; with gemini-3.8-flash that ended about
     * a third of the extraction calls as truncated (2026-11-04 measurement).
     */
    LLM_REASONING_EFFORT: z
      .enum(['minimal', 'low', 'medium', 'high'])
      .optional(),
    /**
     * Latency experiment 2026-11-10: `reasoning_effort` for FAST (extraction)
     * calls only; replies keep LLM_REASONING_EFFORT. Unset = no change. In
     * routed mode it goes to Gemini, and to Groq unless it is `minimal`
     * (Groq rejects `minimal`).
     */
    LLM_FAST_REASONING_EFFORT: z
      .enum(['minimal', 'low', 'medium', 'high'])
      .optional(),
    /** Client-side limits to stay inside a provider quota (any provider). */
    LLM_RATE_LIMIT_RPM: z.coerce.number().int().min(1).max(100_000).optional(),
    LLM_RATE_LIMIT_TPM: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(100_000_000)
      .optional(),
    LLM_RATE_LIMIT_RPD: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000_000)
      .optional(),
    LLM_RATE_LIMIT_MAX_WAIT_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(60_000)
      .default(5_000),
    /**
     * Data protection: providers allowed to receive real customer data
     * without the override. Default only the offline mock. Free tiers may
     * use prompts to improve their products.
     */
    LLM_TRUSTED_PROVIDERS: z
      .string()
      .default('mock')
      .transform((value) =>
        value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),
    LLM_ALLOW_REAL_CUSTOMER_DATA: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    LLM_FAST_MODEL: z.string().min(1).default('claude-haiku-5-5'),
    LLM_STRONG_MODEL: z.string().min(1).default('claude-haiku-5-5'),
    LLM_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
    LLM_PRICING_VERSION: z.string().min(1).default('anthropic-2026-10-23'),
    /** ADR 050: refuse to start when the database role bypasses RLS. */
    REQUIRE_RLS_APP_ROLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** RLS enforcement plan: off (default) | warn | strict. */
    RLS_CONTEXT_MODE: z.enum(['off', 'warn', 'strict']).default('off'),
    /**
     * RLS plan S3: the privileged connection (table owner) for cross-tenant
     * work. Unset: the main connection is used, as today. Host, port,
     * database and SSL mode default to the main ones.
     */
    POSTGRES_ADMIN_USER: z.string().min(1).optional(),
    POSTGRES_ADMIN_PASSWORD: z.string().min(1).optional(),
    POSTGRES_ADMIN_HOST: z.string().trim().min(1).optional(),
    POSTGRES_ADMIN_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    POSTGRES_ADMIN_DATABASE: z.string().trim().min(1).optional(),
    POSTGRES_ADMIN_SSL_MODE: z
      .enum(['disable', 'require', 'verify-full'])
      .optional(),
    LLM_REQUEST_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(20_000),
    LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    // Provisional, owner-unapproved limits; see docs/LLM_PROVIDER_EVALUATION.md.
    LLM_MAX_OUTPUT_TOKENS: z.coerce
      .number()
      .int()
      .min(256)
      .max(4_096)
      .default(1_024),
    LLM_MAX_INPUT_BYTES: z.coerce
      .number()
      .int()
      .min(4_000)
      .max(200_000)
      .default(48_000),
    LLM_MAX_CALLS_PER_TURN: z.coerce.number().int().min(1).max(12).default(6),
    LLM_MAX_TOOL_ROUNDS: z.coerce.number().int().min(0).max(6).default(3),
    LLM_MAX_TOOL_CALLS_PER_TURN: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(6),
    LLM_TURN_BUDGET_USD: usdAmount.default('0.02'),
    LLM_CONVERSATION_BUDGET_USD: usdAmount.default('0.25'),
    LLM_TENANT_MONTHLY_BUDGET_USD: usdAmount.optional(),
    /** Token caps (input + output); they also bound zero-priced models. */
    LLM_TURN_TOKEN_BUDGET: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(10_000_000)
      .default(120_000),
    LLM_CONVERSATION_TOKEN_BUDGET: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(100_000_000)
      .default(1_000_000),
    AGENT_TOOL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(30_000)
      .default(8_000),
    AGENT_HISTORY_MESSAGES: z.coerce.number().int().min(0).max(40).default(20),
    /** Whole-turn deadline (model + tools); on expiry the turn hands over. */
    AGENT_TURN_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(5_000)
      .max(300_000)
      .default(60_000),
    /**
     * A COMPUTING turn older than this is presumed dead and may be taken
     * over by another worker. Must exceed AGENT_TURN_TIMEOUT_MS.
     */
    AGENT_TURN_LEASE_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(900_000)
      .default(120_000),
    /** Minutes a handover may wait for an operator before the SLA alert. */
    HANDOVER_SLA_MINUTES: z.coerce.number().int().min(1).max(1_440).default(10),
    /**
     * Minutes an operator may leave the customer's latest message unanswered
     * before the conversation returns to the bot (ADR 038); 0 turns it off.
     */
    OPERATOR_IDLE_RETURN_MINUTES: z.coerce
      .number()
      .int()
      .min(0)
      .max(1_440)
      .default(2),
    /** How often overdue handovers and failed lead syncs are scanned. */
    HANDOVER_SCAN_SECONDS: z.coerce
      .number()
      .int()
      .min(5)
      .max(3_600)
      .default(30),
    /** Days an overdue subscription keeps working before it expires (ADR 047). */
    SUBSCRIPTION_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(3),
    /**
     * Embeddings for knowledge retrieval. Off until configured. The embedder
     * receives customer questions, so an untrusted provider is limited like
     * the chat providers (test accounts / explicit owner consent).
     */
    /**
     * Key for encrypting channel secrets (bot tokens) in the database, 32
     * random bytes in base64 (`openssl rand -base64 32`). Without it a bot
     * cannot be connected from the web UI. Back it up separately from the
     * database; losing it makes stored tokens unreadable. Rotation: put the
     * new key here with a new SECRETS_KEY_ID and list old ones in
     * SECRETS_PREVIOUS_KEYS as id:base64 pairs.
     */
    SECRETS_MASTER_KEY: z
      .string()
      .refine((value) => Buffer.from(value.trim(), 'base64').length === 32, {
        message: 'must be 32 bytes, base64 encoded',
      })
      .optional(),
    SECRETS_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,40}$/u)
      .optional(),
    SECRETS_PREVIOUS_KEYS: z.string().max(2000).optional(),
    /** Test double for api.telegram.org (e2e). Refused in production. */
    TELEGRAM_API_BASE_URL: z.url().optional(),
    /**
     * Test only (e2e fake portal, ADR 032): the web Bitrix24 check sends its
     * calls to this base instead of the portal. Refused in production.
     */
    BITRIX24_TEST_BASE_URL: z.url().optional(),
    /**
     * Test only (e2e fake Google, ADR 064): a shared-sheet link is read from
     * this origin instead of docs.google.com. Refused in production.
     */
    GOOGLE_SHEETS_TEST_BASE_URL: z.url().optional(),
    /** https base URL of this API as Telegram sees it (webhook target). */
    PUBLIC_BASE_URL: z
      .url()
      .refine((value) => value.startsWith('https://'), {
        message: 'must be an https URL',
      })
      .optional(),
    KNOWLEDGE_EMBEDDINGS: z
      .enum(['off', 'gemini', 'openai-compatible', 'hashing'])
      .default('off'),
    KNOWLEDGE_EMBEDDING_MODEL: z.string().min(1).max(100).optional(),
    KNOWLEDGE_EMBEDDING_BASE_URL: z.string().url().optional(),
    /** Local hour from which the daily operator digest is posted. */
    DIGEST_HOUR: z.coerce.number().int().min(0).max(23).default(9),
    /** Follow-ups to silent customers are off until the owner enables them. */
    FOLLOWUP_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    FOLLOWUP_AFTER_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    FOLLOWUP_MAX_PER_CONVERSATION: z.coerce
      .number()
      .int()
      .min(1)
      .max(3)
      .default(1),
    FOLLOWUP_MAX_PER_TENANT_PER_DAY: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(200),
    /** The daily operator digest is off until the owner enables it. */
    DIGEST_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /**
     * Phase 7.3 alerts (ADR 030): operator alerts in the tenant's Telegram
     * operator group and platform `alert.*` log lines. Off until the owner
     * enables them.
     */
    /** One-time lead backfill of older chats (ADR 057 amendment 2026-11-17). */
    LEAD_BACKFILL_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    ALERTS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Share of LLM_TENANT_MONTHLY_BUDGET_USD that triggers the budget alert. */
    ALERT_BUDGET_PERCENT: z.coerce.number().int().min(1).max(100).default(80),
    /** Leads that failed CRM sync within one hour before the alert fires. */
    ALERT_CRM_FAILURES_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(5),
    /** A pending outbox event older than this is logged as a backlog. */
    ALERT_OUTBOX_BACKLOG_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(1_440)
      .default(10),
    /** Failed agent turns within one hour before the platform alert is logged. */
    ALERT_FAILED_TURNS_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(100_000)
      .default(20),
    FOLLOWUP_QUIET_START_HOUR: z.coerce
      .number()
      .int()
      .min(0)
      .max(23)
      .default(21),
    FOLLOWUP_QUIET_END_HOUR: z.coerce.number().int().min(0).max(23).default(9),
    /** Earlier no-progress turns before the STUCK handover (spec §7.4). */
    STUCK_REPEAT_LIMIT: z.coerce.number().int().min(1).max(5).default(2),
    /** Silence (minutes) after which earlier turns stop counting toward STUCK. */
    STUCK_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  })
  .superRefine((environment, context) => {
    // Strict refuses any statement without a tenant, so the work that spans
    // tenants (sign-in, webhook routing) needs its own unwrapped connection.
    if (
      environment.RLS_CONTEXT_MODE === 'strict' &&
      !environment.POSTGRES_ADMIN_USER
    ) {
      context.addIssue({
        code: 'custom',
        path: ['POSTGRES_ADMIN_USER'],
        message: 'POSTGRES_ADMIN_USER is required when RLS_CONTEXT_MODE=strict',
      });
    }
    if (environment.VOICE_REPLIES === 'gemini' && !environment.GEMINI_API_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY is required when VOICE_REPLIES=gemini',
      });
    }
    if (
      environment.VOICE_REPLIES === 'neuronai' &&
      !environment.NEURONAI_API_KEY
    ) {
      context.addIssue({
        code: 'custom',
        path: ['NEURONAI_API_KEY'],
        message: 'NEURONAI_API_KEY is required when VOICE_REPLIES=neuronai',
      });
    }
    if (
      environment.VOICE_REPLIES === 'elevenlabs' &&
      (!environment.ELEVENLABS_API_KEY || !environment.VOICE_REPLY_VOICE_ID)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['VOICE_REPLY_VOICE_ID'],
        message:
          'ELEVENLABS_API_KEY and VOICE_REPLY_VOICE_ID are required when VOICE_REPLIES=elevenlabs',
      });
    }
    if (
      environment.STT_PROVIDER === 'gemini' &&
      !environment.STT_API_KEY &&
      !environment.GEMINI_API_KEY
    ) {
      context.addIssue({
        code: 'custom',
        path: ['STT_API_KEY'],
        message:
          'STT_API_KEY or GEMINI_API_KEY is required when STT_PROVIDER=gemini',
      });
    }
    if (environment.STT_PROVIDER === 'ovozai' && !environment.OVOZAI_API_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['OVOZAI_API_KEY'],
        message: 'OVOZAI_API_KEY is required when STT_PROVIDER=ovozai',
      });
    }
    if (
      environment.STT_PROVIDER === 'deepgram' &&
      !environment.DEEPGRAM_API_KEY
    ) {
      context.addIssue({
        code: 'custom',
        path: ['DEEPGRAM_API_KEY'],
        message: 'DEEPGRAM_API_KEY is required when STT_PROVIDER=deepgram',
      });
    }
    if (environment.STT_PROVIDER === 'groq' && !environment.GROQ_API_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['GROQ_API_KEY'],
        message: 'GROQ_API_KEY is required when STT_PROVIDER=groq',
      });
    }
    if (
      environment.GOOGLE_SHEETS_TEST_BASE_URL &&
      environment.NODE_ENV === 'production'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['GOOGLE_SHEETS_TEST_BASE_URL'],
        message:
          'GOOGLE_SHEETS_TEST_BASE_URL is a test setting and is refused in production',
      });
    }
    if (
      environment.BITRIX24_TEST_BASE_URL &&
      environment.NODE_ENV === 'production'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['BITRIX24_TEST_BASE_URL'],
        message:
          'BITRIX24_TEST_BASE_URL is a test setting and is refused in production',
      });
    }
    if (
      environment.TELEGRAM_API_BASE_URL &&
      environment.NODE_ENV === 'production'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['TELEGRAM_API_BASE_URL'],
        message:
          'TELEGRAM_API_BASE_URL is a test setting and is refused in production',
      });
    }
    if (
      environment.INSTAGRAM_API_BASE_URL &&
      environment.NODE_ENV === 'production'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['INSTAGRAM_API_BASE_URL'],
        message:
          'INSTAGRAM_API_BASE_URL is a test setting and is refused in production',
      });
    }
    if (
      environment.INSTAGRAM_OAUTH_BASE_URL &&
      environment.NODE_ENV === 'production'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['INSTAGRAM_OAUTH_BASE_URL'],
        message:
          'INSTAGRAM_OAUTH_BASE_URL is a test setting and is refused in production',
      });
    }
    if (
      environment.INSTAGRAM_OAUTH_REDIRECT_URI &&
      environment.NODE_ENV === 'production' &&
      !environment.INSTAGRAM_OAUTH_REDIRECT_URI.startsWith('https://')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['INSTAGRAM_OAUTH_REDIRECT_URI'],
        message: 'INSTAGRAM_OAUTH_REDIRECT_URI must use https in production',
      });
    }
    if (
      environment.FACEBOOK_OAUTH_REDIRECT_URI &&
      environment.NODE_ENV === 'production' &&
      !environment.FACEBOOK_OAUTH_REDIRECT_URI.startsWith('https://')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['FACEBOOK_OAUTH_REDIRECT_URI'],
        message: 'FACEBOOK_OAUTH_REDIRECT_URI must use https in production',
      });
    }
    if (
      environment.LLM_PROVIDER === 'anthropic' &&
      !environment.ANTHROPIC_API_KEY
    ) {
      context.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY is required when LLM_PROVIDER is anthropic',
      });
    }
    if (environment.LLM_PROVIDER === 'openai-compatible') {
      for (const key of [
        'LLM_BASE_URL',
        'LLM_MODEL_FAST',
        'LLM_MODEL_STRONG',
      ] as const) {
        if (!environment[key]) {
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when LLM_PROVIDER is openai-compatible`,
          });
        }
      }
      if (environment.LLM_BASE_URL) {
        const url = new URL(environment.LLM_BASE_URL);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(
          url.hostname,
        );
        // Plain http only for a local server (e.g. Ollama) outside production.
        if (
          url.protocol !== 'https:' &&
          !(
            url.protocol === 'http:' &&
            local &&
            environment.NODE_ENV !== 'production'
          )
        ) {
          context.addIssue({
            code: 'custom',
            path: ['LLM_BASE_URL'],
            message:
              'must use https (plain http is allowed only for localhost outside production)',
          });
        }
        if (url.username || url.password) {
          context.addIssue({
            code: 'custom',
            path: ['LLM_BASE_URL'],
            message: 'must not contain credentials; use LLM_API_KEY',
          });
        }
      }
    }
    if (
      environment.LLM_TURN_TOKEN_BUDGET >
      environment.LLM_CONVERSATION_TOKEN_BUDGET
    ) {
      context.addIssue({
        code: 'custom',
        path: ['LLM_TURN_TOKEN_BUDGET'],
        message: 'must not exceed LLM_CONVERSATION_TOKEN_BUDGET',
      });
    }
    if (
      environment.LLM_PROVIDER === 'routed' &&
      !PRICING_CATALOG.has(environment.LLM_PRICING_VERSION)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['LLM_PRICING_VERSION'],
        message:
          'routed requires a pricing version covering every routed model',
      });
    }
    if (!PRICING_CATALOG.has(environment.LLM_PRICING_VERSION)) {
      context.addIssue({
        code: 'custom',
        path: ['LLM_PRICING_VERSION'],
        message: 'unknown pricing version',
      });
    } else {
      const snapshot = PRICING_CATALOG.snapshot(
        environment.LLM_PRICING_VERSION,
      );
      const models: ReadonlyArray<readonly [string, string | undefined]> =
        environment.LLM_PROVIDER === 'anthropic'
          ? [
              ['LLM_FAST_MODEL', environment.LLM_FAST_MODEL],
              ['LLM_STRONG_MODEL', environment.LLM_STRONG_MODEL],
            ]
          : environment.LLM_PROVIDER === 'openai-compatible'
            ? [
                ['LLM_MODEL_FAST', environment.LLM_MODEL_FAST],
                ['LLM_MODEL_STRONG', environment.LLM_MODEL_STRONG],
              ]
            : environment.LLM_PROVIDER === 'routed'
              ? [] // every routed candidate is priced when the router is built
              : [['LLM_PROVIDER', MOCK_MODEL]];
      for (const [key, model] of models) {
        if (!model) continue;
        const pricing = snapshot.models[model] ?? snapshot.models[ANY_MODEL];
        if (!pricing) {
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `model has no price in ${environment.LLM_PRICING_VERSION}; an unpriced model cannot be budgeted`,
          });
          continue;
        }
        // Every allowed prompt must stay on the standard price tier. The
        // input estimate is UTF-8 bytes plus the tool preamble.
        const threshold = pricing.longContext?.threshold;
        const overhead = pricing.toolUseSystemPromptTokens ?? 400;
        if (
          threshold !== undefined &&
          environment.LLM_MAX_INPUT_BYTES + overhead > threshold
        ) {
          context.addIssue({
            code: 'custom',
            path: ['LLM_MAX_INPUT_BYTES'],
            message: `must keep prompts under the ${threshold}-token long-prompt price threshold of ${model}`,
          });
        }
      }
    }
    if (
      usdToNano(environment.LLM_TURN_BUDGET_USD) >
      usdToNano(environment.LLM_CONVERSATION_BUDGET_USD)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['LLM_TURN_BUDGET_USD'],
        message: 'must not exceed LLM_CONVERSATION_BUDGET_USD',
      });
    }
    if (
      environment.AGENT_TURN_LEASE_MS <
      environment.AGENT_TURN_TIMEOUT_MS + 10_000
    ) {
      context.addIssue({
        code: 'custom',
        path: ['AGENT_TURN_LEASE_MS'],
        message:
          'must exceed AGENT_TURN_TIMEOUT_MS by at least 10000 so a live turn is never taken over',
      });
    }
    if (
      environment.NODE_ENV === 'production' &&
      environment.CONNECTOR_OUTBOUND_POLICY !== 'strict'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['CONNECTOR_OUTBOUND_POLICY'],
        message: 'CONNECTOR_OUTBOUND_POLICY must be strict in production',
      });
    }
    if (
      environment.NODE_ENV === 'production' &&
      !environment.WEB_PROXY_SECRET
    ) {
      context.addIssue({
        code: 'custom',
        path: ['WEB_PROXY_SECRET'],
        message:
          'WEB_PROXY_SECRET is required in production (per-client login limits behind the web server)',
      });
    }
    if (
      environment.NODE_ENV === 'production' &&
      !environment.SESSION_COOKIE_SECURE
    ) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECURE'],
        message: 'SESSION_COOKIE_SECURE=false is refused in production',
      });
    }
    const configured = [
      environment.TELEGRAM_CHANNEL_ACCOUNT_ID,
      environment.TELEGRAM_BOT_TOKEN,
      environment.TELEGRAM_WEBHOOK_SECRET,
    ].filter(Boolean).length;
    if (configured > 0 && configured < 3) {
      context.addIssue({
        code: 'custom',
        message:
          'TELEGRAM_CHANNEL_ACCOUNT_ID, TELEGRAM_BOT_TOKEN, and TELEGRAM_WEBHOOK_SECRET must be configured together',
      });
    }
  });

export type AppEnvironment = z.infer<typeof environmentSchema>;

export function validateEnvironment(
  environment: Record<string, unknown>,
): AppEnvironment {
  return environmentSchema.parse(environment);
}
