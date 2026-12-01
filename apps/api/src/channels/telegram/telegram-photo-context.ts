import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../persistence/prisma.service.js';
import { InstagramVideoAnalyzer } from '../instagram/instagram-video-analyzer.js';
import { sniffImage } from '../instagram/instagram-video-context.js';
import { TELEGRAM_PHOTO_MAX_BYTES } from './telegram-normalizer.js';
import { readTelegramPhoto } from './telegram-photo.js';
import { TelegramSender } from './telegram-sender.js';

interface PhotoTurn {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly channelAccountId: string;
  readonly messages: readonly {
    readonly id: string;
    readonly richContent?: Prisma.JsonValue;
  }[];
}

/**
 * Owner 2026-12-01: describe the latest photo of a Telegram turn with paid
 * Gemini (medium resolution), inside the claimed, tenant-scoped turn. The
 * same analyzer, budget ledger and redaction as Instagram media (ADR 099).
 */
@Injectable()
export class TelegramPhotoContext {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: TelegramSender,
    private readonly analyzer: InstagramVideoAnalyzer,
  ) {}

  async forTurn(
    input: PhotoTurn,
  ): Promise<{ readonly observation?: string } | undefined> {
    for (const message of [...input.messages].reverse()) {
      const photo = readTelegramPhoto(message.richContent);
      if (!photo) continue;
      if (photo.state === 'analyzed') return { observation: photo.observation };
      if (photo.state === 'unavailable' || !this.analyzer.imagesEnabled)
        return {};
      const observation = await this.describe(input, message.id, photo.fileId);
      await this.prisma.message.updateMany({
        where: {
          id: message.id,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          channelAccountId: input.channelAccountId,
          richContent: { path: ['state'], equals: 'pending' },
        },
        data: {
          richContent: observation
            ? { kind: 'telegram_photo', state: 'analyzed', observation }
            : { kind: 'telegram_photo', state: 'unavailable' },
        },
      });
      return observation ? { observation } : {};
    }
    return undefined;
  }

  private async describe(
    input: PhotoTurn,
    messageId: string,
    fileId: string,
  ): Promise<string | undefined> {
    try {
      const data = await this.sender.downloadFile(
        fileId,
        TELEGRAM_PHOTO_MAX_BYTES,
        input.channelAccountId,
      );
      const imageType = data ? sniffImage(data) : undefined;
      if (!data || !imageType) return undefined;
      return await this.analyzer.analyze({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        messageId,
        clip: data,
        imageType,
      });
    } catch {
      // Never log the file URL: it holds the bot token.
      return undefined;
    }
  }
}
