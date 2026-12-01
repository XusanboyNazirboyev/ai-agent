import { describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '../../config/environment.js';
import type { PrismaService } from '../../persistence/prisma.service.js';
import type { MediaDownload } from '../voice/media-download.js';
import type { InstagramSender } from './instagram-sender.js';
import type { InstagramVideoAnalyzer } from './instagram-video-analyzer.js';
import {
  InstagramVideoContext,
  sniffImage,
} from './instagram-video-context.js';
import {
  isInstagramMediaUrl,
  pendingInstagramVideo,
} from './instagram-video.js';

const SOURCE = 'https://scontent.cdninstagram.com/clip.mp4';
const turn = {
  tenantId: 'tenant-a',
  conversationId: 'conversation-a',
  channelAccountId: 'instagram-a',
  firstSequence: 4,
  messages: [
    {
      id: 'message-a',
      richContent: pendingInstagramVideo({ mediaId: '12345' }),
    },
  ],
};

describe('Instagram video context', () => {
  const setup = (): {
    videoUrl: ReturnType<typeof vi.fn>;
    analyze: ReturnType<typeof vi.fn>;
    download: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    context: InstagramVideoContext;
  } => {
    const videoUrl = vi.fn(async () => SOURCE);
    const analyze = vi.fn(async () => 'A person demonstrates a red bicycle.');
    const download = vi.fn(async (): Promise<MediaDownload> => ({
      ok: true,
      contentType: 'video/mp4',
      data: Uint8Array.of(1),
    }));
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const findFirst = vi.fn();
    const context = new InstagramVideoContext(
      { message: { updateMany, findFirst } } as unknown as PrismaService,
      { videoUrl } as unknown as InstagramSender,
      { enabled: true, analyze } as unknown as InstagramVideoAnalyzer,
      { get: () => ['instagram-a'] } as unknown as ConfigService<
        AppEnvironment,
        true
      >,
      download,
    );
    return { videoUrl, analyze, download, updateMany, findFirst, context };
  };

  it('reads the commented media with its own channel and stores only the observation', async () => {
    const s = setup();
    expect(await s.context.forTurn(turn)).toEqual({
      observation: 'A person demonstrates a red bicycle.',
    });
    expect(s.videoUrl).toHaveBeenCalledWith('tenant-a', 'instagram-a', '12345');
    expect(s.download).toHaveBeenCalledWith(
      SOURCE,
      expect.objectContaining({
        maxBytes: 8 * 1024 * 1024,
      }),
    );
    expect(s.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'message-a',
        tenantId: 'tenant-a',
        conversationId: 'conversation-a',
        channelAccountId: 'instagram-a',
        richContent: { path: ['state'], equals: 'pending' },
      },
      data: {
        richContent: {
          kind: 'instagram_video',
          state: 'analyzed',
          observation: 'A person demonstrates a red bicycle.',
        },
      },
    });
  });

  it('preserves the reply path when the source is a permalink or Meta refuses', async () => {
    const s = setup();
    s.videoUrl.mockRejectedValueOnce(new Error('Meta refused'));
    expect(await s.context.forTurn(turn)).toEqual({});
    const textOnly = pendingInstagramVideo({
      url: 'https://instagram.com/reel/example',
    });
    expect(
      await s.context.forTurn({
        ...turn,
        messages: [{ id: 'message-b', richContent: textOnly }],
      }),
    ).toEqual({});
    expect(s.download).not.toHaveBeenCalled();
    expect(s.analyze).not.toHaveBeenCalled();
    expect(s.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          richContent: { kind: 'instagram_video', state: 'unavailable' },
        },
      }),
    );
  });

  it('can reuse an analyzed video for the next text question within the same conversation', async () => {
    const s = setup();
    s.findFirst.mockResolvedValueOnce({
      richContent: {
        kind: 'instagram_video',
        state: 'analyzed',
        observation: 'Red bicycle',
      },
    });
    expect(await s.context.forTurn({ ...turn, messages: [] })).toEqual({
      observation: 'Red bicycle',
    });
    expect(s.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-a',
          conversationId: 'conversation-a',
          channelAccountId: 'instagram-a',
        }),
      }),
    );
    expect(s.analyze).not.toHaveBeenCalled();
  });

  it.each([
    'https://cdninstagram.com.example.test/a.mp4',
    'https://127.0.0.1/a.mp4',
    'https://scontent.cdninstagram.com:8080/a.mp4',
    'https://someone@scontent.cdninstagram.com/a.mp4',
  ])('blocks a non-provider download from %s', (url) => {
    expect(isInstagramMediaUrl(url)).toBe(false);
  });

  describe('photos (owner 2026-12-01)', () => {
    const PHOTO = 'https://scontent.cdninstagram.com/photo.jpg';
    const photoTurn = {
      ...turn,
      messages: [
        {
          id: 'message-p',
          richContent: pendingInstagramVideo({ url: PHOTO }, 'image'),
        },
      ],
    };
    const photoSetup = (
      images: boolean,
      contentType: string,
      data: Uint8Array = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0),
    ): {
      analyze: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      context: InstagramVideoContext;
    } => {
      const analyze = vi.fn(async () => 'A grey corner sofa.');
      const updateMany = vi.fn(async () => ({ count: 1 }));
      const context = new InstagramVideoContext(
        {
          message: { updateMany, findFirst: vi.fn() },
        } as unknown as PrismaService,
        {} as unknown as InstagramSender,
        {
          enabled: false,
          imagesEnabled: images,
          analyze,
        } as unknown as InstagramVideoAnalyzer,
        // No account allowlist: photos are on for every account.
        { get: () => [] } as unknown as ConfigService<AppEnvironment, true>,
        vi.fn(async (): Promise<MediaDownload> => ({
          ok: true,
          contentType,
          data,
        })),
      );
      return { analyze, updateMany, context };
    };

    it('describes a photo when photos are on, without the video allowlist', async () => {
      const s = photoSetup(true, 'image/jpeg');
      expect(await s.context.forTurn(photoTurn)).toEqual({
        observation: 'A grey corner sofa.',
      });
      expect(s.analyze).toHaveBeenCalledWith(
        expect.objectContaining({ imageType: 'image/jpeg' }),
      );
      expect(s.updateMany).toHaveBeenCalled();
    });

    it('reads the type from the bytes when the CDN sends none', async () => {
      const s = photoSetup(true, 'application/octet-stream');
      await s.context.forTurn(photoTurn);
      expect(s.analyze).toHaveBeenCalledWith(
        expect.objectContaining({ imageType: 'image/jpeg' }),
      );
    });

    it('leaves a photo unseen while photos are off', async () => {
      const s = photoSetup(false, 'image/jpeg');
      expect(await s.context.forTurn(photoTurn)).toEqual({});
      expect(s.analyze).not.toHaveBeenCalled();
    });

    it('sniffs JPEG, PNG and WebP only', () => {
      expect(sniffImage(Uint8Array.of(0x89, 0x50, 0x4e, 0x47))).toBe(
        'image/png',
      );
      expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe(
        'image/webp',
      );
      expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBeUndefined();
    });
  });
});
