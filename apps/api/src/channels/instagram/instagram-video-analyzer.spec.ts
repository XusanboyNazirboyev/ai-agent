import {
  FinishReason,
  MediaResolution,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { LlmBudgetLedger } from '../../agent/llm-budget-ledger.js';
import type { AppEnvironment } from '../../config/environment.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import { InstagramVideoAnalyzer } from './instagram-video-analyzer.js';

// Two seconds of ISO BMFF timing, a video handler and a media payload marker.
// The tests exercise request construction and accounting with a stub provider.
const clip = Buffer.from(
  [
    '000000106674797069736f6d00000000',
    '000000486d6f6f76',
    '0000001c6d766864000000000000000000000000000003e8000007d0',
    '000000247472616b',
    '0000001c6d646961',
    '0000001468646c72000000000000000076696465',
    '000000096d64617400',
  ].join(''),
  'hex',
);
const request = {
  tenantId: 'tenant',
  conversationId: 'conversation',
  messageId: 'message',
  clip,
};

type VideoResponse = Pick<
  GenerateContentResponse,
  'text' | 'candidates' | 'usageMetadata' | 'responseId'
>;

function setup(overrides: Partial<AppEnvironment> = {}): {
  analyzer: InstagramVideoAnalyzer;
  generate: ReturnType<
    typeof vi.fn<(input: GenerateContentParameters) => Promise<VideoResponse>>
  >;
  reserve: ReturnType<typeof vi.fn<LlmBudgetLedger['reserve']>>;
  settle: ReturnType<typeof vi.fn<LlmBudgetLedger['settle']>>;
  markUnknown: ReturnType<typeof vi.fn<LlmBudgetLedger['markUnknown']>>;
} {
  const settings: Partial<AppEnvironment> = {
    INSTAGRAM_VIDEO_ANALYSIS_ENABLED: true,
    GEMINI_API_KEY: 'unused',
    LLM_TRUSTED_PROVIDERS: ['gemini'],
    LLM_TURN_BUDGET_USD: '0.02',
    LLM_TURN_TOKEN_BUDGET: 120_000,
    LLM_CONVERSATION_BUDGET_USD: '0.25',
    LLM_CONVERSATION_TOKEN_BUDGET: 1_000_000,
    ...overrides,
  };
  const config = {
    get(name: keyof AppEnvironment): AppEnvironment[keyof AppEnvironment] {
      return settings[name];
    },
  } as unknown as ConfigService<AppEnvironment, true>;
  const prisma = {
    tenantSubscription: {
      findFirst: vi.fn().mockResolvedValue({
        plan: { limits: { monthlyLlmBudgetUsd: 0.5 } },
      }),
    },
  } as unknown as PrismaService;
  const reserve = vi.fn<LlmBudgetLedger['reserve']>().mockResolvedValue({
    granted: true,
    reservationId: 'reservation',
  });
  const settle = vi.fn<LlmBudgetLedger['settle']>();
  const markUnknown = vi.fn<LlmBudgetLedger['markUnknown']>();
  const generate = vi
    .fn<(input: GenerateContentParameters) => Promise<VideoResponse>>()
    .mockResolvedValue({
      text: ' A blue bag is shown. The speaker describes the material. ',
      candidates: [{ finishReason: FinishReason.STOP }],
      responseId: 'gemini-video-response',
      usageMetadata: {
        promptTokenCount: 500,
        candidatesTokenCount: 22,
        thoughtsTokenCount: 13,
      },
    });
  return {
    analyzer: new InstagramVideoAnalyzer(
      prisma,
      config,
      { reserve, settle, markUnknown } as unknown as LlmBudgetLedger,
      generate,
    ),
    reserve,
    settle,
    markUnknown,
    generate,
  };
}

describe('InstagramVideoAnalyzer', () => {
  it('removes contact details and links before retaining an observation', async () => {
    const { analyzer, generate } = setup();
    generate.mockResolvedValueOnce({
      text: 'The screen shows example@example.test and https://example.test/offer.',
      candidates: [{ finishReason: FinishReason.STOP }],
    });
    expect(await analyzer.analyze(request)).toBe(
      'The screen shows [email] and [link]',
    );
  });

  it('sends a bounded inline MP4 on one attempt and settles audio/video usage', async () => {
    const { analyzer, reserve, generate, settle } = setup();
    expect(await analyzer.analyze(request)).toBe(
      'A blue bag is shown. The speaker describes the material.',
    );
    expect(reserve).toHaveBeenCalledWith({
      tenantId: 'tenant',
      conversationId: 'conversation',
      baseInvocationId: 'video:message:0',
      worstCaseNano: 985_600,
      worstCaseTokens: 1_408,
      conversationCapNano: 250_000_000,
      conversationCapTokens: 1_000_000,
      monthlyCapNano: 500_000_000,
    });
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.5-flash-lite',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'video/mp4',
                  data: clip.toString('base64'),
                },
                videoMetadata: { endOffset: '2.000000s', fps: 1 },
              },
              { text: expect.any(String) },
            ],
          },
        ],
        config: expect.objectContaining({
          httpOptions: { retryOptions: { attempts: 1 } },
          mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW,
          maxOutputTokens: 256,
        }),
      }),
    );
    expect(settle).toHaveBeenCalledWith(
      'tenant',
      'reservation',
      expect.objectContaining({
        purpose: 'analyze_media',
        costNano: 237_500,
        usageBasis: 'reported',
        usage: expect.objectContaining({
          inputTokens: 500,
          outputTokens: 35,
        }),
      }),
    );
  });

  it.each([
    { INSTAGRAM_VIDEO_ANALYSIS_ENABLED: false },
    { LLM_TRUSTED_PROVIDERS: [], LLM_ALLOW_REAL_CUSTOMER_DATA: true },
    { GEMINI_API_KEY: undefined },
    { LLM_TURN_TOKEN_BUDGET: 1_000 },
  ])(
    'leaves the provider and ledger untouched when the guard refuses %j',
    async (overrides) => {
      const { analyzer, reserve, generate } = setup(overrides);
      await expect(analyzer.analyze(request)).resolves.toBeUndefined();
      expect(reserve).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it('does not call Gemini without a budget reservation', async () => {
    const { analyzer, reserve, generate } = setup();
    reserve.mockResolvedValue({
      granted: false,
      reason: 'TENANT_MONTHLY_LIMIT',
    });
    await expect(analyzer.analyze(request)).resolves.toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
  });

  it('keeps billing exposure on a failed invocation and does not retry', async () => {
    const { analyzer, generate, markUnknown, settle } = setup();
    generate.mockRejectedValue(new Error('Connection lost'));
    await expect(analyzer.analyze(request)).resolves.toBeUndefined();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    expect(markUnknown).toHaveBeenCalledWith(
      'tenant',
      'reservation',
      expect.objectContaining({
        usageBasis: 'unknown',
        costNano: 0,
        attempts: 1,
      }),
    );
  });

  describe('photos (owner 2026-12-01)', () => {
    const photo = {
      ...request,
      clip: Buffer.from('ffd8ffe000104a464946', 'hex'),
      imageType: 'image/jpeg',
    };

    it('sends a photo inline at medium resolution and settles it as image', async () => {
      const { analyzer, generate, settle } = setup({
        INSTAGRAM_VIDEO_ANALYSIS_ENABLED: false,
        IMAGE_ANALYSIS_ENABLED: true,
      });
      expect(await analyzer.analyze(photo)).toBe(
        'A blue bag is shown. The speaker describes the material.',
      );
      const sent = generate.mock.calls[0]![0];
      expect(sent.config?.mediaResolution).toBe(
        MediaResolution.MEDIA_RESOLUTION_MEDIUM,
      );
      const parts = (sent.contents as { parts: object[] }[])[0]!.parts;
      expect(parts[0]).toEqual({
        inlineData: {
          mimeType: 'image/jpeg',
          data: photo.clip.toString('base64'),
        },
      });
      expect(settle.mock.calls[0]![2]).toMatchObject({
        turnKey: 'image:message',
        purpose: 'analyze_media',
      });
    });

    it('sends nothing while photo analysis is off, even with video on', async () => {
      const { analyzer, generate } = setup({ IMAGE_ANALYSIS_ENABLED: false });
      expect(await analyzer.analyze(photo)).toBeUndefined();
      expect(generate).not.toHaveBeenCalled();
    });

    it('refuses an image type Gemini does not read', async () => {
      const { analyzer, generate } = setup({ IMAGE_ANALYSIS_ENABLED: true });
      expect(
        await analyzer.analyze({ ...photo, imageType: 'image/gif' }),
      ).toBeUndefined();
      expect(generate).not.toHaveBeenCalled();
    });
  });
});
