import type {
  Wp06LiteralRuleProjection,
  Wp06PreferredVariantProjection,
} from '@/application/editorial-profiles';
import type { ProtectedSpanRange } from '@/application/writing-qa-terminology';
import type { ParsedDocument } from '@/domain/document-input';
import type { EditorialProfileLocale } from '@/domain/phrasebank';
import type {
  QaFinding,
  QaLanguage,
  QaPhraseReference,
  QaProtectedCoverageStatus,
  QaRuleConflict,
  QaSectionScope,
  QaSide,
} from '@/domain/writing-qa';

export interface LoadedWp06VariantProjection extends Wp06PreferredVariantProjection {
  readonly cautionNote: string | null;
}

export interface LoadedWp06EditorialPolicy {
  readonly workspaceRevision: number;
  readonly profileId: string;
  readonly profileName: string;
  readonly locale: EditorialProfileLocale;
  readonly policyDigest: string;
  readonly literalRules: readonly Wp06LiteralRuleProjection[];
  readonly excludedLiteralRuleCount: number;
  readonly preferredVariants: readonly LoadedWp06VariantProjection[];
  readonly excludedPreferredVariantCount: number;
  readonly excludedArchivedPhraseCount: number;
  readonly conflicts: readonly QaRuleConflict[];
  readonly conflictedRuleIds: readonly string[];
}

export interface EditorialAndPhraseQaInput {
  readonly policy: LoadedWp06EditorialPolicy;
  readonly text: string;
  readonly parsedDocument: ParsedDocument;
  readonly language: QaLanguage;
  readonly section: QaSectionScope;
  readonly side: QaSide;
  readonly segmentId: string | null;
  readonly protectedSpans: readonly ProtectedSpanRange[];
  readonly protectedCoverageStatus?: QaProtectedCoverageStatus;
  readonly enableEditorial: boolean;
  readonly enablePhraseCheck: boolean;
  readonly maxFindings: number;
  readonly signal?: AbortSignal;
}

export interface EditorialAndPhraseQaOutput {
  readonly findings: readonly QaFinding[];
  readonly phraseReferences: readonly QaPhraseReference[];
  readonly appliedRuleCount: number;
  readonly skippedRuleCount: number;
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export interface DetectedSectionRange {
  readonly start: number;
  readonly end: number;
  readonly section: QaSectionScope;
}

export interface EditorialSpanBucket {
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly section: QaSectionScope;
  readonly rules: Wp06LiteralRuleProjection[];
}

export interface EditorialScanState {
  readonly findings: QaFinding[];
  readonly maxFindings: number;
  readonly side: QaSide;
  readonly protectedCoverageStatus: QaProtectedCoverageStatus;
  readonly suppressReplacementsForIncompleteGuard: boolean;
  scanOps: number;
  incomplete: boolean;
  incompleteReason: string | null;
}

export function createEditorialScanState(input: EditorialAndPhraseQaInput): EditorialScanState {
  const protectedCoverageStatus: QaProtectedCoverageStatus =
    input.protectedCoverageStatus ?? 'complete';
  return {
    findings: [],
    maxFindings: input.maxFindings,
    side: input.side,
    protectedCoverageStatus,
    suppressReplacementsForIncompleteGuard: protectedCoverageStatus !== 'complete',
    scanOps: 0,
    incomplete: false,
    incompleteReason: null,
  };
}

export function pushEditorialFinding(
  state: EditorialScanState,
  candidate: QaFinding,
): boolean {
  if (state.findings.length >= state.maxFindings) {
    state.incomplete = true;
    state.incompleteReason =
      state.incompleteReason ??
      `Findings budget (${state.maxFindings.toLocaleString('en-US')}) reached during editorial/phrasebank QA.`;
    return false;
  }
  state.findings.push(candidate);
  return true;
}

export interface EditorialTextSpan {
  readonly start: number;
  readonly end: number;
  readonly surface: string;
}

export function makeEditorialSpanFields(
  side: QaSide,
  start: number,
  end: number,
  surface: string,
): { readonly sourceSpan: EditorialTextSpan | null; readonly targetSpan: EditorialTextSpan | null } {
  const span: EditorialTextSpan = { start, end, surface };
  return side === 'target'
    ? { sourceSpan: null, targetSpan: span }
    : { sourceSpan: span, targetSpan: null };
}
