'use client';

import React, { useMemo, useState } from 'react';
import {
  createHomonymOverrideDecisionOp,
  projectLexiconDuplicateReview,
  type LexiconDuplicateCluster,
  type LexiconDuplicateClusterKind,
} from '@/application/library';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import { formatLanguageUse, type LibrarySnapshot } from '@/domain/schema';

export interface DuplicateReviewPanelProps {
  snapshot: LibrarySnapshot;
  disabled?: boolean;
  onPropose: (payload: ChangePayload) => Promise<void>;
  onSelectConcept: (conceptId: string) => void;
}

const KIND_LABELS: Record<LexiconDuplicateClusterKind, string> = {
  'same-concept-exact-duplicate': 'Same-Concept Duplicate Expressions',
  'cross-concept-exact-duplicate': 'Cross-Concept Exact Collisions',
  'safe-case-variant-cluster': 'Safe-Case Variant Clusters',
  'historical-inactive-duplicate': 'Historical / Inactive Duplicates',
};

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
  disabled = false,
  onPropose,
  onSelectConcept,
}: DuplicateReviewPanelProps) {
  const [filterKind, setFilterKind] = useState<'all' | LexiconDuplicateClusterKind>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [homonymNoteByCluster, setHomonymNoteByCluster] = useState<Record<string, string>>({});
  const [targetConceptByCluster, setTargetConceptByCluster] = useState<Record<string, string>>({});
  const [deferredNoticeByCluster, setDeferredNoticeByCluster] = useState<Record<string, string>>({});

  const review = useMemo(() => projectLexiconDuplicateReview(snapshot), [snapshot]);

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
      aria-label="Lexicon Duplicate Review"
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
          <p className="status-label">LEXICON / MEANING &amp; DUPLICATE REVIEW</p>
          <h2 style={{ margin: '0.15rem 0' }}>Compare meanings &amp; resolve duplicate forms</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Same spelling does not mean the same concept. Compare meanings side by side before
            deciding. No merge is ever proposed by default.
          </p>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          <span className="tag" data-testid="duplicate-count-total">
            Total Clusters: <strong>{review.counts.totalClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#fef2f2', color: '#991b1b' }}>
            Same-Concept: <strong>{review.counts.sameConceptDuplicateClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#fffbeb', color: '#92400e' }}>
            Cross-Concept: <strong>{review.counts.crossConceptExactClusters}</strong>
          </span>
          <span className="tag" style={{ backgroundColor: '#eff6ff', color: '#1e40af' }}>
            Safe-Case Variants: <strong>{review.counts.safeCaseVariantClusters}</strong>
          </span>
          <span className="tag">
            Reviewed Homonyms: <strong>{review.counts.reviewedHomonymClusters}</strong>
          </span>
        </div>
      </div>

      <div className="toolbar" style={{ alignItems: 'flex-end' }}>
        <div className="field field-grow">
          <label htmlFor="dup-review-search">Filter duplicate clusters</label>
          <input
            id="dup-review-search"
            type="search"
            className="input"
            placeholder="Filter by surface, preferred label, or concept ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            disabled={disabled}
          />
        </div>
        <div className="field">
          <label htmlFor="dup-review-kind-select">Cluster kind</label>
          <select
            id="dup-review-kind-select"
            className="select"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as 'all' | LexiconDuplicateClusterKind)}
            disabled={disabled}
          >
            <option value="all">All Cluster Types ({review.counts.totalClusters})</option>
            <option value="same-concept-exact-duplicate">
              Same-Concept Duplicates ({review.counts.sameConceptDuplicateClusters})
            </option>
            <option value="cross-concept-exact-duplicate">
              Cross-Concept Exact Collisions ({review.counts.crossConceptExactClusters})
            </option>
            <option value="safe-case-variant-cluster">
              Safe-Case Variant Clusters ({review.counts.safeCaseVariantClusters})
            </option>
            <option value="historical-inactive-duplicate">
              Historical / Inactive ({review.counts.historicalInactiveClusters})
            </option>
          </select>
        </div>
      </div>

      {filteredClusters.length === 0 ? (
        <div className="empty-state" data-testid="duplicate-review-empty">
          <p>
            {review.counts.totalClusters === 0
              ? 'No duplicate expressions or unresolved surface collisions detected in the active Lexicon.'
              : 'No duplicate clusters match the current filter.'}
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
                      {KIND_LABELS[cluster.kind]}
                    </span>
                    {cluster.reviewedHomonymDecisions.length > 0 && (
                      <span
                        className="tag"
                        style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }}
                      >
                        Reviewed Homonym Decision Recorded
                      </span>
                    )}
                    {cluster.hasProtectedExpressions && (
                      <span className="tag tag-amber">Contains User-Confirmed Record</span>
                    )}
                  </div>
                  <span className="muted small mono">Key: {cluster.canonicalKey}</span>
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
                              Inspect all forms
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
                      <strong>Do these records represent the same scientific meaning?</strong>
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={disabled}
                          onClick={() => void handleRecordHomonymReview(cluster)}
                        >
                          Different meanings · keep separate
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={disabled}
                          onClick={() =>
                            void handleMergeConcepts(cluster, selectedSurvivingConceptId)
                          }
                        >
                          Same meaning · compare merge impact
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={disabled}
                          onClick={() => handleDeferDecision(cluster)}
                        >
                          Not sure · defer
                        </button>
                      </div>
                      <p className="muted small" style={{ margin: 0 }}>
                        Keeping both meanings does not delete or merge any record. A merge requires
                        its own preview and approval.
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
                  <table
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
                        <th style={{ padding: '0.4rem 0.6rem' }}>Expression Surface</th>
                        <th style={{ padding: '0.4rem 0.6rem' }}>Language &amp; Role</th>
                        <th style={{ padding: '0.4rem 0.6rem' }}>Concept</th>
                        <th style={{ padding: '0.4rem 0.6rem' }}>Lifecycle &amp; Protection</th>
                        <th style={{ padding: '0.4rem 0.6rem' }}>Reviewed Actions</th>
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
                                      Archive expression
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
                                      Move to target
                                    </button>
                                  )}
                              </div>
                            </td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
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
                        Preview Concept Merge
                      </button>
                    </div>

                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                      <input
                        type="text"
                        className="input"
                        aria-label={`Homonym review rationale for ${cluster.displaySurface}`}
                        placeholder="Distinct homonym rationale (e.g. distinct scientific meaning)..."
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
                        Record Distinct Homonym Decision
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
