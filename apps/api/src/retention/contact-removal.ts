import type { Prisma } from '../generated/prisma/client.js';

/**
 * Removes a contact and everything of theirs for good (ADR 115). Rows behind
 * `Restrict` keys go first; messages, handovers, notes and the rest cascade
 * from the conversation. Runs in the caller's transaction, tenant-scoped.
 */
export async function removeContact(
  tx: Prisma.TransactionClient,
  tenantId: string,
  contactId: string,
): Promise<{ conversations: number; messages: number }> {
  const conversations = await tx.conversation.findMany({
    where: { tenantId, contactId },
    select: { id: true },
  });
  const inChats = {
    tenantId,
    conversationId: { in: conversations.map((c) => c.id) },
  };
  const messages = await tx.message.count({ where: inChats });
  const leads = {
    tenantId,
    OR: [{ contactId }, { conversationId: inChats.conversationId }],
  };
  await tx.leadTag.deleteMany({ where: { tenantId, lead: leads } });
  await tx.lead.deleteMany({ where: leads });
  await tx.appointment.deleteMany({ where: { tenantId, contactId } });
  await tx.booking.deleteMany({ where: { tenantId, contactId } });
  await tx.quote.deleteMany({ where: inChats });
  // ADR 085: a call's transcript and summary are the contact's words.
  // shortcut: rows only; stored audio is deleted when audio storage lands.
  await tx.callRecording.deleteMany({ where: { tenantId, contactId } });
  await tx.conversation.deleteMany({ where: { tenantId, contactId } });
  await tx.contact.deleteMany({ where: { tenantId, id: contactId } });
  return { conversations: conversations.length, messages };
}
