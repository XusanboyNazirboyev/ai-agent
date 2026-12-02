import { Module } from '@nestjs/common';
import { PersistenceModule } from '../persistence/persistence.module.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { ChatLearningQueue } from './chat-learning.queue.js';
import { ChatLearningService } from './chat-learning.service.js';
import { LearningState } from './learning-state.js';

/**
 * Consent, scan requests and status (ADR 104). Imported by WebInbox, so it
 * must not import the agent: AgentModule -> ActionsModule -> HandoverModule
 * -> WebInboxModule would close a module cycle. The scan itself runs in
 * ChatLearningWorkerModule.
 */
@Module({
  imports: [PersistenceModule],
  providers: [
    {
      provide: LearningState,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): LearningState =>
        new LearningState(prisma),
    },
    ChatLearningQueue,
    {
      provide: ChatLearningService,
      inject: [PrismaService, LearningState, ChatLearningQueue],
      useFactory: (
        prisma: PrismaService,
        state: LearningState,
        queue: ChatLearningQueue,
      ): ChatLearningService => new ChatLearningService(prisma, state, queue),
    },
  ],
  exports: [ChatLearningService, LearningState],
})
export class ChatLearningModule {}
