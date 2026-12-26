import type { CanonicalCandidateMatchEvidence, StagedRowReconciliationResult } from '../staging-reconciliation';
import type { ChangePayload } from '@/domain/changes';
import type { PreCommitBackupProof } from '@/domain/review-guard';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  FieldProposal,
  HumanSuitabilityDecision,
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type {
  StagedReconciliationDecisionKind,
  StagingCollectionRecord,
  StagingExpectedCanonicalOpSpec,
  StagingFieldValues,
  StagingPersistenceMode,
  StagingPromotionAttributionKind,
  StagingPromotionBatchReceipt,
  StagingPromotionFieldAttributionEntry,
  StagingPromotionFieldOrigin,
  StagingRowPromotionStatus,
  StagingSourceReceipt,
} from '@/domain/staging-collections';

export interface ResolvedHumanSelectedField {
  readonly value: string | null;
  readonly fieldOrigin: StagingPromotionFieldOrigin | null;
  readonly attributionKind: StagingPromotionAttributionKind | null;
  readonly providerId: string | null;
  readonly modelId: string | null;
  readonly proposalId: string | null;
}

export interface FiveLayerRowInspectorView {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly sourceName: string;
  readonly layer1Original: StagingFieldValues;
  readonly layer2Working: StagingFieldValues;
  readonly layer3CanonicalMatch: {
    readonly classification: StagedRowReconciliationResult['classification'];
    readonly primaryTargetConceptId: string | null;
    readonly primaryTargetLabel: string | null;
    readonly primaryTargetRevision: number | null;
    readonly primaryMatch: CanonicalCandidateMatchEvidence | null;
    readonly isDecisionStale: boolean;
    readonly staleReason: string | null;
    readonly intraCollectionOverlapCount: number;
    readonly crossCollectionOverlapCount: number;
  };
  readonly layer4AiProposals: {
    readonly present: boolean;
    readonly ramOnly: true;
    readonly providerId: string | null;
    readonly modelId: string | null;
    readonly objective: string | null;
    readonly evaluation: SharedReviewTargetEvaluation | null;
    readonly proposalsByField: Readonly<Record<string, FieldProposal>>;
  };
  readonly layer5FinalSelected: {
    readonly enExpression: string | null;
    readonly trExpression: string | null;
    readonly abbreviation: string | null;
    readonly subjectField: string | null;
    readonly definition: string | null;
    readonly decisionKind: StagedReconciliationDecisionKind;
    readonly suitabilityDecision: HumanSuitabilityDecision;
    readonly readiness:
      | 'ready-create'
      | 'ready-enrich'
      | 'skip-duplicate'
      | 'already-promoted'
      | 'excluded';
    readonly readinessReason: string;
    readonly fieldOrigins?: Readonly<Partial<Record<ReviewFieldKind, ResolvedHumanSelectedField>>>;
  };
}

export interface StagingPromotionPreviewRow {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly actionKind: 'create-new-concept' | 'enrich-existing-concept' | 'skip-duplicate';
  readonly targetConceptId: string;
  readonly targetConceptLabel: string;
  readonly fieldKind: ReviewFieldKind | 'concept-creation' | 'duplicate-skip';
  readonly beforeValue: string | null;
  readonly afterValue: string | null;
  readonly summary: string;
}

export interface StagingPromotionExcludedRow {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly reason: string;
}

export interface StagingPromotionBatchPlan {
  readonly batchIndex: number;
  readonly batchId: string;
  readonly batchPayloadDigest?: string;
  readonly expectedOps?: readonly StagingExpectedCanonicalOpSpec[];
  readonly batchPayload: ChangePayload;
  readonly rowIds: readonly string[];
  readonly rowOutcomes: Readonly<
    Record<
      string,
      {
        readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
        readonly conceptId: string;
      }
    >
  >;
  readonly createdConceptIds: readonly string[];
  readonly updatedConceptIds: readonly string[];
  readonly fieldAttributions?: readonly StagingPromotionFieldAttributionEntry[];
}

export interface StagingPromotionPlan {
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly backupProofAvailable: boolean;
  readonly existingBackupCount: number;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly batches: readonly StagingPromotionBatchPlan[];
  readonly previewRows: readonly StagingPromotionPreviewRow[];
  readonly skippedDuplicates: readonly {
    readonly rowId: string;
    readonly displaySurface: string;
    readonly reason: string;
  }[];
  readonly alreadyPromotedRowIds: readonly string[];
  readonly excludedRows: readonly StagingPromotionExcludedRow[];
  readonly counts: {
    readonly createConceptRowCount: number;
    readonly enrichConceptRowCount: number;
    readonly skippedDuplicateCount: number;
    readonly alreadyPromotedCount: number;
    readonly excludedCount: number;
    readonly totalOps: number;
    readonly batchCount: number;
  };
}

export interface StagingApprovedRowSpec {
  readonly rowWorkingDigest: string;
  readonly decisionKind: StagedReconciliationDecisionKind;
  readonly targetConceptId: string | null;
  readonly promotionStatus: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
}

export interface AuthoritativeStagingCollectionState {
  readonly exists: boolean;
  readonly collection: StagingCollectionRecord | null;
  readonly retentionMode?: StagingPersistenceMode;
  readonly storeEpoch?: number;
  readonly mutationEpoch?: number;
  readonly executionEpoch?: number;
}

export interface StagingPromotionPlanApproval {
  readonly kind: 'staging-promotion-plan-approval-v1';
  readonly approvalId: string;
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionName?: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly retentionMode?: StagingPersistenceMode;
  readonly storeEpoch?: number;
  readonly mutationEpoch?: number;
  readonly executionEpoch?: number;
  readonly sourceMappingDigests?: Readonly<Record<string, string>>;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly batchPayloadDigests: readonly {
    readonly batchIndex: number;
    readonly batchId: string;
    readonly batchPayloadDigest: string;
  }[];
  readonly rowWorkingDigests: Readonly<Record<string, string>>;
  readonly selectedRowSpecs?: Readonly<Record<string, StagingApprovedRowSpec>>;
  readonly backupDigest: string | null;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly preCommitBackupAcknowledged: boolean;
  readonly approvedAtIso: string;
  readonly approvalSignatureDigest: string;
}

export interface StagingPromotionReconciliationCheck {
  readonly alreadyReceiptedBatchIds: readonly string[];
  readonly recoveredReceipts: readonly {
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly receipt: StagingPromotionBatchReceipt;
    readonly verifiedRowOutcomes: Readonly<
      Record<
        string,
        {
          readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
          readonly conceptId: string;
        }
      >
    >;
  }[];
  readonly pendingBatches: readonly StagingPromotionBatchPlan[];
  readonly ambiguousCommittedBatchIds?: readonly string[];
}

export interface StagingPromotionExecutionResult {
  readonly status: 'completed' | 'partial-failed' | 'nothing-to-commit' | 'stale-blocked';
  readonly committedReceipts: readonly StagingPromotionBatchReceipt[];
  readonly recoveredReceipts: readonly StagingPromotionBatchReceipt[];
  readonly updatedCollection: StagingCollectionRecord;
  readonly latestSnapshot: LibrarySnapshot;
  readonly failedBatchId?: string;
  readonly errorMessage?: string;
}

export const PROMOTION_CREATE_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'prepare-new-concept',
  'retain-distinct-concept',
]);

export const PROMOTION_ENRICH_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'prepare-complementary-fields',
  'resolve-conflict-prefer-staged',
]);

export const PROMOTION_SKIP_DUPLICATE_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'keep-existing',
  'skip-duplicate',
  'resolve-conflict-keep-existing',
]);

