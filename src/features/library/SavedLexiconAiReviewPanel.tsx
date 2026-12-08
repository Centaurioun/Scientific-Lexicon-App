'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeAiReviewConsentKey,
  extractOrderedTargetIdsFromPlan,
  extractPacketContentDigestsFromPlan,
  validateAiReviewConsentForDispatch,
  type AiReviewConsentContext,
} from '@/application/ai-review-consent';
import {
  isDiscoverAiPacketPlanFresh,
  type DiscoverAiMultiPacketPlan,
} from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import {
  buildCoverageIndexFromInbox,
  filterSharedReviewInboxItems,
  projectSharedReviewInbox,
  type SharedReviewInboxFilter,
} from '@/application/review-inbox';
import {
  buildSavedLexiconAiReviewPacketPlan,
  buildSharedReviewEvaluationsFromSavedLexiconReview,
  projectSavedLexiconReviewTargets,
  resolveSavedLexiconReviewScope,
  runLocalSavedLexiconReview,
  validateAndGroundSavedLexiconResponse,
  type SavedLexiconReviewTarget,
  type SavedLexiconSelectionMode,
} from '@/application/saved-lexicon-review';
import {
  applyBulkFieldDecisionsByKind,
  planSharedReviewCanonicalApplication,
  reconcileSharedReviewEvaluationsWithPrevious,
  setFieldProposalDecision,
  setSuitabilityDecision,
  SharedReviewAsyncEvaluationGuard,
  type SharedReviewBatchGroup,
} from '@/application/shared-terminology-review';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type {
  ReviewInboxPersistenceMode,
  ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type HumanFieldDecisionKind,
  type HumanSuitabilityDecision,
  type ReviewFieldKind,
  type ReviewObjective,
  type SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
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
import { useOptionalReviewInbox } from '@/features/review-inbox/ReviewInboxProvider';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

export interface SavedLexiconAiReviewPanelProps {
  readonly snapshot: LibrarySnapshot;
  readonly focusedConceptId: string | null;
  readonly selectedConceptIds: ReadonlySet<string>;
  readonly currentPageConceptIds: readonly string[];
  readonly filteredConceptIds: ReadonlySet<string>;
  readonly initialSelectionMode?: SavedLexiconSelectionMode;
  readonly disabled: boolean;
  readonly onInspectConcept: (conceptId: string) => void;
  readonly onReturnToRegister?: () => void;
  readonly onProposeCanonicalBatches: (
    batchGroups: readonly SharedReviewBatchGroup[],
  ) => Promise<void>;
}

const COUNT_PRESETS = [25, 50, 100, 200, 500] as const;

const FIELD_LABELS: Record<ReviewFieldKind, { en: string; tr: string }> = {
  'en-expression': { en: 'English (EN)', tr: 'İngilizce (EN)' },
  'tr-expression': { en: 'Turkish (TR)', tr: 'Türkçe (TR)' },
  abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
  'subject-field': { en: 'Subject Field', tr: 'Konu Alanı' },
  definition: { en: 'Definition', tr: 'Tanım' },
  relation: { en: 'Relation', tr: 'İlişki' },
  'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
};

const QUEUE_STATUS_LABELS: Record<string, { en: string; tr: string }> = {
  ready: { en: 'Ready', tr: 'Hazır' },
  queued: { en: 'Queued', tr: 'Sırada' },
  running: { en: 'Running', tr: 'Çalışıyor' },
  completed: { en: 'Completed', tr: 'Tamamlandı' },
  failed: { en: 'Failed', tr: 'Başarısız' },
  'partial-coverage': { en: 'Partial', tr: 'Kısmi' },
  'unknown-outcome': { en: 'Unknown', tr: 'Belirsiz' },
  cancelled: { en: 'Cancelled', tr: 'İptal' },
  outdated: { en: 'Outdated', tr: 'Güncel Değil' },
  committed: { en: 'Committed', tr: 'Kaydedildi' },
};

const HUMAN_DECISION_LABELS: Record<HumanFieldDecisionKind, { en: string; tr: string }> = {
  pending: { en: 'Pending', tr: 'Bekliyor' },
  accept: { en: 'Accepted', tr: 'Kabul' },
  edit: { en: 'Edited', tr: 'Düzenlendi' },
  'keep-original': { en: 'Keep Original', tr: 'Özgünü Koru' },
  reject: { en: 'Rejected', tr: 'Reddedildi' },
  exclude: { en: 'Excluded', tr: 'Hariç Tutuldu' },
  defer: { en: 'Deferred', tr: 'Ertelendi' },
};

const ABSTENTION_REASON_LABELS: Record<string, { en: string; tr: string }> = {
  unknown: { en: 'unknown', tr: 'bilinmiyor' },
  'insufficient-evidence': { en: 'insufficient evidence', tr: 'yetersiz kanıt' },
  'not-applicable': { en: 'not applicable', tr: 'uygulanamaz' },
  ambiguous: { en: 'ambiguous', tr: 'belirsiz' },
  'omitted-by-provider': { en: 'omitted by provider', tr: 'sağlayıcı atladı' },
};

function downloadJsonFile(filename: string, payload: unknown): void {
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

export function SavedLexiconAiReviewPanel({
  snapshot,
  focusedConceptId,
  selectedConceptIds,
  currentPageConceptIds,
  filteredConceptIds,
  initialSelectionMode,
  disabled,
  onInspectConcept,
  onReturnToRegister,
  onProposeCanonicalBatches,
}: SavedLexiconAiReviewPanelProps) {
  const { locale } = useUiLocale();
  const aiSession = useAiSession();
  const inbox = useOptionalReviewInbox();

  const [savedTargets, setSavedTargets] = useState<
    readonly SavedLexiconReviewTarget[]
  >([]);
  const [targetsLoading, setTargetsLoading] = useState(true);

  const [selectionMode, setSelectionMode] = useState<SavedLexiconSelectionMode>(
    () =>
      initialSelectionMode ??
      (selectedConceptIds.size > 0
        ? 'selected-ids'
        : filteredConceptIds.size > 0
          ? 'current-filter'
          : 'explicit-all'),
  );
  const [countLimit, setCountLimit] = useState<number>(100);
  const [useAllCount, setUseAllCount] = useState<boolean>(false);
  const [excludeAlreadyCovered, setExcludeAlreadyCovered] = useState<boolean>(true);
  const [objective, setObjective] = useState<ReviewObjective>('fill-missing');
  const [requestedFields, setRequestedFields] = useState<
    readonly ReviewFieldKind[]
  >(STANDARD_ENRICHMENT_FIELD_KINDS);
  const [deepReview, setDeepReview] = useState<boolean>(false);
  const [refinementInstruction, setRefinementInstruction] = useState<string>('');

  // Provider selection & exact pre-consent bounded packet plan
  const [providerId, setProviderId] = useState<DiscoverAiProviderId>('chatgpt-siwc');
  const [chatgptMode, setChatgptMode] = useState<'chatgpt-plan' | 'api-key'>(
    'chatgpt-plan',
  );
  const [consentedKey, setConsentedKey] = useState<string | null>(null);
  const [unknownRetryConsented, setUnknownRetryConsented] = useState<boolean>(false);
  const [activePlan, setActivePlan] = useState<DiscoverAiMultiPacketPlan | null>(null);
  const [planPreparing, setPlanPreparing] = useState<boolean>(false);
  const [showPacketInspector, setShowPacketInspector] = useState<boolean>(false);
  const [inspectedPacketIdx, setInspectedPacketIdx] = useState<number>(0);
  const [ledger, setLedger] = useState<AiReviewLedgerState | null>(null);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);

  // Manual offline packet exchange
  const [showManualExchange, setShowManualExchange] = useState<boolean>(false);
  const [manualResponseText, setManualResponseText] = useState<string>('');

  // Inbox filters (strictly orthogonal)
  const [inboxFilter, setInboxFilter] = useState<SharedReviewInboxFilter>({
    sourceKind: 'all',
    queueBucket: 'all',
    missingField: 'all',
    flagFilter: 'all',
    onlyConflicts: false,
    onlyPartialCoverage: false,
    onlyPendingDecisions: false,
    onlyUnappliedApproved: false,
    query: '',
  });
  const [inboxPage, setInboxPage] = useState<number>(0);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(null);
  const [editingDraftValue, setEditingDraftValue] = useState<string>('');
  const [showDiffPreview, setShowDiffPreview] = useState<boolean>(false);

  const controllerRef = useRef<DiscoverAiPlanExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DiscoverAiPlanExecutionController();
  }
  const evalGuardRef = useRef<SharedReviewAsyncEvaluationGuard | null>(null);
  if (!evalGuardRef.current) {
    evalGuardRef.current = new SharedReviewAsyncEvaluationGuard();
  }
  const projectionSeqRef = useRef(0);
  const planRefreshSeqRef = useRef(0);
  const activeTargetsByConceptIdRef = useRef<
    ReadonlyMap<string, SavedLexiconReviewTarget>
  >(new Map());
  const activeReviewGroupsRef = useRef<readonly ReviewGroup[]>([]);

  useEffect(() => {
    const controller = controllerRef.current;
    controller?.activate();
    return () => {
      controller?.dispose();
      evalGuardRef.current?.invalidate();
      planRefreshSeqRef.current += 1;
      projectionSeqRef.current += 1;
    };
  }, []);

  // Sync selectionMode when user clicks "Review Selected with AI" from ConceptRegister
  useEffect(() => {
    if (initialSelectionMode) {
      setSelectionMode(initialSelectionMode);
    }
  }, [initialSelectionMode]);

  // Project saved Lexicon targets & hydrate opt-in local review store on snapshot change
  useEffect(() => {
    const seq = ++projectionSeqRef.current;
    setTargetsLoading(true);
    void projectSavedLexiconReviewTargets(snapshot).then(async (projected) => {
      if (seq !== projectionSeqRef.current) return;
      setSavedTargets(projected);
      setTargetsLoading(false);
      if (inbox) {
        await inbox.hydrateForSnapshot({
          snapshot,
          savedTargets: projected,
        });
      }
    });
  }, [snapshot, inbox]);

  const evaluations = useMemo(
    () => inbox?.evaluations ?? [],
    [inbox?.evaluations],
  );
  const receipts = useMemo(() => inbox?.receipts ?? [], [inbox?.receipts]);

  const coveredSignatures = useMemo(
    () =>
      buildCoverageIndexFromInbox({
        evaluations,
        receipts,
        currentSavedTargets: savedTargets,
        activeLibraryGeneration: snapshot.libraryGeneration,
      }),
    [evaluations, receipts, savedTargets, snapshot.libraryGeneration],
  );

  const scopeSnapshot = useMemo(
    () =>
      resolveSavedLexiconReviewScope({
        allTargets: savedTargets,
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
        selectionMode,
        singleConceptId: focusedConceptId,
        selectedConceptIds,
        currentPageConceptIds,
        filteredConceptIds,
        reviewObjective: objective,
        requestedFields,
        excludeAlreadyCovered,
        coveredSignatureKeys: coveredSignatures,
        countLimit: useAllCount ? undefined : countLimit,
      }),
    [
      savedTargets,
      snapshot.libraryGeneration,
      snapshot.libraryRevision,
      selectionMode,
      focusedConceptId,
      selectedConceptIds,
      currentPageConceptIds,
      filteredConceptIds,
      objective,
      requestedFields,
      excludeAlreadyCovered,
      coveredSignatures,
      useAllCount,
      countLimit,
    ],
  );

  // Map active queue packet statuses to target IDs
  const activeQueueStatusByTargetId = useMemo(() => {
    const map = new Map<string, ReviewInboxQueueStatus>();
    if (!ledger) return map;
    for (const pkt of ledger.plan.packets) {
      const mappedStatus: ReviewInboxQueueStatus =
        pkt.status === 'pending'
          ? 'queued'
          : pkt.status === 'running'
            ? 'running'
            : pkt.status === 'completed'
              ? 'completed'
              : pkt.status === 'failed'
                ? 'failed'
                : pkt.status === 'unknown'
                  ? 'unknown'
                  : 'cancelled';
      for (const cg of pkt.packet.candidateGroups) {
        map.set(cg.groupKey, mappedStatus);
      }
    }
    return map;
  }, [ledger]);

  const inboxProjection = useMemo(
    () =>
      projectSharedReviewInbox({
        savedTargets,
        evaluations,
        receipts,
        activeQueueStatusByTargetId,
        activeLibraryGeneration: snapshot.libraryGeneration,
        activeObjective: objective,
      }),
    [
      savedTargets,
      evaluations,
      receipts,
      activeQueueStatusByTargetId,
      snapshot.libraryGeneration,
      objective,
    ],
  );

  const filteredInboxItems = useMemo(
    () => filterSharedReviewInboxItems(inboxProjection.items, inboxFilter),
    [inboxProjection.items, inboxFilter],
  );

  const INBOX_PAGE_SIZE = 20;
  const totalInboxPages = Math.max(
    1,
    Math.ceil(filteredInboxItems.length / INBOX_PAGE_SIZE),
  );
  const safeInboxPage = Math.min(inboxPage, totalInboxPages - 1);
  const visibleInboxItems = filteredInboxItems.slice(
    safeInboxPage * INBOX_PAGE_SIZE,
    (safeInboxPage + 1) * INBOX_PAGE_SIZE,
  );

  const savedOnlyEvaluations = useMemo(
    () =>
      evaluations.filter(
        (ev) =>
          ev.identity.sourceKind === 'saved-lexicon' &&
          ev.identity.libraryGeneration === snapshot.libraryGeneration &&
          ev.canonicalApplicationStatus !== 'committed',
      ),
    [evaluations, snapshot.libraryGeneration],
  );

  const canonicalPlan = useMemo(
    () =>
      planSharedReviewCanonicalApplication({
        evaluations: savedOnlyEvaluations,
        snapshot,
      }),
    [savedOnlyEvaluations, snapshot],
  );

  const ledgerSummary = useMemo(
    () => (ledger ? summarizeAiReviewLedger(ledger) : null),
    [ledger],
  );

  // Provider readiness check (honest — never fakes connection or silent paid fallback)
  const providerCapability = useMemo(() => {
    if (providerId === 'manual-packet') {
      return {
        ready: true,
        modelId: 'manual-packet',
        endpoint: '',
        label: locale === 'tr' ? 'Manuel Paket Dışa/İçe Aktarım (Çevrimdışı)' : 'Manual Packet Export/Import (Offline)',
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
          : locale === 'tr'
            ? 'ChatGPT Plan (Bağlı değil — Ayarlar > AI Kontrol Merkezi)'
            : 'ChatGPT Plan (Not connected — Settings > AI Control Center)',
        reason: connected
          ? ''
          : locale === 'tr'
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
          (locale === 'tr'
            ? 'Sağlayıcı yapılandırılmadı. Yerel eksik alan kontrolünü veya Manuel Paket akışını kullanabilirsiniz.'
            : 'Provider not configured. Use Local Missing-Field Check or Manual Packet Exchange.'),
    };
  }, [
    providerId,
    chatgptMode,
    aiSession.localChatgptPlanReady,
    aiSession.localChatgptSelectedModelId,
    aiSession.providerStatus,
    locale,
  ]);

  const effectiveConnectionMode: 'chatgpt-plan' | 'api-key' | 'local-only' =
    providerId === 'chatgpt-siwc'
      ? chatgptMode
      : providerId === 'manual-packet'
        ? 'local-only'
        : 'api-key';

  const orderedSelectedTargetIds = useMemo(
    () => scopeSnapshot.selectedTargets.map((t) => t.conceptId),
    [scopeSnapshot.selectedTargets],
  );

  const selectedTargetsFingerprint = useMemo(
    () =>
      scopeSnapshot.selectedTargets
        .map((t) => `${t.conceptId}@${t.conceptRevision}:${t.relevantContentDigest}`)
        .join('|'),
    [scopeSnapshot.selectedTargets],
  );

  const requestedFieldsKey = useMemo(
    () => [...requestedFields].sort().join(','),
    [requestedFields],
  );

  const liveScopeKey = useMemo(() => {
    if (providerId === 'chatgpt-siwc' && chatgptMode === 'chatgpt-plan') {
      return `chatgpt-plan:${aiSession.localChatgptAccountRef ?? 'no-account'}:${aiSession.localChatgptCredentialEpoch ?? 0}`;
    }
    return `${providerId}:${effectiveConnectionMode}:${aiSession.sessionEpoch}`;
  }, [
    providerId,
    chatgptMode,
    effectiveConnectionMode,
    aiSession.localChatgptAccountRef,
    aiSession.localChatgptCredentialEpoch,
    aiSession.sessionEpoch,
  ]);

  // G02-F02: Continuously current live execution identity ref (never a frozen closure!)
  const liveRunId = `saved-lexicon:${snapshot.libraryGeneration}:rev-${snapshot.libraryRevision}`;
  const liveSyntheticRun: ExtractionRun = useMemo(
    () => ({
      id: liveRunId,
      text: '',
      algorithmVersion: 'saved-lexicon-review-v1',
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      occurrences: [],
    }),
    [liveRunId, snapshot.libraryGeneration, snapshot.libraryRevision],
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
  };

  // G02-F01: Prepare the exact bounded packet plan BEFORE requesting consent,
  // and abort any in-flight execution when relevant inputs change.
  const refreshPreparedPacketPlan = useCallback(async () => {
    const seq = ++planRefreshSeqRef.current;
    controllerRef.current?.invalidateAndAbort();
    evalGuardRef.current?.invalidate();
    setIsExecuting(false);
    setConsentedKey(null);
    setUnknownRetryConsented(false);

    if (scopeSnapshot.selectedTargets.length === 0) {
      activeTargetsByConceptIdRef.current = new Map();
      activeReviewGroupsRef.current = [];
      setActivePlan(null);
      setLedger(null);
      setInspectedPacketIdx(0);
      setPlanPreparing(false);
      return null;
    }

    setPlanPreparing(true);
    try {
      const built = await buildSavedLexiconAiReviewPacketPlan({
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
      if (seq !== planRefreshSeqRef.current) {
        return null;
      }
      activeTargetsByConceptIdRef.current = built.targetsByConceptId;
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
      setReviewError(
        err instanceof Error
          ? err.message
          : 'Unable to prepare bounded Saved Lexicon outbound packet plan.',
      );
      return null;
    } finally {
      if (seq === planRefreshSeqRef.current) {
        setPlanPreparing(false);
      }
    }
  }, [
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

  // Abort in-flight execution & invalidate consent on session/account/disconnect changes
  useEffect(() => {
    controllerRef.current?.invalidateAndAbort();
    evalGuardRef.current?.invalidate();
    setIsExecuting(false);
    setConsentedKey(null);
    setUnknownRetryConsented(false);
  }, [
    aiSession.sessionEpoch,
    aiSession.localChatgptAccountRef,
    aiSession.localChatgptCredentialEpoch,
    providerCapability.ready,
  ]);

  // G02-F01: Shared exact outbound consent binding matching Discover's consent architecture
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
      sourceKind: 'saved-lexicon',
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
      sourceFingerprint: `${activePlan.runId}:${activePlan.sourceTextDigest}`,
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
    snapshot.libraryGeneration,
    snapshot.libraryRevision,
  ]);

  const activeConsentKey = useMemo(() => {
    if (!activeConsentContext) return null;
    return computeAiReviewConsentKey(activeConsentContext);
  }, [activeConsentContext]);

  const userConsented =
    activeConsentKey !== null && consentedKey === activeConsentKey;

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
  const inspectedPacketItem =
    activePlan?.packets[safeInspectedPacketIdx] ?? null;

  const handleRunLocalDeterministicCheck = useCallback(async () => {
    if (scopeSnapshot.selectedTargets.length === 0) {
      setReviewError(
        locale === 'tr'
          ? 'İncelenecek uygun kayıtlı kavram seçili değil.'
          : 'No eligible saved concepts are selected for review.',
      );
      return;
    }
    setReviewError(null);
    setReviewNotice(null);
    const evalToken = evalGuardRef.current!.begin();
    const capturedGen = snapshot.libraryGeneration;
    const capturedRev = snapshot.libraryRevision;
    const capturedObjective = objective;
    const built = await runLocalSavedLexiconReview({
      targets: scopeSnapshot.selectedTargets,
      snapshot,
      objective,
      requestedFields,
    });
    if (
      !evalGuardRef.current?.isCurrent(evalToken) ||
      liveIdentityRef.current.snapshot.libraryGeneration !== capturedGen ||
      liveIdentityRef.current.snapshot.libraryRevision !== capturedRev ||
      liveIdentityRef.current.reviewObjective !== capturedObjective
    ) {
      return;
    }
    const reconciled = reconcileSharedReviewEvaluationsWithPrevious(
      evaluations,
      built,
      {
        currentLibraryGeneration: capturedGen,
        currentLibraryRevision: capturedRev,
        currentObjective: objective,
      },
    );
    if (inbox) {
      await inbox.upsertEvaluations({
        evaluations: reconciled,
        queueStatus: 'completed',
      });
    }
    setReviewNotice(
      locale === 'tr'
        ? `${reconciled.length} kayıtlı kavram için yerel deterministik eksik alan analizi tamamlandı (0 ağ isteği).`
        : `Completed local deterministic missing-field check for ${reconciled.length} saved concept(s) (0 network requests).`,
    );
  }, [
    scopeSnapshot.selectedTargets,
    snapshot,
    objective,
    requestedFields,
    evaluations,
    inbox,
    locale,
  ]);

  const executeProviderQueue = useCallback(
    async (
      mode:
        | 'start-or-resume'
        | 'continue-remaining'
        | 'retry-failed'
        | 'retry-unknown-consented',
    ) => {
      if (!providerCapability.ready || !providerCapability.endpoint) {
        setReviewError(providerCapability.reason || 'Selected provider is not ready.');
        return;
      }

      // G02-F01: Validate exact pre-consent binding to the ALREADY prepared packet plan.
      // NEVER silently rebuild or replace an authorized payload immediately before dispatch.
      const consentCheck = validateAiReviewConsentForDispatch({
        consentedKey,
        activePlan,
        context: activeConsentContext,
      });
      if (!consentCheck.valid || !activePlan) {
        setReviewError(
          consentCheck.reason ??
            (locale === 'tr'
              ? 'Göndermeden önce hazırlanan tam paket planını inceleyip açık onayı işaretleyin.'
              : 'Inspect the prepared exact packet plan and check explicit outbound consent before sending.'),
        );
        return;
      }

      if (mode === 'retry-unknown-consented' && !unknownRetryConsented) {
        setReviewError(
          locale === 'tr'
            ? 'Belirsiz (unknown) paketleri yeniden göndermek için olası tekrar kota tüketimi onayını işaretleyin.'
            : 'Confirm possible repeated allowance consumption before retrying uncertain (unknown) packets.',
        );
        return;
      }

      const planToRun = activePlan;
      const liveNow = liveIdentityRef.current;
      if (
        !isDiscoverAiPacketPlanFresh({
          plan: planToRun,
          run: liveNow.run,
          snapshot: liveNow.snapshot,
          providerId: liveNow.providerId,
          connectionMode: liveNow.connectionMode,
          modelId: liveNow.modelId,
          refinementInstruction: liveNow.refinementInstruction,
          reviewObjective: liveNow.reviewObjective,
          deepReview: liveNow.deepReview,
          totalEligibleGroups: liveNow.groups.length,
          expectedOrderedTargetIds: liveNow.orderedTargetIds,
        })
      ) {
        await refreshPreparedPacketPlan();
        setReviewError(
          locale === 'tr'
            ? 'Sözlük, seçim, hedef veya sağlayıcı durumu değişti. Güncel paket planını yeniden inceleyip onaylayın.'
            : 'Lexicon, selection, objective, or provider state changed since the plan was prepared. Re-inspect and re-authorize the updated packet plan.',
        );
        return;
      }

      setReviewError(null);
      setReviewNotice(null);

      // Preserve existing completed packets on resume/retry for the same authorized planDigest
      const initialLedger =
        ledger && ledger.plan.planDigest === planToRun.planDigest
          ? ledger
          : createInitialAiReviewLedger(planToRun);

      const capturedScopeKey = liveNow.scopeKey;
      const capturedSessionEpoch = liveNow.sessionEpoch;
      const capturedPlanDigest = planToRun.planDigest;
      const capturedGen = snapshot.libraryGeneration;
      const capturedRev = snapshot.libraryRevision;
      const capturedOrderedIds = [...orderedSelectedTargetIds];
      const targetsByConceptId = activeTargetsByConceptIdRef.current;
      const evalToken = evalGuardRef.current!.begin();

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
          !cur.orderedTargetIds ||
          cur.orderedTargetIds.length !== capturedOrderedIds.length ||
          cur.orderedTargetIds.some((id, idx) => id !== capturedOrderedIds[idx])
        ) {
          return false;
        }
        return isDiscoverAiPacketPlanFresh({
          plan: planToRun,
          run: cur.run,
          snapshot: cur.snapshot,
          providerId: cur.providerId,
          connectionMode: cur.connectionMode,
          modelId: cur.modelId,
          refinementInstruction: cur.refinementInstruction,
          reviewObjective: cur.reviewObjective,
          deepReview: cur.deepReview,
          totalEligibleGroups: cur.groups.length,
          maxGroupsPerPacket:
            cur.maxGroupsPerPacket ?? planToRun.effectiveMaxGroupsPerPacket,
          expectedOrderedTargetIds: cur.orderedTargetIds,
        });
      };

      setIsExecuting(true);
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
          onLedgerUpdate: (next) => {
            if (isStillLiveForPublication()) {
              setLedger(next);
            }
          },
          onErrorMessage: (msg) => {
            if (isStillLiveForPublication()) {
              setReviewError(msg);
            }
          },
        });

        if (mode === 'retry-unknown-consented') {
          setUnknownRetryConsented(false);
        }

        if (
          outcome.status === 'stale-discarded' ||
          !isStillLiveForPublication()
        ) {
          setReviewError(
            locale === 'tr'
              ? 'İstek sürerken sözlük, seçim, hesap veya sağlayıcı durumu değişti. Eski yanıt güvenli biçimde yoksayıldı.'
              : 'Lexicon, selection, account, or provider state changed while the request was in flight. Stale output was safely discarded.',
          );
          return;
        }

        setLedger(outcome.ledger);

        // Ground completed packets into SharedReviewTargetEvaluations, checking freshness after each async step
        const allEvaluations: SharedReviewTargetEvaluation[] = [];
        for (const pkt of outcome.ledger.plan.packets) {
          if (pkt.status !== 'completed' || !pkt.evaluated) continue;
          const recs = pkt.evaluated.groundedGroups.map((g) => g.recommendation);
          const pktTargets = pkt.packet.candidateGroups
            .map((cg) => targetsByConceptId.get(cg.groupKey))
            .filter((t): t is SavedLexiconReviewTarget => Boolean(t));
          const built = await buildSharedReviewEvaluationsFromSavedLexiconReview({
            recommendations: recs,
            targets: pktTargets,
            snapshot,
            objective,
            requestedFields,
            deepReview,
            providerId,
            modelId: planToRun.modelId,
          });
          if (!isStillLiveForPublication()) {
            setReviewError(
              locale === 'tr'
                ? 'Yanıt değerlendirilirken bağlam değişti; eski sonuç Gelen Kutusuna yayınlanmadı.'
                : 'Context changed while grounding responses; obsolete results were discarded before Inbox publication.',
            );
            return;
          }
          allEvaluations.push(...built);
        }

        // Final freshness check immediately before Inbox publication & persistence
        if (
          !isStillLiveForPublication() ||
          planToRun.planDigest !== capturedPlanDigest
        ) {
          return;
        }

        if (allEvaluations.length > 0 && inbox) {
          const reconciled = reconcileSharedReviewEvaluationsWithPrevious(
            evaluations,
            allEvaluations,
            {
              currentLibraryGeneration: capturedGen,
              currentLibraryRevision: capturedRev,
              currentObjective: objective,
            },
          );
          await inbox.upsertEvaluations({
            evaluations: reconciled,
            queueStatus: 'completed',
          });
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
        setReviewNotice(
          locale === 'tr'
            ? `Sıra tamamlandı: ${completedCount}/${totalCount} paket tamamlandı, ${failedCount} başarısız, ${unknownCount} belirsiz.`
            : `Queue finished: ${completedCount}/${totalCount} packet(s) completed, ${failedCount} failed, ${unknownCount} unknown.`,
        );
      } catch (err) {
        if (isStillLiveForPublication()) {
          setReviewError(
            err instanceof Error ? err.message : 'Unexpected review queue error.',
          );
        }
      } finally {
        if (evalGuardRef.current?.isCurrent(evalToken)) {
          setIsExecuting(false);
        }
      }
    },
    [
      providerCapability,
      consentedKey,
      activePlan,
      activeConsentContext,
      unknownRetryConsented,
      ledger,
      snapshot,
      orderedSelectedTargetIds,
      aiSession,
      providerId,
      chatgptMode,
      objective,
      deepReview,
      requestedFields,
      evaluations,
      refreshPreparedPacketPlan,
      inbox,
      locale,
    ],
  );

  const handleImportManualResponse = useCallback(async () => {
    if (!activePlan || activePlan.packets.length === 0) {
      setReviewError(
        locale === 'tr'
          ? 'Önce manuel paket dışa aktarın.'
          : 'Export a manual packet first before importing a structured response.',
      );
      return;
    }
    const targetsByConceptId = new Map(
      scopeSnapshot.selectedTargets.map((t) => [t.conceptId, t]),
    );
    const expectedPacket = activePlan.packets[0]!.packet;
    const grounded = validateAndGroundSavedLexiconResponse({
      rawJsonText: manualResponseText,
      expectedPacket,
      targetsByConceptId,
      snapshot,
    });
    if (!grounded.ok) {
      setReviewError(grounded.errorMessage);
      return;
    }
    const pktTargets = expectedPacket.candidateGroups
      .map((cg) => targetsByConceptId.get(cg.groupKey))
      .filter((t): t is SavedLexiconReviewTarget => Boolean(t));
    const built = await buildSharedReviewEvaluationsFromSavedLexiconReview({
      recommendations: grounded.recommendations,
      targets: pktTargets,
      snapshot,
      objective,
      requestedFields,
      deepReview,
      providerId: grounded.providerId,
      modelId: grounded.modelId,
    });
    if (inbox) {
      await inbox.upsertEvaluations({
        evaluations: built,
        queueStatus: 'completed',
      });
    }
    setManualResponseText('');
    setReviewError(null);
    setReviewNotice(
      locale === 'tr'
        ? `Manuel yanıt doğrulandı ve ${built.length} kavram Gelen Kutusuna aktarıldı${grounded.rejectedUnknownTargetIds.length > 0 ? ` (${grounded.rejectedUnknownTargetIds.length} bilinmeyen kimlik reddedildi)` : ''}.`
        : `Validated manual response for ${built.length} concept(s)${grounded.rejectedUnknownTargetIds.length > 0 ? ` (${grounded.rejectedUnknownTargetIds.length} unknown target ID(s) rejected)` : ''}.`,
    );
  }, [
    activePlan,
    scopeSnapshot.selectedTargets,
    manualResponseText,
    snapshot,
    objective,
    requestedFields,
    deepReview,
    inbox,
    locale,
  ]);

  const handleFieldDecision = useCallback(
    async (
      ev: SharedReviewTargetEvaluation,
      proposalId: string,
      decision: HumanFieldDecisionKind,
      editedValue?: string,
    ) => {
      if (!inbox) return;
      await inbox.updateEvaluation({
        sourceKind: ev.identity.sourceKind,
        targetId: ev.identity.targetId,
        updater: (current) =>
          setFieldProposalDecision(current, proposalId, decision, editedValue),
      });
    },
    [inbox],
  );

  const handleSuitabilityDecision = useCallback(
    async (
      ev: SharedReviewTargetEvaluation,
      decision: HumanSuitabilityDecision,
    ) => {
      if (!inbox) return;
      await inbox.updateEvaluation({
        sourceKind: ev.identity.sourceKind,
        targetId: ev.identity.targetId,
        updater: (current) => setSuitabilityDecision(current, decision),
      });
    },
    [inbox],
  );

  const handleBulkFieldAccept = useCallback(
    async (fieldKind: ReviewFieldKind) => {
      if (!inbox) return;
      const updated = applyBulkFieldDecisionsByKind({
        evaluations: savedOnlyEvaluations,
        fieldKind,
        decision: 'accept',
        excludeConflicts: true,
      });
      await inbox.upsertEvaluations({
        evaluations: updated,
        queueStatus: 'completed',
      });
    },
    [inbox, savedOnlyEvaluations],
  );

  const toggleRequestedField = (fieldKind: ReviewFieldKind) => {
    setRequestedFields((prev) =>
      prev.includes(fieldKind)
        ? prev.filter((f) => f !== fieldKind)
        : [...prev, fieldKind],
    );
  };

  const handleApplyApprovedChanges = useCallback(async () => {
    if (canonicalPlan.batchGroups.length === 0) {
      setReviewError(
        locale === 'tr'
          ? 'Uygulanacak onaylı alan önerisi yok.'
          : 'No approved field proposals are ready to apply.',
      );
      return;
    }
    setReviewError(null);
    await onProposeCanonicalBatches(canonicalPlan.batchGroups);
  }, [canonicalPlan.batchGroups, onProposeCanonicalBatches, locale]);

  return (
    <div
      className="stack-md"
      data-testid="saved-lexicon-ai-review-panel"
    >
      {/* Header & Disclosure */}
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <h2>
            {locale === 'tr'
              ? 'Kayıtlı Sözlük AI İnceleme ve Paylaşımlı Gelen Kutusu'
              : 'Saved Lexicon AI Review & Shared Review Inbox'}
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            {locale === 'tr'
              ? 'Kaynak belge gerekmeden kayıtlı kavramları alan bazında inceleyin. Mevcut değerler ve kullanıcı onaylı ifadeler korunur; tüm yazmalar onay penceresinden geçer.'
              : 'Review saved Lexicon concepts field-by-field without requiring an original Discover document. Existing values and protected assertions stay intact; all canonical commits require explicit approval.'}
          </p>
        </div>
        <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
          {onReturnToRegister && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="saved-review-return-register-btn"
              onClick={onReturnToRegister}
            >
              {locale === 'tr'
                ? '← Kavram Kayıt Defterine Dön'
                : '← Return to Concept Register'}
            </button>
          )}
          <span className="tag" data-testid="saved-review-eligible-badge">
            {targetsLoading
              ? locale === 'tr'
                ? 'Yükleniyor...'
                : 'Loading...'
              : locale === 'tr'
                ? `${scopeSnapshot.selectedTargets.length} seçili / ${scopeSnapshot.totalEligibleCount} uygun`
                : `${scopeSnapshot.selectedTargets.length} selected / ${scopeSnapshot.totalEligibleCount} eligible`}
          </span>
          {scopeSnapshot.skippedCoveredCount > 0 && (
            <span className="tag tag-green" data-testid="saved-review-skipped-covered-badge">
              {locale === 'tr'
                ? `${scopeSnapshot.skippedCoveredCount} önceden kapsanan hariç`
                : `${scopeSnapshot.skippedCoveredCount} already covered excluded`}
            </span>
          )}
        </div>
      </div>

      {reviewError && (
        <div className="banner banner-error" role="alert" data-testid="saved-review-error">
          {reviewError}
        </div>
      )}
      {reviewNotice && (
        <div className="banner banner-success" role="status" data-testid="saved-review-notice">
          {reviewNotice}
        </div>
      )}
      {inbox?.storeError && (
        <div className="banner banner-error" role="alert">
          {inbox.storeError}
        </div>
      )}
      {inbox?.storeNotice && (
        <div className="banner banner-info" role="status" data-testid="review-store-notice">
          {locale === 'tr'
            ? inbox.storeNotice.includes('RAM-only')
              ? 'İnceleme saklama modu RAM-yalnızca olarak ayarlandı. Yerel makbuzlar ve bekleyen öneriler temizlendi.'
              : inbox.storeNotice.includes('Receipts-Only')
                ? 'İsteğe bağlı Yalnızca Makbuzlar modu etkinleştirildi. Yalnızca kapsam/kayıt makbuzları yerel olarak saklanır; bekleyen öneri metni saklanmaz.'
                : inbox.storeNotice.includes('Next-Day Continuation')
                  ? 'İsteğe bağlı Ertesi Gün Devam modu etkinleştirildi. Yalnızca Kayıtlı Sözlük makbuzları ve temizlenmiş bekleyen öneriler yerel olarak saklanır.'
                  : inbox.storeNotice.includes('retained pending proposals')
                    ? 'Yerel inceleme deposundaki bekleyen öneriler temizlendi. Kapsam makbuzları korundu.'
                    : inbox.storeNotice.includes('coverage receipts')
                      ? 'Yerel inceleme deposundaki kapsam makbuzları temizlendi.'
                      : inbox.storeNotice.includes('all in-memory')
                        ? 'Bellekteki ve yerel depodaki tüm Gelen Kutusu verileri temizlendi.'
                        : inbox.storeNotice
            : inbox.storeNotice}
        </div>
      )}

      {/* Section A: Scope, Count & Objective Controls */}
      <section className="collapsible-drawer stack-sm" aria-label="Review Scope and Objective">
        <div className="toolbar" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div className="field">
            <label htmlFor="saved-review-scope-mode">
              {locale === 'tr' ? 'Kapsam' : 'Selection Scope'}
            </label>
            <select
              id="saved-review-scope-mode"
              data-testid="saved-review-scope-select"
              className="select"
              value={selectionMode}
              onChange={(e) =>
                setSelectionMode(e.target.value as SavedLexiconSelectionMode)
              }
            >
              <option value="selected-ids">
                {locale === 'tr'
                  ? `Çoklu Seçim (${selectedConceptIds.size})`
                  : `Selected Concepts (${selectedConceptIds.size})`}
              </option>
              <option value="current-page">
                {locale === 'tr'
                  ? `Geçerli Sayfa (${currentPageConceptIds.length})`
                  : `Current Page (${currentPageConceptIds.length})`}
              </option>
              <option value="current-filter">
                {locale === 'tr'
                  ? `Geçerli Filtre (${filteredConceptIds.size})`
                  : `Current Filter (${filteredConceptIds.size})`}
              </option>
              <option value="explicit-all">
                {locale === 'tr'
                  ? `Tüm Uygun Sözlük (${savedTargets.length})`
                  : `Entire Eligible Lexicon (${savedTargets.length})`}
              </option>
              <option value="single" disabled={!focusedConceptId}>
                {locale === 'tr'
                  ? 'Odaklanan Tek Kavram'
                  : 'Single Focused Concept'}
              </option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="saved-review-objective">
              {locale === 'tr' ? 'İnceleme Hedefi' : 'Review Objective'}
            </label>
            <select
              id="saved-review-objective"
              data-testid="saved-review-objective-select"
              className="select"
              value={objective}
              onChange={(e) => setObjective(e.target.value as ReviewObjective)}
            >
              <option value="fill-missing">
                {locale === 'tr'
                  ? 'Eksik Alanları Doldur (Varsayılan)'
                  : 'Fill Missing Fields (Default)'}
              </option>
              <option value="audit-existing">
                {locale === 'tr'
                  ? 'Mevcut Alanları Denetle'
                  : 'Audit Existing Fields'}
              </option>
              <option value="comprehensive">
                {locale === 'tr'
                  ? 'Kapsamlı İnceleme'
                  : 'Comprehensive Review'}
              </option>
              <option value="assessment-only">
                {locale === 'tr'
                  ? 'Yalnızca Uygunluk Değerlendirmesi'
                  : 'Assessment Only'}
              </option>
            </select>
          </div>

          <div className="field" style={{ minWidth: '180px' }}>
            <label htmlFor="saved-review-count-input">
              {locale === 'tr' ? 'Adet Limiti' : 'Exact Count Limit'}
            </label>
            <div className="row-inline" style={{ gap: '0.35rem' }}>
              <input
                id="saved-review-count-input"
                data-testid="saved-review-count-input"
                type="number"
                min={1}
                max={Math.max(1, scopeSnapshot.totalEligibleCount)}
                className="input"
                style={{ width: '90px' }}
                disabled={useAllCount}
                value={useAllCount ? scopeSnapshot.totalEligibleCount : countLimit}
                onChange={(e) => {
                  setUseAllCount(false);
                  setCountLimit(Math.max(1, Number(e.target.value) || 1));
                }}
              />
              <input
                type="range"
                aria-label={locale === 'tr' ? 'Adet kaydırıcısı' : 'Count slider'}
                min={1}
                max={Math.max(1, scopeSnapshot.totalEligibleCount)}
                disabled={useAllCount || scopeSnapshot.totalEligibleCount <= 1}
                value={
                  useAllCount
                    ? scopeSnapshot.totalEligibleCount
                    : Math.min(countLimit, Math.max(1, scopeSnapshot.totalEligibleCount))
                }
                onChange={(e) => {
                  setUseAllCount(false);
                  setCountLimit(Math.max(1, Number(e.target.value) || 1));
                }}
              />
            </div>
          </div>

          <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
            {COUNT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="btn btn-sm"
                data-testid={`saved-review-preset-${preset}`}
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
              data-testid="saved-review-preset-all"
              aria-pressed={useAllCount}
              onClick={() => setUseAllCount(true)}
            >
              {locale === 'tr' ? 'Tümü' : 'All'}
            </button>
          </div>
        </div>

        {/* Requested fields + Exclude already covered + Deep Review */}
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          {objective !== 'assessment-only' && (
            <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="small muted">
                {locale === 'tr' ? 'Alanlar:' : 'Fields:'}
              </span>
              {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
                <label key={fk} className="row-inline small" style={{ gap: '0.25rem' }}>
                  <input
                    type="checkbox"
                    checked={requestedFields.includes(fk)}
                    onChange={() => toggleRequestedField(fk)}
                  />
                  {FIELD_LABELS[fk][locale]}
                </label>
              ))}
            </div>
          )}

          <label className="row-inline small" style={{ gap: '0.3rem' }}>
            <input
              type="checkbox"
              data-testid="saved-review-exclude-covered-checkbox"
              checked={excludeAlreadyCovered}
              onChange={(e) => setExcludeAlreadyCovered(e.target.checked)}
            />
            {locale === 'tr'
              ? 'Bu hedef için zaten kapsananları hariç tut'
              : 'Exclude already covered for this objective'}
          </label>

          <label className="row-inline small" style={{ gap: '0.3rem' }}>
            <input
              type="checkbox"
              checked={deepReview}
              onChange={(e) => setDeepReview(e.target.checked)}
            />
            {locale === 'tr' ? 'Derin İnceleme' : 'Deep Review'}
          </label>
        </div>

        <div className="field">
          <label htmlFor="saved-review-instruction" className="small">
            {locale === 'tr'
              ? 'İsteğe bağlı alan/kapsam yönergesi (isteğe dahil edilir)'
              : 'Optional domain instruction (included in outbound request)'}
          </label>
          <input
            id="saved-review-instruction"
            type="text"
            className="input"
            maxLength={320}
            value={refinementInstruction}
            onChange={(e) => setRefinementInstruction(e.target.value)}
            placeholder={
              locale === 'tr'
                ? 'Örn: Periodontoloji ve oral immünoloji terim standartlarını kullan.'
                : 'e.g., Prefer standard clinical periodontology terminology; abstain when uncertain.'
            }
          />
        </div>
      </section>

      {/* Section B: Local Deterministic Pre-Analysis & Bounded Provider Queue */}
      <section className="collapsible-drawer stack-sm" aria-label="Execution Controls">
        <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              data-testid="saved-review-run-local-btn"
              disabled={disabled || isExecuting || scopeSnapshot.selectedTargets.length === 0}
              onClick={() => void handleRunLocalDeterministicCheck()}
            >
              {locale === 'tr'
                ? `Yerel Eksik Alan Kontrolü (${scopeSnapshot.selectedTargets.length} terim · 0 Ağ)`
                : `Run Local Missing-Field Check (${scopeSnapshot.selectedTargets.length} terms · 0 Network)`}
            </button>

            <select
              aria-label={locale === 'tr' ? 'AI Sağlayıcı' : 'AI Provider'}
              data-testid="saved-review-provider-select"
              className="select"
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
                {locale === 'tr' ? 'Manuel Paket (Çevrimdışı)' : 'Manual Packet (Offline)'}
              </option>
            </select>

            <button
              type="button"
              className="btn btn-sm btn-subtle"
              onClick={() => setShowManualExchange((v) => !v)}
            >
              {locale === 'tr' ? 'Manuel Paket Dışa/İçe Aktar' : 'Manual Packet Exchange'}
            </button>
          </div>

          <span className="small muted" data-testid="saved-review-provider-status">
            {providerCapability.label}
          </span>
        </div>

        {!providerCapability.ready && providerCapability.reason && (
          <p className="small" style={{ color: 'var(--d-warning)', margin: 0 }}>
            {providerCapability.reason}
          </p>
        )}

        {providerId !== 'manual-packet' && (
          <div className="stack-xs">
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <label className="row-inline small" style={{ gap: '0.35rem' }}>
                <input
                  type="checkbox"
                  data-testid="saved-review-consent-checkbox"
                  disabled={planPreparing || !activePlan || activePlan.packets.length === 0}
                  checked={userConsented}
                  onChange={(e) => setUserConsented(e.target.checked)}
                />
                {planPreparing
                  ? locale === 'tr'
                    ? 'Gönderim paketi planı hazırlanıyor...'
                    : 'Preparing exact outbound packet plan...'
                  : activePlan
                    ? locale === 'tr'
                      ? `Açık Onay: ${activePlan.totalEligibleGroups} kayıtlı kavram özetini (${activePlan.packets.length} paket · ${(activePlan.totalByteLength / 1024).toFixed(1)} KiB · Plan ${activePlan.planDigest.slice(0, 10)}…) ${providerCapability.label} sağlayıcısına göndermeyi onaylıyorum (ham belge gönderilmez).`
                      : `Explicit Consent: I authorize sending ${activePlan.totalEligibleGroups} minimized saved concept summary(ies) (${activePlan.packets.length} packet(s) · ${(activePlan.totalByteLength / 1024).toFixed(1)} KiB · Plan ${activePlan.planDigest.slice(0, 10)}…) to ${providerCapability.label} (no raw manuscripts sent).`
                    : locale === 'tr'
                      ? 'Önce en az bir uygun kavram seçin.'
                      : 'Select at least one eligible concept to prepare an outbound packet plan.'}
              </label>

              <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="saved-review-toggle-packet-inspector-btn"
                  disabled={!activePlan || activePlan.packets.length === 0}
                  onClick={() => setShowPacketInspector((v) => !v)}
                >
                  {showPacketInspector && activePlan && activePlan.packets.length > 0
                    ? locale === 'tr'
                      ? 'Gönderim Paketini Gizle'
                      : 'Hide Outbound Payload'
                    : locale === 'tr'
                      ? 'Tam Gönderim Paketini İncele'
                      : 'Inspect Exact Outbound Payload'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="saved-review-run-ai-btn"
                  disabled={
                    disabled ||
                    isExecuting ||
                    planPreparing ||
                    !activePlan ||
                    !userConsented ||
                    !providerCapability.ready ||
                    scopeSnapshot.selectedTargets.length === 0
                  }
                  onClick={() => void executeProviderQueue('start-or-resume')}
                >
                  {isExecuting
                    ? locale === 'tr'
                      ? 'İnceleniyor...'
                      : 'Running Queue...'
                    : locale === 'tr'
                      ? `AI ile İncele (${scopeSnapshot.selectedTargets.length})`
                      : `Review with AI (${scopeSnapshot.selectedTargets.length})`}
                </button>

                {isExecuting && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => controllerRef.current?.pauseAfterCurrentPacket()}
                    >
                      {locale === 'tr' ? 'Mevcut Paketten Sonra Duraklat' : 'Pause After Packet'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        controllerRef.current?.invalidateAndAbort();
                        setLedger((prev: AiReviewLedgerState | null) =>
                          prev
                            ? reduceAiReviewLedger(prev, {
                                type: 'CANCEL_ALL_PENDING_AND_RUNNING',
                                errorMessage: 'Cancelled by user.',
                              })
                            : prev,
                        );
                      }}
                    >
                      {locale === 'tr' ? 'İptal Et' : 'Cancel'}
                    </button>
                  </>
                )}

                {!isExecuting && ledgerSummary && ledgerSummary.pendingGroups > 0 && ledgerSummary.reviewedGroups > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="saved-review-continue-remaining-btn"
                    disabled={!userConsented || !providerCapability.ready}
                    onClick={() => void executeProviderQueue('continue-remaining')}
                  >
                    {locale === 'tr'
                      ? `Kalanlara Devam Et (${ledgerSummary.pendingGroups})`
                      : `Continue Remaining (${ledgerSummary.pendingGroups})`}
                  </button>
                )}

                {!isExecuting && ledgerSummary && ledgerSummary.failedGroups > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="saved-review-retry-failed-btn"
                    disabled={!userConsented || !providerCapability.ready}
                    onClick={() => void executeProviderQueue('retry-failed')}
                  >
                    {locale === 'tr'
                      ? `Başarısızları Yinele (${ledgerSummary.failedGroups})`
                      : `Retry Failed (${ledgerSummary.failedGroups})`}
                  </button>
                )}

                {!isExecuting && ledgerSummary && ledgerSummary.unknownGroups > 0 && (
                  <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    <label className="row-inline small" style={{ gap: '0.25rem' }}>
                      <input
                        type="checkbox"
                        data-testid="saved-review-unknown-retry-consent"
                        checked={unknownRetryConsented}
                        onChange={(e) => setUnknownRetryConsented(e.target.checked)}
                      />
                      {locale === 'tr'
                        ? 'Tekrar kota tüketimini onaylıyorum'
                        : 'Acknowledge possible repeated usage'}
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="saved-review-retry-unknown-btn"
                      disabled={!userConsented || !unknownRetryConsented || !providerCapability.ready}
                      onClick={() => void executeProviderQueue('retry-unknown-consented')}
                    >
                      {locale === 'tr'
                        ? `Belirsizleri Yeniden Dene (${ledgerSummary.unknownGroups})`
                        : `Retry Unknown (${ledgerSummary.unknownGroups})`}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {showPacketInspector && activePlan && inspectedPacketItem && (
              <div
                className="collapsible-drawer stack-xs"
                data-testid="saved-review-packet-inspector"
              >
                <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                  <span className="small">
                    <strong>
                      {locale === 'tr'
                        ? 'Gönderilecek Tam Seri Hale Getirilmiş Paket'
                        : 'Exact Serialized Outbound Packet'}
                    </strong>{' '}
                    &middot; Plan <code className="mono">{activePlan.planDigest.slice(0, 12)}…</code> &middot;{' '}
                    Digest <code className="mono">{(inspectedPacketItem.serializedContentDigest ?? inspectedPacketItem.packet.packetDigest).slice(0, 12)}…</code> &middot;{' '}
                    {(inspectedPacketItem.byteLength / 1024).toFixed(1)} KiB
                  </span>
                  {activePlan.packets.length > 1 && (
                    <select
                      className="select"
                      data-testid="saved-review-packet-inspector-select"
                      value={safeInspectedPacketIdx}
                      onChange={(e) => setInspectedPacketIdx(Number(e.target.value))}
                    >
                      {activePlan.packets.map((pkt, idx) => (
                        <option key={pkt.packet.packetDigest} value={idx}>
                          {locale === 'tr'
                            ? `Paket ${pkt.packetIndex}/${activePlan.packets.length} (${pkt.groupCount} kavram)`
                            : `Packet ${pkt.packetIndex}/${activePlan.packets.length} (${pkt.groupCount} concepts)`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <textarea
                  readOnly
                  className="textarea mono"
                  data-testid="saved-review-packet-inspector-json"
                  rows={6}
                  value={JSON.stringify(inspectedPacketItem.packet, null, 2)}
                />
              </div>
            )}
          </div>
        )}

        {showManualExchange && (
          <div className="stack-sm" style={{ borderTop: '1px solid var(--d-border)', paddingTop: '0.5rem' }}>
            <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="saved-review-export-packet-btn"
                disabled={scopeSnapshot.selectedTargets.length === 0 || !activePlan || activePlan.packets.length === 0}
                onClick={() => {
                  if (activePlan && activePlan.packets.length > 0) {
                    const pkt = activePlan.packets[safeInspectedPacketIdx] ?? activePlan.packets[0]!;
                    downloadJsonFile(
                      `termforge-saved-lexicon-packet-rev${snapshot.libraryRevision}.json`,
                      pkt.packet,
                    );
                    setReviewNotice(
                      locale === 'tr'
                        ? `Sınırlı Kayıtlı Sözlük paketi dışa aktarıldı (${pkt.groupCount} kavram, ${pkt.byteLength} bayt).`
                        : `Exported bounded Saved Lexicon packet (${pkt.groupCount} concepts, ${pkt.byteLength} bytes).`,
                    );
                  }
                }}
              >
                {locale === 'tr' ? 'Kayıtlı Sözlük Paketi İndir (JSON)' : 'Download Saved Lexicon Packet (JSON)'}
              </button>
              {activePlan && (
                <span className="small muted">
                  Packet Digest: <code className="mono">{activePlan.packets[safeInspectedPacketIdx]?.packet.packetDigest.slice(0, 12)}…</code>
                </span>
              )}
            </div>
            <textarea
              className="textarea mono"
              rows={4}
              data-testid="saved-review-manual-response-input"
              value={manualResponseText}
              onChange={(e) => setManualResponseText(e.target.value)}
              placeholder='Paste structured DiscoverAiReviewResponseV1 JSON matching packetDigest...'
            />
            <div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="saved-review-import-response-btn"
                disabled={!activePlan || !manualResponseText.trim()}
                onClick={() => void handleImportManualResponse()}
              >
                {locale === 'tr' ? 'Yapılandırılmış Yanıtı Doğrula ve İçe Aktar' : 'Validate & Import Structured Response'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Section C: Shared AI Review Inbox (Unified Saved Lexicon + Discover) */}
      <section className="stack-sm" data-testid="shared-review-inbox-section">
        <div className="metrics-strip" data-testid="shared-review-inbox-counts">
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Hazır' : 'Ready'}</span>
            <strong>{inboxProjection.counts.ready}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Sırada/İşleniyor' : 'Queued/Running'}</span>
            <strong>{inboxProjection.counts.queuedOrRunning}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'İnsan Onayı Bekliyor' : 'Awaiting Human'}</span>
            <strong>{inboxProjection.counts.awaitingHuman}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'AI Tamamlandı' : 'AI Completed'}</span>
            <strong>{inboxProjection.counts.completed}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Başarısız/Kısmi' : 'Failed/Partial'}</span>
            <strong>{inboxProjection.counts.failedOrPartial}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Belirsiz/İptal' : 'Unknown/Cancelled'}</span>
            <strong>{inboxProjection.counts.unknownOrCancelled}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Eski/Güncel Değil' : 'Outdated'}</span>
            <strong>{inboxProjection.counts.outdated}</strong>
          </div>
          <div className="metric-chip">
            <span>{locale === 'tr' ? 'Kanonik Kaydedildi' : 'Committed'}</span>
            <strong>{inboxProjection.counts.committed}</strong>
          </div>
        </div>

        {/* Orthogonal Inbox Filters */}
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
          <div className="field">
            <label htmlFor="inbox-source-filter">{locale === 'tr' ? 'Kaynak' : 'Source'}</label>
            <select
              id="inbox-source-filter"
              data-testid="inbox-source-filter"
              className="select"
              value={inboxFilter.sourceKind ?? 'all'}
              onChange={(e) => {
                setInboxPage(0);
                setInboxFilter((f) => ({
                  ...f,
                  sourceKind: e.target.value as SharedReviewInboxFilter['sourceKind'],
                }));
              }}
            >
              <option value="all">{locale === 'tr' ? 'Tümü (Sözlük + Keşfet)' : 'All Sources (Lexicon + Discover)'}</option>
              <option value="saved-lexicon">{locale === 'tr' ? 'Kayıtlı Sözlük' : 'Saved Lexicon'}</option>
              <option value="discover-run">{locale === 'tr' ? 'Keşfet (Discover)' : 'Discover Run'}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="inbox-bucket-filter">{locale === 'tr' ? 'Durum' : 'Queue / Status'}</label>
            <select
              id="inbox-bucket-filter"
              data-testid="inbox-bucket-filter"
              className="select"
              value={inboxFilter.queueBucket ?? 'all'}
              onChange={(e) => {
                setInboxPage(0);
                setInboxFilter((f) => ({
                  ...f,
                  queueBucket: e.target.value as SharedReviewInboxFilter['queueBucket'],
                }));
              }}
            >
              <option value="all">{locale === 'tr' ? 'Tüm Durumlar' : 'All Statuses'}</option>
              <option value="ready">{locale === 'tr' ? 'AI İçin Hazır' : 'Ready for AI'}</option>
              <option value="queued-running">{locale === 'tr' ? 'Sırada / İşleniyor' : 'Queued / Running'}</option>
              <option value="awaiting-human">{locale === 'tr' ? 'İnsan İncelemesi Bekliyor' : 'Awaiting Human'}</option>
              <option value="completed">{locale === 'tr' ? 'AI Tamamlandı' : 'Completed'}</option>
              <option value="failed-partial">{locale === 'tr' ? 'Başarısız / Kısmi' : 'Failed / Partial'}</option>
              <option value="unknown-cancelled">{locale === 'tr' ? 'Belirsiz / İptal' : 'Unknown / Cancelled'}</option>
              <option value="outdated">{locale === 'tr' ? 'Güncel Değil (Outdated)' : 'Outdated'}</option>
              <option value="result-not-retained">
                {locale === 'tr' ? 'Sonuç Saklanmadı (Yalnızca Makbuz)' : 'Result Not Retained (Receipt Only)'}
              </option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="inbox-missing-filter">{locale === 'tr' ? 'Eksik Alan' : 'Missing Field'}</label>
            <select
              id="inbox-missing-filter"
              data-testid="inbox-missing-filter"
              className="select"
              value={inboxFilter.missingField ?? 'all'}
              onChange={(e) => {
                setInboxPage(0);
                setInboxFilter((f) => ({
                  ...f,
                  missingField: e.target.value as SharedReviewInboxFilter['missingField'],
                }));
              }}
            >
              <option value="all">{locale === 'tr' ? 'Tümü' : 'Any'}</option>
              <option value="any-missing">{locale === 'tr' ? 'Herhangi bir eksik alan' : 'Any missing field'}</option>
              {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
                <option key={fk} value={fk}>
                  {FIELD_LABELS[fk][locale]}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="inbox-flag-filter">{locale === 'tr' ? 'Uygunluk Uyarısı' : 'Suitability Flags'}</label>
            <select
              id="inbox-flag-filter"
              className="select"
              value={inboxFilter.flagFilter ?? 'all'}
              onChange={(e) => {
                setInboxPage(0);
                setInboxFilter((f) => ({
                  ...f,
                  flagFilter: e.target.value as SharedReviewInboxFilter['flagFilter'],
                }));
              }}
            >
              <option value="all">{locale === 'tr' ? 'Tümü' : 'All'}</option>
              <option value="flagged-only">{locale === 'tr' ? 'Yalnızca Uyarı İşaretliler' : 'Flagged Only'}</option>
              <option value="unresolved-flags">{locale === 'tr' ? 'Çözülmemiş Uyarılar' : 'Unresolved Flags'}</option>
            </select>
          </div>

          <div className="field field-grow">
            <label htmlFor="inbox-search-query">{locale === 'tr' ? 'Gelen Kutusunda Ara' : 'Filter Inbox'}</label>
            <input
              id="inbox-search-query"
              type="search"
              className="input"
              value={inboxFilter.query ?? ''}
              onChange={(e) => {
                setInboxPage(0);
                setInboxFilter((f) => ({ ...f, query: e.target.value }));
              }}
              placeholder={locale === 'tr' ? 'Terim veya kimlik...' : 'Term surface or ID...'}
            />
          </div>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
          <label className="row-inline small" style={{ gap: '0.25rem' }}>
            <input
              type="checkbox"
              checked={Boolean(inboxFilter.onlyConflicts)}
              onChange={(e) =>
                setInboxFilter((f) => ({ ...f, onlyConflicts: e.target.checked }))
              }
            />
            {locale === 'tr' ? `Çakışma/Korunan (${inboxProjection.counts.conflicts})` : `Conflicts/Protected (${inboxProjection.counts.conflicts})`}
          </label>
          <label className="row-inline small" style={{ gap: '0.25rem' }}>
            <input
              type="checkbox"
              checked={Boolean(inboxFilter.onlyPartialCoverage)}
              onChange={(e) =>
                setInboxFilter((f) => ({ ...f, onlyPartialCoverage: e.target.checked }))
              }
            />
            {locale === 'tr' ? `Eksik Kapsam (${inboxProjection.counts.partialCoverage})` : `Partial Coverage (${inboxProjection.counts.partialCoverage})`}
          </label>
          <label className="row-inline small" style={{ gap: '0.25rem' }}>
            <input
              type="checkbox"
              checked={Boolean(inboxFilter.onlyUnappliedApproved)}
              onChange={(e) =>
                setInboxFilter((f) => ({ ...f, onlyUnappliedApproved: e.target.checked }))
              }
            />
            {locale === 'tr' ? `Onaylı Uygulanmamış (${inboxProjection.counts.unappliedApproved})` : `Approved Unapplied (${inboxProjection.counts.unappliedApproved})`}
          </label>
        </div>

        {/* Risk-aware bulk field actions + Canonical Apply CTA */}
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem',
            padding: '0.5rem 0.65rem',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
            backgroundColor: '#f8fafc',
          }}
        >
          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            <span className="small muted">
              {locale === 'tr' ? 'Güvenli Toplu Alan Kabulü (çakışmalar hariç):' : 'Safe Bulk Accept by Field (excludes conflicts):'}
            </span>
            {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
              <button
                key={fk}
                type="button"
                className="btn btn-sm"
                disabled={savedOnlyEvaluations.length === 0}
                onClick={() => void handleBulkFieldAccept(fk)}
              >
                + {FIELD_LABELS[fk][locale]}
              </button>
            ))}
          </div>

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            {canonicalPlan.previewRows.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="saved-review-toggle-diff-btn"
                onClick={() => setShowDiffPreview((v) => !v)}
              >
                {showDiffPreview
                  ? locale === 'tr'
                    ? 'Önizlemeyi Gizle'
                    : 'Hide Preview'
                  : locale === 'tr'
                    ? `Değişiklik Önizle (${canonicalPlan.previewRows.length})`
                    : `Preview Diff (${canonicalPlan.previewRows.length})`}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              data-testid="saved-review-apply-canonical-btn"
              disabled={disabled || canonicalPlan.batchGroups.length === 0}
              onClick={() => void handleApplyApprovedChanges()}
            >
              {locale === 'tr'
                ? `Onaylı Değişiklikleri Uygula (${canonicalPlan.totalOperationsCount} işlem · ${canonicalPlan.batchGroups.length} parti)`
                : `Apply Approved Changes (${canonicalPlan.totalOperationsCount} ops · ${canonicalPlan.batchGroups.length} batch${canonicalPlan.batchGroups.length === 1 ? '' : 'es'})`}
            </button>
          </div>
        </div>

        {/* Before / After Canonical Preview */}
        {showDiffPreview && canonicalPlan.previewRows.length > 0 && (
          <div className="collapsible-drawer stack-xs" data-testid="saved-review-diff-preview">
            <strong className="small">
              {locale === 'tr'
                ? 'Kanonik Önce/Sonra Önizlemesi (Henüz Kaydedilmedi)'
                : 'Canonical Before/After Preview (Not Yet Committed)'}
            </strong>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{locale === 'tr' ? 'Kavram' : 'Concept'}</th>
                    <th>{locale === 'tr' ? 'Alan' : 'Field'}</th>
                    <th>{locale === 'tr' ? 'Önce' : 'Before'}</th>
                    <th>{locale === 'tr' ? 'Sonra' : 'After'}</th>
                  </tr>
                </thead>
                <tbody>
                  {canonicalPlan.previewRows.slice(0, 50).map((row) => (
                    <tr key={row.proposalId}>
                      <td>{row.displaySurface}</td>
                      <td>{row.fieldLabel}</td>
                      <td className="muted">{row.beforeValue ?? '—'}</td>
                      <td><strong>{row.afterValue}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Inbox Items List */}
        {visibleInboxItems.length === 0 ? (
          <div className="empty-state" data-testid="shared-review-inbox-empty">
            <p className="muted">
              {locale === 'tr'
                ? 'Seçili Gelen Kutusu filtreleriyle eşleşen kayıt yok.'
                : 'No review items match the active Inbox filters.'}
            </p>
          </div>
        ) : (
          <div className="stack-sm" data-testid="shared-review-inbox-list">
            {visibleInboxItems.map((item) => {
              const ev = item.evaluation;
              return (
                <article
                  key={item.itemKey}
                  data-testid={`inbox-item-${item.targetId}`}
                  className="panel stack-xs"
                  style={{ padding: '0.75rem' }}
                >
                  <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                    <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                      <strong>{item.displaySurface}</strong>
                      <span className="tag">
                        {item.sourceKind === 'saved-lexicon'
                          ? locale === 'tr'
                            ? 'Kayıtlı Sözlük'
                            : 'Saved Lexicon'
                          : 'Discover'}
                      </span>
                      <span className="tag">
                        {QUEUE_STATUS_LABELS[item.queueStatus]?.[locale] ?? item.queueStatus}
                      </span>
                      {item.resultNotRetainedOnReload && (
                        <span className="tag tag-amber" data-testid={`inbox-not-retained-${item.targetId}`}>
                          {locale === 'tr'
                            ? 'Sonuç saklanmadı (yalnızca makbuz)'
                            : 'Result not retained (receipt only)'}
                        </span>
                      )}
                      {item.isOutdated && (
                        <span className="tag tag-amber" data-testid={`inbox-outdated-${item.targetId}`}>
                          {locale === 'tr' ? 'Güncel Değil' : 'Outdated'}
                        </span>
                      )}
                      {item.canonicalApplicationStatus === 'partial-commit' && (
                        <span className="tag tag-amber" data-testid={`inbox-partial-commit-${item.targetId}`}>
                          {locale === 'tr'
                            ? 'Kısmi Kayıt (kalan partiler bekleniyor)'
                            : 'Partial Commit (remaining batches pending)'}
                        </span>
                      )}
                      {item.canonicalApplicationStatus === 'approved-pending-commit' && (
                        <span className="tag" data-testid={`inbox-pending-commit-${item.targetId}`}>
                          {locale === 'tr' ? 'Kayıt Bekliyor' : 'Pending Commit'}
                        </span>
                      )}
                      {item.canonicalApplicationStatus === 'committed' && (
                        <span className="tag tag-green" data-testid={`inbox-committed-${item.targetId}`}>
                          {locale === 'tr'
                            ? `Kaydedildi${item.appliedLibraryRevision !== undefined ? ` (Rev ${item.appliedLibraryRevision})` : ''}`
                            : `Committed${item.appliedLibraryRevision !== undefined ? ` (Rev ${item.appliedLibraryRevision})` : ''}`}
                        </span>
                      )}
                      {item.missingFields.length > 0 && (
                        <span className="small muted">
                          {locale === 'tr' ? 'Eksik:' : 'Missing:'}{' '}
                          {item.missingFields.map((f) => FIELD_LABELS[f][locale]).join(', ')}
                        </span>
                      )}
                    </div>
                    {item.sourceKind === 'saved-lexicon' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-subtle"
                        onClick={() => onInspectConcept(item.targetId)}
                      >
                        {locale === 'tr' ? 'Kavramı İncele' : 'Inspect Concept'}
                      </button>
                    )}
                  </div>

                  {item.outdatedReason && (
                    <p className="small" style={{ color: 'var(--d-warning)', margin: 0 }}>
                      {item.outdatedReason}
                    </p>
                  )}

                  {ev && (
                    <>
                      {/* Independent Suitability Warning Controls */}
                      {ev.suitability.classification !== 'suitable' && (
                        <div
                          className="row-inline"
                          data-testid={`inbox-suitability-${item.targetId}`}
                          style={{
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.4rem',
                            padding: '0.4rem 0.55rem',
                            borderRadius: '4px',
                            backgroundColor: '#fffbeb',
                            border: '1px solid #fde68a',
                          }}
                        >
                          <span className="small">
                            <strong>{ev.suitability.classification}:</strong> {ev.suitability.rationale}{' '}
                            <span className="tag">{ev.suitability.humanDecision}</span>
                          </span>
                          <div className="row-inline" style={{ gap: '0.25rem' }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleSuitabilityDecision(ev, 'keep-for-lexicon')}
                            >
                              {locale === 'tr' ? 'Koru ve Zenginleştir' : 'Keep & Enrich'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleSuitabilityDecision(ev, 'resolve-warning')}
                            >
                              {locale === 'tr' ? 'Uyarıyı Çöz' : 'Resolve Warning'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleSuitabilityDecision(ev, 'retain-warning')}
                            >
                              {locale === 'tr' ? 'Uyarıyı Tut' : 'Retain Warning'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Field-Level Proposals Table */}
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>{locale === 'tr' ? 'Alan' : 'Field'}</th>
                              <th>{locale === 'tr' ? 'Mevcut' : 'Current'}</th>
                              <th>{locale === 'tr' ? 'Öneri / Durum' : 'Proposal / Status'}</th>
                              <th>{locale === 'tr' ? 'Gerekçe' : 'Rationale'}</th>
                              <th>{locale === 'tr' ? 'Karar' : 'Decision'}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ev.fieldProposals.map((fp) => {
                              const isEditing = editingProposalId === fp.proposalId;
                              const displayValue = fp.editedValue ?? fp.proposedValue;
                              return (
                                <tr key={fp.proposalId} data-testid={`field-proposal-row-${fp.proposalId}`}>
                                  <td>
                                    <strong>
                                      {FIELD_LABELS[fp.fieldKind]?.[locale] ?? fp.fieldLabel}
                                    </strong>
                                    {fp.isProtectedNotation && (
                                      <div>
                                        <span className="tag">
                                          {locale === 'tr' ? 'Korunan' : 'Protected'}
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="muted">{fp.originalValue ?? '—'}</td>
                                  <td>
                                    {isEditing ? (
                                      <div className="row-inline" style={{ gap: '0.25rem' }}>
                                        <input
                                          type="text"
                                          className="input"
                                          data-testid={`field-edit-input-${fp.proposalId}`}
                                          value={editingDraftValue}
                                          onChange={(e) => setEditingDraftValue(e.target.value)}
                                        />
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-primary"
                                          onClick={async () => {
                                            if (editingDraftValue.trim()) {
                                              await handleFieldDecision(
                                                ev,
                                                fp.proposalId,
                                                'edit',
                                                editingDraftValue.trim(),
                                              );
                                            }
                                            setEditingProposalId(null);
                                          }}
                                        >
                                          {locale === 'tr' ? 'Kaydet' : 'Save'}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => setEditingProposalId(null)}
                                        >
                                          {locale === 'tr' ? 'İptal' : 'Cancel'}
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="stack-xs">
                                        {displayValue ? (
                                          <span><strong>{displayValue}</strong></span>
                                        ) : (
                                          <span className="small muted">
                                            {fp.status === 'kept-existing'
                                              ? locale === 'tr'
                                                ? 'Mevcut değer korundu'
                                                : 'Kept existing'
                                              : fp.status === 'unreviewed'
                                                ? locale === 'tr'
                                                  ? 'İncelenmedi (sağlayıcı atladı)'
                                                  : 'Unreviewed (omitted by provider)'
                                                : locale === 'tr'
                                                  ? `Öneri yok (${ABSTENTION_REASON_LABELS[fp.abstentionReason ?? 'unknown']?.tr ?? fp.abstentionReason ?? 'bilinmiyor'})`
                                                  : `Abstained (${ABSTENTION_REASON_LABELS[fp.abstentionReason ?? 'unknown']?.en ?? fp.abstentionReason ?? 'unknown'})`}
                                          </span>
                                        )}
                                        {fp.hasConflict && fp.conflictReason && (
                                          <span className="small" style={{ color: 'var(--d-warning)' }}>
                                            ⚠ {fp.conflictReason}
                                          </span>
                                        )}
                                        {fp.decisionMemoryAdvisory && (
                                          <span
                                            className="small muted"
                                            data-testid={`decision-memory-advisory-${fp.proposalId}`}
                                          >
                                            ℹ {fp.decisionMemoryAdvisory.advisoryNote} ({fp.decisionMemoryAdvisory.scopeSummary})
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  <td className="small muted">
                                    {fp.rationale || '—'}
                                  </td>
                                  <td>
                                    <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
                                      {displayValue && (
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          aria-pressed={fp.humanDecision === 'accept'}
                                          data-testid={`field-accept-${fp.proposalId}`}
                                          onClick={() =>
                                            void handleFieldDecision(ev, fp.proposalId, 'accept')
                                          }
                                        >
                                          {locale === 'tr' ? 'Kabul' : 'Accept'}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="btn btn-sm"
                                        data-testid={`field-edit-${fp.proposalId}`}
                                        onClick={() => {
                                          setEditingProposalId(fp.proposalId);
                                          setEditingDraftValue(
                                            fp.editedValue ?? fp.proposedValue ?? '',
                                          );
                                        }}
                                      >
                                        {fp.status === 'kept-existing'
                                          ? locale === 'tr'
                                            ? 'Alternatif Ekle'
                                            : 'Add Alt'
                                          : locale === 'tr'
                                            ? 'Düzenle'
                                            : 'Edit'}
                                      </button>
                                      {displayValue && (
                                        <>
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            aria-pressed={fp.humanDecision === 'reject'}
                                            data-testid={`field-reject-${fp.proposalId}`}
                                            onClick={() =>
                                              void handleFieldDecision(ev, fp.proposalId, 'reject')
                                            }
                                          >
                                            {locale === 'tr' ? 'Reddet' : 'Reject'}
                                          </button>
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            aria-pressed={fp.humanDecision === 'defer'}
                                            onClick={() =>
                                              void handleFieldDecision(ev, fp.proposalId, 'defer')
                                            }
                                          >
                                            {locale === 'tr' ? 'Ertele' : 'Defer'}
                                          </button>
                                        </>
                                      )}
                                      <span className="tag">
                                        {HUMAN_DECISION_LABELS[fp.humanDecision]?.[locale] ??
                                          fp.humanDecision}
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {totalInboxPages > 1 && (
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <span className="small muted">
              {locale === 'tr'
                ? `Sayfa ${safeInboxPage + 1} / ${totalInboxPages} (${filteredInboxItems.length} kayıt)`
                : `Page ${safeInboxPage + 1} / ${totalInboxPages} (${filteredInboxItems.length} items)`}
            </span>
            <div className="row-inline" style={{ gap: '0.35rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={safeInboxPage === 0}
                onClick={() => setInboxPage(safeInboxPage - 1)}
              >
                {locale === 'tr' ? 'Önceki' : 'Previous'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={safeInboxPage + 1 >= totalInboxPages}
                onClick={() => setInboxPage(safeInboxPage + 1)}
              >
                {locale === 'tr' ? 'Sonraki' : 'Next'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Section D: Opt-In Local Retention & Next-Day Continuity Controls */}
      {inbox && (
        <section
          className="collapsible-drawer stack-sm"
          data-testid="review-inbox-persistence-controls"
          aria-label="Local Review Retention Controls"
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong className="small">
                {locale === 'tr'
                  ? 'İsteğe Bağlı Yerel İnceleme Saklama (Kanonik Sözlükten Ayrı)'
                  : 'Opt-In Local Review Retention (Separate from Canonical Lexicon)'}
              </strong>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === 'tr'
                  ? 'Varsayılan olarak RAM-only (diske sıfır kayıt). Yenilemede hiçbir zaman otomatik AI isteği gönderilmez; ham metinler, istemler veya kimlik bilgileri saklanmaz.'
                  : 'Default is RAM-only (zero disk writes). Reloading never auto-resends AI requests; raw manuscripts, prompts, full responses, and credentials are never stored.'}
              </p>
            </div>
            <span className="tag" data-testid="review-persistence-mode-badge">
              {inbox.persistenceMode}
            </span>
          </div>

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            {(
              [
                {
                  mode: 'ram-only' as ReviewInboxPersistenceMode,
                  en: 'RAM-Only (Default)',
                  tr: 'Yalnızca RAM (Varsayılan)',
                },
                {
                  mode: 'receipts-only' as ReviewInboxPersistenceMode,
                  en: 'Opt-In: Coverage Receipts Only',
                  tr: 'İsteğe Bağlı: Yalnızca Kapsam Makbuzları',
                },
                {
                  mode: 'receipts-and-pending-proposals' as ReviewInboxPersistenceMode,
                  en: 'Opt-In: Receipts + Pending Saved Proposals (Next-Day)',
                  tr: 'İsteğe Bağlı: Makbuzlar + Bekleyen Öneriler (Ertesi Gün)',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                className={
                  inbox.persistenceMode === opt.mode ? 'btn btn-sm btn-primary' : 'btn btn-sm'
                }
                data-testid={`review-persistence-mode-${opt.mode}`}
                aria-pressed={inbox.persistenceMode === opt.mode}
                onClick={() => void inbox.setPersistenceMode(opt.mode)}
              >
                {opt[locale]}
              </button>
            ))}
          </div>

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="review-clear-pending-proposals-btn"
              onClick={() => void inbox.clearPendingProposals()}
            >
              {locale === 'tr' ? 'Saklanan Önerileri Temizle' : 'Clear Retained Proposals'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="review-clear-receipts-btn"
              onClick={() => void inbox.clearCoverageReceipts()}
            >
              {locale === 'tr' ? 'Kapsam Makbuzlarını Temizle' : 'Clear Coverage Receipts'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="review-export-receipt-btn"
              onClick={() => {
                const exportObj = inbox.buildExportReceipt(snapshot.libraryGeneration);
                downloadJsonFile(
                  `termforge-review-receipts-${snapshot.libraryGeneration.slice(0, 8)}.json`,
                  exportObj,
                );
              }}
            >
              {locale === 'tr' ? 'Makbuz Dışa Aktar (JSON)' : 'Export Receipt JSON'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
