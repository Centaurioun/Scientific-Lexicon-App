import { z } from 'zod';
import { deepFreeze, digest } from './changes';
import {
  compareCodeUnits,
  ExpressionRoleSchema,
  NonBlankTextSchema,
  OpaqueIdSchema,
  RevisionSchema,
  Sha256HexSchema,
  UtcIsoTimestampSchema,
} from './schema';

export const WRITING_QA_SCHEMA_VERSION = 1 as const;
export const WRITING_QA_ENGINE_VERSION = 'writing-qa-v1' as const;
export const WRITING_QA_REPORT_FORMAT = 'termforge-writing-qa-report' as const;
export const WRITING_QA_NO_SCORE_DISCLOSURE =
  'No scientific accuracy, translation quality, or grammar score is produced. All findings are deterministic session-only advisories.' as const;

export const WRITING_QA_LIMITS = Object.freeze({
  maxInputUtf16Chars: 200_000,
  maxInputUtf8Bytes: 2_097_152,
  maxPairedSegments: 100,
  maxSelectedExpressions: 1_000,
  maxProtectedExpressions: 10_000,
  maxProtectedSpanOccurrences: 10_000,
  maxLiteralRules: 250,
  maxPreferredVariants: 3_000,
  defaultMaxFindings: 5_000,
  hardMaxFindings: 10_000,
  maxScanOpsBudget: 2_000_000,
  maxPortablePolicyBytes: 2_097_152,
  maxExcerptContextChars: 48,
});

export const QaModeSchema = z.enum(['single-document', 'bilingual-pair']);
export type QaMode = z.infer<typeof QaModeSchema>;

export const QaDocumentFormatSchema = z.enum(['txt', 'markdown']);
export type QaDocumentFormat = z.infer<typeof QaDocumentFormatSchema>;

export const QaLanguageSchema = z.enum(['en', 'tr', 'undetermined']);
export type QaLanguage = z.infer<typeof QaLanguageSchema>;

export const QaSectionScopeSchema = z.enum([
  'all',
  'title',
  'abstract',
  'introduction',
  'methods',
  'results',
  'discussion',
  'conclusion',
  'acknowledgments',
  'references',
  'unknown',
]);
export type QaSectionScope = z.infer<typeof QaSectionScopeSchema>;

export const QaCheckIdSchema = z.enum([
  'terminology-occurrences',
  'terminology-consistency',
  'editorial-policy',
  'phrase-consistency',
  'bilingual-terminology',
  'bilingual-surface-checks',
]);
export type QaCheckId = z.infer<typeof QaCheckIdSchema>;

export const QaFindingCategorySchema = z.enum([
  'terminology',
  'editorial',
  'phrasebank',
  'bilingual',
  'surface',
]);
export type QaFindingCategory = z.infer<typeof QaFindingCategorySchema>;

export const QaFindingKindSchema = z.enum([
  'protected-expression-review',
  'ambiguous-homonym',
  'nonpreferred-variant-use',
  'inconsistent-concept-variants',
  'advisory-case-mismatch',
  'editorial-preferred-form',
  'editorial-avoid-form',
  'editorial-case-policy',
  'editorial-abbreviation-policy',
  'editorial-conflict-suppressed',
  'phrase-repetition-advisory',
  'bilingual-missing-target-term',
  'bilingual-target-only-term',
  'bilingual-possible-mismatch',
  'bilingual-variant-inconsistency',
  'bilingual-cannot-assess',
  'bilingual-numeric-surface-diff',
  'bilingual-placeholder-diff',
  'bilingual-possible-inflected-target',
  'turkish-morphology-advisory',
  'english-morphology-advisory',
  'abbreviation-used-before-expansion',
]);
export type QaFindingKind = z.infer<typeof QaFindingKindSchema>;

export const QaFindingSeveritySchema = z.enum(['info', 'advisory', 'warning']);
export type QaFindingSeverity = z.infer<typeof QaFindingSeveritySchema>;

export const QaSideSchema = z.enum(['single', 'source', 'target', 'pair']);
export type QaSide = z.infer<typeof QaSideSchema>;

export const QaSpanSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    surface: z.string().min(1),
  })
  .strict()
  .superRefine((span, ctx) => {
    if (span.end <= span.start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'QaSpan UTF-16 end must strictly exceed start.',
      });
    }
    if (span.surface.length !== span.end - span.start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `QaSpan surface UTF-16 length (${span.surface.length}) must equal end - start (${span.end - span.start}).`,
      });
    }
  });
export type QaSpan = z.infer<typeof QaSpanSchema>;

export const QaPairedSegmentSchema = z
  .object({
    id: OpaqueIdSchema,
    section: QaSectionScopeSchema,
    sourceText: z.string(),
    targetText: z.string(),
  })
  .strict();
export type QaPairedSegment = z.infer<typeof QaPairedSegmentSchema>;

export const QaAuditRequestInputSchema = z
  .object({
    schemaVersion: z.literal(WRITING_QA_SCHEMA_VERSION),
    mode: QaModeSchema,
    format: QaDocumentFormatSchema,
    sourceLanguage: QaLanguageSchema,
    targetLanguage: QaLanguageSchema.nullable().optional(),
    declaredSection: QaSectionScopeSchema,
    singleText: z.string().nullable(),
    pairedSegments: z.array(QaPairedSegmentSchema).max(WRITING_QA_LIMITS.maxPairedSegments),
    enabledChecks: z.array(QaCheckIdSchema).min(1),
    libraryRevision: RevisionSchema.nullable(),
    selectedExpressionIds: z
      .array(OpaqueIdSchema)
      .max(WRITING_QA_LIMITS.maxSelectedExpressions)
      .nullable(),
    policyProfileId: OpaqueIdSchema.nullable(),
    policyWorkspaceRevision: RevisionSchema.nullable(),
    policyDigest: Sha256HexSchema.nullable(),
    maxFindings: z
      .number()
      .int()
      .min(1)
      .max(WRITING_QA_LIMITS.hardMaxFindings),
  })
  .strict();

export interface QaAuditRequest {
  readonly schemaVersion: typeof WRITING_QA_SCHEMA_VERSION;
  readonly mode: QaMode;
  readonly format: QaDocumentFormat;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage | null;
  readonly declaredSection: QaSectionScope;
  readonly singleText: string | null;
  readonly pairedSegments: readonly QaPairedSegment[];
  readonly enabledChecks: readonly QaCheckId[];
  readonly libraryRevision: number | null;
  readonly selectedExpressionIds: readonly string[] | null;
  readonly policyProfileId: string | null;
  readonly policyWorkspaceRevision: number | null;
  readonly policyDigest: string | null;
  readonly maxFindings: number;
}

const utf8Encoder = new TextEncoder();

export function measureUtf8Bytes(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export function parseQaAuditRequest(input: unknown): QaAuditRequest {
  const raw = QaAuditRequestInputSchema.parse(input);
  const targetLanguage: QaLanguage | null = raw.targetLanguage ?? null;

  const uniqueChecks = new Set(raw.enabledChecks);
  if (uniqueChecks.size !== raw.enabledChecks.length) {
    throw new Error('enabledChecks must not contain duplicate check IDs.');
  }

  let totalUtf16 = 0;
  let totalUtf8 = 0;

  if (raw.mode === 'single-document') {
    if (raw.singleText === null) {
      throw new Error('singleText must be provided in single-document QA mode.');
    }
    if (raw.pairedSegments.length > 0) {
      throw new Error('pairedSegments must be empty in single-document QA mode.');
    }
    totalUtf16 = raw.singleText.length;
    totalUtf8 = measureUtf8Bytes(raw.singleText);
  } else {
    if (raw.singleText !== null) {
      throw new Error('singleText must be null in bilingual-pair QA mode.');
    }
    if (!targetLanguage) {
      throw new Error('targetLanguage must be declared in bilingual-pair QA mode.');
    }
    const seenIds = new Set<string>();
    for (const seg of raw.pairedSegments) {
      if (seenIds.has(seg.id)) {
        throw new Error(`Duplicate paired segment id "${seg.id}".`);
      }
      seenIds.add(seg.id);
      totalUtf16 += seg.sourceText.length + seg.targetText.length;
      totalUtf8 += measureUtf8Bytes(seg.sourceText) + measureUtf8Bytes(seg.targetText);
    }
  }

  if (totalUtf16 > WRITING_QA_LIMITS.maxInputUtf16Chars) {
    throw new RangeError(
      `QA input exceeds UTF-16 limit of ${WRITING_QA_LIMITS.maxInputUtf16Chars.toLocaleString('en-US')} code units (received ${totalUtf16.toLocaleString('en-US')}).`,
    );
  }
  if (totalUtf8 > WRITING_QA_LIMITS.maxInputUtf8Bytes) {
    throw new RangeError(
      `QA input exceeds UTF-8 byte limit of ${WRITING_QA_LIMITS.maxInputUtf8Bytes.toLocaleString('en-US')} bytes (received ${totalUtf8.toLocaleString('en-US')}).`,
    );
  }

  const normalized: QaAuditRequest = {
    schemaVersion: raw.schemaVersion,
    mode: raw.mode,
    format: raw.format,
    sourceLanguage: raw.sourceLanguage,
    targetLanguage,
    declaredSection: raw.declaredSection,
    singleText: raw.singleText,
    pairedSegments: raw.pairedSegments.map((s) => ({
      id: s.id,
      section: s.section,
      sourceText: s.sourceText,
      targetText: s.targetText,
    })),
    enabledChecks: [...raw.enabledChecks],
    libraryRevision: raw.libraryRevision,
    selectedExpressionIds: raw.selectedExpressionIds ? [...raw.selectedExpressionIds] : null,
    policyProfileId: raw.policyProfileId,
    policyWorkspaceRevision: raw.policyWorkspaceRevision,
    policyDigest: raw.policyDigest,
    maxFindings: raw.maxFindings,
  };

  return deepFreeze(normalized);
}

export async function computeAuditInputDigest(request: QaAuditRequest): Promise<string> {
  const normalized = parseQaAuditRequest(request);
  return digest({
    schemaVersion: normalized.schemaVersion,
    mode: normalized.mode,
    format: normalized.format,
    sourceLanguage: normalized.sourceLanguage,
    targetLanguage: normalized.targetLanguage,
    declaredSection: normalized.declaredSection,
    singleText: normalized.singleText,
    pairedSegments: normalized.pairedSegments,
    enabledChecks: [...normalized.enabledChecks].sort(compareCodeUnits),
    libraryRevision: normalized.libraryRevision,
    selectedExpressionIds: normalized.selectedExpressionIds
      ? [...normalized.selectedExpressionIds].sort(compareCodeUnits)
      : null,
    policyProfileId: normalized.policyProfileId,
    policyWorkspaceRevision: normalized.policyWorkspaceRevision,
    policyDigest: normalized.policyDigest,
    maxFindings: normalized.maxFindings,
  });
}

const NO_SUGGESTION_KINDS: ReadonlySet<QaFindingKind> = new Set([
  'ambiguous-homonym',
  'editorial-conflict-suppressed',
  'bilingual-cannot-assess',
  'bilingual-possible-inflected-target',
  'turkish-morphology-advisory',
  'english-morphology-advisory',
  'abbreviation-used-before-expansion',
]);

export const QaFindingSchema = z
  .object({
    key: NonBlankTextSchema,
    category: QaFindingCategorySchema,
    kind: QaFindingKindSchema,
    severity: QaFindingSeveritySchema,
    advisoryOnly: z.literal(true),
    autoRewriteForbidden: z.literal(true),
    side: QaSideSchema,
    segmentId: OpaqueIdSchema.nullable(),
    section: QaSectionScopeSchema,
    sourceSpan: QaSpanSchema.nullable(),
    targetSpan: QaSpanSchema.nullable(),
    missingSpanReason: NonBlankTextSchema.nullable(),
    observedSurface: z.string(),
    conceptIds: z.array(OpaqueIdSchema),
    expressionIds: z.array(OpaqueIdSchema),
    ruleIds: z.array(OpaqueIdSchema),
    phraseIds: z.array(OpaqueIdSchema),
    protectedOverlap: z.boolean(),
    suggestedForm: NonBlankTextSchema.nullable(),
    rationale: NonBlankTextSchema,
  })
  .strict()
  .superRefine((finding, ctx) => {
    if (finding.protectedOverlap && finding.suggestedForm !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Protected-span findings must never carry a suggestedForm.',
      });
    }
    if (NO_SUGGESTION_KINDS.has(finding.kind) && finding.suggestedForm !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Ambiguous, conflicted, or unassessable finding kind "${finding.kind}" must never carry a suggestedForm.`,
      });
    }
    if (
      finding.sourceSpan === null &&
      finding.targetSpan === null &&
      finding.missingSpanReason === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Finding with null sourceSpan and null targetSpan must specify missingSpanReason.',
      });
    }
  });
export type QaFinding = z.infer<typeof QaFindingSchema>;

export function parseQaFinding(input: unknown): QaFinding {
  return deepFreeze(QaFindingSchema.parse(input));
}

const SIDE_ORDER: Record<QaSide, number> = {
  single: 0,
  source: 1,
  target: 2,
  pair: 3,
};

export function compareQaFindings(a: QaFinding, b: QaFinding): number {
  const segCmp = compareCodeUnits(a.segmentId ?? '', b.segmentId ?? '');
  if (segCmp !== 0) return segCmp;
  const sideDiff = SIDE_ORDER[a.side] - SIDE_ORDER[b.side];
  if (sideDiff !== 0) return sideDiff;
  const aStart = a.sourceSpan?.start ?? a.targetSpan?.start ?? Number.MAX_SAFE_INTEGER;
  const bStart = b.sourceSpan?.start ?? b.targetSpan?.start ?? Number.MAX_SAFE_INTEGER;
  if (aStart !== bStart) return aStart - bStart;
  const aEnd = a.sourceSpan?.end ?? a.targetSpan?.end ?? Number.MAX_SAFE_INTEGER;
  const bEnd = b.sourceSpan?.end ?? b.targetSpan?.end ?? Number.MAX_SAFE_INTEGER;
  if (aEnd !== bEnd) return aEnd - bEnd;
  const catCmp = compareCodeUnits(a.category, b.category);
  if (catCmp !== 0) return catCmp;
  const kindCmp = compareCodeUnits(a.kind, b.kind);
  if (kindCmp !== 0) return kindCmp;
  return compareCodeUnits(a.key, b.key);
}

export const QaCheckCoverageStatusSchema = z.enum([
  'executed',
  'skipped',
  'incomplete',
  'not-applicable',
]);
export type QaCheckCoverageStatus = z.infer<typeof QaCheckCoverageStatusSchema>;

export const QaCheckCoverageSchema = z
  .object({
    checkId: QaCheckIdSchema,
    status: QaCheckCoverageStatusSchema,
    findingCount: z.number().int().min(0),
    summary: NonBlankTextSchema,
  })
  .strict();
export type QaCheckCoverage = z.infer<typeof QaCheckCoverageSchema>;

export const QaGlossaryEntrySchema = z
  .object({
    conceptId: OpaqueIdSchema,
    observedSurfaces: z.array(NonBlankTextSchema).min(1),
    occurrenceCount: z.number().int().min(1),
    ambiguous: z.boolean(),
    hasProtectedExpression: z.boolean(),
    expressions: z.array(
      z
        .object({
          expressionId: OpaqueIdSchema,
          text: NonBlankTextSchema,
          languageLabel: NonBlankTextSchema,
          role: ExpressionRoleSchema,
          protectedByAssertion: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();
export type QaGlossaryEntry = z.infer<typeof QaGlossaryEntrySchema>;

export const QaPhraseReferenceSchema = z
  .object({
    phraseId: OpaqueIdSchema,
    variantId: OpaqueIdSchema,
    section: QaSectionScopeSchema,
    language: z.enum(['en', 'tr']),
    text: NonBlankTextSchema,
    cautionNote: z.string().nullable(),
  })
  .strict();
export type QaPhraseReference = z.infer<typeof QaPhraseReferenceSchema>;

export const QaRuleConflictSchema = z
  .object({
    ruleIdA: OpaqueIdSchema,
    ruleIdB: OpaqueIdSchema,
    pattern: NonBlankTextSchema,
    reason: NonBlankTextSchema,
  })
  .strict();
export type QaRuleConflict = z.infer<typeof QaRuleConflictSchema>;

export const QaProtectedCoverageStatusSchema = z.enum([
  'complete',
  'incomplete',
  'unavailable',
]);
export type QaProtectedCoverageStatus = z.infer<typeof QaProtectedCoverageStatusSchema>;

export const QaProtectedCoverageSchema = z
  .object({
    status: QaProtectedCoverageStatusSchema,
    protectedExpressionCount: z.number().int().min(0),
    protectedSpanCount: z.number().int().min(0),
    maxProtectedExpressions: z.number().int().min(1),
    maxProtectedSpanOccurrences: z.number().int().min(1),
    reason: NonBlankTextSchema.nullable(),
  })
  .strict();
export type QaProtectedCoverage = z.infer<typeof QaProtectedCoverageSchema>;

export const QaAuditResultSchema = z
  .object({
    schemaVersion: z.literal(WRITING_QA_SCHEMA_VERSION),
    engineVersion: z.literal(WRITING_QA_ENGINE_VERSION),
    parserVersion: NonBlankTextSchema,
    matcherVersion: NonBlankTextSchema,
    auditedAt: UtcIsoTimestampSchema,
    mode: QaModeSchema,
    format: QaDocumentFormatSchema,
    sourceLanguage: QaLanguageSchema,
    targetLanguage: QaLanguageSchema.nullable(),
    declaredSection: QaSectionScopeSchema,
    libraryRevision: RevisionSchema.nullable(),
    selectedExpressionCount: z.number().int().min(0),
    excludedExpressionCount: z.number().int().min(0),
    policyProfileId: OpaqueIdSchema.nullable(),
    policyWorkspaceRevision: RevisionSchema.nullable(),
    policyDigest: Sha256HexSchema.nullable(),
    inputDigest: Sha256HexSchema,
    findingBudget: z.number().int().min(1).max(WRITING_QA_LIMITS.hardMaxFindings),
    incomplete: z.boolean(),
    incompleteReason: NonBlankTextSchema.nullable(),
    protectedCoverage: QaProtectedCoverageSchema.optional(),
    coverage: z.array(QaCheckCoverageSchema),
    findings: z.array(QaFindingSchema),
    scopedGlossary: z.array(QaGlossaryEntrySchema),
    phraseReferences: z.array(QaPhraseReferenceSchema),
    conflicts: z.array(QaRuleConflictSchema),
    limitations: z.array(NonBlankTextSchema),
    noQualityScoreDisclosure: NonBlankTextSchema,
  })
  .strict()
  .superRefine((res, ctx) => {
    if (res.incomplete && res.incompleteReason === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Incomplete QA audit result must provide incompleteReason.',
      });
    }
    if (res.findings.length > res.findingBudget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Findings count (${res.findings.length}) exceeds findingBudget (${res.findingBudget}).`,
      });
    }
  });
export type QaAuditResult = z.infer<typeof QaAuditResultSchema>;

export function parseQaAuditResult(input: unknown): QaAuditResult {
  return deepFreeze(QaAuditResultSchema.parse(input));
}
