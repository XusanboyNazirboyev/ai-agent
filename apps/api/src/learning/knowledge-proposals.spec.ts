import { describe, expect, it } from 'vitest';
import { proposalMessage } from './knowledge-proposals.js';

describe('proposalMessage (ADR 112)', () => {
  const titles = [
    'Narx qancha? +998 90 123 45 67',
    'ali@example.com yozdi: manzil?',
    'x'.repeat(300),
    'fourth title is dropped',
  ];
  it('shows count, source, at most 3 truncated titles and the /pending button', () => {
    const m = proposalMessage('en', {
      count: 4,
      source: 'IMPORT_INSTAGRAM',
      titles,
    });
    expect(m.text).toContain('4 (Instagram)');
    expect(m.text.split('\n')).toHaveLength(4);
    expect(m.text).not.toContain('fourth');
    expect(m.buttons).toEqual([
      [{ text: 'Review suggestions', callbackData: 'k1:p:0' }],
    ]);
  });
  it('contains no phone number or e-mail', () => {
    const { text } = proposalMessage('uz', {
      count: 3,
      source: 'CONVERSATIONS',
      titles,
    });
    expect(text).not.toMatch(/998|example\.com|@/u);
    expect(text).toContain('suhbatlar');
    expect(Math.max(...text.split('\n').map((l) => l.length))).toBeLessThan(90);
  });
  it('has ru text', () => {
    expect(
      proposalMessage('ru', { count: 1, source: 'IMPORT_FACEBOOK', titles: [] })
        .text,
    ).toContain('Facebook');
  });
});
