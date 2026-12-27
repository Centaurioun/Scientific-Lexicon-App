'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBanner } from '@/components/StatusBanner';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { discoverMissingFieldTasks } from '@/application/enrichment-tasks';
import { listLibrary } from '@/application/library';
import {
  REVIEW_RESPONSE_WORKFLOW_DISCLOSURE,
  type SyntheticSimulationScenario,
} from '@/application/review-response';
import {
  buildFocusedTerminologyQueryText,
  formatOptionalScopeKey,
  isSemanticRequestIdentityFresh,
  resolvePreferredConceptLabel,
  retrieveTerminologyMatchesWithCoverage,
  type ScopedSemanticEmbeddingIndex,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import { AppHeader } from '@/components/AppHeader';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentStorageNotice, presentRejectedResponse } from '@/features/ui-locale/controller-notice-copy';
import { presentScientificWorkflowNotice, presentEnrichmentWorkflowError } from '@/features/ui-locale/scientific-workflow-copy';
import {
  formatLanguageUse,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import {
  listSourceRegistryEntries,
  type SourceRegistryEntry,
} from '@/domain/source-registry';
import { shouldApplySnapshotLoad } from '@/features/extraction/concurrency-controller';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import {
  createInitialEnrichmentViewState,
  EnrichmentSessionController,
  type EnrichmentViewState,
} from './enrichment-controller';
import { EnrichmentComparisonView } from './views/EnrichmentComparisonView';
import { EnrichmentEvidenceExchangeView } from './views/EnrichmentEvidenceExchangeView';
import { EnrichmentTargetSelectionView } from './views/EnrichmentTargetSelectionView';

function downloadBlobFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const COMPARISON_PAGE_SIZE = 25;

export function EnrichmentWorkspace() {
  const { t, locale } = useUiLocale();
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [viewState, setViewState] = useState<EnrichmentViewState>(
    createInitialEnrichmentViewState,
  );
  const [selectedSourceId, setSelectedSourceId] = useState('synth-bilingual-lexicon-v1');
  const [scenario, setScenario] = useState<SyntheticSimulationScenario>('consensus-with-source');
  const [freshnessConfirmed, setFreshnessConfirmed] = useState(true);
  const [comparisonPage, setComparisonPage] = useState(1);
  const [relatedFocusConceptId, setRelatedFocusConceptId] = useState<string>('');
  const [ephemeralRelatedQueryRecord, setEphemeralRelatedQueryRecord] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [relatedQueryLoading, setRelatedQueryLoading] = useState(false);
  const [relatedQueryError, setRelatedQueryError] = useState<string | null>(null);
  const relatedQuerySeqRef = useRef(0);
  const relatedQueryAbortRef = useRef<AbortController | null>(null);

  const { runtimeState: localModelRuntimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const semanticIndex: ScopedSemanticEmbeddingIndex | null =
    semanticIdx?.index ?? null;
  const localRuntimeReady = localModelRuntimeState.status === 'ready';
  const activeDocumentScope = semanticIdx?.state.activeDocumentScope ?? null;
  const activeDocumentScopeKey = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const mountedRef = useRef(true);
  const snapshotLoadSeqRef = useRef(0);
  const snapshotRef = useRef<LibrarySnapshot | null>(null);
  const viewStateRef = useRef<EnrichmentViewState>(viewState);
  const prevRevRef = useRef<number | null>(null);
  const controllerRef = useRef<EnrichmentSessionController | null>(null);

  snapshotRef.current = snapshot;
  viewStateRef.current = viewState;

  const sourceRegistry: readonly SourceRegistryEntry[] = useMemo(
    () => listSourceRegistryEntries(),
    [],
  );
  const selectedRegistryEntry = useMemo(
    () => sourceRegistry.find((s) => s.sourceId === selectedSourceId) ?? sourceRegistry[0],
    [sourceRegistry, selectedSourceId],
  );

  const loadSnapshot = useCallback(async (providedSnapshot?: LibrarySnapshot) => {
    const loadSeq = ++snapshotLoadSeqRef.current;
    if (providedSnapshot) {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setSnapshot(providedSnapshot);
        setStorageError(null);
        setLoading(false);
      }
      return;
    }
    if (mountedRef.current) {
      setLoading(true);
      setStorageError(null);
    }
    try {
      const repo = getBrowserLibraryRepository();
      const loaded = await listLibrary(repo);
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setSnapshot(loaded);
      }
    } catch (error) {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setStorageError(
          error instanceof Error ? error.message : 'Unable to open browser IndexedDB library.',
        );
        setSnapshot(null);
      }
    } finally {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setLoading(false);
      }
    }
  }, []);

  if (!controllerRef.current) {
    controllerRef.current = new EnrichmentSessionController({
      getSnapshot: () => snapshotRef.current,
      getViewState: () => viewStateRef.current,
      patchViewState: (patch) => {
        setViewState((prev) => {
          const next = { ...prev, ...patch };
          viewStateRef.current = next;
          return next;
        });
      },
      readAuthoritativeSnapshot: async () => {
        const repo = getBrowserLibraryRepository();
        return listLibrary(repo);
      },
      onSnapshotChanged: async (nextSnapshot) => {
        await loadSnapshot(nextSnapshot);
      },
      downloadFile: downloadBlobFile,
      applyBatch: async (proposal, approval) => {
        const repo = getBrowserLibraryRepository();
        return repo.apply(proposal, approval);
      },
      onFreshnessChange: (confirmed) => setFreshnessConfirmed(confirmed),
    });
  }

  const reloadFreshSnapshot = useCallback(async (): Promise<LibrarySnapshot | null> => {
    try {
      const repo = getBrowserLibraryRepository();
      const fresh = await listLibrary(repo);
      await loadSnapshot(fresh);
      return fresh;
    } catch {
      return null;
    }
  }, [loadSnapshot]);

  useEffect(() => {
    mountedRef.current = true;
    const ctrl = controllerRef.current;
    ctrl?.remount();
    void loadSnapshot();
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision((notifiedRev) => {
      if (!ctrl) return;
      const decision = ctrl.reconciler.observeRevisionNotification(notifiedRev);
      if (decision.action === 'handle-external-immediately') {
        void ctrl.reconciler.confirmFreshnessWithSnapshot(reloadFreshSnapshot).then(() => {
          setFreshnessConfirmed(ctrl.reconciler.isFreshnessConfirmed());
        });
      }
    });
    return () => {
      unsub();
      mountedRef.current = false;
      ctrl?.unmount();
    };
  }, [loadSnapshot, reloadFreshSnapshot]);

  const globalSearch = useOptionalGlobalSearch();

  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'enrichment-workspace',
      route: '/enrichment',
      hasUnsavedChanges: () => {
        const vs = viewStateRef.current;
        return Boolean(
          vs.plannedEnrichment !== null ||
            vs.packet !== null ||
            vs.sourceLookup !== null ||
            vs.simulatedBundle !== null,
        );
      },
      summary: () =>
        'Enrichment Studio has uncommitted session evidence, review packets, or an unapproved enrichment proposal in memory.',
    });
  }, [globalSearch]);

  useEffect(() => {
    const rev = snapshot?.libraryRevision ?? null;
    if (prevRevRef.current !== null && rev !== prevRevRef.current) {
      controllerRef.current?.handleLibraryRevisionChanged(rev);
    }
    prevRevRef.current = rev;
  }, [snapshot?.libraryRevision]);

  const discoveryPage = useMemo(() => {
    if (!snapshot) return null;
    try {
      return discoverMissingFieldTasks(snapshot, {
        taskKind: viewState.taskKindFilter,
        query: viewState.searchQuery,
        page: viewState.page,
        pageSize: 20,
      });
    } catch {
      return null;
    }
  }, [snapshot, viewState.taskKindFilter, viewState.searchQuery, viewState.page]);

  const activeConcepts = useMemo(
    () =>
      snapshot
        ? snapshot.concepts.filter((c) => c.lifecycleStatus === 'active')
        : [],
    [snapshot],
  );

  const activeExpressionsByConcept = useMemo(() => {
    const map = new Map<string, Expression[]>();
    if (!snapshot) return map;
    for (const expr of snapshot.expressions) {
      if (expr.lifecycleStatus !== 'active') continue;
      const list = map.get(expr.conceptId) ?? [];
      list.push(expr);
      map.set(expr.conceptId, list);
    }
    return map;
  }, [snapshot]);

  const activeDefinitionsByConcept = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!snapshot) return map;
    for (const concept of snapshot.concepts) {
      if (concept.lifecycleStatus !== 'active') continue;
      const defs = concept.definitions
        .map((d) => d.text.trim())
        .filter((t) => t.length > 0);
      if (defs.length > 0) {
        map.set(concept.id, defs);
      }
    }
    return map;
  }, [snapshot]);

  const effectiveRelatedConcept = useMemo(() => {
    if (activeConcepts.length === 0) return null;
    if (relatedFocusConceptId) {
      const explicit = activeConcepts.find((c) => c.id === relatedFocusConceptId);
      if (explicit) return explicit;
    }
    const firstSelectedId = viewState.selectedTargets[0]?.conceptId;
    if (firstSelectedId) {
      const selected = activeConcepts.find((c) => c.id === firstSelectedId);
      if (selected) return selected;
    }
    const firstPageId = discoveryPage?.items[0]?.conceptId;
    if (firstPageId) {
      const pageConcept = activeConcepts.find((c) => c.id === firstPageId);
      if (pageConcept) return pageConcept;
    }
    return activeConcepts[0] ?? null;
  }, [
    activeConcepts,
    relatedFocusConceptId,
    viewState.selectedTargets,
    discoveryPage?.items,
  ]);

  const effectiveRelatedLabel = useMemo(() => {
    if (!effectiveRelatedConcept) return '';
    return resolvePreferredConceptLabel(
      effectiveRelatedConcept,
      activeExpressionsByConcept.get(effectiveRelatedConcept.id) ?? [],
    );
  }, [effectiveRelatedConcept, activeExpressionsByConcept]);

  const relatedQuerySpec = useMemo(() => {
    if (!effectiveRelatedConcept) {
      return buildFocusedTerminologyQueryText({ surface: '' });
    }
    const defs = activeDefinitionsByConcept.get(effectiveRelatedConcept.id) ?? [];
    return buildFocusedTerminologyQueryText({
      surface: effectiveRelatedLabel,
      includeContextInDenseQuery: true,
      domainContext: effectiveRelatedConcept.subjectFields.join(', '),
      definitionSnippet: defs[0],
    });
  }, [
    effectiveRelatedConcept,
    effectiveRelatedLabel,
    activeDefinitionsByConcept,
  ]);

  const relatedTargetKey = `enrichment-related::${effectiveRelatedConcept?.id ?? 'none'}`;
  const libraryGeneration = snapshot?.libraryGeneration ?? 'none';
  const libraryRevision = snapshot?.libraryRevision ?? -1;
  const activeBackend = activeDocumentScope?.space.backend ?? null;
  const currentIndexVersion = semanticIdx?.indexVersion ?? 0;

  const relatedIdentityRef = useRef<SemanticRequestIdentity>({
    requestId: 0,
    rawQuery: effectiveRelatedLabel,
    focusedQueryText: relatedQuerySpec.focusedQueryText,
    targetKey: relatedTargetKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  });

  relatedIdentityRef.current = {
    requestId: relatedQuerySeqRef.current,
    rawQuery: effectiveRelatedLabel,
    focusedQueryText: relatedQuerySpec.focusedQueryText,
    targetKey: relatedTargetKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  };

  useEffect(() => {
    relatedQueryAbortRef.current?.abort();
    relatedQueryAbortRef.current = null;
    relatedQuerySeqRef.current += 1;
    setEphemeralRelatedQueryRecord(null);
    setRelatedQueryError(null);
    setRelatedQueryLoading(false);
  }, [
    effectiveRelatedLabel,
    relatedQuerySpec.focusedQueryText,
    relatedTargetKey,
    libraryGeneration,
    libraryRevision,
    activeBackend,
    currentIndexVersion,
    activeDocumentScopeKey,
    localRuntimeReady,
  ]);

  useEffect(() => {
    return () => {
      relatedQueryAbortRef.current?.abort();
      relatedQueryAbortRef.current = null;
      relatedQuerySeqRef.current += 1;
    };
  }, []);

  const handleRunRelatedSemanticLookup = async () => {
    if (
      !effectiveRelatedConcept ||
      !effectiveRelatedLabel ||
      !semanticIdx?.embedFocusedQuery ||
      !localRuntimeReady
    ) {
      return;
    }
    relatedQueryAbortRef.current?.abort();
    const controller = new AbortController();
    relatedQueryAbortRef.current = controller;
    const seq = ++relatedQuerySeqRef.current;

    const capturedIdentity: SemanticRequestIdentity = {
      ...relatedIdentityRef.current,
      requestId: seq,
    };
    relatedIdentityRef.current = capturedIdentity;

    setRelatedQueryLoading(true);
    setRelatedQueryError(null);
    try {
      const rec = await semanticIdx.embedFocusedQuery(
        relatedQuerySpec.focusedQueryText,
        'undetermined',
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !isSemanticRequestIdentityFresh(capturedIdentity, {
          ...relatedIdentityRef.current,
          requestId: relatedQuerySeqRef.current,
        })
      ) {
        return;
      }
      setEphemeralRelatedQueryRecord(rec);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== relatedQuerySeqRef.current
      ) {
        return;
      }
      setEphemeralRelatedQueryRecord(null);
      setRelatedQueryError(
        err instanceof Error
          ? err.message
          : 'Could not compute local query vector; deterministic lexical related terms stay active.',
      );
    } finally {
      if (seq === relatedQuerySeqRef.current) {
        setRelatedQueryLoading(false);
      }
    }
  };

  const relatedRetrievalReport = useMemo(() => {
    if (!snapshot || !effectiveRelatedConcept || !effectiveRelatedLabel) {
      return null;
    }
    return retrieveTerminologyMatchesWithCoverage({
      surface: effectiveRelatedLabel,
      snapshot,
      includeContextLexicalFields: true,
      includeArchived: false,
      excludeConceptIds: [effectiveRelatedConcept.id],
      embeddingIndex: semanticIndex ?? undefined,
      documentScope: activeDocumentScope,
      queryEmbedding: ephemeralRelatedQueryRecord,
      topK: 5,
    });
  }, [
    snapshot,
    effectiveRelatedConcept,
    effectiveRelatedLabel,
    semanticIndex,
    currentIndexVersion,
    activeDocumentScope,
    ephemeralRelatedQueryRecord,
  ]);

  const handleResponseFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !controllerRef.current) return;
    await controllerRef.current.uploadSyntheticResponseFile(file);
  };

  const handleConfirmFreshnessManual = async () => {
    if (!controllerRef.current) return;
    await controllerRef.current.reconciler.confirmFreshnessWithSnapshot(reloadFreshSnapshot);
    setFreshnessConfirmed(controllerRef.current.reconciler.isFreshnessConfirmed());
  };

  const comparisonGroups = viewState.comparisonSummary?.groups ?? [];
  const comparisonTotalPages = Math.max(
    1,
    Math.ceil(comparisonGroups.length / COMPARISON_PAGE_SIZE),
  );
  const safeComparisonPage = Math.min(Math.max(1, comparisonPage), comparisonTotalPages);
  const pagedComparisonGroups = comparisonGroups.slice(
    (safeComparisonPage - 1) * COMPARISON_PAGE_SIZE,
    safeComparisonPage * COMPARISON_PAGE_SIZE,
  );

  const controller = controllerRef.current;
  const storageUnavailable = loading || Boolean(storageError) || !snapshot;

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container stack-md review-workspace">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t('review.b03.reviewSavedTerminology')}</p>
            <h1>{t('nav.review')}</h1>
            <p className="muted small">
              {t('review.b03.chooseWhatInformationToReviewInspect')}
            </p>
          </div>
          <div className="row-inline">
            <button
              type="button"
              className="btn"
              disabled={loading}
              onClick={() => void loadSnapshot()}
            >
              {t('review.b03.refreshLibrary')}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="enrichment-clear-session-btn"
              onClick={() => {
                setComparisonPage(1);
                controller.clearSession();
              }}
            >
              {t('discover.b03.clearSession')}
            </button>
          </div>
        </div>

        <StatusBanner variant="warning" live="off" role="note" data-testid="wp04-synthetic-gate-banner">
          <strong>{t('review.b03.testExamplesOnlyRealTerminologyNot')}</strong> <details className="small"><summary>{t('shell.details')}</summary>G4 NOT READY / G5 NOT ESTABLISHED</details> {t('review.b03.noRealTerminologyRemoteRequestsApi')}
        </StatusBanner>

        {!freshnessConfirmed && (
          <div className="banner banner-error" role="alert" data-testid="enrichment-freshness-banner">
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>{t('review.freshness')}</strong> {t('review.freshnessBody')}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleConfirmFreshnessManual()}
              >
                {t('review.confirmFreshness')}
              </button>
            </div>
          </div>
        )}

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>{t('closure.storageUnavailable')}</strong> {presentStorageNotice(locale, storageError)}
          </div>
        )}

        {viewState.actionError && (
          <div className="banner banner-error" data-testid="enrichment-error-banner" role="alert">
            <strong>{t('closure.review.blocked')}</strong> {presentEnrichmentWorkflowError(locale, viewState.actionError)}
          </div>
        )}

        {viewState.statusNotice && (
          <div className="banner banner-success" data-testid="enrichment-status-banner" role="status">
            {presentScientificWorkflowNotice(locale, viewState.statusNotice)}
          </div>
        )}

        <nav className="panel task-navigation" aria-label={t('review.b03.reviewWorkflowSections')} data-testid="review-workflow-navigation">
          <div className="task-anchor-grid">
            <a href="#f2-discovery-heading">{t('review.b03.1SelectRecords')}</a>
            <a href="#f3-source-heading">{t('review.b03.2EvidencePacket')}</a>
            <a href="#f5-f6-heading">{t('review.b03.3CompareResponses')}</a>
            <a href="#f7-commit-heading">{t('review.b03.4PreviewApprove')}</a>
          </div>
          <p className="small muted">{t('review.b03.testExamplesOnlyMaximum50Targets')}</p>
        </nav>
        {/* Step 1: F2 Missing-field Task Discovery & Explicit Selection */}
        <section className="panel stack-md" aria-labelledby="f2-discovery-heading">
          <EnrichmentTargetSelectionView
            t={t}
            taskKindFilter={viewState.taskKindFilter}
            activeTaskKind={viewState.activeTaskKind}
            searchQuery={viewState.searchQuery}
            selectedTargets={viewState.selectedTargets}
            discoveryPage={discoveryPage}
            storageUnavailable={storageUnavailable}
            effectiveRelatedConceptId={effectiveRelatedConcept?.id ?? null}
            onTaskKindFilterChange={(kind) => controller.setTaskKindFilter(kind)}
            onActiveTaskKindChange={(kind) => controller.setActiveTaskKind(kind)}
            onSearchQueryChange={(query) => controller.setSearchQuery(query)}
            onToggleTargetSelection={(conceptId, expectedConceptRevision) =>
              controller.toggleTargetSelection(conceptId, expectedConceptRevision)
            }
            onSetRelatedFocusConceptId={setRelatedFocusConceptId}
            onPageChange={(page) => controller.setPage(page)}
          />

          {effectiveRelatedConcept && (
            <div
              className="collapsible-drawer stack-sm"
              data-testid="enrichment-related-lexicon-panel"
            >
              <div
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong className="small">
                    Related Existing Lexicon Terms (Read-Only Local Context · Zero External Fetch)
                  </strong>
                  <p className="muted small" style={{ margin: 0 }}>
                    {t('closure.review.relatedBody')}
                  </p>
                </div>
                <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                  <label className="small">
                    Focused concept:{' '}
                    <select
                      className="select"
                      aria-label={t('review.relatedFocus')}
                      data-testid="enrichment-related-focus-select"
                      value={effectiveRelatedConcept.id}
                      onChange={(e) => setRelatedFocusConceptId(e.target.value)}
                      disabled={storageUnavailable}
                    >
                      {activeConcepts.map((c) => {
                        const label = resolvePreferredConceptLabel(
                          c,
                          activeExpressionsByConcept.get(c.id) ?? [],
                        );
                        return (
                          <option key={c.id} value={c.id}>
                            {label} ({c.id.slice(0, 8)})
                          </option>
                        );
                      })}
                    </select>
                  </label>
                  {semanticIdx?.embedFocusedQuery && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="enrichment-run-semantic-related-btn"
                      disabled={
                        !localRuntimeReady ||
                        !effectiveRelatedLabel ||
                        relatedQueryLoading
                      }
                      onClick={() => void handleRunRelatedSemanticLookup()}
                      title={
                        localRuntimeReady
                          ? 'Compute an ephemeral local query vector for RRF hybrid related-term lookup'
                          : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
                      }
                    >
                      {relatedQueryLoading
                        ? 'Embedding query…'
                        : ephemeralRelatedQueryRecord
                          ? 'Re-run local semantic RRF'
                          : 'Run local semantic RRF'}
                    </button>
                  )}
                </div>
              </div>

              {relatedRetrievalReport && (
                <div
                  className="muted small"
                  data-testid="enrichment-related-coverage"
                  style={{ fontSize: '0.75rem' }}
                >
                  {relatedRetrievalReport.mode === 'hybrid-rrf'
                    ? `Hybrid RRF (k=60) active: ${relatedRetrievalReport.coverage.denseIndexedCount}/${relatedRetrievalReport.coverage.totalEligibleCount} eligible active peer concepts dense-indexed (${relatedRetrievalReport.coverage.denseMissingCount} lexical-only).`
                    : `Exact & deterministic contextual lexical lookup active across ${relatedRetrievalReport.coverage.totalEligibleCount} eligible active peer concepts (self and archived excluded).`}
                  {relatedRetrievalReport.denseRejectionReason && (
                    <span style={{ color: 'var(--d-warning)', marginLeft: '0.35rem' }}>
                      ({relatedRetrievalReport.denseRejectionReason})
                    </span>
                  )}
                </div>
              )}

              {relatedQueryError && (
                <p className="small" style={{ color: 'var(--danger)', margin: 0 }}>
                  {t('retrieval.queryFailed')}
                </p>
              )}

              <div
                style={{
                  padding: '0.55rem 0.7rem',
                  borderRadius: '6px',
                  backgroundColor: '#ffffff',
                  border: '1px solid var(--d-border)',
                  fontSize: '0.8rem',
                }}
              >
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <strong>
                    Focused Concept: {effectiveRelatedLabel} ({effectiveRelatedConcept.id})
                  </strong>
                  <span className="tag">
                    Domain: {effectiveRelatedConcept.subjectFields.join(', ') || 'General'}
                  </span>
                </div>
                <div className="small muted" style={{ marginTop: '0.15rem' }}>
                  <strong>{t('review.savedForms')}</strong>{' '}
                  {(activeExpressionsByConcept.get(effectiveRelatedConcept.id) ?? [])
                    .map((e) => `${e.text} (${formatLanguageUse(e.language)} · ${e.role})`)
                    .join(', ')}
                </div>
                {(activeDefinitionsByConcept.get(effectiveRelatedConcept.id) ?? [])[0] && (
                  <div className="small muted" style={{ marginTop: '0.15rem' }}>
                    <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                    {(activeDefinitionsByConcept.get(effectiveRelatedConcept.id) ?? [])[0]}
                  </div>
                )}
              </div>

              {!relatedRetrievalReport || relatedRetrievalReport.suggestions.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>
                  {t('closure.review.noRelated')}
                </p>
              ) : (
                <div className="stack-xs">
                  {relatedRetrievalReport.suggestions.map((sug) => {
                    const peerExprs = activeExpressionsByConcept.get(sug.conceptId) ?? [];
                    const isExactTier = sug.exactMatchTier !== 'none';
                    return (
                      <div
                        key={sug.conceptId}
                        data-testid={`enrichment-related-hit-${sug.conceptId}`}
                        style={{
                          padding: '0.5rem 0.65rem',
                          borderRadius: '4px',
                          backgroundColor: '#ffffff',
                          border: '1px solid var(--d-border)',
                          fontSize: '0.8rem',
                        }}
                      >
                        <div
                          className="row-inline"
                          style={{
                            justifyContent: 'space-between',
                            gap: '0.35rem',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                            <strong>{sug.preferredLabel}</strong>
                            <span className="muted">({sug.domain})</span>
                            <span className="mono muted small">{sug.conceptId}</span>
                          </div>
                          <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
                            <span
                              className="tag"
                              style={
                                sug.exactCaseMatched
                                  ? {
                                      backgroundColor: '#dcfce7',
                                      color: '#166534',
                                      fontWeight: 600,
                                    }
                                  : isExactTier
                                    ? { backgroundColor: '#eff6ff', color: '#1e40af' }
                                    : undefined
                              }
                            >
                              {sug.exactCaseMatched
                                ? 'Exact scientific match'
                                : isExactTier
                                  ? `Surface tier: ${sug.exactMatchTier}`
                                  : 'Related advisory'}
                            </span>
                            {sug.matchedField && (
                              <span className="tag tag-mono">
                                Matched field: {sug.matchedField}
                              </span>
                            )}
                            <span className="tag">
                              {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                                ? `RRF ${sug.rrfScore.toFixed(4)} · Local EmbeddingGemma 2`
                                : `Lexical ${sug.similarity.toFixed(3)} · Advisory`}
                            </span>
                          </div>
                        </div>
                        {sug.definitionText && (
                          <div className="small muted" style={{ marginTop: '0.15rem' }}>
                            <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                            {sug.definitionText.length > 150
                              ? `${sug.definitionText.slice(0, 150)}…`
                              : sug.definitionText}
                          </div>
                        )}
                        <div className="small muted" style={{ marginTop: '0.15rem' }}>
                          <strong>{t('review.savedForms')}</strong>{' '}
                          {peerExprs
                            .slice(0, 6)
                            .map((e) => `${e.text} (${formatLanguageUse(e.language)} · ${e.role})`)
                            .join(', ')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        <EnrichmentEvidenceExchangeView
          t={t}
          sourceRegistry={sourceRegistry}
          selectedSourceId={selectedSourceId}
          selectedRegistryEntry={selectedRegistryEntry}
          onSelectedSourceIdChange={setSelectedSourceId}
          sourceLookupDisabled={storageUnavailable || viewState.selectedTargets.length === 0}
          onLookupSyntheticEvidence={() =>
            void controller.lookupSyntheticEvidence(selectedSourceId)
          }
          sourceLookup={viewState.sourceLookup}
          contextMode={viewState.contextMode}
          explicitContextNote={viewState.explicitContextNote}
          onContextModeChange={(mode) => controller.setContextMode(mode)}
          onExplicitContextNoteChange={(note) => controller.setExplicitContextNote(note)}
          buildPacketDisabled={storageUnavailable || viewState.selectedTargets.length === 0}
          onBuildPacket={() => void controller.buildPacket(3)}
          packet={viewState.packet}
          packetByteLength={viewState.packetByteLength}
          packetConsentChecked={viewState.packetConsentChecked}
          packetJsonText={viewState.packetJsonText}
          onPacketConsentCheckedChange={(checked) =>
            controller.setPacketConsentChecked(checked)
          }
          onDownloadPacket={() => controller.downloadPacket()}
        />

        {/* Step 4 & 5: F5 Response Staging & F6 Comparison */}
        <section className="panel stack-md" aria-labelledby="f5-f6-heading">
          <div>
            <p className="status-label">
              {t('review.responseStep')}
            </p>
            <h2 id="f5-f6-heading">{t('review.b03.verifyExampleResponsesAndCompareIndependent')}</h2>
            <p className="muted small" data-testid="unsupported-live-provider-notice">
              {REVIEW_RESPONSE_WORKFLOW_DISCLOSURE}
            </p>
          </div>

          <div className="workbench-grid-equal">
            <div className="stack-sm">
              <div className="field">
                <label htmlFor="f5-sim-scenario">{t('review.scenario')}</label>
                <select
                  id="f5-sim-scenario"
                  className="select"
                  data-testid="f5-scenario-select"
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as SyntheticSimulationScenario)}
                >
                  <option value="consensus-with-source">
                    {t('review.scenarioConsensus')}
                  </option>
                  <option value="disagreement-with-abstain">
                    {t('review.scenarioDisagree')}
                  </option>
                  <option value="unsupported-evidence-claim">
                    {t('review.scenarioClaim')}
                  </option>
                </select>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="simulate-responses-btn"
                disabled={!viewState.packet}
                onClick={() => void controller.simulateResponses(scenario)}
              >
                {t('review.generateResponses')}
              </button>
            </div>

            <div className="stack-sm">
              <div className="field">
                <label htmlFor="f5-upload-response">
                  {t('review.uploadResponse')}
                </label>
                <input
                  id="f5-upload-response"
                  type="file"
                  accept=".json,application/json"
                  data-testid="upload-response-file-input"
                  disabled={!viewState.packet}
                  onChange={(e) => void handleResponseFileUpload(e)}
                />
              </div>
              <StatusBanner variant="error" compact persistRegion data-testid="f5-rejected-summary">
                {viewState.rejectedResponseErrors.length > 0 ? (
                  <>
                    <strong>{t('notice.review.rejectedCount').replace('{count}', String(viewState.rejectedResponseErrors.length))}</strong>{' '}
                    {presentRejectedResponse(locale, viewState.rejectedResponseErrors[viewState.rejectedResponseErrors.length - 1])}
                  </>
                ) : null}
              </StatusBanner>
            </div>
          </div>

          {viewState.comparisonSummary && (
            <EnrichmentComparisonView
              t={t}
              comparisonSummary={viewState.comparisonSummary}
              pagedComparisonGroups={pagedComparisonGroups}
              safeComparisonPage={safeComparisonPage}
              comparisonTotalPages={comparisonTotalPages}
              comparisonPageSize={COMPARISON_PAGE_SIZE}
              selectedGroupKeys={viewState.selectedGroupKeys}
              onToggleComparisonGroupSelection={(groupKey) =>
                controller.toggleComparisonGroupSelection(groupKey)
              }
              onPageChange={setComparisonPage}
            />
          )}
        </section>

        {/* Step 6: F7 Approved Enrichment Proposal + H1 Backup Gate + Commit */}
        <section className="panel stack-md" aria-labelledby="f7-commit-heading">
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <div>
              <p className="status-label">
                {t('review.commitStep')}
              </p>
              <h2 id="f7-commit-heading">{t('review.b03.reviewBeforeAfterChangesCommitManually')}</h2>
            </div>
            <div className="row-inline">
              <button
                type="button"
                className="btn"
                data-testid="download-evidence-report-btn"
                disabled={!viewState.packet}
                onClick={() => controller.downloadSessionEvidenceReport()}
              >
                {t('review.downloadReport')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="build-enrichment-proposal-btn"
                disabled={viewState.selectedGroupKeys.length === 0 || !viewState.packet}
                onClick={() => void controller.buildEnrichmentProposal()}
              >
                {t('review.buildProposal')} ({viewState.selectedGroupKeys.length} {t('discover.b03.selected')})
              </button>
            </div>
          </div>

          {viewState.plannedEnrichment && (
            <div className="stack-md" data-testid="f7-planned-proposal-panel">
              <StatusBanner variant="warning" live="off" compact>
                {viewState.plannedEnrichment.provenanceLimitationDisclosure}
              </StatusBanner>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('review.targetConcept')}</th>
                      <th>{t('review.beforeExpressions')}</th>
                      <th>{t('review.afterAddition')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewState.plannedEnrichment.beforeAfterPreviews.map((row, idx) => (
                      <tr key={`${row.targetConceptId}-${idx}`}>
                        <td className="mono">{row.targetConceptId}</td>
                        <td className="small">
                          {row.beforeExpressions.map((e) => (
                            <div key={e.id}>
                              {e.text} ({e.language}, {e.role})
                            </div>
                          ))}
                        </td>
                        <td>
                          <strong>+ {row.afterExpression.text}</strong>{' '}
                          <span className="tag">{row.afterExpression.language}</span>{' '}
                          <span className="tag">{row.afterExpression.role}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {!viewState.backupProof && (
                <StatusBanner
                  variant="warning"
                  compact
                  data-testid="enrichment-backup-required-banner"
                >
                  <strong>{t('review.backupRequired')}</strong> {t('review.backupBody')}{' '}
                  {viewState.plannedEnrichment.proposal.payload.baseLibraryRevision} {t('review.beforeCommit')}
                </StatusBanner>
              )}

              <StatusBanner
                variant="info"
                compact
                persistRegion
                data-testid="enrichment-backup-notice"
              >
                {viewState.preCommitBackupNotice
                  ? presentScientificWorkflowNotice(locale, viewState.preCommitBackupNotice)
                  : null}
              </StatusBanner>

              <div className="stack-sm">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="enrichment-precommit-ack"
                    disabled={!viewState.backupProof || viewState.applyingCommit}
                    checked={viewState.preCommitAckChecked}
                    onChange={(e) => controller.setPreCommitAckChecked(e.target.checked)}
                  />
                  <span>
                    {t('review.backupAck')}{' '}
                    <code>manual / source: null</code> {t('review.noExternalMetadata')}
                  </span>
                </label>

                <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn"
                    data-testid="enrichment-offer-backup-btn"
                    disabled={viewState.applyingCommit || !freshnessConfirmed}
                    onClick={() => void controller.offerPreCommitBackup()}
                  >
                    {t('review.backupOffer')}
                  </button>

                  <div className="row-inline">
                    <button
                      type="button"
                      className="btn"
                      data-testid="cancel-enrichment-proposal-btn"
                      disabled={viewState.applyingCommit}
                      onClick={() => controller.cancelProposal()}
                    >
                      {t('review.cancelProposal')}
                    </button>

                    <button
                      type="button"
                      className="btn btn-primary"
                      data-testid="approve-commit-enrichment-btn"
                      disabled={
                        !viewState.backupProof ||
                        !viewState.preCommitAckChecked ||
                        viewState.applyingCommit ||
                        !freshnessConfirmed
                      }
                      onClick={() => void controller.approveAndApplyCommit()}
                    >
                      {viewState.applyingCommit
                        ? t('review.applying')
                        : t('review.commit')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
