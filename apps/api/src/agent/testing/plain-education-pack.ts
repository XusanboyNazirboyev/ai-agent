import { DomainPackSchema, type DomainPack } from '@agentcore/shared';
import { EDUCATION_PACK } from '../../packs/education/education.pack.js';

/**
 * Test-only: the education pack without its request-detail opt-in (no
 * 'handover' slots, no required contact), for engine tests of a pack that
 * collects nothing before a person takes over. Never registered.
 */
export const PLAIN_EDUCATION_PACK: DomainPack = DomainPackSchema.parse({
  ...EDUCATION_PACK,
  requireHandoverContact: false,
  contactQuestion: undefined,
  slots: EDUCATION_PACK.slots.map((slot) => ({
    ...slot,
    requiredFor: slot.requiredFor.filter((purpose) => purpose !== 'handover'),
  })),
});
