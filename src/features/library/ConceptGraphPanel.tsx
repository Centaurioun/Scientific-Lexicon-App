'use client';

import React, { useMemo, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import {
  buildConceptGraphProjection,
  type ConceptGraphEdge,
  type ConceptGraphNode,
} from '@/application/concept-graph';
import {
  resolvePreferredConceptLabel,
  retrieveLexiconSemanticClusterReport,
  type ScopedSemanticEmbeddingIndex,
} from '@/application/semantic-similarity';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import type {
  ConceptRelation,
  ConceptRelationKind,
  Expression,
  LibrarySnapshot,
} from '@/domain/schema';
import type { EmbeddingIndexScopeKey } from '@/domain/semantic-embeddings';

export interface ConceptGraphPanelProps {
  snapshot: LibrarySnapshot;
  selectedConceptId: string | null;
  disabled?: boolean;
  onSelectConcept: (conceptId: string) => void;
  onPropose: (payload: ChangePayload) => Promise<void>;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  indexVersion?: number;
  stsScope?: EmbeddingIndexScopeKey | null;
  aiProposedRelations?: ReadonlyArray<{
    readonly proposalId: string;
    readonly fromConceptId: string;
    readonly toConceptId: string;
    readonly relationKind: ConceptRelationKind;
    readonly rationale: string;
  }>;
}

export function ConceptGraphPanel({
  snapshot,
  selectedConceptId,
  disabled = false,
  onSelectConcept,
  onPropose,
  embeddingIndex,
  indexVersion = 0,
  stsScope = null,
  aiProposedRelations,
}: ConceptGraphPanelProps) {
  const { t } = useUiLocale();
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [relationKindFilter, setRelationKindFilter] = useState<'all' | ConceptRelationKind>('all');
  const [neighborhoodDepth, setNeighborhoodDepth] = useState<'all' | 1 | 2>('all');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [includeProposedEdges, setIncludeProposedEdges] = useState(true);
  const [zoom, setZoom] = useState(1);

  const [newFromId, setNewFromId] = useState<string>(selectedConceptId ?? '');
  const [newToId, setNewToId] = useState<string>('');
  const [newRelationKind, setNewRelationKind] = useState<ConceptRelationKind>('related');

  const semanticClusterResult = useMemo(() => {
    if (!includeProposedEdges) {
      return { report: null, scopeRejectionReason: null as string | null };
    }
    if (stsScope) {
      if (stsScope.taskProfile !== 'sts-similarity') {
        return {
          report: retrieveLexiconSemanticClusterReport({
            snapshot,
            focusConceptId: selectedConceptId ?? 'all',
            maxClusters: 24,
          }),
          scopeRejectionReason: `Rejected STS scope with incompatible taskProfile "${stsScope.taskProfile}" (expected "sts-similarity"); using deterministic lexical fallback.`,
        };
      }
      const scopeGen = (
        stsScope as EmbeddingIndexScopeKey & {
          readonly libraryGeneration?: string;
        }
      ).libraryGeneration;
      if (scopeGen && scopeGen !== snapshot.libraryGeneration) {
        return {
          report: retrieveLexiconSemanticClusterReport({
            snapshot,
            focusConceptId: selectedConceptId ?? 'all',
            maxClusters: 24,
          }),
          scopeRejectionReason: `Rejected stale STS scope from libraryGeneration "${scopeGen}" (active "${snapshot.libraryGeneration}"); using deterministic lexical fallback.`,
        };
      }
    }
    try {
      const report = retrieveLexiconSemanticClusterReport({
        snapshot,
        embeddingIndex,
        stsScope: stsScope ?? undefined,
        focusConceptId: selectedConceptId ?? 'all',
        maxClusters: 24,
      });
      return { report, scopeRejectionReason: null as string | null };
    } catch (err) {
      return {
        report: retrieveLexiconSemanticClusterReport({
          snapshot,
          focusConceptId: selectedConceptId ?? 'all',
          maxClusters: 24,
        }),
        scopeRejectionReason:
          err instanceof Error
            ? err.message
            : 'STS scope rejected; using deterministic lexical fallback.',
      };
    }
  }, [
    snapshot,
    embeddingIndex,
    indexVersion,
    stsScope,
    includeProposedEdges,
    selectedConceptId,
  ]);

  const semanticClusterReport = semanticClusterResult.report;
  const stsScopeRejectionReason = semanticClusterResult.scopeRejectionReason;
  const semanticClusters = semanticClusterReport?.clusters ?? [];

  const projection = useMemo(() => {
    return buildConceptGraphProjection({
      snapshot,
      semanticClusters,
      aiProposedRelations,
      options: {
        focusConceptId: selectedConceptId ?? 'all',
        domainFilter,
        relationKindFilter,
        includeArchived,
        includeProposedEdges,
        neighborhoodDepth,
      },
    });
  }, [
    snapshot,
    semanticClusters,
    aiProposedRelations,
    selectedConceptId,
    domainFilter,
    relationKindFilter,
    includeArchived,
    includeProposedEdges,
    neighborhoodDepth,
  ]);

  const nodesById = useMemo(
    () => new Map<string, ConceptGraphNode>(projection.nodes.map((n) => [n.conceptId, n])),
    [projection.nodes],
  );

  const exprsByConcept = useMemo(() => {
    const map = new Map<string, Expression[]>();
    for (const expr of snapshot.expressions) {
      const list = map.get(expr.conceptId) ?? [];
      list.push(expr);
      map.set(expr.conceptId, list);
    }
    return map;
  }, [snapshot.expressions]);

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

  const handleProposeRelation = async (
    fromConceptId: string,
    toConceptId: string,
    relationKind: ConceptRelationKind,
  ) => {
    if (!fromConceptId || !toConceptId || fromConceptId === toConceptId) return;
    const now = new Date().toISOString();
    const existing = snapshot.relations.find(
      (r) =>
        r.fromConceptId === fromConceptId &&
        r.toConceptId === toConceptId &&
        r.kind === relationKind,
    );

    const relation: ConceptRelation = {
      id: existing?.id ?? crypto.randomUUID(),
      kind: relationKind,
      fromConceptId,
      toConceptId,
      evidenceIds: existing?.evidenceIds ?? [],
      status: 'active',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await submitOps([
      {
        kind: 'upsertRelation',
        opId: crypto.randomUUID(),
        relation,
        expectedRecord: existing ?? null,
      },
    ]);
  };

  const handleArchiveRelation = async (relationRecord: ConceptRelation) => {
    await submitOps([
      {
        kind: 'setRelationStatus',
        opId: crypto.randomUUID(),
        id: relationRecord.id,
        status: 'archived',
        expectedRecord: relationRecord,
      },
    ]);
  };

  const handleManualRelationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fromId = newFromId || selectedConceptId || '';
    const toId = newToId;
    if (disabled || !fromId || !toId || fromId === toId ||
        !snapshot.concepts.some(c=>c.id===fromId&&c.lifecycleStatus==='active') ||
        !snapshot.concepts.some(c=>c.id===toId&&c.lifecycleStatus==='active')) return;
    void handleProposeRelation(fromId, toId, newRelationKind);
  };

  const activeConcepts = useMemo(
    () =>
      snapshot.concepts.filter(
        (c) => includeArchived || c.lifecycleStatus === 'active',
      ),
    [snapshot.concepts, includeArchived],
  );

  return (
    <section
      className="panel stack-md"
      aria-label={t('graph.label')}
      data-testid="lexicon-concept-graph-panel"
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
          <p className="status-label">{t('graph.eyebrow')}</p>
          <h2 style={{ margin: '0.15rem 0' }}>{t('graph.heading')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('graph.body')}
          </p>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <select
            className="select"
            aria-label={t('graph.domainFilter')}
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            disabled={disabled}
          >
            <option value="all">{t('graph.allDomains')} ({projection.domains.length})</option>
            {projection.domains.map((dom) => (
              <option key={dom} value={dom}>
                {dom}
              </option>
            ))}
          </select>

          <select
            className="select"
            aria-label={t('graph.typeFilter')}
            value={relationKindFilter}
            onChange={(e) =>
              setRelationKindFilter(e.target.value as 'all' | ConceptRelationKind)
            }
            disabled={disabled}
          >
            <option value="all">{t('graph.allRelations')}</option>
            <option value="broader">{t('graph.broaderOnly')}</option>
            <option value="related">{t('graph.relatedOnly')}</option>
          </select>

          <select
            className="select"
            aria-label={t('graph.depth')}
            value={String(neighborhoodDepth)}
            onChange={(e) => {
              const val = e.target.value;
              setNeighborhoodDepth(val === '1' ? 1 : val === '2' ? 2 : 'all');
            }}
            disabled={disabled}
          >
            <option value="all">{t('graph.fullGraph')}</option>
            <option value="1">{t('graph.oneHop')}</option>
            <option value="2">{t('graph.twoHop')}</option>
          </select>

          <label className="row-inline small" style={{ gap: '0.3rem' }}>
            <input
              type="checkbox"
              checked={includeProposedEdges}
              onChange={(e) => setIncludeProposedEdges(e.target.checked)}
              disabled={disabled}
            />
            {t('graph.proposedEdges')}
          </label>

          <label className="row-inline small" style={{ gap: '0.3rem' }}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              disabled={disabled}
            />
            {t('graph.includeArchived')}
          </label>
        </div>
      </div>

      <div className="concept-graph-layout">
        <div
          style={{
            position: 'relative',
            border: '1px solid #cbd5e1',
            borderRadius: '8px',
            backgroundColor: '#f8fafc',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: '0.5rem',
              right: '0.5rem',
              display: 'flex',
              gap: '0.35rem',
              zIndex: 2,
            }}
          >
            <button
              type="button"
              className="btn btn-sm"
              aria-label={t('graph.zoomIn')}
              onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            >
              +
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-label={t('graph.zoomReset')}
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-label={t('graph.zoomOut')}
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            >
              &minus;
            </button>
          </div>

          <svg
            data-testid="concept-graph-svg"
            role="img"
            aria-label={t('graph.svgAriaLabel')
              .replace('{nodes}', String(projection.nodes.length))
              .replace('{edges}', String(projection.edges.length))}
            viewBox="0 0 840 520"
            style={{
              width: '100%',
              height: '420px',
              display: 'block',
            }}
          >
            <title>
              {t('graph.svgTitle')
                .replace('{nodes}', String(projection.nodes.length))
                .replace('{edges}', String(projection.edges.length))}
            </title>
            <defs>
              <marker
                id="arrow-approved"
                viewBox="0 0 10 10"
                refX="22"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#1e40af" />
              </marker>
              <marker
                id="arrow-proposed"
                viewBox="0 0 10 10"
                refX="22"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#b45309" />
              </marker>
            </defs>

            <g transform={`translate(420, 260) scale(${zoom}) translate(-420, -260)`}>
              {projection.edges.map((edge: ConceptGraphEdge) => {
                const fromNode = nodesById.get(edge.fromConceptId);
                const toNode = nodesById.get(edge.toConceptId);
                if (!fromNode || !toNode) return null;

                const isProposed =
                  edge.origin === 'proposed-semantic' || edge.origin === 'proposed-ai-review';
                const isArchived = edge.origin === 'archived-lexicon';
                const strokeColor = isProposed
                  ? '#b45309'
                  : isArchived
                    ? '#64748b'
                    : edge.relationKind === 'broader'
                      ? '#1e40af'
                      : '#047857';

                const midX = (fromNode.x + toNode.x) / 2;
                const midY = (fromNode.y + toNode.y) / 2;

                return (
                  <g key={edge.edgeId}>
                    <line
                      x1={fromNode.x}
                      y1={fromNode.y}
                      x2={toNode.x}
                      y2={toNode.y}
                      stroke={strokeColor}
                      strokeWidth={isProposed ? 1.8 : 2.2}
                      strokeDasharray={isProposed ? '5,4' : isArchived ? '2,3' : undefined}
                      markerEnd={
                        edge.relationKind === 'broader'
                          ? isProposed
                            ? 'url(#arrow-proposed)'
                            : 'url(#arrow-approved)'
                          : undefined
                      }
                    />
                    <text
                      x={midX}
                      y={midY - 4}
                      textAnchor="middle"
                      fill={strokeColor}
                      fontSize="10"
                      fontWeight="600"
                    >
                      {isProposed ? t('graph.proposed') + ' ' : ''}{t(`relation.${edge.relationKind}`)}
                    </text>
                  </g>
                );
              })}

              {projection.nodes.map((node: ConceptGraphNode) => {
                const isSelected = node.conceptId === selectedConceptId;
                const isInactive = node.lifecycleStatus !== 'active';
                const fill = isSelected
                  ? '#1d4ed8'
                  : isInactive
                    ? '#64748b'
                    : node.isUserConfirmed
                      ? '#047857'
                      : '#0f172a';

                return (
                  <g
                    key={node.conceptId}
                    data-testid={`graph-node-${node.conceptId}`}
                    onClick={() => onSelectConcept(node.conceptId)}
                    style={{ cursor: 'pointer' }}
                  >
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={isSelected ? 18 : 14}
                      fill={fill}
                      stroke={isSelected ? '#93c5fd' : '#ffffff'}
                      strokeWidth={isSelected ? 4 : 2}
                    />
                    <text
                      x={node.x}
                      y={node.y + 28}
                      textAnchor="middle"
                      fill="#0f172a"
                      fontSize="11"
                      fontWeight={isSelected ? '700' : '600'}
                    >
                      {node.preferredLabel.length > 24
                        ? `${node.preferredLabel.slice(0, 22)}…`
                        : node.preferredLabel}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          <div
            className="row-inline small muted"
            style={{
              flexWrap: 'wrap',
              gap: '1rem',
              padding: '0.5rem 0.75rem',
              backgroundColor: '#ffffff',
              borderTop: '1px solid #e2e8f0',
            }}
          >
            <span>
              <strong style={{ color: '#1e40af' }}>{t('graph.blue')}</strong> {t('graph.approved')}{' '}
              <code>{t('relation.broader')}</code>
            </span>
            <span>
              <strong style={{ color: '#047857' }}>{t('graph.green')}</strong> {t('graph.approved')}{' '}
              <code>{t('relation.related')}</code>
            </span>
            <span>
              <strong style={{ color: '#b45309' }}>{t('graph.amber')}</strong> {t('graph.uncommitted')}
            </span>
            <span>
              <strong style={{ color: '#047857' }}>{t('graph.greenNode')}</strong> {t('graph.confirmedNode')}
            </span>
          </div>
        </div>

        <div
          className="concept-graph-node-list-panel"
          role="region"
          aria-label={t('graph.nodeListLabel')}
        >
          <div className="concept-graph-node-list-header">
            <h3 style={{ margin: 0, fontSize: '0.88rem' }}>{t('graph.nodeListHeading')}</h3>
            <span className="tag tag-mono">{projection.nodes.length}</span>
          </div>
          {projection.nodes.length === 0 ? (
            <p className="muted small" style={{ margin: '0.75rem' }}>
              {t('graph.nodeListEmpty')}
            </p>
          ) : (
            <ul
              className="concept-graph-node-list"
              data-testid="concept-graph-node-list"
            >
              {projection.nodes.map((node: ConceptGraphNode) => {
                const isSelected = node.conceptId === selectedConceptId;
                const lifecycleLabel = t(
                  `graph.nodeLifecycle.${node.lifecycleStatus}` as Parameters<typeof t>[0],
                );
                const relationCountLabel =
                  node.degree === 1
                    ? t('graph.nodeRelationsOne')
                    : t('graph.nodeRelationsMany').replace('{count}', String(node.degree));
                return (
                  <li key={node.conceptId}>
                    <button
                      type="button"
                      className="concept-graph-node-btn"
                      data-testid={`graph-node-list-item-${node.conceptId}`}
                      aria-pressed={isSelected}
                      onClick={() => onSelectConcept(node.conceptId)}
                    >
                      <strong className="small">{node.preferredLabel}</strong>
                      <span className="concept-graph-node-meta">
                        <span
                          className={
                            node.lifecycleStatus === 'active' ? 'tag tag-accent' : 'tag'
                          }
                        >
                          {lifecycleLabel}
                        </span>
                        {node.isUserConfirmed && node.lifecycleStatus === 'active' && (
                          <span className="tag tag-indigo">{t('graph.confirmedNode')}</span>
                        )}
                        <span className="mono">{relationCountLabel}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <form
        onSubmit={handleManualRelationSubmit}
        className="row-inline"
        style={{
          flexWrap: 'wrap',
          gap: '0.6rem',
          padding: '0.75rem',
          backgroundColor: '#f8fafc',
          border: '1px solid #cbd5e1',
          borderRadius: '6px',
        }}
      >
        <strong className="small">{t('graph.propose')}</strong>
        <select
          className="select"
          aria-label={t('graph.sourceAria')}
          value={newFromId || selectedConceptId || ''}
          onChange={(e) => setNewFromId(e.target.value)}
          disabled={disabled}
        >
          <option value="">{t('graph.source')}</option>
          {activeConcepts.map((c) => {
            const label = resolvePreferredConceptLabel(c, exprsByConcept.get(c.id) ?? []);
            return (
              <option key={c.id} value={c.id}>
                {label} ({c.id.slice(0, 8)})
              </option>
            );
          })}
        </select>

        <select
          className="select"
          aria-label={t('graph.typeAria')}
          value={newRelationKind}
          onChange={(e) => setNewRelationKind(e.target.value as ConceptRelationKind)}
          disabled={disabled}
        >
          <option value="related">{t('graph.typeRelated')}</option>
          <option value="broader">{t('graph.typeBroader')}</option>
        </select>

        <select
          className="select"
          aria-label={t('graph.targetAria')}
          value={newToId}
          onChange={(e) => setNewToId(e.target.value)}
          disabled={disabled}
        >
          <option value="">{t('graph.target')}</option>
          {activeConcepts.map((c) => {
            const label = resolvePreferredConceptLabel(c, exprsByConcept.get(c.id) ?? []);
            return (
              <option key={c.id} value={c.id}>
                {label} ({c.id.slice(0, 8)})
              </option>
            );
          })}
        </select>

        <button
          type="submit"
          className="btn btn-sm btn-primary"
          data-testid="propose-graph-relation-btn"
          disabled={disabled || !(newFromId || selectedConceptId) || !newToId ||
            (newFromId || selectedConceptId) === newToId ||
            !snapshot.concepts.some(c=>c.id===(newFromId||selectedConceptId)&&c.lifecycleStatus==='active') ||
            !snapshot.concepts.some(c=>c.id===newToId&&c.lifecycleStatus==='active')}
        >
          {t('graph.preview')}
        </button>
      </form>

      <div className="stack-sm">
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
        >
          <h3 style={{ margin: 0, fontSize: '0.95rem' }}>
            {t('graph.list')} ({projection.edges.length} {t('graph.edgesAcross')}{' '}
            {projection.nodes.length} {t('graph.concepts')})
          </h3>
          {semanticClusterReport && (
            <span
              className="tag"
              data-testid="concept-graph-sts-coverage"
              style={{ fontSize: '0.76rem' }}
            >
              {t('graph.stsScope')}{' '}
              {semanticClusterReport.scannedConceptCount -
                semanticClusterReport.missingStsVectorConceptIds.length}
              /{semanticClusterReport.scannedConceptCount} {t('graph.scannedIndexed')} (
              {semanticClusterReport.totalActiveConcepts} {t('graph.totalActive')}{' '}
              {semanticClusterReport.omittedConceptCount} {t('graph.omitted')}{' '}
              {semanticClusterReport.densePairsEvaluated} {t('graph.stsPairs')}{' '}
              {semanticClusterReport.lexicalPairsEvaluated} {t('graph.lexicalPairs')})
            </span>
          )}
        </div>
        {stsScopeRejectionReason && (
          <p
            className="small"
            data-testid="concept-graph-sts-rejection"
            style={{ color: 'var(--d-warning)', margin: '0 0 0.25rem 0' }}
          >
            {stsScopeRejectionReason}
          </p>
        )}
        {semanticClusterReport?.omissionSummary && (
          <p className="muted small" style={{ margin: '0 0 0.35rem 0' }}>
            {semanticClusterReport.omissionSummary}
          </p>
        )}

        {projection.edges.length === 0 ? (
          <div className="empty-state">
            <p>{t('graph.noEdges')}</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="concept-graph-accessible-table"
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: '0.83rem',
                border: '1px solid #e2e8f0',
              }}
            >
              <thead>
                <tr style={{ backgroundColor: '#f1f5f9', textAlign: 'left' }}>
                  <th style={{ padding: '0.45rem 0.6rem' }}>{t('graph.from')}</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>{t('graph.kind')}</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>{t('graph.to')}</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>{t('graph.status')}</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>{t('graph.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {projection.edges.map((edge: ConceptGraphEdge) => {
                  const isProposed =
                    edge.origin === 'proposed-semantic' ||
                    edge.origin === 'proposed-ai-review';
                  return (
                    <tr key={edge.edgeId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() => onSelectConcept(edge.fromConceptId)}
                        >
                          {edge.fromLabel}
                        </button>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <code>{t(`relation.${edge.relationKind}`)}</code>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() => onSelectConcept(edge.toConceptId)}
                        >
                          {edge.toLabel}
                        </button>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <span
                          className={
                            edge.origin === 'approved-lexicon'
                              ? 'tag tag-green'
                              : isProposed
                                ? 'tag tag-amber'
                                : 'tag'
                          }
                        >
                          {edge.origin === 'approved-lexicon'
                            ? t('graph.approvedStatus')
                            : edge.origin === 'proposed-ai-review'
                              ? t('graph.pendingStatus')
                              : edge.origin === 'proposed-semantic'
                                ? t('graph.similarityStatus')
                                : t('graph.archivedStatus')}
                        </span>{' '}
                        <span className="muted small mono">({edge.origin})</span>
                        {edge.rationale && (
                          <div className="muted small" style={{ marginTop: '0.15rem' }}>
                            {edge.rationale}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        {isProposed ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={disabled}
                            onClick={() =>
                              void handleProposeRelation(
                                edge.fromConceptId,
                                edge.toConceptId,
                                edge.relationKind,
                              )
                            }
                          >
                            {t('graph.approve')}
                          </button>
                        ) : (
                          edge.relationRecord &&
                          edge.origin === 'approved-lexicon' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={disabled}
                              onClick={() =>
                                void handleArchiveRelation(edge.relationRecord!)
                              }
                            >
                              {t('graph.archive')}
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
