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
  ScopedSemanticEmbeddingIndex,
  buildEmbeddingBatchItems,
} from '@/application/semantic-similarity';
import {
  DEFAULT_GEMINI_EMBEDDING_DIMENSION,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  type EmbeddingVectorEntry,
} from '@/domain/semantic-embeddings';
import { AppHeader } from '@/components/AppHeader';
import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';
import type { ChangePayload, ProposedChange } from '@/domain/changes';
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
import {
  LibraryMutationGuard,
  shouldApplyLibraryProposal,
  shouldApplyLibrarySnapshot,
} from './library-guards';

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
  const [editorMode, setEditorMode] = useState<EditorMode>({ kind: 'idle' });
  const [editorKey, setEditorKey] = useState(0);

  const [pendingProposal, setPendingProposal] = useState<ProposedChange | null>(null);
  const [applying, setApplying] = useState(false);

  // PR11/PR12: Session-scoped Gemini Embedding 2 index for Lexicon semantic similarity & graph proposals
  const [semanticIndex, setSemanticIndex] = useState<ScopedSemanticEmbeddingIndex | null>(null);
  const [embeddingConsent, setEmbeddingConsent] = useState(false);
  const [computingEmbeddings, setComputingEmbeddings] = useState(false);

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

  const handleComputeLexiconEmbeddings = async () => {
    if (!snapshot || !embeddingConsent) return;
    setComputingEmbeddings(true);
    setActionError(null);
    setStatusNotice(null);
    try {
      const items = buildEmbeddingBatchItems(snapshot, []).slice(0, 64);
      if (items.length === 0) {
        setStatusNotice('No active expressions available for embedding computation.');
        return;
      }
      const res = await fetch('/api/embeddings/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userConsented: true,
          modelId: DEFAULT_GEMINI_EMBEDDING_MODEL,
          outputDimensionality: DEFAULT_GEMINI_EMBEDDING_DIMENSION,
          items,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(
          data.errorMessage || data.error || `Gemini Embedding 2 request failed (${res.status})`,
        );
      }
      const idx = new ScopedSemanticEmbeddingIndex();
      idx.ingestValidatedRecords((data.records ?? data.entries ?? []) as EmbeddingVectorEntry[]);
      setSemanticIndex(idx);
      setStatusNotice(
        `Computed ${idx.size()} Gemini Embedding 2 vectors (${data.modelId} · ${data.dimension}d) in browser session RAM.`,
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to compute Gemini Embedding 2 vectors.',
      );
    } finally {
      setComputingEmbeddings(false);
    }
  };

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
              disabled={storageUnavailable}
              onClick={() => {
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
          <section
            className="banner banner-info stack-sm"
            aria-label="Focused concept inspection"
            data-testid="focused-concept-banner"
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div>
                <strong>Inspecting concept {selectedConceptDetails.concept.id.slice(0, 8)}</strong>{' '}
                <span className="tag tag-mono">rev {selectedConceptDetails.concept.revision}</span>{' '}
                <span className="tag tag-mono">
                  {selectedConceptDetails.concept.lifecycleStatus}
                </span>{' '}
                <span className="muted small">
                  (read-only inspection; no automatic link or edit applied)
                </span>
              </div>
              <div className="row-inline">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEditorMode({
                      kind: 'add-expression',
                      concept: selectedConceptDetails.concept,
                    });
                    setEditorKey((k) => k + 1);
                  }}
                >
                  + Add expression
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEditorMode({
                      kind: 'edit-concept-metadata',
                      concept: selectedConceptDetails.concept,
                    });
                    setEditorKey((k) => k + 1);
                  }}
                >
                  Edit metadata
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSelectedConceptId(null)}
                >
                  Clear focus
                </button>
              </div>
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              {selectedConceptDetails.expressions.map((expr) => (
                <span key={expr.id} className="tag" style={{ gap: '0.3rem' }}>
                  <strong>{expr.text}</strong>
                  <span>
                    ({formatLanguageUse(expr.language)} · {expr.role})
                  </span>
                </span>
              ))}
            </div>
            {selectedConceptDetails.concept.subjectFields.length > 0 && (
              <div className="row-inline small">
                <span className="muted">Subject fields:</span>
                {selectedConceptDetails.concept.subjectFields.map((sf) => (
                  <span key={sf} className="tag tag-accent">
                    {sf}
                  </span>
                ))}
              </div>
            )}
            {selectedConceptDetails.siblings.length > 0 && (
              <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                <span className="tag tag-amber">Homonym siblings (distinct concepts):</span>
                {selectedConceptDetails.siblings.map((sib) => (
                  <button
                    key={`${sib.sharedSurface}:${sib.conceptId}`}
                    type="button"
                    className="btn btn-sm btn-subtle mono"
                    onClick={() => setSelectedConceptId(sib.conceptId)}
                  >
                    {sib.sharedSurface} → {sib.conceptId.slice(0, 8)}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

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
                          Optional Gemini Embedding 2 Semantic Neighbor Proposals (PR11/PR12)
                        </strong>
                        <p className="muted small" style={{ margin: 0 }}>
                          Opt-in to send up to 64 active Lexicon surface strings to Gemini Embedding
                          2 (<code>{DEFAULT_GEMINI_EMBEDDING_MODEL}</code>) to project advisory
                          semantic similarity edges in the Concept Graph.
                        </p>
                      </div>
                      <div className="row-inline">
                        <label className="checkbox-row small">
                          <input
                            type="checkbox"
                            data-testid="lexicon-embedding-consent-checkbox"
                            checked={embeddingConsent}
                            onChange={(e) => setEmbeddingConsent(e.target.checked)}
                          />
                          <span>Consent to send active Lexicon terms</span>
                        </label>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="lexicon-compute-embeddings-btn"
                          disabled={!embeddingConsent || computingEmbeddings}
                          onClick={() => void handleComputeLexiconEmbeddings()}
                        >
                          {computingEmbeddings
                            ? 'Computing vectors…'
                            : semanticIndex
                              ? `Refresh Vectors (${semanticIndex.size()})`
                              : 'Compute Gemini Embedding 2'}
                        </button>
                      </div>
                    </div>
                  </div>
                  <ConceptGraphPanel
                    snapshot={snapshot}
                    selectedConceptId={selectedConceptId}
                    embeddingIndex={semanticIndex ?? undefined}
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
                    onClick={() => {
                      setEditorMode({ kind: 'create-concept' });
                      setEditorKey((k) => k + 1);
                    }}
                  >
                    Create first concept
                  </button>
                </div>
              ) : (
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

