import { describe, expect, it, vi, type Mock } from 'vitest';
import type { FaqCandidate } from '../core/knowledge/faq-extractor.js';
import type { PrismaService } from '../persistence/prisma.service.js';
import { storeSuggestions } from './faq-suggestion-store.js';

const candidate = (overrides: Partial<FaqCandidate> = {}): FaqCandidate => ({
  question: 'Where are you located?',
  answer: null,
  language: 'uz',
  hasHardFact: false,
  evidence: 1,
  ...overrides,
});

function prismaFor(
  decided: unknown = null,
  pending: unknown = null,
): { prisma: PrismaService; findFirst: Mock; update: Mock; create: Mock } {
  const findFirst = vi
    .fn()
    .mockResolvedValueOnce(decided)
    .mockResolvedValueOnce(pending);
  const update = vi.fn(async () => ({}));
  const create = vi.fn(async () => ({}));
  const prisma = {
    faqSuggestion: { findFirst, update, create },
  } as unknown as PrismaService;

  return { prisma, findFirst, update, create };
}

describe('storeSuggestions', () => {
  it('clears an existing answer when later evidence identifies a hard fact', async () => {
    const db = prismaFor(null, {
      id: 'pending-suggestion',
      answer: 'We are located in Tashkent.',
    });

    const stored = await storeSuggestions(
      db.prisma,
      'tenant-a',
      'instagram-account-a',
      'IMPORT_INSTAGRAM',
      [
        candidate({
          question: 'Where are you located?',
          hasHardFact: true,
          evidence: 3,
        }),
      ],
    );

    expect(stored).toBe(1);
    expect(db.update).toHaveBeenCalledWith({
      where: { id: 'pending-suggestion' },
      data: {
        evidenceCount: { increment: 3 },
        answer: null,
        hasHardFact: true,
      },
    });
    expect(db.create).not.toHaveBeenCalled();
  });

  it('never persists an answer on a newly created hard-fact suggestion', async () => {
    const db = prismaFor();

    await storeSuggestions(
      db.prisma,
      'tenant-a',
      'instagram-account-a',
      'IMPORT_INSTAGRAM',
      [
        candidate({
          question: 'What is the price?',
          answer: 'The price is 500,000 UZS.',
          hasHardFact: true,
        }),
      ],
    );

    expect(db.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 'tenant-a',
        channelAccountId: 'instagram-account-a',
        source: 'IMPORT_INSTAGRAM',
        question: 'What is the price?',
        answer: null,
        hasHardFact: true,
      }),
    });
  });

  it('adds a safe staff answer to a pending suggestion that has no answer', async () => {
    const db = prismaFor(null, {
      id: 'pending-suggestion',
      answer: null,
    });

    await storeSuggestions(db.prisma, 'tenant-a', null, 'CONVERSATIONS', [
      candidate({
        answer: 'We are located in Tashkent.',
        hasHardFact: false,
        evidence: 2,
      }),
    ]);

    expect(db.update).toHaveBeenCalledWith({
      where: { id: 'pending-suggestion' },
      data: {
        evidenceCount: { increment: 2 },
        answer: 'We are located in Tashkent.',
      },
    });
  });

  it.each(['APPROVED', 'DISMISSED'] as const)(
    'does not reopen a previously %s suggestion',
    async (status) => {
      const db = prismaFor({ id: 'decided-suggestion', status });

      const stored = await storeSuggestions(
        db.prisma,
        'tenant-a',
        null,
        'CONVERSATIONS',
        [candidate({ answer: 'A verified answer.' })],
      );

      expect(stored).toBe(0);
      expect(db.findFirst).toHaveBeenCalledTimes(1);
      expect(db.update).not.toHaveBeenCalled();
      expect(db.create).not.toHaveBeenCalled();
    },
  );
});

describe('storeSuggestions: a hard-fact row stays blank', () => {
  it('does not restore an answer from a later safe candidate', async () => {
    const db = prismaFor(null, {
      id: 'pending-hard',
      answer: null,
      hasHardFact: true,
    });
    await storeSuggestions(db.prisma, 'tenant-a', null, 'CONVERSATIONS', [
      candidate({ answer: 'Narxi 500 dollar.', hasHardFact: false }),
    ]);
    expect(db.update).toHaveBeenCalledWith({
      where: { id: 'pending-hard' },
      data: { evidenceCount: { increment: 1 } },
    });
  });
});
