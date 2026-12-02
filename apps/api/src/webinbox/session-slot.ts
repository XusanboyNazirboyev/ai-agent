import { HttpException, HttpStatus } from '@nestjs/common';

/** Gmail-like accounts in one browser: slot 0 keeps the legacy cookie names. */
export const MAX_SLOTS = 5;
export const SLOT_HEADER = 'x-session-slot';

export interface SlotRequest {
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
}

export function readCookie(
  header: string | string[] | undefined,
  name: string,
): string | undefined {
  const raw = Array.isArray(header) ? header.join(';') : header;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name)
      return part.slice(index + 1).trim();
  }
  return undefined;
}

export const sessionCookieName = (slot: number): string =>
  slot === 0 ? 'ac_session' : `ac_session_${slot}`;
export const csrfCookieName = (slot: number): string =>
  slot === 0 ? 'ac_csrf' : `ac_csrf_${slot}`;

/** Header first, then `?slot=` (EventSource cannot send headers); absent is 0, malformed is undefined. */
export function parseSlot(request: SlotRequest): number | undefined {
  const header = request.headers[SLOT_HEADER];
  const raw = header !== undefined ? header : request.query?.slot;
  if (raw === undefined) return 0;
  return typeof raw === 'string' && /^[0-4]$/.test(raw)
    ? Number(raw)
    : undefined;
}

/**
 * Slot for a fresh sign-in of `operatorId`: the tab's own slot when empty or
 * the same operator, else a slot already holding that operator, else the
 * first free one; 409 when all five are taken. Costs up to five session
 * lookups, on sign-in only.
 */
export async function pickSlot(
  request: SlotRequest,
  operatorId: string,
  resolve: (token: string) => Promise<{ operatorId: string } | undefined>,
): Promise<number> {
  const holder: (string | undefined)[] = [];
  for (let slot = 0; slot < MAX_SLOTS; slot++) {
    const token = readCookie(request.headers.cookie, sessionCookieName(slot));
    holder.push(token ? (await resolve(token))?.operatorId : undefined);
  }
  const usable = (slot: number): boolean =>
    holder[slot] === undefined || holder[slot] === operatorId;
  const preferred =
    request.headers[SLOT_HEADER] === undefined ? undefined : parseSlot(request);
  if (preferred !== undefined && usable(preferred)) return preferred;
  const same = holder.indexOf(operatorId);
  if (same >= 0) return same;
  const free = holder.findIndex((h) => h === undefined);
  if (free >= 0) return free;
  throw new HttpException(
    {
      code: 'TOO_MANY_ACCOUNTS',
      message: 'Too many signed-in accounts in this browser',
      i18nKey: 'errors.tooManyAccounts',
    },
    HttpStatus.CONFLICT,
  );
}
