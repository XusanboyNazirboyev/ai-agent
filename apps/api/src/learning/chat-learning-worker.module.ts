import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AgentConversationService,
  LLM_PROVIDER,
} from '../agent/agent-conversation.service.js';
import { AgentModule } from '../agent/agent.module.js';
import { InstagramGraphClient } from '../channels/instagram/instagram-graph.js';
import type { AppEnvironment } from '../config/environment.js';
import type { LlmProvider } from '../core/llm/llm-provider.js';
import { PersistenceModule } from '../persistence/persistence.module.js';
import { PrismaService } from '../persistence/prisma.service.js';
import { ChannelSecretStore } from '../secrets/channel-secret-store.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { ChatLearningModule } from './chat-learning.module.js';
import { ChatLearningScanner } from './chat-learning.scanner.js';
import { ChatLearningWorker } from './chat-learning.worker.js';
import { LearningState } from './learning-state.js';
import { WeeklyLearning, WeeklyLearningScheduler } from './weekly-learning.js';
import { PrivilegedDatabase } from '../persistence/privileged-database.js';

/** The chat import scan and its queue worker (ADR 104); registered in AppModule. */
@Module({
  imports: [PersistenceModule, SecretsModule, AgentModule, ChatLearningModule],
  providers: [
    InstagramGraphClient,
    {
      provide: ChatLearningScanner,
      inject: [
        PrismaService,
        ConfigService,
        LearningState,
        InstagramGraphClient,
        AgentConversationService,
        LLM_PROVIDER,
        ChannelSecretStore,
      ],
      useFactory: (
        prisma: PrismaService,
        config: ConfigService<AppEnvironment, true>,
        state: LearningState,
        graph: InstagramGraphClient,
        agent: AgentConversationService,
        provider: LlmProvider,
        secrets: ChannelSecretStore,
      ): ChatLearningScanner =>
        new ChatLearningScanner(
          prisma,
          config,
          state,
          graph,
          agent,
          provider,
          secrets,
        ),
    },
    ChatLearningWorker,
    {
      provide: WeeklyLearning,
      inject: [
        PrismaService,
        PrivilegedDatabase,
        LearningState,
        ChatLearningScanner,
      ],
      useFactory: (
        prisma: PrismaService,
        privileged: PrivilegedDatabase,
        state: LearningState,
        scanner: ChatLearningScanner,
      ): WeeklyLearning =>
        new WeeklyLearning(prisma, privileged.db, state, scanner),
    },
    WeeklyLearningScheduler,
  ],
})
export class ChatLearningWorkerModule {}
