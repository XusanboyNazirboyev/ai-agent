import { describe, expect, it } from 'vitest';
import { pendingInstagramVideo } from '../channels/instagram/instagram-video.js';
import { pendingTelegramPhoto } from '../channels/telegram/telegram-photo.js';
import { attachmentFlag } from './inbox-read.service.js';

describe('inbox attachment label (owner 2026-12-01)', () => {
  it('says photo or video and passes on no link or observation', () => {
    expect(attachmentFlag(pendingTelegramPhoto('file-1'))).toEqual({
      photoAttachment: true,
    });
    expect(
      attachmentFlag({
        kind: 'instagram_video',
        state: 'analyzed',
        observation: 'A sofa.',
        media: 'image',
      }),
    ).toEqual({ photoAttachment: true });
    expect(
      attachmentFlag(
        pendingInstagramVideo({ url: 'https://scontent.cdninstagram.com/a' }),
      ),
    ).toEqual({ videoAttachment: true });
    expect(attachmentFlag({ kind: 'carousel' })).toEqual({});
    expect(attachmentFlag(null)).toEqual({});
  });
});
