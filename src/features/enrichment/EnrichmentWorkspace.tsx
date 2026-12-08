'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  discoverMissingFieldTasks,
  type EnrichmentTaskFilterKind,
  type EnrichmentTaskKind,
} from '@/application/enrichment-tasks';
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

        <div className="banner banner-warning" data-testid="wp04-synthetic-gate-banner" role="note">
          <strong>{t('review.b03.testExamplesOnlyRealTerminologyNot')}</strong> <details className="small"><summary>{t('shell.details')}</summary>G4 NOT READY / G5 NOT ESTABLISHED</details> {t('review.b03.noRealTerminologyRemoteRequestsApi')}
        </div>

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
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <div>
              <p className="status-label">{t('review.b03.step1ChooseAReviewTask')}</p>
              <h2 id="f2-discovery-heading">{t('review.b03.selectIncompleteConceptsMax50Targets')}</h2>
            </div>
            <div className="row-inline">
              <span className="tag" data-testid="selected-targets-count">
                {viewState.selectedTargets.length} {t('discover.b03.selected')}
              </span>
            </div>
          </div>

          <div className="task-filter-strip" role="group" aria-label={t('review.b03.findMissingInformation')}>
            {([
              ['all',t('review.b03.allEligibleTasks')], ['missing-tr',t('review.b03.missingTurkish')], ['missing-en',t('review.b03.missingEnglish')],
              ['unspecified-role',t('review.b03.unspecifiedRole')], ['undetermined-language',t('review.b03.undeterminedLanguage')], ['candidate-review',t('review.b03.candidateReviewUnasserted')],
            ] as const).map(([kind,label]) => <button type="button" key={kind} className="btn btn-sm" aria-pressed={viewState.taskKindFilter === kind} onClick={() => controller.setTaskKindFilter(kind)}>{label}</button>)}
          </div>
          <p className="small muted">{t('review.b03.noRecordsAreSelectedAutomaticallyChoosing')}</p>
          <p className="small" data-testid="review-current-objective">
            {t('review.b03.reviewObjective')} {({
              'missing-tr': t('review.b03.missingTurkish'),
              'missing-en': t('review.b03.missingEnglish'),
              'unspecified-role': t('review.b03.unspecifiedRole'),
              'undetermined-language': t('review.b03.undeterminedLanguage'),
              'candidate-review': t('review.b03.candidateReviewUnasserted'),
            } as const)[viewState.activeTaskKind]}
          </p>
          <details data-testid="review-advanced-selection">
            <summary>{t('review.b03.advancedReviewSelection')}</summary>
            <div className="form-grid" style={{marginTop:'0.75rem'}}>
            <div className="field">
              <label htmlFor="f2-task-filter">{t('review.b03.discoveryFilter')}</label>
              <select
                id="f2-task-filter"
                className="select"
                data-testid="f2-task-filter-select"
                value={viewState.taskKindFilter}
                onChange={(e) =>
                  controller.setTaskKindFilter(e.target.value as EnrichmentTaskFilterKind)
                }
              >
                <option value="all">{t('review.b03.allEligibleTasks')}</option>
                <option value="missing-tr">{t('review.b03.missingTurkish')}</option>
                <option value="missing-en">{t('review.b03.missingEnglish')}</option>
                <option value="unspecified-role">{t('review.b03.unspecifiedRole')}</option>
                <option value="undetermined-language">{t('review.b03.undeterminedLanguage')}</option>
                <option value="candidate-review">{t('review.b03.candidateReviewUnasserted')}</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="f2-active-task-kind">{t('review.b03.reviewObjective2')}</label>
              <select
                id="f2-active-task-kind"
                className="select"
                data-testid="f2-active-kind-select"
                value={viewState.activeTaskKind}
                onChange={(e) =>
                  controller.setActiveTaskKind(e.target.value as EnrichmentTaskKind)
                }
              >
                <option value="missing-tr">{t('review.b03.missingTurkish')}</option>
                <option value="missing-en">{t('review.b03.missingEnglish')}</option>
                <option value="unspecified-role">{t('review.b03.unspecifiedRole')}</option>
                <option value="undetermined-language">{t('review.b03.undeterminedLanguage')}</option>
                <option value="candidate-review">{t('review.b03.candidateReviewUnasserted')}</option>
              </select>
            </div>

            </div>
          </details>
          <p className="small muted">{t('review.b03.inspectDefinitionsAndPossibleDuplicatesIn')}</p>
          <div className="field">
              <label htmlFor="f2-search-query">{t('review.b03.searchConceptIdOrForm')}</label>
              <input
                id="f2-search-query"
                className="input"
                type="search"
                value={viewState.searchQuery}
                placeholder={t('review.caseFilter')}
                onChange={(e) => controller.setSearchQuery(e.target.value)}
              />
          </div>

          {!discoveryPage || discoveryPage.items.length === 0 ? (
            <div className="empty-state" data-testid="f2-empty-state">
              <h3>{t('review.b03.noEligibleMissingFieldConceptsFound')}</h3>
              <p>
                {t('review.b03.addTestConceptsInLexiconOr')}
              </p>
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('review.select')}</th>
                      <th>{t('review.recordDetails')}</th>
                      <th>{t('review.currentExpressions')}</th>
                      <th>{t('review.eligibleNeeds')}</th>
                      <th>{t('review.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {discoveryPage.items.map((item) => {
                      const isSelected = viewState.selectedTargets.some(
                        (t) => t.conceptId === item.conceptId,
                      );
                      return (
                        <tr
                          key={item.conceptId}
                          className={isSelected ? 'row-selected' : undefined}
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`${t('review.selectConcept')} ${item.conceptId}`}
                              data-testid={`select-target-${item.conceptId}`}
                              checked={isSelected}
                              disabled={storageUnavailable}
                              onChange={() =>
                                controller.toggleTargetSelection(
                                  item.conceptId,
                                  item.conceptRevision,
                                )
                              }
                            />
                          </td>
                          <td><details><summary className="small">Rev {item.conceptRevision}</summary><span className="mono small">{item.conceptId}</span></details></td>
                          <td>
                            <div className="stack-sm">
                              {item.expressions.map((expr) => (
                                <div key={expr.id}>
                                  <strong>{expr.text}</strong>{' '}
                                  <span className="tag">{formatLanguageUse(expr.language)}</span>{' '}
                                  <span className="tag">{t(`termRole.${expr.role}`)}</span>
                                  {expr.protected && (
                                    <span className="tag tag-amber">{t('review.protected')}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                          <td>
                            <div className="row-inline">
                              {item.eligibleKinds.map((kind) => (
                                <span key={kind} className="tag tag-indigo">
                                  {({ 'missing-tr': t('review.b03.missingTurkish'), 'missing-en': t('review.b03.missingEnglish'), 'unspecified-role': t('review.b03.unspecifiedRole'), 'undetermined-language': t('review.b03.undeterminedLanguage'), 'candidate-review': t('review.b03.candidateReviewUnasserted') } as const)[kind]}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="small muted">
                            {item.homonymSiblingCount > 0 && (
                              <span className="tag tag-amber">
                                {item.homonymSiblingCount} {t('review.homonymCount')}
                              </span>
                            )}
                            <div>{t('review.missingNotError')}</div>
                            <div style={{ marginTop: '0.25rem' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-subtle"
                                data-testid={`enrichment-inspect-related-${item.conceptId}`}
                                onClick={() => setRelatedFocusConceptId(item.conceptId)}
                              >
                                {effectiveRelatedConcept?.id === item.conceptId
                                  ? t('review.inspectingRelated')
                                  : t('review.inspectRelated')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <span className="muted small">
                  {t('lexicon.b03.page')} {discoveryPage.page} {t('lexicon.b03.of')} {discoveryPage.totalPages} ({discoveryPage.totalItems}{' '}
                  {t('lexicon.b03.concepts')})
                </span>
                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={discoveryPage.page <= 1}
                    onClick={() => controller.setPage(discoveryPage.page - 1)}
                  >
                    {t('review.previousPage')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={discoveryPage.page >= discoveryPage.totalPages}
                    onClick={() => controller.setPage(discoveryPage.page + 1)}
                  >
                    {t('review.nextPage')}
                  </button>
                </div>
              </div>
            </>
          )}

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

        <div className="workbench-grid-equal">
          {/* Step 2: F3 Typed Source Registry & Offline Synthetic Lookup */}
          <section className="panel stack-md" aria-labelledby="f3-source-heading">
            <div>
              <p className="status-label">{t('review.sourceStep')}</p>
              <h2 id="f3-source-heading">{t('review.b03.exampleEvidenceLookupOffline')}</h2>
            </div>

            <div className="field">
              <label htmlFor="f3-source-select">{t('review.sourceRegistry')}</label>
              <select
                id="f3-source-select"
                className="select"
                data-testid="f3-source-select"
                value={selectedSourceId}
                onChange={(e) => setSelectedSourceId(e.target.value)}
              >
                {sourceRegistry.map((entry) => (
                  <option key={entry.sourceId} value={entry.sourceId}>
                    {entry.displayName} —{' '}
                    {entry.enabled ? t('review.sourceEnabled') : t('review.sourceDisabled')}
                  </option>
                ))}
              </select>
            </div>

            <div className="banner banner-info small" data-testid="f3-source-policy-card">
              <div>
                <strong>{t('review.sourceRelease')}</strong> {selectedRegistryEntry.sourceRelease} ·{' '}
                <strong>{t('review.rightsVerified')}</strong>{' '}
                {selectedRegistryEntry.rightsVerified ? t('review.rightsYes') : t('review.rightsNo')}
              </div>
              <div>
                <strong>{t('review.licenseLabel')}</strong> {selectedRegistryEntry.licenseLabel}
              </div>
              {!selectedRegistryEntry.enabled && (
                <div className="tag tag-danger" style={{ marginTop: '0.35rem' }}>
                  {selectedRegistryEntry.disabledReason}
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn"
              data-testid="lookup-source-btn"
              disabled={storageUnavailable || viewState.selectedTargets.length === 0}
              onClick={() => void controller.lookupSyntheticEvidence(selectedSourceId)}
            >
              {t('review.lookupEvidence')}
            </button>

            {viewState.sourceLookup && (
              <div className="stack-sm" data-testid="f3-source-results">
                <p className="small muted">
                  Fixture SHA-256: <span className="mono">{viewState.sourceLookup.fixtureDigest.slice(0, 16)}…</span>
                  {viewState.sourceLookup.ambiguousTargetConceptIds.length > 0 && (
                    <span className="tag tag-amber" style={{ marginLeft: '0.5rem' }}>
                      {t('review.ambiguousEvidence')}
                    </span>
                  )}
                </p>
                {viewState.sourceLookup.candidates.length === 0 ? (
                  <p className="muted small">{t('review.sourceNoMatch')}</p>
                ) : (
                  viewState.sourceLookup.candidates.map((cand) => (
                    <div key={cand.evidenceId} className="concept-card small">
                      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                        <strong>
                          {cand.targetConceptId} → &quot;{cand.candidateText}&quot; (
                          {formatLanguageUse(cand.candidateLanguage)}, {cand.candidateRole})
                        </strong>
                        <span className="tag tag-amber">{cand.verificationStatus}</span>
                      </div>
                      <div className="muted">{cand.evidenceSnippet}</div>
                      <div className="mono small muted">
                        Ref URI (unfetched): {cand.sourceUri} · {cand.limitations}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>

          {/* Step 3: F4 External-Review Task Packet Export */}
          <section className="panel stack-md" aria-labelledby="f4-packet-heading">
            <div>
              <p className="status-label">{t('review.packetStep')}</p>
              <h2 id="f4-packet-heading">{t('review.b03.prepareScopedExternalReviewPacket')}</h2>
            </div>

            <div className="field">
              <label htmlFor="f4-context-mode">{t('review.contextMode')}</label>
              <select
                id="f4-context-mode"
                className="select"
                value={viewState.contextMode}
                onChange={(e) =>
                  controller.setContextMode(e.target.value as 'none' | 'explicit-scoped-note')
                }
              >
                <option value="none">{t('review.noContext')}</option>
                <option value="explicit-scoped-note">
                  {t('review.contextScoped')}
                </option>
              </select>
            </div>

            {viewState.contextMode === 'explicit-scoped-note' && (
              <div className="field">
                <label htmlFor="f4-context-note">{t('review.contextNote')}</label>
                <textarea
                  id="f4-context-note"
                  className="textarea"
                  maxLength={4096}
                  value={viewState.explicitContextNote}
                  onChange={(e) => controller.setExplicitContextNote(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              data-testid="build-packet-btn"
              disabled={storageUnavailable || viewState.selectedTargets.length === 0}
              onClick={() => void controller.buildPacket(3)}
            >
              {t('review.buildPacket')}
            </button>

            {viewState.packet && (
              <div className="stack-sm" data-testid="f4-packet-preview">
                <div className="banner banner-info small">
                  <div>
                    <strong>{t('closure.review.taskId')}</strong> <span className="mono">{viewState.packet.taskId}</span> ·{' '}
                    <strong>{t('closure.review.digest')}</strong>{' '}
                    <span className="mono">{viewState.packet.taskDigest.slice(0, 16)}…</span> ·{' '}
                    {t('closure.review.size').replace('{count}', () => String(viewState.packetByteLength))}
                  </div>
                  <div style={{ marginTop: '0.25rem' }}>
                    {viewState.packet.externalUsageInstructions}
                  </div>
                </div>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="packet-consent-checkbox"
                    checked={viewState.packetConsentChecked}
                    onChange={(e) => controller.setPacketConsentChecked(e.target.checked)}
                  />
                  <span>
                    {t('review.packetConsent')}
                  </span>
                </label>

                <button
                  type="button"
                  className="btn"
                  data-testid="download-packet-btn"
                  disabled={!viewState.packetConsentChecked}
                  onClick={() => controller.downloadPacket()}
                >
                  {t('review.downloadPacket')}
                </button>

                <pre className="code-preview" style={{ maxHeight: '12rem' }}>
                  {viewState.packetJsonText}
                </pre>
              </div>
            )}
          </section>
        </div>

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
              {viewState.rejectedResponseErrors.length > 0 && (
                <div className="banner banner-error small" data-testid="f5-rejected-summary">
                  <strong>{t('notice.review.rejectedCount').replace('{count}', String(viewState.rejectedResponseErrors.length))}</strong>{' '}
                  {presentRejectedResponse(locale, viewState.rejectedResponseErrors[viewState.rejectedResponseErrors.length - 1])}
                </div>
              )}
            </div>
          </div>

          {viewState.comparisonSummary && (
            <div className="stack-md" data-testid="f6-comparison-panel">
              <div className="banner banner-info small">
                {viewState.comparisonSummary.blindReviewLimitationDisclosure}
              </div>

              <div className="row-inline">
                <span className="tag" data-testid="f6-responded-count">
                  Responded: {viewState.comparisonSummary.respondedSlotCount} /{' '}
                  {viewState.comparisonSummary.eligibleSlotCount}
                </span>
                <span className="tag" data-testid="f6-abstain-count">
                  Abstentions: {viewState.comparisonSummary.abstainSlotCount}
                </span>
                <span className="tag" data-testid="f6-missing-count">
                  Missing slots: {viewState.comparisonSummary.missingSlotCount}
                </span>
                <span className="tag tag-danger" data-testid="f6-invalid-count">
                  Invalid/rejected: {viewState.comparisonSummary.invalidResponseCount}
                </span>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('review.selectProposal')}</th>
                      <th>{t('review.targetConcept')}</th>
                      <th>{t('review.proposedExpression')}</th>
                      <th>{t('review.slotVotes')}</th>
                      <th>{t('review.evidenceValidity')}</th>
                      <th>{t('review.claimedDetails')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedComparisonGroups.map((group, idx) => {
                      const absoluteIdx = (safeComparisonPage - 1) * COMPARISON_PAGE_SIZE + idx;
                      const isAddable = group.operation === 'proposeExpression';
                      const checked = viewState.selectedGroupKeys.includes(group.groupKey);
                      return (
                        <tr key={group.groupKey} className={checked ? 'row-selected' : undefined}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select proposal group ${absoluteIdx + 1} for ${group.targetConceptId}`}
                              data-testid={`select-comparison-group-${absoluteIdx}`}
                              disabled={!isAddable}
                              checked={checked}
                              onChange={() =>
                                controller.toggleComparisonGroupSelection(group.groupKey)
                              }
                            />
                          </td>
                          <td className="mono">
                            {group.targetConceptId}
                            <div className="muted small">rev {group.expectedConceptRevision}</div>
                          </td>
                          <td>
                            {group.text ? (
                              <>
                                <strong>{group.text}</strong>{' '}
                                <span className="tag">
                                  {group.language ? formatLanguageUse(group.language) : '—'}
                                </span>{' '}
                                <span className="tag">{group.role}</span>
                              </>
                            ) : (
                              <span className="tag tag-amber">{group.operation}</span>
                            )}
                          </td>
                          <td>
                            <span
                              className={
                                group.disagreementDetected ? 'tag tag-amber' : 'tag tag-accent'
                              }
                            >
                              {group.voteSummaryLabel}
                            </span>
                            {group.disagreementDetected && (
                              <div className="small muted">{t('review.disagreement')}</div>
                            )}
                            <div className="small muted">{t('review.noAutoAccept')}</div>
                          </td>
                          <td>
                            <span
                              className={
                                group.evidenceValidity === 'supported-by-allowlisted-source'
                                  ? 'tag tag-accent'
                                  : group.evidenceValidity === 'mixed-supported-and-unverified'
                                    ? 'tag tag-amber'
                                    : group.evidenceValidity === 'unverified-claim'
                                      ? 'tag tag-danger'
                                      : 'tag'
                              }
                            >
                              {group.evidenceValidity}
                            </span>
                            {group.unverifiedEvidenceCount > 0 && (
                              <div className="small muted">
                                Unverified claim(s): {group.unverifiedEvidenceCount}
                              </div>
                            )}
                          </td>
                          <td className="small">
                            {group.slotDetails.map((d) => (
                              <div key={d.responseId} className="muted">
                                [{d.slotId}] ({d.claimedModel}, unauthenticated): {d.rationale}
                              </div>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {comparisonTotalPages > 1 && (
                <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                  <span className="muted small">
                    Comparison page {safeComparisonPage} of {comparisonTotalPages} (
                    {comparisonGroups.length} group(s), {COMPARISON_PAGE_SIZE} per page)
                  </span>
                  <div className="row-inline">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safeComparisonPage <= 1}
                      onClick={() => setComparisonPage(safeComparisonPage - 1)}
                    >
                      {t('closure.review.prev')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safeComparisonPage >= comparisonTotalPages}
                      onClick={() => setComparisonPage(safeComparisonPage + 1)}
                    >
                      {t('closure.review.next')}
                    </button>
                  </div>
                </div>
              )}
            </div>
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
              <div className="banner banner-warning small">
                {viewState.plannedEnrichment.provenanceLimitationDisclosure}
              </div>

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
                <div
                  className="banner banner-warning small"
                  data-testid="enrichment-backup-required-banner"
                >
                  <strong>{t('review.backupRequired')}</strong> {t('review.backupBody')}{' '}
                  {viewState.plannedEnrichment.proposal.payload.baseLibraryRevision} {t('review.beforeCommit')}
                </div>
              )}

              {viewState.preCommitBackupNotice && (
                <div
                  className="banner banner-info small"
                  data-testid="enrichment-backup-notice"
                >
                  {presentScientificWorkflowNotice(locale, viewState.preCommitBackupNotice)}
                </div>
              )}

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
