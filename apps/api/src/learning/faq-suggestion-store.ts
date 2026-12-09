import type { FaqCandidate } from '../core/knowledge/faq-extractor.js';
import { questionKey } from '../core/knowledge/question-key.js';
import type { PrismaService } from '../persistence/prisma.service.js';

/**
 * Stores extracted candidates as PENDING suggestions (ADR 104): decided
 * (APPROVED/DISMISSED) questions are skipped, a pending one gains evidence.
 * Shared by the Meta import and the weekly conversation job.
 */
export async function storeSuggestions(
  prisma: PrismaService,
  tenantId: string,
  channelAccountId: string | null,
  source: 'IMPORT_INSTAGRAM' | 'IMPORT_FACEBOOK' | 'CONVERSATIONS',
  candidates: readonly FaqCandidate[],
): Promise<number> {
  let stored = 0;
  for (const c of candidates) {
    const key = questionKey(c.question);
    const decided = await prisma.faqSuggestion.findFirst({
      where: {
        tenantId,
        questionKey: key,
        status: { in: ['APPROVED', 'DISMISSED'] },
      },
      select: { id: true },
    });
    if (decided) continue;
    const merge = async (): Promise<boolean> => {
      const row = await prisma.faqSuggestion.findFirst({
        where: { tenantId, questionKey: key, status: 'PENDING' },
      });
      if (!row) return false;
      await prisma.faqSuggestion.update({
        where: { id: row.id },
        data: {
          evidenceCount: { increment: c.evidence },
          // A hard-fact observation invalidates any previously extracted
          // answer for this question until a human reviews and edits it.
          ...(c.hasHardFact
            ? { answer: null, hasHardFact: true }
            : // A row blanked for a hard fact waits for the owner's own answer.
              !row.hasHardFact && row.answer === null && c.answer
              ? { answer: c.answer }
              : {}),
        },
      });
      return true;
    };
    if (!(await merge())) {
      try {
        await prisma.faqSuggestion.create({
          data: {
            tenantId,
            channelAccountId,
            source,
            question: c.question,
            answer: c.hasHardFact ? null : c.answer,
            language: c.language,
            evidenceCount: c.evidence,
            hasHardFact: c.hasHardFact,
            questionKey: key,
          },
        });
      } catch (error) {
        // A parallel scan created the same pending row first.
        if ((error as { code?: string }).code !== 'P2002') throw error;
        await merge();
      }
    }
    stored++;
  }
  return stored;
}
