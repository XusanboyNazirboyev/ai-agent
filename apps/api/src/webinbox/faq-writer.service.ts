import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { EmbeddingProvider } from '../core/knowledge/embedding.js';
import { FAQ_SOURCE_PREFIX } from '../core/knowledge/passage.js';
import { LlmError } from '../core/llm/llm-provider.js';
import { EMBEDDING_PROVIDER } from '../knowledge/embedding.factory.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { PrismaService } from '../persistence/prisma.service.js';
import type { InboxPrincipal } from './session.service.js';

export { FAQ_SOURCE_PREFIX };
/** Question + answer must stay one chunk (maxChars 900) so an answer is read back exactly. */
export const FAQ_QUESTION_MAX = 200;
export const FAQ_ANSWER_MAX = 600;
export const MAX_FAQ = 500;

export interface FaqToSave {
  question: string;
  answer: string;
  language?: string | null | undefined;
  regulated: boolean;
}

const failures = new Logger('KnowledgeIngest');

/**
 * A failed knowledge write as the client sees it. The reason is logged as a
 * code (never text); a rejected API key gets its own code, since trying
 * again later does not help.
 */
export function embeddingFailure(error: unknown): ServiceUnavailableException {
  const code = error instanceof LlmError ? error.code : undefined;
  failures.error(
    JSON.stringify({
      event: 'knowledge.ingest_failed',
      code: code ?? (error instanceof Error ? error.name : 'unknown'),
    }),
  );
  return code === 'LLM_AUTHENTICATION'
    ? new ServiceUnavailableException({
        code: 'EMBEDDING_KEY_INVALID',
        message: 'The embedding provider rejected its API key',
        i18nKey: 'errors.embeddingKeyInvalid',
      })
    : new ServiceUnavailableException({
        code: 'EMBEDDING_FAILED',
        message: 'The embedding provider failed',
        i18nKey: 'errors.embeddingFailed',
      });
}

/** Writes one FAQ entry as a knowledge document (ADR 019) and audits it. */
@Injectable()
export class FaqWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledge: KnowledgeService,
    @Optional()
    @Inject(EMBEDDING_PROVIDER)
    private readonly embedder: EmbeddingProvider | undefined,
  ) {}

  /** A new entry (web and Telegram): refuses past MAX_FAQ; a given id makes a repeat replace, not duplicate. */
  async create(
    principal: Pick<InboxPrincipal, 'tenantId' | 'operatorId'>,
    faq: FaqToSave,
    id: string = randomUUID(),
  ): Promise<string> {
    const count = await this.prisma.knowledgeDocument.count({
      where: {
        tenantId: principal.tenantId,
        status: 'ACTIVE',
        source: { startsWith: FAQ_SOURCE_PREFIX },
        NOT: { source: `${FAQ_SOURCE_PREFIX}${id}` },
      },
    });
    if (count >= MAX_FAQ)
      throw new BadRequestException({
        code: 'FAQ_LIMIT',
        message: 'Too many entries',
        i18nKey: 'errors.faqLimit',
      });
    await this.save(principal, id, faq, 'knowledge.faq_created');
    return id;
  }

  async save(
    principal: Pick<InboxPrincipal, 'tenantId' | 'operatorId'>,
    id: string,
    faq: FaqToSave,
    action: string,
  ): Promise<void> {
    const embedder = this.embedder;
    if (!embedder)
      throw new ServiceUnavailableException({
        code: 'KNOWLEDGE_DISABLED',
        message: 'Knowledge search is not configured',
        i18nKey: 'errors.knowledgeDisabled',
      });
    let result;
    try {
      result = await this.knowledge.ingest(
        {
          tenantId: principal.tenantId,
          title: faq.question,
          source: `${FAQ_SOURCE_PREFIX}${id}`,
          sourceUpdatedAt: new Date(),
          // The stored passage is the answer alone: it is what the customer is shown.
          text: faq.answer,
          ...(faq.language ? { language: faq.language } : {}),
          topic: 'faq',
          regulated: faq.regulated,
          embeddingModel: embedder.model,
        },
        async (chunks) => {
          // The vector covers question + answer so questions find their answer.
          const embedded = await embedder.embed(
            chunks.map((chunk) => `${faq.question}\n${chunk}`),
          );
          return { vectors: embedded.vectors, model: embedder.model };
        },
      );
    } catch (error) {
      throw embeddingFailure(error);
    }
    if (result.status === 'REJECTED')
      throw new BadRequestException({
        code: 'INVALID_BODY',
        message: 'Invalid body',
        i18nKey: 'errors.invalidBody',
      });
    await this.prisma.auditEvent.create({
      data: {
        tenantId: principal.tenantId,
        actorType: 'OPERATOR',
        actorId: principal.operatorId,
        action,
        entityType: 'knowledge_faq',
        entityId: id,
        safeInputSummary: {
          questionLength: faq.question.length,
          answerLength: faq.answer.length,
          regulated: faq.regulated,
        },
      },
    });
  }
}
