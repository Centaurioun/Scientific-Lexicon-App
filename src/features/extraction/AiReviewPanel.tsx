'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentProviderBadge, presentProviderSetup, presentProviderBilling } from '@/features/ui-locale/ai-connection-copy';
import { presentDiscoverReviewNotice } from './ai-review-copy';
import { presentAiScopePreview, presentAiContextSummary } from './ai-scope-copy';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import {
  buildDiscoverAiReviewPacketPlan,
  buildProviderReviewPrompt,
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  isDiscoverAiPacketPlanFresh,
  mergeEvaluatedDiscoverAiReviews,
  resolveDiscoverAiPacketOperatingCap,
  resolveDiscoverAiReviewScope,
  runCompleteLocalRuleReview,
  validateAndGroundDiscoverAiReviewResponse,
  type DiscoverAiCoverageSummary,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketExecutionStatus,
  type DiscoverAiScopeMode,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
  type GroundedAiMissingTermProposal,
  type GroundedAiRelationProposal,
} from '@/application/discover-ai-review';
import {
  computeAiReviewConsentKey,
  extractOrderedTargetIdsFromPlan,
  extractPacketContentDigestsFromPlan,
  validateAiReviewConsentForDispatch,
  type AiReviewConsentContext,
} from '@/application/ai-review-consent';
import {
  applyBulkFieldDecisionsByKind,
  buildSharedReviewEvaluationsFromDiscoverReview,
  computeDiscoverGroupSignature,
  computeTargetCoverageSignature,
  markEvaluationsApplicationStatus,
  planSharedReviewCanonicalApplication,
  reconcileSharedReviewEvaluationsWithPrevious,
  setFieldProposalDecision,
  setSuitabilityDecision,
  SharedReviewAsyncEvaluationGuard,
} from '@/application/shared-terminology-review';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import {
  buildCallerAuthHeaders,
  describeProviderConnectionBadge,
} from '@/features/ai-session/ai-session-store';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
  reduceAiReviewLedger,
  summarizeAiReviewLedger,
  type AiReviewExecutionMode,
  type AiReviewLedgerState,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import type { ReviewGroup } from '@/application/review-groups';
import type { ChangePayload } from '@/domain/changes';
import type {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { ImradSection } from '@/domain/phrasebank';
import type { LanguageUse, LibrarySnapshot } from '@/domain/schema';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import type {
  HumanFieldDecisionKind,
  HumanSuitabilityDecision,
  ReviewFieldKind,
  ReviewObjective,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import { formatOptionalScopeKey } from '@/application/semantic-similarity';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useOptionalReviewInbox } from '@/features/review-inbox/ReviewInboxProvider';

import {
  inferDiscoverExpressionLanguage,
  type DiscoverSourceLanguageMode,
} from '@/features/extraction/bulk-approval-coordinator';

const MAX_EXPLICIT_AI_SEMANTIC_QUERIES = 16 as const;
const CURRENT_PAGE_DEFAULT_GROUP_COUNT = 20 as const;

export interface CanonicalCommitReceiptNotification {
  readonly seq: number;
  readonly targetIds: readonly string[];
  readonly committedRevision: number;
}

export interface AiReviewPanelProps {
  run: ExtractionRun;
  /** Full run review groups (or active scope groups) */
  groups: readonly ReviewGroup[];
  /** Currently visible filtered groups in the Discover table */
  visibleGroups?: readonly ReviewGroup[];
  /** Currently visible filtered groups count in the Discover table */
  visibleGroupsCount?: number;
  /** Explicitly selected subset of group keys in the Discover table */
  explicitSelectedGroupKeys?: ReadonlySet<string>;
  /** Session-rejected occurrence IDs */
  rejectedOccurrenceIds?: ReadonlySet<string>;
  /** Active source language mode ('en' | 'tr' | 'mixed') so Turkish terms are never saved as 'en' */
  sourceLanguage?: DiscoverSourceLanguageMode;
  /** Active research field for domain context retrieval */
  researchField?: string;
  qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>;
  snapshot: LibrarySnapshot;
  onReturnToCandidates?: () => void;
  onSelectGroupAndOccurrence: (groupKey: string, occurrenceId: string) => void;
  onStageOrProposeDrafts: (
    drafts: CurationCartItemDraft[],
    mode: 'stage-cart' | 'propose-batches',
    partialCoverageNotice?: string | null,
  ) => Promise<void>;
  onProposeCanonicalPayload?: (
    payload: ChangePayload,
    summaryNotice?: string | null,
  ) => Promise<void>;
  onProposeCanonicalBatches?: (
    batches: readonly ChangePayload[],
    targetIdsByBatch: readonly (readonly string[])[],
    summaryNotice?: string | null,
  ) => Promise<void>;
  lastCommittedCanonicalReceipt?: CanonicalCommitReceiptNotification | null;
  lastCancelledCanonicalSeq?: number;
  onRejectTargetGroups?: (groupKeys: readonly string[]) => void;
  onRouteToPhrasebank: (
    surfaces: Array<{ surface: string; rationale: string }>,
    section?: ImradSection,
  ) => Promise<void>;
  onProposedRelationsChange?: (relations: readonly GroundedAiRelationProposal[]) => void;
}

function toLanguageUse(tag: 'en' | 'en-US' | 'en-GB' | 'tr'): LanguageUse {
  return { kind: 'language', tag };
}

const FIELD_KIND_LABELS: Record<ReviewFieldKind, { en: string; tr: string }> = {
  'en-expression': { en: 'EN Expression', tr: 'İngilizce İfade' },
  'tr-expression': { en: 'TR Expression', tr: 'Türkçe İfade' },
  abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
  'subject-field': { en: 'Subject Field', tr: 'Alan / Disiplin' },
  definition: { en: 'Definition', tr: 'Tanım' },
  relation: { en: 'Relation', tr: 'İlişki' },
  'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
};

const SUITABILITY_LABELS: Record<SuitabilityClassification, { en: string; tr: string; tone: string }> = {
  suitable: { en: 'Suitable Term', tr: 'Uygun Terim', tone: 'tag-green' },
  'academic-phrasebank': { en: 'Phrasebank Candidate', tr: 'İfade Bankası Adayı', tone: 'tag-amber' },
  'possibly-non-term': { en: 'Possibly Non-Term', tr: 'Terim Olmayabilir', tone: 'tag-amber' },
  'context-dependent': { en: 'Context-Dependent', tr: 'Bağlama Bağlı', tone: 'tag' },
  'possible-duplicate': { en: 'Possible Duplicate', tr: 'Olası Tekrar / Eşdeğer', tone: 'tag-amber' },
  uncertain: { en: 'Uncertain Suitability', tr: 'Belirsiz Uygunluk', tone: 'tag' },
};

export function AiReviewPanel({
  run,
  groups,
  visibleGroups,
  visibleGroupsCount,
  explicitSelectedGroupKeys,
  rejectedOccurrenceIds,
  sourceLanguage = 'en',
  researchField,
  qualityByGroupKey,
  snapshot,
  onReturnToCandidates,
  onSelectGroupAndOccurrence,
  onStageOrProposeDrafts,
  onProposeCanonicalPayload,
  onProposeCanonicalBatches,
  lastCommittedCanonicalReceipt,
  lastCancelledCanonicalSeq,
  onRejectTargetGroups,
  onRouteToPhrasebank,
  onProposedRelationsChange,
}: AiReviewPanelProps) {
  const { t, locale } = useUiLocale();
  const {
    callerAccessToken,
    localChatgptPlanReady,
    localChatgptSelectedModelId,
    localChatgptAccountRef,
    localChatgptCredentialEpoch,
    localChatgptLastSuccessAt,
    sessionEpoch,
    providerStatus,
    refreshProviderStatus,
    markProviderSuccess,
  } = useAiSession();

  const geminiAuthorizedOnServer = Boolean(
    callerAccessToken.trim() &&
      providerStatus?.providers.gemini.configured &&
      providerStatus?.providers.gemini.callerAuthOpen &&
      providerStatus?.providers.gemini.authorizedEndpointEnabled,
  );

  const [selectedProvider, setSelectedProvider] = useState<DiscoverAiProviderId>(() =>
    geminiAuthorizedOnServer ? 'gemini' : 'manual-packet',
  );
  const [chatgptConnectionMode, setChatgptConnectionMode] = useState<'' | 'chatgpt-plan' | 'api-key'>('');
  const hasUserSelectedProviderRef = useRef(false);

  // G01 Task 3: Scope, Count, Objective & Packet Operating Cap state
  const [scopeMode, setScopeMode] = useState<DiscoverAiScopeMode>('all-eligible');
  const [excludeAlreadyCovered, setExcludeAlreadyCovered] = useState<boolean>(true);
  const [maxSelectedCount, setMaxSelectedCount] = useState<number | 'all'>('all');
  const [reviewObjective, setReviewObjective] = useState<ReviewObjective>('fill-missing');
  const [deepReview, setDeepReview] = useState<boolean>(false);
  const [requestedPacketCap, setRequestedPacketCap] = useState<number | 'auto'>('auto');

  // Session coverage set: `${contentDigest}::${objective}`.
  // Freeze the active queue's excluded snapshot per planCoverageTriggerKey so completing
  // packets inside a running/partial multi-packet batch never shrinks eligibleGroups mid-run
  // and wipes the active ledger or aborts in-flight packets.
  const [coveredTargetSignaturesState, setCoveredTargetSignaturesState] = useState<{
    readonly runId: string;
    readonly triggerKey: string;
    readonly allCovered: ReadonlySet<string>;
    readonly queueSnapshot: ReadonlySet<string>;
  }>(() => ({
    runId: run.id,
    triggerKey: '',
    allCovered: new Set(),
    queueSnapshot: new Set(),
  }));
  const [appliedTargetGroupKeys, setAppliedTargetGroupKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const [refinementInstruction, setRefinementInstruction] = useState('');
  const [consentedPlanDigest, setConsentedPlanDigest] = useState<string | null>(null);
  const [unknownRetryConsented, setUnknownRetryConsented] = useState<boolean>(false);
  const [inspectedPacketIdx, setInspectedPacketIdx] = useState(0);

  const [ledger, setLedger] = useState<AiReviewLedgerState | null>(null);
  const [evaluatedReview, setEvaluatedReview] = useState<EvaluatedDiscoverAiReview | null>(null);
  const [reviewOriginMode, setReviewOriginMode] = useState<'none' | 'local' | 'external' | 'imported'>('none');

  // Shared Terminology Review Workbench state
  const [sharedEvaluations, setSharedEvaluations] = useState<readonly SharedReviewTargetEvaluation[]>([]);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(null);
  const [editingProposalText, setEditingProposalText] = useState<string>('');
  const [fieldKindFilter, setFieldKindFilter] = useState<'all' | ReviewFieldKind>('all');
  const [missingOnlyFilter, setMissingOnlyFilter] = useState<boolean>(false);
  const [conflictsOnlyFilter, setConflictsOnlyFilter] = useState<boolean>(false);
  const [suitabilityFilter, setSuitabilityFilter] = useState<'all' | SuitabilityClassification>('all');
  const [showDiffPreview, setShowDiffPreview] = useState<boolean>(false);

  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(new Set());
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<string>>(new Set());
  const [selectedRelationIds, setSelectedRelationIds] = useState<Set<string>>(new Set());

  const [importJsonText, setImportJsonText] = useState('');
  const [showPacketInspector, setShowPacketInspector] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);
  const [isRunningProvider, setIsRunningProvider] = useState(false);
  const [pausePending, setPausePending] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (
      geminiAuthorizedOnServer &&
      !hasUserSelectedProviderRef.current &&
      !isRunningProvider &&
      reviewOriginMode === 'none' &&
      selectedProvider === 'manual-packet'
    ) {
      setSelectedProvider('gemini');
    }
  }, [geminiAuthorizedOnServer, isRunningProvider, reviewOriginMode, selectedProvider]);

  const reviewInbox = useOptionalReviewInbox();
  const replaceInboxSourceEvaluations = reviewInbox?.replaceSourceEvaluations;

  // G02: Publish Discover evaluations to the shared RAM-only Review Inbox so Discover and Saved Lexicon appear together
  useEffect(() => {
    if (!replaceInboxSourceEvaluations) return;
    replaceInboxSourceEvaluations({
      sourceKind: 'discover-run',
      evaluations: sharedEvaluations,
    });
  }, [replaceInboxSourceEvaluations, sharedEvaluations]);

  // Reset applied target tracking when run changes
  useEffect(() => {
    setAppliedTargetGroupKeys(new Set());
  }, [run.id]);

  const activeFilterGroupKeys = useMemo(() => {
    const source = visibleGroups ?? groups;
    return new Set(source.map((g) => g.key));
  }, [visibleGroups, groups]);

  const currentPageGroupKeys = useMemo(() => {
    const source = visibleGroups ?? groups;
    return new Set(source.slice(0, CURRENT_PAGE_DEFAULT_GROUP_COUNT).map((g) => g.key));
  }, [visibleGroups, groups]);

  const planCoverageTriggerKey = useMemo(() => {
    const rejectedKey = rejectedOccurrenceIds
      ? Array.from(rejectedOccurrenceIds).sort().join('\u0001')
      : '';
    const subsetKey =
      scopeMode === 'selected-subset' && explicitSelectedGroupKeys
        ? Array.from(explicitSelectedGroupKeys).sort().join('\u0001')
        : scopeMode === 'active-filter'
          ? Array.from(activeFilterGroupKeys).join('\u0001')
          : scopeMode === 'current-page'
            ? Array.from(currentPageGroupKeys).join('\u0001')
            : '';
    return [
      run.id,
      run.text.length,
      snapshot.libraryGeneration,
      snapshot.libraryRevision,
      sourceLanguage,
      researchField ?? '',
      selectedProvider,
      chatgptConnectionMode,
      localChatgptAccountRef ?? '',
      localChatgptCredentialEpoch,
      localChatgptSelectedModelId ?? '',
      reviewObjective,
      deepReview,
      refinementInstruction,
      requestedPacketCap,
      sessionEpoch,
      scopeMode,
      excludeAlreadyCovered,
      maxSelectedCount,
      groups.length,
      rejectedKey,
      subsetKey,
    ].join('::');
  }, [
    run.id,
    run.text.length,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    sourceLanguage,
    researchField,
    selectedProvider,
    chatgptConnectionMode,
    localChatgptAccountRef,
    localChatgptCredentialEpoch,
    localChatgptSelectedModelId,
    reviewObjective,
    deepReview,
    refinementInstruction,
    requestedPacketCap,
    sessionEpoch,
    scopeMode,
    excludeAlreadyCovered,
    maxSelectedCount,
    groups.length,
    rejectedOccurrenceIds,
    explicitSelectedGroupKeys,
    activeFilterGroupKeys,
    currentPageGroupKeys,
  ]);

  useEffect(() => {
    setCoveredTargetSignaturesState((prev) => {
      if (prev.runId !== run.id) {
        return {
          runId: run.id,
          triggerKey: planCoverageTriggerKey,
          allCovered: new Set(),
          queueSnapshot: new Set(),
        };
      }
      if (prev.triggerKey === planCoverageTriggerKey) {
        return prev;
      }
      return {
        runId: run.id,
        triggerKey: planCoverageTriggerKey,
        allCovered: prev.allCovered,
        queueSnapshot: prev.allCovered,
      };
    });
  }, [run.id, planCoverageTriggerKey]);

  const activeQueueCoveredSignatures = useMemo(() => {
    if (coveredTargetSignaturesState.runId !== run.id) {
      return new Set<string>();
    }
    if (coveredTargetSignaturesState.triggerKey !== planCoverageTriggerKey) {
      return coveredTargetSignaturesState.allCovered;
    }
    return coveredTargetSignaturesState.queueSnapshot;
  }, [coveredTargetSignaturesState, run.id, planCoverageTriggerKey]);

  const coveredGroupKeysForActiveObjective = useMemo(() => {
    if (activeQueueCoveredSignatures.size === 0) return new Set<string>();
    const set = new Set<string>();
    for (const group of groups) {
      const sig = `${computeDiscoverGroupSignature(group)}::${reviewObjective}`;
      if (activeQueueCoveredSignatures.has(sig)) {
        set.add(group.key);
      }
    }
    return set;
  }, [groups, activeQueueCoveredSignatures, reviewObjective]);

  const resolvedScope = useMemo(() => {
    return resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: visibleGroupsCount ?? (visibleGroups?.length ?? groups.length),
      scopeMode,
      selectedGroupKeys: scopeMode === 'selected-subset' ? explicitSelectedGroupKeys : undefined,
      currentPageGroupKeys: scopeMode === 'current-page' ? currentPageGroupKeys : undefined,
      activeFilterGroupKeys: scopeMode === 'active-filter' ? activeFilterGroupKeys : undefined,
      rejectedOccurrenceIds,
      coveredGroupKeys: coveredGroupKeysForActiveObjective,
      excludeAlreadyCovered,
      maxSelectedCount,
    });
  }, [
    groups,
    visibleGroups,
    visibleGroupsCount,
    scopeMode,
    explicitSelectedGroupKeys,
    currentPageGroupKeys,
    activeFilterGroupKeys,
    rejectedOccurrenceIds,
    coveredGroupKeysForActiveObjective,
    excludeAlreadyCovered,
    maxSelectedCount,
  ]);

  const eligibleGroups = resolvedScope.eligibleGroupsForReview;
  const effectiveMaxGroupsPerPacket = useMemo(
    () =>
      resolveDiscoverAiPacketOperatingCap({
        providerId: selectedProvider,
        connectionMode:
          selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
            ? chatgptConnectionMode
            : undefined,
        requestedMaxGroupsPerPacket:
          requestedPacketCap === 'auto' ? undefined : requestedPacketCap,
      }),
    [selectedProvider, chatgptConnectionMode, requestedPacketCap],
  );

  const eligibleGroupsKey = useMemo(
    () =>
      `${run.id}:${scopeMode}:${excludeAlreadyCovered}:${maxSelectedCount}:${reviewObjective}:${deepReview}:${effectiveMaxGroupsPerPacket}:${eligibleGroups.length}:${resolvedScope.excludedBySessionRejectionCount}:${eligibleGroups
        .map((g) => g.key)
        .join('\u0000')}`,
    [
      run.id,
      scopeMode,
      excludeAlreadyCovered,
      maxSelectedCount,
      reviewObjective,
      deepReview,
      effectiveMaxGroupsPerPacket,
      eligibleGroups,
      resolvedScope.excludedBySessionRejectionCount,
    ],
  );

  const controllerRef = useRef<DiscoverAiPlanExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DiscoverAiPlanExecutionController();
  }
  if (controllerRef.current.isDisposed()) {
    controllerRef.current.activate();
  }

  const activeProviderMeta = useMemo(() => {
    const meta = providerStatus?.providers[selectedProvider];
    if (!meta || selectedProvider !== 'chatgpt-siwc' || chatgptConnectionMode !== 'chatgpt-plan') return meta;
    return {
      ...meta,
      configured: localChatgptPlanReady,
      reachabilityStatus: localChatgptLastSuccessAt ? ('reachable' as const) : ('unverified' as const),
      lastSuccessfulRequestIso: localChatgptLastSuccessAt,
    };
  }, [providerStatus, selectedProvider, chatgptConnectionMode, localChatgptPlanReady, localChatgptLastSuccessAt]);

  const activeProviderBadge = useMemo(
    () =>
      describeProviderConnectionBadge({
        meta: activeProviderMeta,
        callerAccessToken,
        localChatgptPlanReady,
        chatgptPlanMode: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan',
      }),
    [activeProviderMeta, callerAccessToken, localChatgptPlanReady, selectedProvider, chatgptConnectionMode],
  );

  const effectiveModelId = useMemo(() => {
    if (selectedProvider === 'manual-packet') return 'local-rule-v1';
    if (
      selectedProvider === 'chatgpt-siwc' &&
      chatgptConnectionMode === 'chatgpt-plan' &&
      localChatgptPlanReady &&
      localChatgptSelectedModelId
    ) {
      return localChatgptSelectedModelId;
    }
    return activeProviderMeta?.defaultModelId ?? 'gemini-2.5-flash';
  }, [selectedProvider, activeProviderMeta, chatgptConnectionMode, localChatgptPlanReady, localChatgptSelectedModelId]);

  const orderedEligibleTargetIds = useMemo(
    () => eligibleGroups.map((g) => g.key),
    [eligibleGroups],
  );

  const isSelectedProviderReady = useMemo(() => {
    if (selectedProvider === 'manual-packet') return true;
    if (selectedProvider === 'chatgpt-siwc') {
      if (chatgptConnectionMode === 'chatgpt-plan') return localChatgptPlanReady;
      if (chatgptConnectionMode === 'api-key') {
        return Boolean(activeProviderMeta?.hasServerCredential);
      }
      return false;
    }
    return Boolean(activeProviderMeta?.hasServerCredential);
  }, [
    selectedProvider,
    chatgptConnectionMode,
    localChatgptPlanReady,
    activeProviderMeta,
  ]);

  const liveIdentityRef = useRef<AiReviewLiveIdentity>({
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    connectionMode:
      selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
        ? chatgptConnectionMode
        : undefined,
    modelId: effectiveModelId,
    refinementInstruction,
    reviewObjective,
    deepReview,
    sessionEpoch,
    orderedTargetIds: orderedEligibleTargetIds,
    providerReady: isSelectedProviderReady,
    scopeKey:
      selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
        ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
        : `${selectedProvider}:${chatgptConnectionMode}`,
  });

  liveIdentityRef.current = {
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    connectionMode:
      selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
        ? chatgptConnectionMode
        : undefined,
    modelId: effectiveModelId,
    refinementInstruction,
    reviewObjective,
    deepReview,
    sessionEpoch,
    orderedTargetIds: orderedEligibleTargetIds,
    providerReady: isSelectedProviderReady,
    maxGroupsPerPacket: effectiveMaxGroupsPerPacket,
    scopeKey:
      selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
        ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
        : `${selectedProvider}:${chatgptConnectionMode}`,
  };

  const { runtimeState: localModelRuntimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const localRuntimeReady = localModelRuntimeState.status === 'ready';
  const activeDocumentScope = semanticIdx?.state.activeDocumentScope ?? null;
  const activeDocumentScopeKey = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const [preparedQueryEmbeddings, setPreparedQueryEmbeddings] = useState<
    ReadonlyMap<string, ValidatedEmbeddingRecord>
  >(() => new Map());
  const [preparingSemanticContext, setPreparingSemanticContext] = useState(false);

  const semanticContextAbortRef = useRef<AbortController | null>(null);
  const semanticContextSeqRef = useRef(0);
  const planRefreshSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const localReviewSeqRef = useRef(0);
  const importResponseSeqRef = useRef(0);
  const liveEligibleGroupsKeyRef = useRef(eligibleGroupsKey);
  liveEligibleGroupsKeyRef.current = eligibleGroupsKey;
  const liveSourceLanguageRef = useRef(sourceLanguage);
  liveSourceLanguageRef.current = sourceLanguage;
  const liveResearchFieldRef = useRef(researchField);
  liveResearchFieldRef.current = researchField;
  const liveLedgerRef = useRef(ledger);
  liveLedgerRef.current = ledger;
  const liveFullRunGroupCountRef = useRef(resolvedScope.fullRunGroupCount);
  liveFullRunGroupCountRef.current = resolvedScope.fullRunGroupCount;

  useEffect(() => {
    isMountedRef.current = true;
    const controller = controllerRef.current;
    controller?.activate();
    return () => {
      isMountedRef.current = false;
      controller?.dispose();
      evalGuardRef.current?.invalidate();
      semanticContextAbortRef.current?.abort();
      semanticContextAbortRef.current = null;
      semanticContextSeqRef.current += 1;
      planRefreshSeqRef.current += 1;
      localReviewSeqRef.current += 1;
      importResponseSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    void refreshProviderStatus();
  }, [refreshProviderStatus]);

  useEffect(() => {
    controllerRef.current?.invalidateAndAbort();
    semanticContextAbortRef.current?.abort();
    semanticContextAbortRef.current = null;
    semanticContextSeqRef.current += 1;
    localReviewSeqRef.current += 1;
    importResponseSeqRef.current += 1;
    setPreparingSemanticContext(false);
    setIsRunningProvider(false);
    setPausePending(false);
    setConsentedPlanDigest(null);
    setUnknownRetryConsented(false);
  }, [sessionEpoch]);

  useEffect(() => {
    semanticContextAbortRef.current?.abort();
    semanticContextAbortRef.current = null;
    semanticContextSeqRef.current += 1;
    setPreparingSemanticContext(false);
    setPreparedQueryEmbeddings((prev) => (prev.size === 0 ? prev : new Map()));
  }, [
    run.id,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    activeDocumentScopeKey,
    semanticIdx?.indexVersion,
    localRuntimeReady,
  ]);

  const packetPlan: DiscoverAiMultiPacketPlan | null = ledger?.plan ?? null;

  const refreshPacketPlan = useCallback(
    async (
      overrideQueryEmbeddings?: ReadonlyMap<string, ValidatedEmbeddingRecord>,
    ) => {
      const seq = ++planRefreshSeqRef.current;
      const capturedIdentity = liveIdentityRef.current;
      const capturedEligibleGroupsKey = liveEligibleGroupsKeyRef.current;
      const capturedSourceLanguage = liveSourceLanguageRef.current;
      const capturedResearchField = liveResearchFieldRef.current;
      controllerRef.current?.invalidateAndAbort();
      setIsRunningProvider(false);
      setPausePending(false);
      try {
        const plan = await buildDiscoverAiReviewPacketPlan({
          run,
          groups: eligibleGroups,
          qualityByGroupKey,
          snapshot,
          sourceLanguage,
          researchField,
          providerId: selectedProvider,
          modelId: effectiveModelId,
          refinementInstruction,
          maxGroupsPerPacket: effectiveMaxGroupsPerPacket,
          connectionMode:
            selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
              ? chatgptConnectionMode
              : undefined,
          reviewObjective,
          deepReview,
          embeddingIndex: semanticIdx?.index ?? undefined,
          documentScope: activeDocumentScope,
          queryEmbeddingsBySurface:
            overrideQueryEmbeddings ?? preparedQueryEmbeddings,
        });
        const live = liveIdentityRef.current;
        if (
          !isMountedRef.current ||
          seq !== planRefreshSeqRef.current ||
          live.run.id !== capturedIdentity.run.id ||
          live.run.text !== capturedIdentity.run.text ||
          live.snapshot.libraryGeneration !== capturedIdentity.snapshot.libraryGeneration ||
          live.snapshot.libraryRevision !== capturedIdentity.snapshot.libraryRevision ||
          live.sessionEpoch !== capturedIdentity.sessionEpoch ||
          live.providerId !== capturedIdentity.providerId ||
          live.connectionMode !== capturedIdentity.connectionMode ||
          live.modelId !== capturedIdentity.modelId ||
          live.refinementInstruction !== capturedIdentity.refinementInstruction ||
          live.reviewObjective !== capturedIdentity.reviewObjective ||
          live.deepReview !== capturedIdentity.deepReview ||
          liveEligibleGroupsKeyRef.current !== capturedEligibleGroupsKey ||
          liveSourceLanguageRef.current !== capturedSourceLanguage ||
          liveResearchFieldRef.current !== capturedResearchField
        ) {
          return null;
        }
        setLedger(createInitialAiReviewLedger(plan));
        setInspectedPacketIdx(0);
        return plan;
      } catch {
        if (!isMountedRef.current || seq !== planRefreshSeqRef.current) {
          return null;
        }
        setErrorMessage('Failed to build AI review packet plan.');
        return null;
      }
    },
    [
      run,
      eligibleGroups,
      qualityByGroupKey,
      snapshot,
      sourceLanguage,
      researchField,
      selectedProvider,
      effectiveModelId,
      refinementInstruction,
      effectiveMaxGroupsPerPacket,
      chatgptConnectionMode,
      reviewObjective,
      deepReview,
      semanticIdx?.index,
      activeDocumentScope,
      preparedQueryEmbeddings,
    ],
  );

  const evalGuardRef = useRef<SharedReviewAsyncEvaluationGuard | null>(null);
  if (!evalGuardRef.current) {
    evalGuardRef.current = new SharedReviewAsyncEvaluationGuard();
  }

  const authoritativeEvaluationContextKey = useMemo(() => {
    const mode = selectedProvider === 'chatgpt-siwc' ? chatgptConnectionMode : '';
    const billingIdentity =
      mode === 'chatgpt-plan'
        ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
        : mode;
    return `${run.id}:${run.text.length}:${snapshot.libraryGeneration}:${snapshot.libraryRevision}:${sourceLanguage}:${researchField ?? ''}:${selectedProvider}:${billingIdentity}:${effectiveModelId}:${reviewObjective}:${deepReview}:${refinementInstruction}:${effectiveMaxGroupsPerPacket}:${sessionEpoch}`;
  }, [
    run.id,
    run.text.length,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    sourceLanguage,
    researchField,
    selectedProvider,
    chatgptConnectionMode,
    localChatgptAccountRef,
    localChatgptCredentialEpoch,
    effectiveModelId,
    reviewObjective,
    deepReview,
    refinementInstruction,
    effectiveMaxGroupsPerPacket,
    sessionEpoch,
  ]);

  // G01-F03: Sync SharedReviewTargetEvaluation list whenever evaluatedReview updates,
  // guarding async evaluation construction against stale completion and restoring decisions
  // ONLY when proposal identity and relevant values remain compatible.
  const syncSharedEvaluations = useCallback(
    (
      nextEvaluated: EvaluatedDiscoverAiReview | null,
      originProviderId: DiscoverAiProviderId,
    ) => {
      const guard = evalGuardRef.current!;
      if (!nextEvaluated) {
        guard.invalidate();
        setSharedEvaluations([]);
        return;
      }
      const capturedRunId = run.id;
      const capturedLibGen = snapshot.libraryGeneration;
      const capturedLibRev = snapshot.libraryRevision;
      const seq = guard.begin();
      const packetGroupsByKey = new Map(
        nextEvaluated.packet.candidateGroups.map((cg) => [
          cg.groupKey,
          {
            contextSnippet: cg.contextSnippet,
            representativeOccurrenceId: cg.representativeOccurrenceId,
            representativeSpan: cg.representativeSpan,
          },
        ]),
      );

      void buildSharedReviewEvaluationsFromDiscoverReview({
        groundedGroups: nextEvaluated.groundedGroups,
        packetGroupsByKey,
        run,
        snapshot,
        researchField,
        objective: reviewObjective,
        deepReview,
        providerId: originProviderId,
        modelId: effectiveModelId,
      }).then((built) => {
        const live = liveIdentityRef.current;
        if (
          !isMountedRef.current ||
          !guard.isCurrent(seq) ||
          live.run.id !== capturedRunId ||
          live.snapshot.libraryGeneration !== capturedLibGen ||
          live.snapshot.libraryRevision !== capturedLibRev
        ) {
          return;
        }
        setSharedEvaluations((prev) =>
          reconcileSharedReviewEvaluationsWithPrevious(prev, built, {
            preserveUnmentionedFreshTargets: true,
            currentLibraryGeneration: snapshot.libraryGeneration,
            currentLibraryRevision: snapshot.libraryRevision,
            currentObjective: reviewObjective,
          }),
        );
        // G01-F03: Record covered group signatures ONLY for targets whose requested fields were fully covered
        const groupsByKey = new Map(
          nextEvaluated.groundedGroups.map((g) => [g.group.key, g.group]),
        );
        setCoveredTargetSignaturesState((prev) => {
          const base = prev.runId === capturedRunId ? prev.allCovered : new Set<string>();
          let next: Set<string> | null = null;
          for (const ev of built) {
            if (computeTargetCoverageSignature(ev) !== null) {
              const grp = groupsByKey.get(ev.identity.targetId);
              if (grp) {
                const sig = `${computeDiscoverGroupSignature(grp)}::${ev.objective}`;
                if (!base.has(sig)) {
                  next ??= new Set(base);
                  next.add(sig);
                }
              }
            }
          }
          if (!next && prev.runId === capturedRunId) {
            return prev;
          }
          const finalAll = next ?? base;
          return prev.runId === capturedRunId
            ? {
                ...prev,
                allCovered: finalAll,
              }
            : {
                runId: capturedRunId,
                triggerKey: '',
                allCovered: finalAll,
                queueSnapshot: new Set(),
              };
        });
      });
    },
    [
      run,
      snapshot,
      researchField,
      reviewObjective,
      deepReview,
      effectiveModelId,
    ],
  );

  // G01-F03: Authoritative context inputs invalidate results, consent, and in-flight evaluations
  useEffect(() => {
    evalGuardRef.current?.invalidate();
    localReviewSeqRef.current += 1;
    importResponseSeqRef.current += 1;
    setConsentedPlanDigest(null);
    setUnknownRetryConsented(false);
    setEvaluatedReview(null);
    setSharedEvaluations([]);
    setReviewOriginMode('none');
    setSelectedGroupKeys(new Set());
    setSelectedMissingIds(new Set());
    setSelectedRelationIds(new Set());
    setStatusMessage(null);
    setErrorMessage(null);
    void refreshPacketPlan();
    return () => {
      localReviewSeqRef.current += 1;
      importResponseSeqRef.current += 1;
      controllerRef.current?.invalidateAndAbort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authoritativeEvaluationContextKey]);

  // G01-F03: Selection / queue scope changes refresh the upcoming packet plan and invalidate consent
  // while preserving valid completed results from the same authoritative context.
  useEffect(() => {
    localReviewSeqRef.current += 1;
    importResponseSeqRef.current += 1;
    setConsentedPlanDigest(null);
    setUnknownRetryConsented(false);
    void refreshPacketPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeMode, maxSelectedCount, eligibleGroupsKey]);

  // G01-F04: Apply post-commit canonical receipt notifications only after actual commit succeeds
  const handledCommitSeqRef = useRef<number>(0);
  useEffect(() => {
    if (
      !lastCommittedCanonicalReceipt ||
      lastCommittedCanonicalReceipt.seq <= handledCommitSeqRef.current
    ) {
      return;
    }
    handledCommitSeqRef.current = lastCommittedCanonicalReceipt.seq;
    setSharedEvaluations((prev) =>
      markEvaluationsApplicationStatus({
        evaluations: prev,
        targetIds: new Set(lastCommittedCanonicalReceipt.targetIds),
        status: 'committed',
        appliedLibraryRevision: lastCommittedCanonicalReceipt.committedRevision,
      }),
    );
    setAppliedTargetGroupKeys((prev) => {
      const next = new Set(prev);
      for (const id of lastCommittedCanonicalReceipt.targetIds) {
        next.add(id);
      }
      return next;
    });
  }, [lastCommittedCanonicalReceipt]);

  const handledCancelSeqRef = useRef<number>(0);
  useEffect(() => {
    if (
      !lastCancelledCanonicalSeq ||
      lastCancelledCanonicalSeq <= handledCancelSeqRef.current
    ) {
      return;
    }
    handledCancelSeqRef.current = lastCancelledCanonicalSeq;
    setSharedEvaluations((prev) =>
      prev.map((ev) =>
        ev.canonicalApplicationStatus === 'approved-pending-commit'
          ? {
              ...ev,
              canonicalApplicationStatus: 'not-applied',
              humanTargetStatus: 'decided',
            }
          : ev,
      ),
    );
  }, [lastCancelledCanonicalSeq]);

  const handlePrepareLocalSemanticContext = async () => {
    if (
      !semanticIdx ||
      !localRuntimeReady ||
      !activeDocumentScope ||
      eligibleGroups.length === 0
    ) {
      return;
    }
    semanticContextAbortRef.current?.abort();
    const controller = new AbortController();
    semanticContextAbortRef.current = controller;
    const seq = ++semanticContextSeqRef.current;

    const capturedRunId = run.id;
    const capturedLibGen = snapshot.libraryGeneration;
    const capturedLibRev = snapshot.libraryRevision;
    const capturedScopeKey = activeDocumentScopeKey;

    setPreparingSemanticContext(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const uniqueSurfaces: string[] = [];
      const seen = new Set<string>();
      for (const group of eligibleGroups) {
        const trimmed = group.displaySurface.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        uniqueSurfaces.push(trimmed);
        if (uniqueSurfaces.length >= MAX_EXPLICIT_AI_SEMANTIC_QUERIES) break;
      }

      const nextMap = new Map<string, ValidatedEmbeddingRecord>();
      const langTag =
        sourceLanguage === 'tr'
          ? 'tr'
          : sourceLanguage === 'en'
            ? 'en'
            : 'undetermined';

      for (const surface of uniqueSurfaces) {
        if (
          controller.signal.aborted ||
          seq !== semanticContextSeqRef.current
        ) {
          return;
        }
        const rec = await semanticIdx.embedFocusedQuery(
          surface,
          langTag,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          seq !== semanticContextSeqRef.current ||
          liveIdentityRef.current.run.id !== capturedRunId ||
          liveIdentityRef.current.snapshot.libraryGeneration !==
            capturedLibGen ||
          liveIdentityRef.current.snapshot.libraryRevision !== capturedLibRev ||
          formatOptionalScopeKey(semanticIdx.state.activeDocumentScope) !==
            capturedScopeKey
        ) {
          return;
        }
        nextMap.set(surface, rec);
      }

      setPreparedQueryEmbeddings(nextMap);
      setConsentedPlanDigest(null);
      const refreshed = await refreshPacketPlan(nextMap);
      if (refreshed && seq === semanticContextSeqRef.current) {
        setStatusMessage(
          `Prepared local EmbeddingGemma 2 hybrid RRF context (${nextMap.size} bounded query vectors) across ${refreshed.packets.length} packet(s). Prior consent cleared; review packet payload before sending.`,
        );
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== semanticContextSeqRef.current
      ) {
        return;
      }
      setErrorMessage(
        'Unable to prepare local semantic context; exact and lexical Lexicon retrieval remains active.',
      );
    } finally {
      if (seq === semanticContextSeqRef.current) {
        setPreparingSemanticContext(false);
      }
    }
  };

  // G02-F01: Shared exact outbound consent binding to packet plan digest, serialized packet digests,
  // ordered targets, objective, deepReview, instructions, provider, model, mode, account, credentialEpoch,
  // sessionEpoch, and source/library freshness.
  const activeConsentContext = useMemo<AiReviewConsentContext | null>(() => {
    if (!packetPlan) return null;
    const mode = selectedProvider === 'chatgpt-siwc' ? chatgptConnectionMode : '';
    const accountId =
      mode === 'chatgpt-plan' ? (localChatgptAccountRef ?? 'no-account') : '';
    const credEpoch = mode === 'chatgpt-plan' ? localChatgptCredentialEpoch : 0;
    return {
      sourceKind: 'discover-run',
      planDigest: packetPlan.planDigest,
      packetContentDigests: extractPacketContentDigestsFromPlan(packetPlan),
      orderedTargetIds: extractOrderedTargetIdsFromPlan(packetPlan),
      requestedFields:
        reviewObjective === 'assessment-only'
          ? []
          : [
              'en-expression',
              'tr-expression',
              'abbreviation',
              'subject-field',
              'definition',
              'concept-link',
            ],
      objective: reviewObjective,
      deepReview,
      customInstruction: refinementInstruction,
      provider: selectedProvider,
      model: effectiveModelId,
      connectionMode: mode,
      accountIdentifier: accountId,
      credentialEpoch: credEpoch,
      sessionEpoch,
      sourceFingerprint: `${run.id}:${packetPlan.sourceTextDigest}`,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      researchField,
    };
  }, [
    packetPlan,
    selectedProvider,
    effectiveModelId,
    chatgptConnectionMode,
    localChatgptAccountRef,
    localChatgptCredentialEpoch,
    reviewObjective,
    deepReview,
    refinementInstruction,
    researchField,
    run.id,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    sessionEpoch,
  ]);

  const activeConsentKey = useMemo(() => {
    if (!activeConsentContext) return null;
    return computeAiReviewConsentKey(activeConsentContext);
  }, [activeConsentContext]);

  const userConsented = activeConsentKey !== null && consentedPlanDigest === activeConsentKey;

  const previousConsentKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      previousConsentKeyRef.current !== null &&
      previousConsentKeyRef.current !== activeConsentKey
    ) {
      setConsentedPlanDigest(null);
      setUnknownRetryConsented(false);
    }
    previousConsentKeyRef.current = activeConsentKey;
  }, [activeConsentKey]);

  const setUserConsented = (checked: boolean) => {
    if (checked && activeConsentKey) {
      setConsentedPlanDigest(activeConsentKey);
    } else {
      setConsentedPlanDigest(null);
      setUnknownRetryConsented(false);
    }
  };

  const safeInspectedIdx =
    packetPlan && packetPlan.packets.length > 0
      ? Math.min(inspectedPacketIdx, packetPlan.packets.length - 1)
      : 0;

  const activePacket: DiscoverAiReviewPacketV1 | null = useMemo(() => {
    return packetPlan?.packets[safeInspectedIdx]?.packet ?? null;
  }, [packetPlan, safeInspectedIdx]);

  const packetByteLength = useMemo(() => {
    return packetPlan?.totalByteLength ?? 0;
  }, [packetPlan]);

  const scopePreview = presentAiScopePreview(
    locale,
    packetPlan,
    activePacket?.lexiconConcepts.length ?? null,
    activeProviderMeta?.displayName ?? selectedProvider,
  );

  const ledgerSummary = useMemo(
    () => (ledger ? summarizeAiReviewLedger(ledger) : null),
    [ledger],
  );

  const coverageSummary: DiscoverAiCoverageSummary = useMemo(() => {
    if (reviewOriginMode === 'local' && evaluatedReview) {
      return {
        totalEligibleGroups: eligibleGroups.length,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        alreadyCoveredExcludedCount: resolvedScope.alreadyCoveredExcludedCount,
        pendingCount: 0,
        runningCount: 0,
        reviewedCount: evaluatedReview.groundedGroups.length,
        failedCount: 0,
        unknownCount: 0,
        excludedOrCancelledCount: Math.max(
          0,
          eligibleGroups.length - evaluatedReview.groundedGroups.length,
        ),
        isComplete: evaluatedReview.groundedGroups.length === eligibleGroups.length,
        isPartial:
          evaluatedReview.groundedGroups.length > 0 &&
          evaluatedReview.groundedGroups.length < eligibleGroups.length,
      };
    }
    if (ledgerSummary) {
      return {
        totalEligibleGroups: ledgerSummary.totalEligibleGroups,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        alreadyCoveredExcludedCount: resolvedScope.alreadyCoveredExcludedCount,
        pendingCount: ledgerSummary.pendingGroups,
        runningCount: ledgerSummary.runningGroups,
        reviewedCount: ledgerSummary.reviewedGroups,
        failedCount: ledgerSummary.failedGroups + ledgerSummary.unknownGroups,
        unknownCount: ledgerSummary.unknownGroups,
        excludedOrCancelledCount:
          ledgerSummary.cancelledGroups + ledgerSummary.excludedOrOmittedGroups,
        isComplete: ledgerSummary.isComplete,
        isPartial: ledgerSummary.isPartial,
      };
    }
    return {
      totalEligibleGroups: eligibleGroups.length,
      fullRunGroupCount: resolvedScope.fullRunGroupCount,
      scopeMode: resolvedScope.scopeMode,
      outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
      excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
      alreadyCoveredExcludedCount: resolvedScope.alreadyCoveredExcludedCount,
      pendingCount: eligibleGroups.length,
      runningCount: 0,
      reviewedCount: 0,
      failedCount: 0,
      unknownCount: 0,
      excludedOrCancelledCount: 0,
      isComplete: eligibleGroups.length === 0,
      isPartial: false,
    };
  }, [
    reviewOriginMode,
    evaluatedReview,
    ledgerSummary,
    eligibleGroups.length,
    resolvedScope,
  ]);

  const applyEvaluatedReview = useCallback(
    (
      evaluated: EvaluatedDiscoverAiReview,
      options: { autoSelectLowRisk: boolean; origin: 'local' | 'external' | 'imported' },
    ) => {
      setEvaluatedReview(evaluated);
      setReviewOriginMode(options.origin);
      syncSharedEvaluations(
        evaluated,
        options.origin === 'local' ? 'manual-packet' : selectedProvider,
      );
      if (options.autoSelectLowRisk) {
        setSelectedGroupKeys(
          new Set(
            evaluated.groundedGroups
              .filter((g) => g.defaultSelected)
              .map((g) => g.recommendation.groupKey),
          ),
        );
        setSelectedMissingIds(
          new Set(
            evaluated.groundedMissingTerms
              .filter((m) => m.defaultSelected && m.isSourceGrounded)
              .map((m) => m.proposal.proposalId),
          ),
        );
        setSelectedRelationIds(
          new Set(
            evaluated.groundedRelations
              .filter((r) => r.defaultSelected && r.isValid)
              .map((r) => r.proposal.proposalId),
          ),
        );
      } else {
        setSelectedGroupKeys(new Set());
        setSelectedMissingIds(new Set());
        setSelectedRelationIds(new Set());
      }
      if (onProposedRelationsChange) {
        onProposedRelationsChange(evaluated.groundedRelations.filter((r) => r.isValid));
      }
    },
    [onProposedRelationsChange, selectedProvider, syncSharedEvaluations],
  );

  const handleRunLocalPrioritizer = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    const myLocalSeq = ++localReviewSeqRef.current;
    const capturedIdentity = liveIdentityRef.current;
    const capturedEligibleGroupsKey = liveEligibleGroupsKeyRef.current;
    const capturedSourceLanguage = liveSourceLanguageRef.current;
    const capturedResearchField = liveResearchFieldRef.current;

    const isLocalExecutionCurrent = () => {
      const live = liveIdentityRef.current;
      return (
        isMountedRef.current &&
        localReviewSeqRef.current === myLocalSeq &&
        live.run.id === capturedIdentity.run.id &&
        live.run.text === capturedIdentity.run.text &&
        live.snapshot.libraryGeneration === capturedIdentity.snapshot.libraryGeneration &&
        live.snapshot.libraryRevision === capturedIdentity.snapshot.libraryRevision &&
        live.sessionEpoch === capturedIdentity.sessionEpoch &&
        liveEligibleGroupsKeyRef.current === capturedEligibleGroupsKey &&
        liveSourceLanguageRef.current === capturedSourceLanguage &&
        liveResearchFieldRef.current === capturedResearchField
      );
    };

    try {
      const evaluated = await runCompleteLocalRuleReview({
        run: capturedIdentity.run,
        groups: capturedIdentity.groups,
        qualityByGroupKey,
        snapshot: capturedIdentity.snapshot,
        sourceLanguage: capturedSourceLanguage,
        researchField: capturedResearchField,
      });

      if (!isLocalExecutionCurrent()) {
        return;
      }

      const live = liveIdentityRef.current;
      const latestLedger = liveLedgerRef.current;
      if (
        latestLedger &&
        isDiscoverAiPacketPlanFresh({
          plan: latestLedger.plan,
          run: live.run,
          snapshot: live.snapshot,
          providerId: live.providerId,
          connectionMode: live.connectionMode,
          modelId: live.modelId,
          refinementInstruction: live.refinementInstruction,
          reviewObjective: live.reviewObjective,
          deepReview: live.deepReview,
          totalEligibleGroups: live.groups.length,
          maxGroupsPerPacket: live.maxGroupsPerPacket,
          expectedOrderedTargetIds: live.orderedTargetIds,
        })
      ) {
        setLedger({
          ...latestLedger,
          plan: {
            ...latestLedger.plan,
            packets: latestLedger.plan.packets.map((p) => ({
              ...p,
              status: 'completed' as DiscoverAiPacketExecutionStatus,
              errorMessage: undefined,
            })),
          },
        });
      }

      applyEvaluatedReview(evaluated, {
        autoSelectLowRisk: false,
        origin: 'local',
      });

      const recommendedCount = evaluated.groundedGroups.filter(
        (g) => g.defaultSelected,
      ).length;

      setStatusMessage(
        `Local rule review complete across all ${evaluated.groundedGroups.length} eligible candidate groups (${recommendedCount} recommended low-risk items; ${liveFullRunGroupCountRef.current} total in run). Use "Select recommended" or review individual items below.`,
      );
    } catch {
      if (isLocalExecutionCurrent()) {
        setErrorMessage('Local rule review could not complete.');
      }
    }
  };

  const runControlledExternalPlan = async (mode: AiReviewExecutionMode) => {
    setErrorMessage(null);
    setStatusMessage(null);

    const currentPlan = packetPlan;
    const consentCheck = validateAiReviewConsentForDispatch({
      consentedKey: consentedPlanDigest,
      activePlan: currentPlan,
      context: activeConsentContext,
    });
    if (!consentCheck.valid) {
      setErrorMessage(
        consentCheck.reason ??
          'Please check the per-run consent box acknowledging the exact candidate groups and context snippets that will be sent to the selected provider.',
      );
      return;
    }

    if (mode === 'retry-unknown-consented' && !unknownRetryConsented) {
      setErrorMessage(
        'Retrying uncertain (unknown) packets requires checking the explicit re-consent box acknowledging that an interrupted request may have already consumed provider quota.',
      );
      return;
    }

    if (
      !currentPlan ||
      !isDiscoverAiPacketPlanFresh({
        plan: currentPlan,
        run,
        snapshot,
        providerId: selectedProvider,
        connectionMode:
          selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
            ? chatgptConnectionMode
            : undefined,
        modelId: effectiveModelId,
        refinementInstruction,
        reviewObjective,
        deepReview,
        totalEligibleGroups: eligibleGroups.length,
        maxGroupsPerPacket: effectiveMaxGroupsPerPacket,
        expectedOrderedTargetIds: orderedEligibleTargetIds,
      })
    ) {
      await refreshPacketPlan();
      setErrorMessage(
        'Document or Lexicon state changed since the review plan was built. Re-verify the updated packet scope and check per-run consent before continuing.',
      );
      return;
    }

    const endpointMap: Record<DiscoverAiProviderId, string> = {
      'manual-packet': '',
      gemini: '/api/ai-review/gemini',
      'chatgpt-siwc': '/api/ai-review/chatgpt',
      claude: '/api/ai-review/claude',
    };

    const endpoint = endpointMap[selectedProvider];
    if (!endpoint) {
      await handleRunLocalPrioritizer();
      return;
    }

    if (!callerAccessToken.trim()) {
      setErrorMessage(
        'Session server caller access token is required before sending requests to an external provider. Open "Manage AI connections" to enter it, or use Local Rule Review / Manual Packet Exchange.',
      );
      return;
    }

    if (selectedProvider === 'chatgpt-siwc' && !chatgptConnectionMode) {
      setErrorMessage(
        'Choose ChatGPT plan usage or the separately billed OpenAI API key mode before sending a request.',
      );
      return;
    }
    if (
      selectedProvider === 'chatgpt-siwc' &&
      chatgptConnectionMode === 'chatgpt-plan' &&
      !localChatgptPlanReady
    ) {
      setErrorMessage(
        'ChatGPT plan mode is not connected in this local session. Connect and test the account in AI Control Center.',
      );
      return;
    }

    if (
      selectedProvider === 'chatgpt-siwc' &&
      !localChatgptPlanReady &&
      activeProviderMeta &&
      !activeProviderMeta.hasServerCredential
    ) {
      setErrorMessage(
        'Connect ChatGPT in AI Control Center or configure a server API key. The API key path is billed separately.',
      );
      return;
    }

    const controller = controllerRef.current;
    if (!controller) return;

    localReviewSeqRef.current += 1;
    importResponseSeqRef.current += 1;
    setIsRunningProvider(true);
    setPausePending(false);
    setReviewOriginMode('external');

    try {
      const outcome = await controller.execute({
        plan: currentPlan,
        initialLedger: ledger ?? createInitialAiReviewLedger(currentPlan),
        mode,
        endpoint,
        getLiveIdentity: () => (isMountedRef.current ? liveIdentityRef.current : null),
        expectedSessionEpoch: sessionEpoch,
        expectedScopeKey:
          selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
            ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
            : `${selectedProvider}:${chatgptConnectionMode}`,
        requireCallerToken: true,
        userConsented: true,
        explicitUnknownRetryConsented:
          mode === 'retry-unknown-consented' ? unknownRetryConsented : undefined,
        requestTimeoutMs: 190_000,
        authHeaders: buildCallerAuthHeaders(callerAccessToken),
        chatgptConnectionMode:
          selectedProvider === 'chatgpt-siwc' ? chatgptConnectionMode || undefined : undefined,
        chatgptAccountRef:
          selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
            ? localChatgptAccountRef
            : undefined,
        chatgptCredentialEpoch:
          selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
            ? localChatgptCredentialEpoch
            : undefined,
        onLedgerUpdate: (nextLedger) => {
          if (!isMountedRef.current) return;
          setLedger(nextLedger);
          if (nextLedger.mergedEvaluation) {
            localReviewSeqRef.current += 1;
            importResponseSeqRef.current += 1;
            setEvaluatedReview(nextLedger.mergedEvaluation);
            syncSharedEvaluations(nextLedger.mergedEvaluation, selectedProvider);
            onProposedRelationsChange?.(
              nextLedger.mergedEvaluation.groundedRelations.filter((r) => r.isValid),
            );
          }
        },
        onStatusMessage: (msg) => {
          if (isMountedRef.current) setStatusMessage(msg);
        },
        onErrorMessage: (msg) => {
          if (isMountedRef.current) setErrorMessage(msg);
        },
        onProviderSuccess: (pid) => {
          if (!(pid === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan')) {
            markProviderSuccess(pid);
          }
        },
      });

      if (mode === 'retry-unknown-consented') {
        setUnknownRetryConsented(false);
      }

      if (
        selectedProvider === 'chatgpt-siwc' &&
        chatgptConnectionMode === 'chatgpt-plan' &&
        ['completed', 'partial'].includes(outcome.status)
      ) {
        void refreshProviderStatus();
      }

      if (outcome.status === 'stale-discarded') {
        setErrorMessage(
          'Document, provider, credentials, or Lexicon state changed while the request was in flight. Stale output was safely discarded.',
        );
      }
    } finally {
      setIsRunningProvider(false);
      setPausePending(false);
    }
  };

  const handleInvokeExternalProvider = async () => {
    await runControlledExternalPlan('start-or-resume');
  };

  const handleRetryFailedPacketsOnly = async () => {
    await runControlledExternalPlan('retry-failed');
  };

  const handleRetryUnknownPacketsConsented = async () => {
    await runControlledExternalPlan('retry-unknown-consented');
  };

  const handleContinueRemainingPackets = async () => {
    await runControlledExternalPlan('continue-remaining');
  };

  const handlePauseAfterCurrentPacket = () => {
    controllerRef.current?.pauseAfterCurrentPacket();
    setPausePending(true);
  };

  const handleCancelRemainingPackets = () => {
    controllerRef.current?.invalidateAndAbort();
    setIsRunningProvider(false);
    setPausePending(false);
    setLedger((prev) =>
      prev
        ? reduceAiReviewLedger(prev, {
            type: 'CANCEL_ALL_PENDING_AND_RUNNING',
            errorMessage: 'Cancelled by user.',
          })
        : prev,
    );
    setStatusMessage(
      'Cancelled remaining unreviewed packets. Completed packets remain available.',
    );
  };

  const handleDownloadPacketJson = async () => {
    const packet =
      activePacket && !planIsStale
        ? activePacket
        : (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet || !isMountedRef.current) return;
    const blob = new Blob([JSON.stringify(packet, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `termforge-ai-review-packet-${safeInspectedIdx + 1}-${packet.packetDigest.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(
      `Exported DiscoverAiReviewPacketV1 JSON file (Packet ${safeInspectedIdx + 1}).`,
    );
  };

  const handleCopyProviderPrompt = async () => {
    const packet =
      activePacket && !planIsStale
        ? activePacket
        : (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet || !isMountedRef.current) return;
    const promptText = buildProviderReviewPrompt(packet);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(promptText);
      if (!isMountedRef.current) return;
      setStatusMessage(
        `Copied provider prompt + bounded packet ${safeInspectedIdx + 1} JSON to clipboard. Paste into Gemini, ChatGPT, or Claude and import the JSON response below.`,
      );
    }
  };

  const handleImportResponseJson = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    const rawImportText = importJsonText.trim();
    if (!rawImportText) {
      setErrorMessage('Paste a DiscoverAiReviewResponseV1 JSON payload to import.');
      return;
    }

    const myImportSeq = ++importResponseSeqRef.current;
    const capturedIdentity = liveIdentityRef.current;
    const capturedEligibleGroupsKey = liveEligibleGroupsKeyRef.current;
    const capturedSourceLanguage = liveSourceLanguageRef.current;
    const capturedResearchField = liveResearchFieldRef.current;
    const capturedInspectedIdx = safeInspectedIdx;

    const currentPacketPlan = packetPlan;
    const currentPlanMatchesLive =
      currentPacketPlan !== null &&
      isDiscoverAiPacketPlanFresh({
        plan: currentPacketPlan,
        run: capturedIdentity.run,
        snapshot: capturedIdentity.snapshot,
        providerId: capturedIdentity.providerId,
        connectionMode: capturedIdentity.connectionMode,
        modelId: capturedIdentity.modelId,
        refinementInstruction: capturedIdentity.refinementInstruction,
        reviewObjective: capturedIdentity.reviewObjective,
        deepReview: capturedIdentity.deepReview,
        totalEligibleGroups: capturedIdentity.groups.length,
        maxGroupsPerPacket:
          capturedIdentity.maxGroupsPerPacket ?? currentPacketPlan.effectiveMaxGroupsPerPacket,
        expectedOrderedTargetIds: capturedIdentity.orderedTargetIds,
      });

    const plan = currentPlanMatchesLive
      ? currentPacketPlan
      : await refreshPacketPlan();

    const live = liveIdentityRef.current;
    if (
      !isMountedRef.current ||
      importResponseSeqRef.current !== myImportSeq ||
      live.run.id !== capturedIdentity.run.id ||
      live.run.text !== capturedIdentity.run.text ||
      live.snapshot.libraryGeneration !== capturedIdentity.snapshot.libraryGeneration ||
      live.snapshot.libraryRevision !== capturedIdentity.snapshot.libraryRevision ||
      live.sessionEpoch !== capturedIdentity.sessionEpoch ||
      live.providerId !== capturedIdentity.providerId ||
      live.connectionMode !== capturedIdentity.connectionMode ||
      live.modelId !== capturedIdentity.modelId ||
      live.refinementInstruction !== capturedIdentity.refinementInstruction ||
      live.reviewObjective !== capturedIdentity.reviewObjective ||
      live.deepReview !== capturedIdentity.deepReview ||
      liveEligibleGroupsKeyRef.current !== capturedEligibleGroupsKey ||
      liveSourceLanguageRef.current !== capturedSourceLanguage ||
      liveResearchFieldRef.current !== capturedResearchField
    ) {
      return;
    }

    if (
      !plan ||
      plan.packets.length === 0 ||
      !isDiscoverAiPacketPlanFresh({
        plan,
        run: live.run,
        snapshot: live.snapshot,
        providerId: live.providerId,
        connectionMode: live.connectionMode,
        modelId: live.modelId,
        refinementInstruction: live.refinementInstruction,
        reviewObjective: live.reviewObjective,
        deepReview: live.deepReview,
        totalEligibleGroups: live.groups.length,
        maxGroupsPerPacket: live.maxGroupsPerPacket ?? plan.effectiveMaxGroupsPerPacket,
        expectedOrderedTargetIds: live.orderedTargetIds,
      })
    ) {
      return;
    }

    let targetArrayIdx = Math.min(capturedInspectedIdx, plan.packets.length - 1);
    try {
      const parsed = JSON.parse(rawImportText) as { packetDigest?: string };
      if (parsed.packetDigest) {
        const matchedIdx = plan.packets.findIndex(
          (p) => p.packet.packetDigest === parsed.packetDigest,
        );
        if (matchedIdx >= 0) {
          targetArrayIdx = matchedIdx;
        }
      }
    } catch {
      // Let validateAndGroundDiscoverAiReviewResponse report the syntax error
    }

    const targetPacketItem = plan.packets[targetArrayIdx]!;
    if (
      targetPacketItem.packet.runId !== live.run.id ||
      targetPacketItem.packet.sourceTextDigest !== plan.sourceTextDigest
    ) {
      return;
    }

    const grounded = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: rawImportText,
      expectedPacket: targetPacketItem.packet,
      run: live.run,
      groups: live.groups,
      snapshot: live.snapshot,
      sourceLanguage: liveSourceLanguageRef.current,
    });

    if (!grounded.ok) {
      setErrorMessage(grounded.error);
      return;
    }

    localReviewSeqRef.current += 1;
    const returnedKeys = new Set(
      grounded.evaluated.groundedGroups.map((g) => g.group.key),
    );
    const omittedGroupKeys = targetPacketItem.packet.candidateGroups
      .map((g) => g.groupKey)
      .filter((key) => !returnedKeys.has(key));

    const latestLedger = liveLedgerRef.current;
    const baseLedger =
      latestLedger && latestLedger.plan.planDigest === plan.planDigest
        ? latestLedger
        : createInitialAiReviewLedger(plan);
    const nextLedger = reduceAiReviewLedger(baseLedger, {
      type: 'MARK_COMPLETED',
      packetIndex: targetArrayIdx,
      evaluated: grounded.evaluated,
      omittedGroupKeys,
    });
    setLedger(nextLedger);

    const merged =
      nextLedger.mergedEvaluation ??
      mergeEvaluatedDiscoverAiReviews([grounded.evaluated]);

    applyEvaluatedReview(merged, {
      autoSelectLowRisk: false,
      origin: 'imported',
    });

    setStatusMessage(
      `Imported and grounded ${grounded.evaluated.groundedGroups.length} group recommendations for packet ${targetPacketItem.packetIndex} of ${plan.packets.length}${
        omittedGroupKeys.length > 0
          ? ` (${omittedGroupKeys.length} omitted group(s) not marked reviewed)`
          : ''
      }.`,
    );
  };

  const toggleGroupSelection = (groupKey: string) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const toggleMissingSelection = (proposalId: string) => {
    setSelectedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(proposalId)) next.delete(proposalId);
      else next.add(proposalId);
      return next;
    });
  };

  const handleSelectAllLowRisk = () => {
    if (!evaluatedReview) return;
    setSelectedGroupKeys(
      new Set(
        evaluatedReview.groundedGroups
          .filter((g) => g.defaultSelected)
          .map((g) => g.recommendation.groupKey),
      ),
    );
    setSelectedMissingIds(
      new Set(
        evaluatedReview.groundedMissingTerms
          .filter((m) => m.defaultSelected && m.isSourceGrounded)
          .map((m) => m.proposal.proposalId),
      ),
    );
  };

  const handleDeselectAll = () => {
    setSelectedGroupKeys(new Set());
    setSelectedMissingIds(new Set());
    setSelectedRelationIds(new Set());
  };

  const handleApproveSelectedRecommendations = async (
    commitMode: 'stage-cart' | 'propose-batches',
  ) => {
    if (!evaluatedReview) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const drafts: CurationCartItemDraft[] = [];
    const phrasebankProposals: Array<{ surface: string; rationale: string }> = [];

    for (const item of evaluatedReview.groundedGroups) {
      if (!selectedGroupKeys.has(item.recommendation.groupKey)) continue;
      if (!item.isValid) continue;

      const rec = item.recommendation;
      if (rec.recommendedAction === 'propose-phrasebank') {
        phrasebankProposals.push({
          surface: item.group.displaySurface,
          rationale: rec.rationale || 'AI Review academic phraseology recommendation',
        });
        continue;
      }

      const repOcc = item.group.occurrences[0];
      if (!repOcc) continue;
      const lang: LanguageUse = inferDiscoverExpressionLanguage(
        item.group.displaySurface,
        sourceLanguage,
      );

      if (rec.recommendedAction === 'approve-create-concept') {
        drafts.push({
          kind: 'createConcept',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface: rec.suggestedSurface || item.group.displaySurface,
          language: lang,
          role: rec.suggestedRole || 'preferred',
          ...(rec.homonymOverrideReason
            ? { homonymOverrideReason: rec.homonymOverrideReason }
            : {}),
        });
      } else if (rec.recommendedAction === 'approve-link-existing' && rec.targetConceptId) {
        drafts.push({
          kind: 'addExpression',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface: item.group.displaySurface,
          targetConceptId: rec.targetConceptId,
          language: lang,
          role:
            rec.suggestedRole === 'preferred'
              ? 'alternative'
              : rec.suggestedRole || 'alternative',
        });
      }
    }

    for (const missing of evaluatedReview.groundedMissingTerms) {
      if (!selectedMissingIds.has(missing.proposal.proposalId)) continue;
      if (!missing.isSourceGrounded || !missing.verifiedSpan) continue;

      const prop = missing.proposal;
      const lang = toLanguageUse(prop.languageTag);
      const occId = `occ:${missing.verifiedSpan.start}:${missing.verifiedSpan.end}`;

      if (prop.targetConceptId) {
        drafts.push({
          kind: 'addExpression',
          occurrenceId: occId,
          start: missing.verifiedSpan.start,
          end: missing.verifiedSpan.end,
          surface: prop.surface,
          targetConceptId: prop.targetConceptId,
          language: lang,
          role:
            prop.suggestedRole === 'preferred'
              ? 'alternative'
              : prop.suggestedRole || 'alternative',
        });
      } else {
        drafts.push({
          kind: 'createConcept',
          occurrenceId: occId,
          start: missing.verifiedSpan.start,
          end: missing.verifiedSpan.end,
          surface: prop.surface,
          language: lang,
          role: prop.suggestedRole || 'preferred',
        });
      }
    }

    if (phrasebankProposals.length > 0) {
      await onRouteToPhrasebank(phrasebankProposals, 'general');
    }

    if (drafts.length === 0) {
      if (phrasebankProposals.length > 0) {
        setStatusMessage(
          `Routed ${phrasebankProposals.length} academic phrase recommendation(s) to Phrasebank.`,
        );
      } else {
        setErrorMessage('No eligible Lexicon or Phrasebank recommendations selected for approval.');
      }
      return;
    }

    const partialNotice = coverageSummary.isPartial
      ? `Partial review coverage: ${coverageSummary.reviewedCount} of ${coverageSummary.totalEligibleGroups} candidate groups were reviewed (${coverageSummary.pendingCount} pending, ${coverageSummary.failedCount} failed, ${coverageSummary.excludedOrCancelledCount} cancelled).`
      : null;

    await onStageOrProposeDrafts(drafts, commitMode, partialNotice);
  };

  // G01 Shared Terminology Review Workbench handlers
  const handleFieldDecision = (
    targetId: string,
    proposalId: string,
    decision: HumanFieldDecisionKind,
    editedValue?: string,
  ) => {
    setSharedEvaluations((prev) =>
      prev.map((ev) =>
        ev.identity.targetId === targetId
          ? setFieldProposalDecision(ev, proposalId, decision, editedValue)
          : ev,
      ),
    );
    if (editingProposalId === proposalId) {
      setEditingProposalId(null);
      setEditingProposalText('');
    }
  };

  const handleSuitabilityDecision = (
    targetId: string,
    decision: HumanSuitabilityDecision,
  ) => {
    setSharedEvaluations((prev) =>
      prev.map((ev) =>
        ev.identity.targetId === targetId
          ? setSuitabilityDecision(ev, decision)
          : ev,
      ),
    );
  };

  const handleBulkFieldAction = (
    fieldKind: ReviewFieldKind | 'all-actionable',
    decision: 'accept' | 'reject' | 'defer' | 'pending',
  ) => {
    setSharedEvaluations((prev) =>
      applyBulkFieldDecisionsByKind({
        evaluations: prev,
        fieldKind,
        decision,
        excludeConflicts: true,
      }),
    );
  };

  const sharedApplicationPlan = useMemo(() => {
    if (sharedEvaluations.length === 0) return null;
    return planSharedReviewCanonicalApplication({
      evaluations: sharedEvaluations,
      run,
      snapshot,
    });
  }, [sharedEvaluations, run, snapshot]);

  const sharedPreviewRows = useMemo(
    () => sharedApplicationPlan?.previewRows ?? [],
    [sharedApplicationPlan],
  );

  const filteredSharedEvaluations = useMemo(() => {
    return sharedEvaluations.filter((ev) => {
      if (
        suitabilityFilter !== 'all' &&
        ev.suitability.classification !== suitabilityFilter
      ) {
        return false;
      }
      if (
        fieldKindFilter !== 'all' &&
        !ev.fieldProposals.some((p) => p.fieldKind === fieldKindFilter)
      ) {
        return false;
      }
      if (
        missingOnlyFilter &&
        !ev.fieldProposals.some((p) => !p.originalValue || p.originalValue.trim().length === 0)
      ) {
        return false;
      }
      if (
        conflictsOnlyFilter &&
        !ev.hasAnyConflict &&
        !ev.fieldProposals.some((p) => p.hasConflict || p.isProtectedNotation)
      ) {
        return false;
      }
      return true;
    });
  }, [
    sharedEvaluations,
    suitabilityFilter,
    fieldKindFilter,
    missingOnlyFilter,
    conflictsOnlyFilter,
  ]);

  const handleApplySharedDecisions = async (
    commitMode: 'stage-cart' | 'propose-batches',
  ) => {
    if (!sharedApplicationPlan) return;
    setErrorMessage(null);
    setStatusMessage(null);

    if (sharedApplicationPlan.phrasebankItems.length > 0) {
      await onRouteToPhrasebank(
        sharedApplicationPlan.phrasebankItems.map((r) => ({
          surface: r.surface,
          rationale: r.rationale,
        })),
        'general',
      );
    }

    if (sharedApplicationPlan.rejectedTargetIds.length > 0 && onRejectTargetGroups) {
      onRejectTargetGroups(sharedApplicationPlan.rejectedTargetIds);
    }

    if (
      sharedApplicationPlan.previewRows.length === 0 ||
      sharedApplicationPlan.changeBatches.length === 0
    ) {
      if (
        sharedApplicationPlan.phrasebankItems.length > 0 ||
        sharedApplicationPlan.rejectedTargetIds.length > 0
      ) {
        setStatusMessage(
          `Applied suitability decisions (${sharedApplicationPlan.phrasebankItems.length} Phrasebank route(s), ${sharedApplicationPlan.rejectedTargetIds.length} session rejection(s)).`,
        );
      } else {
        setErrorMessage(
          'Accept or edit at least one field proposal (or choose a Phrasebank/Reject suitability decision) before applying.',
        );
      }
      return;
    }

    const activeTargetIds = Array.from(
      new Set(sharedApplicationPlan.previewRows.map((r) => r.targetId)),
    );

    if (commitMode === 'stage-cart') {
      await onStageOrProposeDrafts(
        [...sharedApplicationPlan.drafts],
        commitMode,
        coverageSummary.isPartial
          ? `Partial review coverage: ${coverageSummary.reviewedCount} of ${coverageSummary.totalEligibleGroups} candidate groups reviewed.`
          : null,
      );
      // G01-F04: Mark targets as 'staged' (never 'committed') after cart staging
      setSharedEvaluations((prev) =>
        markEvaluationsApplicationStatus({
          evaluations: prev,
          targetIds: new Set(activeTargetIds),
          status: 'staged',
        }),
      );
      return;
    }

    // G01-F04: Mark targets as 'approved-pending-commit' while proposal approval dialog is open.
    // Targets transition to 'committed' ONLY after actual canonical commit succeeds!
    setSharedEvaluations((prev) =>
      markEvaluationsApplicationStatus({
        evaluations: prev,
        targetIds: new Set(activeTargetIds),
        status: 'approved-pending-commit',
      }),
    );

    const summaryNotice = `Prepared ${sharedApplicationPlan.previewRows.length} accepted field decision(s) across ${sharedApplicationPlan.changeBatches.length} reviewed canonical batch(es).`;

    if (onProposeCanonicalBatches) {
      await onProposeCanonicalBatches(
        sharedApplicationPlan.changeBatches,
        sharedApplicationPlan.batchGroups.map((r) => r.targetIds),
        summaryNotice,
      );
      return;
    }

    if (onProposeCanonicalPayload) {
      const firstPayload = sharedApplicationPlan.changeBatches[0]!;
      await onProposeCanonicalPayload(firstPayload, summaryNotice);
      return;
    }

    await onStageOrProposeDrafts(
      [...sharedApplicationPlan.drafts],
      commitMode,
      coverageSummary.isPartial
        ? `Partial review coverage: ${coverageSummary.reviewedCount} of ${coverageSummary.totalEligibleGroups} candidate groups reviewed.`
        : null,
    );
  };

  // Compute human review counts for status breakdown strip
  const humanDecisionCounts = useMemo(() => {
    let awaitingHumanReview = 0;
    let decidedTargets = 0;
    let stagedTargets = 0;
    let pendingCommitTargets = 0;
    let committedTargets = 0;
    for (const ev of sharedEvaluations) {
      if (ev.canonicalApplicationStatus === 'committed') {
        committedTargets += 1;
      } else if (ev.canonicalApplicationStatus === 'approved-pending-commit') {
        pendingCommitTargets += 1;
      } else if (ev.canonicalApplicationStatus === 'staged') {
        stagedTargets += 1;
      }
      const hasDecidedField = ev.fieldProposals.some(
        (p) =>
          p.humanDecision === 'accept' ||
          p.humanDecision === 'edit' ||
          p.humanDecision === 'reject' ||
          p.humanDecision === 'defer',
      );
      const hasDecidedSuitability = ev.suitability.humanDecision !== 'pending';
      if (hasDecidedField || hasDecidedSuitability) {
        decidedTargets += 1;
      } else {
        awaitingHumanReview += 1;
      }
    }
    return {
      awaitingHumanReview,
      decidedTargets,
      stagedTargets,
      pendingCommitTargets,
      committedTargets: Math.max(committedTargets, appliedTargetGroupKeys.size),
    };
  }, [sharedEvaluations, appliedTargetGroupKeys]);

  const planIsStale = useMemo(() => {
    if (!packetPlan) return false;
    return !isDiscoverAiPacketPlanFresh({
      plan: packetPlan,
      run,
      snapshot,
      providerId: selectedProvider,
      connectionMode:
        selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode
          ? chatgptConnectionMode
          : undefined,
      modelId: effectiveModelId,
      refinementInstruction,
      reviewObjective,
      deepReview,
      totalEligibleGroups: eligibleGroups.length,
      maxGroupsPerPacket: effectiveMaxGroupsPerPacket,
      expectedOrderedTargetIds: orderedEligibleTargetIds,
    });
  }, [
    packetPlan,
    run,
    snapshot,
    selectedProvider,
    chatgptConnectionMode,
    effectiveModelId,
    refinementInstruction,
    reviewObjective,
    deepReview,
    eligibleGroups.length,
    effectiveMaxGroupsPerPacket,
    orderedEligibleTargetIds,
  ]);

  const totalCount = Math.max(1, coverageSummary.totalEligibleGroups);
  const reviewedPct = (coverageSummary.reviewedCount / totalCount) * 100;
  const pendingPct =
    ((coverageSummary.pendingCount + coverageSummary.runningCount) / totalCount) * 100;
  const failedPct = (coverageSummary.failedCount / totalCount) * 100;
  const excludedPct = (coverageSummary.excludedOrCancelledCount / totalCount) * 100;

  return (
    <div
      data-testid="discover-ai-review-panel"
      className="stack-md"
      style={{
        padding: '1.25rem',
        backgroundColor: 'var(--d-surface)',
        border: '1px solid var(--d-border)',
        borderRadius: 'var(--radius-md)',
      }}
    >
      {/* Header */}
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          borderBottom: '1px solid var(--d-border)',
          paddingBottom: '0.85rem',
        }}
      >
        <div>
          <p className="status-label">{t('aiReview.label')}</p>
          <h3 style={{ margin: '0.15rem 0', fontSize: '1.35rem' }}>
            {t('aiReview.title')}
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            {t('aiReview.body')}
          </p>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          {onReturnToCandidates && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="ai-review-return-to-discover-btn"
              onClick={onReturnToCandidates}
            >
              {locale === 'tr' ? '← Aday Listesine Dön' : '← Return to Discover Candidates'}
            </button>
          )}
          {activePacket && packetPlan && (
            <div
              data-testid="ai-review-packet-summary"
              className="row-inline"
              style={{ flexWrap: 'wrap', gap: '0.45rem' }}
            >
              <span className="tag">
                {t('closure26.ai.summaryGroups')} <strong>{packetPlan.totalEligibleGroups}</strong>
              </span>
              <span className="tag">
                {t('closure26.ai.summaryPackets')} <strong>{packetPlan.packets.length}</strong>
              </span>
              <span className="tag">
                {t('closure26.ai.summaryLexicon')} <strong>{activePacket.lexiconConcepts.length}</strong>
              </span>
              <span className="tag">
                {t('closure26.ai.summaryPayload')} <strong>{(packetByteLength / 1024).toFixed(1)} KiB</strong>
              </span>
              <span className="tag tag-mono">
                {t('closure26.ai.summaryDigest')} {activePacket.packetDigest.slice(0, 12)}
              </span>
            </div>
          )}
          {semanticIdx && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="ai-review-prepare-semantic-context-btn"
              disabled={
                !localRuntimeReady ||
                !activeDocumentScope ||
                semanticIdx.state.collections.lexiconConcepts.indexed === 0 ||
                eligibleGroups.length === 0 ||
                preparingSemanticContext ||
                isRunningProvider
              }
              onClick={() => void handlePrepareLocalSemanticContext()}
              title={
                localRuntimeReady &&
                semanticIdx.state.collections.lexiconConcepts.indexed > 0
                  ? 'Embed bounded candidate group queries locally to enrich AI review packet Lexicon context via hybrid RRF'
                  : 'Load local EmbeddingGemma 2 runtime and index Lexicon concepts first'
              }
            >
              {preparingSemanticContext
                ? 'Preparing semantic context…'
                : preparedQueryEmbeddings.size > 0
                  ? `Refresh local semantic context (${preparedQueryEmbeddings.size})`
                  : 'Prepare local semantic context'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowConnectionSettings((v) => !v)}
          >
            {showConnectionSettings ? t('aiReview.hideConnections') : t('aiReview.manageConnections')}
          </button>
        </div>
      </div>

      {packetPlan?.packets[safeInspectedIdx]?.contextRetrievalSummary && (
        <div
          className="muted small"
          data-testid="ai-review-lexicon-context-status"
          style={{ fontSize: '0.78rem' }}
        >
          {(() => {
            const ctx =
              packetPlan.packets[safeInspectedIdx]!.contextRetrievalSummary!;
            return presentAiContextSummary(locale, ctx, safeInspectedIdx + 1, packetPlan.packets.length);
          })()}
        </div>
      )}

      {/* Unified Design D Coverage Bar (Frame 05 & Frame 20) */}
      <div
        data-testid="ai-review-coverage-bar"
        style={{
          padding: '0.85rem 1rem',
          backgroundColor: '#ffffff',
          border: '1px solid var(--d-border)',
          borderRadius: 'var(--radius-sm)',
        }}
      >
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '0.45rem',
          }}
        >
          <strong style={{ fontSize: '0.95rem' }} data-testid="ai-review-scope-total">
            {t('closure26.ai.scopeTotal').replace('{count}', String(coverageSummary.totalEligibleGroups))}
            {coverageSummary.scopeMode === 'selected-subset'
              ? t('closure26.ai.scopeSubset')
                  .replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups))
                  .replace(
                    '{rejected}',
                    (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                      ? t('closure26.ai.scopeRejectedSuffix').replace(
                          '{count}',
                          String(coverageSummary.excludedBySessionRejectionCount),
                        )
                      : '',
                  )
              : (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                ? t('closure26.ai.scopeEligible')
                    .replace('{count}', String(coverageSummary.excludedBySessionRejectionCount))
                    .replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups))
                : ''}
          </strong>
          <span
            style={{
              fontSize: '0.85rem',
              fontWeight: 600,
              color:
                coverageSummary.reviewedCount > 0 ? 'var(--d-primary)' : 'var(--d-muted)',
            }}
          >
            {t('closure26.ai.reviewed').replace('{count}', String(coverageSummary.reviewedCount))}
          </span>
          <span style={{ fontSize: '0.85rem', color: 'var(--d-text)' }}>
            {t('closure26.ai.pending').replace('{count}', String(coverageSummary.pendingCount + coverageSummary.runningCount))}
          </span>
          <span
            style={{
              fontSize: '0.85rem',
              fontWeight: coverageSummary.failedCount > 0 ? 600 : 400,
              color:
                coverageSummary.failedCount > 0 ? 'var(--d-warning)' : 'var(--d-muted)',
            }}
          >
            {t('closure26.ai.failed').replace('{count}', String(coverageSummary.failedCount))}
          </span>
          <span style={{ fontSize: '0.85rem', color: 'var(--d-muted)' }}>
            {t('closure26.ai.excluded').replace('{count}', String(coverageSummary.excludedOrCancelledCount))}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            height: '8px',
            width: '100%',
            borderRadius: '4px',
            overflow: 'hidden',
            backgroundColor: '#e2e8dc',
          }}
        >
          {reviewedPct > 0 && (
            <div
              style={{
                width: `${reviewedPct}%`,
                backgroundColor: 'var(--d-primary)',
              }}
            />
          )}
          {pendingPct > 0 && (
            <div
              style={{
                width: `${pendingPct}%`,
                backgroundColor: '#cbd5cb',
              }}
            />
          )}
          {failedPct > 0 && (
            <div
              style={{
                width: `${failedPct}%`,
                backgroundColor: 'var(--d-warning)',
              }}
            />
          )}
          {excludedPct > 0 && (
            <div
              style={{
                width: `${excludedPct}%`,
                backgroundColor: '#94a3b8',
              }}
            />
          )}
        </div>

        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            marginTop: '0.4rem',
            fontSize: '0.76rem',
            color: 'var(--d-muted)',
          }}
        >
          <span>
            {coverageSummary.reviewedCount} +{' '}
            {coverageSummary.pendingCount + coverageSummary.runningCount} +{' '}
            {coverageSummary.failedCount} + {coverageSummary.excludedOrCancelledCount} ={' '}
            {coverageSummary.totalEligibleGroups}. {t('closure26.ai.countNote')}
            {resolvedScope.visibleFilteredGroupCount !== resolvedScope.fullRunGroupCount && (
              <>
                {' '}
                {t('closure26.ai.filterNote')
                  .replace('{visible}', String(resolvedScope.visibleFilteredGroupCount))
                  .replace('{total}', String(resolvedScope.fullRunGroupCount))}
              </>
            )}
          </span>
          <span>
            {coverageSummary.isComplete
              ? t('closure26.ai.complete')
              : coverageSummary.isPartial
                ? t('closure26.ai.partial')
                : t('closure26.ai.ready')}
          </span>
        </div>

        {/* G01 Explicit Queue & Lifecycle Status Breakdown */}
        <div
          data-testid="ai-review-status-breakdown"
          className="row-inline"
          style={{
            flexWrap: 'wrap',
            gap: '0.35rem',
            marginTop: '0.55rem',
            paddingTop: '0.5rem',
            borderTop: '1px dashed var(--d-border)',
            fontSize: '0.74rem',
          }}
        >
          <span className="tag">
            {locale === 'tr' ? 'AI İçin Hazır:' : 'Ready:'}{' '}
            <strong>{resolvedScope.readyForAiPoolCount}</strong>
          </span>
          <span className="tag">
            {locale === 'tr' ? 'Kuyrukta / Bekleyen:' : 'Queued / Pending:'}{' '}
            <strong>{coverageSummary.pendingCount}</strong>
          </span>
          <span className="tag">
            {locale === 'tr' ? 'Çalışıyor:' : 'Running:'}{' '}
            <strong>{coverageSummary.runningCount}</strong>
          </span>
          <span className={coverageSummary.reviewedCount > 0 ? 'tag tag-green' : 'tag'}>
            {locale === 'tr' ? 'Başarılı:' : 'Succeeded:'}{' '}
            <strong>{coverageSummary.reviewedCount}</strong>
          </span>
          {coverageSummary.isPartial && (
            <span className="tag tag-amber">
              {locale === 'tr' ? 'Kısmi:' : 'Partial'}
            </span>
          )}
          <span className={(ledgerSummary?.failedGroups ?? 0) > 0 ? 'tag tag-amber' : 'tag'}>
            {locale === 'tr' ? 'Başarısız:' : 'Failed:'}{' '}
            <strong>{ledgerSummary?.failedGroups ?? 0}</strong>
          </span>
          <span className={(ledgerSummary?.unknownGroups ?? 0) > 0 ? 'tag tag-amber' : 'tag'}>
            {locale === 'tr' ? 'Belirsiz (Unknown):' : 'Unknown / Uncertain:'}{' '}
            <strong>{ledgerSummary?.unknownGroups ?? 0}</strong>
          </span>
          <span className="tag">
            {locale === 'tr' ? 'İptal:' : 'Cancelled:'}{' '}
            <strong>{ledgerSummary?.cancelledGroups ?? 0}</strong>
          </span>
          {planIsStale && (
            <span className="tag tag-amber">
              {locale === 'tr' ? 'Eski Plan (Stale)' : 'Stale'}
            </span>
          )}
          <span className="tag">
            {locale === 'tr' ? 'İnsan İncelemesi Bekleyen:' : 'Awaiting Human Review:'}{' '}
            <strong>{humanDecisionCounts.awaitingHumanReview}</strong>
          </span>
          <span className="tag">
            {locale === 'tr' ? 'Karar Verilen:' : 'Decided:'}{' '}
            <strong>{humanDecisionCounts.decidedTargets}</strong>
          </span>
          {humanDecisionCounts.stagedTargets > 0 && (
            <span className="tag">
              {locale === 'tr' ? 'Sepette (Staged):' : 'Staged:'}{' '}
              <strong>{humanDecisionCounts.stagedTargets}</strong>
            </span>
          )}
          {humanDecisionCounts.pendingCommitTargets > 0 && (
            <span className="tag tag-amber">
              {locale === 'tr' ? 'Onay Bekleyen (Pending Commit):' : 'Pending Commit:'}{' '}
              <strong>{humanDecisionCounts.pendingCommitTargets}</strong>
            </span>
          )}
          <span className={humanDecisionCounts.committedTargets > 0 ? 'tag tag-green' : 'tag'}>
            {locale === 'tr' ? 'Kanonik Kaydedilen (Committed):' : 'Committed:'}{' '}
            <strong>{humanDecisionCounts.committedTargets}</strong>
          </span>
        </div>
      </div>

      {/* Consolidated Frame 17 AI Connection Settings drawer */}
      {showConnectionSettings && <AiConnectionSettingsPanel />}

      {/* Frame 05 Left / Right cards: Local rule review & External model / transmission preview */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Left Card: Review Mode, Scope/Count, Objective & Controls */}
        <div
          className="stack-sm"
          style={{
            padding: '1rem',
            backgroundColor: '#f8faf7',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--d-border)',
          }}
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0 }}>{t('aiReview.mode')}</h4>
            <label className="small row-inline" style={{ gap: '0.35rem' }}>
              <span>{t('aiReview.scope')}</span>
              <select
                className="select"
                data-testid="ai-review-scope-mode-select"
                style={{ width: 'auto', padding: '0.2rem 0.45rem', fontSize: '0.78rem' }}
                value={scopeMode}
                onChange={(e) => setScopeMode(e.target.value as DiscoverAiScopeMode)}
              >
                <option value="all-eligible">
                  {t('aiReview.allEligible')} ({resolvedScope.nonRejectedGroupCount} of {resolvedScope.fullRunGroupCount})
                </option>
                <option value="active-filter">
                  {locale === 'tr' ? 'Etkin Filtre' : 'Active Filter'} ({activeFilterGroupKeys.size} of {resolvedScope.fullRunGroupCount})
                </option>
                <option value="current-page">
                  {locale === 'tr' ? 'Geçerli Sayfa (ilk 20)' : 'Current Page (first 20)'} ({currentPageGroupKeys.size} of {resolvedScope.fullRunGroupCount})
                </option>
                <option value="selected-subset">
                  {t('aiReview.subset')} ({explicitSelectedGroupKeys?.size ?? 0} of {resolvedScope.fullRunGroupCount})
                </option>
              </select>
            </label>
          </div>

          {/* G01 Scope Count, Ready-for-AI Exclusion & Objective Controls */}
          <div
            data-testid="ai-review-scope-and-objective-controls"
            className="stack-xs"
            style={{
              padding: '0.65rem 0.75rem',
              backgroundColor: '#ffffff',
              border: '1px solid var(--d-border)',
              borderRadius: '6px',
              fontSize: '0.78rem',
            }}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <label className="row-inline" style={{ gap: '0.35rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  data-testid="ai-review-exclude-covered-checkbox"
                  checked={excludeAlreadyCovered}
                  onChange={(e) => setExcludeAlreadyCovered(e.target.checked)}
                />
                <span>
                  {locale === 'tr'
                    ? 'Bu hedef için zaten incelenmiş öğeleri hariç tut (AI için hazır)'
                    : 'Exclude items already covered for this objective (Ready for AI)'}
                </span>
              </label>
              {resolvedScope.alreadyCoveredExcludedCount > 0 && (
                <span className="tag">
                  {resolvedScope.alreadyCoveredExcludedCount}{' '}
                  {locale === 'tr' ? 'zaten kapsandı' : 'already covered'}
                </span>
              )}
            </div>

            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem' }}>
              <label className="row-inline" style={{ gap: '0.35rem' }}>
                <strong>{locale === 'tr' ? 'Gönderilecek öğe sayısı:' : 'Target item count:'}</strong>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, resolvedScope.readyForAiPoolCount)}
                  className="input"
                  data-testid="ai-review-count-input"
                  style={{ width: '5rem', padding: '0.15rem 0.35rem', fontSize: '0.78rem' }}
                  value={
                    maxSelectedCount === 'all'
                      ? resolvedScope.readyForAiPoolCount
                      : Math.min(maxSelectedCount, resolvedScope.readyForAiPoolCount)
                  }
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    if (!Number.isFinite(parsed) || parsed <= 0) {
                      setMaxSelectedCount(1);
                    } else if (parsed >= resolvedScope.readyForAiPoolCount) {
                      setMaxSelectedCount('all');
                    } else {
                      setMaxSelectedCount(parsed);
                    }
                  }}
                />
              </label>
              <input
                type="range"
                min={1}
                max={Math.max(1, resolvedScope.readyForAiPoolCount)}
                data-testid="ai-review-count-slider"
                style={{ flex: '1 1 110px' }}
                value={
                  maxSelectedCount === 'all'
                    ? Math.max(1, resolvedScope.readyForAiPoolCount)
                    : Math.min(maxSelectedCount, Math.max(1, resolvedScope.readyForAiPoolCount))
                }
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  if (parsed >= resolvedScope.readyForAiPoolCount) {
                    setMaxSelectedCount('all');
                  } else {
                    setMaxSelectedCount(Math.max(1, parsed));
                  }
                }}
              />
            </div>

            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.2rem' }}>
              {([1, 5, 20, 100, 200, 500, 'all'] as const).map((preset) => {
                const isActive =
                  maxSelectedCount === preset ||
                  (preset === 'all' && maxSelectedCount === 'all');
                return (
                  <button
                    key={String(preset)}
                    type="button"
                    className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                    data-testid={`ai-review-count-preset-${preset}`}
                    style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                    onClick={() => setMaxSelectedCount(preset)}
                  >
                    {preset === 'all'
                      ? locale === 'tr'
                        ? `Tümü (${resolvedScope.readyForAiPoolCount})`
                        : `All (${resolvedScope.readyForAiPoolCount})`
                      : String(preset)}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: '0.45rem',
                marginTop: '0.35rem',
                paddingTop: '0.35rem',
                borderTop: '1px solid var(--d-border)',
              }}
            >
              <label className="small">
                <strong>{locale === 'tr' ? 'İnceleme Hedefi:' : 'Review Objective:'}</strong>
                <select
                  className="select"
                  data-testid="ai-review-objective-select"
                  value={reviewObjective}
                  onChange={(e) => setReviewObjective(e.target.value as ReviewObjective)}
                  style={{ width: '100%', marginTop: '0.15rem', fontSize: '0.76rem' }}
                >
                  <option value="fill-missing">
                    {locale === 'tr'
                      ? 'Eksik Alanları Doldur (dolu alanları korur)'
                      : 'Fill Missing Fields (never overwrites)'}
                  </option>
                  <option value="audit-existing">
                    {locale === 'tr' ? 'Mevcut Alanları Denetle' : 'Audit Existing Fields'}
                  </option>
                  <option value="comprehensive">
                    {locale === 'tr' ? 'Kapsamlı İnceleme' : 'Comprehensive Review'}
                  </option>
                  <option value="assessment-only">
                    {locale === 'tr' ? 'Yalnızca Uygunluk Değerlendirmesi' : 'Assessment Only'}
                  </option>
                </select>
              </label>

              <label className="small">
                <strong>{locale === 'tr' ? 'Paket Başına Grup:' : 'Groups per Packet:'}</strong>
                <select
                  className="select"
                  data-testid="ai-review-packet-cap-select"
                  value={String(requestedPacketCap)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRequestedPacketCap(val === 'auto' ? 'auto' : Number.parseInt(val, 10));
                  }}
                  style={{ width: '100%', marginTop: '0.15rem', fontSize: '0.76rem' }}
                >
                  <option value="auto">
                    {locale === 'tr'
                      ? `Otomatik (${effectiveMaxGroupsPerPacket} grup/paket)`
                      : `Auto (${effectiveMaxGroupsPerPacket} groups/packet)`}
                  </option>
                  <option value={String(DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET)}>
                    {locale === 'tr'
                      ? '20 grup/paket (ChatGPT önerilen)'
                      : '20 groups/packet (recommended external)'}
                  </option>
                  <option value={String(DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP)}>
                    {locale === 'tr'
                      ? '1 grup/paket (bağlantı tanılama)'
                      : '1 group/packet (connection diagnostic)'}
                  </option>
                  <option value={String(DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET)}>
                    {locale === 'tr'
                      ? '120 grup/paket (maksimum / çevrimdışı)'
                      : '120 groups/packet (max / offline)'}
                  </option>
                </select>
              </label>
            </div>

            <label className="row-inline" style={{ gap: '0.35rem', marginTop: '0.2rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="ai-review-deep-review-checkbox"
                checked={deepReview}
                onChange={(e) => setDeepReview(e.target.checked)}
              />
              <span>
                {locale === 'tr'
                  ? 'Derin İnceleme (Deep Review — ayrıntılı tanım ve kanıt gerekçesi)'
                  : 'Deep Review (request detailed definitions and bilingual rationale)'}
              </span>
            </label>
          </div>

          <div
            style={{
              padding: '0.75rem',
              backgroundColor: '#ffffff',
              border: '1px solid var(--d-border)',
              borderRadius: '6px',
            }}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <strong className="small">{t('aiReview.local')}</strong>
              <span className="tag tag-green">{t('aiReview.offline')}</span>
            </div>
            <p className="small muted" style={{ margin: '0.25rem 0 0.6rem' }}>
              {t('aiReview.localBody').replace('{count}', String(eligibleGroups.length))}
            </p>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="run-local-ai-review-btn"
              onClick={() => void handleRunLocalPrioritizer()}
            >
              {t('aiReview.localRun')} ({eligibleGroups.length} {t('aiReview.groups')})
            </button>
          </div>

          <div
            style={{
              padding: '0.75rem',
              backgroundColor: '#ffffff',
              border:
                activeProviderBadge.readyForDirectInvocation && selectedProvider !== 'manual-packet'
                  ? '1px solid #bfd6c8'
                  : '1px solid var(--d-border)',
              borderRadius: '6px',
            }}
            className="stack-sm"
          >
            <label className="small">
              <strong>{t('aiReview.external')}</strong>
              <select
                className="select"
                data-testid="ai-review-provider-select"
                value={selectedProvider}
                onChange={(e) => {
                  hasUserSelectedProviderRef.current = true;
                  setErrorMessage(null);
                  const nextProvider = e.target.value as DiscoverAiProviderId;
                  if (selectedProvider === 'chatgpt-siwc' && nextProvider !== 'chatgpt-siwc') {
                    setChatgptConnectionMode('');
                  }
                  setSelectedProvider(nextProvider);
                }}
                style={{ width: '100%', marginTop: '0.25rem' }}
              >
                <option value="manual-packet">{t('aiReview.manual')}</option>
                <option value="gemini">
                  Google Gemini (
                  {providerStatus?.providers.gemini.configured
                    ? t('aiReview.configured')
                    : t('aiReview.notConnected')}
                  )
                </option>
                <option value="chatgpt-siwc">
                  OpenAI ChatGPT — Responses API (
                  {localChatgptPlanReady
                    ? locale === 'tr'
                      ? 'plan bağlantısı hazır'
                      : 'plan connection ready'
                    : providerStatus?.providers['chatgpt-siwc'].hasServerCredential
                      ? t('aiReview.configured')
                      : t('aiReview.manualAvailable')}
                  )
                </option>
                <option value="claude">
                  Anthropic Claude API (
                  {providerStatus?.providers.claude.configured
                    ? t('aiReview.configured')
                    : t('aiReview.notConnected')}
                  )
                </option>
              </select>
            </label>

            {selectedProvider === 'chatgpt-siwc' && (
              <label className="small" data-testid="chatgpt-connection-mode-control">
                <strong>
                  {locale === 'tr' ? 'ChatGPT erişim yöntemi' : 'ChatGPT access mode'}
                </strong>
                <select
                  className="select"
                  value={chatgptConnectionMode}
                  onChange={(event) =>
                    setChatgptConnectionMode(
                      event.target.value as '' | 'chatgpt-plan' | 'api-key',
                    )
                  }
                  style={{ width: '100%', marginTop: '0.25rem' }}
                >
                  <option value="">
                    {locale === 'tr' ? 'Kullanım biçimini seçin' : 'Choose an access mode'}
                  </option>
                  {localChatgptPlanReady && localChatgptSelectedModelId && (
                    <option value="chatgpt-plan">
                      {locale === 'tr'
                        ? 'ChatGPT planı · yerel SIWC'
                        : 'ChatGPT plan · local SIWC'}
                    </option>
                  )}
                  {activeProviderMeta?.hasServerCredential && (
                    <option value="api-key">
                      {locale === 'tr'
                        ? 'OpenAI API anahtarı · API üzerinden ücretlendirilir'
                        : 'OpenAI API key · API billed'}
                    </option>
                  )}
                </select>
                <span className="small muted">
                  {chatgptConnectionMode === 'chatgpt-plan'
                    ? locale === 'tr'
                      ? `AI Control Center'da seçilen hesap modeli kullanılacak; başarısızlık API anahtarına yönlendirilmez.`
                      : 'Uses the model selected in AI Control Center; failures never fall back to the API key.'
                    : chatgptConnectionMode === 'api-key'
                      ? locale === 'tr'
                        ? 'Bu istek sunucu OpenAI API anahtarını kullanır; ChatGPT plan kotasından ayrıdır.'
                        : 'This request uses the server OpenAI API key; it is separate from ChatGPT plan usage.'
                      : localChatgptPlanReady && !localChatgptSelectedModelId
                        ? locale === 'tr'
                          ? 'Plan modelini önce AI Control Center üzerinden seçip bağlantı testini tamamlayın.'
                          : 'Choose and test a plan model in AI Control Center first.'
                        : locale === 'tr'
                          ? 'İstek gönderilmeden önce erişim yöntemi seçilmelidir.'
                          : 'Select an access mode before sending a request.'}
                </span>
              </label>
            )}

            {activeProviderMeta && (
              <div
                data-testid="ai-provider-capability-note"
                className="small"
                style={{
                  padding: '0.5rem 0.65rem',
                  borderRadius: '4px',
                  backgroundColor: activeProviderBadge.readyForDirectInvocation
                    ? '#edf5f0'
                    : 'var(--d-warning-surface)',
                  border: `1px solid ${
                    activeProviderBadge.readyForDirectInvocation ? '#bfd6c8' : '#e6ccb2'
                  }`,
                  color: activeProviderBadge.readyForDirectInvocation
                    ? 'var(--d-primary)'
                    : 'var(--d-warning)',
                }}
              >
                <div>
                  <strong>{activeProviderMeta.displayName}</strong> &middot;{' '}
                  {presentProviderBadge(locale, activeProviderBadge.label)}
                </div>
                <div style={{ marginTop: '0.2rem' }}>
                  {presentProviderSetup(locale, activeProviderMeta.setupRequirementNote)}
                </div>
                {activeProviderMeta.lastSuccessfulRequestIso && (
                  <div className="mono" style={{ marginTop: '0.2rem', fontSize: '0.72rem' }}>
                    {t('ai.lastResponse')} {activeProviderMeta.lastSuccessfulRequestIso}
                  </div>
                )}
                <div style={{ marginTop: '0.2rem', fontStyle: 'italic' }}>
                  {presentProviderBilling(locale, activeProviderMeta.costOrBillingDisclosure)}
                </div>
              </div>
            )}

            <label className="small">
              <strong>{t('aiReview.instruction')}</strong>
              <input
                type="text"
                className="input"
                data-testid="ai-review-refinement-input"
                placeholder={t('aiReview.focusPlaceholder')}
                value={refinementInstruction}
                onChange={(e) => setRefinementInstruction(e.target.value)}
                style={{ width: '100%', marginTop: '0.25rem' }}
              />
            </label>

            {selectedProvider !== 'manual-packet' && (
              <div
                className="stack-xs"
                style={{
                  paddingTop: '0.45rem',
                  borderTop: '1px solid var(--d-border)',
                }}
              >
                <label
                  className="small"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.45rem',
                    cursor: scopePreview.planKnown ? 'pointer' : 'not-allowed',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={userConsented}
                    disabled={!scopePreview.planKnown}
                    onChange={(e) => {
                      setErrorMessage(null);
                      setUserConsented(e.target.checked);
                    }}
                  />
                  <span>
                    <strong>{t('aiReview.consentTitle')}</strong> {scopePreview.consent}
                  </span>
                </label>
                <div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    data-testid="quick-invoke-external-ai-provider-btn"
                    disabled={isRunningProvider}
                    onClick={() => void handleInvokeExternalProvider()}
                  >
                    {isRunningProvider ? t('aiReview.request') : scopePreview.send}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Card: Before External Review / Pre-transmission Preview & Batch Controls (Frame 19 & Frame 20) */}
        <div
          className="stack-sm"
          style={{
            padding: '1rem',
            backgroundColor: '#f8faf7',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--d-border)',
          }}
        >
          <h4 style={{ margin: 0 }}>{t('aiReview.before')}</h4>
          <p className="small muted" style={{ margin: 0 }}>
            {t('aiReview.beforeBody')}
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr',
              gap: '0.4rem',
              fontSize: '0.82rem',
            }}
          >
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>{t('closure.ai.groups')}</strong> {scopePreview.groups}
              </span>
              <span className={scopePreview.planKnown ? 'tag tag-green' : 'tag'}>
                {scopePreview.planKnown ? t('aiReview.included') : t('closure26.ai.unknown')}
              </span>
            </div>
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>{t('closure.ai.lexicon')}</strong> {scopePreview.lexicon}
              </span>
              <span className={scopePreview.contextKnown ? 'tag tag-green' : 'tag'}>
                {scopePreview.contextKnown ? t('aiReview.included') : t('closure26.ai.unknown')}
              </span>
            </div>
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>{t('aiReview.fullText')}</strong> {t('aiReview.temporary')}
              </span>
              <span className="tag">{t('aiReview.excluded')}</span>
            </div>
          </div>

          {selectedProvider !== 'manual-packet' && (
            <label
              className="small"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.45rem',
                padding: '0.55rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <input
                type="checkbox"
                data-testid="ai-review-consent-checkbox"
                checked={userConsented}
                disabled={!scopePreview.planKnown}
                onChange={(e) => setUserConsented(e.target.checked)}
              />
              <span>
                <strong>{t('aiReview.consentTitle')}</strong> {scopePreview.consent}
              </span>
            </label>
          )}

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            {selectedProvider !== 'manual-packet' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="invoke-external-ai-provider-btn"
                disabled={isRunningProvider}
                onClick={() => void handleInvokeExternalProvider()}
              >
                {isRunningProvider ? t('aiReview.request') : scopePreview.send}
              </button>
            )}

            {isRunningProvider && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ai-review-pause-after-packet-btn"
                disabled={pausePending}
                onClick={handlePauseAfterCurrentPacket}
              >
                {pausePending
                  ? locale === 'tr'
                    ? 'Paket sonunda duraklatılıyor…'
                    : 'Pausing after current packet…'
                  : locale === 'tr'
                    ? 'Geçerli paketten sonra duraklat'
                    : 'Pause after current packet'}
              </button>
            )}

            {(ledgerSummary?.failedGroups ?? 0) > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="ai-review-retry-failed-btn"
                disabled={isRunningProvider}
                onClick={() => void handleRetryFailedPacketsOnly()}
              >
                {t('aiReview.retry')}
              </button>
            )}

            {coverageSummary.pendingCount > 0 &&
              coverageSummary.reviewedCount > 0 &&
              selectedProvider !== 'manual-packet' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="ai-review-continue-remaining-btn"
                  disabled={isRunningProvider}
                  onClick={() => void handleContinueRemainingPackets()}
                >
                  {t('aiReview.continue')}
                </button>
              )}

            {(isRunningProvider ||
              (coverageSummary.pendingCount > 0 && coverageSummary.reviewedCount > 0)) && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ai-review-cancel-remaining-btn"
                onClick={handleCancelRemainingPackets}
              >
                {t('aiReview.cancel')}
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              data-testid="export-ai-review-packet-btn"
              onClick={() => void handleDownloadPacketJson()}
            >
              {t('aiReview.export')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleCopyProviderPrompt()}
            >
              {t('aiReview.copy')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowPacketInspector((v) => !v)}
            >
              {showPacketInspector
                ? t('aiReview.hidePacket')
                : t('aiReview.inspectPacket')}
            </button>
          </div>

          {/* G01 Explicit Re-Consent Control for Uncertain ('unknown') Packets */}
          {(ledgerSummary?.unknownGroups ?? 0) > 0 && (
            <div
              data-testid="ai-review-unknown-retry-box"
              className="stack-xs"
              style={{
                padding: '0.55rem 0.65rem',
                backgroundColor: 'var(--d-warning-surface)',
                border: '1px solid #e6ccb2',
                borderRadius: '4px',
                fontSize: '0.78rem',
              }}
            >
              <label className="row-inline" style={{ gap: '0.45rem', alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  data-testid="ai-review-unknown-retry-consent-checkbox"
                  checked={unknownRetryConsented}
                  onChange={(e) => setUnknownRetryConsented(e.target.checked)}
                />
                <span>
                  <strong>
                    {locale === 'tr'
                      ? 'Belirsiz (Unknown) paketler için açık yeniden onay:'
                      : 'Explicit re-consent for uncertain (unknown) packets:'}
                  </strong>{' '}
                  {locale === 'tr'
                    ? `${ledgerSummary?.unknownGroups} aday grubunu içeren paket(ler) gönderildikten sonra zaman aşımına uğradı veya bağlantı kesildi. Yeniden göndermenin ek kota tüketebileceğini onaylıyorum.`
                    : `Packet(s) covering ${ledgerSummary?.unknownGroups} group(s) timed out or disconnected after dispatch. I confirm re-sending may consume additional provider quota.`}
                </span>
              </label>
              <div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid="ai-review-retry-unknown-btn"
                  disabled={isRunningProvider || !unknownRetryConsented}
                  onClick={() => void handleRetryUnknownPacketsConsented()}
                >
                  {locale === 'tr'
                    ? 'Belirsiz (Unknown) Paketleri Yeniden Gönder'
                    : 'Retry uncertain (unknown) packets'}
                </button>
              </div>
            </div>
          )}

          {/* Multi-packet status list when > 1 packet or when any packet has failed/unknown/completed */}
          {packetPlan && packetPlan.packets.length > 1 && (
            <div
              data-testid="ai-review-packet-batch-list"
              className="stack-xs"
              style={{ marginTop: '0.35rem' }}
            >
              <strong className="small">
                {t('aiReview.batches').replace('{count}', String(packetPlan.packets.length))}
              </strong>
              {packetPlan.packets.map((pkt) => (
                <div
                  key={pkt.packet.packetDigest}
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    padding: '0.35rem 0.6rem',
                    backgroundColor: '#ffffff',
                    border: '1px solid var(--d-border)',
                    borderRadius: '4px',
                    fontSize: '0.78rem',
                  }}
                >
                  <span>
                    <strong>
                      {t('aiReview.packet')} {pkt.packetIndex}
                    </strong>{' '}
                    ({pkt.groupCount} {t('aiReview.groups')} &middot;{' '}
                    {(pkt.byteLength / 1024).toFixed(1)} KiB)
                    {pkt.errorMessage
                      ? ` — ${presentDiscoverReviewNotice(locale, pkt.errorMessage, 'packet')}`
                      : ''}
                  </span>
                  <span
                    className={
                      pkt.status === 'completed'
                        ? 'tag tag-green'
                        : pkt.status === 'failed' || pkt.status === 'unknown'
                          ? 'tag tag-amber'
                          : 'tag'
                    }
                  >
                    {t(`aiReview.packetStatus.${pkt.status}`)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showPacketInspector && (
        <div
          data-testid="ai-review-packet-inspector"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '0.85rem',
            padding: '0.85rem',
            backgroundColor: '#f1f5f9',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
          }}
        >
          <div>
            <div
              className="row-inline"
              style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}
            >
              <strong className="small">{t('aiReview.preview')}</strong>
              {packetPlan && packetPlan.packets.length > 1 && (
                <label className="small">
                  Packet:{' '}
                  <select
                    className="select"
                    data-testid="ai-review-packet-inspector-select"
                    value={safeInspectedIdx}
                    onChange={(e) => setInspectedPacketIdx(Number(e.target.value))}
                  >
                    {packetPlan.packets.map((pkt, idx) => (
                      <option key={pkt.packet.packetDigest} value={idx}>
                        Packet {pkt.packetIndex} of {packetPlan.packets.length} ({pkt.groupCount} groups)
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <textarea
              readOnly
              className="input mono"
              value={activePacket ? JSON.stringify(activePacket, null, 2) : ''}
              rows={7}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
          </div>
          <div>
            <strong className="small">
              Import Structured Response JSON (DiscoverAiReviewResponseV1):
            </strong>
            <textarea
              className="input mono"
              data-testid="ai-review-import-textarea"
              placeholder={t('aiReview.jsonPlaceholder')}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              rows={5}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="import-ai-review-response-btn"
              onClick={() => void handleImportResponseJson()}
              style={{ marginTop: '0.4rem' }}
            >
              {t('aiReview.validateJson')}
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid="ai-review-error-banner"
          className="banner banner-error"
        >
          {presentDiscoverReviewNotice(locale, errorMessage, 'error')}
        </div>
      )}

      {statusMessage && (
        <div
          data-testid="ai-review-status-banner"
          className="banner banner-success"
        >
          {presentDiscoverReviewNotice(locale, statusMessage, 'status')}
        </div>
      )}

      {evaluatedReview && (
        <div className="stack-md">
          {/* G01 Wide Shared Terminology Review Workbench */}
          {sharedEvaluations.length > 0 && (
            <section
              data-testid="shared-terminology-review-workbench"
              className="stack-sm"
              style={{
                padding: '1rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <div
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  borderBottom: '1px solid var(--d-border)',
                  paddingBottom: '0.65rem',
                }}
              >
                <div>
                  <strong style={{ fontSize: '1rem' }}>
                    {locale === 'tr'
                      ? 'Ortak Terminoloji İnceleme Tezgâhı (Alan Düzeyinde Karar ve Uygunluk)'
                      : 'Shared Terminology Review Workbench (Field-Level Decisions & Suitability)'}
                  </strong>
                  <p className="small muted" style={{ margin: '0.15rem 0 0' }}>
                    {locale === 'tr'
                      ? 'Her alan önerisini (EN, TR, Kısaltma, Alan, Tanım) ve terim uygunluk değerlendirmesini birbirinden bağımsız olarak kabul edin, düzenleyin, reddedin veya erteleyin.'
                      : 'Accept, edit, reject, or defer individual field proposals (EN, TR, Abbreviation, Subject Field, Definition) independently of term suitability.'}
                  </p>
                </div>

                {/* Risk-aware bulk-by-field actions */}
                <div
                  data-testid="shared-review-bulk-actions"
                  className="row-inline"
                  style={{ flexWrap: 'wrap', gap: '0.35rem' }}
                >
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="shared-review-bulk-accept-en-btn"
                    onClick={() =>
                      handleBulkFieldAction('en-expression', 'accept')
                    }
                  >
                    {locale === 'tr' ? 'Güvenli EN İfadeleri Kabul Et' : 'Accept safe EN'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="shared-review-bulk-accept-tr-btn"
                    onClick={() =>
                      handleBulkFieldAction('tr-expression', 'accept')
                    }
                  >
                    {locale === 'tr' ? 'Güvenli TR İfadeleri Kabul Et' : 'Accept safe TR'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="shared-review-bulk-accept-subject-btn"
                    onClick={() =>
                      handleBulkFieldAction('subject-field', 'accept')
                    }
                  >
                    {locale === 'tr' ? 'Güvenli Alanları Kabul Et' : 'Accept safe Subject Fields'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    data-testid="shared-review-bulk-accept-all-safe-btn"
                    onClick={() =>
                      handleBulkFieldAction('all-actionable', 'accept')
                    }
                  >
                    {locale === 'tr'
                      ? 'Tüm Çakışmasız Alanları Kabul Et'
                      : 'Accept all safe non-conflicting fields'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="shared-review-bulk-reset-btn"
                    onClick={() =>
                      handleBulkFieldAction('all-actionable', 'pending')
                    }
                  >
                    {locale === 'tr' ? 'Alan Kararlarını Sıfırla' : 'Reset field decisions'}
                  </button>
                </div>
              </div>

              {/* Filter strip */}
              <div
                className="row-inline"
                style={{
                  flexWrap: 'wrap',
                  gap: '0.65rem',
                  fontSize: '0.78rem',
                  padding: '0.45rem 0.6rem',
                  backgroundColor: '#f8faf7',
                  borderRadius: '4px',
                }}
              >
                <label className="row-inline" style={{ gap: '0.3rem' }}>
                  <span>{locale === 'tr' ? 'Alan Türü:' : 'Field Kind:'}</span>
                  <select
                    className="select"
                    data-testid="shared-review-field-kind-filter"
                    style={{ width: 'auto', padding: '0.15rem 0.4rem', fontSize: '0.76rem' }}
                    value={fieldKindFilter}
                    onChange={(e) =>
                      setFieldKindFilter(e.target.value as 'all' | ReviewFieldKind)
                    }
                  >
                    <option value="all">{locale === 'tr' ? 'Tüm Alanlar' : 'All Fields'}</option>
                    <option value="en-expression">EN Expression</option>
                    <option value="tr-expression">TR Expression</option>
                    <option value="abbreviation">Abbreviation</option>
                    <option value="subject-field">Subject Field</option>
                    <option value="definition">Definition</option>
                    <option value="concept-link">Concept Link</option>
                  </select>
                </label>

                <label className="row-inline" style={{ gap: '0.3rem' }}>
                  <span>{locale === 'tr' ? 'Uygunluk:' : 'Suitability:'}</span>
                  <select
                    className="select"
                    data-testid="shared-review-suitability-filter"
                    style={{ width: 'auto', padding: '0.15rem 0.4rem', fontSize: '0.76rem' }}
                    value={suitabilityFilter}
                    onChange={(e) =>
                      setSuitabilityFilter(
                        e.target.value as 'all' | SuitabilityClassification,
                      )
                    }
                  >
                    <option value="all">{locale === 'tr' ? 'Tümü' : 'All'}</option>
                    <option value="suitable">Suitable</option>
                    <option value="academic-phrasebank">Phrasebank Candidate</option>
                    <option value="possibly-non-term">Possibly Non-Term</option>
                    <option value="context-dependent">Context-Dependent</option>
                    <option value="possible-duplicate">Possible Duplicate</option>
                    <option value="uncertain">Uncertain</option>
                  </select>
                </label>

                <label className="row-inline" style={{ gap: '0.3rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="shared-review-missing-only-checkbox"
                    checked={missingOnlyFilter}
                    onChange={(e) => setMissingOnlyFilter(e.target.checked)}
                  />
                  <span>{locale === 'tr' ? 'Yalnızca eksik alanlar' : 'Missing fields only'}</span>
                </label>

                <label className="row-inline" style={{ gap: '0.3rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="shared-review-conflicts-only-checkbox"
                    checked={conflictsOnlyFilter}
                    onChange={(e) => setConflictsOnlyFilter(e.target.checked)}
                  />
                  <span>
                    {locale === 'tr' ? 'Yalnızca çakışma / risk' : 'Conflicts / risk only'}
                  </span>
                </label>
              </div>

              {/* Wide Shared Terminology Review Table */}
              <div style={{ overflowX: 'auto' }}>
                <table
                  data-testid="shared-review-targets-table"
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '0.8rem',
                    border: '1px solid var(--d-border)',
                  }}
                >
                  <thead>
                    <tr style={{ backgroundColor: '#f1f5ef', textAlign: 'left' }}>
                      <th style={{ padding: '0.5rem 0.6rem', minWidth: '170px' }}>
                        {locale === 'tr' ? 'Aday Terim ve Bağlam' : 'Target Term & Context'}
                      </th>
                      <th style={{ padding: '0.5rem 0.6rem', minWidth: '210px' }}>
                        {locale === 'tr'
                          ? 'Bağımsız Uygunluk Değerlendirmesi'
                          : 'Independent Suitability Assessment'}
                      </th>
                      <th style={{ padding: '0.5rem 0.6rem', minWidth: '380px' }}>
                        {locale === 'tr'
                          ? 'Alan Düzeyinde Öneriler ve Kararlar (Accept / Edit / Reject / Defer)'
                          : 'Field-Level Proposals & Decisions (Accept / Edit / Reject / Defer)'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSharedEvaluations.map((ev) => {
                      const targetId = ev.identity.targetId;
                      const suitMeta = SUITABILITY_LABELS[ev.suitability.classification];
                      const visibleProposals =
                        fieldKindFilter === 'all'
                          ? ev.fieldProposals
                          : ev.fieldProposals.filter((p) => p.fieldKind === fieldKindFilter);
                      return (
                        <tr
                          key={targetId}
                          data-testid={`shared-review-target-row-${targetId}`}
                          style={{
                            borderBottom: '1px solid var(--d-border)',
                            verticalAlign: 'top',
                          }}
                        >
                          <td style={{ padding: '0.55rem 0.6rem' }}>
                            <div>
                              <strong>{ev.displaySurface}</strong>{' '}
                              <span className="muted small">
                                (&times;{ev.occurrenceCount})
                              </span>
                            </div>
                            {ev.isProtected && (
                              <div style={{ marginTop: '0.25rem' }}>
                                <span className="tag">
                                  {locale === 'tr'
                                    ? 'Korunan Bilimsel Gösterim'
                                    : 'Protected Notation'}
                                </span>
                              </div>
                            )}
                            <div
                              className="row-inline"
                              style={{ flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}
                            >
                              <span
                                className={
                                  ev.isFullyFieldCovered ? 'tag tag-green' : 'tag tag-amber'
                                }
                              >
                                {ev.isFullyFieldCovered
                                  ? locale === 'tr'
                                    ? `Kapsam: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} alan`
                                    : `Covered: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} fields`
                                  : locale === 'tr'
                                    ? `Eksik Kapsam: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} alan`
                                    : `Partial coverage: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} fields`}
                              </span>
                              {ev.canonicalApplicationStatus === 'staged' && (
                                <span className="tag">
                                  {locale === 'tr' ? 'Sepette (Staged)' : 'Staged in Cart'}
                                </span>
                              )}
                              {ev.canonicalApplicationStatus === 'approved-pending-commit' && (
                                <span className="tag tag-amber">
                                  {locale === 'tr' ? 'Onay Bekliyor' : 'Pending Commit'}
                                </span>
                              )}
                              {ev.canonicalApplicationStatus === 'committed' && (
                                <span className="tag tag-green">
                                  {locale === 'tr'
                                    ? `Kaydedildi${ev.appliedLibraryRevision !== undefined ? ` (Rev ${ev.appliedLibraryRevision})` : ''}`
                                    : `Committed${ev.appliedLibraryRevision !== undefined ? ` (Rev ${ev.appliedLibraryRevision})` : ''}`}
                                </span>
                              )}
                            </div>
                            {ev.contextSnippet && (
                              <div
                                className="small muted"
                                style={{
                                  marginTop: '0.25rem',
                                  maxWidth: '240px',
                                  fontSize: '0.73rem',
                                }}
                              >
                                &ldquo;{ev.contextSnippet.slice(0, 120)}&rdquo;
                              </div>
                            )}
                          </td>

                          <td style={{ padding: '0.55rem 0.6rem' }}>
                            <div className="stack-xs">
                              <div>
                                <span className={`tag ${suitMeta.tone}`}>
                                  {locale === 'tr' ? suitMeta.tr : suitMeta.en}
                                </span>
                              </div>
                              <div className="small muted" style={{ fontSize: '0.74rem' }}>
                                {ev.suitability.rationale}
                              </div>
                              <label className="small" style={{ display: 'block', marginTop: '0.2rem' }}>
                                <span className="muted">
                                  {locale === 'tr' ? 'Uygunluk Kararı:' : 'Suitability Decision:'}
                                </span>
                                <select
                                  className="select"
                                  data-testid={`shared-review-suitability-select-${targetId}`}
                                  value={ev.suitability.humanDecision}
                                  onChange={(e) =>
                                    handleSuitabilityDecision(
                                      targetId,
                                      e.target.value as HumanSuitabilityDecision,
                                    )
                                  }
                                  style={{
                                    width: '100%',
                                    marginTop: '0.15rem',
                                    padding: '0.15rem 0.35rem',
                                    fontSize: '0.75rem',
                                  }}
                                >
                                  <option value="pending">
                                    {locale === 'tr' ? 'Beklemede (Varsayılan)' : 'Pending (Default)'}
                                  </option>
                                  <option value="keep-for-lexicon">
                                    {locale === 'tr' ? 'Terim Olarak Korunsun' : 'Keep for Lexicon'}
                                  </option>
                                  <option value="route-phrasebank">
                                    {locale === 'tr' ? 'İfade Bankasına Yönlendir' : 'Route to Phrasebank'}
                                  </option>
                                  <option value="reject-session">
                                    {locale === 'tr' ? 'Oturumda Reddet' : 'Reject in Session'}
                                  </option>
                                  <option value="defer">
                                    {locale === 'tr' ? 'Ertele (Defer)' : 'Defer'}
                                  </option>
                                </select>
                              </label>
                            </div>
                          </td>

                          <td style={{ padding: '0.55rem 0.6rem' }}>
                            <div className="stack-xs">
                              {visibleProposals.map((prop) => {
                                const labelMeta = FIELD_KIND_LABELS[prop.fieldKind];
                                const effectiveValue =
                                  prop.humanDecision === 'edit' && prop.editedValue
                                    ? prop.editedValue
                                    : prop.proposedValue;
                                const isEditing = editingProposalId === prop.proposalId;
                                const isActionable =
                                  prop.status === 'proposed' || prop.status === 'conflict-flagged';

                                return (
                                  <div
                                    key={prop.proposalId}
                                    data-testid={`shared-review-field-row-${prop.proposalId}`}
                                    style={{
                                      padding: '0.4rem 0.55rem',
                                      borderRadius: '4px',
                                      border: '1px solid var(--d-border)',
                                      backgroundColor:
                                        prop.humanDecision === 'accept' || prop.humanDecision === 'edit'
                                          ? '#edf5f0'
                                          : prop.humanDecision === 'reject'
                                            ? '#fef2f2'
                                            : '#f8fafc',
                                    }}
                                  >
                                    <div
                                      className="row-inline"
                                      style={{
                                        justifyContent: 'space-between',
                                        flexWrap: 'wrap',
                                        gap: '0.4rem',
                                      }}
                                    >
                                      <div>
                                        <strong>
                                          {locale === 'tr' ? labelMeta.tr : labelMeta.en}:
                                        </strong>{' '}
                                        <span className="muted">
                                          {prop.originalValue ? `"${prop.originalValue}"` : '∅'}
                                        </span>{' '}
                                        &rarr;{' '}
                                        {isActionable ? (
                                          <strong>{effectiveValue ?? '—'}</strong>
                                        ) : prop.status === 'kept-existing' ? (
                                          <span className="tag">
                                            {locale === 'tr'
                                              ? 'Dolu Alan Korundu (yalnızca eksik alanlar)'
                                              : 'Protected (kept existing)'}
                                          </span>
                                        ) : prop.status === 'unreviewed' ? (
                                          <span className="tag tag-amber">
                                            {locale === 'tr'
                                              ? 'İncelenmedi (Sağlayıcı yanıtında eksik)'
                                              : 'Unreviewed (omitted by provider)'}
                                          </span>
                                        ) : (
                                          <span className="tag">
                                            {locale === 'tr' ? 'Çekimser:' : 'Abstained:'}{' '}
                                            {prop.abstentionReason === 'insufficient-evidence'
                                              ? locale === 'tr'
                                                ? 'yetersiz kanıt'
                                                : 'insufficient evidence'
                                              : prop.abstentionReason === 'not-applicable'
                                                ? locale === 'tr'
                                                  ? 'uygulanamaz'
                                                  : 'not applicable'
                                                : prop.abstentionReason === 'omitted-by-provider'
                                                  ? locale === 'tr'
                                                    ? 'sağlayıcı atladı'
                                                    : 'omitted by provider'
                                                  : locale === 'tr'
                                                    ? 'bilinmiyor'
                                                    : 'unknown'}
                                          </span>
                                        )}
                                        {prop.hasConflict && (
                                          <span
                                            className="tag tag-amber"
                                            style={{ marginLeft: '0.35rem' }}
                                            title={prop.conflictReason}
                                          >
                                            {locale === 'tr' ? 'Çakışma / Risk' : 'Conflict / Risk'}
                                          </span>
                                        )}
                                      </div>

                                      {isActionable && (
                                        <div
                                          className="row-inline"
                                          style={{ gap: '0.25rem', flexWrap: 'wrap' }}
                                        >
                                          <button
                                            type="button"
                                            className={`btn btn-sm ${
                                              prop.humanDecision === 'accept' ? 'btn-primary' : ''
                                            }`}
                                            data-testid={`shared-review-field-accept-${prop.proposalId}`}
                                            style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                            onClick={() =>
                                              handleFieldDecision(
                                                targetId,
                                                prop.proposalId,
                                                'accept',
                                              )
                                            }
                                          >
                                            {locale === 'tr' ? 'Kabul' : 'Accept'}
                                          </button>
                                          <button
                                            type="button"
                                            className={`btn btn-sm ${
                                              prop.humanDecision === 'edit' ? 'btn-primary' : ''
                                            }`}
                                            data-testid={`shared-review-field-edit-${prop.proposalId}`}
                                            style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                            onClick={() => {
                                              setEditingProposalId(prop.proposalId);
                                              setEditingProposalText(
                                                prop.editedValue ?? prop.proposedValue ?? '',
                                              );
                                            }}
                                          >
                                            {locale === 'tr' ? 'Düzenle' : 'Edit'}
                                          </button>
                                          <button
                                            type="button"
                                            className={`btn btn-sm ${
                                              prop.humanDecision === 'reject' ? 'btn-primary' : ''
                                            }`}
                                            data-testid={`shared-review-field-reject-${prop.proposalId}`}
                                            style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                            onClick={() =>
                                              handleFieldDecision(
                                                targetId,
                                                prop.proposalId,
                                                'reject',
                                              )
                                            }
                                          >
                                            {locale === 'tr' ? 'Reddet' : 'Reject'}
                                          </button>
                                          <button
                                            type="button"
                                            className={`btn btn-sm ${
                                              prop.humanDecision === 'defer' ? 'btn-primary' : ''
                                            }`}
                                            data-testid={`shared-review-field-defer-${prop.proposalId}`}
                                            style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                            onClick={() =>
                                              handleFieldDecision(
                                                targetId,
                                                prop.proposalId,
                                                'defer',
                                              )
                                            }
                                          >
                                            {locale === 'tr' ? 'Ertele' : 'Defer'}
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {isEditing && (
                                      <div
                                        className="row-inline"
                                        style={{ gap: '0.35rem', marginTop: '0.3rem' }}
                                      >
                                        <input
                                          type="text"
                                          className="input"
                                          data-testid={`shared-review-field-edit-input-${prop.proposalId}`}
                                          value={editingProposalText}
                                          onChange={(e) => setEditingProposalText(e.target.value)}
                                          style={{
                                            flex: 1,
                                            padding: '0.15rem 0.4rem',
                                            fontSize: '0.75rem',
                                          }}
                                        />
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-primary"
                                          data-testid={`shared-review-field-edit-save-${prop.proposalId}`}
                                          style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                                          onClick={() =>
                                            handleFieldDecision(
                                              targetId,
                                              prop.proposalId,
                                              'edit',
                                              editingProposalText,
                                            )
                                          }
                                        >
                                          {locale === 'tr' ? 'Kaydet' : 'Save'}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                                          onClick={() => {
                                            setEditingProposalId(null);
                                            setEditingProposalText('');
                                          }}
                                        >
                                          {locale === 'tr' ? 'İptal' : 'Cancel'}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Selective Canonical Apply & Field Diff Preview Bar */}
              {sharedApplicationPlan && (
                <div
                  data-testid="shared-review-apply-bar"
                  className="stack-xs"
                  style={{
                    padding: '0.7rem 0.85rem',
                    backgroundColor: 'var(--d-primary-soft)',
                    border: '1px solid #bfd6c8',
                    borderRadius: '6px',
                  }}
                >
                  <div
                    className="row-inline"
                    style={{
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '0.5rem',
                    }}
                  >
                    <div className="small">
                      <strong>
                        {locale === 'tr'
                          ? 'Seçici Alan Uygulama Özeti:'
                          : 'Selective Field Application Summary:'}
                      </strong>{' '}
                      {sharedPreviewRows.length}{' '}
                      {locale === 'tr' ? 'kabul edilen alan' : 'accepted field proposal(s)'} &middot;{' '}
                      {sharedApplicationPlan.phrasebankItems.length}{' '}
                      {locale === 'tr' ? 'İfade Bankası yönlendirmesi' : 'Phrasebank route(s)'} &middot;{' '}
                      {sharedApplicationPlan.rejectedTargetIds.length}{' '}
                      {locale === 'tr' ? 'oturum reddi' : 'session rejection(s)'}
                    </div>
                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="shared-review-toggle-diff-btn"
                        onClick={() => setShowDiffPreview((v) => !v)}
                      >
                        {showDiffPreview
                          ? locale === 'tr'
                            ? 'Alan Fark Önizlemesini Gizle'
                            : 'Hide Before/After Diff Preview'
                          : locale === 'tr'
                            ? `Alan Fark Önizlemesi (${sharedPreviewRows.length})`
                            : `Before/After Field Diff Preview (${sharedPreviewRows.length})`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="shared-review-stage-decisions-btn"
                        onClick={() => void handleApplySharedDecisions('stage-cart')}
                      >
                        {locale === 'tr' ? 'Kabul Edilenleri Sepete Ekle' : 'Stage Accepted in Cart'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        data-testid="shared-review-apply-decisions-btn"
                        onClick={() => void handleApplySharedDecisions('propose-batches')}
                      >
                        {locale === 'tr'
                          ? `Kabul Edilen Alan Kararlarını İncele ve Uygula (${sharedPreviewRows.length})`
                          : `Review & Apply Accepted Field Decisions (${sharedPreviewRows.length})`}
                      </button>
                    </div>
                  </div>

                  {showDiffPreview && (
                    <div
                      data-testid="shared-review-diff-preview"
                      style={{
                        marginTop: '0.45rem',
                        padding: '0.55rem',
                        backgroundColor: '#ffffff',
                        border: '1px solid var(--d-border)',
                        borderRadius: '4px',
                        maxHeight: '220px',
                        overflowY: 'auto',
                        fontSize: '0.76rem',
                      }}
                    >
                      {sharedApplicationPlan.skippedUnattachedProposals.length > 0 && (
                        <div
                          className="banner banner-info"
                          data-testid="shared-review-skipped-unattached-notice"
                          style={{ marginBottom: '0.45rem', fontSize: '0.75rem' }}
                        >
                          {locale === 'tr'
                            ? `${sharedApplicationPlan.skippedUnattachedProposals.length} ikincil alan önerisi, karşılık gelen birincil ifade veya kavram bağlantısı kabul edilmediği için atlandı (onaysız kavram oluşturulmaz).`
                            : `${sharedApplicationPlan.skippedUnattachedProposals.length} secondary field proposal(s) skipped because no primary expression or concept link was accepted for their target (no unapproved concept created).`}
                        </div>
                      )}
                      {sharedPreviewRows.length === 0 ? (
                        <span className="muted">
                          {locale === 'tr'
                            ? 'Henüz kabul edilmiş veya düzenlenmiş alan önerisi yok.'
                            : 'No accepted or edited field proposals yet.'}
                        </span>
                      ) : (
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--d-border)' }}>
                              <th style={{ padding: '0.25rem 0.4rem' }}>Target</th>
                              <th style={{ padding: '0.25rem 0.4rem' }}>Field</th>
                              <th style={{ padding: '0.25rem 0.4rem' }}>Before</th>
                              <th style={{ padding: '0.25rem 0.4rem' }}>After</th>
                              <th style={{ padding: '0.25rem 0.4rem' }}>Operation</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sharedPreviewRows.map((row, idx) => (
                              <tr
                                key={`${row.targetId}:${row.proposalId}:${idx}`}
                                style={{ borderBottom: '1px solid #f1f5f9' }}
                              >
                                <td style={{ padding: '0.25rem 0.4rem' }}>
                                  <strong>{row.displaySurface}</strong>
                                </td>
                                <td style={{ padding: '0.25rem 0.4rem' }}>
                                  {FIELD_KIND_LABELS[row.fieldKind].en}
                                </td>
                                <td style={{ padding: '0.25rem 0.4rem' }} className="muted">
                                  {row.beforeValue ?? '∅'}
                                </td>
                                <td style={{ padding: '0.25rem 0.4rem' }}>
                                  <strong>{row.afterValue}</strong>
                                </td>
                                <td style={{ padding: '0.25rem 0.4rem' }}>
                                  <span className="tag tag-green">{row.operationSummary}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Preserved Frame 05 Group-Level Quick Approval Bar & Table */}
          <div
            className="row-inline"
            style={{
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              padding: '0.75rem 0.9rem',
              backgroundColor: 'var(--d-primary-soft)',
              border: '1px solid #bfd6c8',
              borderRadius: '6px',
            }}
          >
            <div className="small">
              <strong>{t('closure.ai.approval')}</strong>{' '}
              {t('closure.ai.approvalCount').replace('{count}', String(selectedGroupKeys.size))}
              {selectedMissingIds.size > 0
                ? ', ' +
                  t('closure.ai.missingCount').replace('{count}', String(selectedMissingIds.size))
                : ''}
              {coverageSummary.isPartial && (
                <span className="tag tag-amber" style={{ marginLeft: '0.5rem' }}>
                  Partial coverage ({coverageSummary.reviewedCount}/
                  {coverageSummary.totalEligibleGroups} groups reviewed)
                </span>
              )}
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ai-review-select-recommended-btn"
                onClick={handleSelectAllLowRisk}
              >
                Select recommended (
                {evaluatedReview.groundedGroups.filter((g) => g.defaultSelected).length})
              </button>
              <button type="button" className="btn btn-sm" onClick={handleDeselectAll}>
                {t('aiReview.clear')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleApproveSelectedRecommendations('stage-cart')}
              >
                {t('aiReview.stage')}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="ai-review-approve-selected-btn"
                onClick={() => void handleApproveSelectedRecommendations('propose-batches')}
              >
                Review &amp; Approve Selected ({selectedGroupKeys.size + selectedMissingIds.size})
              </button>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="ai-review-recommendations-table"
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: '0.82rem',
                border: '1px solid var(--d-border)',
              }}
            >
              <thead>
                <tr style={{ backgroundColor: '#f1f5ef', textAlign: 'left' }}>
                  <th style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.approve')}</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.candidate')}</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.recommend')}</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.target')}</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.grounding')}</th>
                </tr>
              </thead>
              <tbody>
                {evaluatedReview.groundedGroups.map((item: GroundedAiGroupRecommendation) => {
                  const groupKey = item.recommendation.groupKey;
                  const checked = selectedGroupKeys.has(groupKey);
                  const repOcc = item.group.occurrences[0];
                  return (
                    <tr
                      key={groupKey}
                      style={{
                        borderBottom: '1px solid var(--d-border)',
                        backgroundColor: checked ? '#edf5f0' : '#ffffff',
                      }}
                    >
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <input
                          type="checkbox"
                          aria-label={t('aiReview.selectRecommendation').replace(
                            '{surface}',
                            item.group.displaySurface,
                          )}
                          disabled={!item.isValid}
                          checked={checked}
                          onChange={() => toggleGroupSelection(groupKey)}
                        />
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() =>
                            repOcc && onSelectGroupAndOccurrence(item.group.key, repOcc.id)
                          }
                        >
                          {item.group.displaySurface}
                        </button>{' '}
                        <span className="muted small">(&times;{item.group.occurrenceCount})</span>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <span className="tag">{item.recommendation.recommendedAction}</span>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        {item.recommendation.targetConceptId
                          ? `Link -> ${item.recommendation.targetConceptId.slice(0, 8)}`
                          : item.recommendation.suggestedRole || 'preferred'}
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        {item.hasConflictOrRisk && (
                          <span className="tag tag-amber" style={{ marginRight: '0.35rem' }}>
                            {t('aiReview.needs')}
                          </span>
                        )}
                        {item.validationNote}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {evaluatedReview.groundedMissingTerms.length > 0 && (
            <div className="stack-sm">
              <h4 style={{ margin: 0 }}>
                Source-Grounded Missing Term Proposals ({evaluatedReview.groundedMissingTerms.length})
              </h4>
              {evaluatedReview.groundedMissingTerms.map((m: GroundedAiMissingTermProposal) => {
                const checked = selectedMissingIds.has(m.proposal.proposalId);
                return (
                  <div
                    key={m.proposal.proposalId}
                    className="row-inline"
                    style={{
                      justifyContent: 'space-between',
                      padding: '0.45rem 0.65rem',
                      borderRadius: '4px',
                      border: '1px solid var(--d-border)',
                      backgroundColor: m.isSourceGrounded ? '#ffffff' : '#fef2f2',
                      fontSize: '0.8rem',
                    }}
                  >
                    <label className="row-inline" style={{ gap: '0.5rem' }}>
                      <input
                        type="checkbox"
                        disabled={!m.isSourceGrounded}
                        checked={checked}
                        onChange={() => toggleMissingSelection(m.proposal.proposalId)}
                      />
                      <strong>{m.proposal.surface}</strong>
                      <span className="muted">({m.validationNote})</span>
                    </label>
                    <span className="tag">
                      {m.isSourceGrounded ? 'Verified UTF-16 Span' : 'Unresolved (Blocked)'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
