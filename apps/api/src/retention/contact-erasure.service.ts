import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../persistence/prisma.service.js';
import {
  clearErasedMergeCopies,
  clearMergedLineage,
  clearPersonTagsAndFields,
} from '../persons/person-erasure-residue.js';
import { removeContact } from './contact-removal.js';

export interface ErasureResult {
  contactId: string;
  conversations: number;
  messagesDeleted: number;
}

@Injectable()
export class ContactErasureService {
  constructor(private readonly prisma: PrismaService) {}

  async erase(
    tenantId: string,
    contactId: string,
    actorOperatorId: string,
  ): Promise<ErasureResult> {
    return this.prisma.$transaction((tx) =>
      this.eraseInTransaction(tx, tenantId, contactId, actorOperatorId),
    );
  }

  /**
   * The erasure work of one contact, inside the caller's transaction (the
   * per-contact endpoint and the person-level erase, ADR 052 slice D, share
   * it). Nothing is committed here: a throw rolls back the whole caller.
   */
  async eraseInTransaction(
    tx: Prisma.TransactionClient,
    tenantId: string,
    contactId: string,
    actorOperatorId: string,
  ): Promise<ErasureResult> {
    const contact = await tx.contact.findFirst({
      where: { tenantId, id: contactId },
      select: { id: true, personId: true },
    });
    if (!contact) throw new NotFoundException('Contact not found');

    const removed = await removeContact(tx, tenantId, contactId);

    // ADR 052: the person copies the contact name (personal data). Clear it,
    // and mark the person deleted once none of its contacts is left.
    if (contact.personId) {
      await tx.person.updateMany({
        where: { tenantId, id: contact.personId },
        data: { displayName: null, primaryPhone: null },
      });
      const remaining = await tx.contact.count({
        where: { tenantId, personId: contact.personId, deletedAt: null },
      });
      if (remaining === 0) {
        await tx.person.updateMany({
          where: { tenantId, id: contact.personId, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        await clearPersonTagsAndFields(tx, tenantId, [contact.personId]);
        await clearMergedLineage(tx, tenantId, contact.personId);
      }
    }
    // A merged-away person row copies this contact's name: clear the copy
    // once nothing of its merge snapshot is alive (even if the survivor lives).
    await clearErasedMergeCopies(tx, tenantId, contactId);

    await tx.auditEvent.create({
      data: {
        tenantId,
        actorType: 'OPERATOR',
        actorId: actorOperatorId,
        action: 'contact.erased',
        entityType: 'contact',
        entityId: contactId,
        safeInputSummary: {
          conversations: removed.conversations,
          messagesDeleted: removed.messages,
        },
      },
    });

    return {
      contactId,
      conversations: removed.conversations,
      messagesDeleted: removed.messages,
    };
  }
}
