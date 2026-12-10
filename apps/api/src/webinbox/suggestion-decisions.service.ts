import { Injectable } from '@nestjs/common';
import { questionKey } from '../core/knowledge/question-key.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { FaqWriter } from './faq-writer.service.js';

/** Who decides: always re-derived server-side (a session, or a re-loaded operator). */
export interface Decider {
  readonly tenantId: string;
  readonly operatorId: string;
}

export type DecisionResult =
  'OK' | 'NOT_FOUND' | 'NOT_PENDING' | 'ANSWER_REQUIRED' | 'DUPLICATE';

export interface SuggestionEdit {
  question?: string;
  /** Empty clears the answer; a non-empty one clears `hasHardFact`. */
  answer?: string;
  language?: 'uz' | 'ru' | 'en';
}

/**
 * ADR 104/111: approve, dismiss and edit of a FAQ suggestion, shared by the
 * web controller and the Telegram knowledge router. Every transition is one
 * conditional write on `PENDING`, tenant-scoped, so a repeat never wins twice.
 */
@Injectable()
export class SuggestionDecisions {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: FaqWriter,
  ) {}

  private audit(
    by: Decider,
    action: string,
    entityId: string,
  ): Promise<unknown> {
    return this.prisma.auditEvent.create({
      data: {
        tenantId: by.tenantId,
        actorType: 'OPERATOR',
        actorId: by.operatorId,
        action,
        entityType: 'faq_suggestion',
        entityId,
        safeInputSummary: {},
      },
    });
  }

  /** Why a conditional write on a PENDING row changed nothing. */
  private async whyNot(
    tenantId: string,
    id: string,
  ): Promise<'NOT_FOUND' | 'NOT_PENDING'> {
    const row = await this.prisma.faqSuggestion.findFirst({
      where: { tenantId, id },
      select: { id: true },
    });
    return row ? 'NOT_PENDING' : 'NOT_FOUND';
  }

  async approveRow(
    by: Decider,
    row: {
      id: string;
      question: string;
      answer: string | null;
      language: string;
    },
  ): Promise<'OK' | 'NOT_PENDING' | 'ANSWER_REQUIRED'> {
    if (!row.answer) return 'ANSWER_REQUIRED';
    // Claim the row first, so a concurrent approve or dismiss gets NOT_PENDING;
    // the FAQ id is the suggestion id, so writing it again replaces it.
    const claimed = await this.prisma.faqSuggestion.updateMany({
      where: { id: row.id, tenantId: by.tenantId, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        faqDocumentId: row.id,
        decidedAt: new Date(),
      },
    });
    if (claimed.count !== 1) return 'NOT_PENDING';
    try {
      await this.writer.save(
        by,
        row.id,
        {
          question: row.question,
          answer: row.answer,
          language: ['uz', 'ru', 'en'].includes(row.language)
            ? row.language
            : null,
          regulated: false,
        },
        'knowledge.faq_created',
      );
    } catch (error) {
      await this.prisma.faqSuggestion.updateMany({
        where: { id: row.id, tenantId: by.tenantId, status: 'APPROVED' },
        data: { status: 'PENDING', faqDocumentId: null, decidedAt: null },
      });
      throw error;
    }
    await this.audit(by, 'knowledge.suggestion_approved', row.id);
    return 'OK';
  }

  async approve(by: Decider, id: string): Promise<DecisionResult> {
    const row = await this.prisma.faqSuggestion.findFirst({
      where: { tenantId: by.tenantId, id },
    });
    if (!row) return 'NOT_FOUND';
    if (row.status !== 'PENDING') return 'NOT_PENDING';
    return this.approveRow(by, row);
  }

  async dismiss(by: Decider, id: string): Promise<DecisionResult> {
    const { count } = await this.prisma.faqSuggestion.updateMany({
      where: { id, tenantId: by.tenantId, status: 'PENDING' },
      data: { status: 'DISMISSED', decidedAt: new Date() },
    });
    if (count !== 1) return this.whyNot(by.tenantId, id);
    await this.audit(by, 'knowledge.suggestion_dismissed', id);
    return 'OK';
  }

  /** The caller has already collapsed whitespace and checked the lengths. */
  async edit(
    by: Decider,
    id: string,
    { question, answer, language }: SuggestionEdit,
  ): Promise<DecisionResult> {
    let count: number;
    try {
      ({ count } = await this.prisma.faqSuggestion.updateMany({
        where: { id, tenantId: by.tenantId, status: 'PENDING' },
        data: {
          ...(question ? { question, questionKey: questionKey(question) } : {}),
          ...(answer !== undefined
            ? {
                answer: answer || null,
                ...(answer ? { hasHardFact: false } : {}),
              }
            : {}),
          ...(language ? { language } : {}),
        },
      }));
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return 'DUPLICATE';
      throw error;
    }
    if (count !== 1) return this.whyNot(by.tenantId, id);
    await this.audit(by, 'knowledge.suggestion_edited', id);
    return 'OK';
  }
}
