import { describe, expect, it } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../persistence/prisma.service.js';
import { ContactErasureService } from './contact-erasure.service.js';

/** Records every call; the real rows are covered by the integration spec. */
function fakePrisma(contact: { id: string } | null): {
  client: PrismaService;
  calls: string[];
} {
  const calls: string[] = [];
  const results: Record<string, unknown> = {
    'contact.findFirst': contact,
    'conversation.findMany': [{ id: 'c1' }],
    'message.count': 3,
  };
  const tx: unknown = new Proxy(
    {
      // Raw SQL: the merged-person copy clearing (ADR 052 slice D).
      $queryRaw: (): Promise<unknown[]> => {
        calls.push('raw');
        return Promise.resolve([]);
      },
    } as Record<string, unknown>,
    {
      get: (target, model: string) =>
        target[model] ??
        new Proxy(
          {},
          {
            get: (_, op: string) => (): Promise<unknown> => {
              calls.push(`${model}.${op}`);
              const key = `${model}.${op}`;
              return Promise.resolve(key in results ? results[key] : {});
            },
          },
        ),
    },
  );
  const client = {
    $transaction: (fn: (t: unknown) => unknown): unknown => fn(tx),
  } as unknown as PrismaService;
  return { client, calls };
}

describe('ContactErasureService (unit, ADR 115)', () => {
  it('deletes the contact and everything of theirs, then audits', async () => {
    const { client, calls } = fakePrisma({ id: 'u1' });
    await expect(
      new ContactErasureService(client).erase('t1', 'u1', 'op1'),
    ).resolves.toEqual({
      contactId: 'u1',
      conversations: 1,
      messagesDeleted: 3,
    });
    // Restrict keys: leads and quotes go before the conversation, it before
    // the contact.
    const order = [
      'leadTag.deleteMany',
      'lead.deleteMany',
      'appointment.deleteMany',
      'booking.deleteMany',
      'quote.deleteMany',
      'callRecording.deleteMany',
      'conversation.deleteMany',
      'contact.deleteMany',
    ];
    expect(calls.filter((call) => call.endsWith('.deleteMany'))).toEqual(order);
    // Merged-away person copies are cleared in the same transaction.
    expect(calls).toContain('raw');
    expect(calls).toContain('auditEvent.create');
  });

  it('throws when contact is not found in tenant', async () => {
    const { client, calls } = fakePrisma(null);
    await expect(
      new ContactErasureService(client).erase('t1', 'missing', 'op1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(calls).toEqual(['contact.findFirst']);
  });
});
