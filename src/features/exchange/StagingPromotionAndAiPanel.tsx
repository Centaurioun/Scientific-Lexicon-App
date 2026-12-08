'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  computeAiReviewConsentKey,
  extractOrderedTargetIdsFromPlan,
  extractPacketContentDigestsFromPlan,
  validateAiReviewConsentForDispatch,
  type AiReviewConsentContext,
} from '@/application/ai-review-consent';
import { type DiscoverAiMultiPacketPlan } from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import {
  reconcileSharedReviewEvaluationsWithPrevious,
  SharedReviewAsyncEvaluationGuard,
} from '@/application/shared-terminology-review';
import {
  buildSharedReviewEvaluationsFromStagingReview,
  buildStagingAiReviewPacketPlan,
  computeStagingAiCoverageKey,
  runLocalDeterministicStagingReview,
  selectStagingAiReviewScope,
  validateAndGroundStagingAiReviewResponse,
  type StagingAiReviewScopeMode,
  type StagingAiReviewTarget,
} from '@/application/staging-ai-review';
import {
  approveStagingPromotionPlan,
  buildStagingPromotionPlan,
  createStagingPromotionBackupOffer,
  executeStagingPromotionPlan,
  reconcileStagingPromotionWithCanonicalSnapshot,
  type StagingPromotionExecutionResult,
} from '@/application/staging-promotion';
import type { PreCommitBackupProof } from '@/domain/review-guard';
import type { StagingCollectionReconciliationReport } from '@/application/staging-reconciliation';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type ReviewFieldKind,
  type ReviewObjective,
  type SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type { StagingCollectionRecord } from '@/domain/staging-collections';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import { buildCallerAuthHeaders } from '@/features/ai-session/ai-session-store';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
  reduceAiReviewLedger,
  summarizeAiReviewLedger,
  type AiReviewLedgerState,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import {
  getPromotionStatusLabel,
  getReviewFieldLabel,
} from './staging-collections-i18n';

export interface StagingPromotionAndAiPanelProps {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly reconciliationReport: StagingCollectionReconciliationReport;
  readonly checkedRowIds: ReadonlySet<string>;
  readonly currentPageRowIds: ReadonlySet<string>;
  readonly filteredRowIds: ReadonlySet<string>;
  readonly disabled?: boolean;
  readonly ramEvaluationsByRowId: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly ramCoveredCoverageKeys: ReadonlySet<string>;
  readonly onUpsertRamEvaluations: (
    nextEvaluations: readonly SharedReviewTargetEvaluation[],
    newlyCoveredKeys: readonly string[],
  ) => void;
  readonly onClearRamEvaluations: () => void;
  readonly onPersistCollectionUpdate: (
    nextCollection: StagingCollectionRecord,
    expectedRevision: number,
  ) => Promise<
    | { readonly ok: true; readonly collection: StagingCollectionRecord }
    | { readonly ok: false; readonly errorMessage: string }
  >;
  readonly onCanonicalSnapshotChanged?: (providedSnapshot?: LibrarySnapshot) => Promise<void>;
  readonly onNavigateToRow?: (rowId: string) => void;
}

const COUNT_PRESETS = [25, 50, 100, 200, 500] as const;

function downloadPacketJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StagingPromotionAndAiPanel({
  collection,
  snapshot,
  reconciliationReport,
  checkedRowIds,
  currentPageRowIds,
  filteredRowIds,
  disabled = false,
  ramEvaluationsByRowId,
  ramCoveredCoverageKeys,
  onUpsertRamEvaluations,
  onClearRamEvaluations,
  onPersistCollectionUpdate,
  onCanonicalSnapshotChanged,
  onNavigateToRow,
}: StagingPromotionAndAiPanelProps) {
  const { locale } = useUiLocale();
  const tr = locale === 'tr';
  const aiSession = useAiSession();

  // Scope & objective state (RAM-only staging review)
  const [scopeMode, setScopeMode] = useState<StagingAiReviewScopeMode>('unresolved-or-partial');
  const [countLimit, setCountLimit] = useState<number>(100);
  const [useAllCount, setUseAllCount] = useState<boolean>(true);
  const [excludeAlreadyCovered, setExcludeAlreadyCovered] = useState<boolean>(true);
  const [objective, setObjective] = useState<ReviewObjective>('fill-missing');
  const [requestedFields, setRequestedFields] = useState<readonly ReviewFieldKind[]>(
    STANDARD_ENRICHMENT_FIELD_KINDS,
  );
  const [deepReview, setDeepReview] = useState<boolean>(false);
  const [refinementInstruction, setRefinementInstruction] = useState<string>('');

  // Provider selection & pre-consent bounded packet plan
  const [providerId, setProviderId] = useState<DiscoverAiProviderId>('chatgpt-siwc');
  const [chatgptMode, setChatgptMode] = useState<'chatgpt-plan' | 'api-key'>('chatgpt-plan');
  const [consentedKey, setConsentedKey] = useState<string | null>(null);
  const [unknownRetryConsented, setUnknownRetryConsented] = useState<boolean>(false);
  const [activePlan, setActivePlan] = useState<DiscoverAiMultiPacketPlan | null>(null);
  const [planPreparing, setPlanPreparing] = useState<boolean>(false);
  const [showPacketInspector, setShowPacketInspector] = useState<boolean>(false);
  const [inspectedPacketIdx, setInspectedPacketIdx] = useState<number>(0);
  const [ledger, setLedger] = useState<AiReviewLedgerState | null>(null);
  const [isExecutingAi, setIsExecutingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  // Manual offline packet exchange
  const [showManualExchange, setShowManualExchange] = useState<boolean>(false);
  const [manualResponseText, setManualResponseText] = useState<string>('');

  // Promotion preview & explicit commit state
  const [hasBackupProof, setHasBackupProof] = useState<boolean>(false);
  const [verifiedBackupProof, setVerifiedBackupProof] =
    useState<PreCommitBackupProof | null>(null);
  const [confirmPromotionApproval, setConfirmPromotionApproval] = useState<boolean>(false);
  const [showExcludedDetails, setShowExcludedDetails] = useState<boolean>(false);
  const [isPromoting, setIsPromoting] = useState<boolean>(false);
  const [promotionProgressText, setPromotionProgressText] = useState<string | null>(null);
  const [promotionError, setPromotionError] = useState<string | null>(null);
  const [promotionNotice, setPromotionNotice] = useState<string | null>(null);
  const [lastExecutionResult, setLastExecutionResult] =
    useState<StagingPromotionExecutionResult | null>(null);

  const controllerRef = useRef<DiscoverAiPlanExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DiscoverAiPlanExecutionController();
  }
  const evalGuardRef = useRef<SharedReviewAsyncEvaluationGuard | null>(null);
  if (!evalGuardRef.current) {
    evalGuardRef.current = new SharedReviewAsyncEvaluationGuard();
  }
  const planRefreshSeqRef = useRef(0);
  const activeTargetsByRowIdRef = useRef<ReadonlyMap<string, StagingAiReviewTarget>>(
    new Map(),
  );
  const activeReviewGroupsRef = useRef<readonly ReviewGroup[]>([]);
  const collectionIdentityRef = useRef({
    collectionId: collection.collectionId,
    collectionGeneration: collection.collectionGeneration,
    collectionRevision: collection.collectionRevision,
    contentDigest: collection.contentDigest,
  });
  collectionIdentityRef.current = {
    collectionId: collection.collectionId,
    collectionGeneration: collection.collectionGeneration,
    collectionRevision: collection.collectionRevision,
    contentDigest: collection.contentDigest,
  };

  useEffect(() => {
    const controller = controllerRef.current;
    controller?.activate();
    return () => {
      controller?.dispose();
      evalGuardRef.current?.invalidate();
      planRefreshSeqRef.current += 1;
    };
  }, []);

  // Reset promotion confirmation whenever collection/snapshot/RAM decisions change
  useEffect(() => {
    setConfirmPromotionApproval(false);
  }, [
    collection.collectionId,
    collection.collectionGeneration,
    collection.collectionRevision,
    collection.contentDigest,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    ramEvaluationsByRowId,
  ]);

  // Invalidate backup proof when canonical snapshot generation or revision changes
  useEffect(() => {
    setVerifiedBackupProof((prev) => {
      if (
        prev &&
        prev.snapshotGeneration === snapshot.libraryGeneration &&
        prev.snapshotRevision === snapshot.libraryRevision
      ) {
        return prev;
      }
      return null;
    });
    setHasBackupProof(false);
  }, [snapshot.libraryGeneration, snapshot.libraryRevision]);

  // Provider readiness (mirrors Discover & Saved Lexicon — honest, zero fake auth or silent paid fallback)
  const providerCapability = useMemo(() => {
    if (providerId === 'manual-packet') {
      return {
        ready: true,
        modelId: 'manual-packet',
        endpoint: '',
        label: tr
          ? 'Manuel Paket Dışa/İçe Aktarım (Çevrimdışı)'
          : 'Manual Packet Export/Import (Offline)',
        reason: '',
      };
    }
    if (providerId === 'chatgpt-siwc' && chatgptMode === 'chatgpt-plan') {
      const connected = Boolean(
        aiSession.localChatgptPlanReady && aiSession.localChatgptSelectedModelId,
      );
      return {
        ready: connected,
        modelId: aiSession.localChatgptSelectedModelId ?? '',
        endpoint: '/api/ai-review/chatgpt',
        label: connected
          ? `ChatGPT Plan (${aiSession.localChatgptSelectedModelId})`
          : tr
            ? 'ChatGPT Plan (Bağlı değil — Ayarlar > AI Kontrol Merkezi)'
            : 'ChatGPT Plan (Not connected — Settings > AI Control Center)',
        reason: connected
          ? ''
          : tr
            ? 'Aktif yerel ChatGPT plan oturumu yok; ücretli API yedeğine gizlice geçilmez.'
            : 'No active local ChatGPT plan session; never falls back silently to paid API.',
      };
    }
    const statusRec = aiSession.providerStatus?.providers[providerId];
    const configured = Boolean(
      statusRec?.configured && statusRec?.authorizedEndpointEnabled,
    );
    const endpoint =
      providerId === 'gemini'
        ? '/api/ai-review/gemini'
        : providerId === 'claude'
          ? '/api/ai-review/claude'
          : '/api/ai-review/chatgpt';
    return {
      ready: configured,
      modelId: statusRec?.defaultModelId ?? 'default',
      endpoint,
      label: `${providerId} (${statusRec?.defaultModelId ?? 'unconfigured'})`,
      reason: configured
        ? ''
        : statusRec?.setupRequirementNote ||
          (tr
            ? 'Sağlayıcı yapılandırılmadı. Yerel Deterministik Kontrolü veya Manuel Paket akışını kullanabilirsiniz.'
            : 'Provider not configured. Use Local Deterministic Check or Manual Packet Exchange.'),
    };
  }, [
    providerId,
    chatgptMode,
    aiSession.localChatgptPlanReady,
    aiSession.localChatgptSelectedModelId,
    aiSession.providerStatus,
    tr,
  ]);

  const effectiveConnectionMode: 'chatgpt-plan' | 'api-key' | 'local-only' =
    providerId === 'chatgpt-siwc'
      ? chatgptMode
      : providerId === 'manual-packet'
        ? 'local-only'
        : 'api-key';

  // Authoritative bounded AI scope AFTER local reconciliation
  const scopeSnapshot = useMemo(
    () =>
      selectStagingAiReviewScope({
        collection,
        reconciliationReport,
        snapshot,
        scopeMode,
        objective,
        requestedFields,
        providerId,
        modelId: providerCapability.modelId || 'default',
        selectedRowIds: checkedRowIds,
        currentPageRowIds,
        filteredRowIds,
        excludeAlreadyCovered,
        coveredCoverageKeys: ramCoveredCoverageKeys,
        maxCount: useAllCount ? undefined : countLimit,
      }),
    [
      collection,
      reconciliationReport,
      snapshot,
      scopeMode,
      objective,
      requestedFields,
      providerId,
      providerCapability.modelId,
      checkedRowIds,
      currentPageRowIds,
      filteredRowIds,
      excludeAlreadyCovered,
      ramCoveredCoverageKeys,
      useAllCount,
      countLimit,
    ],
  );

  const orderedSelectedTargetIds = useMemo(
    () => scopeSnapshot.selectedTargets.map((t) => t.row.rowId),
    [scopeSnapshot.selectedTargets],
  );

  const selectedTargetsFingerprint = useMemo(
    () =>
      scopeSnapshot.selectedTargets
        .map((t) => `${t.row.rowId}@${t.rowWorkingDigest}:${t.coverageKey}`)
        .join('|'),
    [scopeSnapshot.selectedTargets],
  );

  const requestedFieldsKey = useMemo(
    () => [...requestedFields].sort().join(','),
    [requestedFields],
  );

  const totalOmittedCompatibleFields = useMemo(
    () =>
      scopeSnapshot.selectedTargets.reduce(
        (acc, t) => acc + t.omittedCompatibleFields.length,
        0,
      ),
    [scopeSnapshot.selectedTargets],
  );

  const liveScopeKey = useMemo(() => {
    if (providerId === 'chatgpt-siwc' && chatgptMode === 'chatgpt-plan') {
      return `staging:chatgpt-plan:${aiSession.localChatgptAccountRef ?? 'no-account'}:${aiSession.localChatgptCredentialEpoch ?? 0}`;
    }
    return `staging:${providerId}:${effectiveConnectionMode}:${aiSession.sessionEpoch}`;
  }, [
    providerId,
    chatgptMode,
    effectiveConnectionMode,
    aiSession.localChatgptAccountRef,
    aiSession.localChatgptCredentialEpoch,
    aiSession.sessionEpoch,
  ]);

  const liveRunId = `staging:${collection.collectionId}:${collection.collectionGeneration}:rev-${collection.collectionRevision}`;
  const liveSyntheticRun: ExtractionRun = useMemo(
    () => ({
      id: liveRunId,
      text: '',
      algorithmVersion: 'staging-ai-review-v1',
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      occurrences: [],
    }),
    [liveRunId, snapshot.libraryGeneration, snapshot.libraryRevision],
  );

  const customFreshnessCheck = useCallback(
    () => true,
    [],
  );

  const liveIdentityRef = useRef<AiReviewLiveIdentity>({
    run: liveSyntheticRun,
    groups: activeReviewGroupsRef.current,
    snapshot,
    providerId,
    connectionMode:
      effectiveConnectionMode === 'local-only' ? undefined : effectiveConnectionMode,
    modelId: providerCapability.modelId || 'default',
    refinementInstruction,
    reviewObjective: objective,
    deepReview,
    scopeKey: liveScopeKey,
    sessionEpoch: aiSession.sessionEpoch,
    orderedTargetIds: orderedSelectedTargetIds,
    providerReady: providerCapability.ready,
    customFreshnessCheck,
  });

  liveIdentityRef.current = {
    run: liveSyntheticRun,
    groups: activeReviewGroupsRef.current,
    snapshot,
    providerId,
    connectionMode:
      effectiveConnectionMode === 'local-only' ? undefined : effectiveConnectionMode,
    modelId: providerCapability.modelId || 'default',
    refinementInstruction,
    reviewObjective: objective,
    deepReview,
    scopeKey: liveScopeKey,
    sessionEpoch: aiSession.sessionEpoch,
    orderedTargetIds: orderedSelectedTargetIds,
    providerReady: providerCapability.ready,
    customFreshnessCheck,
  };

  // Prepare the EXACT bounded packet plan BEFORE consent
  const refreshPreparedPacketPlan = useCallback(async () => {
    const seq = ++planRefreshSeqRef.current;
    controllerRef.current?.invalidateAndAbort();
    evalGuardRef.current?.invalidate();
    setIsExecutingAi(false);
    setConsentedKey(null);
    setUnknownRetryConsented(false);

    if (scopeSnapshot.selectedTargets.length === 0) {
      activeTargetsByRowIdRef.current = new Map();
      activeReviewGroupsRef.current = [];
      setActivePlan(null);
      setLedger(null);
      setInspectedPacketIdx(0);
      setPlanPreparing(false);
      return null;
    }

    setPlanPreparing(true);
    try {
      const built = await buildStagingAiReviewPacketPlan({
        collection,
        targets: scopeSnapshot.selectedTargets,
        snapshot,
        providerId,
        connectionMode: effectiveConnectionMode,
        modelId: providerCapability.modelId || undefined,
        reviewObjective: objective,
        requestedFields,
        deepReview,
        refinementInstruction,
      });
      if (seq !== planRefreshSeqRef.current) return null;
      activeTargetsByRowIdRef.current = built.targetsByRowId;
      activeReviewGroupsRef.current = built.reviewGroups;
      liveIdentityRef.current = {
        ...liveIdentityRef.current,
        groups: built.reviewGroups,
        modelId: built.plan.modelId,
      };
      setActivePlan(built.plan);
      setLedger(createInitialAiReviewLedger(built.plan));
      setInspectedPacketIdx(0);
      return built;
    } catch (err) {
      if (seq !== planRefreshSeqRef.current) return null;
      setActivePlan(null);
      setLedger(null);
      setAiError(
        err instanceof Error
          ? err.message
          : 'Unable to prepare bounded staging AI outbound packet plan.',
      );
      return null;
    } finally {
      if (seq === planRefreshSeqRef.current) {
        setPlanPreparing(false);
      }
    }
  }, [
    collection,
    scopeSnapshot.selectedTargets,
    snapshot,
    providerId,
    effectiveConnectionMode,
    providerCapability.modelId,
    objective,
    requestedFields,
    deepReview,
    refinementInstruction,
  ]);

  useEffect(() => {
    void refreshPreparedPacketPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    collection.collectionId,
    collection.collectionGeneration,
    collection.collectionRevision,
    collection.contentDigest,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
    selectedTargetsFingerprint,
    objective,
    requestedFieldsKey,
    deepReview,
    refinementInstruction,
    providerId,
    effectiveConnectionMode,
    providerCapability.modelId,
  ]);

  // Abort execution & invalidate consent when auth session/account changes
  useEffect(() => {
    controllerRef.current?.invalidateAndAbort();
    evalGuardRef.current?.invalidate();
    setIsExecutingAi(false);
    setConsentedKey(null);
    setUnknownRetryConsented(false);
  }, [
    aiSession.sessionEpoch,
    aiSession.localChatgptAccountRef,
    aiSession.localChatgptCredentialEpoch,
    providerCapability.ready,
  ]);

  const activeConsentContext = useMemo<AiReviewConsentContext | null>(() => {
    if (!activePlan) return null;
    const accountId =
      providerId === 'chatgpt-siwc' && chatgptMode === 'chatgpt-plan'
        ? (aiSession.localChatgptAccountRef ?? 'no-account')
        : '';
    const credEpoch =
      providerId === 'chatgpt-siwc' && chatgptMode === 'chatgpt-plan'
        ? (aiSession.localChatgptCredentialEpoch ?? 0)
        : 0;
    return {
      sourceKind: 'staging-collection',
      planDigest: activePlan.planDigest,
      packetContentDigests: extractPacketContentDigestsFromPlan(activePlan),
      orderedTargetIds: extractOrderedTargetIdsFromPlan(activePlan),
      requestedFields: objective === 'assessment-only' ? [] : requestedFields,
      objective,
      deepReview,
      customInstruction: refinementInstruction,
      provider: providerId,
      model: activePlan.modelId,
      connectionMode: effectiveConnectionMode,
      accountIdentifier: accountId,
      credentialEpoch: credEpoch,
      sessionEpoch: aiSession.sessionEpoch,
      sourceFingerprint: `${activePlan.runId}:${activePlan.sourceTextDigest}:${collection.contentDigest}`,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
    };
  }, [
    activePlan,
    providerId,
    chatgptMode,
    effectiveConnectionMode,
    aiSession.localChatgptAccountRef,
    aiSession.localChatgptCredentialEpoch,
    aiSession.sessionEpoch,
    objective,
    requestedFields,
    deepReview,
    refinementInstruction,
    collection.contentDigest,
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
  ]);

  const activeConsentKey = useMemo(
    () => (activeConsentContext ? computeAiReviewConsentKey(activeConsentContext) : null),
    [activeConsentContext],
  );

  const userConsented = activeConsentKey !== null && consentedKey === activeConsentKey;

  const setUserConsented = (checked: boolean) => {
    if (checked && activeConsentKey) {
      setConsentedKey(activeConsentKey);
    } else {
      setConsentedKey(null);
      setUnknownRetryConsented(false);
    }
  };

  const safeInspectedPacketIdx =
    activePlan && activePlan.packets.length > 0
      ? Math.min(inspectedPacketIdx, activePlan.packets.length - 1)
      : 0;
  const inspectedPacketItem = activePlan?.packets[safeInspectedPacketIdx] ?? null;
  const ledgerSummary = useMemo(
    () => (ledger ? summarizeAiReviewLedger(ledger) : null),
    [ledger],
  );

  const toggleRequestedField = (fieldKind: ReviewFieldKind) => {
    setRequestedFields((prev) =>
      prev.includes(fieldKind) ? prev.filter((f) => f !== fieldKind) : [...prev, fieldKind],
    );
  };

  // Run 100% local deterministic review (0 network calls, RAM-only output)
  const handleRunLocalDeterministicCheck = useCallback(async () => {
    if (scopeSnapshot.selectedTargets.length === 0) {
      setAiError(
        tr
          ? 'Yerel kontrol için uygun hazırlık satırı seçili değil.'
          : 'No eligible staged rows are selected for local deterministic check.',
      );
      return;
    }
    setAiError(null);
    setAiNotice(null);
    const built = runLocalDeterministicStagingReview({
      collection,
      targets: scopeSnapshot.selectedTargets,
      snapshot,
      objective,
      requestedFields,
    });
    const reconciled = reconcileSharedReviewEvaluationsWithPrevious(
      Array.from(ramEvaluationsByRowId.values()),
      built,
      {
        currentLibraryGeneration: snapshot.libraryGeneration,
        currentLibraryRevision: snapshot.libraryRevision,
        currentObjective: objective,
      },
    );
    const localCoverageKeys = scopeSnapshot.selectedTargets.map((t) => {
      const matchedId = t.reconciliation.primaryTargetConceptId;
      const matchedRev = matchedId
        ? (snapshot.concepts.find((c) => c.id === matchedId)?.revision ?? null)
        : null;
      return computeStagingAiCoverageKey({
        row: t.row,
        rowWorkingDigest: t.rowWorkingDigest,
        collectionGeneration: collection.collectionGeneration,
        mappingDigest: t.sourceReceipt?.mappingDigest,
        libraryGeneration: snapshot.libraryGeneration,
        matchedConceptId: matchedId,
        matchedConceptRevision: matchedRev,
        objective,
        requestedFields,
        providerId: 'manual-packet',
        modelId: 'local-deterministic-check',
      });
    });
    onUpsertRamEvaluations(reconciled, localCoverageKeys);
    setAiNotice(
      tr
        ? `${reconciled.length} hazırlık satırı için yerel deterministik kontrol tamamlandı (0 ağ isteği · yalnızca RAM).`
        : `Completed local deterministic check for ${reconciled.length} staged row(s) (0 network requests · RAM-only).`,
    );
  }, [
    scopeSnapshot.selectedTargets,
    collection,
    snapshot,
    objective,
    requestedFields,
    ramEvaluationsByRowId,
    onUpsertRamEvaluations,
    tr,
  ]);

  // Execute bounded provider queue through DiscoverAiPlanExecutionController
  const executeProviderQueue = useCallback(
    async (
      mode:
        | 'start-or-resume'
        | 'continue-remaining'
        | 'retry-failed'
        | 'retry-unknown-consented',
    ) => {
      if (!providerCapability.ready || !providerCapability.endpoint) {
        setAiError(providerCapability.reason || 'Selected provider is not configured.');
        return;
      }

      const consentCheck = validateAiReviewConsentForDispatch({
        consentedKey,
        activePlan,
        context: activeConsentContext,
      });
      if (!consentCheck.valid || !activePlan) {
        setAiError(
          consentCheck.reason ??
            (tr
              ? 'Göndermeden önce hazırlanan tam paket planını inceleyip açık onayı işaretleyin.'
              : 'Inspect the prepared exact outbound packet plan and check explicit consent before dispatching.'),
        );
        return;
      }

      if (mode === 'retry-unknown-consented' && !unknownRetryConsented) {
        setAiError(
          tr
            ? 'Belirsiz (unknown) paketleri yeniden göndermek için olası tekrar kullanım onayını işaretleyin.'
            : 'Check the acknowledgment box before retrying uncertain (unknown) packets.',
        );
        return;
      }

      const planToRun = activePlan;
      const liveNow = liveIdentityRef.current;
      const capturedScopeKey = liveNow.scopeKey;
      const capturedSessionEpoch = liveNow.sessionEpoch;
      const capturedPlanDigest = planToRun.planDigest;
      const capturedGen = snapshot.libraryGeneration;
      const capturedRev = snapshot.libraryRevision;
      const capturedColGen = collection.collectionGeneration;
      const capturedColRev = collection.collectionRevision;
      const capturedColDigest = collection.contentDigest;
      const capturedOrderedIds = [...orderedSelectedTargetIds];
      const targetsByRowId = activeTargetsByRowIdRef.current;
      const evalToken = evalGuardRef.current!.begin();

      const initialLedger =
        ledger && ledger.plan.planDigest === planToRun.planDigest
          ? ledger
          : createInitialAiReviewLedger(planToRun);

      const authHeaders = buildCallerAuthHeaders(aiSession.callerAccessToken);

      const isStillLiveForPublication = (): boolean => {
        if (!evalGuardRef.current?.isCurrent(evalToken)) return false;
        const cur = liveIdentityRef.current;
        if (cur.providerReady === false) return false;
        if (cur.scopeKey !== capturedScopeKey) return false;
        if (cur.sessionEpoch !== capturedSessionEpoch) return false;
        if (cur.snapshot.libraryGeneration !== capturedGen) return false;
        if (cur.snapshot.libraryRevision !== capturedRev) return false;
        if (
          collectionIdentityRef.current.collectionId !== collection.collectionId ||
          collectionIdentityRef.current.collectionGeneration !== capturedColGen ||
          collectionIdentityRef.current.collectionRevision !== capturedColRev ||
          collectionIdentityRef.current.contentDigest !== capturedColDigest
        ) {
          return false;
        }
        if (
          !cur.orderedTargetIds ||
          cur.orderedTargetIds.length !== capturedOrderedIds.length ||
          cur.orderedTargetIds.some((id, idx) => id !== capturedOrderedIds[idx])
        ) {
          return false;
        }
        return true;
      };

      setAiError(null);
      setAiNotice(null);
      setIsExecutingAi(true);
      try {
        const outcome = await controllerRef.current!.execute({
          plan: planToRun,
          initialLedger,
          mode,
          endpoint: providerCapability.endpoint,
          authHeaders,
          chatgptConnectionMode:
            providerId === 'chatgpt-siwc' ? chatgptMode : undefined,
          chatgptAccountRef: aiSession.localChatgptAccountRef,
          chatgptCredentialEpoch: aiSession.localChatgptCredentialEpoch,
          getLiveIdentity: () => liveIdentityRef.current,
          expectedScopeKey: capturedScopeKey,
          expectedSessionEpoch: capturedSessionEpoch,
          userConsented: true,
          explicitUnknownRetryConsented:
            mode === 'retry-unknown-consented' && unknownRetryConsented,
          customGroundingValidator: ({ rawJsonText, expectedPacket, live }) =>
            validateAndGroundStagingAiReviewResponse({
              rawJsonText,
              expectedPacket,
              targetsByRowId,
              reviewGroups: live.groups,
              collection,
              snapshot: live.snapshot,
            }),
          onLedgerUpdate: (next) => {
            if (isStillLiveForPublication()) {
              setLedger(next);
            }
          },
          onErrorMessage: (msg) => {
            if (isStillLiveForPublication()) {
              setAiError(msg);
            }
          },
        });

        if (mode === 'retry-unknown-consented') {
          setUnknownRetryConsented(false);
        }

        if (outcome.status === 'stale-discarded' || !isStillLiveForPublication()) {
          setAiError(
            tr
              ? 'İstek sürerken koleksiyon, Sözlük veya oturum değişti. Eski AI yanıtı güvenli biçimde yoksayıldı.'
              : 'Staging collection, Lexicon, or session changed while the request was in flight. Stale AI output was safely discarded.',
          );
          return;
        }

        setLedger(outcome.ledger);

        const allEvaluations: SharedReviewTargetEvaluation[] = [];
        const coveredKeys: string[] = [];
        for (const pkt of outcome.ledger.plan.packets) {
          if (pkt.status !== 'completed' || !pkt.evaluated) continue;
          const recs = pkt.evaluated.groundedGroups.map((g) => g.recommendation);
          const pktTargets = pkt.packet.candidateGroups
            .map((cg) => targetsByRowId.get(cg.groupKey))
            .filter((t): t is StagingAiReviewTarget => Boolean(t));
          const built = buildSharedReviewEvaluationsFromStagingReview({
            collection,
            recommendations: recs,
            targets: pktTargets,
            snapshot,
            objective,
            requestedFields,
            deepReview,
            providerId,
            modelId: planToRun.modelId,
          });
          allEvaluations.push(...built);
          for (const t of pktTargets) coveredKeys.push(t.coverageKey);
        }

        if (
          !isStillLiveForPublication() ||
          planToRun.planDigest !== capturedPlanDigest
        ) {
          return;
        }

        if (allEvaluations.length > 0) {
          const reconciled = reconcileSharedReviewEvaluationsWithPrevious(
            Array.from(ramEvaluationsByRowId.values()),
            allEvaluations,
            {
              currentLibraryGeneration: capturedGen,
              currentLibraryRevision: capturedRev,
              currentObjective: objective,
            },
          );
          onUpsertRamEvaluations(reconciled, coveredKeys);
          aiSession.markProviderSuccess(providerId);
        }

        const completedCount = outcome.ledger.plan.packets.filter(
          (p) => p.status === 'completed',
        ).length;
        const failedCount = outcome.ledger.plan.packets.filter(
          (p) => p.status === 'failed',
        ).length;
        const unknownCount = outcome.ledger.plan.packets.filter(
          (p) => p.status === 'unknown',
        ).length;
        const totalCount = outcome.ledger.plan.packets.length;
        setAiNotice(
          tr
            ? `Hazırlık AI sırası tamamlandı: ${completedCount}/${totalCount} paket tamamlandı, ${failedCount} başarısız, ${unknownCount} belirsiz (öneriler yalnızca RAM'de tutulur).`
            : `Staging AI queue finished: ${completedCount}/${totalCount} packet(s) completed, ${failedCount} failed, ${unknownCount} unknown (proposals kept strictly RAM-only).`,
        );
      } catch (err) {
        if (isStillLiveForPublication()) {
          setAiError(
            err instanceof Error ? err.message : 'Unexpected staging AI queue error.',
          );
        }
      } finally {
        if (evalGuardRef.current?.isCurrent(evalToken)) {
          setIsExecutingAi(false);
        }
      }
    },
    [
      providerCapability,
      consentedKey,
      activePlan,
      activeConsentContext,
      unknownRetryConsented,
      snapshot,
      collection,
      orderedSelectedTargetIds,
      ledger,
      aiSession,
      providerId,
      chatgptMode,
      objective,
      requestedFields,
      deepReview,
      ramEvaluationsByRowId,
      onUpsertRamEvaluations,
      tr,
    ],
  );

  const handleImportManualResponse = useCallback(() => {
    if (!activePlan || activePlan.packets.length === 0) {
      setAiError(
        tr
          ? 'Önce manuel paket planını hazırlayın veya dışa aktarın.'
          : 'Prepare or export a manual packet before importing a structured response.',
      );
      return;
    }
    const expectedPacket =
      activePlan.packets[safeInspectedPacketIdx]?.packet ?? activePlan.packets[0]!.packet;
    const targetsByRowId = activeTargetsByRowIdRef.current;
    const grounded = validateAndGroundStagingAiReviewResponse({
      rawJsonText: manualResponseText,
      expectedPacket,
      targetsByRowId,
      reviewGroups: activeReviewGroupsRef.current,
      collection,
      snapshot,
    });
    if (!grounded.ok) {
      setAiError(grounded.error);
      return;
    }
    const pktTargets = expectedPacket.candidateGroups
      .map((cg) => targetsByRowId.get(cg.groupKey))
      .filter((t): t is StagingAiReviewTarget => Boolean(t));
    const built = buildSharedReviewEvaluationsFromStagingReview({
      collection,
      recommendations: grounded.evaluated.groundedGroups.map((g) => g.recommendation),
      targets: pktTargets,
      snapshot,
      objective,
      requestedFields,
      deepReview,
      providerId: 'manual-packet',
      modelId: 'manual-packet',
    });
    const reconciled = reconcileSharedReviewEvaluationsWithPrevious(
      Array.from(ramEvaluationsByRowId.values()),
      built,
      {
        currentLibraryGeneration: snapshot.libraryGeneration,
        currentLibraryRevision: snapshot.libraryRevision,
        currentObjective: objective,
      },
    );
    onUpsertRamEvaluations(
      reconciled,
      pktTargets.map((t) => t.coverageKey),
    );
    setManualResponseText('');
    setAiError(null);
    setAiNotice(
      tr
        ? `Manuel yanıt doğrulandı ve ${built.length} satır RAM içi 5-katmanlı denetçiye yüklendi${grounded.rejectedUnknownTargetIds.length > 0 ? ` (${grounded.rejectedUnknownTargetIds.length} bilinmeyen kimlik reddedildi)` : ''}.`
        : `Validated manual response for ${built.length} staged row(s) into RAM-only Layer 4 proposals${grounded.rejectedUnknownTargetIds.length > 0 ? ` (${grounded.rejectedUnknownTargetIds.length} unknown target ID(s) rejected)` : ''}.`,
    );
  }, [
    activePlan,
    safeInspectedPacketIdx,
    manualResponseText,
    snapshot,
    collection,
    objective,
    requestedFields,
    deepReview,
    ramEvaluationsByRowId,
    onUpsertRamEvaluations,
    tr,
  ]);

  // Build selective canonical promotion plan deterministically from decided rows + Layer 5 selections
  const promotionPlan = useMemo(
    () =>
      buildStagingPromotionPlan({
        collection,
        snapshot,
        reconciliationReport,
        evaluationsByRowIdRAM: ramEvaluationsByRowId,
        backupProof: verifiedBackupProof,
      }),
    [collection, snapshot, reconciliationReport, ramEvaluationsByRowId, verifiedBackupProof],
  );

  // Crash-recovery check against canonical batches & audit before executing/retrying
  const recoveryCheck = useMemo(
    () =>
      reconcileStagingPromotionWithCanonicalSnapshot({
        collection,
        plan: promotionPlan,
        snapshot,
      }),
    [collection, promotionPlan, snapshot],
  );

  const handleToggleBackupProofCheckbox = useCallback(
    async (checked: boolean) => {
      if (!checked) {
        setHasBackupProof(false);
        setVerifiedBackupProof(null);
        return;
      }
      try {
        const offer = await createStagingPromotionBackupOffer({
          snapshot,
          plan: promotionPlan,
        });
        setVerifiedBackupProof(offer.proof);
        setHasBackupProof(true);
      } catch {
        setHasBackupProof(false);
        setVerifiedBackupProof(null);
      }
    },
    [snapshot, promotionPlan],
  );

  const handleExecutePromotion = async (recoveryOnly = false) => {
    if (!recoveryOnly && !confirmPromotionApproval) {
      setPromotionError(
        tr
          ? 'Kanonik Sözlüğe yazmadan önce açık aktarım onay kutusunu işaretleyin.'
          : 'Check the explicit canonical promotion approval box before committing.',
      );
      return;
    }

    setPromotionError(null);
    setPromotionNotice(null);
    setIsPromoting(true);
    setPromotionProgressText(
      tr ? 'Kanonik aktarım hazırlanıyor...' : 'Preparing canonical promotion batches...',
    );

    try {
      const repo = getBrowserLibraryRepository();
      if (recoveryOnly) {
        let working = collection;
        for (const rec of recoveryCheck.recoveredReceipts) {
          const { recordStagingPromotionBatchReceiptOnCollection } = await import(
            '@/domain/staging-collections'
          );
          const outcomesMap = new Map(Object.entries(rec.batchPlan.rowOutcomes));
          const nextCol = await recordStagingPromotionBatchReceiptOnCollection({
            collection: working,
            receipt: rec.receipt,
            rowOutcomes: outcomesMap,
            nowIso: rec.receipt.committedAtIso,
          });
          const saved = await onPersistCollectionUpdate(
            nextCol,
            working.collectionRevision,
          );
          if (!saved.ok) {
            setPromotionError(saved.errorMessage);
            return;
          }
          working = saved.collection;
        }
        setPromotionNotice(
          tr
            ? `${recoveryCheck.recoveredReceipts.length} kesintiye uğramış aktarım makbuzu kanonik denetim günlüğünden kurtarıldı (tekrar yazma yapılmadı).`
            : `Recovered ${recoveryCheck.recoveredReceipts.length} interrupted staging receipt(s) from canonical audit logs with zero duplicate writes.`,
        );
        return;
      }

      const planApproval = approveStagingPromotionPlan({
        plan: promotionPlan,
        collection,
        snapshot,
        backupProof: verifiedBackupProof,
        preCommitBackupAcknowledged: hasBackupProof,
      });

      const result = await executeStagingPromotionPlan({
        repo,
        plan: promotionPlan,
        planApproval,
        collection,
        persistPendingManifest: onPersistCollectionUpdate,
        persistCollectionUpdate: onPersistCollectionUpdate,
        onBatchProgress: (info) => {
          setPromotionProgressText(
            tr
              ? `Grup ${info.completedBatches}/${info.totalBatches} kanonik Sözlüğe kaydedildi (Rev ${info.lastCommittedRevision})...`
              : `Committed batch ${info.completedBatches}/${info.totalBatches} to canonical Lexicon (Rev ${info.lastCommittedRevision})...`,
          );
        },
      });

      setLastExecutionResult(result);
      await onCanonicalSnapshotChanged?.(result.latestSnapshot);
      setConfirmPromotionApproval(false);

      if (result.status === 'completed') {
        const totalCommittedRows =
          result.committedReceipts.reduce((a, r) => a + r.promotedRowIds.length, 0) +
          result.recoveredReceipts.reduce((a, r) => a + r.promotedRowIds.length, 0);
        setPromotionNotice(
          tr
            ? `Seçici aktarım tamamlandı: ${result.committedReceipts.length} yeni grup (+${result.recoveredReceipts.length} kurtarılan), ${totalCommittedRows} satır kanonik Sözlüğe işlendi (Rev ${result.latestSnapshot.libraryRevision}).`
            : `Selective promotion completed: ${result.committedReceipts.length} batch(es) committed (+${result.recoveredReceipts.length} recovered), ${totalCommittedRows} staged row(s) promoted (Lexicon Rev ${result.latestSnapshot.libraryRevision}).`,
        );
      } else if (result.status === 'nothing-to-commit') {
        setPromotionNotice(
          tr
            ? 'Aktarılacak yeni kanonik değişiklik yok (mevcut gruplar zaten kayıtlı).'
            : 'All planned canonical batches are already receipted (zero duplicate writes).',
        );
      } else {
        setPromotionError(
          result.errorMessage ??
            (tr
              ? 'Bazı aktarım grupları tamamlanamadı; tamamlanan önceki gruplar güvenle korundu.'
              : 'Some promotion batches did not complete; previously committed batches remain preserved.'),
        );
      }
    } catch (err) {
      setPromotionError(
        err instanceof Error ? err.message : 'Unable to execute selective canonical promotion.',
      );
    } finally {
      setIsPromoting(false);
      setPromotionProgressText(null);
    }
  };

  const existingReceipts = collection.promotionReceipts ?? [];

  return (
    <div className="stack-md" data-testid="staging-g05-workspace">
      {/* SECTION 1: Bounded RAM-Only Staging AI Review */}
      <div className="panel stack-md" data-testid="staging-ai-review-panel">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">
              {tr
                ? 'PAYLAŞIMLI AI HAZIRLIK İNCELEMESİ (YALNIZCA RAM)'
                : 'SHARED STAGING AI REVIEW (RAM-ONLY IN-SESSION)'}
            </p>
            <h3>
              {tr
                ? 'Sınırlı Hazırlık Yapay Zekâ İncelemesi ve Tam Gönderim Onayı'
                : 'Bounded Staging AI Review & Exact Outbound Consent'}
            </h3>
            <p className="muted small" style={{ margin: 0, maxWidth: '58rem' }}>
              {tr
                ? 'Önce yerel uzlaştırma çalıştırılır; uyumlu alanlar "Eksik Alanları Doldur" modunda gönderim paketinden çıkarılır. AI önerileri yalnızca geçici RAM içinde tutulur; Sözlük Gelen Kutusuna veya kanonik Sözlüğe otomatik yazılmaz.'
                : 'Local reconciliation runs first; compatible canonical fields are omitted in Fill Missing mode, and unchanged covered rows stay excluded. AI proposals stay strictly RAM-only and never auto-write to the AI Inbox or canonical Lexicon.'}
            </p>
          </div>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <span className="tag tag-indigo" data-testid="staging-ai-ram-badge">
              {tr
                ? `RAM Önerisi: ${ramEvaluationsByRowId.size} satır`
                : `RAM Proposals: ${ramEvaluationsByRowId.size} row(s)`}
            </span>
            <span className="tag" data-testid="staging-ai-scope-badge">
              {tr
                ? `${scopeSnapshot.selectedTargets.length} seçili / ${scopeSnapshot.validRowCount} geçerli`
                : `${scopeSnapshot.selectedTargets.length} selected / ${scopeSnapshot.validRowCount} valid`}
            </span>
            {scopeSnapshot.alreadyCoveredExcludedCount > 0 && (
              <span className="tag tag-accent" data-testid="staging-ai-covered-excluded-badge">
                {tr
                  ? `${scopeSnapshot.alreadyCoveredExcludedCount} kapsanan hariç`
                  : `${scopeSnapshot.alreadyCoveredExcludedCount} covered excluded`}
              </span>
            )}
          </div>
        </div>

        {aiError && (
          <div className="banner banner-error" role="alert" data-testid="staging-ai-error">
            {aiError}
          </div>
        )}
        {aiNotice && (
          <div className="banner banner-success" role="status" data-testid="staging-ai-notice">
            {aiNotice}
          </div>
        )}

        {/* Scope, count, objective & field selection */}
        <div className="collapsible-drawer stack-sm">
          <div className="form-grid" style={{ alignItems: 'end' }}>
            <div className="field">
              <label htmlFor="staging-ai-scope-select">
                {tr ? 'Hedef Kapsamı' : 'Row Scope'}
              </label>
              <select
                id="staging-ai-scope-select"
                data-testid="staging-ai-scope-select"
                className="select"
                value={scopeMode}
                onChange={(e) => setScopeMode(e.target.value as StagingAiReviewScopeMode)}
              >
                <option value="unresolved-or-partial">
                  {tr
                    ? 'Kararsız / Eksik veya Tutarsız Satırlar'
                    : 'Unresolved / Incomplete / Conflicted Rows'}
                </option>
                <option value="selected-rows">
                  {tr
                    ? `İşaretlenen Satırlar (${checkedRowIds.size})`
                    : `Checked Rows (${checkedRowIds.size})`}
                </option>
                <option value="current-page">
                  {tr
                    ? `Geçerli Sayfa (${currentPageRowIds.size})`
                    : `Current Page (${currentPageRowIds.size})`}
                </option>
                <option value="filtered-rows">
                  {tr
                    ? `Filtrelenen Satırlar (${filteredRowIds.size})`
                    : `Filtered Rows (${filteredRowIds.size})`}
                </option>
                <option value="all-valid">
                  {tr
                    ? `Tüm Geçerli Satırlar (${reconciliationReport.counts.totalRows})`
                    : `All Valid Staged Rows (${reconciliationReport.counts.totalRows})`}
                </option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="staging-ai-objective-select">
                {tr ? 'İnceleme Hedefi' : 'Review Objective'}
              </label>
              <select
                id="staging-ai-objective-select"
                data-testid="staging-ai-objective-select"
                className="select"
                value={objective}
                onChange={(e) => setObjective(e.target.value as ReviewObjective)}
              >
                <option value="fill-missing">
                  {tr ? 'Eksik Alanları Doldur (Uyumluları Atla)' : 'Fill Missing Fields (Omit Compatible)'}
                </option>
                <option value="audit-existing">
                  {tr ? 'Mevcut Değerleri Denetle' : 'Audit Existing Fields'}
                </option>
                <option value="comprehensive">
                  {tr ? 'Kapsamlı İnceleme' : 'Comprehensive Review'}
                </option>
                <option value="assessment-only">
                  {tr ? 'Yalnızca Uygunluk Değerlendirmesi' : 'Assessment Only'}
                </option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="staging-ai-count-input">
                {tr ? 'Adet Limiti' : 'Exact Count Limit'}
              </label>
              <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <input
                  id="staging-ai-count-input"
                  data-testid="staging-ai-count-input"
                  type="number"
                  min={1}
                  max={Math.max(1, scopeSnapshot.validRowCount)}
                  className="input"
                  style={{ width: '5.5rem' }}
                  disabled={useAllCount}
                  value={useAllCount ? scopeSnapshot.validRowCount : countLimit}
                  onChange={(e) => {
                    setUseAllCount(false);
                    setCountLimit(Math.max(1, Number(e.target.value) || 1));
                  }}
                />
                {COUNT_PRESETS.slice(0, 3).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={!useAllCount && countLimit === preset}
                    onClick={() => {
                      setUseAllCount(false);
                      setCountLimit(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={useAllCount}
                  onClick={() => setUseAllCount(true)}
                >
                  {tr ? 'Tümü' : 'All'}
                </button>
              </div>
            </div>
          </div>

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
            {objective !== 'assessment-only' && (
              <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="small muted">{tr ? 'Alanlar:' : 'Fields:'}</span>
                {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
                  <label key={fk} className="checkbox-row small">
                    <input
                      type="checkbox"
                      checked={requestedFields.includes(fk)}
                      onChange={() => toggleRequestedField(fk)}
                    />
                    <span>{getReviewFieldLabel(fk, locale)}</span>
                  </label>
                ))}
              </div>
            )}

            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="staging-ai-exclude-covered-checkbox"
                checked={excludeAlreadyCovered}
                onChange={(e) => setExcludeAlreadyCovered(e.target.checked)}
              />
              <span>
                {tr
                  ? 'Değişmemiş ve zaten kapsanan satırları atla'
                  : 'Exclude unchanged already-covered rows'}
              </span>
            </label>

            <label className="checkbox-row small">
              <input
                type="checkbox"
                checked={deepReview}
                onChange={(e) => setDeepReview(e.target.checked)}
              />
              <span>{tr ? 'Derin İnceleme' : 'Deep Review'}</span>
            </label>
          </div>

          <div className="field">
            <label htmlFor="staging-ai-instruction-input" className="small">
              {tr
                ? 'İsteğe bağlı alan yönergesi (gönderim özetine bağlanır)'
                : 'Optional domain instruction (bound into outbound packet digest & consent)'}
            </label>
            <input
              id="staging-ai-instruction-input"
              data-testid="staging-ai-instruction-input"
              type="text"
              className="input"
              maxLength={320}
              value={refinementInstruction}
              onChange={(e) => setRefinementInstruction(e.target.value)}
              placeholder={
                tr
                  ? 'Örn: Korumalı bilimsel sembolleri değiştirme; emin değilsen çekimser kal.'
                  : 'e.g., Preserve protected scientific symbols exactly; abstain when uncertain.'
              }
            />
          </div>
        </div>

        {/* Local deterministic run + Provider selector */}
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
        >
          <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              data-testid="staging-ai-local-check-btn"
              disabled={disabled || isExecutingAi || scopeSnapshot.selectedTargets.length === 0}
              onClick={() => void handleRunLocalDeterministicCheck()}
            >
              {tr
                ? `Yerel Eksik Alan Kontrolü (${scopeSnapshot.selectedTargets.length} satır · 0 Ağ)`
                : `Run Local Deterministic Check (${scopeSnapshot.selectedTargets.length} rows · 0 Network)`}
            </button>

            <select
              aria-label={tr ? 'AI Sağlayıcı' : 'AI Provider'}
              data-testid="staging-ai-provider-select"
              className="select"
              style={{ width: 'auto', minWidth: '14rem' }}
              value={providerId === 'chatgpt-siwc' ? `${providerId}:${chatgptMode}` : providerId}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'chatgpt-siwc:chatgpt-plan') {
                  setProviderId('chatgpt-siwc');
                  setChatgptMode('chatgpt-plan');
                } else if (v === 'chatgpt-siwc:api-key') {
                  setProviderId('chatgpt-siwc');
                  setChatgptMode('api-key');
                } else {
                  setProviderId(v as DiscoverAiProviderId);
                }
              }}
            >
              <option value="chatgpt-siwc:chatgpt-plan">ChatGPT Plan (SIWC Local)</option>
              <option value="gemini">Gemini API</option>
              <option value="chatgpt-siwc:api-key">OpenAI API Key (Separate Billing)</option>
              <option value="claude">Anthropic Claude API</option>
              <option value="manual-packet">
                {tr ? 'Manuel Paket (Çevrimdışı)' : 'Manual Packet (Offline)'}
              </option>
            </select>

            <button
              type="button"
              className="btn btn-sm btn-subtle"
              data-testid="staging-ai-manual-toggle-btn"
              onClick={() => setShowManualExchange((v) => !v)}
            >
              {tr ? 'Manuel Paket Dışa/İçe Aktar' : 'Manual Packet Exchange'}
            </button>

            {ramEvaluationsByRowId.size > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="staging-ai-clear-ram-btn"
                disabled={isExecutingAi}
                onClick={onClearRamEvaluations}
              >
                {tr ? 'RAM AI Önerilerini Temizle' : 'Clear RAM AI Proposals'}
              </button>
            )}
          </div>

          <span className="small muted" data-testid="staging-ai-provider-status">
            {providerCapability.label}
          </span>
        </div>

        {!providerCapability.ready && providerCapability.reason && (
          <p className="small" style={{ color: 'var(--amber)', margin: 0 }}>
            {providerCapability.reason}
          </p>
        )}

        {/* Pre-consent exact outbound packet inspector & consent card */}
        {providerId !== 'manual-packet' && (
          <div className="collapsible-drawer stack-sm" data-testid="staging-ai-consent-card">
            <div
              className="row-inline"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
            >
              <label className="checkbox-row small" style={{ maxWidth: '48rem' }}>
                <input
                  type="checkbox"
                  data-testid="staging-ai-consent-checkbox"
                  disabled={planPreparing || !activePlan || activePlan.packets.length === 0}
                  checked={userConsented}
                  onChange={(e) => setUserConsented(e.target.checked)}
                />
                <span>
                  {planPreparing
                    ? tr
                      ? 'Sınırlı gönderim paketi hazırlanıyor...'
                      : 'Preparing exact bounded outbound packet plan...'
                    : activePlan
                      ? tr
                        ? `Açık Onay: ${activePlan.totalEligibleGroups} satır özetini (${activePlan.packets.length} paket · ${(activePlan.totalByteLength / 1024).toFixed(1)} KiB · ${totalOmittedCompatibleFields} uyumlu alan çıkarıldı · Plan ${activePlan.planDigest.slice(0, 10)}…) ${providerCapability.label} sağlayıcısına göndermeyi onaylıyorum (ham CSV gönderilmez).`
                        : `Explicit Outbound Consent: Authorize sending ${activePlan.totalEligibleGroups} minimized staged row summary(ies) (${activePlan.packets.length} packet(s) · ${(activePlan.totalByteLength / 1024).toFixed(1)} KiB · ${totalOmittedCompatibleFields} compatible field(s) omitted · Plan ${activePlan.planDigest.slice(0, 10)}…) to ${providerCapability.label} (no raw CSV or secrets sent).`
                      : tr
                        ? 'Gönderim paketi hazırlamak için en az bir geçerli satır seçin.'
                        : 'Select at least one valid staged row to prepare an outbound packet plan.'}
                </span>
              </label>

              <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="staging-ai-toggle-payload-btn"
                  disabled={!activePlan || activePlan.packets.length === 0}
                  onClick={() => setShowPacketInspector((v) => !v)}
                >
                  {showPacketInspector
                    ? tr
                      ? 'Gönderim Paketini Gizle'
                      : 'Hide Outbound Payload'
                    : tr
                      ? 'Tam Gönderim Paketini İncele'
                      : 'Inspect Exact Outbound Payload'}
                </button>

                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="staging-ai-execute-btn"
                  disabled={
                    disabled ||
                    isExecutingAi ||
                    planPreparing ||
                    !activePlan ||
                    !userConsented ||
                    !providerCapability.ready ||
                    scopeSnapshot.selectedTargets.length === 0
                  }
                  onClick={() => void executeProviderQueue('start-or-resume')}
                >
                  {isExecutingAi
                    ? tr
                      ? 'İnceleniyor...'
                      : 'Running Queue...'
                    : tr
                      ? `AI ile İncele (${scopeSnapshot.selectedTargets.length})`
                      : `Review with AI (${scopeSnapshot.selectedTargets.length})`}
                </button>

                {isExecutingAi && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-ai-pause-btn"
                      onClick={() => controllerRef.current?.pauseAfterCurrentPacket()}
                    >
                      {tr ? 'Paketten Sonra Duraklat' : 'Pause After Packet'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-ai-cancel-btn"
                      onClick={() => {
                        controllerRef.current?.invalidateAndAbort();
                        setLedger((prev) =>
                          prev
                            ? reduceAiReviewLedger(prev, {
                                type: 'CANCEL_ALL_PENDING_AND_RUNNING',
                                errorMessage: 'Cancelled by user.',
                              })
                            : prev,
                        );
                      }}
                    >
                      {tr ? 'İptal Et' : 'Cancel'}
                    </button>
                  </>
                )}

                {!isExecutingAi &&
                  ledgerSummary &&
                  ledgerSummary.pendingGroups > 0 &&
                  ledgerSummary.reviewedGroups > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-ai-continue-btn"
                      disabled={!userConsented || !providerCapability.ready}
                      onClick={() => void executeProviderQueue('continue-remaining')}
                    >
                      {tr
                        ? `Kalanlara Devam (${ledgerSummary.pendingGroups})`
                        : `Continue Remaining (${ledgerSummary.pendingGroups})`}
                    </button>
                  )}

                {!isExecutingAi && ledgerSummary && ledgerSummary.failedGroups > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="staging-ai-retry-failed-btn"
                    disabled={!userConsented || !providerCapability.ready}
                    onClick={() => void executeProviderQueue('retry-failed')}
                  >
                    {tr
                      ? `Başarısızları Yinele (${ledgerSummary.failedGroups})`
                      : `Retry Failed (${ledgerSummary.failedGroups})`}
                  </button>
                )}

                {!isExecutingAi && ledgerSummary && ledgerSummary.unknownGroups > 0 && (
                  <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        data-testid="staging-ai-unknown-retry-checkbox"
                        checked={unknownRetryConsented}
                        onChange={(e) => setUnknownRetryConsented(e.target.checked)}
                      />
                      <span>
                        {tr
                          ? 'Belirsiz paket tekrar kota kullanımını onaylıyorum'
                          : 'Confirm possible duplicate allowance usage'}
                      </span>
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-ai-retry-unknown-btn"
                      disabled={
                        !userConsented ||
                        !unknownRetryConsented ||
                        !providerCapability.ready
                      }
                      onClick={() => void executeProviderQueue('retry-unknown-consented')}
                    >
                      {tr
                        ? `Belirsizleri Yeniden Dene (${ledgerSummary.unknownGroups})`
                        : `Retry Unknown (${ledgerSummary.unknownGroups})`}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {ledgerSummary && activePlan && activePlan.packets.length > 0 && (
              <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                {ledger?.plan.packets.map((p) => (
                  <span
                    key={p.packet.packetDigest}
                    data-testid={`staging-ai-packet-status-${p.packetIndex}`}
                    className={
                      p.status === 'completed'
                        ? 'tag tag-accent'
                        : p.status === 'failed'
                          ? 'tag tag-danger'
                          : p.status === 'unknown'
                            ? 'tag tag-amber'
                            : 'tag'
                    }
                  >
                    {tr ? `Paket #${p.packetIndex}` : `Packet #${p.packetIndex}`}: {p.status} (
                    {p.groupCount})
                  </span>
                ))}
              </div>
            )}

            {showPacketInspector && activePlan && inspectedPacketItem && (
              <div className="stack-xs" data-testid="staging-ai-packet-inspector">
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}
                >
                  <span className="small">
                    <strong>
                      {tr ? 'Tam Seri Hale Getirilmiş Paket' : 'Exact Serialized Outbound Packet'}
                    </strong>{' '}
                    · Plan <code>{activePlan.planDigest.slice(0, 12)}…</code> · Digest{' '}
                    <code>
                      {(
                        inspectedPacketItem.serializedContentDigest ??
                        inspectedPacketItem.packet.packetDigest
                      ).slice(0, 12)}
                      …
                    </code>{' '}
                    · {(inspectedPacketItem.byteLength / 1024).toFixed(1)} KiB
                  </span>
                  {activePlan.packets.length > 1 && (
                    <select
                      className="select"
                      style={{ width: 'auto' }}
                      value={safeInspectedPacketIdx}
                      onChange={(e) => setInspectedPacketIdx(Number(e.target.value))}
                    >
                      {activePlan.packets.map((pkt, idx) => (
                        <option key={pkt.packet.packetDigest} value={idx}>
                          {tr
                            ? `Paket ${pkt.packetIndex}/${activePlan.packets.length} (${pkt.groupCount} satır)`
                            : `Packet ${pkt.packetIndex}/${activePlan.packets.length} (${pkt.groupCount} rows)`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <textarea
                  readOnly
                  className="textarea mono"
                  data-testid="staging-ai-packet-json-preview"
                  rows={6}
                  value={JSON.stringify(inspectedPacketItem.packet, null, 2)}
                />
              </div>
            )}
          </div>
        )}

        {/* Manual Offline Packet Export / Response Import */}
        {(showManualExchange || providerId === 'manual-packet') && (
          <div
            className="collapsible-drawer stack-sm"
            data-testid="staging-ai-manual-exchange"
          >
            <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="staging-ai-manual-export-btn"
                disabled={!activePlan || activePlan.packets.length === 0}
                onClick={() => {
                  const pkt = inspectedPacketItem ?? activePlan?.packets[0];
                  if (pkt) {
                    downloadPacketJson(
                      `termforge-staging-ai-packet-${collection.name.slice(0, 24)}.json`,
                      pkt.packet,
                    );
                  }
                }}
              >
                {tr ? 'Hazırlık AI Paketini İndir (.json)' : 'Download Staging AI Packet (.json)'}
              </button>
              <span className="muted small">
                {tr
                  ? 'Çevrimdışı model yanıtını yapıştırın; doğrulandıktan sonra yalnızca RAM 5-katmanlı denetçiye yüklenir.'
                  : 'Paste a structured JSON response matching the exact packetDigest & schema; verified into RAM Layer 4 only.'}
              </span>
            </div>
            <div className="field">
              <label htmlFor="staging-ai-manual-response-input" className="small">
                {tr ? 'Yapılandırılmış AI Yanıt JSON' : 'Structured AI Response JSON'}
              </label>
              <textarea
                id="staging-ai-manual-response-input"
                data-testid="staging-ai-manual-response-input"
                className="textarea mono"
                rows={4}
                value={manualResponseText}
                onChange={(e) => setManualResponseText(e.target.value)}
                placeholder='{"schemaVersion":"discover-ai-review.v1", ...}'
              />
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="staging-ai-manual-import-btn"
              disabled={!manualResponseText.trim() || !activePlan}
              onClick={handleImportManualResponse}
            >
              {tr
                ? 'Yanıtı Doğrula ve RAM Katman 4 Önerilerine Yükle'
                : 'Validate & Load into RAM Layer 4 Proposals'}
            </button>
          </div>
        )}
      </div>

      {/* SECTION 2: Selective Canonical Promotion & Crash-Safe Receipts */}
      <div className="panel stack-md" data-testid="staging-promotion-panel">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">
              {tr
                ? 'SEÇİCİ KANONİK AKTARIM VE ÇÖKMEYE DAYANIKLI MAKBUZLAR'
                : 'SELECTIVE CANONICAL PROMOTION & CRASH-SAFE RECEIPTS'}
            </p>
            <h3>
              {tr
                ? 'Onaylı Hazırlık Değişikliklerini Kanonik Sözlüğe Aktar'
                : 'Promote Approved Staging Changes to Canonical Lexicon'}
            </h3>
            <p className="muted small" style={{ margin: 0, maxWidth: '58rem' }}>
              {tr
                ? 'Yalnızca insan tarafından kararlaştırılmış, güncel ve çakışmasız satırlar (≤ 250 işlem/grup atomik yığınlar halinde) applyChange kanonik geçidi üzerinden aktarılır. Seçilmeyen kanonik alanlar ve korumalı bilimsel gösterim aynen korunur.'
                : 'Only decided, fresh, conflict-free rows proceed through the canonical propose/approve/applyChange gateway in atomic ≤250-op batches without splitting a concept across batches. Unselected canonical expressions and protected scientific notation stay untouched.'}
            </p>
          </div>
          <span className="tag tag-mono" data-testid="staging-promotion-target-rev-badge">
            Lexicon Rev {snapshot.libraryRevision} · {promotionPlan.counts.batchCount}{' '}
            {tr ? 'grup' : 'batch(es)'} · {promotionPlan.counts.totalOps} ops
          </span>
        </div>

        {/* Summary metrics */}
        <div className="metrics-strip" data-testid="staging-promotion-metrics" style={{ marginBottom: 0 }}>
          <div className="metric-chip">
            <strong>{promotionPlan.counts.createConceptRowCount}</strong>
            <span>{tr ? 'Yeni Kavram' : 'New Concepts'}</span>
          </div>
          <div className="metric-chip">
            <strong>{promotionPlan.counts.enrichConceptRowCount}</strong>
            <span>{tr ? 'Kavram Zenginleştirme' : 'Enrich Existing'}</span>
          </div>
          <div className="metric-chip">
            <strong>{promotionPlan.counts.skippedDuplicateCount}</strong>
            <span>{tr ? 'Yinelenen Atlanacak' : 'Skip Duplicates'}</span>
          </div>
          <div className="metric-chip">
            <strong>{promotionPlan.counts.alreadyPromotedCount}</strong>
            <span>{tr ? 'Zaten Aktarıldı' : 'Already Promoted'}</span>
          </div>
          <div className="metric-chip">
            <strong>{promotionPlan.counts.excludedCount}</strong>
            <span>{tr ? 'Hariç Tutulan' : 'Excluded'}</span>
          </div>
          <div className="metric-chip">
            <strong>{existingReceipts.length}</strong>
            <span>{tr ? 'Kayıtlı Makbuz' : 'Receipts'}</span>
          </div>
        </div>

        {/* Backup recommendation / readiness */}
        <div
          className={hasBackupProof ? 'banner banner-success' : 'banner banner-warning'}
          style={{ marginBottom: 0 }}
          data-testid="staging-promotion-backup-banner"
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span className="small">
              {hasBackupProof
                ? tr
                  ? 'Toplu kanonik aktarım öncesi yedekleme farkındalığı onaylandı.'
                  : 'Backup readiness confirmed prior to bulk canonical promotion.'
                : tr
                  ? 'Öneri: Büyük bir kanonik aktarımdan önce Yedekle sekmesinden kanonik v2 ve hazırlık JSON yedeği alın.'
                  : 'Recommendation: Export a canonical v2 backup (Backup tab) and staging JSON before large promotions.'}
            </span>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="staging-promotion-backup-checkbox"
                checked={hasBackupProof}
                onChange={(e) => void handleToggleBackupProofCheckbox(e.target.checked)}
              />
              <span>
                {tr
                  ? 'Güncel Sözlük yedeğim / geri dönüş planım hazır'
                  : 'I have a current canonical backup / rollback plan'}
              </span>
            </label>
          </div>
        </div>

        {/* Crash recovery alert when canonical batches exist in snapshot without staging receipts */}
        {recoveryCheck.recoveredReceipts.length > 0 && (
          <div
            className="banner banner-warning stack-sm"
            role="alert"
            data-testid="staging-promotion-recovery-banner"
            style={{ marginBottom: 0 }}
          >
            <div>
              <strong>
                {tr
                  ? 'Kesintiye Uğramış Aktarım Makbuzu Algılandı:'
                  : 'Interrupted Promotion Receipts Detected:'}
              </strong>{' '}
              {tr
                ? `${recoveryCheck.recoveredReceipts.length} kanonik aktarım grubu Sözlükte zaten işlenmiş, ancak hazırlık makbuzu kaydedilemeden işlem durmuş. Yinelenen kanonik yazma yapmadan makbuzları güvenle eşitleyebilirsiniz.`
                : `${recoveryCheck.recoveredReceipts.length} canonical promotion batch(es) already committed in the Lexicon audit ledger before staging receipts finished saving. Recover receipts safely with zero duplicate canonical writes.`}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="staging-promotion-recover-btn"
              disabled={disabled || isPromoting}
              onClick={() => void handleExecutePromotion(true)}
            >
              {tr
                ? `Kurtarılan ${recoveryCheck.recoveredReceipts.length} Makbuzu Bağla (0 Kanonik Yazma)`
                : `Attach ${recoveryCheck.recoveredReceipts.length} Recovered Receipt(s) (0 Canonical Writes)`}
            </button>
          </div>
        )}

        {promotionProgressText && (
          <div className="banner banner-info" role="status" style={{ marginBottom: 0 }}>
            {promotionProgressText}
          </div>
        )}
        {promotionError && (
          <div
            className="banner banner-error"
            role="alert"
            data-testid="staging-promotion-error"
            style={{ marginBottom: 0 }}
          >
            {promotionError}
          </div>
        )}
        {promotionNotice && (
          <div
            className="banner banner-success"
            role="status"
            data-testid="staging-promotion-notice"
            style={{ marginBottom: 0 }}
          >
            {promotionNotice}
          </div>
        )}

        {/* Before / After Diff Preview Table */}
        {promotionPlan.previewRows.length > 0 ? (
          <div className="stack-sm">
            <strong className="small">
              {tr
                ? `Önizlenen Kanonik Değişiklikler (${promotionPlan.previewRows.length})`
                : `Previewed Canonical Operations (${promotionPlan.previewRows.length})`}
            </strong>
            <div className="table-wrap" style={{ maxHeight: '22rem', overflowY: 'auto' }}>
              <table className="data-table" data-testid="staging-promotion-diff-table">
                <thead>
                  <tr>
                    <th>{tr ? 'Satır' : 'Row'}</th>
                    <th>{tr ? 'İfade' : 'Surface'}</th>
                    <th>{tr ? 'İşlem' : 'Action'}</th>
                    <th>{tr ? 'Alan' : 'Field'}</th>
                    <th>{tr ? 'Önce (Sözlük)' : 'Before (Lexicon)'}</th>
                    <th>{tr ? 'Sonra (Onaylı Seçim)' : 'After (Human Final)'}</th>
                  </tr>
                </thead>
                <tbody>
                  {promotionPlan.previewRows.slice(0, 120).map((pr, idx) => (
                    <tr key={`${pr.rowId}-${pr.fieldKind}-${idx}`}>
                      <td>
                        {onNavigateToRow ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-subtle"
                            onClick={() => onNavigateToRow(pr.rowId)}
                          >
                            #{pr.rowNumber}
                          </button>
                        ) : (
                          `#${pr.rowNumber}`
                        )}
                      </td>
                      <td style={{ fontWeight: 600 }}>{pr.displaySurface}</td>
                      <td>
                        <span
                          className={
                            pr.actionKind === 'create-new-concept'
                              ? 'tag tag-accent'
                              : pr.actionKind === 'enrich-existing-concept'
                                ? 'tag tag-indigo'
                                : 'tag'
                          }
                        >
                          {pr.actionKind === 'create-new-concept'
                            ? tr
                              ? 'Yeni Kavram'
                              : 'Create Concept'
                            : pr.actionKind === 'enrich-existing-concept'
                              ? tr
                                ? 'Zenginleştir'
                                : 'Enrich'
                              : tr
                                ? 'Atla'
                                : 'Skip'}
                        </span>
                      </td>
                      <td>{getReviewFieldLabel(pr.fieldKind, locale)}</td>
                      <td className="muted">{pr.beforeValue ?? '—'}</td>
                      <td style={{ fontWeight: 600 }}>{pr.afterValue ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {promotionPlan.previewRows.length > 120 && (
              <p className="muted small" style={{ margin: 0 }}>
                {tr
                  ? `İlk 120 önizleme satırı gösteriliyor (toplam ${promotionPlan.previewRows.length} operasyon).`
                  : `Showing first 120 preview rows of ${promotionPlan.previewRows.length} total planned field operations.`}
              </p>
            )}
          </div>
        ) : (
          <div className="empty-state" style={{ padding: '1rem' }}>
            <p style={{ margin: 0 }}>
              {tr
                ? 'Aktarıma hazır kanonik değişiklik yok. Yukarıdaki uzlaştırma tablosunda satırları inceleyip "Potansiyel Yeni Kavram" veya "Tamamlayıcı Alanları G05 için Hazırla" kararlarını kaydedin.'
                : 'No canonical changes ready for promotion yet. Review staged rows above and record human decisions such as "Stage as potentially new concept" or "Stage complementary fields".'}
            </p>
          </div>
        )}

        {/* Excluded rows inspection */}
        {promotionPlan.excludedRows.length > 0 && (
          <div className="stack-xs">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="staging-promotion-toggle-excluded-btn"
              onClick={() => setShowExcludedDetails((v) => !v)}
            >
              {showExcludedDetails
                ? tr
                  ? `Hariç Tutulan Satırları Gizle (${promotionPlan.excludedRows.length})`
                  : `Hide Excluded Rows (${promotionPlan.excludedRows.length})`
                : tr
                  ? `Hariç Tutulan Satırları Göster (${promotionPlan.excludedRows.length})`
                  : `Show Excluded Rows (${promotionPlan.excludedRows.length})`}
            </button>
            {showExcludedDetails && (
              <ul
                className="small stack-xs"
                data-testid="staging-promotion-excluded-list"
                style={{ margin: 0, paddingLeft: '1.2rem' }}
              >
                {promotionPlan.excludedRows.slice(0, 50).map((ex) => (
                  <li key={ex.rowId}>
                    <strong>
                      #{ex.rowNumber} {ex.displaySurface}
                    </strong>
                    : <span className="muted">{ex.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Explicit Human Promotion Approval & Execution Trigger */}
        <div
          className="collapsible-drawer row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem' }}
        >
          <label className="checkbox-row small" style={{ maxWidth: '48rem' }}>
            <input
              type="checkbox"
              data-testid="staging-promotion-confirm-checkbox"
              disabled={
                disabled || isPromoting || promotionPlan.batches.length === 0
              }
              checked={confirmPromotionApproval}
              onChange={(e) => setConfirmPromotionApproval(e.target.checked)}
            />
            <span>
              {tr
                ? `Açık Kanonik Aktarım Onayı: ${promotionPlan.counts.createConceptRowCount} yeni kavram ve ${promotionPlan.counts.enrichConceptRowCount} kavram zenginleştirmesini (${promotionPlan.counts.totalOps} işlem, ${promotionPlan.counts.batchCount} atomik grup) Sözlük Rev ${snapshot.libraryRevision} üzerine yazmayı onaylıyorum.`
                : `Explicit Canonical Approval: I authorize writing ${promotionPlan.counts.createConceptRowCount} new concept(s) and ${promotionPlan.counts.enrichConceptRowCount} enrichment(s) (${promotionPlan.counts.totalOps} op(s) across ${promotionPlan.counts.batchCount} atomic batch(es)) onto Lexicon Rev ${snapshot.libraryRevision}.`}
            </span>
          </label>

          <button
            type="button"
            className="btn btn-primary"
            data-testid="staging-promotion-execute-btn"
            disabled={
              disabled ||
              isPromoting ||
              !confirmPromotionApproval ||
              promotionPlan.batches.length === 0
            }
            onClick={() => void handleExecutePromotion(false)}
          >
            {isPromoting
              ? tr
                ? 'Aktarılıyor...'
                : 'Promoting...'
              : tr
                ? `Seçici Aktarımı Uygula (${promotionPlan.counts.batchCount} Grup)`
                : `Commit Selective Promotion (${promotionPlan.counts.batchCount} Batch)`}
          </button>
        </div>

        {/* Recorded Promotion Receipts */}
        {existingReceipts.length > 0 && (
          <div className="stack-xs" data-testid="staging-promotion-receipts-list">
            <strong className="small">
              {tr
                ? `Kayıtlı Kanonik Aktarım Makbuzları (${existingReceipts.length})`
                : `Recorded Canonical Promotion Receipts (${existingReceipts.length})`}
            </strong>
            <div className="stack-xs">
              {existingReceipts.map((r) => (
                <div
                  key={r.batchId}
                  className="concept-card row-inline"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    padding: '0.5rem 0.7rem',
                  }}
                >
                  <span className="small">
                    <strong>Batch #{r.batchIndex}</strong> · Rev{' '}
                    <code>{r.committedLibraryRevision}</code> ·{' '}
                    {r.promotedRowIds.length} {tr ? 'satır' : 'rows'} ·{' '}
                    {r.createdConceptIds.length} {tr ? 'yeni' : 'new'} ·{' '}
                    {r.updatedConceptIds.length} {tr ? 'güncellenen' : 'updated'}
                  </span>
                  <div className="row-inline" style={{ gap: '0.35rem' }}>
                    {r.recoveredFromCanonicalAudit && (
                      <span className="tag tag-amber">
                        {tr ? 'Denetimden Kurtarıldı' : 'Recovered'}
                      </span>
                    )}
                    <span className="tag tag-accent">
                      {getPromotionStatusLabel('promoted-enriched', locale).replace(
                        /\(.*\)/,
                        '',
                      ).trim()}{' '}
                      ({r.opIds.length} ops)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {lastExecutionResult && lastExecutionResult.status === 'partial-failed' && (
          <p className="small muted" style={{ margin: 0 }}>
            {tr
              ? `Son kısmi çalıştırma durumu: ${lastExecutionResult.committedReceipts.length} grup kaydedildi, başarısız grup: ${lastExecutionResult.failedBatchId ?? 'bilinmiyor'}.`
              : `Last partial execution: ${lastExecutionResult.committedReceipts.length} batch(es) preserved, stopped at batch ${lastExecutionResult.failedBatchId ?? 'unknown'}.`}
          </p>
        )}
      </div>
    </div>
  );
}
