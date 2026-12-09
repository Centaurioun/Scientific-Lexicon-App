import type {
  Concept,
  ConceptLifecycleStatus,
  LibrarySnapshot,
} from '../../domain/schema';
import type { ReviewFieldKind } from '../../domain/shared-terminology-review';
import type {
  StagedCollectionRow,
  StagingCollectionRecord,
} from '../../domain/staging-collections';

export type StagingReconciliationClassification =
  | 'exact-potential-overlap'
  | 'imported-less-complete'
  | 'imported-more-complete'
  | 'conflicting-field-values'
  | 'ambiguous-multi-concept-match'
  | 'possible-homonym'
  | 'potentially-new'
  | 'invalid-or-incomplete';

export interface ReconciliationFieldDiff {
  readonly fieldKind: ReviewFieldKind;
  readonly fieldLabel: string;
  readonly existingValue: string | null;
  readonly stagedValue: string | null;
  readonly status: 'matched' | 'complementary' | 'missing-in-staged' | 'conflict' | 'both-empty';
}

export interface CanonicalCandidateMatchEvidence {
  readonly conceptId: string;
  readonly conceptRevision: number;
  readonly conceptLifecycleStatus: ConceptLifecycleStatus;
  readonly preferredLabel: string;
  readonly canonicalEnExpressions: readonly string[];
  readonly canonicalTrExpressions: readonly string[];
  readonly canonicalAbbreviations: readonly string[];
  readonly canonicalSubjectFields: readonly string[];
  readonly canonicalDefinitions: readonly string[];
  readonly matchedFields: readonly ReviewFieldKind[];
  readonly matchStrength: 'exact-surface' | 'conservative-case-fold' | 'advisory-semantic';
  readonly hasProtectedExpression: boolean;
  readonly isInactiveTarget: boolean;
  readonly semanticAdvisoryScore?: number;
  readonly rationale: string;
}

export interface CrossCollectionMatchEvidence {
  readonly collectionId: string;
  readonly collectionName: string;
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly hasFieldConflict: boolean;
  readonly matchedFields: readonly ReviewFieldKind[];
}

export interface IntraCollectionMatchEvidence {
  readonly peerRowId: string;
  readonly peerRowNumber: number;
  readonly peerGroupKey: string | null;
  readonly relationKind: 'exact-duplicate' | 'conflicting-group-values' | 'cross-group-homonym';
  readonly detail: string;
}

export interface OptionalLocalSemanticSuggestion {
  readonly rowId: string;
  readonly conceptId: string;
  readonly similarityScore: number;
  readonly advisoryNote: string;
}

export interface StagedRowReconciliationResult {
  readonly rowId: string;
  readonly classification: StagingReconciliationClassification;
  readonly primaryTargetConceptId: string | null;
  readonly canonicalMatches: readonly CanonicalCandidateMatchEvidence[];
  readonly fieldDiffs: readonly ReconciliationFieldDiff[];
  readonly missingFieldsInStaged: readonly ReviewFieldKind[];
  readonly complementaryFieldsInStaged: readonly ReviewFieldKind[];
  readonly conflictingFields: readonly ReconciliationFieldDiff[];
  readonly intraCollectionMatches: readonly IntraCollectionMatchEvidence[];
  readonly crossCollectionMatches: readonly CrossCollectionMatchEvidence[];
  readonly protectedNotation: boolean;
  readonly protectedCaseAdvisoryNotes: readonly string[];
  readonly inactiveCanonicalTarget: boolean;
  readonly hasIntraCollectionDuplicate: boolean;
  readonly hasCrossCollectionOverlap: boolean;
  readonly hasConflictingGroup: boolean;
  readonly hasFormulaWarning: boolean;
  readonly isDecisionStale: boolean;
  readonly staleDecisionReason: string | null;
  readonly rationale: string;
}

export interface StagingReconciliationCounts {
  readonly totalRows: number;
  readonly conceptGroupCount: number;
  readonly validRows: number;
  readonly invalidRows: number;
  readonly exactOverlapCount: number;
  readonly lessCompleteCount: number;
  readonly moreCompleteCount: number;
  readonly conflictingCount: number;
  readonly ambiguousCount: number;
  readonly homonymCount: number;
  readonly potentiallyNewCount: number;
  readonly protectedNotationCount: number;
  readonly inactiveTargetCount: number;
  readonly intraCollectionDuplicateCount: number;
  readonly crossCollectionOverlapCount: number;
  readonly conflictingGroupCount: number;
  readonly unresolvedDecisionCount: number;
  readonly decidedCount: number;
  readonly staleDecisionCount: number;
}

export interface StagingCollectionReconciliationReport {
  readonly collectionId: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly comparedCollectionIds: readonly string[];
  readonly rowsById: Readonly<Record<string, StagedRowReconciliationResult>>;
  readonly orderedResults: readonly StagedRowReconciliationResult[];
  readonly counts: StagingReconciliationCounts;
  readonly elapsedMs: number;
}

export interface IndexedCanonicalConcept {
  readonly concept: Concept;
  readonly isActive: boolean;
  readonly preferredLabel: string;
  readonly enValues: readonly string[];
  readonly trValues: readonly string[];
  readonly abbrValues: readonly string[];
  readonly subjectFields: readonly string[];
  readonly definitions: readonly string[];
  readonly hasProtectedExpression: boolean;
  readonly enKeys: ReadonlySet<string>;
  readonly trKeys: ReadonlySet<string>;
  readonly abbrKeys: ReadonlySet<string>;
  readonly subjectKeys: ReadonlySet<string>;
}

export interface CanonicalConceptIndex {
  readonly byId: ReadonlyMap<string, IndexedCanonicalConcept>;
  readonly byEnKey: ReadonlyMap<string, readonly string[]>;
  readonly byTrKey: ReadonlyMap<string, readonly string[]>;
  readonly byAbbrKey: ReadonlyMap<string, readonly string[]>;
  readonly byAdvisoryLower: ReadonlyMap<string, readonly { conceptId: string; surface: string }[]>;
}

export interface OtherCollectionRowEntry {
  readonly collectionId: string;
  readonly collectionName: string;
  readonly row: StagedCollectionRow;
}

export interface StagingReconciliationInput {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly compareCollections?: readonly StagingCollectionRecord[];
  readonly optionalSemanticSuggestions?: readonly OptionalLocalSemanticSuggestion[];
}
