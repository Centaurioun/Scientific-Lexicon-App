import type {
  DiscoverAiGroupRecommendation,
  DiscoverAiProviderId,
  DiscoverAiRecommendedAction,
} from './discover-ai-review';
import type {
  ConceptRelationKind,
  ExpressionRole,
  LanguageTag,
} from './schema';

/**
 * TF-AI-01 G01 & G02 — Shared Provider-Neutral Terminology Review Contract
 *
 * Defines the unified target identity, review objectives, independent suitability
 * assessment, per-field proposals, field-level coverage tracking, abstention statuses,
 * advisory Decision Memory matching, human field-level decision model, and canonical
 * application receipts shared across Discover (G01), Saved Lexicon (G02), and
 * Staging Collections (G04/G05).
 */

export const SHARED_TERMINOLOGY_REVIEW_SCHEMA_VERSION =
  'shared-terminology-review.v1' as const;

export type ReviewTargetSourceKind =
  | 'discover-run'
  | 'saved-lexicon'
  | 'staging-collection';

export interface ReviewTargetIdentity {
  readonly sourceKind: ReviewTargetSourceKind;
  readonly targetId: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly conceptRevision?: number;
  readonly sourceRunId?: string;
  readonly sourceTextDigest?: string;
  readonly contentDigest: string;
  readonly representativeSpan?: { readonly start: number; readonly end: number };
}

export type ReviewObjective =
  | 'fill-missing'
  | 'audit-existing'
  | 'comprehensive'
  | 'assessment-only';

export interface ReviewObjectiveConfig {
  readonly objective: ReviewObjective;
  readonly deepReview: boolean;
}

export type SuitabilityClassification =
  | 'suitable'
  | 'academic-phrasebank'
  | 'possibly-non-term'
  | 'context-dependent'
  | 'possible-duplicate'
  | 'uncertain';

export type HumanSuitabilityDecision =
  | 'pending'
  | 'keep-for-lexicon'
  | 'route-phrasebank'
  | 'reject-session'
  | 'resolve-warning'
  | 'retain-warning'
  | 'defer';

export interface SuitabilityAssessment {
  readonly targetId: string;
  readonly classification: SuitabilityClassification;
  readonly rationale: string;
  readonly independentOfEnrichment: true;
  readonly humanDecision: HumanSuitabilityDecision;
  readonly duplicateTargetConceptId?: string;
}

export type ReviewFieldKind =
  | 'en-expression'
  | 'tr-expression'
  | 'abbreviation'
  | 'subject-field'
  | 'definition'
  | 'relation'
  | 'concept-link';

export const STANDARD_ENRICHMENT_FIELD_KINDS: readonly ReviewFieldKind[] = [
  'en-expression',
  'tr-expression',
  'abbreviation',
  'subject-field',
  'definition',
] as const;

export type FieldAbstentionReason =
  | 'unknown'
  | 'not-applicable'
  | 'insufficient-evidence'
  | 'omitted-by-provider';

export type FieldProposalStatus =
  | 'proposed'
  | 'abstained'
  | 'kept-existing'
  | 'conflict-flagged'
  | 'unreviewed';

export type HumanFieldDecisionKind =
  | 'pending'
  | 'accept'
  | 'edit'
  | 'reject'
  | 'exclude'
  | 'defer'
  | 'keep-original';

export type FieldCoverageOrigin =
  | 'ai-reviewed'
  | 'ai-returned'
  | 'ai-explicit-no-change'
  | 'locally-verified-compatible'
  | 'local-deterministic'
  | 'omitted'
  | 'invalid-blocked'
  | 'deferred';

export interface DecisionMemoryAdvisoryMatch {
  readonly decisionId: string;
  readonly decisionKind: string;
  readonly normalizedSurface: string;
  readonly rationale: string;
  readonly scopeSummary: string;
  readonly advisoryNote: string;
}

export interface FieldProposal {
  readonly proposalId: string;
  readonly targetId: string;
  readonly fieldKind: ReviewFieldKind;
  readonly fieldLabel: string;
  readonly languageTag?: LanguageTag;
  readonly expressionRole?: ExpressionRole;
  readonly originalValue: string | null;
  readonly proposedValue: string | null;
  readonly status: FieldProposalStatus;
  readonly abstentionReason?: FieldAbstentionReason;
  readonly coveredByReview?: boolean;
  readonly coverageOrigin?: FieldCoverageOrigin;
  readonly rationale: string;
  readonly evidenceSnippet?: string;
  readonly verifiedSpan?: { readonly start: number; readonly end: number };
  readonly hasConflict: boolean;
  readonly isProtectedNotation: boolean;
  readonly conflictReason?: string;
  readonly targetConceptId?: string;
  readonly targetExpressionId?: string;
  readonly relationKind?: ConceptRelationKind;
  readonly decisionMemoryAdvisory?: DecisionMemoryAdvisoryMatch;
  readonly humanDecision: HumanFieldDecisionKind;
  readonly editedValue?: string;
}

export type HumanTargetReviewStatus =
  | 'awaiting-review'
  | 'decided'
  | 'deferred'
  | 'staged'
  | 'approved-pending-commit'
  | 'committed'
  | 'applied';

export type CanonicalApplicationReceiptStatus =
  | 'not-applied'
  | 'staged'
  | 'approved-pending-commit'
  | 'committed'
  | 'partial-commit'
  | 'failed-or-cancelled'
  | 'stale-revision';

export type SharedReviewReceiptFieldOrigin =
  | 'shared-ai-review'
  | 'human-edited';

export interface CanonicalTargetApplicationFieldAttribution {
  readonly proposalId: string;
  readonly fieldKind: ReviewFieldKind;
  readonly fieldOrigin: SharedReviewReceiptFieldOrigin;
}

export interface CanonicalTargetApplicationReceipt {
  readonly targetId: string;
  readonly status: CanonicalApplicationReceiptStatus;
  readonly batchId?: string;
  readonly appliedLibraryGeneration?: string;
  readonly appliedLibraryRevision?: number;
  readonly committedOpIds?: readonly string[];
  readonly appliedProposalIds: readonly string[];
  readonly reason?: string;
  /** Non-canonical session-only attribution metadata (never travels in Schema v2 backups). */
  readonly nonCanonicalSessionRecord?: true;
  readonly attributionKind?: 'shared-ai-review';
  readonly providerId?: DiscoverAiProviderId;
  readonly modelId?: string;
  readonly responseDigest?: string;
  readonly fieldOrigins?: readonly CanonicalTargetApplicationFieldAttribution[];
}

export interface SharedReviewTargetEvaluation {
  readonly identity: ReviewTargetIdentity;
  readonly displaySurface: string;
  readonly normalizedSurface: string;
  readonly languageTag: LanguageTag;
  readonly occurrenceCount: number;
  readonly representativeOccurrenceId: string;
  readonly contextSnippet: string;
  readonly recommendedAction: DiscoverAiRecommendedAction;
  readonly objective: ReviewObjective;
  readonly deepReview: boolean;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly suitability: SuitabilityAssessment;
  readonly fieldProposals: readonly FieldProposal[];
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly coveredFields?: readonly ReviewFieldKind[];
  readonly uncoveredFields?: readonly ReviewFieldKind[];
  readonly isFullyFieldCovered?: boolean;
  readonly hasAnyConflict: boolean;
  readonly isProtected: boolean;
  readonly humanTargetStatus: HumanTargetReviewStatus;
  readonly canonicalApplicationStatus?: CanonicalApplicationReceiptStatus;
  readonly appliedLibraryRevision?: number;
  readonly sourceRecommendation?: DiscoverAiGroupRecommendation;
}

export interface SharedReviewFieldPreviewRow {
  readonly targetId: string;
  readonly displaySurface: string;
  readonly proposalId: string;
  readonly fieldKind: ReviewFieldKind;
  readonly fieldLabel: string;
  readonly beforeValue: string | null;
  readonly afterValue: string;
  readonly operationSummary: string;
}
