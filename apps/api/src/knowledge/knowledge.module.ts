import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '../config/environment.js';
import type { EmbeddingProvider } from '../core/knowledge/embedding.js';
import { pricingFor } from '../core/llm/pricing.js';
import { PRICING_CATALOG } from '../llm/pricing-catalog.js';
import { PersistenceModule } from '../persistence/persistence.module.js';
import {
  createEmbeddingProvider,
  EMBEDDING_PROVIDER,
} from './embedding.factory.js';
import { KnowledgeService } from './knowledge.service.js';

/**
 * Retrieval meters each question with the turn's price list and refuses an
 * unpriced model, so an embedding model missing from LLM_PRICING_VERSION
 * fails every knowledge search (2026-12-03). Said loudly at startup.
 */
export function unpricedEmbeddingModel(
  embedder: EmbeddingProvider | undefined,
  pricingVersion: string,
): string | undefined {
  if (!embedder || !PRICING_CATALOG.has(pricingVersion)) return undefined;
  try {
    pricingFor(PRICING_CATALOG.snapshot(pricingVersion), embedder.model);
    return undefined;
  } catch {
    return embedder.model;
  }
}

@Module({
  imports: [PersistenceModule],
  providers: [
    KnowledgeService,
    {
      provide: EMBEDDING_PROVIDER,
      inject: [ConfigService],
      useFactory: (
        config: ConfigService<AppEnvironment, true>,
      ): EmbeddingProvider | undefined => {
        const embedder = createEmbeddingProvider({
          KNOWLEDGE_EMBEDDINGS:
            config.get('KNOWLEDGE_EMBEDDINGS', { infer: true }) ?? 'off',
          KNOWLEDGE_EMBEDDING_MODEL: config.get('KNOWLEDGE_EMBEDDING_MODEL', {
            infer: true,
          }),
          KNOWLEDGE_EMBEDDING_BASE_URL: config.get(
            'KNOWLEDGE_EMBEDDING_BASE_URL',
            { infer: true },
          ),
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          LLM_TRUSTED_PROVIDERS: config.get('LLM_TRUSTED_PROVIDERS', {
            infer: true,
          }),
        });
        const pricingVersion = config.get('LLM_PRICING_VERSION', {
          infer: true,
        });
        const unpriced = unpricedEmbeddingModel(embedder, pricingVersion);
        if (unpriced)
          new Logger('KnowledgeModule').error(
            JSON.stringify({
              event: 'knowledge.embedding_unpriced',
              model: unpriced,
              pricingVersion,
            }),
          );
        return embedder;
      },
    },
  ],
  exports: [KnowledgeService, EMBEDDING_PROVIDER],
})
export class KnowledgeModule {}
