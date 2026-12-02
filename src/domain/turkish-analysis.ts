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

export const TURKISH_ANALYSIS_SCHEMA_VERSION = 1 as const;
export const TURKISH_ANALYSIS_ENGINE_VERSION = 'turkish-analysis-v1' as const;
export const TURKISH_MORPHOLOGY_POLICY_V1 = 'tr-morph-v1' as const;
export const TURKISH_MORPHOLOGY_POLICY_V2 = 'tr-morph-v2' as const;
export const TURKISH_MORPHOLOGY_POLICY_V3 = 'tr-morph-v3' as const;
export const TURKISH_MORPHOLOGY_POLICY_VERSION = TURKISH_MORPHOLOGY_POLICY_V3;
export const TURKISH_DISCOVERY_POLICY_VERSION = 'tr-surface-ngram-v1' as const;
export const TURKISH_REPORT_FORMAT = 'termforge-turkish-analysis-report' as const;

export const TurkishMorphologyPolicyVersionSchema = z.enum([
  TURKISH_MORPHOLOGY_POLICY_V1,
  TURKISH_MORPHOLOGY_POLICY_V2,
  TURKISH_MORPHOLOGY_POLICY_V3,
]);
export type TurkishMorphologyPolicyVersion = z.infer<typeof TurkishMorphologyPolicyVersionSchema>;

export const TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE =
  'Sınırlı deterministik Türkçe ek/yüzey buluşsal analizi; tam Türkçe biçimbirim çözümleyici, kök bulucu, POS etiketleyici veya bilimsel doğruluk ölçütü değildir (G4 NOT READY, G5 NOT ESTABLISHED).' as const;

export const TURKISH_LIMITS = Object.freeze({
  maxInputUtf16Chars: 200_000,
  maxInputUtf8Bytes: 2_097_152,
  maxSelectedExpressions: 1_000,
  defaultMaxOccurrences: 5_000,
  hardMaxOccurrences: 10_000,
  maxTokenNgramWidth: 5,
  maxTokensScanned: 50_000,
  maxScanOpsBudget: 1_500_000,
  maxUnsupportedNotices: 500,
  maxExcerptContextChars: 48,
});

export const TurkishAnalysisModeSchema = z.enum(['tr', 'mixed']);
export type TurkishAnalysisMode = z.infer<typeof TurkishAnalysisModeSchema>;

export const TurkishDocumentFormatSchema = z.enum(['txt', 'markdown']);
export type TurkishDocumentFormat = z.infer<typeof TurkishDocumentFormatSchema>;

export const TurkishCandidateKindSchema = z.enum([
  'exact-registered',
  'morphology-hypothesis',
  'unknown-candidate',
]);
export type TurkishCandidateKind = z.infer<typeof TurkishCandidateKindSchema>;

export function isSplitSurrogateSpan(surface: string): boolean {
  if (surface.length === 0) return true;
  const first = surface.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) {
    return true;
  }
  const last = surface.charCodeAt(surface.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    return true;
  }
  for (let i = 0; i < surface.length; i += 1) {
    const code = surface.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < surface.length ? surface.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export const TurkishSpanSchema = z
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
        message: 'TurkishSpan end must strictly exceed start.',
      });
    }
    if (span.surface.length !== span.end - span.start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `TurkishSpan surface UTF-16 length (${span.surface.length}) must equal end - start (${span.end - span.start}).`,
      });
    }
    if (isSplitSurrogateSpan(span.surface)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'TurkishSpan must not split a UTF-16 surrogate pair.',
      });
    }
  });
export type TurkishSpan = z.infer<typeof TurkishSpanSchema>;

export function parseTurkishSpan(input: unknown): TurkishSpan {
  return deepFreeze(TurkishSpanSchema.parse(input));
}

export const TurkishAnalysisRequestSchema = z
  .object({
    schemaVersion: z.literal(TURKISH_ANALYSIS_SCHEMA_VERSION),
    mode: TurkishAnalysisModeSchema,
    format: TurkishDocumentFormatSchema,
    text: z.string(),
    includeMorphologyHypotheses: z.boolean(),
    includeUnknownDiscovery: z.boolean(),
    includeEnglishExactInMixed: z.boolean(),
    morphologyPolicyVersion: TurkishMorphologyPolicyVersionSchema.optional(),
    enableAcademicMarkupExclusion: z.boolean().optional(),
    libraryRevision: RevisionSchema.nullable(),
    selectedExpressionIds: z
      .array(OpaqueIdSchema)
      .max(TURKISH_LIMITS.maxSelectedExpressions)
      .nullable(),
    maxOccurrences: z
      .number()
      .int()
      .min(1)
      .max(TURKISH_LIMITS.hardMaxOccurrences),
  })
  .strict();

export type TurkishAnalysisRequest = z.infer<typeof TurkishAnalysisRequestSchema>;

const utf8Encoder = new TextEncoder();

export function measureTurkishUtf8Bytes(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export function parseTurkishAnalysisRequest(input: unknown): TurkishAnalysisRequest {
  const parsed = TurkishAnalysisRequestSchema.parse(input);
  const utf16Len = parsed.text.length;
  if (utf16Len > TURKISH_LIMITS.maxInputUtf16Chars) {
    throw new RangeError(
      `Turkish analysis input exceeds UTF-16 limit of ${TURKISH_LIMITS.maxInputUtf16Chars.toLocaleString('en-US')} code units (received ${utf16Len.toLocaleString('en-US')}).`,
    );
  }
  const utf8Bytes = measureTurkishUtf8Bytes(parsed.text);
  if (utf8Bytes > TURKISH_LIMITS.maxInputUtf8Bytes) {
    throw new RangeError(
      `Turkish analysis input exceeds UTF-8 byte limit of ${TURKISH_LIMITS.maxInputUtf8Bytes.toLocaleString('en-US')} bytes (received ${utf8Bytes.toLocaleString('en-US')}).`,
    );
  }
  return deepFreeze({
    ...parsed,
    selectedExpressionIds: parsed.selectedExpressionIds
      ? [...parsed.selectedExpressionIds]
      : null,
  });
}

export async function computeTurkishInputDigest(request: TurkishAnalysisRequest): Promise<string> {
  const normalized = parseTurkishAnalysisRequest(request);
  const resolvedPolicy =
    normalized.morphologyPolicyVersion ?? TURKISH_MORPHOLOGY_POLICY_VERSION;
  return digest({
    schemaVersion: normalized.schemaVersion,
    mode: normalized.mode,
    format: normalized.format,
    text: normalized.text,
    includeMorphologyHypotheses: normalized.includeMorphologyHypotheses,
    includeUnknownDiscovery: normalized.includeUnknownDiscovery,
    includeEnglishExactInMixed: normalized.includeEnglishExactInMixed,
    ...(resolvedPolicy !== TURKISH_MORPHOLOGY_POLICY_V2
      ? { morphologyPolicyVersion: resolvedPolicy }
      : {}),
    libraryRevision: normalized.libraryRevision,
    selectedExpressionIds: normalized.selectedExpressionIds
      ? [...normalized.selectedExpressionIds].sort(compareCodeUnits)
      : null,
    maxOccurrences: normalized.maxOccurrences,
  });
}

export const TurkishExactMatchSchema = z
  .object({
    id: OpaqueIdSchema,
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    surface: NonBlankTextSchema,
    sectionIndex: z.number().int().min(0),
    sentenceId: z.number().int().min(0),
    expressionIds: z.array(OpaqueIdSchema).min(1),
    conceptIds: z.array(OpaqueIdSchema).min(1),
    resolvedConceptId: OpaqueIdSchema.nullable(),
    ambiguous: z.boolean(),
    protectedByAssertion: z.boolean(),
    languageLabels: z.array(NonBlankTextSchema).min(1),
    rationale: NonBlankTextSchema,
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.surface.length !== m.end - m.start || isSplitSurrogateSpan(m.surface)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'TurkishExactMatch span must match UTF-16 surface and avoid split surrogates.',
      });
    }
  });
export type TurkishExactMatch = z.infer<typeof TurkishExactMatchSchema>;

export const TurkishMorphologyAnalysisOptionSchema = z
  .object({
    baseExpressionId: OpaqueIdSchema,
    baseConceptId: OpaqueIdSchema,
    baseText: NonBlankTextSchema,
    inflectedLastToken: NonBlankTextSchema,
    baseLastToken: NonBlankTextSchema,
    suffixChain: z.array(NonBlankTextSchema).min(1).max(3),
    ruleId: NonBlankTextSchema,
    harmonyCheck: z.enum(['front-back-verified', 'consonant-buffer-verified']),
  })
  .strict();
export type TurkishMorphologyAnalysisOption = z.infer<
  typeof TurkishMorphologyAnalysisOptionSchema
>;

export const TurkishMorphologyHypothesisSchema = z
  .object({
    id: OpaqueIdSchema,
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    surface: NonBlankTextSchema,
    sectionIndex: z.number().int().min(0),
    sentenceId: z.number().int().min(0),
    evidenceKind: z.literal('conservative-suffix-hypothesis'),
    advisoryOnly: z.literal(true),
    policyVersion: TurkishMorphologyPolicyVersionSchema,
    exactRegisteredOverlap: z.boolean(),
    exactRegisteredExpressionIds: z.array(OpaqueIdSchema),
    possibleBaseExpressionIds: z.array(OpaqueIdSchema).min(1),
    possibleBaseConceptIds: z.array(OpaqueIdSchema).min(1),
    analyses: z.array(TurkishMorphologyAnalysisOptionSchema).min(1),
    ambiguous: z.boolean(),
    protectedByAssertion: z.boolean().optional(),
    rationale: NonBlankTextSchema,
  })
  .strict()
  .superRefine((h, ctx) => {
    if (h.surface.length !== h.end - h.start || isSplitSurrogateSpan(h.surface)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'TurkishMorphologyHypothesis span must match UTF-16 surface and avoid split surrogates.',
      });
    }
  });
export type TurkishMorphologyHypothesis = z.infer<typeof TurkishMorphologyHypothesisSchema>;

export const TurkishUnknownCandidateSchema = z
  .object({
    id: OpaqueIdSchema,
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    surface: NonBlankTextSchema,
    sectionIndex: z.number().int().min(0),
    sentenceId: z.number().int().min(0),
    tokenCount: z.number().int().min(1).max(TURKISH_LIMITS.maxTokenNgramWidth),
    surfaceGroupKey: NonBlankTextSchema,
    occurrenceCountInDoc: z.number().int().min(1),
    containsSymbolOrCodeToken: z.boolean(),
    heuristicKind: z.literal('bounded-surface-ngram'),
    discoveryPolicyVersion: z.literal(TURKISH_DISCOVERY_POLICY_VERSION),
    rationale: NonBlankTextSchema,
  })
  .strict()
  .superRefine((u, ctx) => {
    if (u.surface.length !== u.end - u.start || isSplitSurrogateSpan(u.surface)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'TurkishUnknownCandidate span must match UTF-16 surface and avoid split surrogates.',
      });
    }
  });
export type TurkishUnknownCandidate = z.infer<typeof TurkishUnknownCandidateSchema>;

export const TurkishCombinedSpanItemSchema = z
  .object({
    spanKey: NonBlankTextSchema,
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    surface: NonBlankTextSchema,
    sectionIndex: z.number().int().min(0),
    sentenceId: z.number().int().min(0),
    primaryKind: TurkishCandidateKindSchema,
    kindsPresent: z.array(TurkishCandidateKindSchema).min(1),
    exactMatchId: OpaqueIdSchema.nullable(),
    morphologyHypothesisId: OpaqueIdSchema.nullable(),
    unknownCandidateId: OpaqueIdSchema.nullable(),
    occurrenceCountInDoc: z.number().int().min(1),
    ambiguous: z.boolean(),
    protectedByAssertion: z.boolean(),
    rationale: NonBlankTextSchema,
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.surface.length !== item.end - item.start || isSplitSurrogateSpan(item.surface)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Combined span item must match UTF-16 surface and avoid split surrogates.',
      });
    }
  });
export type TurkishCombinedSpanItem = z.infer<typeof TurkishCombinedSpanItemSchema>;

export const TurkishUnsupportedReasonSchema = z.enum([
  'symbol-or-numeric-apostrophe',
  'unsupported-suffix-or-harmony',
  'empty-or-no-tr-expressions',
  'excluded-by-expression-cap',
  'budget-exhausted',
]);
export type TurkishUnsupportedReason = z.infer<typeof TurkishUnsupportedReasonSchema>;

export const TurkishUnsupportedNoticeSchema = z
  .object({
    reason: TurkishUnsupportedReasonSchema,
    start: z.number().int().min(0).nullable(),
    end: z.number().int().min(1).nullable(),
    surface: z.string().nullable(),
    message: NonBlankTextSchema,
  })
  .strict();
export type TurkishUnsupportedNotice = z.infer<typeof TurkishUnsupportedNoticeSchema>;

export const TurkishCheckCoverageSchema = z
  .object({
    stage: z.enum(['tokenizer', 'exact-matcher', 'morphology-heuristic', 'unknown-discovery']),
    status: z.enum(['executed', 'skipped', 'incomplete', 'not-applicable']),
    itemCount: z.number().int().min(0),
    summary: NonBlankTextSchema,
  })
  .strict();
export type TurkishCheckCoverage = z.infer<typeof TurkishCheckCoverageSchema>;

export const TurkishScopedGlossaryItemSchema = z
  .object({
    conceptId: OpaqueIdSchema,
    exactSurfacesObserved: z.array(NonBlankTextSchema),
    hypothesisSurfacesObserved: z.array(NonBlankTextSchema),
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
export type TurkishScopedGlossaryItem = z.infer<typeof TurkishScopedGlossaryItemSchema>;

export const TurkishAnalysisResultSchema = z
  .object({
    schemaVersion: z.literal(TURKISH_ANALYSIS_SCHEMA_VERSION),
    engineVersion: z.literal(TURKISH_ANALYSIS_ENGINE_VERSION),
    parserVersion: NonBlankTextSchema,
    matcherVersion: NonBlankTextSchema,
    morphologyPolicyVersion: TurkishMorphologyPolicyVersionSchema,
    discoveryPolicyVersion: z.literal(TURKISH_DISCOVERY_POLICY_VERSION),
    analyzedAt: UtcIsoTimestampSchema,
    mode: TurkishAnalysisModeSchema,
    format: TurkishDocumentFormatSchema,
    includeMorphologyHypotheses: z.boolean(),
    includeUnknownDiscovery: z.boolean(),
    includeEnglishExactInMixed: z.boolean(),
    libraryRevision: RevisionSchema.nullable(),
    selectedExpressionCount: z.number().int().min(0),
    excludedExpressionCount: z.number().int().min(0),
    inputDigest: Sha256HexSchema,
    occurrenceBudget: z.number().int().min(1).max(TURKISH_LIMITS.hardMaxOccurrences),
    uniqueSpanCount: z.number().int().min(0),
    incomplete: z.boolean(),
    incompleteReason: NonBlankTextSchema.nullable(),
    coverage: z.array(TurkishCheckCoverageSchema),
    exactMatches: z.array(TurkishExactMatchSchema),
    morphologyHypotheses: z.array(TurkishMorphologyHypothesisSchema),
    unknownCandidates: z.array(TurkishUnknownCandidateSchema),
    combinedSpans: z.array(TurkishCombinedSpanItemSchema),
    unsupportedNotices: z.array(TurkishUnsupportedNoticeSchema),
    scopedGlossary: z.array(TurkishScopedGlossaryItemSchema),
    limitations: z.array(NonBlankTextSchema),
    noAccuracyClaimDisclosure: NonBlankTextSchema,
  })
  .strict()
  .superRefine((res, ctx) => {
    if (res.incomplete && res.incompleteReason === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Incomplete Turkish analysis result must include incompleteReason.',
      });
    }
    if (res.uniqueSpanCount > res.occurrenceBudget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `uniqueSpanCount (${res.uniqueSpanCount}) exceeds occurrenceBudget (${res.occurrenceBudget}).`,
      });
    }
    const seenCombined = new Set<string>();
    for (const item of res.combinedSpans) {
      if (seenCombined.has(item.spanKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate combined span key "${item.spanKey}".`,
        });
      }
      seenCombined.add(item.spanKey);
    }
  });
export type TurkishAnalysisResult = z.infer<typeof TurkishAnalysisResultSchema>;

export function parseTurkishAnalysisResult(input: unknown): TurkishAnalysisResult {
  return deepFreeze(TurkishAnalysisResultSchema.parse(input));
}

export function compareTurkishSpans(
  a: { start: number; end: number; surface?: string },
  b: { start: number; end: number; surface?: string },
): number {
  if (a.start !== b.start) return a.start - b.start;
  const lenDiff = b.end - b.start - (a.end - a.start);
  if (lenDiff !== 0) return lenDiff;
  return compareCodeUnits(a.surface ?? '', b.surface ?? '');
}
