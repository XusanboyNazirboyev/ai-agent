import { z } from 'zod';
import {
  DomainPackKeySchema,
  ItemTypeSchema,
  LocaleIdSchema,
  PackVersionSchema,
  SlotKeySchema,
} from './persistence-schemas';

/**
 * Domain Pack contract (AGENTS.md §5.1): everything vertical-specific the
 * generic agent core needs, as validated data. The core never contains
 * domain words; it reads slots, questions, tool permissions and prompt
 * fragments from here.
 */

/** Generic tools the core can expose; a pack enables a subset. */
export const AGENT_TOOL_NAMES = [
  'search_catalog',
  'get_item_details',
  'list_offers',
  'check_availability',
  'get_quote',
  'knowledge_search',
  /** ADR 046: appointment scheduling; offered only when the tenant has service types. */
  'find_slots',
  'book_slot',
  'cancel_booking',
  'reschedule_booking',
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

const SlotValueOptionSchema = z
  .object({
    value: z.string().min(1).max(60),
    /** Spellings customers use, in any script; matched script-insensitively. */
    synonyms: z.array(z.string().min(1).max(60)).default([]),
  })
  .strict();

/** How a slot narrows a catalog search; absent means it does not filter. */
const SearchFilterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('title') }).strict(),
  z
    .object({
      kind: z.literal('attribute'),
      attribute: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
    })
    .strict(),
]);

export const SlotDefinitionSchema = z
  .object({
    key: SlotKeySchema,
    type: z.enum(['text', 'enum', 'integer']),
    /** Extraction guidance for the model (what the slot means, examples). */
    description: z.string().min(1).max(400),
    options: z.array(SlotValueOptionSchema).optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    maxLength: z.number().int().min(1).max(200).default(80),
    /** Stages that cannot proceed without this slot. */
    requiredFor: z.array(z.enum(['search', 'quote', 'handover'])).default([]),
    searchFilter: SearchFilterSchema.optional(),
    /** One clarifying question per locale, asked when the slot is missing. */
    questions: z.record(LocaleIdSchema, z.string().min(1).max(300)),
    /**
     * ADR 072: added when the same question is asked again after an answer
     * that did not give the slot. Says how to answer; never names items,
     * prices or dates (it must not read as an offer the catalog may not have).
     */
    retryHint: z.record(LocaleIdSchema, z.string().min(1).max(200)).optional(),
  })
  .strict();

/** One deterministic lead-scoring rule (Phase 5). */
export const LeadRuleSchema = z
  .object({
    code: z.string().regex(/^[A-Z][A-Z0-9_]{2,40}$/u),
    points: z.number().int().min(1).max(10),
    when: z.discriminatedUnion('kind', [
      z
        .object({ kind: z.literal('slot_present'), slot: SlotKeySchema })
        .strict(),
      z
        .object({
          kind: z.literal('slot_equals'),
          slot: SlotKeySchema,
          value: z.string().min(1).max(60),
        })
        .strict(),
      z
        .object({
          kind: z.literal('intent'),
          intent: z.string().min(1).max(40),
        })
        .strict(),
      z.object({ kind: z.literal('contact_phone') }).strict(),
      z.object({ kind: z.literal('offer_shown') }).strict(),
      z.object({ kind: z.literal('quote_shown') }).strict(),
    ]),
  })
  .strict();

export const LeadScoringSchema = z
  .object({
    rules: z.array(LeadRuleSchema).min(1).max(30),
    /** Score at which the lead is HOT / WARM; below `warm` it is COLD. */
    hot: z.number().int().min(1).max(100),
    warm: z.number().int().min(1).max(100),
  })
  .strict()
  .refine((scoring) => scoring.hot > scoring.warm, {
    message: 'hot must be greater than warm',
  });
export type LeadScoring = z.infer<typeof LeadScoringSchema>;

/** A field an action sends, and where its value comes from (ADR 024). */
export const ActionFieldSchema = z
  .object({
    /** Canonical target: `slots.<key>` of the operation input, or a contact field. */
    name: z
      .string()
      .regex(/^(slots\.[A-Za-z][A-Za-z0-9_]{0,39}|contact\.(name|phone))$/u),
    from: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('slot'), slot: SlotKeySchema }).strict(),
      z
        .object({
          kind: z.literal('contact'),
          field: z.enum(['name', 'phone']),
        })
        .strict(),
    ]),
    required: z.boolean(),
    /** Per-locale label shown in the confirmation summary. */
    label: z.record(LocaleIdSchema, z.string().min(1).max(60)),
  })
  .strict();

/**
 * A business action a pack offers (ADR 022/024). Generic: it maps collected
 * slots and contact fields to one connector write operation. Whether a tenant
 * enables it, and under which data policy, is tenant configuration.
 */
export const ActionSpecSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/u),
    /** Generic connector capability the action uses. */
    operation: z.enum(['createLead']),
    /** Customer intents that start the action. */
    triggerIntents: z.array(z.enum(['booking_interest'])).min(1),
    fields: z.array(ActionFieldSchema).min(1).max(12),
    /** v1 allows only explicit confirmation (owner decision D-1 still open). */
    confirmation: z.literal('explicit'),
    expiresAfterMinutes: z.number().int().min(5).max(1440).default(30),
    /** Per-locale name of the action in the summary ("course enquiry"). */
    title: z.record(LocaleIdSchema, z.string().min(1).max(80)),
    /** Pack-written lead summary prefix sent to the CRM (no customer text). */
    crmSummary: z.string().min(1).max(200),
    showExternalReference: z.boolean().default(false),
  })
  .strict();
export type ActionSpec = z.infer<typeof ActionSpecSchema>;
export type ActionField = z.infer<typeof ActionFieldSchema>;

/**
 * A ready set of sales stages, lead fields and tags for one kind of business
 * (UX review E, step 7). The admin applies it on purpose; nothing is created
 * by itself. Stage codes are shown in the viewer's language by the web
 * catalog; field labels and tag names are stored in the workspace language.
 */
export const CrmTemplateSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/u),
    pipelineName: z.record(LocaleIdSchema, z.string().min(1).max(80)),
    stages: z
      .array(
        z
          .object({
            code: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/u),
            kind: z.enum(['OPEN', 'WON', 'LOST']),
          })
          .strict(),
      )
      .min(2)
      .max(12),
    leadFields: z
      .array(
        z
          .object({
            key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/u),
            type: z.enum(['TEXT', 'NUMBER', 'DATE', 'BOOLEAN']),
            label: z.record(LocaleIdSchema, z.string().min(1).max(80)),
          })
          .strict(),
      )
      .max(12)
      .default([]),
    tags: z
      .array(
        z
          .object({
            name: z.record(LocaleIdSchema, z.string().min(1).max(40)),
            color: z
              .enum(['gray', 'blue', 'green', 'amber', 'red', 'purple'])
              .optional(),
          })
          .strict(),
      )
      .max(12)
      .default([]),
  })
  .strict()
  .superRefine((template, context) => {
    const codes = template.stages.map((stage) => stage.code);
    if (new Set(codes).size !== codes.length)
      context.addIssue({
        code: 'custom',
        path: ['stages'],
        message: 'duplicate stage code',
      });
    if (!template.stages.some((stage) => stage.kind === 'OPEN'))
      context.addIssue({
        code: 'custom',
        path: ['stages'],
        message: 'needs an open stage',
      });
    if (template.stages.filter((stage) => stage.kind === 'LOST').length !== 1)
      context.addIssue({
        code: 'custom',
        path: ['stages'],
        message: 'needs exactly one lost stage',
      });
    const keys = template.leadFields.map((field) => field.key);
    if (new Set(keys).size !== keys.length)
      context.addIssue({
        code: 'custom',
        path: ['leadFields'],
        message: 'duplicate field key',
      });
  });
export type CrmTemplate = z.infer<typeof CrmTemplateSchema>;

/**
 * ADR 105: how the bot handles a price question. SHOW_VERIFIED_PRICE shows
 * only tool-verified prices; HANDOVER and CUSTOM_QUOTE never show one and a
 * person answers (CUSTOM_QUOTE: an individual offer from collected details).
 */
export const PRICE_HANDLING = [
  'SHOW_VERIFIED_PRICE',
  'HANDOVER',
  'CUSTOM_QUOTE',
] as const;
/**
 * ADR 105: how the bot handles a discount request. The bot itself never
 * offers or negotiates a discount in any mode. SHOW_VERIFIED_DISCOUNT needs a
 * trusted discount source, which no connector has yet: it acts as HANDOVER.
 */
export const DISCOUNT_HANDLING = [
  'SHOW_VERIFIED_DISCOUNT',
  'HANDOVER',
  'DISALLOW',
] as const;
export const PriceHandlingSchema = z.enum(PRICE_HANDLING);
export const DiscountHandlingSchema = z.enum(DISCOUNT_HANDLING);
export type PriceHandling = z.infer<typeof PriceHandlingSchema>;
export type DiscountHandling = z.infer<typeof DiscountHandlingSchema>;
export const CommercialPolicySchema = z
  .object({
    priceHandling: PriceHandlingSchema,
    discountHandling: DiscountHandlingSchema,
  })
  .strict();
export type CommercialPolicy = z.infer<typeof CommercialPolicySchema>;
/** A pack default or a tenant override: each field may be left out. */
export const CommercialOverrideSchema = CommercialPolicySchema.partial();
export type CommercialOverride = z.infer<typeof CommercialOverrideSchema>;

/** The pack's own default policy; `hidePrices` decides an unset price mode. */
export function packCommercialPolicy(pack: {
  readonly hidePrices?: boolean;
  readonly commercialPolicy?: CommercialOverride;
}): CommercialPolicy {
  return {
    priceHandling:
      pack.commercialPolicy?.priceHandling ??
      (pack.hidePrices === true ? 'HANDOVER' : 'SHOW_VERIFIED_PRICE'),
    discountHandling: pack.commercialPolicy?.discountHandling ?? 'HANDOVER',
  };
}

/** ADR 105: what the settings page reads (GET/PUT commercial-policy). */
export const CommercialPolicyViewSchema = z
  .object({
    effective: CommercialPolicySchema,
    packDefault: CommercialPolicySchema,
    override: CommercialOverrideSchema,
    /** False while no connector supplies verified discounts. */
    discountSourceAvailable: z.boolean(),
  })
  .strict();
export type CommercialPolicyView = z.infer<typeof CommercialPolicyViewSchema>;

export const DomainPackSchema = z
  .object({
    key: DomainPackKeySchema,
    version: PackVersionSchema,
    /** Canonical item type the pack sells (matches connector catalogItemType). */
    catalogItemType: ItemTypeSchema,
    locales: z.array(LocaleIdSchema).min(1),
    /** Ordered: the first missing required slot is the next question. */
    slots: z.array(SlotDefinitionSchema).min(1),
    tools: z.array(z.enum(AGENT_TOOL_NAMES)).min(1),
    maxOptionsShown: z.number().int().min(1).max(5).default(3),
    /**
     * The bot never tells a price; a person quotes it. Deprecated in favour of
     * `commercialPolicy.priceHandling` (ADR 105); kept until every pack and
     * stored tenant setting uses the new field. Both set must agree.
     */
    hidePrices: z.boolean().default(false),
    /** ADR 105: the pack's default price/discount handling; tenants may override it. */
    commercialPolicy: CommercialOverrideSchema.optional(),
    /** Opening reply to a greeting before any qualification questions. */
    greeting: z
      .partialRecord(LocaleIdSchema, z.string().min(1).max(300))
      .optional(),
    /**
     * ADR 109: `collect_request` = a search that finds nothing (or an empty
     * catalog) never says "not found"; the request details and a contact are
     * collected for a person instead. Needs slots with requiredFor 'handover'.
     */
    noResults: z.enum(['collect_request']).optional(),
    /** Qualification can complete only with a saved phone or a typed contact. */
    requireHandoverContact: z.boolean().optional(),
    /** Replaces the generic phone request when a pack collects a contact. */
    contactQuestion: z
      .partialRecord(LocaleIdSchema, z.string().min(1).max(300))
      .optional(),
    /** Customer text when the request details are complete and a person takes over. */
    handoverMessage: z
      .partialRecord(LocaleIdSchema, z.string().min(1).max(300))
      .optional(),
    /** Knowledge retrieval settings (RAG over textual knowledge only). */
    knowledge: z
      .object({
        /** Minimum cosine similarity for a passage to count as relevant. */
        minScore: z.number().min(-1).max(1).default(0.5),
        /** Render the highest-ranked passage verbatim instead of asking an LLM to phrase it. */
        answerMode: z.enum(['GENERATED', 'VERBATIM']).default('GENERATED'),
        /** A regulated passage older than this is treated as unverified. */
        regulatedMaxAgeDays: z.number().int().min(1).max(3650).default(180),
        /** Run a code-driven knowledge search for details even when catalog slots are filled. */
        searchDetailsBeforeCatalog: z.boolean().optional(),
      })
      .strict()
      .default({
        minScore: 0.5,
        answerMode: 'GENERATED',
        regulatedMaxAgeDays: 180,
      }),
    /**
     * Optional: a confirmed quote at or above this amount (same currency) is
     * not sent to the customer; a person confirms it (HIGH_VALUE handover).
     */
    highValue: z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/u),
        minAmount: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u),
      })
      .strict()
      .optional(),
    /** Optional deterministic lead scoring; without it no lead is scored. */
    leadScoring: LeadScoringSchema.optional(),
    /** Optional business actions (disabled until a tenant enables them). */
    actions: z.array(ActionSpecSchema).max(10).default([]),
    /**
     * Code-rendered answer to "what can you help with?" per locale (ADR 041):
     * what the assistant does for this kind of business. No prices, dates or
     * other facts. Without one, the locale's generic text is used.
     */
    capabilities: z
      .partialRecord(LocaleIdSchema, z.string().min(1).max(400))
      .default({}),
    /** Optional ready stages, lead fields and tags for this kind of business. */
    crmTemplate: CrmTemplateSchema.optional(),
    prompt: z
      .object({
        businessRole: z.string().min(1).max(400),
        rules: z.array(z.string().min(1).max(300)).max(20).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((pack, context) => {
    const keys = new Set<string>();
    pack.slots.forEach((slot, index) => {
      const at = ['slots', index];
      if (keys.has(slot.key)) {
        context.addIssue({
          code: 'custom',
          path: [...at, 'key'],
          message: 'duplicate slot key',
        });
      }
      keys.add(slot.key);
      if (slot.type === 'enum' && !slot.options?.length) {
        context.addIssue({
          code: 'custom',
          path: [...at, 'options'],
          message: 'enum slots need options',
        });
      }
      if (slot.type !== 'enum' && slot.options) {
        context.addIssue({
          code: 'custom',
          path: [...at, 'options'],
          message: 'only enum slots take options',
        });
      }
      for (const locale of pack.locales) {
        if (!slot.questions[locale]) {
          context.addIssue({
            code: 'custom',
            path: [...at, 'questions', locale],
            message: `missing question for pack locale ${locale}`,
          });
        }
      }
    });
    // A knowledge-only pack (ADR 060) has no catalog to search, so it needs
    // no search slot; a pack with search_catalog still does.
    if (
      pack.tools.includes('search_catalog') &&
      !pack.slots.some((slot) => slot.requiredFor.includes('search'))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['slots'],
        message: 'at least one slot must be required for search',
      });
    }
    const actionKeys = new Set<string>();
    pack.actions.forEach((action, index) => {
      const at = ['actions', index];
      if (actionKeys.has(action.key))
        context.addIssue({
          code: 'custom',
          path: [...at, 'key'],
          message: 'duplicate action key',
        });
      actionKeys.add(action.key);
      const names = new Set<string>();
      action.fields.forEach((field, fieldIndex) => {
        if (names.has(field.name))
          context.addIssue({
            code: 'custom',
            path: [...at, 'fields', fieldIndex, 'name'],
            message: 'duplicate field',
          });
        names.add(field.name);
        if (field.from.kind === 'slot' && !keys.has(field.from.slot))
          context.addIssue({
            code: 'custom',
            path: [...at, 'fields', fieldIndex, 'from'],
            message: 'unknown slot',
          });
        if (
          field.from.kind === 'contact' &&
          field.name !== `contact.${field.from.field}`
        )
          context.addIssue({
            code: 'custom',
            path: [...at, 'fields', fieldIndex, 'name'],
            message: 'contact fields map to themselves',
          });
        for (const locale of pack.locales)
          if (!field.label[locale])
            context.addIssue({
              code: 'custom',
              path: [...at, 'fields', fieldIndex, 'label', locale],
              message: `missing label for ${locale}`,
            });
      });
      for (const locale of pack.locales)
        if (!action.title[locale])
          context.addIssue({
            code: 'custom',
            path: [...at, 'title', locale],
            message: `missing title for ${locale}`,
          });
    });
    const price = pack.commercialPolicy?.priceHandling;
    if (price && (price !== 'SHOW_VERIFIED_PRICE') !== pack.hidePrices)
      context.addIssue({
        code: 'custom',
        path: ['commercialPolicy', 'priceHandling'],
        message: 'priceHandling disagrees with hidePrices',
      });
    if (
      !pack.tools.includes('search_catalog') &&
      !pack.tools.includes('knowledge_search')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['tools'],
        message: 'a pack needs search_catalog or knowledge_search',
      });
    }
  });

export type SlotDefinition = z.infer<typeof SlotDefinitionSchema>;
export type DomainPack = z.infer<typeof DomainPackSchema>;
