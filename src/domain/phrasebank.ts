import { z } from 'zod';
import { deepFreeze } from './changes';
import {
  formatLanguageUse,
  LanguageUseSchema,
  NonBlankTextSchema,
  OpaqueIdSchema,
  RevisionSchema,
  UtcIsoTimestampSchema,
  type LanguageUse,
} from './schema';

export const PHRASEBANK_SCHEMA_VERSION = 1 as const;

export const PHRASEBANK_LIMITS = Object.freeze({
  maxPhrases: 1_000,
  maxVariants: 3_000,
  maxRules: 250,
  maxProfiles: 20,
  maxFieldChars: 8_192,
  maxOpsPerBatch: 250,
  maxRelatedConceptIds: 16,
  maxAppliedBatchIds: 5_000,
  maxPortableBytes: 2_097_152, // 2 MiB
  maxPortableChars: 200_000,
  maxJsonDepth: 16,
});

const SafeBoundedTextSchema = NonBlankTextSchema.refine(
  (value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
  'Text must not contain unsafe ASCII control characters.',
).refine(
  (value) => value.length <= PHRASEBANK_LIMITS.maxFieldChars,
  `Text exceeds maximum ${PHRASEBANK_LIMITS.maxFieldChars} UTF-16 characters.`,
);

const OptionalBoundedTextSchema = SafeBoundedTextSchema.optional();

export const PhraseKindSchema = z.enum(['phrase', 'collocation']);
export type PhraseKind = z.infer<typeof PhraseKindSchema>;

export const RhetoricalFunctionSchema = z.enum([
  'introduction-gap',
  'introduction-aim',
  'methods-procedure',
  'methods-analysis',
  'results-finding',
  'results-comparison',
  'discussion-interpretation',
  'discussion-limitation',
  'conclusion-implication',
  'general-hedging',
]);
export type RhetoricalFunction = z.infer<typeof RhetoricalFunctionSchema>;

export const ImradSectionSchema = z.enum([
  'abstract',
  'introduction',
  'methods',
  'results',
  'discussion',
  'conclusion',
  'general',
]);
export type ImradSection = z.infer<typeof ImradSectionSchema>;

export const EditorialRuleScopeSchema = z.union([ImradSectionSchema, z.literal('all')]);
export type EditorialRuleScope = z.infer<typeof EditorialRuleScopeSchema>;

export const AcademicRegisterSchema = z.enum([
  'formal-academic',
  'clinical-scientific',
  'technical-methods',
  'neutral',
]);
export type AcademicRegister = z.infer<typeof AcademicRegisterSchema>;

export const VariantRoleSchema = z.enum(['preferred', 'alternative', 'unspecified']);
export type VariantRole = z.infer<typeof VariantRoleSchema>;

export const PhraseEquivalenceKindSchema = z.enum([
  'functional-equivalent',
  'approximate-related',
  'unpaired',
]);
export type PhraseEquivalenceKind = z.infer<typeof PhraseEquivalenceKindSchema>;

export const PhraseSourceMarkerSchema = z.enum(['user-authored', 'synthetic-sample']);
export type PhraseSourceMarker = z.infer<typeof PhraseSourceMarkerSchema>;

export const EditorialRuleKindSchema = z.enum([
  'preferred-form',
  'avoid-form',
  'case-policy',
  'abbreviation-policy',
]);
export type EditorialRuleKind = z.infer<typeof EditorialRuleKindSchema>;

export const EditorialProfileLocaleSchema = z.enum([
  'en',
  'en-US',
  'en-GB',
  'tr',
  'bilingual-en-tr',
]);
export type EditorialProfileLocale = z.infer<typeof EditorialProfileLocaleSchema>;

export const PhraseRecordSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    kind: PhraseKindSchema,
    rhetoricalFunction: RhetoricalFunctionSchema,
    section: ImradSectionSchema,
    register: AcademicRegisterSchema,
    grammaticalPattern: OptionalBoundedTextSchema,
    usageRestrictions: OptionalBoundedTextSchema,
    equivalenceKind: PhraseEquivalenceKindSchema,
    equivalenceNote: OptionalBoundedTextSchema,
    relatedCanonicalConceptIds: z
      .array(OpaqueIdSchema)
      .max(PHRASEBANK_LIMITS.maxRelatedConceptIds)
      .superRefine((ids, ctx) => {
        const seen = new Set<string>();
        for (const id of ids) {
          if (seen.has(id)) {
            ctx.addIssue({
              code: 'custom',
              message: `Duplicate relatedCanonicalConceptId "${id}".`,
            });
          }
          seen.add(id);
        }
      }),
    archived: z.boolean(),
    sourceMarker: PhraseSourceMarkerSchema,
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();

export type PhraseRecord = z.infer<typeof PhraseRecordSchema>;

export const PhraseVariantRecordSchema = z
  .object({
    id: OpaqueIdSchema,
    phraseId: OpaqueIdSchema,
    revision: RevisionSchema,
    text: SafeBoundedTextSchema,
    language: LanguageUseSchema,
    role: VariantRoleSchema,
    usageNote: OptionalBoundedTextSchema,
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();

export type PhraseVariantRecord = z.infer<typeof PhraseVariantRecordSchema>;

/**
 * Strictly declarative literal editorial rule (WP05 P5).
 * Regex patterns are intentionally disallowed to prevent catastrophic backtracking
 * and opaque rewriting behavior. Always advisoryOnly: true.
 */
export const EditorialRuleRecordSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    kind: EditorialRuleKindSchema,
    language: LanguageUseSchema,
    scopeSection: EditorialRuleScopeSchema,
    literalTarget: SafeBoundedTextSchema,
    preferredReplacement: OptionalBoundedTextSchema,
    rationale: SafeBoundedTextSchema,
    caseSensitive: z.boolean(),
    active: z.boolean(),
    advisoryOnly: z.literal(true),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((rule, ctx) => {
    if (rule.kind === 'preferred-form' && !rule.preferredReplacement) {
      ctx.addIssue({
        code: 'custom',
        message: `Rule "${rule.id}" of kind "preferred-form" requires a non-blank preferredReplacement.`,
      });
    }
  });

export type EditorialRuleRecord = z.infer<typeof EditorialRuleRecordSchema>;

export const EditorialProfileRecordSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    name: SafeBoundedTextSchema,
    locale: EditorialProfileLocaleSchema,
    description: SafeBoundedTextSchema,
    ruleIds: z
      .array(OpaqueIdSchema)
      .max(PHRASEBANK_LIMITS.maxRules)
      .superRefine((ids, ctx) => {
        const seen = new Set<string>();
        for (const id of ids) {
          if (seen.has(id)) {
            ctx.addIssue({
              code: 'custom',
              message: `Duplicate ruleId "${id}" in editorial profile.`,
            });
          }
          seen.add(id);
        }
      }),
    active: z.boolean(),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();

export type EditorialProfileRecord = z.infer<typeof EditorialProfileRecordSchema>;

export const PhraseEditorialWorkspaceSnapshotSchema = z
  .object({
    schemaVersion: z.literal(PHRASEBANK_SCHEMA_VERSION),
    workspaceRevision: RevisionSchema,
    phrases: z.array(PhraseRecordSchema).max(PHRASEBANK_LIMITS.maxPhrases),
    variants: z.array(PhraseVariantRecordSchema).max(PHRASEBANK_LIMITS.maxVariants),
    rules: z.array(EditorialRuleRecordSchema).max(PHRASEBANK_LIMITS.maxRules),
    profiles: z.array(EditorialProfileRecordSchema).max(PHRASEBANK_LIMITS.maxProfiles),
    appliedBatchIds: z.array(OpaqueIdSchema).max(PHRASEBANK_LIMITS.maxAppliedBatchIds),
  })
  .strict()
  .superRefine((ws, ctx) => {
    const phraseIds = new Set<string>();
    for (const phrase of ws.phrases) {
      if (phraseIds.has(phrase.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate phrase id "${phrase.id}".`,
        });
      }
      phraseIds.add(phrase.id);
    }

    const variantIds = new Set<string>();
    const variantCountByPhrase = new Map<string, number>();
    const exactVariantKeySet = new Set<string>();

    for (const variant of ws.variants) {
      if (variantIds.has(variant.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate variant id "${variant.id}".`,
        });
      }
      variantIds.add(variant.id);

      if (!phraseIds.has(variant.phraseId)) {
        ctx.addIssue({
          code: 'custom',
          message: `Orphan variant "${variant.id}" references missing phrase "${variant.phraseId}".`,
        });
      } else {
        variantCountByPhrase.set(
          variant.phraseId,
          (variantCountByPhrase.get(variant.phraseId) ?? 0) + 1,
        );
      }

      const exactKey = `${variant.phraseId}\u0000${formatLanguageUse(variant.language)}\u0000${variant.text}`;
      if (exactVariantKeySet.has(exactKey)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate variant on phrase "${variant.phraseId}": exact form "${variant.text}" (${formatLanguageUse(variant.language)}) already exists.`,
        });
      }
      exactVariantKeySet.add(exactKey);
    }

    for (const phrase of ws.phrases) {
      if ((variantCountByPhrase.get(phrase.id) ?? 0) < 1) {
        ctx.addIssue({
          code: 'custom',
          message: `Phrase "${phrase.id}" must have at least one variant.`,
        });
      }
    }

    const ruleIds = new Set<string>();
    for (const rule of ws.rules) {
      if (ruleIds.has(rule.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate rule id "${rule.id}".`,
        });
      }
      ruleIds.add(rule.id);
    }

    const profileIds = new Set<string>();
    for (const profile of ws.profiles) {
      if (profileIds.has(profile.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate profile id "${profile.id}".`,
        });
      }
      profileIds.add(profile.id);

      for (const refRuleId of profile.ruleIds) {
        if (!ruleIds.has(refRuleId)) {
          ctx.addIssue({
            code: 'custom',
            message: `Profile "${profile.id}" references unknown rule "${refRuleId}".`,
          });
        }
      }
    }

    const batchIds = new Set<string>();
    for (const batchId of ws.appliedBatchIds) {
      if (batchIds.has(batchId)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate appliedBatchId "${batchId}".`,
        });
      }
      batchIds.add(batchId);
    }
  });

export type PhraseEditorialWorkspaceSnapshot = z.infer<
  typeof PhraseEditorialWorkspaceSnapshotSchema
>;

export function createEmptyPhraseEditorialWorkspace(): PhraseEditorialWorkspaceSnapshot {
  return deepFreeze({
    schemaVersion: PHRASEBANK_SCHEMA_VERSION,
    workspaceRevision: 0,
    phrases: [],
    variants: [],
    rules: [],
    profiles: [],
    appliedBatchIds: [],
  });
}

export function parsePhraseEditorialWorkspaceSnapshot(
  input: unknown,
): PhraseEditorialWorkspaceSnapshot {
  return deepFreeze(PhraseEditorialWorkspaceSnapshotSchema.parse(input));
}

export function isPhraseEditorialWorkspaceEmpty(
  snapshot: PhraseEditorialWorkspaceSnapshot,
): boolean {
  return (
    snapshot.workspaceRevision === 0 &&
    snapshot.phrases.length === 0 &&
    snapshot.variants.length === 0 &&
    snapshot.rules.length === 0 &&
    snapshot.profiles.length === 0
  );
}

export function describeLanguageUseShort(lang: LanguageUse): string {
  return formatLanguageUse(lang);
}

export const RHETORICAL_FUNCTION_LABELS: Readonly<Record<RhetoricalFunction, string>> =
  Object.freeze({
    'introduction-gap': 'Introduction — Research Gap',
    'introduction-aim': 'Introduction — Study Aim',
    'methods-procedure': 'Methods — Procedure',
    'methods-analysis': 'Methods — Statistical Analysis',
    'results-finding': 'Results — Primary Finding',
    'results-comparison': 'Results — Group Comparison',
    'discussion-interpretation': 'Discussion — Interpretation',
    'discussion-limitation': 'Discussion — Limitation',
    'conclusion-implication': 'Conclusion — Implication',
    'general-hedging': 'General — Academic Hedging',
  });

export const IMRAD_SECTION_LABELS: Readonly<Record<ImradSection, string>> = Object.freeze({
  abstract: 'Abstract',
  introduction: 'Introduction',
  methods: 'Methods',
  results: 'Results',
  discussion: 'Discussion',
  conclusion: 'Conclusion',
  general: 'General',
});

export const ACADEMIC_REGISTER_LABELS: Readonly<Record<AcademicRegister, string>> = Object.freeze({
  'formal-academic': 'Formal Academic',
  'clinical-scientific': 'Clinical Scientific',
  'technical-methods': 'Technical Methods',
  neutral: 'Neutral',
});

export const EDITORIAL_RULE_KIND_LABELS: Readonly<Record<EditorialRuleKind, string>> =
  Object.freeze({
    'preferred-form': 'Preferred Form (Advisory)',
    'avoid-form': 'Avoid Form (Advisory)',
    'case-policy': 'Case Policy (Advisory)',
    'abbreviation-policy': 'Abbreviation Policy (Advisory)',
  });
