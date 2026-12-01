import { z } from 'zod';

/** Owner 2026-12-01: a customer photo, described once by paid Gemini. */
const photo = z.discriminatedUnion('state', [
  z.object({
    kind: z.literal('telegram_photo'),
    state: z.literal('pending'),
    fileId: z.string().min(1).max(512),
  }),
  z.object({
    kind: z.literal('telegram_photo'),
    state: z.literal('analyzed'),
    observation: z.string().max(1_200),
  }),
  z.object({
    kind: z.literal('telegram_photo'),
    state: z.literal('unavailable'),
  }),
]);

export function pendingTelegramPhoto(fileId: string): {
  kind: 'telegram_photo';
  state: 'pending';
  fileId: string;
} {
  return { kind: 'telegram_photo', state: 'pending', fileId };
}

export function readTelegramPhoto(
  value: unknown,
): z.infer<typeof photo> | undefined {
  return photo.safeParse(value).data;
}
