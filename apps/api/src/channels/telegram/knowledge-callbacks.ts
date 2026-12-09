/**
 * ADR 111: versioned, typed callback data for the Telegram knowledge router.
 * `k1:<action>:<suggestion uuid>` (41 bytes) or `k1:p:<page>`; Telegram allows
 * 64 bytes. The id is only a pointer: the router re-checks tenant, operator,
 * role and the PENDING status on every action.
 */
export type KnowledgeAction =
  | { kind: 'approve' | 'edit' | 'dismiss'; id: string }
  | { kind: 'page'; page: number };

const LETTER = { approve: 'a', edit: 'e', dismiss: 'd' } as const;
const KIND = { a: 'approve', e: 'edit', d: 'dismiss' } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const PREFIX = 'k1:';

export const isKnowledgeCallback = (data: string): boolean =>
  data.startsWith(PREFIX);

export function encodeKnowledgeAction(action: KnowledgeAction): string {
  const data =
    action.kind === 'page'
      ? `${PREFIX}p:${action.page}`
      : `${PREFIX}${LETTER[action.kind]}:${action.id}`;
  if (Buffer.byteLength(data) > 64) throw new RangeError('callback too long');
  return data;
}

/** Anything that is not exactly an encoded action is `undefined`. */
export function parseKnowledgeAction(
  data: string,
): KnowledgeAction | undefined {
  const [prefix, letter, value, ...rest] = data.split(':');
  if (prefix !== 'k1' || value === undefined || rest.length > 0)
    return undefined;
  if (letter === 'p')
    return /^\d{1,4}$/u.test(value)
      ? { kind: 'page', page: Number(value) }
      : undefined;
  if (letter !== 'a' && letter !== 'e' && letter !== 'd') return undefined;
  const id = value.toLowerCase();
  return UUID.test(id) ? { kind: KIND[letter], id } : undefined;
}

/** `/help`, `/pending` or `/cancel`, optionally addressed (`/pending@bot`); nothing else. */
export function parseKnowledgeCommand(
  text: string,
): 'help' | 'pending' | 'cancel' | undefined {
  const match = /^\/(help|pending|cancel)(?:@[A-Za-z0-9_]{1,64})?$/iu.exec(
    text.trim(),
  );
  return match
    ? (match[1]!.toLowerCase() as 'help' | 'pending' | 'cancel')
    : undefined;
}
