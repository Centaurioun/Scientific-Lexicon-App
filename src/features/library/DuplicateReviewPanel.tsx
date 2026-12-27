'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createHomonymOverrideDecisionOp,
  projectLexiconDuplicateReview,
  type LexiconDuplicateCluster,
  type LexiconDuplicateClusterKind,
} from '@/application/library';
import {
  buildFocusedTerminologyQueryText,
  formatOptionalScopeKey,
  isSemanticRequestIdentityFresh,
  resolvePreferredConceptLabel,
  retrieveTerminologyMatchesWithCoverage,
  type ScopedSemanticEmbeddingIndex,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import { formatLanguageUse, type Expression, type LibrarySnapshot } from '@/domain/schema';
import type {
  EmbeddingIndexScopeKey,
  ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';

export interface DuplicateReviewPanelProps {
  snapshot: LibrarySnapshot;
  selectedConceptId?: string | null;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  indexVersion?: number;
  activeDocumentScope?: EmbeddingIndexScopeKey | null;
  runtimeReady?: boolean;
  onEmbedFocusedQuery?: (
    queryText: string,
    language?: string,
    signal?: AbortSignal,
  ) => Promise<ValidatedEmbeddingRecord>;
  disabled?: boolean;
  onPropose: (payload: ChangePayload) => Promise<void>;
  onSelectConcept: (conceptId: string) => void;
}

const KIND_LABELS = {
  'same-concept-exact-duplicate': 'audit28.duplicate.same',
  'cross-concept-exact-duplicate': 'audit28.duplicate.cross',
  'safe-case-variant-cluster': 'audit28.duplicate.safe',
  'historical-inactive-duplicate': 'audit28.duplicate.inactive',
} as const satisfies Record<LexiconDuplicateClusterKind, string>;

const KIND_BADGE_COLORS: Record<LexiconDuplicateClusterKind, string> = {
  'same-concept-exact-duplicate': '#991b1b',
  'cross-concept-exact-duplicate': '#92400e',
  'safe-case-variant-cluster': '#1e40af',
  'historical-inactive-duplicate': '#475569',
};

const KIND_BADGE_BG: Record<LexiconDuplicateClusterKind, string> = {
  'same-concept-exact-duplicate': '#fef2f2',
  'cross-concept-exact-duplicate': '#fffbeb',
  'safe-case-variant-cluster': '#eff6ff',
  'historical-inactive-duplicate': '#f1f5f9',
};

export function DuplicateReviewPanel({
  snapshot,
  selectedConceptId = null,
  embeddingIndex,
  indexVersion = 0,
  activeDocumentScope = null,
  runtimeReady = false,
  onEmbedFocusedQuery,
  disabled = false,
  onPropose,
  onSelectConcept,
}: DuplicateReviewPanelProps) {
  const {t}=useUiLocale();
  const [filterKind, setFilterKind] = useState<'all' | LexiconDuplicateClusterKind>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [homonymNoteByCluster, setHomonymNoteByCluster] = useState<Record<string, string>>({});
  const [targetConceptByCluster, setTargetConceptByCluster] = useState<Record<string, string>>({});
  const [deferredNoticeByCluster, setDeferredNoticeByCluster] = useState<Record<string, string>>({});

  const activeConcepts = useMemo(
    () => snapshot.concepts.filter((c) => c.lifecycleStatus === 'active'),
    [snapshot.concepts],
  );

  const [advisoryFocusConceptId, setAdvisoryFocusConceptId] = useState<string>(() => {
    if (selectedConceptId && snapshot.concepts.some((c) => c.id === selectedConceptId && c.lifecycleStatus === 'active')) {
      return selectedConceptId;
    }
    return snapshot.concepts.find((c) => c.lifecycleStatus === 'active')?.id ?? '';
  });

  useEffect(() => {
    if (
      selectedConceptId &&
      activeConcepts.some((c) => c.id === selectedConceptId)
    ) {
      setAdvisoryFocusConceptId(selectedConceptId);
    } else if (
      advisoryFocusConceptId &&
      !activeConcepts.some((c) => c.id === advisoryFocusConceptId)
    ) {
      setAdvisoryFocusConceptId(activeConcepts[0]?.id ?? '');
    }
  }, [selectedConceptId, activeConcepts, advisoryFocusConceptId]);

  const [ephemeralAdvisoryQueryRecord, setEphemeralAdvisoryQueryRecord] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [advisoryQueryLoading, setAdvisoryQueryLoading] = useState(false);
  const [advisoryQueryError, setAdvisoryQueryError] = useState<string | null>(null);
  const advisoryQuerySeqRef = useRef(0);
  const advisoryQueryAbortRef = useRef<AbortController | null>(null);

  const review = useMemo(() => projectLexiconDuplicateReview(snapshot), [snapshot]);

  const activeExpressionsByConcept = useMemo(() => {
    const map = new Map<string, Expression[]>();
    for (const expr of snapshot.expressions) {
      if (expr.lifecycleStatus !== 'active') continue;
      const list = map.get(expr.conceptId) ?? [];
      list.push(expr);
      map.set(expr.conceptId, list);
    }
    return map;
  }, [snapshot.expressions]);

  const activeDefinitionsByConcept = useMemo(() => {
    const map = new Map<string, string[]>();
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
  }, [snapshot.concepts]);

  const evidenceCountByConcept = useMemo(() => {
    const exprToConcept = new Map<string, string>();
    for (const expr of snapshot.expressions) {
      exprToConcept.set(expr.id, expr.conceptId);
    }
    const map = new Map<string, number>();
    for (const ev of snapshot.evidence ?? []) {
      if (ev.targetKind === 'concept-metadata') {
        map.set(ev.targetId, (map.get(ev.targetId) ?? 0) + 1);
      } else if (ev.targetKind === 'expression') {
        const cid = exprToConcept.get(ev.targetId);
        if (cid) {
          map.set(cid, (map.get(cid) ?? 0) + 1);
        }
      }
    }
    return map;
  }, [snapshot.evidence, snapshot.expressions]);

  const focusedAdvisoryConcept = useMemo(
    () => activeConcepts.find((c) => c.id === advisoryFocusConceptId) ?? activeConcepts[0] ?? null,
    [activeConcepts, advisoryFocusConceptId],
  );

  const focusedAdvisoryLabel = useMemo(() => {
    if (!focusedAdvisoryConcept) return '';
    return resolvePreferredConceptLabel(
      focusedAdvisoryConcept,
      activeExpressionsByConcept.get(focusedAdvisoryConcept.id) ?? [],
    );
  }, [focusedAdvisoryConcept, activeExpressionsByConcept]);

  const focusedAdvisoryQuerySpec = useMemo(() => {
    if (!focusedAdvisoryConcept) {
      return buildFocusedTerminologyQueryText({ surface: '' });
    }
    const defs = activeDefinitionsByConcept.get(focusedAdvisoryConcept.id) ?? [];
    return buildFocusedTerminologyQueryText({
      surface: focusedAdvisoryLabel,
      includeContextInDenseQuery: true,
      domainContext: focusedAdvisoryConcept.subjectFields.join(', '),
      definitionSnippet: defs[0],
    });
  }, [focusedAdvisoryConcept, focusedAdvisoryLabel, activeDefinitionsByConcept]);

  const scopeKeyString = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const advisoryTargetKey = `dup-advisory::${focusedAdvisoryConcept?.id ?? 'none'}`;
  const libraryGeneration = snapshot.libraryGeneration;
  const libraryRevision = snapshot.libraryRevision;
  const activeBackend = activeDocumentScope?.space.backend ?? null;

  const advisoryIdentityRef = useRef<SemanticRequestIdentity>({
    requestId: 0,
    rawQuery: focusedAdvisoryLabel,
    focusedQueryText: focusedAdvisoryQuerySpec.focusedQueryText,
    targetKey: advisoryTargetKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion,
    documentScopeKey: scopeKeyString,
  });

  advisoryIdentityRef.current = {
    requestId: advisoryQuerySeqRef.current,
    rawQuery: focusedAdvisoryLabel,
    focusedQueryText: focusedAdvisoryQuerySpec.focusedQueryText,
    targetKey: advisoryTargetKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion,
    documentScopeKey: scopeKeyString,
  };

  useEffect(() => {
    advisoryQueryAbortRef.current?.abort();
    advisoryQueryAbortRef.current = null;
    advisoryQuerySeqRef.current += 1;
    setEphemeralAdvisoryQueryRecord(null);
    setAdvisoryQueryError(null);
    setAdvisoryQueryLoading(false);
  }, [
    focusedAdvisoryLabel,
    focusedAdvisoryQuerySpec.focusedQueryText,
    advisoryTargetKey,
    libraryGeneration,
    libraryRevision,
    activeBackend,
    indexVersion,
    scopeKeyString,
    runtimeReady,
  ]);

  useEffect(() => {
    return () => {
      advisoryQueryAbortRef.current?.abort();
      advisoryQueryAbortRef.current = null;
      advisoryQuerySeqRef.current += 1;
    };
  }, []);

  const handleRunAdvisorySemanticLookup = async () => {
    if (
      !focusedAdvisoryConcept ||
      !focusedAdvisoryLabel ||
      !onEmbedFocusedQuery ||
      !runtimeReady
    ) {
      return;
    }
    advisoryQueryAbortRef.current?.abort();
    const controller = new AbortController();
    advisoryQueryAbortRef.current = controller;
    const seq = ++advisoryQuerySeqRef.current;

    const capturedIdentity: SemanticRequestIdentity = {
      ...advisoryIdentityRef.current,
      requestId: seq,
    };
    advisoryIdentityRef.current = capturedIdentity;

    setAdvisoryQueryLoading(true);
    setAdvisoryQueryError(null);
    try {
      const rec = await onEmbedFocusedQuery(
        focusedAdvisoryQuerySpec.focusedQueryText,
        'undetermined',
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !isSemanticRequestIdentityFresh(capturedIdentity, {
          ...advisoryIdentityRef.current,
          requestId: advisoryQuerySeqRef.current,
        })
      ) {
        return;
      }
      setEphemeralAdvisoryQueryRecord(rec);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== advisoryQuerySeqRef.current
      ) {
        return;
      }
      setEphemeralAdvisoryQueryRecord(null);
      setAdvisoryQueryError(
        err instanceof Error
          ? err.message
          : 'Could not compute local query vector; deterministic lexical comparison stays active.',
      );
    } finally {
      if (seq === advisoryQuerySeqRef.current) {
        setAdvisoryQueryLoading(false);
      }
    }
  };

  // Exclude self and concepts already in the same deterministic duplicate cluster
  const excludedAdvisoryConceptIds = useMemo(() => {
    const set = new Set<string>();
    if (!focusedAdvisoryConcept) return set;
    set.add(focusedAdvisoryConcept.id);
    for (const cluster of review.clusters) {
      if (cluster.concepts.some((c) => c.concept.id === focusedAdvisoryConcept.id)) {
        for (const c of cluster.concepts) {
          set.add(c.concept.id);
        }
      }
    }
    return set;
  }, [focusedAdvisoryConcept, review.clusters]);

  const advisoryRetrievalReport = useMemo(() => {
    if (!focusedAdvisoryConcept || !focusedAdvisoryLabel) return null;
    return retrieveTerminologyMatchesWithCoverage({
      surface: focusedAdvisoryLabel,
      snapshot,
      includeContextLexicalFields: true,
      includeArchived: false,
      excludeConceptIds: excludedAdvisoryConceptIds,
      embeddingIndex,
      documentScope: activeDocumentScope,
      queryEmbedding: ephemeralAdvisoryQueryRecord,
      topK: 4,
    });
  }, [
    focusedAdvisoryConcept,
    focusedAdvisoryLabel,
    snapshot,
    excludedAdvisoryConceptIds,
    embeddingIndex,
    indexVersion,
    activeDocumentScope,
    ephemeralAdvisoryQueryRecord,
  ]);

  const filteredClusters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return review.clusters.filter((cluster) => {
      if (filterKind !== 'all' && cluster.kind !== filterKind) return false;
      if (q) {
        const matchesKey = cluster.canonicalKey.toLowerCase().includes(q);
        const matchesDisplay = cluster.displaySurface.toLowerCase().includes(q);
        const matchesConcept = cluster.concepts.some(
          (entry) =>
            entry.preferredLabel.toLowerCase().includes(q) ||
            entry.concept.id.toLowerCase().includes(q) ||
            entry.matchingExpressions.some((m) => m.text.toLowerCase().includes(q)),
        );
        if (!matchesKey && !matchesDisplay && !matchesConcept) return false;
      }
      return true;
    });
  }, [review.clusters, filterKind, searchQuery]);

  const submitOps = async (ops: ChangeOp[]) => {
    if (ops.length === 0 || disabled) return;
    await onPropose({
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops,
    });
  };

  const handleArchiveDuplicateExpression = async (params: {
    expressionId: string;
    expectedRevision: number;
    expectedConceptRevision: number;
    isProtected: boolean;
  }) => {
    await submitOps([
      {
        kind: 'setExpressionLifecycle',
        opId: crypto.randomUUID(),
        id: params.expressionId,
        expectedRevision: params.expectedRevision,
        expectedConceptRevision: params.expectedConceptRevision,
        lifecycleStatus: 'archived',
        acknowledgeProtectedImpact: params.isProtected,
      },
    ]);
  };

  const handleMoveExpression = async (params: {
    expressionId: string;
    expectedExpressionRevision: number;
    fromConceptId: string;
    expectedFromConceptRevision: number;
    toConceptId: string;
    expectedToConceptRevision: number;
    isProtected: boolean;
  }) => {
    await submitOps([
      {
        kind: 'moveExpression',
        opId: crypto.randomUUID(),
        expressionId: params.expressionId,
        expectedExpressionRevision: params.expectedExpressionRevision,
        fromConceptId: params.fromConceptId,
        expectedFromConceptRevision: params.expectedFromConceptRevision,
        toConceptId: params.toConceptId,
        expectedToConceptRevision: params.expectedToConceptRevision,
        acknowledgeProtectedImpact: params.isProtected,
      },
    ]);
  };

  const handleMergeConcepts = async (
    cluster: LexiconDuplicateCluster,
    survivingConceptId: string,
  ) => {
    const survivingEntry = cluster.concepts.find((c) => c.concept.id === survivingConceptId);
    if (!survivingEntry) return;
    const otherEntries = cluster.concepts.filter(
      (c) => c.concept.id !== survivingConceptId && c.concept.lifecycleStatus === 'active',
    );
    if (otherEntries.length === 0) return;

    let runningTargetRevision = survivingEntry.concept.revision;
    const ops: ChangeOp[] = [];
    for (const sourceEntry of otherEntries) {
      ops.push({
        kind: 'mergeConcepts',
        opId: crypto.randomUUID(),
        sourceConceptId: sourceEntry.concept.id,
        expectedSourceRevision: sourceEntry.concept.revision,
        targetConceptId: survivingConceptId,
        expectedTargetRevision: runningTargetRevision,
        duplicateStrategy: 'archive-exact-duplicates',
        acknowledgeProtectedImpact:
          sourceEntry.hasProtectedExpression || survivingEntry.hasProtectedExpression,
      });
      runningTargetRevision += 1;
    }
    await submitOps(ops);
  };

  const handleRecordHomonymReview = async (cluster: LexiconDuplicateCluster) => {
    const primaryEntry = cluster.concepts[0];
    if (!primaryEntry) return;
    const firstMatch = primaryEntry.matchingExpressions[0];
    const customReason =
      (homonymNoteByCluster[cluster.clusterId] ?? '').trim() ||
      `Reviewed distinct homonym concepts sharing surface "${cluster.displaySurface}"`;

    const op = createHomonymOverrideDecisionOp({
      opId: crypto.randomUUID(),
      decisionId: crypto.randomUUID(),
      conceptId: primaryEntry.concept.id,
      observedSurface: cluster.displaySurface,
      language: firstMatch?.language ?? { kind: 'language', tag: 'en' },
      reason: customReason,
      nowIso: new Date().toISOString(),
    });
    await submitOps([op]);
  };

  const handleDeferDecision = (cluster: LexiconDuplicateCluster) => {
    setDeferredNoticeByCluster((prev) => ({
      ...prev,
      [cluster.clusterId]: `Safe default: "${cluster.displaySurface}" concepts remain separate until explicitly reviewed. No merge or deletion proposed.`,
    }));
  };

  return (
    <section
      className="panel stack-md"
      aria-label={t('duplicate.aria')}
      data-testid="lexicon-duplicate-review-panel"
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div>
          <p className="status-label">{t('duplicate.label')}</p>
          <h2 style={{ margin: '0.15rem 0' }}>{t('duplicate.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('duplicate.body')}
          </p>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          <span className="tag" data-testid="duplicate-count-total">
            {t('duplicate.total')} <strong>{review.counts.totalClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#fef2f2', color: '#991b1b' }}>
            {t('duplicate.same')} <strong>{review.counts.sameConceptDuplicateClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#fffbeb', color: '#92400e' }}>
            {t('duplicate.cross')} <strong>{review.counts.crossConceptExactClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#eff6ff', color: '#1e40af' }}>
            {t('duplicate.safe')} <strong>{review.counts.safeCaseVariantClusters}</strong>
          </span>
          <span className="tag">
            {t('duplicate.reviewed')} <strong>{review.counts.reviewedHomonymClusters}</strong>
          </span>
        </div>
      </div>

      {focusedAdvisoryConcept && (
        <div
          className="collapsible-drawer stack-sm"
          data-testid="duplicate-advisory-meaning-comparison"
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
                {t('duplicate.advisory')}
              </strong>
              <p className="muted small" style={{ margin: 0 }}>
                {t('duplicate.advisoryBody')}
              </p>
            </div>
            <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              <label className="small">
                Focus concept:{' '}
                <select
                  className="select"
                  aria-label={t('duplicate.audit.focus')}
                  data-testid="duplicate-advisory-focus-select"
                  value={focusedAdvisoryConcept.id}
                  onChange={(e) => setAdvisoryFocusConceptId(e.target.value)}
                  disabled={disabled}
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
              {onEmbedFocusedQuery && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="duplicate-run-semantic-advisory-btn"
                  disabled={!runtimeReady || !focusedAdvisoryLabel || advisoryQueryLoading}
                  onClick={() => void handleRunAdvisorySemanticLookup()}
                  title={
                    runtimeReady
                      ? 'Compute an ephemeral local query vector for RRF hybrid neighbor comparison'
                      : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
                  }
                >
                  {advisoryQueryLoading
                    ? t('duplicate.embedding')
                    : ephemeralAdvisoryQueryRecord
                      ? t('duplicate.rerun')
                      : t('duplicate.run')}
                </button>
              )}
            </div>
          </div>

          {advisoryRetrievalReport && (
            <div
              className="muted small"
              data-testid="duplicate-advisory-coverage"
              style={{ fontSize: '0.75rem' }}
            >
              {advisoryRetrievalReport.mode === 'hybrid-rrf'
                ? `Hybrid RRF (k=60) active: ${advisoryRetrievalReport.coverage.denseIndexedCount}/${advisoryRetrievalReport.coverage.totalEligibleCount} eligible peer concepts dense-indexed (${advisoryRetrievalReport.coverage.denseMissingCount} lexical-only).`
                : `Deterministic lexical & contextual comparison active across ${advisoryRetrievalReport.coverage.totalEligibleCount} eligible peer concepts (self and same-cluster concepts excluded).`}
            </div>
          )}

          {advisoryQueryError && (
            <p className="small" style={{ color: 'var(--danger)', margin: 0 }}>
              {advisoryQueryError}
            </p>
          )}

          <div
            style={{
              padding: '0.6rem 0.75rem',
              borderRadius: '6px',
              backgroundColor: '#ffffff',
              border: '1px solid var(--d-border)',
              fontSize: '0.8rem',
            }}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <strong>
                Focused Concept: {focusedAdvisoryLabel} ({focusedAdvisoryConcept.id.slice(0, 8)})
              </strong>
              <span className="tag">
                Domain:{' '}
                {focusedAdvisoryConcept.subjectFields.join(', ') || 'General'} &middot; Evidence:{' '}
                {evidenceCountByConcept.get(focusedAdvisoryConcept.id) ?? 0}
              </span>
            </div>
            <div className="small muted" style={{ marginTop: '0.2rem' }}>
              <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
              {(activeDefinitionsByConcept.get(focusedAdvisoryConcept.id) ?? [])[0] ??
                'No active definition recorded.'}
            </div>
          </div>

          {!advisoryRetrievalReport || advisoryRetrievalReport.suggestions.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              {t('duplicate.audit.noRelated')}
            </p>
          ) : (
            <div className="d-meaning-compare-grid">
              {advisoryRetrievalReport.suggestions.map((sug) => {
                const peerExprs = activeExpressionsByConcept.get(sug.conceptId) ?? [];
                const peerDefs = activeDefinitionsByConcept.get(sug.conceptId) ?? [];
                const peerEvidenceCount = evidenceCountByConcept.get(sug.conceptId) ?? 0;
                return (
                  <div
                    key={sug.conceptId}
                    data-testid={`duplicate-advisory-neighbor-${sug.conceptId}`}
                    className="stack-xs"
                    style={{
                      padding: '0.65rem 0.75rem',
                      backgroundColor: '#ffffff',
                      border: '1px solid var(--d-border)',
                      borderRadius: '6px',
                      fontSize: '0.8rem',
                    }}
                  >
                    <div
                      className="row-inline"
                      style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
                    >
                      <strong>
                        {sug.preferredLabel} ({sug.conceptId.slice(0, 8)})
                      </strong>
                      <span className="tag">
                        {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                          ? `RRF ${sug.rrfScore.toFixed(4)} · Local EmbeddingGemma 2`
                          : `Lexical ${sug.similarity.toFixed(3)} · Advisory only`}
                      </span>
                    </div>
                    <div className="small" style={{ color: 'var(--d-primary)', fontWeight: 600 }}>
                      {sug.domain} &middot; Evidence: {peerEvidenceCount}
                      {sug.matchedField ? ` · Matched field: ${sug.matchedField}` : ''}
                    </div>
                    <div className="small muted">
                      <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                      {peerDefs[0]
                        ? peerDefs[0].length > 140
                          ? `${peerDefs[0].slice(0, 140)}…`
                          : peerDefs[0]
                        : 'No active definition recorded.'}
                    </div>
                    <div className="small muted">
                      <strong>{t('duplicate.audit.active')}</strong>{' '}
                      {peerExprs
                        .slice(0, 5)
                        .map((e) => `${e.text} (${formatLanguageUse(e.language)} · ${e.role})`)
                        .join(', ')}
                    </div>
                    <div className="row-inline" style={{ justifyContent: 'space-between', marginTop: '0.2rem' }}>
                      <span className="muted small">
                        <em>{t('duplicate.audit.advisory')}</em>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onSelectConcept(sug.conceptId)}
                      >
                        {t('duplicate.inspect')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="toolbar" style={{ alignItems: 'flex-end' }}>
        <div className="field field-grow">
          <label htmlFor="dup-review-search">{t('duplicate.search')}</label>
          <input
            id="dup-review-search"
            type="search"
            className="input"
            placeholder={t('duplicate.audit.filter')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            disabled={disabled}
          />
        </div>
        <div className="field">
          <label htmlFor="dup-review-kind-select">{t('duplicate.kind')}</label>
          <select
            id="dup-review-kind-select"
            className="select"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as 'all' | LexiconDuplicateClusterKind)}
            disabled={disabled}
          >
            <option value="all">{t('audit28.duplicate.all')} ({review.counts.totalClusters})</option>
            <option value="same-concept-exact-duplicate">
              {t('audit28.duplicate.sameFilter')} ({review.counts.sameConceptDuplicateClusters})
            </option>
            <option value="cross-concept-exact-duplicate">
              {t('audit28.duplicate.cross')} ({review.counts.crossConceptExactClusters})
            </option>
            <option value="safe-case-variant-cluster">
              {t('audit28.duplicate.safe')} ({review.counts.safeCaseVariantClusters})
            </option>
            <option value="historical-inactive-duplicate">
              {t('audit28.duplicate.inactiveFilter')} ({review.counts.historicalInactiveClusters})
            </option>
          </select>
        </div>
      </div>

      {filteredClusters.length === 0 ? (
        <div className="empty-state" data-testid="duplicate-review-empty">
          <p>
            {review.counts.totalClusters === 0
              ? t('duplicate.noClusters')
              : t('duplicate.noMatches')}
          </p>
        </div>
      ) : (
        <div className="stack-md">
          {filteredClusters.map((cluster) => {
            const defaultTargetId = cluster.concepts[0]?.concept.id ?? '';
            const selectedSurvivingConceptId =
              targetConceptByCluster[cluster.clusterId] ?? defaultTargetId;
            const survivingConceptEntry = cluster.concepts.find(
              (c) => c.concept.id === selectedSurvivingConceptId,
            );

            return (
              <div
                key={cluster.clusterId}
                data-testid={`duplicate-cluster-${cluster.clusterId}`}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '0.85rem',
                  backgroundColor: '#f8fafc',
                }}
              >
                <div
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    marginBottom: '0.6rem',
                  }}
                >
                  <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                    <strong style={{ fontSize: '1rem' }}>&ldquo;{cluster.displaySurface}&rdquo;</strong>
                    <span
                      className="tag"
                      style={{
                        backgroundColor: KIND_BADGE_BG[cluster.kind],
                        color: KIND_BADGE_COLORS[cluster.kind],
                        fontWeight: 600,
                      }}
                    >
                      {t(KIND_LABELS[cluster.kind])}
                    </span>
                    {cluster.reviewedHomonymDecisions.length > 0 && (
                      <span
                        className="tag"
                        style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }}
                      >
                        {t('audit28.duplicate.recorded')}
                      </span>
                    )}
                    {cluster.hasProtectedExpressions && (
                      <span className="tag tag-amber">{t('duplicate.audit.protected')}</span>
                    )}
                  </div>
                  <span className="muted small mono">{t('audit28.duplicate.key')} {cluster.canonicalKey}</span>
                </div>

                {cluster.concepts.length > 1 && (
                  <div
                    className="stack-sm"
                    style={{
                      marginBottom: '0.75rem',
                    }}
                  >
                    <div className="d-meaning-compare-grid">
                      {cluster.concepts.map((entry) => (
                        <div
                          key={entry.concept.id}
                          style={{
                            padding: '0.85rem',
                            backgroundColor: '#ffffff',
                            border: '1px solid var(--d-border)',
                            borderRadius: '8px',
                          }}
                          className="stack-xs"
                        >
                          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                            <strong style={{ fontSize: '1.15rem' }}>{cluster.displaySurface}</strong>
                            <span className="tag tag-mono">Concept {entry.concept.id.slice(0, 8)}</span>
                          </div>
                          <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--d-text)' }}>
                            {entry.preferredLabel}
                          </div>
                          <div className="small" style={{ color: 'var(--d-primary)', fontWeight: 600 }}>
                            {entry.concept.subjectFields.length > 0
                              ? entry.concept.subjectFields.join(' · ')
                              : 'Scientific concept · domain unspecified'}
                          </div>
                          <div className="small muted">
                            Forms:{' '}
                            {entry.allExpressions
                              .filter((e) => e.lifecycleStatus === 'active')
                              .map((e) => `${e.text} (${formatLanguageUse(e.language)} · ${e.role})`)
                              .join(', ')}
                          </div>
                          <div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onSelectConcept(entry.concept.id)}
                            >
                              {t('duplicate.inspectForms')}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div
                      style={{
                        padding: '0.85rem',
                        backgroundColor: '#ffffff',
                        border: '1px solid var(--d-border)',
                        borderRadius: '8px',
                      }}
                      className="stack-xs"
                    >
                      <strong>{t('duplicate.decision')}</strong>
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={disabled}
                          onClick={() => void handleRecordHomonymReview(cluster)}
                        >
                          {t('duplicate.keep')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={disabled}
                          onClick={() =>
                            void handleMergeConcepts(cluster, selectedSurvivingConceptId)
                          }
                        >
                          {t('duplicate.mergeCompare')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={disabled}
                          onClick={() => handleDeferDecision(cluster)}
                        >
                          {t('duplicate.defer')}
                        </button>
                      </div>
                      <p className="muted small" style={{ margin: 0 }}>
                        {t('duplicate.keepBody')}
                      </p>
                      {deferredNoticeByCluster[cluster.clusterId] && (
                        <div className="banner banner-info small">
                          {deferredNoticeByCluster[cluster.clusterId]}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div style={{ overflowX: 'auto', marginBottom: '0.7rem' }}>
                  <DataTable
                    caption={t('tableCaption.libraryDuplicateCluster')}
                    className=""
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: '0.83rem',
                      backgroundColor: '#ffffff',
                      border: '1px solid #e2e8f0',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#f1f5f9', textAlign: 'left' }}>
                        <DataTableHeaderCell style={{ padding: '0.4rem 0.6rem' }}>{t('duplicate.audit.surface')}</DataTableHeaderCell>
                        <DataTableHeaderCell style={{ padding: '0.4rem 0.6rem' }}>{t('duplicate.audit.languageRole')}</DataTableHeaderCell>
                        <DataTableHeaderCell style={{ padding: '0.4rem 0.6rem' }}>{t('duplicate.audit.concept')}</DataTableHeaderCell>
                        <DataTableHeaderCell style={{ padding: '0.4rem 0.6rem' }}>{t('duplicate.audit.lifecycle')}</DataTableHeaderCell>
                        <DataTableHeaderCell style={{ padding: '0.4rem 0.6rem' }}>{t('duplicate.audit.actions')}</DataTableHeaderCell>
                      </tr>
                    </thead>
                    <tbody>
                      {cluster.concepts.flatMap((entry) =>
                        entry.matchingExpressions.map((exprMatch, idx) => (
                          <tr
                            key={exprMatch.expressionId}
                            style={{ borderBottom: '1px solid #e2e8f0' }}
                          >
                            <td style={{ padding: '0.45rem 0.6rem', fontWeight: 600 }}>
                              {exprMatch.text}
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem' }}>
                              <span className="mono">{formatLanguageUse(exprMatch.language)}</span>{' '}
                              &middot; {exprMatch.role}
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-subtle"
                                onClick={() => onSelectConcept(entry.concept.id)}
                              >
                                {entry.preferredLabel} ({entry.concept.id.slice(0, 8)})
                              </button>
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem' }}>
                              <span className="tag">{exprMatch.lifecycleStatus}</span>{' '}
                              {exprMatch.isProtected && (
                                <span className="tag tag-amber">user-confirmed</span>
                              )}
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem' }}>
                              <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                                {exprMatch.lifecycleStatus === 'active' &&
                                  (entry.allExpressions.filter((e) => e.lifecycleStatus === 'active')
                                    .length > 1 ||
                                    idx > 0) && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={disabled}
                                      onClick={() =>
                                        void handleArchiveDuplicateExpression({
                                          expressionId: exprMatch.expressionId,
                                          expectedRevision: exprMatch.revision,
                                          expectedConceptRevision: entry.concept.revision,
                                          isProtected: exprMatch.isProtected,
                                        })
                                      }
                                    >
                                      {t('duplicate.archive')}
                                    </button>
                                  )}
                                {cluster.concepts.length > 1 &&
                                  survivingConceptEntry &&
                                  entry.concept.id !== survivingConceptEntry.concept.id &&
                                  entry.allExpressions.filter((e) => e.lifecycleStatus === 'active')
                                    .length > 1 && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={disabled}
                                      onClick={() =>
                                        void handleMoveExpression({
                                          expressionId: exprMatch.expressionId,
                                          expectedExpressionRevision: exprMatch.revision,
                                          fromConceptId: entry.concept.id,
                                          expectedFromConceptRevision: entry.concept.revision,
                                          toConceptId: survivingConceptEntry.concept.id,
                                          expectedToConceptRevision:
                                            survivingConceptEntry.concept.revision,
                                          isProtected: exprMatch.isProtected,
                                        })
                                      }
                                    >
                                      {t('duplicate.move')}
                                    </button>
                                  )}
                              </div>
                            </td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </DataTable>
                </div>

                {cluster.concepts.length > 1 && (
                  <div
                    className="row-inline"
                    style={{
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '0.6rem',
                      paddingTop: '0.5rem',
                      borderTop: '1px dashed #cbd5e1',
                    }}
                  >
                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                      <label className="small">
                        Surviving Target Concept:{' '}
                        <select
                          className="select"
                          aria-label={`Surviving target concept for ${cluster.displaySurface}`}
                          value={selectedSurvivingConceptId}
                          onChange={(e) =>
                            setTargetConceptByCluster((prev) => ({
                              ...prev,
                              [cluster.clusterId]: e.target.value,
                            }))
                          }
                          disabled={disabled}
                        >
                          {cluster.concepts.map((entry) => (
                            <option key={entry.concept.id} value={entry.concept.id}>
                              {entry.preferredLabel} ({entry.concept.id.slice(0, 8)})
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={disabled}
                        onClick={() =>
                          void handleMergeConcepts(cluster, selectedSurvivingConceptId)
                        }
                      >
                        {t('duplicate.merge')}
                      </button>
                    </div>

                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                      <input
                        type="text"
                        className="input"
                        aria-label={t('duplicate.audit.homonymAria').replace('{surface}', () => cluster.displaySurface)}
                        placeholder={t('duplicate.audit.homonymPlaceholder')}
                        value={homonymNoteByCluster[cluster.clusterId] ?? ''}
                        onChange={(e) =>
                          setHomonymNoteByCluster((prev) => ({
                            ...prev,
                            [cluster.clusterId]: e.target.value,
                          }))
                        }
                        disabled={disabled}
                        style={{ minWidth: '220px' }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={disabled}
                        onClick={() => void handleRecordHomonymReview(cluster)}
                      >
                        {t('duplicate.record')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
