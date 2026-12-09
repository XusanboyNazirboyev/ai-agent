import { describe, expect, it } from 'vitest';
import {
  botUsername,
  generateLinkCode,
  hashLinkCode,
  linkDeepLink,
  linkExpiry,
  linkLanguage,
  linkReplyText,
  plausibleLinkCode,
  TELEGRAM_LINK_TTL_MS,
} from './telegram-link.js';

describe('personal Telegram link helpers (ADR 110)', () => {
  it('makes unique 43-character codes and stores only a 64-hex hash', () => {
    const a = generateLinkCode();
    const b = generateLinkCode();
    expect(a).not.toBe(b);
    expect(plausibleLinkCode(a)).toBe(true);
    expect(hashLinkCode(a)).toMatch(/^[0-9a-f]{64}$/u);
    expect(hashLinkCode(a)).toBe(hashLinkCode(a));
    expect(hashLinkCode(a)).not.toBe(hashLinkCode(b));
    expect(hashLinkCode(a)).not.toContain(a);
  });

  it('rejects anything that is not a link code (so group codes stay separate)', () => {
    expect(plausibleLinkCode('x'.repeat(48))).toBe(false);
    expect(plausibleLinkCode('x'.repeat(42))).toBe(false);
    expect(plausibleLinkCode('a b'.padEnd(43, 'c'))).toBe(false);
    expect(plausibleLinkCode(undefined)).toBe(false);
  });

  it('expires after exactly ten minutes', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    expect(TELEGRAM_LINK_TTL_MS).toBe(600_000);
    expect(linkExpiry(now).toISOString()).toBe('2026-12-11T10:10:00.000Z');
  });

  it('builds the deep link only from a real bot username', () => {
    expect(botUsername('@tezda_bot')).toBe('tezda_bot');
    expect(botUsername('Tezda bot')).toBeNull();
    expect(botUsername(null)).toBeNull();
    expect(linkDeepLink('tezda_bot', 'abc')).toBe(
      'https://t.me/tezda_bot?start=abc',
    );
  });

  it('answers in the Telegram language, English by default', () => {
    expect(linkLanguage('uz')).toBe('uz');
    expect(linkLanguage('ru-RU')).toBe('ru');
    expect(linkLanguage('de')).toBe('en');
    expect(linkLanguage(undefined)).toBe('en');
    expect(linkReplyText('linked', 'ru')).toContain('подключён');
    expect(linkReplyText('invalid', undefined)).toContain('expired');
  });
});
