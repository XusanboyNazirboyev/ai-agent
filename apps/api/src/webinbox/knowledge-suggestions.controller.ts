import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ChatLearningService,
  LearningConsentRequiredError,
} from '../learning/chat-learning.service.js';
import type { ScanRecord } from '../learning/learning-state.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { FAQ_ANSWER_MAX, FAQ_QUESTION_MAX } from './faq-writer.service.js';
import {
  SuggestionDecisions,
  type DecisionResult,
} from './suggestion-decisions.service.js';
import { SessionGuard, type InboxRequest } from './session.guard.js';

const MAX_LIST = 200;
const MAX_APPROVE_ALL = 200;

const collapse = (value: string): string => value.replace(/\s+/gu, ' ').trim();
const Edit = z
  .object({
    question: z
      .string()
      .transform(collapse)
      .pipe(z.string().min(3).max(FAQ_QUESTION_MAX)),
    // An empty answer clears it (the owner must write one before approving).
    answer: z.string().transform(collapse).pipe(z.string().max(FAQ_ANSWER_MAX)),
    language: z.enum(['uz', 'ru', 'en']),
  })
  .partial();
// Consent is given once (confirm true), later re-scans omit it.
const Scan = z.object({
  channelAccountId: z.string().uuid(),
  confirmProviderMayReadText: z.boolean().optional(),
});
const Status = z.enum(['PENDING', 'APPROVED', 'DISMISSED']).default('PENDING');

export interface SuggestionItem {
  id: string;
  source: string;
  question: string;
  answer: string | null;
  language: string;
  evidenceCount: number;
  hasHardFact: boolean;
  status: string;
  createdAt: Date;
}

const err = (
  Ctor: typeof BadRequestException,
  code: string,
  i18nKey: string,
): HttpException => new Ctor({ code, message: code, i18nKey });

const REFUSALS: Record<
  Exclude<DecisionResult, 'OK'>,
  [typeof BadRequestException, string, string]
> = {
  NOT_FOUND: [NotFoundException, 'NOT_FOUND', 'errors.notFound'],
  NOT_PENDING: [ConflictException, 'NOT_PENDING', 'errors.conflict'],
  DUPLICATE: [ConflictException, 'DUPLICATE', 'errors.conflict'],
  ANSWER_REQUIRED: [
    BadRequestException,
    'ANSWER_REQUIRED',
    'errors.invalidBody',
  ],
};
function expectOk(result: DecisionResult): void {
  if (result !== 'OK') throw err(...REFUSALS[result]);
}

/**
 * ADR 104: FAQ suggestions learned from chats. Nothing reaches customers until
 * an owner or admin approves it, which creates an ordinary FAQ document.
 */
@Controller('api/v1/knowledge/suggestions')
@UseGuards(SessionGuard)
export class KnowledgeSuggestionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decisions: SuggestionDecisions,
    private readonly learning: ChatLearningService,
  ) {}

  private principal(
    request: InboxRequest,
  ): NonNullable<InboxRequest['principal']> {
    const principal = request.principal!;
    if (principal.role !== 'OWNER' && principal.role !== 'ADMIN')
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Not allowed',
        i18nKey: 'errors.forbidden',
      });
    return principal;
  }

  @Get()
  async list(
    @Req() request: InboxRequest,
    @Query('status') status?: string,
  ): Promise<{ items: SuggestionItem[] }> {
    const principal = this.principal(request);
    const parsed = Status.safeParse(status || undefined);
    if (!parsed.success)
      throw err(BadRequestException, 'INVALID_BODY', 'errors.invalidBody');
    const rows = await this.prisma.faqSuggestion.findMany({
      where: { tenantId: principal.tenantId, status: parsed.data },
      orderBy: [{ evidenceCount: 'desc' }, { createdAt: 'desc' }],
      take: MAX_LIST,
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        source: row.source,
        question: row.question,
        answer: row.answer,
        language: row.language,
        evidenceCount: row.evidenceCount,
        hasHardFact: row.hasHardFact,
        status: row.status,
        createdAt: row.createdAt,
      })),
    };
  }

  /** ADR 104: owner consent (once) and a scan of the account's recent chats. */
  @Post('scan')
  @HttpCode(202)
  async scan(
    @Req() request: InboxRequest,
    @Body() body: unknown,
  ): Promise<{ queued: true }> {
    const principal = this.principal(request);
    const parsed = Scan.safeParse(body);
    if (!parsed.success)
      throw err(BadRequestException, 'INVALID_BODY', 'errors.invalidBody');
    if (parsed.data.confirmProviderMayReadText === true)
      await this.learning.grantConsent(
        principal.tenantId,
        principal.operatorId,
      );
    try {
      await this.learning.request(
        principal.tenantId,
        parsed.data.channelAccountId,
      );
    } catch (error) {
      if (error instanceof LearningConsentRequiredError)
        throw err(ForbiddenException, 'CONSENT_REQUIRED', 'errors.forbidden');
      if ((error as Error).message === 'NOT_FOUND')
        throw err(NotFoundException, 'NOT_FOUND', 'errors.notFound');
      throw error;
    }
    return { queued: true };
  }

  /** ADR 104: switches the weekly learning from conversations on or off. */
  @Patch('weekly')
  async setWeekly(
    @Req() request: InboxRequest,
    @Body() body: unknown,
  ): Promise<{ weekly: boolean }> {
    const principal = this.principal(request);
    // Telegram-only tenants have no Meta card to consent on (ADR 104).
    const parsed = z
      .object({
        weekly: z.boolean(),
        confirmProviderMayReadText: z.boolean().optional(),
      })
      .safeParse(body);
    if (!parsed.success)
      throw err(BadRequestException, 'INVALID_BODY', 'errors.invalidBody');
    if (parsed.data.weekly && parsed.data.confirmProviderMayReadText === true)
      await this.learning.grantConsent(
        principal.tenantId,
        principal.operatorId,
      );
    await this.learning.setWeekly(
      principal.tenantId,
      parsed.data.weekly,
      principal.operatorId,
    );
    return { weekly: parsed.data.weekly };
  }

  /** ADR 112: owner only; admins receive Telegram proposals when on. */
  @Patch('notify-admins')
  async setNotifyAdmins(
    @Req() request: InboxRequest,
    @Body() body: unknown,
  ): Promise<{ notifyAdmins: boolean }> {
    const principal = this.principal(request);
    if (principal.role !== 'OWNER')
      throw err(ForbiddenException, 'FORBIDDEN', 'errors.forbidden');
    const parsed = z.object({ notifyAdmins: z.boolean() }).safeParse(body);
    if (!parsed.success)
      throw err(BadRequestException, 'INVALID_BODY', 'errors.invalidBody');
    await this.learning.setNotifyAdmins(
      principal.tenantId,
      parsed.data.notifyAdmins,
      principal.operatorId,
    );
    return { notifyAdmins: parsed.data.notifyAdmins };
  }

  @Get('scan-status')
  async scanStatus(@Req() request: InboxRequest): Promise<{
    consentAt: string | null;
    weekly: boolean;
    notifyAdmins: boolean;
    scans: Record<string, ScanRecord>;
  }> {
    return this.learning.status(this.principal(request).tenantId);
  }

  @Patch(':id')
  async edit(
    @Req() request: InboxRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    const principal = this.principal(request);
    const parsed = Edit.safeParse(body);
    if (!parsed.success)
      throw err(BadRequestException, 'INVALID_BODY', 'errors.invalidBody');
    expectOk(await this.decisions.edit(principal, id, parsed.data));
    return { id };
  }

  @Post('approve-all')
  @HttpCode(200)
  async approveAll(
    @Req() request: InboxRequest,
  ): Promise<{ approved: number; skippedNoAnswer: number; failed: number }> {
    const principal = this.principal(request);
    const rows = await this.prisma.faqSuggestion.findMany({
      where: { tenantId: principal.tenantId, status: 'PENDING' },
      orderBy: [{ evidenceCount: 'desc' }, { createdAt: 'desc' }],
      take: MAX_APPROVE_ALL,
    });
    let approved = 0;
    let skippedNoAnswer = 0;
    let failed = 0;
    for (const row of rows) {
      if (!row.answer) {
        skippedNoAnswer += 1;
        continue;
      }
      try {
        expectOk(await this.decisions.approveRow(principal, row));
        approved += 1;
      } catch (error) {
        // Without an embedder (or with its key rejected) nothing can be
        // approved: tell the caller, not "failed: N".
        if (
          error instanceof HttpException &&
          ['KNOWLEDGE_DISABLED', 'EMBEDDING_KEY_INVALID'].includes(
            (error.getResponse() as { code?: string }).code ?? '',
          )
        )
          throw error;
        failed += 1;
      }
    }
    return { approved, skippedNoAnswer, failed };
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @Req() request: InboxRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string; faqDocumentId: string }> {
    const principal = this.principal(request);
    expectOk(await this.decisions.approve(principal, id));
    return { id, faqDocumentId: id };
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  async dismiss(
    @Req() request: InboxRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    const principal = this.principal(request);
    expectOk(await this.decisions.dismiss(principal, id));
    return { id };
  }
}
