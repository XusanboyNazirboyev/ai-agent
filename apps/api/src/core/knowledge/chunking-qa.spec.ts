import { describe, expect, it } from 'vitest';
import { qaPairs } from './chunking.js';

describe('qaPairs', () => {
  it('splits numbered questions, prefixed pairs and wrapped question lines', () => {
    const text = [
      'Tez-tez so‘raladigan savollar',
      '1. Viza kerakmi?',
      'Yo‘q, pasport yetarli.',
      '',
      'Savol: Bo‘lib to‘lash',
      'mumkinmi?',
      'Javob: Ha, ikki qismda.',
      'Вопрос 3: Где офис?',
      'Ответ: В центре Ташкента.',
      'Дам олиш куни ишламаймиз.',
    ].join('\n');
    expect(qaPairs(text)).toEqual({
      preamble: 'Tez-tez so‘raladigan savollar',
      pairs: [
        { question: 'Viza kerakmi?', answer: 'Yo‘q, pasport yetarli.' },
        { question: 'Bo‘lib to‘lash mumkinmi?', answer: 'Ha, ikki qismda.' },
        {
          question: 'Где офис?',
          answer: 'В центре Ташкента.\nДам олиш куни ишламаймиз.',
        },
      ],
    });
  });

  it('leaves ordinary prose alone, even with one question in it', () => {
    expect(
      qaPairs('Nega biz?\nTajribamiz katta.\n\nTo‘lov: naqd yoki karta.'),
    ).toBeUndefined();
  });
});
