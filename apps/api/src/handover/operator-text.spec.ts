import { describe, expect, it } from 'vitest';
import { operatorStrings } from './operator-text.js';

describe('health alert text (ADR 106)', () => {
  it('speaks plainly, never shows raw codes, and falls back by family', () => {
    for (const locale of ['en', 'ru', 'uz-Latn']) {
      const t = operatorStrings(locale);
      const known = t.alertHealthFail('knowledge', 'NO_DOCUMENTS');
      const learning = t.alertHealthFail('learning', 'META_rate_limited');
      const unknown = t.alertHealthFail('channel', 'SOMETHING_NEW');
      for (const text of [known, learning, unknown])
        expect(text).not.toMatch(/[A-Z]{2,}_[A-Za-z]|knowledge:|channel:/);
      expect(learning).not.toBe(unknown);
      expect(known).not.toBe(unknown);
    }
  });
});
