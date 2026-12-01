import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '../../config/environment.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { downloadPublicMedia } from '../voice/media-download.js';
import {
  MEDIA_DOWNLOADER,
  type MediaDownloader,
} from '../voice/voice-transcription.service.js';
import { InstagramSender } from './instagram-sender.js';
import {
  IMAGE_MIME_TYPES,
  InstagramVideoAnalyzer,
} from './instagram-video-analyzer.js';
import { INSTAGRAM_VIDEO_MAX_BYTES } from './instagram-video-clip.js';
import {
  isInstagramMediaUrl,
  readInstagramVideo,
  type InstagramVideoSource,
} from './instagram-video.js';

/** JPEG, PNG or WebP by their first bytes, for a CDN that sends no type. */
export function sniffImage(data: Uint8Array): string | undefined {
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  )
    return 'image/png';
  const ascii = (from: number, to: number): string =>
    String.fromCharCode(...data.subarray(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

interface VideoTurn {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly channelAccountId: string;
  readonly firstSequence: number;
  readonly messages: readonly {
    readonly id: string;
    readonly richContent?: Prisma.JsonValue;
  }[];
}

/** Resolve at most one video inside the existing claimed, tenant-scoped turn. */
@Injectable()
export class InstagramVideoContext {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: InstagramSender,
    private readonly analyzer: InstagramVideoAnalyzer,
    private readonly config: ConfigService<AppEnvironment, true>,
    @Optional()
    @Inject(MEDIA_DOWNLOADER)
    private readonly download: MediaDownloader = downloadPublicMedia,
  ) {}

  async forTurn(
    input: VideoTurn,
  ): Promise<{ readonly observation?: string } | undefined> {
    const videos =
      this.analyzer.enabled &&
      this.config
        .get('INSTAGRAM_VIDEO_ANALYSIS_ACCOUNT_IDS', { infer: true })
        ?.includes(input.channelAccountId);
    const images = this.analyzer.imagesEnabled;
    for (const message of [...input.messages].reverse()) {
      const video = readInstagramVideo(message.richContent);
      if (!video) continue;
      if (video.state === 'analyzed') return { observation: video.observation };
      const image = video.state === 'pending' && video.media === 'image';
      if (!(image ? images : videos) || video.state === 'unavailable')
        return {};

      const observation = await this.resolve(
        input,
        message.id,
        video.source,
        image,
      );
      await this.prisma.message.updateMany({
        where: {
          id: message.id,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          channelAccountId: input.channelAccountId,
          richContent: { path: ['state'], equals: 'pending' },
        },
        data: {
          richContent: {
            kind: 'instagram_video',
            ...(observation
              ? { state: 'analyzed', observation }
              : { state: 'unavailable' }),
            ...(image ? { media: 'image' } : {}),
          },
        },
      });
      return observation ? { observation } : {};
    }
    if (!videos && !images) return undefined;

    // A customer can share a video and type their question in the next DM.
    const recent = await this.prisma.message.findFirst({
      where: {
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        channelAccountId: input.channelAccountId,
        direction: 'INBOUND',
        sequence: { gte: input.firstSequence - 3, lt: input.firstSequence },
        createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
        richContent: { path: ['kind'], equals: 'instagram_video' },
      },
      orderBy: { sequence: 'desc' },
      select: { richContent: true },
    });
    const previous = readInstagramVideo(recent?.richContent);
    return previous?.state === 'analyzed'
      ? { observation: previous.observation }
      : undefined;
  }

  private async resolve(
    input: VideoTurn,
    messageId: string,
    source: InstagramVideoSource,
    image: boolean,
  ): Promise<string | undefined> {
    try {
      const url =
        'url' in source
          ? source.url
          : await this.sender.videoUrl(
              input.tenantId,
              input.channelAccountId,
              source.mediaId,
            );
      if (!url || !isInstagramMediaUrl(url)) return undefined;
      const media = await this.download(url, {
        maxBytes: INSTAGRAM_VIDEO_MAX_BYTES,
        timeoutMs: 5_000,
      });
      if (!media.ok) return undefined;
      const type = media.contentType ?? '';
      if (image) {
        const imageType = IMAGE_MIME_TYPES.includes(type)
          ? type
          : type === 'application/octet-stream'
            ? sniffImage(media.data)
            : undefined;
        if (!imageType) return undefined;
        return await this.analyzer.analyze({
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          messageId,
          clip: media.data,
          imageType,
        });
      }
      if (!['video/mp4', 'application/octet-stream'].includes(type))
        return undefined;
      return await this.analyzer.analyze({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        messageId,
        clip: media.data,
      });
    } catch {
      // Never include CDN URLs, provider error bodies or media in logs.
      return undefined;
    }
  }
}
