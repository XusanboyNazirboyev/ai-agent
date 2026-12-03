import { describe, expect, it } from 'vitest';
import { knowledgeQuery } from './knowledge-query.js';

describe('knowledgeQuery', () => {
  const history = [
    { role: 'customer', text: 'Narxi qancha?' },
    { role: 'agent', text: 'Telefon raqamingizni yozing' },
  ] as const;
  it('keeps a long message as is', () => {
    expect(
      knowledgeQuery('menga hamma narsa haqida aytib bering', history),
    ).toBe('menga hamma narsa haqida aytib bering');
  });
  it('adds the previous customer message and the bot line to a short one', () => {
    expect(knowledgeQuery('nega', history)).toBe(
      'nega Narxi qancha? Telefon raqamingizni yozing',
    );
  });
  it('works without history', () => {
    expect(knowledgeQuery('nega', [])).toBe('nega');
  });
});
