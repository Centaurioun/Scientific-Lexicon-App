import type {
  DiscoverAiGroupRecommendation,
  DiscoverAiMissingTermProposal,
  DiscoverAiPacketLexiconConceptSummary,
  DiscoverAiProviderId,
  DiscoverAiRelationProposal,
  DiscoverAiReviewPacketV1,
  DiscoverAiReviewResponseV1,
} from '../../domain/discover-ai-review';
import type { LanguageTag, LanguageUse } from '../../domain/schema';
import type { ReviewObjective } from '../../domain/shared-terminology-review';
import type { HybridRetrievalCandidate } from '../hybrid-retrieval';
import type { ReviewGroup } from '../review-groups';

export const MAX_AI_CONTEXT_HYBRID_QUERIES_PER_PACKET = 24 as const;
export const DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET = 120 as const;
export const DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET = 20 as const;
export const DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP = 1 as const;

export type DiscoverAiScopeMode =
  | 'all-eligible'
  | 'selected-subset'
  | 'current-page'
  | 'active-filter';

export interface DiscoverAiLexiconContextRetrievalSummary {
  readonly mode: 'hybrid-rrf' | 'exact-and-lexical-only';
  readonly totalEligibleActiveConcepts: number;
  readonly attachedConceptCount: number;
  readonly directMatchedConceptCount: number;
  readonly exactSurfaceMatchedConceptCount: number;
  readonly denseIndexedConceptCount: number;
  readonly denseMissingConceptCount: number;
  readonly queryVectorsUsedCount: number;
  readonly unprocessedOrOmittedConceptCount: number;
  readonly fallbackReason: string | null;
}

export interface GroundedAiGroupRecommendation {
  readonly recommendation: DiscoverAiGroupRecommendation;
  readonly group: ReviewGroup;
  readonly isValid: boolean;
  readonly hasConflictOrRisk: boolean;
  readonly defaultSelected: boolean;
  readonly humanStatusLabel: 'Already saved' | 'New term' | 'Needs review' | 'Not recommended';
  readonly validationNote: string;
}

export interface GroundedAiMissingTermProposal {
  readonly proposal: DiscoverAiMissingTermProposal;
  readonly isSourceGrounded: boolean;
  readonly verifiedSpan?: { readonly start: number; readonly end: number };
  readonly verifiedContextSnippet?: string;
  readonly hasDuplicateCollision: boolean;
  readonly collidingConceptIds: readonly string[];
  readonly defaultSelected: boolean;
  readonly validationNote: string;
}

export interface GroundedAiRelationProposal {
  readonly proposal: DiscoverAiRelationProposal;
  readonly fromPreferredLabel: string;
  readonly toPreferredLabel: string;
  readonly isValid: boolean;
  readonly defaultSelected: boolean;
  readonly validationNote: string;
}

export interface EvaluatedDiscoverAiReview {
  readonly packet: DiscoverAiReviewPacketV1;
  readonly response: DiscoverAiReviewResponseV1;
  readonly groundedGroups: readonly GroundedAiGroupRecommendation[];
  readonly groundedMissingTerms: readonly GroundedAiMissingTermProposal[];
  readonly groundedRelations: readonly GroundedAiRelationProposal[];
}

export type DiscoverAiPacketExecutionStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'unknown'
  | 'cancelled';

export interface DiscoverAiPacketPlanItem {
  readonly packetIndex: number;
  readonly totalPackets: number;
  readonly packet: DiscoverAiReviewPacketV1;
  readonly byteLength: number;
  readonly groupCount: number;
  readonly status: DiscoverAiPacketExecutionStatus;
  readonly serializedContentDigest?: string;
  readonly contextRetrievalSummary?: DiscoverAiLexiconContextRetrievalSummary;
  readonly errorMessage?: string;
  readonly evaluated?: EvaluatedDiscoverAiReview;
}

export interface DiscoverAiMultiPacketPlan {
  readonly planDigest: string;
  readonly runId: string;
  readonly sourceTextDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly refinementInstruction: string;
  readonly effectiveMaxGroupsPerPacket: number;
  readonly reviewObjective: ReviewObjective;
  readonly deepReview: boolean;
  readonly totalEligibleGroups: number;
  readonly totalByteLength: number;
  readonly packets: readonly DiscoverAiPacketPlanItem[];
  readonly contextRetrievalSummary?: DiscoverAiLexiconContextRetrievalSummary;
}

export interface DiscoverAiCoverageSummary {
  readonly totalEligibleGroups: number;
  readonly fullRunGroupCount?: number;
  readonly scopeMode?: DiscoverAiScopeMode;
  readonly outsideSelectedSubsetCount?: number;
  readonly excludedBySessionRejectionCount?: number;
  readonly alreadyCoveredExcludedCount?: number;
  readonly pendingCount: number;
  readonly runningCount: number;
  readonly reviewedCount: number;
  readonly failedCount: number;
  readonly unknownCount?: number;
  readonly excludedOrCancelledCount: number;
  readonly isComplete: boolean;
  readonly isPartial: boolean;
}

export interface DiscoverAiReviewScopeSelection {
  readonly scopeMode: DiscoverAiScopeMode;
  readonly fullRunGroupCount: number;
  readonly nonRejectedGroupCount: number;
  readonly readyForAiPoolCount: number;
  readonly eligibleGroupsForReview: readonly ReviewGroup[];
  readonly excludedBySessionRejectionCount: number;
  readonly alreadyCoveredExcludedCount: number;
  readonly cappedByCountLimitCount: number;
  readonly outsideSelectedSubsetCount: number;
  readonly visibleFilteredGroupCount: number;
}

export interface PreparedLexiconContextEntry {
  readonly conceptId: string;
  readonly summary: DiscoverAiPacketLexiconConceptSummary;
  readonly retrievalCandidate: HybridRetrievalCandidate;
  readonly subjectFieldTokens: ReadonlySet<string>;
  readonly expressionTokens: ReadonlySet<string>;
}

export interface PreparedLexiconContextInventory {
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly entries: readonly PreparedLexiconContextEntry[];
  readonly retrievalCandidates: readonly HybridRetrievalCandidate[];
  readonly entryByConceptId: ReadonlyMap<string, PreparedLexiconContextEntry>;
}

export function inferDiscoverLanguageTag(
  surface: string,
  sourceLanguage?: 'en' | 'tr' | 'mixed',
): LanguageTag {
  if (sourceLanguage === 'tr') return 'tr';
  return /[ğüşıöçĞÜŞİÖÇ]/.test(surface) ? 'tr' : 'en';
}

export function toDiscoverLanguageUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}
