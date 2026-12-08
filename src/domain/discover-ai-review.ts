import type {
  ConceptLifecycleStatus,
  ConceptRelationKind,
  ExpressionRole,
  LanguageTag,
  OccurrenceState,
} from './schema';
import type {
  FieldAbstentionReason,
  ReviewFieldKind,
  ReviewObjective,
  SuitabilityClassification,
} from './shared-terminology-review';

/**
 * PR06 — Provider-Neutral Discover AI Review Packet & Response Contract
 *
 * Defines the bounded, provenance-bound JSON schema shared by:
 * - Local Offline Packet Export & Structured Response Import (PR06)
 * - Gemini Provider Adapter (PR07)
 * - Supported ChatGPT Sign in with ChatGPT / Responses API Adapter (PR08)
 * - Permitted Anthropic Claude API Adapter (PR09)
 */

export const DISCOVER_AI_REVIEW_SCHEMA_VERSION = 'discover-ai-review.v1' as const;
export const MAX_DISCOVER_AI_REVIEW_PACKET_BYTES = 256 * 1024; // 256 KiB

export type DiscoverAiProviderId =
  | 'manual-packet'
  | 'gemini'
  | 'chatgpt-siwc'
  | 'claude';

export type DiscoverAiRecommendedAction =
  | 'approve-create-concept'
  | 'approve-link-existing'
  | 'link-variant-to-group'
  | 'propose-phrasebank'
  | 'dismiss-noise';

export interface DiscoverAiPacketCandidateGroup {
  readonly groupKey: string;
  readonly displaySurface: string;
  readonly normalizedSurface: string;
  readonly languageTag: LanguageTag;
  readonly occurrenceCount: number;
  readonly representativeOccurrenceId: string;
  readonly representativeSpan: { readonly start: number; readonly end: number };
  readonly variants: ReadonlyArray<{ readonly surface: string; readonly count: number }>;
  readonly states: readonly OccurrenceState[];
  readonly matchedConceptIds: readonly string[];
  readonly qualityCategory: string;
  readonly priorityTier: string;
  readonly contextSnippet: string;
}

export interface DiscoverAiPacketLexiconConceptSummary {
  readonly conceptId: string;
  readonly preferredLabel: string;
  readonly subjectFields: readonly string[];
  readonly lifecycleStatus: ConceptLifecycleStatus;
  readonly hasProtectedExpressions: boolean;
  readonly expressions: readonly string[];
}

export interface DiscoverAiFieldProposalDto {
  readonly proposalId?: string;
  readonly fieldKind: ReviewFieldKind;
  readonly proposedValue?: string | null;
  readonly abstentionReason?: FieldAbstentionReason;
  readonly rationale?: string;
  readonly targetConceptId?: string;
  readonly relationKind?: ConceptRelationKind;
}

export interface DiscoverAiReviewPacketV1 {
  readonly schemaVersion: typeof DISCOVER_AI_REVIEW_SCHEMA_VERSION;
  readonly packetDigest: string;
  readonly exportedAtIso: string;
  readonly runId: string;
  readonly sourceTextDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly reviewObjective?: ReviewObjective;
  readonly deepReview?: boolean;
  readonly refinementInstruction?: string;
  readonly candidateGroups: readonly DiscoverAiPacketCandidateGroup[];
  readonly lexiconConcepts: readonly DiscoverAiPacketLexiconConceptSummary[];
}

export interface DiscoverAiGroupRecommendation {
  readonly groupKey: string;
  readonly recommendedAction: DiscoverAiRecommendedAction;
  readonly suggestedSurface?: string;
  readonly suggestedLanguageTag?: LanguageTag;
  readonly suggestedEnExpression?: string;
  readonly suggestedTrExpression?: string;
  readonly suggestedAbbreviation?: string;
  readonly suggestedSubjectField?: string;
  readonly suggestedDefinition?: string;
  readonly suggestedRole?: ExpressionRole;
  readonly targetConceptId?: string;
  readonly targetGroupKey?: string;
  readonly homonymOverrideReason?: string;
  readonly suitabilityClassification?: SuitabilityClassification;
  readonly suitabilityRationale?: string;
  readonly fieldProposals?: readonly DiscoverAiFieldProposalDto[];
  readonly rationale: string;
}

export interface DiscoverAiMissingTermProposal {
  readonly proposalId: string;
  readonly surface: string;
  readonly languageTag: LanguageTag;
  readonly suggestedRole?: ExpressionRole;
  readonly targetConceptId?: string;
  readonly span?: { readonly start: number; readonly end: number };
  readonly rationale: string;
}

export interface DiscoverAiRelationProposal {
  readonly proposalId: string;
  readonly fromConceptId: string;
  readonly toConceptId: string;
  readonly relationKind: ConceptRelationKind;
  readonly rationale: string;
}

export interface DiscoverAiReviewResponseV1 {
  readonly schemaVersion: typeof DISCOVER_AI_REVIEW_SCHEMA_VERSION;
  readonly packetDigest: string;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly generatedAtIso: string;
  readonly summaryNote?: string;
  readonly groupRecommendations: readonly DiscoverAiGroupRecommendation[];
  readonly missingTerms: readonly DiscoverAiMissingTermProposal[];
  readonly relationProposals?: readonly DiscoverAiRelationProposal[];
}
