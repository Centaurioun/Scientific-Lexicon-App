'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ALLOWED_PROVIDER_MODELS } from '@/application/ai-providers';
import { formatOptionalScopeKey } from '@/application/semantic-similarity';
import {
  buildFocusedStudioQueryText,
  isStudioSemanticRequestFresh,
  retrieveStudioFocusedLocalContext,
  type StudioSemanticRequestIdentity,
} from '@/application/writing-qa-context-retrieval';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import {
  IMRAD_SECTION_LABELS,
  RHETORICAL_FUNCTION_LABELS,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import { formatLanguageUse, type LibrarySnapshot } from '@/domain/schema';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import type {
  QaFinding,
  QaGlossaryEntry,
  QaLanguage,
  QaMode,
  QaSectionScope,
} from '@/domain/writing-qa';
import {
  MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT,
  MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
  buildScopedConceptContexts,
  computeStudioAdvisoryPayloadDigest,
  extractBoundedPassageWindow,
  type StudioAdvisoryCanonicalPayload,
  type StudioAiProviderId,
  type StudioContextualAdvisoryResponse,
} from '@/domain/writing-qa-advisory';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import {
  buildCallerAuthHeaders,
  describeProviderConnectionBadge,
} from '@/features/ai-session/ai-session-store';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import {
  StudioAdvisoryExecutionController,
  type StudioAdvisoryLiveIdentity,
} from './studio-advisory-controller';

interface StudioProviderCatalogOption {
  readonly id: StudioAiProviderId;
  readonly label: string;
  readonly defaultModel: string;
  readonly models: readonly string[];
}

const STUDIO_PROVIDER_OPTIONS: readonly StudioProviderCatalogOption[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: ALLOWED_PROVIDER_MODELS.gemini[0] ?? 'gemini-2.5-flash',
    models: ALLOWED_PROVIDER_MODELS.gemini,
  },
  {
    id: 'chatgpt-siwc',
    label: 'OpenAI ChatGPT (Responses API)',
    defaultModel: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'][0] ?? 'gpt-4o-mini',
    models: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
  },
  {
    id: 'claude',
    label: 'Anthropic Claude',
    defaultModel: ALLOWED_PROVIDER_MODELS.claude[0] ?? 'claude-3-5-sonnet-latest',
    models: ALLOWED_PROVIDER_MODELS.claude,
  },
];

export interface ContextualLlmAdvisoryPanelProps {
  readonly mode: QaMode;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly declaredSection: QaSectionScope;
  readonly sourcePassageFullText: string;
  readonly targetPassageFullText?: string;
  readonly selectedFinding: QaFinding | null;
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly canonicalSnapshot?: LibrarySnapshot | null;
  readonly policyWorkspace?: PhraseEditorialWorkspaceSnapshot | null;
  readonly selectedPolicyProfileId?: string | null;
  readonly runDigest?: string | null;
  readonly libraryGeneration?: string | null;
  readonly libraryRevision?: number | null;
  readonly usingSyntheticDemoSnapshot?: boolean;
  readonly policyIdentity?: string | null;
  readonly documentEpoch?: number;
  readonly segmentId?: string | null;
}

export function ContextualLlmAdvisoryPanel({
  mode,
  sourceLanguage,
  targetLanguage,
  declaredSection,
  sourcePassageFullText,
  targetPassageFullText,
  selectedFinding,
  scopedGlossary,
  canonicalSnapshot = null,
  policyWorkspace = null,
  selectedPolicyProfileId = null,
  runDigest = null,
  libraryGeneration = null,
  libraryRevision = null,
  usingSyntheticDemoSnapshot = false,
  policyIdentity = null,
  documentEpoch = 0,
  segmentId = null,
}: ContextualLlmAdvisoryPanelProps) {
  const {
    callerAccessToken,
    chatgptOauthToken,
    sessionEpoch,
    providerStatus,
    statusChecked,
    refreshProviderStatus,
    markProviderSuccess,
  } = useAiSession();
  const semanticIndex = useOptionalSemanticIndex();
  const localModel = useLocalModel();
  const localRuntimeReady = localModel.runtimeState.status === 'ready';
  const localSourceGeneration = String(
    localModel.runtimeState.loadedSourceGeneration ??
      localModel.state.sourceGeneration ??
      '0',
  );
  const localRuntimeBackend =
    localModel.runtimeState.backend === 'webgpu' ||
    localModel.runtimeState.backend === 'wasm'
      ? localModel.runtimeState.backend
      : null;

  const [isOpen, setIsOpen] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);
  const [provider, setProvider] = useState<StudioAiProviderId>('gemini');
  const [modelId, setModelId] = useState<string>('gemini-2.5-flash');
  const [consentedContextKey, setConsentedContextKey] = useState<string | null>(null);
  const [digestEntry, setDigestEntry] = useState<{
    readonly payloadRef: StudioAdvisoryCanonicalPayload;
    readonly digest: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [omissionNotice, setOmissionNotice] = useState<string | null>(null);
  const [response, setResponse] = useState<StudioContextualAdvisoryResponse | null>(null);

  // FC-B08B: Local focused passage, terminology & Phrasebank context state
  const [localLookupOpen, setLocalLookupOpen] = useState(true);
  const [customLocalQuery, setCustomLocalQuery] = useState('');
  const [includePassageInDenseQuery, setIncludePassageInDenseQuery] = useState(true);
  const [localQueryEmbedding, setLocalQueryEmbedding] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [localQueryBusy, setLocalQueryBusy] = useState(false);
  const [localQueryError, setLocalQueryError] = useState<string | null>(null);
  const [selectedAdditionalConceptIds, setSelectedAdditionalConceptIds] = useState<
    readonly string[]
  >([]);
  const localRequestIdRef = useRef(0);
  const localAbortRef = useRef<AbortController | null>(null);

  const controllerRef = useRef<StudioAdvisoryExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new StudioAdvisoryExecutionController();
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
      localAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      void refreshProviderStatus();
    } else {
      controllerRef.current?.invalidateAndAbort();
      setBusy(false);
      setConsentedContextKey(null);
    }
  }, [isOpen, refreshProviderStatus]);

  const boundedWindow = useMemo(
    () =>
      extractBoundedPassageWindow(
        sourcePassageFullText,
        selectedFinding?.sourceSpan ?? null,
        MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
      ),
    [sourcePassageFullText, selectedFinding],
  );

  const boundedTargetWindow = useMemo(() => {
    if (mode !== 'bilingual-pair' || !targetPassageFullText) return null;
    return extractBoundedPassageWindow(
      targetPassageFullText,
      selectedFinding?.targetSpan ?? null,
      MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
    );
  }, [mode, targetPassageFullText, selectedFinding]);

  // Clear user-selected additional concepts whenever passage/finding/termbase/snapshot changes
  useEffect(() => {
    setSelectedAdditionalConceptIds([]);
  }, [
    runDigest,
    selectedFinding?.key,
    segmentId,
    documentEpoch,
    libraryGeneration,
    libraryRevision,
    usingSyntheticDemoSnapshot,
    boundedWindow.passageText,
    boundedTargetWindow?.passageText,
  ]);

  const focusedQuerySpec = useMemo(
    () =>
      buildFocusedStudioQueryText({
        customQuery: customLocalQuery,
        selectedFinding,
        focusedSpan: boundedWindow.focusedSpan,
        sourcePassageText: boundedWindow.passageText,
        targetPassageText: boundedTargetWindow?.passageText,
        declaredSection,
        includePassageContextInDenseQuery: includePassageInDenseQuery,
      }),
    [
      customLocalQuery,
      selectedFinding,
      boundedWindow.focusedSpan,
      boundedWindow.passageText,
      boundedTargetWindow?.passageText,
      declaredSection,
      includePassageInDenseQuery,
    ],
  );

  const activeDocumentScope = semanticIndex?.state.activeDocumentScope ?? null;
  const activeDocumentScopeKey = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const currentLocalSemanticIdentity = useMemo<StudioSemanticRequestIdentity>(
    () => ({
      requestId: localRequestIdRef.current,
      rawQuery: focusedQuerySpec.rawFocusSurface,
      focusedQueryText: focusedQuerySpec.focusedQueryText,
      runDigest,
      findingKey: selectedFinding?.key ?? null,
      segmentId,
      documentEpoch,
      sourceLanguage,
      targetLanguage,
      declaredSection,
      libraryGeneration,
      libraryRevision,
      usingSyntheticDemoSnapshot,
      policyIdentity,
      sourceGeneration: localSourceGeneration,
      backend: activeDocumentScope?.space.backend ?? localRuntimeBackend,
      indexVersion: semanticIndex?.indexVersion ?? 0,
      documentScopeKey: activeDocumentScopeKey,
    }),
    [
      focusedQuerySpec.rawFocusSurface,
      focusedQuerySpec.focusedQueryText,
      runDigest,
      selectedFinding?.key,
      segmentId,
      documentEpoch,
      sourceLanguage,
      targetLanguage,
      declaredSection,
      libraryGeneration,
      libraryRevision,
      usingSyntheticDemoSnapshot,
      policyIdentity,
      localSourceGeneration,
      activeDocumentScope?.space.backend,
      localRuntimeBackend,
      semanticIndex?.indexVersion,
      activeDocumentScopeKey,
    ],
  );

  const liveLocalIdentityRef = useRef<StudioSemanticRequestIdentity>(
    currentLocalSemanticIdentity,
  );
  liveLocalIdentityRef.current = currentLocalSemanticIdentity;

  // Invalidate local query embedding whenever context/query/runtime/termbase changes
  useEffect(() => {
    localAbortRef.current?.abort();
    localAbortRef.current = null;
    localRequestIdRef.current += 1;
    setLocalQueryBusy(false);
    setLocalQueryEmbedding(null);
    setLocalQueryError(null);
  }, [
    focusedQuerySpec.rawFocusSurface,
    focusedQuerySpec.focusedQueryText,
    runDigest,
    selectedFinding?.key,
    segmentId,
    documentEpoch,
    sourceLanguage,
    targetLanguage,
    declaredSection,
    libraryGeneration,
    libraryRevision,
    usingSyntheticDemoSnapshot,
    policyIdentity,
    localSourceGeneration,
    localRuntimeBackend,
    semanticIndex?.indexVersion,
    activeDocumentScopeKey,
  ]);

  const localContextReport = useMemo(
    () =>
      retrieveStudioFocusedLocalContext({
        querySpec: focusedQuerySpec,
        selectedFinding,
        scopedGlossary,
        canonicalSnapshot,
        usingSyntheticDemoSnapshot,
        sourceLanguage,
        targetLanguage: mode === 'bilingual-pair' ? targetLanguage : undefined,
        declaredSection,
        policyWorkspace,
        activePolicyProfileId: selectedPolicyProfileId,
        embeddingIndex: semanticIndex?.index,
        documentScope: activeDocumentScope,
        queryEmbedding: localQueryEmbedding,
      }),
    [
      focusedQuerySpec,
      selectedFinding,
      scopedGlossary,
      canonicalSnapshot,
      usingSyntheticDemoSnapshot,
      sourceLanguage,
      mode,
      targetLanguage,
      declaredSection,
      policyWorkspace,
      selectedPolicyProfileId,
      semanticIndex?.index,
      activeDocumentScope,
      localQueryEmbedding,
    ],
  );

  const handleRunLocalSemanticRrf = async () => {
    if (
      !semanticIndex ||
      !localRuntimeReady ||
      usingSyntheticDemoSnapshot ||
      !focusedQuerySpec.focusedQueryText ||
      localQueryBusy
    ) {
      return;
    }
    localAbortRef.current?.abort();
    const abortController = new AbortController();
    localAbortRef.current = abortController;
    const reqId = localRequestIdRef.current + 1;
    localRequestIdRef.current = reqId;
    const capturedIdentity: StudioSemanticRequestIdentity = {
      ...liveLocalIdentityRef.current,
      requestId: reqId,
    };

    setLocalQueryBusy(true);
    setLocalQueryError(null);

    try {
      const vec = await semanticIndex.embedFocusedQuery(
        focusedQuerySpec.focusedQueryText,
        sourceLanguage,
        abortController.signal,
      );
      if (abortController.signal.aborted) return;
      const currentLive: StudioSemanticRequestIdentity = {
        ...liveLocalIdentityRef.current,
        requestId: localRequestIdRef.current,
      };
      if (!isStudioSemanticRequestFresh(capturedIdentity, currentLive)) {
        return;
      }
      setLocalQueryEmbedding(vec);
    } catch (err) {
      if (abortController.signal.aborted) return;
      setLocalQueryError(
        err instanceof Error
          ? err.message
          : 'Local semantic query embedding failed; deterministic exact and lexical retrieval remain active.',
      );
    } finally {
      if (localAbortRef.current === abortController) {
        localAbortRef.current = null;
        setLocalQueryBusy(false);
      }
    }
  };

  const handleCancelLocalSemanticRrf = () => {
    localAbortRef.current?.abort();
    localAbortRef.current = null;
    localRequestIdRef.current += 1;
    setLocalQueryBusy(false);
  };

  const userSelectedAdditionalConcepts = useMemo(() => {
    if (selectedAdditionalConceptIds.length === 0) return [];
    const selectedSet = new Set(selectedAdditionalConceptIds);
    return localContextReport.terminologyMatches
      .filter(
        (item) =>
          item.eligibleForOutboundSelection && selectedSet.has(item.conceptId),
      )
      .map((item) => item.scopedContextPayload);
  }, [selectedAdditionalConceptIds, localContextReport.terminologyMatches]);

  const scopedConcepts = useMemo(
    () =>
      buildScopedConceptContexts(scopedGlossary, selectedFinding, {
        passageText: boundedWindow.passageText,
        targetPassageText: boundedTargetWindow?.passageText,
        focusedSpan: boundedWindow.focusedSpan,
        relevanceScoresByConceptId: localContextReport.relevanceScoresByConceptId,
        userSelectedAdditionalConcepts,
        canonicalSnapshot,
      }),
    [
      scopedGlossary,
      selectedFinding,
      boundedWindow.passageText,
      boundedTargetWindow?.passageText,
      boundedWindow.focusedSpan,
      localContextReport.relevanceScoresByConceptId,
      userSelectedAdditionalConcepts,
      canonicalSnapshot,
    ],
  );

  const canonicalPayload = useMemo<StudioAdvisoryCanonicalPayload | null>(() => {
    if (!boundedWindow.passageText.trim()) return null;
    if (mode === 'bilingual-pair' && !boundedTargetWindow?.passageText.trim()) {
      return null;
    }
    return {
      provider,
      modelId,
      mode,
      sourceLanguage,
      ...(mode === 'bilingual-pair' ? { targetLanguage } : {}),
      declaredSection,
      passageText: boundedWindow.passageText,
      ...(mode === 'bilingual-pair' && boundedTargetWindow?.passageText
        ? { targetPassageText: boundedTargetWindow.passageText }
        : {}),
      focusedSpan: boundedWindow.focusedSpan,
      scopedConcepts,
    };
  }, [
    provider,
    modelId,
    mode,
    sourceLanguage,
    targetLanguage,
    declaredSection,
    boundedWindow,
    boundedTargetWindow,
    scopedConcepts,
  ]);

  // Synchronous digest binding: if canonicalPayload changed in this render,
  // payloadDigest is immediately null until computeStudioAdvisoryPayloadDigest resolves.
  const payloadDigest =
    digestEntry && canonicalPayload && digestEntry.payloadRef === canonicalPayload
      ? digestEntry.digest
      : null;

  useEffect(() => {
    let active = true;
    if (!canonicalPayload) {
      setDigestEntry(null);
      return () => {
        active = false;
      };
    }
    const targetPayload = canonicalPayload;
    void computeStudioAdvisoryPayloadDigest(targetPayload)
      .then((computed) => {
        if (active) {
          setDigestEntry({ payloadRef: targetPayload, digest: computed });
        }
      })
      .catch(() => {
        if (active) setDigestEntry(null);
      });
    return () => {
      active = false;
    };
  }, [canonicalPayload]);

  const activeContextKey = useMemo(() => {
    const targetSpanKey = boundedTargetWindow?.focusedSpan
      ? `${boundedTargetWindow.focusedSpan.start}:${boundedTargetWindow.focusedSpan.end}`
      : 'none';
    const conceptsKey = scopedConcepts.map((c) => c.conceptId).join(',');
    return [
      payloadDigest ?? 'pending',
      runDigest ?? '',
      libraryGeneration ?? '',
      libraryRevision ?? '',
      usingSyntheticDemoSnapshot ? 'demo' : 'canonical',
      policyIdentity ?? '',
      String(documentEpoch),
      segmentId ?? '',
      selectedFinding?.key ?? '',
      targetSpanKey,
      conceptsKey,
      provider,
      modelId,
      String(sessionEpoch),
    ].join('|');
  }, [
    payloadDigest,
    runDigest,
    libraryGeneration,
    libraryRevision,
    usingSyntheticDemoSnapshot,
    policyIdentity,
    documentEpoch,
    segmentId,
    selectedFinding?.key,
    boundedTargetWindow?.focusedSpan,
    scopedConcepts,
    provider,
    modelId,
    sessionEpoch,
  ]);

  const liveIdentityRef = useRef<StudioAdvisoryLiveIdentity | null>(null);
  liveIdentityRef.current = payloadDigest
    ? {
        contextKey: activeContextKey,
        payloadDigest,
        provider,
        modelId,
        sessionEpoch,
        runDigest,
        libraryGeneration,
        libraryRevision,
        policyIdentity,
        documentEpoch,
        segmentId,
        findingKey: selectedFinding?.key ?? null,
      }
    : null;

  useEffect(() => {
    controllerRef.current?.invalidateAndAbort();
    setBusy(false);
    setResponse(null);
    setErrorMessage(null);
    setOmissionNotice(null);
    setConsentedContextKey(null);
  }, [activeContextKey]);

  const userConsented = Boolean(payloadDigest && consentedContextKey === activeContextKey);

  const selectedOption =
    STUDIO_PROVIDER_OPTIONS.find((p) => p.id === provider) ?? STUDIO_PROVIDER_OPTIONS[0];
  const providerMeta = providerStatus?.providers?.[provider];
  const badge = describeProviderConnectionBadge({
    meta: providerMeta,
    callerAccessToken,
    chatgptOauthToken,
  });

  const openAiMissingCredential =
    provider === 'chatgpt-siwc' &&
    Boolean(providerMeta) &&
    !providerMeta?.hasServerCredential &&
    !(providerMeta?.siwcClientConfigured && chatgptOauthToken.trim().length > 0);

  const hasCallerToken = callerAccessToken.trim().length > 0;
  const canSend =
    Boolean(canonicalPayload) &&
    Boolean(payloadDigest) &&
    userConsented &&
    hasCallerToken &&
    !openAiMissingCredential &&
    !busy;

  const handleToggleAdditionalConcept = (conceptId: string, checked: boolean) => {
    setSelectedAdditionalConceptIds((prev) => {
      if (checked) {
        if (prev.includes(conceptId)) return prev;
        return [...prev, conceptId];
      }
      return prev.filter((id) => id !== conceptId);
    });
  };

  const handleRequestAdvisory = async () => {
    if (!canonicalPayload || !payloadDigest || !liveIdentityRef.current || busy) return;
    setErrorMessage(null);
    setOmissionNotice(null);
    setResponse(null);

    const controller = controllerRef.current;
    if (!controller) return;

    const outcome = await controller.execute({
      payload: canonicalPayload,
      payloadDigest,
      expectedIdentity: liveIdentityRef.current,
      getLiveIdentity: () => liveIdentityRef.current,
      userConsented,
      authHeaders: buildCallerAuthHeaders(callerAccessToken),
      oauthAccessToken:
        provider === 'chatgpt-siwc' ? chatgptOauthToken.trim() || undefined : undefined,
      onStart: () => {
        setBusy(true);
      },
      onSuccess: (res) => {
        setResponse(res.advisory);
        if (res.rejectedItemCount > 0) {
          setOmissionNotice(
            `${res.rejectedItemCount} ungrounded advisory item(s) were filtered fail-closed.`,
          );
        }
        markProviderSuccess(provider);
      },
      onError: ({ message }) => {
        setErrorMessage(message);
      },
    });

    setBusy(false);
    if (outcome.status === 'cancelled') {
      setErrorMessage(outcome.errorMessage ?? 'Contextual advisory request cancelled.');
    }
  };

  const handleCancelAdvisory = () => {
    controllerRef.current?.invalidateAndAbort();
    setBusy(false);
    setErrorMessage('Contextual advisory request cancelled by user.');
  };

  return (
    <div
      className="panel stack-sm"
      style={{ background: 'var(--d-surface-subtle, #f8fafc)' }}
      data-testid="studio-contextual-llm-advisory-panel"
    >
      {/* FC-B08B: Read-Only Local Passage, Terminology & Phrasebank Context Inspector */}
      <div
        className="concept-card stack-sm"
        data-testid="studio-local-focused-context-panel"
      >
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
        >
          <div>
            <span className="status-label">
              READ-ONLY LOCAL PASSAGE, TERMINOLOGY &amp; PHRASEBANK CONTEXT (FC-B08B)
            </span>
            <h3 style={{ margin: '0.15rem 0 0' }}>
              Focused Passage &amp; Relevant Local Scientific Context
            </h3>
          </div>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <span
              className="tag tag-indigo"
              data-testid="studio-local-termbase-mode-badge"
            >
              {localContextReport.termbaseMode === 'synthetic-demo-termbase'
                ? 'Synthetic Demo Termbase (isolated)'
                : `Browser Canonical Library Rev ${libraryRevision ?? 0}`}
            </span>
            <span
              className="tag"
              data-testid="studio-local-retrieval-mode-badge"
            >
              {localContextReport.retrievalMode === 'hybrid-rrf'
                ? 'Hybrid RRF (Exact + Lexical + Local EmbeddingGemma 2)'
                : 'Exact + Deterministic Lexical'}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="toggle-studio-local-context-btn"
              onClick={() => setLocalLookupOpen((v) => !v)}
            >
              {localLookupOpen ? 'Hide local context' : 'Show local context'}
            </button>
          </div>
        </div>

        {localLookupOpen && (
          <div className="stack-sm" data-testid="studio-local-context-drawer">
            <div
              className="row-inline"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
            >
              <div className="field" style={{ flex: '1 1 260px', marginBottom: 0 }}>
                <label htmlFor="studio-local-context-query" className="small">
                  Focused surface or passage lookup query (read-only local retrieval)
                </label>
                <input
                  id="studio-local-context-query"
                  data-testid="studio-local-context-query-input"
                  type="text"
                  className="input"
                  placeholder={
                    selectedFinding?.observedSurface ||
                    boundedWindow.focusedSpan?.surface ||
                    'Enter surface or leave empty to use active finding/passage…'
                  }
                  value={customLocalQuery}
                  onChange={(e) => setCustomLocalQuery(e.target.value)}
                />
              </div>
              <div className="row-inline" style={{ alignSelf: 'flex-end', gap: '0.4rem' }}>
                {localRuntimeReady &&
                  !usingSyntheticDemoSnapshot &&
                  focusedQuerySpec.focusedQueryText.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid="studio-local-run-semantic-rrf-btn"
                      disabled={localQueryBusy}
                      onClick={() => void handleRunLocalSemanticRrf()}
                    >
                      {localQueryBusy
                        ? 'Embedding query…'
                        : localQueryEmbedding
                          ? 'Re-run local semantic RRF'
                          : 'Run local semantic RRF'}
                    </button>
                  )}
                {localQueryBusy && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="studio-local-cancel-semantic-rrf-btn"
                    onClick={handleCancelLocalSemanticRrf}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>

            <div
              className="row-inline"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
            >
              <label className="checkbox-row small">
                <input
                  type="checkbox"
                  data-testid="studio-local-include-passage-toggle"
                  checked={includePassageInDenseQuery}
                  onChange={(e) => setIncludePassageInDenseQuery(e.target.checked)}
                />
                <span>
                  Include bounded passage excerpt &amp; section in local dense query (exact match
                  always checks raw surface <code className="mono">{focusedQuerySpec.rawFocusSurface || '—'}</code>)
                </span>
              </label>
              {localContextReport.denseTermbaseBlockedReason && (
                <span
                  className="small muted"
                  data-testid="studio-local-dense-blocked-note"
                >
                  {localContextReport.denseTermbaseBlockedReason}
                </span>
              )}
            </div>

            {localQueryError && (
              <div
                className="banner banner-warning small"
                role="status"
                data-testid="studio-local-query-error"
                style={{ marginBottom: 0 }}
              >
                {localQueryError}
              </div>
            )}

            <div className="stack-xs" data-testid="studio-local-terminology-list">
              <strong className="small">
                Relevant Local Terminology ({localContextReport.terminologyMatches.length}) — direct
                finding &amp; exact surface evidence prioritized
              </strong>
              {localContextReport.terminologyMatches.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No matching active terminology concepts found for this focus span.
                </p>
              ) : (
                localContextReport.terminologyMatches.map((item) => {
                  const isSelectedExtra = selectedAdditionalConceptIds.includes(
                    item.conceptId,
                  );
                  const includedInOutbound = scopedConcepts.some(
                    (c) => c.conceptId === item.conceptId,
                  );
                  return (
                    <div
                      key={item.conceptId}
                      className="panel panel-subtle stack-xs"
                      data-testid={`studio-local-term-${item.conceptId}`}
                      style={{ padding: '0.55rem 0.75rem' }}
                    >
                      <div
                        className="row-inline"
                        style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}
                      >
                        <div
                          className="row-inline"
                          style={{ flexWrap: 'wrap', gap: '0.35rem' }}
                        >
                          <strong>{item.preferredLabel}</strong>
                          <span className="mono small muted">
                            [{item.expressions.join(', ')}]
                          </span>
                          <span className="tag tag-indigo">{item.advisoryStatusLabel}</span>
                          {item.protectedByAssertion && (
                            <span className="tag tag-amber">PROTECTED</span>
                          )}
                          {includedInOutbound && (
                            <span
                              className="tag tag-green"
                              data-testid={`studio-term-outbound-badge-${item.conceptId}`}
                            >
                              In outbound LLM context
                            </span>
                          )}
                        </div>
                        {item.eligibleForOutboundSelection && (
                          <label className="checkbox-row small">
                            <input
                              type="checkbox"
                              data-testid={`studio-select-extra-concept-${item.conceptId}`}
                              checked={isSelectedExtra}
                              onChange={(e) =>
                                handleToggleAdditionalConcept(
                                  item.conceptId,
                                  e.target.checked,
                                )
                              }
                            />
                            <span>
                              Include in outbound LLM advisory (&le;{' '}
                              {MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT})
                            </span>
                          </label>
                        )}
                      </div>
                      {item.definitionText && (
                        <p className="small muted" style={{ margin: 0 }}>
                          {item.domain}: {item.definitionText}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {policyWorkspace && (
              <div className="stack-xs" data-testid="studio-local-phrasebank-list">
                <strong className="small">
                  Relevant Local Phrasebank &amp; Declarative Editorial Rules (
                  {localContextReport.phrasebankMatches.length} phrase(s),{' '}
                  {localContextReport.editorialRuleMatches.length} rule(s) · read-only local only,
                  never sent to external LLM)
                </strong>
                {localContextReport.phrasebankMatches.length === 0 &&
                localContextReport.editorialRuleMatches.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    No section/language-compatible Phrasebank entries or declarative rules matched{' '}
                    <code className="mono">{focusedQuerySpec.rawFocusSurface || '—'}</code>.
                  </p>
                ) : (
                  <>
                    {localContextReport.phrasebankMatches.map((pm) => (
                      <div
                        key={pm.phrase.id}
                        className="panel panel-subtle stack-xs"
                        data-testid={`studio-local-phrase-${pm.phrase.id}`}
                        style={{ padding: '0.5rem 0.7rem' }}
                      >
                        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                          <span className="tag tag-indigo">
                            {IMRAD_SECTION_LABELS[pm.phrase.section]}
                          </span>
                          <span className="tag">
                            {RHETORICAL_FUNCTION_LABELS[pm.phrase.rhetoricalFunction]}
                          </span>
                          <strong>{pm.hit.primarySurface}</strong>
                          <span className="tag">{pm.hit.advisoryStatusLabel}</span>
                        </div>
                      </div>
                    ))}
                    {localContextReport.editorialRuleMatches.map((rm) => (
                      <div
                        key={rm.rule.id}
                        className="panel panel-subtle stack-xs"
                        data-testid={`studio-local-rule-${rm.rule.id}`}
                        style={{ padding: '0.5rem 0.7rem' }}
                      >
                        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                          <span className="tag tag-amber">Declarative Rule</span>
                          <strong className="mono">{rm.rule.literalTarget}</strong>
                          {rm.rule.preferredReplacement && (
                            <span className="tag tag-accent">
                              &rarr; {rm.rule.preferredReplacement}
                            </span>
                          )}
                          <span className="tag">scope: {rm.rule.scopeSection}</span>
                          <span className="tag tag-mono">
                            {formatLanguageUse(rm.rule.language)}
                          </span>
                        </div>
                        <p className="small muted" style={{ margin: 0 }}>
                          {rm.rule.rationale}
                        </p>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <span className="status-label">
            OPTIONAL CONTEXTUAL LLM ADVISORY (F08 · BOUNDED EXCERPT)
          </span>
          <h3 style={{ margin: '0.15rem 0 0' }}>
            Passage &amp; Lexicon-Grounded Contextual Advisory
          </h3>
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          <span className={badge.toneClass} data-testid="studio-llm-prerequisite-badge">
            {!statusChecked ? 'Opt-in external LLM (checking status)' : badge.label}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="toggle-studio-llm-advisory-btn"
            onClick={() => setIsOpen((prev) => !prev)}
          >
            {isOpen ? 'Hide contextual LLM advisory' : 'Open contextual LLM advisory'}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="stack-sm" data-testid="studio-llm-advisory-drawer">
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            <p className="small muted" style={{ margin: 0, flex: '1 1 320px' }}>
              Sends only the bounded passage window (&le;{' '}
              {MAX_STUDIO_ADVISORY_PASSAGE_CHARS.toLocaleString('en-US')} UTF-16 chars around the
              selected span) and up to {scopedConcepts.length} grounded Lexicon concept meaning(s)
              to your selected server-configured provider. <strong>Never</strong> auto-rewrites your
              manuscript or mutates your Lexicon.
            </p>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="studio-manage-ai-connections-btn"
              onClick={() => setShowConnectionSettings((v) => !v)}
            >
              {showConnectionSettings ? 'Hide AI connections' : 'Manage AI connections'}
            </button>
          </div>

          {showConnectionSettings && <AiConnectionSettingsPanel compact />}

          {statusChecked && (!badge.readyForDirectInvocation || openAiMissingCredential) && (
            <div
              className="banner banner-warning small"
              role="status"
              data-testid="studio-llm-gated-notice"
              style={{ marginBottom: 0 }}
            >
              <strong>External LLM execution gated:</strong>{' '}
              {!hasCallerToken
                ? 'Session caller access token is required (enter it under "Manage AI connections"). Consent alone never authorizes outbound requests.'
                : openAiMissingCredential
                  ? providerMeta?.siwcClientConfigured
                    ? 'OPENAI_SIWC_CLIENT_ID alone is not an API key or bearer credential. Provide a session OpenAI OAuth access token under "Manage AI connections", configure server OPENAI_API_KEY, or use Discover Manual Packet Exchange.'
                    : 'OpenAI credential prerequisite is missing (requires server OPENAI_API_KEY or SIWC OAuth registration + session OAuth token).'
                  : providerMeta?.setupRequirementNote ??
                    'Server prerequisites for this provider are not currently open.'}{' '}
              Deterministic Academic Studio QA remains fully available offline.
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="studio-advisory-provider">AI Provider</label>
              <select
                id="studio-advisory-provider"
                className="select"
                data-testid="studio-advisory-provider-select"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as StudioAiProviderId;
                  setProvider(next);
                  const found = STUDIO_PROVIDER_OPTIONS.find((opt) => opt.id === next);
                  if (found) setModelId(found.defaultModel);
                }}
              >
                {STUDIO_PROVIDER_OPTIONS.map((p) => {
                  const meta = providerStatus?.providers?.[p.id];
                  const suffix =
                    !statusChecked || !meta
                      ? ''
                      : p.id === 'chatgpt-siwc' &&
                          meta.siwcClientConfigured &&
                          !meta.hasServerCredential
                        ? ' (OAuth client only · session token needed)'
                        : meta.configured
                          ? meta.lastSuccessfulRequestIso
                            ? ' (Reachable)'
                            : ' (Configured · unverified)'
                          : ' (Credential missing)';
                  return (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {suffix}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="field">
              <label htmlFor="studio-advisory-model">Model</label>
              <select
                id="studio-advisory-model"
                className="select"
                data-testid="studio-advisory-model-select"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
              >
                {selectedOption.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="concept-card stack-xs" data-testid="studio-llm-payload-preview">
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <strong className="small">Exact Bounded Outbound Payload Preview</strong>
              <span className="mono small muted">
                {provider} · {modelId} · {mode} · {sourceLanguage}
                {mode === 'bilingual-pair' ? ` -> ${targetLanguage}` : ''} · section:{' '}
                {declaredSection}
              </span>
            </div>

            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span className="small muted">Source passage window</span>
              <span className="mono small muted">
                {boundedWindow.passageText.length} / {MAX_STUDIO_ADVISORY_PASSAGE_CHARS} UTF-16 chars
                {boundedWindow.focusedSpan
                  ? ` · span [${boundedWindow.focusedSpan.start}, ${boundedWindow.focusedSpan.end}) "${boundedWindow.focusedSpan.surface}"`
                  : ' · passage-level'}
              </span>
            </div>
            <div className="mono small muted" style={{ whiteSpace: 'pre-wrap' }}>
              {boundedWindow.passageText || '(No source passage text)'}
            </div>

            {mode === 'bilingual-pair' && (
              <>
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: '0.25rem' }}
                >
                  <span className="small muted">Target passage window ({targetLanguage})</span>
                  <span className="mono small muted">
                    {boundedTargetWindow?.passageText.length ?? 0} /{' '}
                    {MAX_STUDIO_ADVISORY_PASSAGE_CHARS} UTF-16 chars
                    {boundedTargetWindow?.focusedSpan
                      ? ` · target span [${boundedTargetWindow.focusedSpan.start}, ${boundedTargetWindow.focusedSpan.end}) "${boundedTargetWindow.focusedSpan.surface}"`
                      : ''}
                  </span>
                </div>
                <div className="mono small muted" style={{ whiteSpace: 'pre-wrap' }}>
                  {boundedTargetWindow?.passageText || '(No target passage text)'}
                </div>
              </>
            )}

            {scopedConcepts.length > 0 && (
              <div className="stack-xs">
                <span className="small muted">
                  Scoped Lexicon concepts ({scopedConcepts.length}):
                </span>
                <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                  {scopedConcepts.map((c) => (
                    <span key={c.conceptId} className="tag tag-indigo">
                      {c.preferredLabel} [{c.expressions.join(', ')}] ({c.conceptId.slice(0, 8)}
                      {c.protectedByAssertion ? ' · PROTECTED' : ''})
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="mono small muted" data-testid="studio-llm-payload-digest">
              Payload SHA-256 digest: {payloadDigest ? payloadDigest : 'computing…'}
            </div>
          </div>

          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            <label className="checkbox-row small" style={{ flex: '1 1 320px' }}>
              <input
                type="checkbox"
                data-testid="studio-llm-consent-checkbox"
                checked={userConsented}
                disabled={!payloadDigest || busy}
                onChange={(e) =>
                  setConsentedContextKey(e.target.checked ? activeContextKey : null)
                }
              />
              <span>
                I explicitly consent to send this exact bounded excerpt preview (digest{' '}
                <code className="mono">{payloadDigest ? payloadDigest.slice(0, 12) : '…'}</code>) and
                scoped Lexicon terms to {selectedOption.label} for read-only advisory inspection.
              </span>
            </label>
            <div className="row-inline" style={{ gap: '0.45rem' }}>
              {busy && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="cancel-studio-llm-advisory-btn"
                  onClick={handleCancelAdvisory}
                >
                  Cancel request
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="request-studio-llm-advisory-btn"
                disabled={!canSend}
                onClick={() => void handleRequestAdvisory()}
              >
                {busy ? 'Requesting contextual advisory…' : 'Request Contextual LLM Advisory'}
              </button>
            </div>
          </div>

          {errorMessage && (
            <div
              className="banner banner-error small"
              role="alert"
              data-testid="studio-llm-error-banner"
              style={{ marginBottom: 0 }}
            >
              <strong>Contextual advisory notice:</strong> {errorMessage}
            </div>
          )}

          {omissionNotice && (
            <div
              className="banner banner-warning small"
              role="status"
              data-testid="studio-llm-omission-banner"
              style={{ marginBottom: 0 }}
            >
              <strong>Grounding filter applied:</strong> {omissionNotice}
            </div>
          )}

          {response && (
            <div className="stack-xs" data-testid="studio-llm-advisory-results">
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <strong className="small">
                  Grounded Advisory Notes ({response.items.length}) · {response.modelId}
                </strong>
                <span className="tag tag-amber">Read-only · Auto-rewrite forbidden</span>
              </div>
              {response.items.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No grounded advisory items returned for this passage span.
                </p>
              ) : (
                response.items.map((item) => (
                  <div key={item.advisoryId} className="concept-card stack-xs">
                    <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                      <div className="row-inline">
                        <span className="tag tag-indigo">{item.status}</span>
                        <strong className="mono small">{item.focusSurface}</strong>
                        {item.groundedConceptId && (
                          <span className="tag tag-mono">
                            concept {item.groundedConceptId.slice(0, 8)}
                          </span>
                        )}
                      </div>
                      {item.optionalSuggestedPhrasing ? (
                        <span className="tag tag-accent">
                          Advisory phrasing: {item.optionalSuggestedPhrasing}
                        </span>
                      ) : (
                        <span className="small muted">No replacement phrasing</span>
                      )}
                    </div>
                    <p className="small" style={{ margin: 0 }}>
                      {item.explanation}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

