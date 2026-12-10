import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module.js';
import { AgentModule } from '../../agent/agent.module.js';
import { HandoverModule } from '../../handover/handover.module.js';
import { LeadsModule } from '../../leads/leads.module.js';
import { ActionsModule } from '../../actions/actions.module.js';
import { InstagramModule } from '../instagram/instagram.module.js';
import { InstagramVideoAnalyzer } from '../instagram/instagram-video-analyzer.js';
import { InstagramVideoContext } from '../instagram/instagram-video-context.js';
import { TelegramPhotoContext } from './telegram-photo-context.js';
import { PersistenceModule } from '../../persistence/persistence.module.js';
import { TelegramCredentialsModule } from './telegram-credentials.js';
import { TelegramAgentPipeline } from './telegram-agent-pipeline.js';
import { VoiceTranscriptionService } from '../voice/voice-transcription.service.js';
import { VoiceReplyService } from '../voice/voice-reply.service.js';
import { VoiceMediaController, VoiceMediaStore } from '../voice/voice-media.js';
import { InboundProcessor } from '../inbound/inbound-processor.js';
import { TelegramQueueRuntime } from './telegram-queue.runtime.js';
import { TelegramSender } from './telegram-sender.js';
import { KnowledgeModule } from '../../knowledge/knowledge.module.js';
import { FaqWriter } from '../../webinbox/faq-writer.service.js';
import { SuggestionDecisions } from '../../webinbox/suggestion-decisions.service.js';
import { KnowledgeEditState } from './knowledge-edit-state.js';
import { TelegramKnowledgeRouter } from './knowledge-router.js';
import { TelegramWebhookController } from './telegram-webhook.controller.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';
import { TelegramBusinessService } from './telegram-business.service.js';

@Module({
  imports: [
    PersistenceModule,
    AccessModule,
    AgentModule,
    HandoverModule,
    LeadsModule,
    ActionsModule,
    TelegramCredentialsModule,
    InstagramModule,
    KnowledgeModule,
  ],
  controllers: [TelegramWebhookController, VoiceMediaController],
  providers: [
    TelegramWebhookService,
    TelegramSender,
    TelegramAgentPipeline,
    InboundProcessor,
    VoiceReplyService,
    VoiceMediaStore,
    TelegramQueueRuntime,
    VoiceTranscriptionService,
    InstagramVideoAnalyzer,
    InstagramVideoContext,
    TelegramPhotoContext,
    TelegramBusinessService,
    FaqWriter,
    SuggestionDecisions,
    KnowledgeEditState,
    TelegramKnowledgeRouter,
  ],
  exports: [TelegramBusinessService],
})
export class TelegramModule {}
