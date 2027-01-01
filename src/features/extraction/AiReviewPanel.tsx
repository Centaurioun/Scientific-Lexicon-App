'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentDiscoverReviewNotice } from './ai-review-copy';
import { presentAiScopePreview, presentAiContextSummary } from './ai-scope-copy';
import { DiscoverAiRecommendationResults } from './ai-review/DiscoverAiRecommendationResults';
import { DiscoverAiReviewPacketControls } from './ai-review/DiscoverAiReviewPacketControls';
import { DiscoverAiReviewPacketInspector } from './ai-review/DiscoverAiReviewPacketInspector';
import { DiscoverAiReviewScopeProviderControls } from './ai-review/DiscoverAiReviewScopeProviderControls';
import { DiscoverAiReviewStatusView } from './ai-review/DiscoverAiReviewStatusView';
import { SharedReviewApplicationBar } from './ai-review/SharedReviewApplicationBar';
import { SharedReviewTargetTable } from './ai-review/SharedReviewTargetTable';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import {
  buildDiscoverAiReviewPacketPlan,
  buildProviderReviewPrompt,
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
const EMPTY_PAGE_KEYS: ReadonlySet<string> = new Set();

export interface CanonicalCommitReceiptNotification {
  readonly seq: number;
  readonly targetIds: readonly string[];
  readonly committedRevision: number;
}

export interface AiReviewPanelProps {
  run: ExtractionRun;
  /** Full run review groups (or active scope groups) */
  groups: readonly ReviewGroup[];
  /** Group IDs in displayed page order. */
  pageKeys?: ReadonlySet<string>;
  discoveryKeys?: ReadonlySet<string>;
  panelVisible?: boolean;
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

export function AiReviewPanel({
  run,
  groups,
  discoveryKeys,
  panelVisible = true,
  pageKeys: displayedPage = EMPTY_PAGE_KEYS,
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
  const [scopeMode, setScopeMode] = useState<DiscoverAiScopeMode>(discoveryKeys ? 'active-filter' : 'all-eligible');
  // Changing the selected set must never silently widen review to the whole run.
  useEffect(() => {
    if (discoveryKeys && explicitSelectedGroupKeys?.size) setScopeMode('selected-subset');
  }, [explicitSelectedGroupKeys, !!discoveryKeys]);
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
  const [optionsOpen, setOptionsOpen] = useState(!discoveryKeys);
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

  // Ordinary discovery stays restricted to novel terms even when inspecting exclusions.
  // An explicit audit or all-run scope remains available for intentional broader review.
  const restrictToNew = reviewObjective !== 'audit-existing' && discoveryKeys;
  const activeFilterGroupKeys = useMemo(
    () => new Set(visibleGroups?.filter(g => !restrictToNew || restrictToNew.has(g.key)).map(g => g.key)),
    [visibleGroups, restrictToNew],
  );
  const currentPageGroupKeys = useMemo(
    () => new Set([...displayedPage].filter(key => activeFilterGroupKeys.has(key))),
    [displayedPage, activeFilterGroupKeys],
  );
  const selectedTargets = useMemo(
    () => new Set([...(explicitSelectedGroupKeys ?? [])].filter(key => !restrictToNew || restrictToNew.has(key))),
    [explicitSelectedGroupKeys, restrictToNew],
  );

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
      visibleFilteredGroupCount: visibleGroupsCount ?? activeFilterGroupKeys.size,
      scopeMode,
      selectedGroupKeys: scopeMode === 'selected-subset' ? selectedTargets : undefined,
      currentPageGroupKeys: scopeMode === 'current-page' ? currentPageGroupKeys : undefined,
      activeFilterGroupKeys: scopeMode === 'active-filter' ? activeFilterGroupKeys : undefined,
      rejectedOccurrenceIds,
      coveredGroupKeys: coveredGroupKeysForActiveObjective,
      excludeAlreadyCovered,
      maxSelectedCount,
    });
  }, [
    groups,
    visibleGroupsCount,
    scopeMode,
    selectedTargets,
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

  // A running queue captured consent at launch. Finish the current request but
  // stop before another dispatch when the user closes the drawer or withdraws consent.
  React.useLayoutEffect(() => {
    if (isRunningProvider && (!panelVisible || !userConsented)) {
      controllerRef.current?.pauseAfterCurrentPacket();
      setPausePending(true);
    }
    if (!panelVisible) {
      setConsentedPlanDigest(null);
      setUnknownRetryConsented(false);
      if (!isRunningProvider && discoveryKeys) setOptionsOpen(false);
    }
  }, [panelVisible, userConsented, isRunningProvider, discoveryKeys]);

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

    if (eligibleGroups.length === 0) return;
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

    // Acknowledgement applies only to the unknown packets at this launch.
    const explicitUnknownRetryConsented = mode === 'retry-unknown-consented' && unknownRetryConsented;
    setUnknownRetryConsented(false);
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
        explicitUnknownRetryConsented,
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
          <button type="button" className="btn btn-primary" data-testid="run-local-ai-review-btn"
            disabled={!eligibleGroups.length || isRunningProvider}
            onClick={() => { setUserConsented(false); void handleRunLocalPrioritizer(); }}>
            {t('aiReview.localRun')} ({eligibleGroups.length})
          </button>
          {discoveryKeys && (
            <button type="button" className="btn" data-testid="review-options-toggle"
              aria-controls="discover-review-options" aria-expanded={optionsOpen}
              disabled={isRunningProvider}
              onClick={() => {
                if (optionsOpen) setUserConsented(false);
                setOptionsOpen(!optionsOpen);
              }}>
              {locale === 'tr'
                ? (optionsOpen ? 'Ayarları kapat' : 'Kapsam ve harici yapay zekâ')
                : (optionsOpen ? 'Close settings' : 'Scope and external AI')}
            </button>
          )}
        </div>
      </div>
      <div className="small">
        {locale === 'tr'
          ? 'Yerel öneriler kurallara dayanır. Metin dışarı gönderilmez.'
          : 'Local recommendations use rules. No text leaves this device for this step.'}
        {discoveryKeys && <p className="small muted" data-testid="review-scope-note">
          {scopeMode === 'all-eligible' || !restrictToNew
            ? (locale === 'tr' ? 'Kapsam kayıtlı ve elenen terimleri de içerebilir.' : 'This scope can include saved and excluded terms.')
            : (locale === 'tr' ? 'Yalnızca yeni terimler incelenir.' : 'Only new terms are reviewed.')}
          {selectedTargets.size !== (explicitSelectedGroupKeys?.size ?? 0) &&
            ' ' + ((explicitSelectedGroupKeys?.size ?? 0) - selectedTargets.size) +
             (locale === 'tr' ? ' seçim kapsam dışında.' : ' selections outside eligibility.')}
        </p>}
        {!optionsOpen && !eligibleGroups.length && (
          <p role="status">{locale === 'tr' ? 'Bu kapsamda uygun terim yok. Seçimi veya kapsamı değiştirin.'
            : 'No eligible terms. Change the selection or scope.'}</p>
        )}
      </div>
      <div id="discover-review-options" hidden={!optionsOpen} style={{display: optionsOpen ? undefined : 'none'}}>
        <div className="row-inline">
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

        <p className="small muted">{t('aiReview.localBody').replace('{count}', String(eligibleGroups.length))}</p>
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
      <DiscoverAiReviewStatusView
        coverageSummary={coverageSummary}
        resolvedScope={resolvedScope}
        ledgerSummary={ledgerSummary}
        humanDecisionCounts={humanDecisionCounts}
        planIsStale={planIsStale}
        reviewedPct={reviewedPct}
        pendingPct={pendingPct}
        failedPct={failedPct}
        excludedPct={excludedPct}
        locale={locale}
        t={t}
      />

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
        <DiscoverAiReviewScopeProviderControls
          showQuickSend={!discoveryKeys}
          scopeMode={scopeMode}
          excludeAlreadyCovered={excludeAlreadyCovered}
          maxSelectedCount={maxSelectedCount}
          reviewObjective={reviewObjective}
          deepReview={deepReview}
          requestedPacketCap={requestedPacketCap}
          effectiveMaxGroupsPerPacket={effectiveMaxGroupsPerPacket}
          refinementInstruction={refinementInstruction}
          resolvedScope={resolvedScope}
          activeFilterGroupCount={activeFilterGroupKeys.size}
          currentPageGroupCount={currentPageGroupKeys.size}
          explicitSelectedGroupCount={selectedTargets.size}
          eligibleGroupsCount={eligibleGroups.length}
          selectedProvider={selectedProvider}
          chatgptConnectionMode={chatgptConnectionMode}
          providerStatus={providerStatus}
          localChatgptPlanReady={localChatgptPlanReady}
          localChatgptSelectedModelId={localChatgptSelectedModelId}
          activeProviderMeta={activeProviderMeta}
          activeProviderBadge={activeProviderBadge}
          scopePreview={scopePreview}
          userConsented={userConsented}
          isRunningProvider={isRunningProvider}
          locale={locale}
          t={t}
          onScopeModeChange={setScopeMode}
          onExcludeAlreadyCoveredChange={setExcludeAlreadyCovered}
          onMaxSelectedCountChange={setMaxSelectedCount}
          onReviewObjectiveChange={setReviewObjective}
          onRequestedPacketCapChange={setRequestedPacketCap}
          onDeepReviewChange={setDeepReview}
          onSelectProvider={(nextProvider) => {
            hasUserSelectedProviderRef.current = true;
            setErrorMessage(null);
            if (selectedProvider === 'chatgpt-siwc' && nextProvider !== 'chatgpt-siwc') {
              setChatgptConnectionMode('');
            }
            setSelectedProvider(nextProvider);
          }}
          onChatgptConnectionModeChange={setChatgptConnectionMode}
          onRefinementInstructionChange={setRefinementInstruction}
          onQuickConsentChange={(checked) => {
            setErrorMessage(null);
            setUserConsented(checked);
          }}
          onQuickInvokeExternalProvider={() => void handleInvokeExternalProvider()}
        />

        {/* Right Card: Before External Review / Pre-transmission Preview & Batch Controls (Frame 19 & Frame 20) */}
        {eligibleGroups.length === 0 ? (
          <p role="status">
            {locale === 'tr'
              ? 'Bu kapsamda incelenecek uygun grup yok. Kapsamı veya filtreleri değiştirin.'
              : 'No eligible groups in this scope. Change the scope or filters to review groups.'}
          </p>
        ) : (
          <DiscoverAiReviewPacketControls
            packetPlan={packetPlan}
            scopePreview={scopePreview}
            ledgerSummary={ledgerSummary}
            coverageSummary={coverageSummary}
            selectedProvider={selectedProvider}
            userConsented={userConsented}
            unknownRetryConsented={unknownRetryConsented}
            isRunningProvider={isRunningProvider}
            pausePending={pausePending}
            showPacketInspector={showPacketInspector}
            locale={locale}
            t={t}
            onConsentChange={setUserConsented}
            onInvokeExternalProvider={() => void handleInvokeExternalProvider()}
            onPauseAfterCurrentPacket={handlePauseAfterCurrentPacket}
            onRetryFailedPacketsOnly={() => void handleRetryFailedPacketsOnly()}
            onContinueRemainingPackets={() => void handleContinueRemainingPackets()}
            onCancelRemainingPackets={handleCancelRemainingPackets}
            onDownloadPacketJson={() => void handleDownloadPacketJson()}
            onCopyProviderPrompt={() => void handleCopyProviderPrompt()}
            onTogglePacketInspector={() => setShowPacketInspector((v) => !v)}
            onUnknownRetryConsentChange={setUnknownRetryConsented}
            onRetryUnknownPacketsConsented={() => void handleRetryUnknownPacketsConsented()}
          />
        )}
      </div>

      {showPacketInspector && eligibleGroups.length > 0 && (
        <DiscoverAiReviewPacketInspector
          activePacket={activePacket}
          packetPlan={packetPlan}
          safeInspectedIdx={safeInspectedIdx}
          importJsonText={importJsonText}
          t={t}
          onSelectPacket={setInspectedPacketIdx}
          onImportTextChange={setImportJsonText}
          onImportResponse={() => void handleImportResponseJson()}
        />
      )}

      </div>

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
              <SharedReviewTargetTable
                filteredEvaluations={filteredSharedEvaluations}
                fieldKindFilter={fieldKindFilter}
                suitabilityFilter={suitabilityFilter}
                missingOnlyFilter={missingOnlyFilter}
                conflictsOnlyFilter={conflictsOnlyFilter}
                editingProposalId={editingProposalId}
                editingProposalText={editingProposalText}
                locale={locale}
                onBulkFieldAction={handleBulkFieldAction}
                onFieldKindFilterChange={setFieldKindFilter}
                onSuitabilityFilterChange={setSuitabilityFilter}
                onMissingOnlyFilterChange={setMissingOnlyFilter}
                onConflictsOnlyFilterChange={setConflictsOnlyFilter}
                onSuitabilityDecision={handleSuitabilityDecision}
                onFieldDecision={handleFieldDecision}
                onStartEditProposal={(proposalId, initialText) => {
                  setEditingProposalId(proposalId);
                  setEditingProposalText(initialText);
                }}
                onEditingProposalTextChange={setEditingProposalText}
                onCancelEditProposal={() => {
                  setEditingProposalId(null);
                  setEditingProposalText('');
                }}
              />

              {/* Selective Canonical Apply & Field Diff Preview Bar */}
              {sharedApplicationPlan && (
                <SharedReviewApplicationBar
                  sharedApplicationPlan={sharedApplicationPlan}
                  showDiffPreview={showDiffPreview}
                  locale={locale}
                  onToggleDiffPreview={() => setShowDiffPreview((v) => !v)}
                  onApplySharedDecisions={(mode) => void handleApplySharedDecisions(mode)}
                />
              )}
            </section>
          )}

          {/* Preserved Frame 05 Group-Level Quick Approval Bar & Table */}
          <DiscoverAiRecommendationResults
            evaluatedReview={evaluatedReview}
            coverageSummary={coverageSummary}
            selectedGroupKeys={selectedGroupKeys}
            selectedMissingIds={selectedMissingIds}
            t={t}
            onSelectAllLowRisk={handleSelectAllLowRisk}
            onDeselectAll={handleDeselectAll}
            onApproveSelectedRecommendations={(mode) =>
              void handleApproveSelectedRecommendations(mode)
            }
            onToggleGroupSelection={toggleGroupSelection}
            onToggleMissingSelection={toggleMissingSelection}
            onSelectGroupAndOccurrence={onSelectGroupAndOccurrence}
          />
        </div>
      )}
    </div>
  );
}
