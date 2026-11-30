import { describe, expect, it } from 'vitest';
import {
  INSTAGRAM_VIDEO_MAX_BYTES,
  instagramVideoDuration,
} from './instagram-video-clip.js';

function box(type: string, ...content: Uint8Array[]): Buffer {
  const size = 8 + content.reduce((sum, bytes) => sum + bytes.byteLength, 0);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(size);
  header.write(type, 4, 'ascii');
  return Buffer.concat([header, ...content]);
}

function clip(
  durationMs: number,
  options: { wideTiming?: boolean; handler?: string; scale?: number } = {},
): Uint8Array {
  const { wideTiming = false, handler = 'vide', scale = 1_000 } = options;
  const movieHeader = Buffer.alloc(wideTiming ? 32 : 20);
  movieHeader[0] = wideTiming ? 1 : 0;
  movieHeader.writeUInt32BE(scale, wideTiming ? 20 : 12);
  if (wideTiming) movieHeader.writeBigUInt64BE(BigInt(durationMs), 24);
  else movieHeader.writeUInt32BE(durationMs, 16);
  const handlerHeader = Buffer.alloc(12);
  handlerHeader.write(handler, 8, 'ascii');
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000')),
    box(
      'moov',
      box('mvhd', movieHeader),
      box('trak', box('mdia', box('hdlr', handlerHeader))),
    ),
    box('mdat', Buffer.from([0])),
  ]);
}

describe('instagramVideoDuration', () => {
  it('reads short MP4 clips with either version of movie timing', () => {
    expect(instagramVideoDuration(clip(2_450))).toBe(2.45);
    expect(instagramVideoDuration(clip(60_000, { wideTiming: true }))).toBe(60);
  });

  it('refuses audio-only, unknown duration, oversized and long clips', () => {
    expect(
      instagramVideoDuration(clip(1_000, { handler: 'soun' })),
    ).toBeUndefined();
    expect(instagramVideoDuration(clip(0))).toBeUndefined();
    expect(instagramVideoDuration(clip(1_000, { scale: 0 }))).toBeUndefined();
    expect(instagramVideoDuration(clip(60_001))).toBeUndefined();
    expect(
      instagramVideoDuration(new Uint8Array(INSTAGRAM_VIDEO_MAX_BYTES + 1)),
    ).toBeUndefined();
  });

  it('refuses an HTML payload and a truncated MP4 without throwing', () => {
    expect(
      instagramVideoDuration(Buffer.from('<html>Video</html>')),
    ).toBeUndefined();
    expect(instagramVideoDuration(clip(1_000).subarray(0, -2))).toBeUndefined();
  });
});
