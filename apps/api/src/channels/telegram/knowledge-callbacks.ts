/**
 * ADR 111: versioned, typed callback data for the Telegram knowledge router.
 * `k1:<action>:<suggestion uuid>` (41 bytes) or `k1:p:<page>`; Telegram allows
 * 64 bytes. The id is only a pointer: the router re-checks tenant, operator,
 * role and the PENDING status on every action.
 */
export type KnowledgeAction =
  | { kind: 'approve' | 'edit' | 'dismiss'; id: string }
  | { kind: 'page'; page: number }
  // ADR 113: a typed draft from `/add`; the id is a pointer to Redis state.
  | { kind: 'save' | 'redo' | 'discard'; id: string };

const LETTER = {
  approve: 'a',
  edit: 'e',
  dismiss: 'd',
  save: 's',
  redo: 'r',
  discard: 'c',
} as const;
const KIND = {
  a: 'approve',
  e: 'edit',
  d: 'dismiss',
  s: 'save',
  r: 'redo',
  c: 'discard',
} as const;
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
  if (!(letter && Object.hasOwn(KIND, letter))) return undefined;
  const id = value.toLowerCase();
  return UUID.test(id)
    ? { kind: KIND[letter as keyof typeof KIND], id }
    : undefined;
}

export type KnowledgeCommand =
  'help' | 'pending' | 'cancel' | 'add' | 'knowledge';

/** One of the commands, optionally addressed (`/pending@bot`); nothing else. */
export function parseKnowledgeCommand(
  text: string,
): KnowledgeCommand | undefined {
  const match =
    /^\/(help|pending|cancel|add|knowledge)(?:@[A-Za-z0-9_]{1,64})?$/iu.exec(
      text.trim(),
    );
  return match ? (match[1]!.toLowerCase() as KnowledgeCommand) : undefined;
}
