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
 * TF-AI-01 G01 — Shared Provider-Neutral Terminology Review Contract
 *
 * Defines the unified target identity, review objectives, independent suitability
 * assessment, per-field proposals, abstention statuses, and human field-level
 * decision model shared across Discover, Saved Lexicon (G02), and Staging Collections (G04/G05).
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
  | 'defer';

export interface SuitabilityAssessment {
  readonly targetId: string;
  readonly classification: SuitabilityClassification;
  readonly rationale: string;
  readonly independentOfEnrichment: true;
  readonly humanDecision: HumanSuitabilityDecision;
}

export type ReviewFieldKind =
  | 'en-expression'
  | 'tr-expression'
  | 'abbreviation'
  | 'subject-field'
  | 'definition'
  | 'relation'
  | 'concept-link';

export type FieldAbstentionReason =
  | 'unknown'
  | 'not-applicable'
  | 'insufficient-evidence';

export type FieldProposalStatus =
  | 'proposed'
  | 'abstained'
  | 'kept-existing'
  | 'conflict-flagged';

export type HumanFieldDecisionKind =
  | 'pending'
  | 'accept'
  | 'edit'
  | 'reject'
  | 'defer';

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
  readonly rationale: string;
  readonly evidenceSnippet?: string;
  readonly verifiedSpan?: { readonly start: number; readonly end: number };
  readonly hasConflict: boolean;
  readonly isProtectedNotation: boolean;
  readonly conflictReason?: string;
  readonly targetConceptId?: string;
  readonly relationKind?: ConceptRelationKind;
  readonly humanDecision: HumanFieldDecisionKind;
  readonly editedValue?: string;
}

export type HumanTargetReviewStatus =
  | 'awaiting-review'
  | 'decided'
  | 'applied'
  | 'deferred';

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
  readonly hasAnyConflict: boolean;
  readonly isProtected: boolean;
  readonly humanTargetStatus: HumanTargetReviewStatus;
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
