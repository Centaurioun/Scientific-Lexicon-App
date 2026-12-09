import type { ParsedDocument } from '../../domain/document-input';
import type { Expression, LibrarySnapshot } from '../../domain/schema';
import type {
  QaDocumentFormat,
  QaFinding,
  QaGlossaryEntry,
  QaLanguage,
  QaPairedSegment,
  QaSectionScope,
} from '../../domain/writing-qa';

export interface BilingualQaInput {
  readonly snapshot: LibrarySnapshot;
  readonly format: QaDocumentFormat;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly segments: readonly QaPairedSegment[];
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly enableBilingualTerminology: boolean;
  readonly enableSurfaceChecks: boolean;
  /** Opt-in metadata-gated Turkish morphology (default tr-morph-v3) and Turkish sentence-initial case matching in Paired EN/TR mode. */
  readonly enableTurkishMorphologyAdvisories?: boolean;
  /** B1-06/B1-07: Opt-in advisory English morphology (en-morph-v1) in Paired EN/TR mode. */
  readonly enableEnglishAdvisoryMorphology?: boolean;
  /** B1-09: Opt-in academic Markdown dialect exclusion (md-academic-v1). */
  readonly enableAcademicMarkupExclusion?: boolean;
  readonly maxFindings: number;
  readonly signal?: AbortSignal;
}

export interface BilingualQaOutput {
  readonly parserVersion: string;
  readonly matcherVersion: string;
  readonly selectedExpressionCount: number;
  readonly excludedExpressionCount: number;
  readonly findings: readonly QaFinding[];
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly localizedNumericEquivalencesObserved: number;
  readonly protectedCoverageComplete?: boolean;
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export interface SurfaceToken {
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly normalizedKey: string;
}

export interface NumericSurfaceToken extends SurfaceToken {
  readonly ambiguousSeparator: ',' | '.' | null;
  readonly groupSeparatorUsed: ',' | '.' | null;
}

export interface CrossSegmentUse {
  readonly segmentId: string;
  readonly section: QaSectionScope;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly expressionIds: readonly string[];
  readonly protectedOverlap: boolean;
}

export interface BilingualAdvisoryTargetMatch {
  readonly conceptId: string;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly expressionIds: readonly string[];
  readonly protectedOverlap: boolean;
  readonly rationale: string;
  readonly isMorphInflected: boolean;
}

export interface GlossaryObservedInfo {
  readonly surfaces: Set<string>;
  count: number;
  ambiguous: boolean;
}

export interface BilingualFindingSink {
  pushFinding(candidate: QaFinding): boolean;
  markIncomplete(reason: string | null): void;
  isIncomplete(): boolean;
  getRemainingBudget(): number;
  isProtectedCoverageComplete(): boolean;
  markProtectedCoverageIncomplete(): void;
}

export interface SegmentParsedPair {
  readonly seg: QaPairedSegment;
  readonly sourceDoc: ParsedDocument;
  readonly targetDoc: ParsedDocument;
}

export type ExpressionIndexByConcept = ReadonlyMap<string, readonly Expression[]>;
