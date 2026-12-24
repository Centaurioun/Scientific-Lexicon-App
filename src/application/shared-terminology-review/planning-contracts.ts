import type { ChangeOp, ChangePayload } from '../../domain/changes';
import type {
  ConceptDefinition,
  ConceptLabel,
  ExpressionRole,
  LanguageUse,
} from '../../domain/schema';
import type {
  CanonicalTargetApplicationReceipt,
  FieldProposal,
  SharedReviewFieldPreviewRow,
} from '../../domain/shared-terminology-review';
import type { CurationCartItemDraft } from '../curation-cart';

export interface SharedReviewBatchGroup {
  readonly batchPayload: ChangePayload;
  readonly targetIds: readonly string[];
  readonly proposalIds: readonly string[];
  readonly targetOpSpecs?: Readonly<
    Record<
      string,
      {
        readonly opIds: readonly string[];
        readonly proposalIds: readonly string[];
      }
    >
  >;
}

export interface SharedReviewCanonicalApplicationPlan {
  readonly drafts: readonly CurationCartItemDraft[];
  readonly changeBatches: readonly ChangePayload[];
  readonly batchGroups: readonly SharedReviewBatchGroup[];
  readonly phrasebankItems: ReadonlyArray<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }>;
  readonly rejectedTargetIds: readonly string[];
  readonly skippedUnattachedProposals: readonly FieldProposal[];
  readonly previewRows: readonly SharedReviewFieldPreviewRow[];
  readonly affectedTargetIds: readonly string[];
  readonly totalOperationsCount: number;
  readonly targetApplicationReceipts?: readonly CanonicalTargetApplicationReceipt[];
}

export interface WorkingConceptPlanState {
  readonly conceptId: string;
  revision: number;
  labels: ConceptLabel[];
  subjectFields: string[];
  definitions: ConceptDefinition[];
  notes: string;
  domainProfileIds: string[];
  activeExpressions: Array<{
    readonly id: string;
    readonly text: string;
    readonly language: LanguageUse;
    readonly role: ExpressionRole;
    readonly isProtected: boolean;
  }>;
}

export type WorkingConceptPlanEntry = WorkingConceptPlanState & {
  readonly initialRevision: number;
};

export interface PlannedOpRecord {
  readonly op: ChangeOp;
  readonly targetId: string;
  readonly proposalIds: readonly string[];
}
