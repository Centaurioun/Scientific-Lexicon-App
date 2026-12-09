import type { DiscoverAiMultiPacketPlan } from '../discover-ai-review';
import type { ReviewGroup } from '../review-groups';
import type { StagedRowReconciliationResult } from '../staging-reconciliation';
import type { DiscoverAiProviderId } from '../../domain/discover-ai-review';
import type { LanguageTag } from '../../domain/schema';
import type {
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '../../domain/shared-terminology-review';
import type {
  StagedCollectionRow,
  StagingSourceReceipt,
} from '../../domain/staging-collections';

export type StagingAiReviewScopeMode =
  | 'selected-rows'
  | 'current-page'
  | 'filtered-rows'
  | 'unresolved-or-partial'
  | 'all-valid';

export interface StagingAiReviewTarget {
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly sourceReceipt?: StagingSourceReceipt;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly rowWorkingDigest: string;
  readonly coverageKey: string;
  readonly displaySurface: string;
  readonly languageTag: LanguageTag;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly omittedCompatibleFields: readonly ReviewFieldKind[];
  readonly outboundGapFields: readonly ReviewFieldKind[];
  readonly sharedTargetProjection: SharedReviewTargetEvaluation;
}

export interface StagingAiScopeSelectionResult {
  readonly scopeMode: StagingAiReviewScopeMode;
  readonly totalCollectionRows: number;
  readonly validRowCount: number;
  readonly excludedInvalidRowCount: number;
  readonly alreadyCoveredExcludedCount: number;
  readonly cappedCount: number;
  readonly selectedTargets: readonly StagingAiReviewTarget[];
}

export interface StagingAiPacketPlanBuildResult {
  readonly plan: DiscoverAiMultiPacketPlan;
  readonly targetsByRowId: ReadonlyMap<string, StagingAiReviewTarget>;
  readonly reviewGroups: readonly ReviewGroup[];
  readonly omittedCompatibleFieldsByRowId: ReadonlyMap<string, readonly ReviewFieldKind[]>;
  readonly outboundGapFieldsByRowId: ReadonlyMap<string, readonly ReviewFieldKind[]>;
}

export interface StagingAiPerTargetCoverageSummary {
  readonly targetId: string;
  readonly wasGrounded: boolean;
  readonly requestedCount: number;
  readonly aiReviewedCount: number;
  readonly locallyCompatibleCount: number;
  readonly localDeterministicCount: number;
  readonly omittedCount: number;
  readonly invalidBlockedCount: number;
  readonly isFullyFieldCovered: boolean;
}

export interface StagingAiReviewCoverageSummary {
  readonly totalTargets: number;
  readonly groundedTargets: number;
  readonly omittedTargets: number;
  readonly fullyCoveredTargets: number;
  readonly partialTargets: number;
  readonly requestedFieldCount: number;
  readonly aiReviewedFieldCount: number;
  readonly locallyCompatibleFieldCount: number;
  readonly localDeterministicFieldCount: number;
  readonly omittedFieldCount: number;
  readonly invalidBlockedFieldCount: number;
  readonly reviewCompleteness: 'complete' | 'partial' | 'unreviewed';
  readonly perTarget: readonly StagingAiPerTargetCoverageSummary[];
}

export type { DiscoverAiProviderId };
