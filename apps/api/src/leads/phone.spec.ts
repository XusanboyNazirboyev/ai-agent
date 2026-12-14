import { describe, expect, it } from 'vitest';
import {
  extractPhone,
  phoneFromCustomerText,
  usernameFromCustomerText,
  contactUsernameFromTurn,
} from './phone.js';

describe('extractPhone', () => {
  it('takes a typed number and ignores a sentence with a number in it', () => {
    expect(extractPhone('+998 90 123 45 67')).toBe('+998901234567');
    expect(extractPhone('tel: 90 123 45 67')).toBe('901234567');
    expect(
      extractPhone('Matematika kursiga yozilmoqchiman, telefonim 90 123 45 67'),
    ).toBeUndefined();
  });

  it('takes one international number out of a sentence, never two', () => {
    expect(
      extractPhone(
        '+998901234567. Dastur 1C buxgalteriya bilan integratsiya qilinadimi?',
      ),
    ).toBe('+998901234567');
    expect(
      extractPhone('Raqamim +998 (90) 123-45-67, 8 ta xodim, 2026 yilda'),
    ).toBe('+998901234567');
    expect(
      extractPhone('Menga +998901234567 yoki +998911234567 raqamiga yozing'),
    ).toBeUndefined();
    expect(
      extractPhone('Narxi 2+2 emas, 1500000 so‘mmi deb so‘rayapman'),
    ).toBeUndefined();
  });
});

describe('extractPhone: Uzbek formats, not amounts (owner 2026-12-14)', () => {
  it.each([
    ['+998 90 123 45 67', '+998901234567'],
    ['90 123 45 67', '901234567'],
    ['71-200-00-00', '712000000'],
    ['8 (90) 123-45-67', '8901234567'],
    ['89001234567', '89001234567'],
    ['+7 700 123 45 67', '+77001234567'],
  ])('takes %j', (text, expected) => {
    expect(extractPhone(text)).toBe(expected);
  });

  it.each([
    ['100 000 000'],
    ['150000000 so‘m'],
    ['90 000 000'],
    ['25 500 000 сум'],
    ['budjet 500 000 000 som'],
    ['1234567890'],
    ['0 901 234 567'],
  ])('does not take %j', (text) => {
    expect(extractPhone(text)).toBeUndefined();
  });
});

describe('phoneFromCustomerText (ADR 042: digits heard by a machine)', () => {
  it('takes a typed number as before', () => {
    expect(
      phoneFromCustomerText('90 123 45 67', {
        fromSpeech: false,
        speechDigits: 'typed',
      }),
    ).toBe('901234567');
  });

  it('does not take a number from a speech transcript until the customer types it', () => {
    expect(
      phoneFromCustomerText('77 025 07 14', {
        fromSpeech: true,
        speechDigits: 'typed',
      }),
    ).toBeUndefined();
  });

  it('takes a number from a transcript only when the owner chose to accept speech digits', () => {
    expect(
      phoneFromCustomerText('77 025 07 14', {
        fromSpeech: true,
        speechDigits: 'accept',
      }),
    ).toBe('770250714');
  });
});

describe('phoneFromCustomerText fail-safe', () => {
  it('treats an unknown policy value as typed', () => {
    expect(
      phoneFromCustomerText('77 025 07 14', {
        fromSpeech: true,
        speechDigits: undefined as unknown as 'typed',
      }),
    ).toBeUndefined();
  });
});

describe('usernameFromCustomerText', () => {
  it('takes @name and t.me links', () => {
    expect(usernameFromCustomerText('@ali_vali')).toBe('ali_vali');
    expect(usernameFromCustomerText('yozing: @Ali_Vali, rahmat')).toBe(
      'Ali_Vali',
    );
    expect(usernameFromCustomerText('https://t.me/ali_vali')).toBe('ali_vali');
    expect(usernameFromCustomerText('t.me/ali_vali')).toBe('ali_vali');
  });
  it('ignores e-mail, short and malformed names', () => {
    expect(usernameFromCustomerText('ali@gmail.com')).toBeUndefined();
    expect(usernameFromCustomerText('@abc')).toBeUndefined();
    expect(usernameFromCustomerText('@1abcde')).toBeUndefined();
    expect(usernameFromCustomerText('salom')).toBeUndefined();
  });
});

describe('contactUsernameFromTurn', () => {
  it('requires a complete handle or link when a pack requires contact', () => {
    expect(usernameFromCustomerText(' @ali_vali ', true)).toBe('ali_vali');
    expect(usernameFromCustomerText('https://t.me/ali_vali', true)).toBe(
      'ali_vali',
    );
    expect(
      usernameFromCustomerText('@ali_vali qaysi tarifda?', true),
    ).toBeUndefined();
    expect(
      contactUsernameFromTurn(
        'REQUEST_COMPLETE',
        '@ali_vali qaysi tarifda?',
        true,
      ),
    ).toBeUndefined();
  });
  it('keeps a typed @name only on the turn that completed the request', () => {
    expect(contactUsernameFromTurn('REQUEST_COMPLETE', '@ali_vali')).toBe(
      'ali_vali',
    );
    expect(contactUsernameFromTurn('NO_DATA', '@ali_vali')).toBeUndefined();
    expect(contactUsernameFromTurn(undefined, '@ali_vali')).toBeUndefined();
  });
});
