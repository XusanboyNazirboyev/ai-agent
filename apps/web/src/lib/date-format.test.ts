import { describe, expect, it } from 'vitest';
import { dateFormat } from './date-format';

const at = new Date('2026-12-01T20:30:00Z'); // 2 Dec 01:30 in Tashkent
const tz = { timeZone: 'Asia/Tashkent' } as const;
const uz = (o: Intl.DateTimeFormatOptions): string =>
  dateFormat('uz-Latn', { ...tz, ...o }).format(at);

describe('dateFormat in Uzbek (no browser Uzbek data needed)', () => {
  it('writes month and weekday names in Uzbek, in the given zone', () => {
    expect(uz({ dateStyle: 'medium' })).toBe('2-dek, 2026');
    expect(uz({ day: 'numeric', month: 'short' })).toBe('2-dek');
    expect(uz({ month: 'short' })).toBe('dek');
    expect(uz({ day: 'numeric', month: 'long', year: 'numeric' })).toBe(
      '2-dekabr, 2026',
    );
    expect(uz({ weekday: 'short' })).toBe('Chor');
    expect(uz({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).toBe(
      '01:30',
    );
    expect(uz({ dateStyle: 'short', timeStyle: 'short' })).toBe(
      '02.12.2026, 01:30',
    );
    expect(uz({ dateStyle: 'medium', timeStyle: 'short' })).toBe(
      '2-dek, 2026, 01:30',
    );
  });

  it('leaves other languages to Intl', () => {
    expect(dateFormat('en', { ...tz, dateStyle: 'medium' }).format(at)).toBe(
      'Dec 2, 2026',
    );
  });
});
