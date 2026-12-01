import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../persistence/prisma.service.js';
import type { InstagramVideoAnalyzer } from '../instagram/instagram-video-analyzer.js';
import { TelegramPhotoContext } from './telegram-photo-context.js';
import { pendingTelegramPhoto } from './telegram-photo.js';
import type { TelegramSender } from './telegram-sender.js';

const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00);
const turn = {
  tenantId: 'tenant-a',
  conversationId: 'conversation-a',
  channelAccountId: 'telegram-a',
  messages: [
    { id: 'message-1' },
    { id: 'message-2', richContent: pendingTelegramPhoto('file-2') },
  ],
};

function setup(
  imagesEnabled = true,
  file: Uint8Array | null = JPEG,
): {
  context: TelegramPhotoContext;
  analyze: ReturnType<typeof vi.fn>;
  downloadFile: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
} {
  const analyze = vi.fn(async () => 'A white kitchen cabinet.');
  const downloadFile = vi.fn(async () => file);
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const context = new TelegramPhotoContext(
    { message: { updateMany } } as unknown as PrismaService,
    { downloadFile } as unknown as TelegramSender,
    { imagesEnabled, analyze } as unknown as InstagramVideoAnalyzer,
  );
  return { context, analyze, downloadFile, updateMany };
}

describe('Telegram photo context (owner 2026-12-01)', () => {
  it('downloads the photo with the channel’s own bot and stores only the observation', async () => {
    const s = setup();
    expect(await s.context.forTurn(turn)).toEqual({
      observation: 'A white kitchen cabinet.',
    });
    expect(s.downloadFile).toHaveBeenCalledWith(
      'file-2',
      5 * 1024 * 1024,
      'telegram-a',
    );
    expect(s.analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: 'message-2',
        imageType: 'image/jpeg',
      }),
    );
    expect(s.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'message-2',
          tenantId: 'tenant-a',
          richContent: { path: ['state'], equals: 'pending' },
        }),
        data: {
          richContent: {
            kind: 'telegram_photo',
            state: 'analyzed',
            observation: 'A white kitchen cabinet.',
          },
        },
      }),
    );
  });

  it('marks an unreadable file unavailable and answers without it', async () => {
    const s = setup(true, Uint8Array.of(0x47, 0x49, 0x46));
    expect(await s.context.forTurn(turn)).toEqual({});
    expect(s.analyze).not.toHaveBeenCalled();
    expect(s.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          richContent: { kind: 'telegram_photo', state: 'unavailable' },
        },
      }),
    );
  });

  it('sends nothing while photo analysis is off, and ignores turns without a photo', async () => {
    const off = setup(false);
    expect(await off.context.forTurn(turn)).toEqual({});
    expect(off.downloadFile).not.toHaveBeenCalled();
    expect(
      await setup().context.forTurn({ ...turn, messages: [{ id: 'm' }] }),
    ).toBeUndefined();
  });
});
