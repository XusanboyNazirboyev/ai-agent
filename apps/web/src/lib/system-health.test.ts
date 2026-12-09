import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import ru from '../i18n/ru.json';
import uz from '../i18n/uz-Latn.json';
import {
  FACTS,
  HEALTH_CODES,
  codeKey,
  sortChecks,
  type HealthCheck,
} from './system-health';

const catalogs = { en, ru, uz } as Record<string, Record<string, string>>;

describe('system health texts (ADR 106, D22)', () => {
  it('every code of every family has title, text and next in uz, ru and en', () => {
    for (const [family, codes] of Object.entries(HEALTH_CODES))
      for (const code of codes)
        for (const part of ['title', 'text', 'next'])
          for (const [lang, catalog] of Object.entries(catalogs))
            expect(
              catalog[`health.c.${family}.${code}.${part}`],
              `${lang} ${family} ${code} ${part}`,
            ).toBeTruthy();
  });

  it('covers every code literal in the API check rules', () => {
    const source = readFileSync(
      resolve(__dirname, '../../../api/src/health/system-health.ts'),
      'utf8',
    );
    const known = new Set(Object.values(HEALTH_CODES).flat());
    const found = [...source.matchAll(/code: '([A-Za-z_]+)'/g)].map(
      (m) => m[1],
    );
    expect(found.length).toBeGreaterThan(20);
    for (const code of found) expect(known.has(code!), code).toBe(true);
  });

  it('has a label for every fact it shows', () => {
    for (const rows of Object.values(FACTS))
      for (const [name] of rows)
        expect(en[`health.fact.${name}` as never]).toBeTruthy();
  });

  it('falls back to the generic text for a code it does not know', () => {
    expect(codeKey('learning', 'SOMETHING_NEW')).toBe(
      'health.c.learning.ERROR',
    );
  });

  it('lists problems first and keeps the API order otherwise', () => {
    const c = (
      key: string,
      status: 'OK' | 'WARN' | 'FAIL' | 'IDLE',
    ): HealthCheck => ({
      key,
      status,
      code: 'OK',
      facts: {},
    });
    expect(
      sortChecks([
        c('a', 'OK'),
        c('b', 'FAIL'),
        c('c', 'IDLE'),
        c('d', 'WARN'),
      ]).map((x) => x.key),
    ).toEqual(['b', 'd', 'a', 'c']);
  });
});
