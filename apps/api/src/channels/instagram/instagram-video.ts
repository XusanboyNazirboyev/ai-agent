import { z } from 'zod';

const source = z.union([
  z.object({ url: z.string().max(2_000) }),
  z.object({ mediaId: z.string().regex(/^\d{1,100}$/u) }),
]);
export type InstagramVideoSource = z.infer<typeof source>;

const video = z.discriminatedUnion('state', [
  z.object({
    kind: z.literal('instagram_video'),
    state: z.literal('pending'),
    source,
    /** Owner 2026-12-01: a photo goes the same way (medium resolution). */
    media: z.literal('image').optional(),
  }),
  z.object({
    kind: z.literal('instagram_video'),
    state: z.literal('analyzed'),
    observation: z.string().max(1_200),
    media: z.literal('image').optional(),
  }),
  z.object({
    kind: z.literal('instagram_video'),
    state: z.literal('unavailable'),
    media: z.literal('image').optional(),
  }),
]);

export function pendingInstagramVideo(
  ref: InstagramVideoSource,
  media?: 'image',
): {
  kind: 'instagram_video';
  state: 'pending';
  source: InstagramVideoSource;
  media?: 'image';
} {
  return {
    kind: 'instagram_video',
    state: 'pending',
    source: ref,
    ...(media ? { media } : {}),
  };
}

export function readInstagramVideo(
  value: unknown,
): z.infer<typeof video> | undefined {
  return video.safeParse(value).data;
}

/** Fetch provider media only. A URL to a post page is not a media URL. */
export function isInstagramMediaUrl(value: string): boolean {
  if (value.length > 2_000) return false;
  try {
    const url = new URL(value);
    const { hostname } = url;
    return (
      url.protocol === 'https:' &&
      url.port === '' &&
      !url.username &&
      !url.password &&
      (hostname.endsWith('.cdninstagram.com') ||
        hostname.endsWith('.fbcdn.net') ||
        hostname === 'lookaside.fbsbx.com')
    );
  } catch {
    return false;
  }
}
