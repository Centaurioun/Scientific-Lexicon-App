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
  isDiscoverAiPacketPlanFresh,
  mergeEvaluatedDiscoverAiReviews,
  resolveDiscoverAiReviewScope,
  runCompleteLocalRuleReview,
  validateAndGroundDiscoverAiReviewResponse,
  type DiscoverAiCoverageSummary,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketExecutionStatus,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
  type GroundedAiMissingTermProposal,
  type GroundedAiRelationProposal,
} from '@/application/discover-ai-review';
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
  type AiReviewLedgerState,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import type { ReviewGroup } from '@/application/review-groups';
import type {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { ImradSection } from '@/domain/phrasebank';
import type { LanguageUse, LibrarySnapshot } from '@/domain/schema';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import { formatOptionalScopeKey } from '@/application/semantic-similarity';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';

import {
  inferDiscoverExpressionLanguage,
  type DiscoverSourceLanguageMode,
} from '@/features/extraction/bulk-approval-coordinator';

const MAX_EXPLICIT_AI_SEMANTIC_QUERIES = 16 as const;

export interface AiReviewPanelProps {
  run: ExtractionRun;
  /** Full run review groups (or active scope groups) */
  groups: readonly ReviewGroup[];
  /** Currently visible filtered groups in the Discover table (for UI informational note only) */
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
  onSelectGroupAndOccurrence: (groupKey: string, occurrenceId: string) => void;
  onStageOrProposeDrafts: (
    drafts: CurationCartItemDraft[],
    mode: 'stage-cart' | 'propose-batches',
    partialCoverageNotice?: string | null,
  ) => Promise<void>;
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
  visibleGroupsCount,
  explicitSelectedGroupKeys,
  rejectedOccurrenceIds,
  sourceLanguage = 'en',
  researchField,
  qualityByGroupKey,
  snapshot,
  onSelectGroupAndOccurrence,
  onStageOrProposeDrafts,
  onRouteToPhrasebank,
  onProposedRelationsChange,
}: AiReviewPanelProps) {
  const {t,locale}=useUiLocale();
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
  const [scopeMode, setScopeMode] = useState<'all-eligible' | 'selected-subset'>('all-eligible');
  const [refinementInstruction, setRefinementInstruction] = useState('');
  const [consentedPlanDigest, setConsentedPlanDigest] = useState<string | null>(null);
  const [inspectedPacketIdx, setInspectedPacketIdx] = useState(0);

  const [ledger, setLedger] = useState<AiReviewLedgerState | null>(null);
  const [evaluatedReview, setEvaluatedReview] = useState<EvaluatedDiscoverAiReview | null>(null);
  const [reviewOriginMode, setReviewOriginMode] = useState<'none' | 'local' | 'external' | 'imported'>('none');

  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(new Set());
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<string>>(new Set());
  const [selectedRelationIds, setSelectedRelationIds] = useState<Set<string>>(new Set());

  const [importJsonText, setImportJsonText] = useState('');
  const [showPacketInspector, setShowPacketInspector] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);
  const [isRunningProvider, setIsRunningProvider] = useState(false);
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

  const resolvedScope = useMemo(() => {
    return resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: visibleGroupsCount ?? groups.length,
      scopeMode,
      selectedGroupKeys: scopeMode === 'selected-subset' ? explicitSelectedGroupKeys : undefined,
      rejectedOccurrenceIds,
    });
  }, [groups, visibleGroupsCount, scopeMode, explicitSelectedGroupKeys, rejectedOccurrenceIds]);

  const eligibleGroups = resolvedScope.eligibleGroupsForReview;
  const eligibleGroupsKey = useMemo(
    () =>
      `${run.id}:${scopeMode}:${eligibleGroups.length}:${resolvedScope.excludedBySessionRejectionCount}:${eligibleGroups
        .map((g) => g.key)
        .join('\u0000')}`,
    [
      run.id,
      scopeMode,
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
    return { ...meta, configured: localChatgptPlanReady, reachabilityStatus: localChatgptLastSuccessAt ? 'reachable' as const : 'unverified' as const, lastSuccessfulRequestIso: localChatgptLastSuccessAt };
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
    if (selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan' && localChatgptPlanReady && localChatgptSelectedModelId) return localChatgptSelectedModelId;
    return activeProviderMeta?.defaultModelId ?? 'gemini-2.5-flash';
  }, [selectedProvider, activeProviderMeta, chatgptConnectionMode, localChatgptPlanReady, localChatgptSelectedModelId]);

  const liveIdentityRef = useRef<AiReviewLiveIdentity>({
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    modelId: effectiveModelId,
    refinementInstruction,
    sessionEpoch,
    scopeKey: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
      ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
      : `${selectedProvider}:${chatgptConnectionMode}`,
  });

  liveIdentityRef.current = {
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    modelId: effectiveModelId,
    refinementInstruction,
    sessionEpoch,
    scopeKey: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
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

  useEffect(() => {
    const controller = controllerRef.current;
    controller?.activate();
    return () => {
      controller?.dispose();
      semanticContextAbortRef.current?.abort();
      semanticContextAbortRef.current = null;
      semanticContextSeqRef.current += 1;
      planRefreshSeqRef.current += 1;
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
    setPreparingSemanticContext(false);
    setIsRunningProvider(false);
    setConsentedPlanDigest(null);
  }, [sessionEpoch]);

  // Clear prepared query vectors when run, library generation/revision, index scope, or runtime readiness changes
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
      controllerRef.current?.invalidateAndAbort();
      setIsRunningProvider(false);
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
          embeddingIndex: semanticIdx?.index ?? undefined,
          documentScope: activeDocumentScope,
          queryEmbeddingsBySurface:
            overrideQueryEmbeddings ?? preparedQueryEmbeddings,
        });
        if (seq !== planRefreshSeqRef.current) {
          return null;
        }
        setLedger(createInitialAiReviewLedger(plan));
        setInspectedPacketIdx(0);
        return plan;
      } catch (err) {
        if (seq !== planRefreshSeqRef.current) {
          return null;
        }
        setErrorMessage(
          'Failed to build AI review packet plan.',
        );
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
      semanticIdx?.index,
      activeDocumentScope,
      preparedQueryEmbeddings,
    ],
  );

  // Authoritative plan inputs reset any evaluated review and selection
  useEffect(() => {
    let cancelled = false;
    void refreshPacketPlan().then((plan) => {
      if (cancelled || !plan) return;
      setEvaluatedReview(null);
      setReviewOriginMode('none');
      setSelectedGroupKeys(new Set());
      setSelectedMissingIds(new Set());
      setSelectedRelationIds(new Set());
    });
    return () => {
      cancelled = true;
      controllerRef.current?.invalidateAndAbort();
    };
    // Intentionally exclude preparedQueryEmbeddings from clearing evaluatedReview when unchanged;
    // explicit semantic context preparation refreshes the packet plan without silently mutating user-selected proposals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    run.id,
    run.text,
    eligibleGroupsKey,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    sourceLanguage,
    researchField,
    selectedProvider,
    effectiveModelId,
    refinementInstruction,
  ]);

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

  // Consent is strictly bound to the current plan digest (which binds all packetDigests and packetSerializedContentDigests) + provider + model + snapshot + sessionEpoch
  const activeConsentKey = useMemo(() => {
    if (!packetPlan) return null;
    const serializedDigestsJoined = packetPlan.packets
      .map((p) => p.serializedContentDigest ?? p.packet.packetDigest)
      .join('|');
    const mode = selectedProvider === 'chatgpt-siwc' ? chatgptConnectionMode : '';
    const billingIdentity = mode === 'chatgpt-plan'
      ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
      : mode;
    return `${selectedProvider}:${mode}:${billingIdentity}:${effectiveModelId}:${packetPlan.planDigest}:${serializedDigestsJoined}:${snapshot.libraryGeneration}:${snapshot.libraryRevision}:${sessionEpoch}`;
  }, [
    packetPlan,
    selectedProvider,
    effectiveModelId,
    chatgptConnectionMode,
    localChatgptAccountRef,
    localChatgptCredentialEpoch,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    sessionEpoch,
  ]);

  const userConsented = activeConsentKey !== null && consentedPlanDigest === activeConsentKey;

  const previousConsentKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (previousConsentKeyRef.current !== null && previousConsentKeyRef.current !== activeConsentKey) {
      setConsentedPlanDigest(null);
    }
    previousConsentKeyRef.current = activeConsentKey;
  }, [activeConsentKey]);

  const setUserConsented = (checked: boolean) => {
    if (checked && activeConsentKey) {
      setConsentedPlanDigest(activeConsentKey);
    } else {
      setConsentedPlanDigest(null);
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

  const scopePreview = presentAiScopePreview(locale, packetPlan, activePacket?.lexiconConcepts.length ?? null, activeProviderMeta?.displayName ?? selectedProvider);

  const coverageSummary: DiscoverAiCoverageSummary = useMemo(() => {
    if (reviewOriginMode === 'local' && evaluatedReview) {
      return {
        totalEligibleGroups: eligibleGroups.length,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        pendingCount: 0,
        runningCount: 0,
        reviewedCount: evaluatedReview.groundedGroups.length,
        failedCount: 0,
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
    if (ledger) {
      const s = summarizeAiReviewLedger(ledger);
      return {
        totalEligibleGroups: s.totalEligibleGroups,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        pendingCount: s.pendingGroups,
        runningCount: s.runningGroups,
        reviewedCount: s.reviewedGroups,
        failedCount: s.failedGroups,
        excludedOrCancelledCount: s.cancelledGroups + s.excludedOrOmittedGroups,
        isComplete: s.isComplete,
        isPartial: s.isPartial,
      };
    }
    return {
      totalEligibleGroups: eligibleGroups.length,
      fullRunGroupCount: resolvedScope.fullRunGroupCount,
      scopeMode: resolvedScope.scopeMode,
      outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
      excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
      pendingCount: eligibleGroups.length,
      runningCount: 0,
      reviewedCount: 0,
      failedCount: 0,
      excludedOrCancelledCount: 0,
      isComplete: eligibleGroups.length === 0,
      isPartial: false,
    };
  }, [reviewOriginMode, evaluatedReview, ledger, eligibleGroups.length, resolvedScope]);

  const applyEvaluatedReview = useCallback(
    (
      evaluated: EvaluatedDiscoverAiReview,
      options: { autoSelectLowRisk: boolean; origin: 'local' | 'external' | 'imported' },
    ) => {
      setEvaluatedReview(evaluated);
      setReviewOriginMode(options.origin);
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
        // Unified Design D F05: Do not pre-check recommendations by default after local review
        setSelectedGroupKeys(new Set());
        setSelectedMissingIds(new Set());
        setSelectedRelationIds(new Set());
      }
      if (onProposedRelationsChange) {
        onProposedRelationsChange(evaluated.groundedRelations.filter((r) => r.isValid));
      }
    },
    [onProposedRelationsChange],
  );

  const handleRunLocalPrioritizer = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const evaluated = await runCompleteLocalRuleReview({
        run,
        groups: eligibleGroups,
        qualityByGroupKey,
        snapshot,
        sourceLanguage,
        researchField,
      });

      // Also mark all packets in plan as completed locally for consistent UI state
      if (ledger) {
        setLedger({
          ...ledger,
          plan: {
            ...ledger.plan,
            packets: ledger.plan.packets.map((p) => ({
              ...p,
              status: 'completed' as DiscoverAiPacketExecutionStatus,
              errorMessage: undefined,
            })),
          },
        });
      }

      // Do NOT pre-check items automatically; user uses "Select recommended" or manual checkboxes
      applyEvaluatedReview(evaluated, {
        autoSelectLowRisk: false,
        origin: 'local',
      });

      const recommendedCount = evaluated.groundedGroups.filter(
        (g) => g.defaultSelected,
      ).length;

      setStatusMessage(
        `Local rule review complete across all ${evaluated.groundedGroups.length} eligible candidate groups (${recommendedCount} recommended low-risk items; ${resolvedScope.fullRunGroupCount} total in run). Use "Select recommended" or review individual items below.`,
      );
    } catch (err) {
      setErrorMessage(
        'Local rule review could not complete.',
      );
    }
  };

  const runControlledExternalPlan = async (
    mode: 'start-or-resume' | 'retry-failed' | 'continue-remaining',
  ) => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!userConsented) {
      setErrorMessage(
        'Please check the per-run consent box acknowledging the exact candidate groups and context snippets that will be sent to the selected provider.',
      );
      return;
    }

    const currentPlan = packetPlan;
    if (
      !currentPlan ||
      !isDiscoverAiPacketPlanFresh({
        plan: currentPlan,
        run,
        snapshot,
        providerId: selectedProvider,
        modelId: effectiveModelId,
        refinementInstruction,
        totalEligibleGroups: eligibleGroups.length,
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
      setErrorMessage('Choose ChatGPT plan usage or the separately billed OpenAI API key mode before sending a request.');
      return;
    }
    if (selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan' && !localChatgptPlanReady) {
      setErrorMessage('ChatGPT plan mode is not connected in this local session. Connect and test the account in AI Control Center.');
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

    setIsRunningProvider(true);
    setReviewOriginMode('external');

    try {
      const outcome = await controller.execute({
        plan: currentPlan,
        initialLedger: ledger ?? createInitialAiReviewLedger(currentPlan),
        mode,
        endpoint,
        getLiveIdentity: () => liveIdentityRef.current,
        expectedSessionEpoch: sessionEpoch,
        expectedScopeKey: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan'
          ? `${localChatgptAccountRef ?? 'no-account'}:${localChatgptCredentialEpoch}`
          : `${selectedProvider}:${chatgptConnectionMode}`,
        requireCallerToken: true,
        userConsented: true,
        requestTimeoutMs: 190_000,
        authHeaders: buildCallerAuthHeaders(callerAccessToken),
        chatgptConnectionMode: selectedProvider === 'chatgpt-siwc' ? chatgptConnectionMode || undefined : undefined,
        chatgptAccountRef: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan' ? localChatgptAccountRef : undefined,
        chatgptCredentialEpoch: selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan' ? localChatgptCredentialEpoch : undefined,
        onLedgerUpdate: (nextLedger) => {
          setLedger(nextLedger);
          if (nextLedger.mergedEvaluation) {
            setEvaluatedReview(nextLedger.mergedEvaluation);
            onProposedRelationsChange?.(
              nextLedger.mergedEvaluation.groundedRelations.filter((r) => r.isValid),
            );
          }
        },
        onStatusMessage: (msg) => setStatusMessage(msg),
        onErrorMessage: (msg) => setErrorMessage(msg),
        onProviderSuccess: (pid) => { if (!(pid === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan')) markProviderSuccess(pid); },
      });

      if (selectedProvider === 'chatgpt-siwc' && chatgptConnectionMode === 'chatgpt-plan' && ['completed', 'partial'].includes(outcome.status)) {
        void refreshProviderStatus();
      }

      if (outcome.status === 'stale-discarded') {
        setErrorMessage(
          'Document, provider, credentials, or Lexicon state changed while the request was in flight. Stale output was safely discarded.',
        );
      }
    } finally {
      setIsRunningProvider(false);
    }
  };

  const handleInvokeExternalProvider = async () => {
    await runControlledExternalPlan('start-or-resume');
  };

  const handleRetryFailedPacketsOnly = async () => {
    await runControlledExternalPlan('retry-failed');
  };

  const handleContinueRemainingPackets = async () => {
    await runControlledExternalPlan('continue-remaining');
  };

  const handleCancelRemainingPackets = () => {
    controllerRef.current?.invalidateAndAbort();
    setIsRunningProvider(false);
    setLedger((prev) =>
      prev
        ? reduceAiReviewLedger(prev, {
            type: 'CANCEL_ALL_PENDING_AND_RUNNING',
            errorMessage: 'Cancelled by user.',
          })
        : prev,
    );
    setStatusMessage('Cancelled remaining unreviewed packets. Completed packets remain available.');
  };

  const handleDownloadPacketJson = async () => {
    const packet = activePacket ?? (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet) return;
    const blob = new Blob([JSON.stringify(packet, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `termforge-ai-review-packet-${safeInspectedIdx + 1}-${packet.packetDigest.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Exported DiscoverAiReviewPacketV1 JSON file (Packet ${safeInspectedIdx + 1}).`);
  };

  const handleCopyProviderPrompt = async () => {
    const packet = activePacket ?? (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet) return;
    const promptText = buildProviderReviewPrompt(packet);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(promptText);
      setStatusMessage(
        `Copied provider prompt + bounded packet ${safeInspectedIdx + 1} JSON to clipboard. Paste into Gemini, ChatGPT, or Claude and import the JSON response below.`,
      );
    }
  };

  const handleImportResponseJson = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const plan = packetPlan ?? (await refreshPacketPlan());
    if (!plan || plan.packets.length === 0) return;

    if (!importJsonText.trim()) {
      setErrorMessage('Paste a DiscoverAiReviewResponseV1 JSON payload to import.');
      return;
    }

    // Match against whichever packet in the plan has matching packetDigest, or fallback to inspected packet
    let targetArrayIdx = safeInspectedIdx;
    try {
      const parsed = JSON.parse(importJsonText.trim()) as { packetDigest?: string };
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
    const grounded = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: importJsonText.trim(),
      expectedPacket: targetPacketItem.packet,
      run,
      groups: eligibleGroups,
      snapshot,
    });

    if (!grounded.ok) {
      setErrorMessage(grounded.error);
      return;
    }

    const returnedKeys = new Set(grounded.evaluated.groundedGroups.map((g) => g.group.key));
    const omittedGroupKeys = targetPacketItem.packet.candidateGroups
      .map((g) => g.groupKey)
      .filter((key) => !returnedKeys.has(key));

    const baseLedger = ledger ?? createInitialAiReviewLedger(plan);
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
        omittedGroupKeys.length > 0 ? ` (${omittedGroupKeys.length} omitted group(s) not marked reviewed)` : ''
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
              ? t('closure26.ai.scopeSubset').replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups)).replace('{rejected}', (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0 ? t('closure26.ai.scopeRejectedSuffix').replace('{count}', String(coverageSummary.excludedBySessionRejectionCount)) : '')
              : (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                ? t('closure26.ai.scopeEligible').replace('{count}', String(coverageSummary.excludedBySessionRejectionCount)).replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups))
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
                {t('closure26.ai.filterNote').replace('{visible}', String(resolvedScope.visibleFilteredGroupCount)).replace('{total}', String(resolvedScope.fullRunGroupCount))}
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
        {/* Left Card: Review Mode & Controls */}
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
                onChange={(e) => setScopeMode(e.target.value as 'all-eligible' | 'selected-subset')}
              >
                <option value="all-eligible">
                  {t('aiReview.allEligible')} ({resolvedScope.fullRunGroupCount - resolvedScope.excludedBySessionRejectionCount} of {resolvedScope.fullRunGroupCount})
                </option>
                <option value="selected-subset">
                  {t('aiReview.subset')} ({explicitSelectedGroupKeys?.size ?? 0} of {resolvedScope.fullRunGroupCount})
                </option>
              </select>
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
              border: activeProviderBadge.readyForDirectInvocation && selectedProvider !== 'manual-packet'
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
                  if (selectedProvider === 'chatgpt-siwc' && nextProvider !== 'chatgpt-siwc') setChatgptConnectionMode('');
                  setSelectedProvider(nextProvider);
                }}
                style={{ width: '100%', marginTop: '0.25rem' }}
              >
                <option value="manual-packet">
                  {t('aiReview.manual')}
                </option>
                <option value="gemini">
                  Google Gemini ({providerStatus?.providers.gemini.configured ? t('aiReview.configured') : t('aiReview.notConnected')})
                </option>
                <option value="chatgpt-siwc">
                  OpenAI ChatGPT — Responses API ({localChatgptPlanReady ? (locale === 'tr' ? 'plan bağlantısı hazır' : 'plan connection ready') : providerStatus?.providers['chatgpt-siwc'].hasServerCredential ? t('aiReview.configured') : t('aiReview.manualAvailable')})
                </option>
                <option value="claude">
                  Anthropic Claude API ({providerStatus?.providers.claude.configured ? t('aiReview.configured') : t('aiReview.notConnected')})
                </option>
              </select>
            </label>

            {selectedProvider === 'chatgpt-siwc' && <label className="small" data-testid="chatgpt-connection-mode-control">
              <strong>{locale === 'tr' ? 'ChatGPT erişim yöntemi' : 'ChatGPT access mode'}</strong>
              <select className="select" value={chatgptConnectionMode} onChange={(event) => setChatgptConnectionMode(event.target.value as '' | 'chatgpt-plan' | 'api-key')} style={{ width: '100%', marginTop: '0.25rem' }}>
                <option value="">{locale === 'tr' ? 'Kullanım biçimini seçin' : 'Choose an access mode'}</option>
                {localChatgptPlanReady && localChatgptSelectedModelId && <option value="chatgpt-plan">{locale === 'tr' ? 'ChatGPT planı · yerel SIWC' : 'ChatGPT plan · local SIWC'}</option>}
                {activeProviderMeta?.hasServerCredential && <option value="api-key">{locale === 'tr' ? 'OpenAI API anahtarı · API üzerinden ücretlendirilir' : 'OpenAI API key · API billed'}</option>}
              </select>
              <span className="small muted">{chatgptConnectionMode === 'chatgpt-plan'
                ? (locale === 'tr' ? `AI Control Center'da seçilen hesap modeli kullanılacak; başarısızlık API anahtarına yönlendirilmez.` : 'Uses the model selected in AI Control Center; failures never fall back to the API key.')
                : chatgptConnectionMode === 'api-key'
                  ? (locale === 'tr' ? 'Bu istek sunucu OpenAI API anahtarını kullanır; ChatGPT plan kotasından ayrıdır.' : 'This request uses the server OpenAI API key; it is separate from ChatGPT plan usage.')
                  : localChatgptPlanReady && !localChatgptSelectedModelId
                    ? (locale === 'tr' ? 'Plan modelini önce AI Control Center üzerinden seçip bağlantı testini tamamlayın.' : 'Choose and test a plan model in AI Control Center first.')
                    : (locale === 'tr' ? 'İstek gönderilmeden önce erişim yöntemi seçilmelidir.' : 'Select an access mode before sending a request.')}</span>
            </label>}

            {activeProviderMeta && (
              <div
                data-testid="ai-provider-capability-note"
                className="small"
                style={{
                  padding: '0.5rem 0.65rem',
                  borderRadius: '4px',
                  backgroundColor: activeProviderBadge.readyForDirectInvocation ? '#edf5f0' : 'var(--d-warning-surface)',
                  border: `1px solid ${activeProviderBadge.readyForDirectInvocation ? '#bfd6c8' : '#e6ccb2'}`,
                  color: activeProviderBadge.readyForDirectInvocation ? 'var(--d-primary)' : 'var(--d-warning)',
                }}
              >
                <div>
                  <strong>{activeProviderMeta.displayName}</strong> &middot;{' '}
                  {presentProviderBadge(locale, activeProviderBadge.label)}
                </div>
                <div style={{ marginTop: '0.2rem' }}>{presentProviderSetup(locale, activeProviderMeta.setupRequirementNote)}</div>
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
              <span className={scopePreview.planKnown ? 'tag tag-green' : 'tag'}>{scopePreview.planKnown ? t('aiReview.included') : t('closure26.ai.unknown')}</span>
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
              <span className={scopePreview.contextKnown ? 'tag tag-green' : 'tag'}>{scopePreview.contextKnown ? t('aiReview.included') : t('closure26.ai.unknown')}</span>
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
                <strong>{t('aiReview.consentTitle')}</strong>{' '}
                {scopePreview.consent}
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
                {isRunningProvider
                  ? t('aiReview.request')
                  : scopePreview.send}
              </button>
            )}

            {coverageSummary.failedCount > 0 && (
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

          {/* Multi-packet status list when > 1 packet or when any packet has failed/completed */}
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
                    <strong>{t('aiReview.packet')} {pkt.packetIndex}</strong> ({pkt.groupCount} {t('aiReview.groups')} ·{' '}
                    {(pkt.byteLength / 1024).toFixed(1)} KiB)
                    {pkt.errorMessage ? ` — ${presentDiscoverReviewNotice(locale, pkt.errorMessage, 'packet')}` : ''}
                  </span>
                  <span
                    className={
                      pkt.status === 'completed'
                        ? 'tag tag-green'
                        : pkt.status === 'failed'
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
            <div className="row-inline" style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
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
              <strong>{t('closure.ai.approval')}</strong> {t('closure.ai.approvalCount').replace('{count}', String(selectedGroupKeys.size))}
              {selectedMissingIds.size > 0
                ? ', ' + t('closure.ai.missingCount').replace('{count}', String(selectedMissingIds.size))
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
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleDeselectAll}
              >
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
                          aria-label={t('aiReview.selectRecommendation').replace('{surface}', item.group.displaySurface)}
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
