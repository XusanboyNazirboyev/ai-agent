// Uzbek numbers ("90 123 45 67", with or without 998), or a domestic 7/8
// one. A foreign number needs "+"; other digit runs are amounts or ids.
const LOCAL_NUMBER = /^(?:998|8)?[2-9]\d{8}$|^[78]\d{10}$/u;
const MONEY =
  /so.?m(?![a-z])|sum(?![a-z])|сум|сўм|usd|\$|dollar|доллар|(?:[ .,]000){2}(?!\d)/iu;

/**
 * Extracts a phone number the customer typed. Conservative on purpose: the
 * message must be essentially a phone number (digits, +, spaces, dashes,
 * brackets, an optional short label) in an Uzbek or "+" international form,
 * or a sentence holding exactly one international (+) number. Nothing is
 * invented or completed; an uncertain message yields undefined.
 */
export function extractPhone(text: string): string | undefined {
  const digits = text.replace(/\D/gu, '');
  // A short label ("my phone:") is fine; a sentence with a long number in it
  // is not. Letters must stay few and clearly outnumbered by digits.
  const letters = text.replace(/[^\p{L}]/gu, '');
  const plus = /\+\s*\(?\d/u.test(text);
  if (
    digits.length >= 9 &&
    digits.length <= 15 &&
    letters.length <= 24 &&
    digits.length * 2 >= letters.length &&
    (plus || (LOCAL_NUMBER.test(digits) && !MONEY.test(text)))
  )
    return `${plus ? '+' : ''}${digits}`;
  // Inside a sentence only one international number ("+998 90 …") is
  // unambiguous; a local one there could be any other number (sim soft-08).
  const international = [...text.matchAll(/(?<!\d)\+\s*\(?\d[\d\s()-]*\d/gu)]
    .map((match) => match[0].replace(/\D/gu, ''))
    .filter((found) => found.length >= 10 && found.length <= 15);
  return international.length === 1 ? `+${international[0]}` : undefined;
}

/**
 * What happens to digits that a machine heard (ADR 042). `typed` (default):
 * a phone number is taken only from text the customer typed; one in a
 * speech transcript waits until the customer writes it (the first stored
 * phone is never replaced, so a misheard one would stay). `accept`: the
 * transcript is used like typed text (the behaviour before this setting).
 */
export type SpeechDigitsPolicy = 'typed' | 'accept';

export function phoneFromCustomerText(
  text: string,
  options: {
    /** The text is, or contains, a speech-to-text transcript. */
    readonly fromSpeech: boolean;
    readonly speechDigits: SpeechDigitsPolicy;
  },
): string | undefined {
  // Fail safe: only an explicit `accept` lets speech digits through.
  if (options.fromSpeech && options.speechDigits !== 'accept') return undefined;
  return extractPhone(text);
}

/**
 * A Telegram @username (or t.me link) the customer typed as a contact.
 * Telegram rules: 5-32 chars, starts with a letter. An e-mail (x@y.z) is not one.
 */
export function usernameFromCustomerText(
  text: string,
  standalone = false,
): string | undefined {
  if (standalone)
    return /^(?:@|(?:https?:\/\/)?t\.me\/)([A-Za-z][A-Za-z0-9_]{4,31})$/iu.exec(
      text.trim(),
    )?.[1];
  const m =
    /(?:^|[^\w@.])@([A-Za-z][A-Za-z0-9_]{4,31})(?![\w@]|\.\w)/u.exec(text) ??
    /(?:^|[^\w])(?:https?:\/\/)?t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})(?![\w])/iu.exec(
      text,
    );
  return m?.[1];
}

/**
 * ADR 102: a typed @name is the customer's own contact only on the turn that
 * answered the contact question and completed the request; elsewhere it may
 * name someone else ("write to @friend").
 */
export function contactUsernameFromTurn(
  handover: string | undefined,
  text: string,
  standalone = false,
): string | undefined {
  return handover === 'REQUEST_COMPLETE'
    ? usernameFromCustomerText(text, standalone)
    : undefined;
}
