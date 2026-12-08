import { DomainPackSchema, type DomainPack } from '@agentcore/shared';
import { PLAIN_EDUCATION_PACK } from './plain-education-pack.js';

/**
 * Test-only knowledge-only pack (ADR 060): it lists knowledge_search and no
 * catalog tool, and has no search slot. It reuses the fictional education
 * pack's wording; it is never registered and lives outside `packs/`.
 */
export const KNOWLEDGE_ONLY_PACK: DomainPack = DomainPackSchema.parse({
  ...PLAIN_EDUCATION_PACK,
  key: 'knowledge-only-fixture',
  tools: ['knowledge_search'],
  slots: PLAIN_EDUCATION_PACK.slots.map((slot) => ({
    ...slot,
    requiredFor: slot.requiredFor.filter((purpose) => purpose !== 'search'),
  })),
});
