import { describe, expect, it } from 'vitest';
import { knowledgeQuery, normalizeQuery } from './knowledge-query.js';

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

describe('normalizeQuery: punctuation and case never change the search', () => {
  const base = 'bilimlar bazasida qanaqa xizmatlar bor';
  it.each([
    base,
    `${base}?`,
    `${base}!`,
    `${base}.`,
    `${base}???`,
    `  ${base} ?! `,
    `${base} 🙂`,
    'BILIMLAR BAZASIDA QANAQA XIZMATLAR BOR???',
  ])('%j -> the same query', (text) => {
    expect(normalizeQuery(text)).toBe(base);
  });
  it.each([
    ['Какие услуги есть?', 'какие услуги есть'],
    ['What services do you have??', 'what services do you have'],
    ['Қандай хизматлар бор?', 'қандай хизматлар бор'],
  ])('%s keeps its words', (text, expected) => {
    expect(normalizeQuery(text)).toBe(expected);
  });
  it('keeps inner marks', () => {
    expect(normalizeQuery('VIP paket bormi? Narxi?')).toBe(
      'vip paket bormi? narxi',
    );
  });
  it('a message of marks only stays as written', () => {
    expect(normalizeQuery(' ??? ')).toBe('???');
  });
  it.each([
    ['C#', 'c#'],
    ['chegirma 50%?', 'chegirma 50%'],
    ['VIP (online)?', 'vip (online)'],
    ['@admin kim?', '@admin kim'],
  ])('%j keeps signs that belong to the words', (text, expected) => {
    expect(normalizeQuery(text)).toBe(expected);
  });
  it('folds case only', () => {
    expect(normalizeQuery('Narxi QANCHA')).toBe('narxi qancha');
  });
});
