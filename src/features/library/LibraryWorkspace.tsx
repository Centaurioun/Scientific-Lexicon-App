'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  applyChange,
  approveChange,
  findHomonymSiblings,
  listLibrary,
  lookupExpressions,
  projectLexiconDuplicateReview,
  proposeChange,
  type LibraryLanguageFilter,
  type LookupMode,
} from '@/application/library';
import {
  buildFocusedTerminologyQueryText,
  formatOptionalScopeKey,
  isSemanticRequestIdentityFresh,
  retrieveTerminologyMatchesWithCoverage,
  ScopedSemanticEmbeddingIndex,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import { AppHeader } from '@/components/AppHeader';
import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';
import type { ChangePayload, ProposedChange } from '@/domain/changes';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import {
  EXPRESSION_ROLES,
  formatLanguageUse,
  type Expression,
  type ExpressionRole,
  type LibrarySnapshot,
  createAssertionRecord,
} from '@/domain/schema';
import { ConceptEditor, type EditorMode } from './ConceptEditor';
import { ExpressionList } from './ExpressionList';
import { CurationPanel } from './CurationPanel';
import { DuplicateReviewPanel } from './DuplicateReviewPanel';
import { ConceptGraphPanel } from './ConceptGraphPanel';
import { FocusedConceptInspectionBanner } from './FocusedConceptInspectionBanner';
import {
  LibraryMutationGuard,
  shouldApplyLibraryProposal,
  shouldApplyLibrarySnapshot,
} from './library-guards';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';

type LanguageFilter = LibraryLanguageFilter;
type LexiconPrimaryView = 'concepts' | 'expressions' | 'duplicates' | 'graph';

export function LibraryWorkspace() {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<LexiconPrimaryView>('concepts');
  const [searchQuery, setSearchQuery] = useState('');
  const [lookupMode, setLookupMode] = useState<LookupMode>('substring');
  const [languageFilter, setLanguageFilter] = useState<LanguageFilter>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | ExpressionRole>('all');

  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [focusedExpressionId, setFocusedExpressionId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>({ kind: 'idle' });
  const [editorKey, setEditorKey] = useState(0);

  const [pendingProposal, setPendingProposal] = useState<ProposedChange | null>(null);
  const [applying, setApplying] = useState(false);

  const globalSearch = useOptionalGlobalSearch();
  const editorModeRef = useRef<EditorMode>(editorMode);
  editorModeRef.current = editorMode;

  // Shared local EmbeddingGemma 2 semantic index coordinator (retrieval-document + bounded STS partition)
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

  const [ephemeralSearchQueryRecord, setEphemeralSearchQueryRecord] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [searchQueryLoading, setSearchQueryLoading] = useState(false);
  const [searchQueryError, setSearchQueryError] = useState<string | null>(null);
  const searchQuerySeqRef = useRef(0);
  const searchQueryAbortRef = useRef<AbortController | null>(null);

  const mountedRef = useRef(true);
  const snapshotLoadSeqRef = useRef(0);
  const proposalSeqRef = useRef(0);
  const snapshotRef = useRef<LibrarySnapshot | null>(null);
  const pendingProposalRef = useRef<ProposedChange | null>(null);
  const mutationGuardRef = useRef(new LibraryMutationGuard());
  const selfApplyingRevisionRef = useRef(false);

  pendingProposalRef.current = pendingProposal;

  const loadSnapshot = useCallback(async () => {
    const loadSeq = ++snapshotLoadSeqRef.current;
    if (mountedRef.current) {
      setLoading(true);
      setStorageError(null);
    }
    try {
      const repo = getBrowserLibraryRepository();
      const loaded = await listLibrary(repo);
      if (
        !shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        return;
      }
      snapshotRef.current = loaded;
      setSnapshot(loaded);
      const openPending = pendingProposalRef.current;
      if (openPending && openPending.payload.baseLibraryRevision !== loaded.libraryRevision) {
        proposalSeqRef.current += 1;
        setPendingProposal(null);
        setActionError(
          `STALE: Library moved to revision ${loaded.libraryRevision}; open change proposal targeting revision ${openPending.payload.baseLibraryRevision} was invalidated.`,
        );
      }
    } catch (error) {
      if (
        !shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to open browser-local IndexedDB storage.';
      setStorageError(message);
      snapshotRef.current = null;
      setSnapshot(null);
    } finally {
      if (
        shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSnapshot();
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision(() => {
      if (!mountedRef.current || selfApplyingRevisionRef.current) return;
      proposalSeqRef.current += 1;
      void loadSnapshot();
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [loadSnapshot]);

  // Honor read-only deep navigation /library?concept=<conceptId> from Extraction workbench
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const conceptParam = params.get('concept');
    if (conceptParam && conceptParam.trim().length > 0) {
      setSelectedConceptId(conceptParam);
      setViewMode('concepts');
    }
  }, []);

  // FC-B07: Consume one-shot RAM-only Global Search focus intents for exact concepts/expressions
  const pendingFocusToken = globalSearch?.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (!globalSearch || !snapshot || pendingFocusToken === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (
        candidate,
      ): candidate is Extract<
        typeof candidate,
        { kind: 'lexicon-concept' | 'lexicon-expression' }
      > =>
        candidate.kind === 'lexicon-concept' || candidate.kind === 'lexicon-expression',
    );
    if (!intent) return;

    if (snapshot.libraryGeneration !== intent.expectedGeneration) {
      setActionError(
        'Global Search target belongs to a previous library generation and was not selected.',
      );
      return;
    }

    if (intent.kind === 'lexicon-concept') {
      const targetConcept = snapshot.concepts.find(
        (c) => c.id === intent.conceptId && c.lifecycleStatus !== 'merged',
      );
      if (!targetConcept) {
        setActionError(
          'Global Search target concept is no longer available in this library snapshot.',
        );
        return;
      }
      setActionError(null);
      setSelectedConceptId(targetConcept.id);
      setFocusedExpressionId(null);
      setViewMode('concepts');
      return;
    }

    if (intent.kind === 'lexicon-expression') {
      const targetExpr = snapshot.expressions.find(
        (e) => e.id === intent.expressionId && e.conceptId === intent.conceptId,
      );
      const targetConcept = snapshot.concepts.find(
        (c) => c.id === intent.conceptId && c.lifecycleStatus !== 'merged',
      );
      if (!targetExpr || !targetConcept) {
        setActionError(
          'Global Search target expression is no longer available in this library snapshot.',
        );
        return;
      }
      setActionError(null);
      setSelectedConceptId(targetConcept.id);
      setFocusedExpressionId(targetExpr.id);
      setViewMode('expressions');
    }
  }, [globalSearch, pendingFocusToken, snapshot]);

  // FC-B07: Register unsaved-state navigation guard for open editor or pending change proposal
  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'library-workspace',
      route: '/library',
      hasUnsavedChanges: () =>
        editorModeRef.current.kind !== 'idle' || pendingProposalRef.current !== null,
      summary: () =>
        pendingProposalRef.current
          ? 'Lexicon has a pending change proposal awaiting approval.'
          : 'Lexicon has an open concept/expression editor with unsaved changes.',
    });
  }, [globalSearch]);

  const filteredExpressions = useMemo(() => {
    if (!snapshot) return [];
    return lookupExpressions(snapshot, {
      query: searchQuery,
      mode: lookupMode,
      language: languageFilter,
      role: roleFilter,
    });
  }, [snapshot, searchQuery, lookupMode, languageFilter, roleFilter]);

  const duplicateProjection = useMemo(() => {
    if (!snapshot) return null;
    return projectLexiconDuplicateReview(snapshot);
  }, [snapshot]);

  const selectedConceptDetails = useMemo(() => {
    if (!snapshot || !selectedConceptId) return null;
    const concept = snapshot.concepts.find((c) => c.id === selectedConceptId);
    if (!concept) return null;
    const expressions = snapshot.expressions.filter((e) => e.conceptId === concept.id);
    const siblings = findHomonymSiblings(snapshot, concept.id);
    const relations = snapshot.relations.filter(
      (r) => r.fromConceptId === concept.id || r.toConceptId === concept.id,
    );
    return { concept, expressions, siblings, relations };
  }, [snapshot, selectedConceptId]);

  const trimmedSearchQuery = searchQuery.trim();
  const searchFocusedSpec = useMemo(
    () =>
      buildFocusedTerminologyQueryText({
        surface: trimmedSearchQuery,
        includeContextInDenseQuery: false,
      }),
    [trimmedSearchQuery],
  );

  const searchTargetIdentityKey = `lexicon-search::${languageFilter}::${roleFilter}`;
  const libraryGeneration = snapshot?.libraryGeneration ?? 'none';
  const libraryRevision = snapshot?.libraryRevision ?? -1;
  const activeBackend = activeDocumentScope?.space.backend ?? null;
  const currentIndexVersion = semanticIdx?.indexVersion ?? 0;

  const searchLiveIdentityRef = useRef<SemanticRequestIdentity>({
    requestId: 0,
    rawQuery: trimmedSearchQuery,
    focusedQueryText: searchFocusedSpec.focusedQueryText,
    targetKey: searchTargetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  });

  searchLiveIdentityRef.current = {
    requestId: searchQuerySeqRef.current,
    rawQuery: trimmedSearchQuery,
    focusedQueryText: searchFocusedSpec.focusedQueryText,
    targetKey: searchTargetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  };

  useEffect(() => {
    searchQueryAbortRef.current?.abort();
    searchQueryAbortRef.current = null;
    searchQuerySeqRef.current += 1;
    setEphemeralSearchQueryRecord(null);
    setSearchQueryError(null);
    setSearchQueryLoading(false);
  }, [
    trimmedSearchQuery,
    languageFilter,
    roleFilter,
    libraryGeneration,
    libraryRevision,
    activeBackend,
    currentIndexVersion,
    activeDocumentScopeKey,
    localRuntimeReady,
  ]);

  useEffect(() => {
    return () => {
      searchQueryAbortRef.current?.abort();
      searchQueryAbortRef.current = null;
      searchQuerySeqRef.current += 1;
    };
  }, []);

  const handleRunLexiconSemanticSearch = async () => {
    if (
      !trimmedSearchQuery ||
      !semanticIdx?.embedFocusedQuery ||
      !localRuntimeReady
    ) {
      return;
    }
    searchQueryAbortRef.current?.abort();
    const controller = new AbortController();
    searchQueryAbortRef.current = controller;
    const seq = ++searchQuerySeqRef.current;

    const capturedIdentity: SemanticRequestIdentity = {
      ...searchLiveIdentityRef.current,
      requestId: seq,
    };
    searchLiveIdentityRef.current = capturedIdentity;

    setSearchQueryLoading(true);
    setSearchQueryError(null);
    try {
      const langHint =
        languageFilter === 'en' || languageFilter === 'tr'
          ? languageFilter
          : 'undetermined';
      const rec = await semanticIdx.embedFocusedQuery(
        searchFocusedSpec.focusedQueryText,
        langHint,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !isSemanticRequestIdentityFresh(capturedIdentity, {
          ...searchLiveIdentityRef.current,
          requestId: searchQuerySeqRef.current,
        })
      ) {
        return;
      }
      setEphemeralSearchQueryRecord(rec);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== searchQuerySeqRef.current
      ) {
        return;
      }
      setEphemeralSearchQueryRecord(null);
      setSearchQueryError(
        err instanceof Error
          ? err.message
          : 'Could not compute local semantic query vector; contextual lexical matches stay active.',
      );
    } finally {
      if (seq === searchQuerySeqRef.current) {
        setSearchQueryLoading(false);
      }
    }
  };

  const contextualSearchReport = useMemo(() => {
    if (!snapshot || !trimmedSearchQuery) return null;
    return retrieveTerminologyMatchesWithCoverage({
      surface: trimmedSearchQuery,
      snapshot,
      includeContextLexicalFields: true,
      includeArchived: false,
      languageFilter,
      roleFilter,
      embeddingIndex: semanticIndex ?? undefined,
      documentScope: activeDocumentScope,
      queryEmbedding: ephemeralSearchQueryRecord,
      topK: 6,
    });
  }, [
    snapshot,
    trimmedSearchQuery,
    languageFilter,
    roleFilter,
    semanticIndex,
    currentIndexVersion,
    activeDocumentScope,
    ephemeralSearchQueryRecord,
  ]);


  const handlePropose = async (payload: ChangePayload) => {
    if (!snapshot || mutationGuardRef.current.isApplying()) return;
    const proposalSeq = ++proposalSeqRef.current;
    const capturedRevision = snapshot.libraryRevision;
    setActionError(null);
    setStatusNotice(null);
    const proposal = await proposeChange(snapshot, payload);
    if (
      !shouldApplyLibraryProposal({
        mounted: mountedRef.current,
        applying: mutationGuardRef.current.isApplying(),
        capturedSeq: proposalSeq,
        currentSeq: proposalSeqRef.current,
        capturedRevision,
        currentRevision: snapshotRef.current?.libraryRevision ?? null,
      })
    ) {
      return;
    }
    setPendingProposal(proposal);
  };

  const handleAssertExpression = async (expression: Expression) => {
    if (!snapshot || mutationGuardRef.current.isApplying()) return;
    setActionError(null);
    setStatusNotice(null);
    const now = new Date().toISOString();
    try {
      await handlePropose({
        schemaVersion: 2,
        libraryGeneration: snapshot.libraryGeneration,
        batchId: crypto.randomUUID(),
        baseLibraryRevision: snapshot.libraryRevision,
        ops: [
          {
            kind: 'assertExpression',
            opId: crypto.randomUUID(),
            id: expression.id,
            expectedRevision: expression.revision,
            assertion: createAssertionRecord({
              id: crypto.randomUUID(),
              expressionId: expression.id,
              value: expression.text,
              recordRevision: expression.revision + 1,
              assertedAt: now,
            }),
          },
        ],
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setActionError(error instanceof Error ? error.message : 'Unable to propose assertion.');
    }
  };

  const handleApproveAndSave = async () => {
    const proposalToCommit = pendingProposal;
    if (!proposalToCommit || !mutationGuardRef.current.tryAcquireApply()) return;
    selfApplyingRevisionRef.current = true;
    proposalSeqRef.current += 1;
    setApplying(true);
    setActionError(null);
    setStatusNotice(null);
    try {
      const repo = getBrowserLibraryRepository();
      const approval = approveChange(proposalToCommit);
      const result = await applyChange(repo, proposalToCommit, approval);

      if (!mountedRef.current) return;

      if (result.status === 'applied' || result.status === 'replay') {
        setPendingProposal(null);
        setEditorMode({ kind: 'idle' });
        await loadSnapshot();
        if (!mountedRef.current) return;
        setStatusNotice(
          result.status === 'applied'
            ? `Saved approved change locally (library revision ${result.revision}).`
            : `Change batch already recorded at revision ${result.revision} (idempotent replay).`,
        );
      } else {
        setPendingProposal(null);
        if (result.status === 'conflict') {
          await loadSnapshot();
          if (!mountedRef.current) return;
        }
        setActionError(`${result.status.toUpperCase()}: ${result.reason}`);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setPendingProposal(null);
      setActionError(
        error instanceof Error ? error.message : 'Unexpected error while saving approved change.',
      );
    } finally {
      selfApplyingRevisionRef.current = false;
      mutationGuardRef.current.releaseApply();
      if (mountedRef.current) {
        setApplying(false);
      }
    }
  };

  const storageUnavailable = Boolean(storageError) || loading || !snapshot;

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container-wide">
        <div className="workspace-header">
          <div>
            <p className="eyebrow">LEXICON</p>
            <h1>Manage your terminology</h1>
            <p className="muted small">
              A concept is a scientific meaning. Add translations, abbreviations and variants to the
              same meaning.
            </p>
          </div>
          <div className="row-inline">
            <Link href="/exchange" className="btn" data-testid="nav-import-terms-link">
              Import terms
            </Link>
            <Link href="/enrichment" className="btn" data-testid="nav-enrichment-link">
              Source Enrichment
            </Link>
            <button
              type="button"
              className="btn"
              onClick={() => void loadSnapshot()}
              disabled={loading}
            >
              Refresh snapshot
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={storageUnavailable || applying}
              onClick={() => {
                if (mutationGuardRef.current.isApplying()) return;
                setActionError(null);
                setEditorMode({ kind: 'create-concept' });
                setEditorKey((k) => k + 1);
              }}
            >
              New concept
            </button>
          </div>
        </div>

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>Local storage unavailable:</strong> {storageError}. TermForge never silently
            falls back to in-memory storage; resolve browser storage permissions before saving.
          </div>
        )}

        {actionError && (
          <div className="banner banner-error" role="alert">
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>Write rejected:</strong> {actionError}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setActionError(null);
                  void loadSnapshot();
                }}
              >
                Reload latest revision
              </button>
            </div>
          </div>
        )}

        {statusNotice && (
          <div className="banner banner-success" role="status">
            {statusNotice}
          </div>
        )}

        {snapshot && (
          <div className="metrics-strip">
            <div className="metric-chip" data-testid="library-revision">
              <span>Revision</span>
              <strong>Rev {snapshot.libraryRevision}</strong>
            </div>
            <div className="metric-chip">
              <span>Concepts</span>
              <strong>{snapshot.concepts.length}</strong>
            </div>
            <div className="metric-chip">
              <span>Expressions</span>
              <strong>{snapshot.expressions.length}</strong>
            </div>
            <div className="metric-chip">
              <span>Relations</span>
              <strong>{snapshot.relations.length}</strong>
            </div>
            <div className="metric-chip">
              <span>Duplicate clusters</span>
              <strong data-testid="duplicate-cluster-count">
                {duplicateProjection?.clusters.length ?? 0}
              </strong>
            </div>
            <div className="metric-chip">
              <span>User-confirmed</span>
              <strong>{snapshot.assertions.length}</strong>
            </div>
            <div className="metric-chip">
              <span>Retained sources</span>
              <strong>{snapshot.documents.length}</strong>
            </div>
          </div>
        )}

        {selectedConceptDetails && (
          <FocusedConceptInspectionBanner
            details={selectedConceptDetails}
            onAddExpression={(concept) => {
              setEditorMode({ kind: 'add-expression', concept });
              setEditorKey((k) => k + 1);
            }}
            onEditMetadata={(concept) => {
              setEditorMode({ kind: 'edit-concept-metadata', concept });
              setEditorKey((k) => k + 1);
            }}
            onClearFocus={() => {
              setSelectedConceptId(null);
              setFocusedExpressionId(null);
            }}
            onSelectSiblingConcept={(conceptId) => {
              setSelectedConceptId(conceptId);
              setFocusedExpressionId(null);
            }}
          />
        )}

        {focusedExpressionId && selectedConceptDetails && (() => {
          const focusedExpr = selectedConceptDetails.expressions.find(
            (e) => e.id === focusedExpressionId,
          );
          if (!focusedExpr) return null;
          return (
            <div
              className="banner banner-info focused-record-highlight"
              role="status"
              data-testid="lexicon-focused-expression-banner"
              data-expression-id={focusedExpr.id}
            >
              <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span>
                  <strong>Focused Expression (read-only):</strong>{' '}
                  <span className="mono">{focusedExpr.text}</span>{' '}
                  <span className="tag">{focusedExpr.role}</span>{' '}
                  <span className="tag tag-mono">{formatLanguageUse(focusedExpr.language)}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setFocusedExpressionId(null)}
                >
                  Clear highlight
                </button>
              </div>
            </div>
          );
        })()}

        <div className="lexicon-split-grid">
          <div className="stack-md">
            <section className="panel" aria-label="Library records">
              <div className="toolbar" style={{ alignItems: 'flex-end' }}>
                <div className="field field-grow">
                  <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                    <label htmlFor="library-search">
                      {lookupMode === 'case-insensitive-view'
                        ? 'Find a term (ordinary word search · case-insensitive)'
                        : 'Find a term (exact scientific match · case & symbols)'}
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm btn-subtle"
                      data-testid="lexicon-exact-scientific-match-toggle"
                      disabled={storageUnavailable}
                      onClick={() =>
                        setLookupMode((prev) =>
                          prev === 'case-insensitive-view' ? 'substring' : 'case-insensitive-view',
                        )
                      }
                    >
                      {lookupMode === 'case-insensitive-view'
                        ? 'Switch to Exact scientific match (case & symbols)'
                        : 'Switch to Ordinary word search (case-insensitive)'}
                    </button>
                  </div>
                  <input
                    id="library-search"
                    type="search"
                    className="input"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search preferred terms and variants, e.g., TNF-α, p53, PD..."
                    disabled={storageUnavailable}
                  />
                </div>

                <div className="field">
                  <label htmlFor="library-lookup-mode">Lookup mode</label>
                  <select
                    id="library-lookup-mode"
                    className="select"
                    value={lookupMode}
                    onChange={(event) => setLookupMode(event.target.value as LookupMode)}
                    disabled={storageUnavailable}
                  >
                    <option value="substring">Literal substring (case-sensitive)</option>
                    <option value="exact">Exact surface (case-sensitive)</option>
                    <option value="prefix">Prefix (case-sensitive)</option>
                    <option value="case-insensitive-view">
                      Case-insensitive view (search-only)
                    </option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="library-lang-filter">Language filter</label>
                  <select
                    id="library-lang-filter"
                    className="select"
                    value={languageFilter}
                    onChange={(event) => setLanguageFilter(event.target.value as LanguageFilter)}
                    disabled={storageUnavailable}
                  >
                    <option value="all">All languages</option>
                    <option value="en">English (en / US / GB)</option>
                    <option value="tr">Turkish (tr)</option>
                    <option value="shared">Shared</option>
                    <option value="undetermined">Undetermined</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="library-role-filter">Role filter</label>
                  <select
                    id="library-role-filter"
                    className="select"
                    value={roleFilter}
                    onChange={(event) => setRoleFilter(event.target.value as 'all' | ExpressionRole)}
                    disabled={storageUnavailable}
                  >
                    <option value="all">All roles</option>
                    {EXPRESSION_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="tabs" role="tablist" aria-label="Library view mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'concepts'}
                    className="tab-btn"
                    onClick={() => setViewMode('concepts')}
                  >
                    Concepts
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'expressions'}
                    className="tab-btn"
                    onClick={() => setViewMode('expressions')}
                  >
                    Expressions
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-testid="lexicon-tab-duplicates"
                    aria-selected={viewMode === 'duplicates'}
                    className="tab-btn"
                    onClick={() => setViewMode('duplicates')}
                  >
                    Duplicate Review ({duplicateProjection?.clusters.length ?? 0})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-testid="lexicon-tab-graph"
                    aria-selected={viewMode === 'graph'}
                    className="tab-btn"
                    onClick={() => setViewMode('graph')}
                  >
                    Concept Graph ({snapshot?.relations.length ?? 0})
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="empty-state">
                  <p>Loading local IndexedDB snapshot…</p>
                </div>
              ) : !snapshot ? (
                <div className="empty-state">
                  <h3>Library inaccessible</h3>
                  <p>Local IndexedDB could not be opened.</p>
                </div>
              ) : viewMode === 'duplicates' ? (
                <DuplicateReviewPanel
                  snapshot={snapshot}
                  selectedConceptId={selectedConceptId}
                  embeddingIndex={semanticIndex ?? undefined}
                  indexVersion={currentIndexVersion}
                  activeDocumentScope={activeDocumentScope}
                  runtimeReady={localRuntimeReady}
                  onEmbedFocusedQuery={semanticIdx?.embedFocusedQuery}
                  disabled={storageUnavailable || applying}
                  onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                  onPropose={handlePropose}
                />
              ) : viewMode === 'graph' ? (
                <div className="stack-md">
                  <div className="collapsible-drawer stack-sm">
                    <div className="collapsible-drawer-header">
                      <div>
                        <strong className="small">
                          Local Semantic Neighbor Advisory (
                          {semanticIdx && semanticIdx.state.stsSummary.indexedCount > 0
                            ? `STS Vectors Ready: ${semanticIdx.state.stsSummary.indexedCount} concepts`
                            : 'Deterministic Lexical Active'}
                          )
                        </strong>
                        <p className="muted small" style={{ margin: 0 }}>
                          Concept Graph comparisons use compatible local EmbeddingGemma 2{' '}
                          <span className="mono">sts-similarity</span> vectors when computed for
                          this bounded scope, and fall back to deterministic lexical similarity
                          otherwise (never mixing retrieval vectors or paid remote APIs).
                        </p>
                      </div>
                      {semanticIdx && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="lexicon-compute-sts-btn"
                          disabled={
                            !localRuntimeReady ||
                            semanticIdx.state.stsSummary.runningCount > 0 ||
                            snapshot.concepts.length === 0
                          }
                          onClick={() =>
                            void semanticIdx.buildBoundedStsVectors({ maxConcepts: 80 })
                          }
                          title={
                            localRuntimeReady
                              ? 'Compute bounded symmetric sts-similarity vectors for active concepts (max 80)'
                              : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
                          }
                        >
                          {semanticIdx.state.stsSummary.runningCount > 0
                            ? 'Computing STS…'
                            : 'Compute bounded STS vectors'}
                        </button>
                      )}
                    </div>
                  </div>
                  <ConceptGraphPanel
                    snapshot={snapshot}
                    selectedConceptId={selectedConceptId}
                    embeddingIndex={semanticIndex ?? undefined}
                    indexVersion={semanticIdx?.indexVersion ?? 0}
                    stsScope={semanticIdx?.state.activeStsScope ?? null}
                    disabled={storageUnavailable || applying}
                    onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                    onPropose={handlePropose}
                  />
                </div>
              ) : snapshot.concepts.length === 0 ? (
                <div className="empty-state">
                  <h3>Your terminology library is empty</h3>
                  <p>
                    No concepts or expressions are stored in this browser origin yet. Create your
                    first concept manually or review candidates from local scientific text.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={storageUnavailable || applying}
                    onClick={() => {
                      if (mutationGuardRef.current.isApplying()) return;
                      setEditorMode({ kind: 'create-concept' });
                      setEditorKey((k) => k + 1);
                    }}
                  >
                    Create first concept
                  </button>
                </div>
              ) : (
                <div className="stack-md">
                  {contextualSearchReport && (
                    <div
                      className="collapsible-drawer stack-sm"
                      data-testid="lexicon-contextual-retrieval-panel"
                    >
                      <div
                        className="row-inline"
                        style={{
                          justifyContent: 'space-between',
                          gap: '0.5rem',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <strong className="small">
                            Contextual &amp; Related Concepts Advisory (Domain, Definition &amp;
                            Local Hybrid RRF)
                          </strong>
                          <div
                            className="muted small"
                            data-testid="lexicon-contextual-retrieval-coverage"
                          >
                            {contextualSearchReport.mode === 'hybrid-rrf'
                              ? `Hybrid RRF (k=60) active: ${contextualSearchReport.coverage.denseIndexedCount}/${contextualSearchReport.coverage.totalEligibleCount} filter-eligible active concepts dense-indexed (${contextualSearchReport.coverage.denseMissingCount} lexical-only).`
                              : `Exact & deterministic contextual lexical retrieval active across ${contextualSearchReport.coverage.totalEligibleCount} filter-eligible active concepts (direct lookup mode "${lookupMode}" above remains strict).`}
                            {contextualSearchReport.denseRejectionReason && (
                              <span style={{ color: 'var(--d-warning)', marginLeft: '0.35rem' }}>
                                ({contextualSearchReport.denseRejectionReason})
                              </span>
                            )}
                          </div>
                        </div>
                        {semanticIdx?.embedFocusedQuery && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            data-testid="lexicon-run-semantic-search-btn"
                            disabled={
                              !localRuntimeReady ||
                              !trimmedSearchQuery ||
                              searchQueryLoading
                            }
                            onClick={() => void handleRunLexiconSemanticSearch()}
                            title={
                              localRuntimeReady
                                ? 'Compute an ephemeral local query vector for RRF hybrid retrieval over filter-eligible Lexicon concepts'
                                : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
                            }
                          >
                            {searchQueryLoading
                              ? 'Embedding query…'
                              : ephemeralSearchQueryRecord
                                ? 'Re-run local semantic RRF'
                                : 'Run local semantic RRF'}
                          </button>
                        )}
                      </div>

                      {searchQueryError && (
                        <p
                          className="small"
                          style={{ color: 'var(--danger)', margin: 0 }}
                        >
                          {searchQueryError}
                        </p>
                      )}

                      {contextualSearchReport.suggestions.length === 0 ? (
                        <p className="muted small" style={{ margin: 0 }}>
                          No contextual or semantic concept matches above threshold for active
                          language/role filters.
                        </p>
                      ) : (
                        <div className="stack-xs">
                          {contextualSearchReport.suggestions.map((sug) => {
                            const isExactTier = sug.exactMatchTier !== 'none';
                            return (
                              <div
                                key={sug.conceptId}
                                data-testid={`lexicon-contextual-hit-${sug.conceptId}`}
                                className="row-inline"
                                style={{
                                  justifyContent: 'space-between',
                                  alignItems: 'flex-start',
                                  gap: '0.5rem',
                                  flexWrap: 'wrap',
                                  padding: '0.45rem 0.6rem',
                                  borderRadius: '4px',
                                  backgroundColor: '#ffffff',
                                  border: '1px solid var(--d-border)',
                                  fontSize: '0.8rem',
                                }}
                              >
                                <div className="stack-xs" style={{ flex: 1, minWidth: '220px' }}>
                                  <div
                                    className="row-inline"
                                    style={{ gap: '0.35rem', flexWrap: 'wrap' }}
                                  >
                                    <strong>{sug.preferredLabel}</strong>
                                    <span className="muted">({sug.domain})</span>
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
                                            ? {
                                                backgroundColor: '#eff6ff',
                                                color: '#1e40af',
                                              }
                                            : undefined
                                      }
                                    >
                                      {sug.exactCaseMatched
                                        ? 'Exact scientific match'
                                        : isExactTier
                                          ? `Surface tier: ${sug.exactMatchTier}`
                                          : 'Contextual / related advisory'}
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
                                  {sug.definitionText && (
                                    <div className="small muted">
                                      <strong>Definition:</strong>{' '}
                                      {sug.definitionText.length > 150
                                        ? `${sug.definitionText.slice(0, 150)}…`
                                        : sug.definitionText}
                                    </div>
                                  )}
                                </div>
                                <div className="row-inline" style={{ gap: '0.35rem' }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    data-testid={`lexicon-contextual-inspect-${sug.conceptId}`}
                                    onClick={() => {
                                      setSelectedConceptId(sug.conceptId);
                                      if (sug.expressionId && viewMode === 'expressions') {
                                        setFocusedExpressionId(sug.expressionId);
                                      } else {
                                        setFocusedExpressionId(null);
                                      }
                                    }}
                                  >
                                    Inspect concept
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <ExpressionList
                    viewMode={viewMode}
                    snapshot={snapshot}
                    filteredExpressions={filteredExpressions}
                    selectedConceptId={selectedConceptId}
                    disabled={storageUnavailable}
                    onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                    onAddExpression={(concept) => {
                      setActionError(null);
                      setSelectedConceptId(concept.id);
                      setEditorMode({ kind: 'add-expression', concept });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditConceptMetadata={(concept) => {
                      setActionError(null);
                      setSelectedConceptId(concept.id);
                      setEditorMode({ kind: 'edit-concept-metadata', concept });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditExpression={(expression) => {
                      setActionError(null);
                      setSelectedConceptId(expression.conceptId);
                      setEditorMode({ kind: 'edit-expression', expression });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditLexicalMetadata={(expression) => {
                      setActionError(null);
                      setSelectedConceptId(expression.conceptId);
                      setEditorMode({ kind: 'edit-expression-lexical-metadata', expression });
                      setEditorKey((k) => k + 1);
                    }}
                    onAssertExpression={(expression) => void handleAssertExpression(expression)}
                  />
                </div>
              )}
            </section>

            {snapshot && (
              <CurationPanel
                snapshot={snapshot}
                disabled={storageUnavailable || applying}
                onPropose={handlePropose}
              />
            )}
          </div>

          {snapshot ? (
            <ConceptEditor
              key={`${editorMode.kind}-${editorKey}`}
              mode={editorMode}
              snapshot={snapshot}
              disabled={storageUnavailable}
              onCancel={() => setEditorMode({ kind: 'idle' })}
              onPropose={handlePropose}
              onValidationError={(msg) => setActionError(msg)}
              onSwitchToAddExpression={(targetConcept) => {
                setActionError(null);
                setSelectedConceptId(targetConcept.id);
                setEditorMode({ kind: 'add-expression', concept: targetConcept });
                setEditorKey((k) => k + 1);
              }}
            />
          ) : (
            <section className="panel">
              <p className="status-label">EDITOR PANEL</p>
              <h2>Storage required</h2>
              <p className="muted small">Editing is disabled until IndexedDB is accessible.</p>
            </section>
          )}
        </div>
      </main>

      <ChangeApprovalDialog
        proposal={pendingProposal}
        busy={applying}
        onApprove={() => void handleApproveAndSave()}
        onCancel={() => setPendingProposal(null)}
      />
    </>
  );
}

