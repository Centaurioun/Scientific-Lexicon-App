'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  findReviewGroupForOccurrence,
  makeReviewGroupKey,
  projectReviewGroups,
  type ReviewGroup,
} from '@/application/review-groups';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CandidateEvidence } from '@/domain/candidate-evidence';
import { candidateReasonLabel } from './candidate-reason-label';
import type { DictionaryPackSuggestion } from '@/domain/dictionary-pack';
import type { CandidateFilter } from '@/domain/extraction';
import type { RankedCandidate, RankMode } from '@/domain/ranking';
import type { LibrarySnapshot, Occurrence } from '@/domain/schema';
import {
  DEFAULT_CANDIDATE_PAGE_SIZE,
  DEFAULT_GROUP_PAGE_SIZE,
  findPageForIndex,
  paginateItems,
  resolveAnchoredPage,
} from './pagination';
import {
  buildBoundedOccurrenceSnippet,
  formatBoundedEntryIds,
  PaginationBar,
  ReviewGroupCard,
  stateBadgeClass,
} from './ReviewGroupCard';

interface CandidateTableProps {
  onPageKeysChange?: (keys: ReadonlySet<string>) => void;
  occurrences: readonly Occurrence[];
  snapshot: LibrarySnapshot;
  scopeId?: string;
  filter?: CandidateFilter;
  sourceText?: string;
  selectedOccurrenceId: string | null;
  revealOccurrenceSeq?: number;
  rejectedIds: ReadonlySet<string>;
  rejectedGroupKeys: ReadonlySet<string>;
  sessionResolvedMap: ReadonlyMap<string, string>;
  stagedSurfaces?: ReadonlySet<string>;
  staleWarning: boolean;
  evidenceBySpan?: ReadonlyMap<string, CandidateEvidence>;
  packSuggestionsBySpan?: ReadonlyMap<string, DictionaryPackSuggestion[]>;
  rankMode?: RankMode;
  groupedView?: boolean;
  rankedGroups?: readonly RankedCandidate[];
  reviewGroups?: readonly ReviewGroup[];
  onGroupedViewChange?: (grouped: boolean) => void;
  onSelectOccurrence: (occurrenceId: string) => void;
  onCreateConcept: (occ: Occurrence) => void;
  onLinkToConcept: (occ: Occurrence, conceptId: string) => void;
  onStageCreateConcept?: (occ: Occurrence) => void;
  onStageLinkToConcept?: (occ: Occurrence, conceptId: string) => void;
  onResolveAmbiguous: (occ: Occurrence, conceptId: string) => void;
  onRejectSession: (occ: Occurrence) => void;
  // PR04: Multi-selection & bulk curation
  selectedGroupKeys?: ReadonlySet<string>;
  onToggleSelectGroup?: (groupKey: string, range: readonly string[]) => void;
  onSelectVisibleGroups?: (visibleGroupKeys: readonly string[]) => void;
  onSelectAllEligibleGroups?: (allGroupKeys: readonly string[]) => void;
  onDeselectAllGroups?: () => void;
  onBulkCreateSelected?: () => void;
  onBulkLinkSelected?: (targetConceptId: string) => void;
  onBulkStageCreateSelected?: () => void;
  onBulkStageLinkSelected?: (targetConceptId: string) => void;
  onBulkRejectSelected?: () => void;
  onBulkRoutePhrasebankSelected?: () => void;
  // PR05: Right-pane inspector focus
  selectedGroupKey?: string | null;
  onSelectGroup?: (group: ReviewGroup) => void;
  // PR10: Scientific candidate quality & prioritization
  qualityByGroupKey?: ReadonlyMap<string, ScientificCandidateAssessment>;
  // OP02b/OP03: Top-N recommended selection
  onSelectTopNRecommended?: () => void;
  topNRecommendedCount?: number;
}

export function CandidateTable({
  occurrences,
  snapshot,
  scopeId = 'session',
  filter = 'all',
  sourceText,
  selectedOccurrenceId,
  revealOccurrenceSeq = 0,
  rejectedIds,
  rejectedGroupKeys,
  sessionResolvedMap,
  stagedSurfaces,
  staleWarning,
  evidenceBySpan,
  packSuggestionsBySpan,
  rankMode = 'source-order',
  groupedView = true,
  onPageKeysChange,
  rankedGroups = [],
  reviewGroups,
  onGroupedViewChange,
  onSelectOccurrence,
  onCreateConcept,
  onLinkToConcept,
  onStageCreateConcept,
  onStageLinkToConcept,
  onResolveAmbiguous,
  onRejectSession,
  selectedGroupKeys,
  onToggleSelectGroup,
  onSelectVisibleGroups,
  onSelectAllEligibleGroups,
  onDeselectAllGroups,
  onBulkCreateSelected,
  onBulkLinkSelected,
  onBulkStageCreateSelected,
  onBulkStageLinkSelected,
  onBulkRejectSelected,
  onBulkRoutePhrasebankSelected,
  selectedGroupKey,
  onSelectGroup,
  qualityByGroupKey,
  onSelectTopNRecommended,
  topNRecommendedCount,
}: CandidateTableProps) {
  const { t, locale } = useUiLocale();
  const tr = locale === 'tr';
  const [selectedLinkConceptId, setSelectedLinkConceptId] = useState<string>('');
  const [resolveTargetByOcc, setResolveTargetByOcc] = useState<Record<string, string>>({});
  const [flatPage, setFlatPage] = useState<number>(1);
  const [groupPage, setGroupPage] = useState<number>(1);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(() => new Set());
  const [actedOccurrenceId, setActedOccurrenceId] = useState<string | null>(null);

  const prevContextRef = useRef<{
    scopeId: string;
    filter: CandidateFilter;
    rankMode: RankMode;
    groupedView: boolean;
  }>({
    scopeId,
    filter,
    rankMode,
    groupedView,
  });
  const prevRevealSeqRef = useRef<number>(revealOccurrenceSeq);
  const prevGroupOrderRef = useRef<readonly string[]>([]);
  const prevFlatOrderRef = useRef<readonly string[]>([]);
  const prevGroupPageRef = useRef<number>(1);
  const prevFlatPageRef = useRef<number>(1);
  const groupAnchorKeyRef = useRef<string | null>(null);
  const flatAnchorIdRef = useRef<string | null>(null);

  // Precompute concept display labels in O(concepts + expressions) instead of per-row O(C * E).
  const conceptLabelById = useMemo(() => {
    const preferredByConcept = new Map<string, string>();
    const fallbackByConcept = new Map<string, string>();
    for (const expr of snapshot.expressions) {
      if (!fallbackByConcept.has(expr.conceptId)) {
        fallbackByConcept.set(expr.conceptId, expr.text);
      }
      if (expr.role === 'preferred' && !preferredByConcept.has(expr.conceptId)) {
        preferredByConcept.set(expr.conceptId, expr.text);
      }
    }
    const labels = new Map<string, string>();
    for (const concept of snapshot.concepts) {
      const labelText = preferredByConcept.get(concept.id) ?? fallbackByConcept.get(concept.id);
      labels.set(
        concept.id,
        labelText ? `${labelText} (${concept.id.slice(0, 8)})` : concept.id.slice(0, 8),
      );
    }
    return labels;
  }, [snapshot.concepts, snapshot.expressions]);

  const effectiveLinkConceptId = useMemo(() => {
    if (selectedLinkConceptId && conceptLabelById.has(selectedLinkConceptId)) {
      return selectedLinkConceptId;
    }
    return snapshot.concepts[0]?.id ?? '';
  }, [selectedLinkConceptId, conceptLabelById, snapshot.concepts]);

  const rankByOccId = useMemo(() => {
    const map = new Map<string, RankedCandidate>();
    for (const item of rankedGroups) {
      for (const occId of item.group.occurrenceIds) {
        map.set(occId, item);
      }
    }
    return map;
  }, [rankedGroups]);

  const occById = useMemo(() => {
    const map = new Map<string, Occurrence>();
    for (const occ of occurrences) {
      map.set(occ.id, occ);
    }
    return map;
  }, [occurrences]);

  const orderedOccurrences = useMemo<Occurrence[]>(() => {
    if (rankMode === 'source-order' || rankedGroups.length === 0) {
      return [...occurrences];
    }
    return rankedGroups.flatMap((item) =>
      item.group.occurrenceIds
        .map((id) => occById.get(id))
        .filter((o): o is Occurrence => Boolean(o)),
    );
  }, [occurrences, rankMode, rankedGroups, occById]);

  const effectiveReviewGroups = useMemo<readonly ReviewGroup[]>(() => {
    if (reviewGroups) return reviewGroups;
    return projectReviewGroups({
      scopeId,
      occurrences,
      rankedGroups,
      rankMode,
    });
  }, [reviewGroups, scopeId, occurrences, rankedGroups, rankMode]);

  const nextGroupOrder = useMemo(
    () => effectiveReviewGroups.map((g) => g.key),
    [effectiveReviewGroups],
  );
  const nextFlatOrder = useMemo(
    () => orderedOccurrences.map((o) => o.id),
    [orderedOccurrences],
  );

  useEffect(() => {
    const prevCtx = prevContextRef.current;
    const scopeChanged = prevCtx.scopeId !== scopeId;
    const viewControlChanged =
      prevCtx.filter !== filter ||
      prevCtx.rankMode !== rankMode ||
      prevCtx.groupedView !== groupedView;
    const isExplicitReveal = revealOccurrenceSeq !== prevRevealSeqRef.current;

    prevContextRef.current = { scopeId, filter, rankMode, groupedView };

    if (scopeChanged) {
      setExpandedGroupKeys(new Set());
      setActedOccurrenceId(null);

      if (isExplicitReveal && selectedOccurrenceId) {
        const flatIdx = nextFlatOrder.indexOf(selectedOccurrenceId);
        const nextFlatP =
          flatIdx !== -1
            ? findPageForIndex(flatIdx, DEFAULT_CANDIDATE_PAGE_SIZE, nextFlatOrder.length)
            : 1;
        const loc = findReviewGroupForOccurrence(effectiveReviewGroups, selectedOccurrenceId);
        const nextGroupP = loc
          ? findPageForIndex(loc.groupIndex, DEFAULT_GROUP_PAGE_SIZE, effectiveReviewGroups.length)
          : 1;

        setFlatPage(nextFlatP);
        setGroupPage(nextGroupP);
        prevFlatPageRef.current = nextFlatP;
        prevGroupPageRef.current = nextGroupP;
        flatAnchorIdRef.current = selectedOccurrenceId;
        groupAnchorKeyRef.current = loc?.group.key ?? nextGroupOrder[0] ?? null;
        if (loc) {
          setExpandedGroupKeys(new Set([loc.group.key]));
          prevRevealSeqRef.current = revealOccurrenceSeq;
        }
      } else {
        setFlatPage(1);
        setGroupPage(1);
        prevFlatPageRef.current = 1;
        prevGroupPageRef.current = 1;
        flatAnchorIdRef.current = nextFlatOrder[0] ?? null;
        groupAnchorKeyRef.current = nextGroupOrder[0] ?? null;
        prevRevealSeqRef.current = revealOccurrenceSeq;
      }

      prevFlatOrderRef.current = nextFlatOrder;
      prevGroupOrderRef.current = nextGroupOrder;
      return;
    }

    if (isExplicitReveal && selectedOccurrenceId) {
      const flatIdx = nextFlatOrder.indexOf(selectedOccurrenceId);
      if (flatIdx !== -1) {
        const nextFlatP = findPageForIndex(
          flatIdx,
          DEFAULT_CANDIDATE_PAGE_SIZE,
          nextFlatOrder.length,
        );
        setFlatPage(nextFlatP);
        prevFlatPageRef.current = nextFlatP;
        flatAnchorIdRef.current = selectedOccurrenceId;
      }

      const loc = findReviewGroupForOccurrence(effectiveReviewGroups, selectedOccurrenceId);
      if (loc) {
        const nextGroupP = findPageForIndex(
          loc.groupIndex,
          DEFAULT_GROUP_PAGE_SIZE,
          effectiveReviewGroups.length,
        );
        setGroupPage(nextGroupP);
        prevGroupPageRef.current = nextGroupP;
        groupAnchorKeyRef.current = loc.group.key;
        setActedOccurrenceId(selectedOccurrenceId);
        setExpandedGroupKeys((prev) => {
          if (prev.has(loc.group.key)) return prev;
          const next = new Set(prev);
          next.add(loc.group.key);
          return next;
        });
        prevRevealSeqRef.current = revealOccurrenceSeq;
      }

      prevFlatOrderRef.current = nextFlatOrder;
      prevGroupOrderRef.current = nextGroupOrder;
      return;
    }

    if (viewControlChanged) {
      setFlatPage(1);
      setGroupPage(1);
      prevFlatPageRef.current = 1;
      prevGroupPageRef.current = 1;
      flatAnchorIdRef.current = nextFlatOrder[0] ?? null;
      groupAnchorKeyRef.current = nextGroupOrder[0] ?? null;
      prevFlatOrderRef.current = nextFlatOrder;
      prevGroupOrderRef.current = nextGroupOrder;
      return;
    }

    const resolvedGroup = resolveAnchoredPage({
      prevOrder: prevGroupOrderRef.current,
      nextOrder: nextGroupOrder,
      currentPage: prevGroupPageRef.current,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: groupAnchorKeyRef.current,
    });
    if (resolvedGroup.page !== groupPage) {
      setGroupPage(resolvedGroup.page);
    }
    prevGroupPageRef.current = resolvedGroup.page;
    groupAnchorKeyRef.current = resolvedGroup.anchorKey;

    const resolvedFlat = resolveAnchoredPage({
      prevOrder: prevFlatOrderRef.current,
      nextOrder: nextFlatOrder,
      currentPage: prevFlatPageRef.current,
      pageSize: DEFAULT_CANDIDATE_PAGE_SIZE,
      preferredAnchorKey: flatAnchorIdRef.current,
    });
    if (resolvedFlat.page !== flatPage) {
      setFlatPage(resolvedFlat.page);
    }
    prevFlatPageRef.current = resolvedFlat.page;
    flatAnchorIdRef.current = resolvedFlat.anchorKey;

    prevGroupOrderRef.current = nextGroupOrder;
    prevFlatOrderRef.current = nextFlatOrder;
  }, [
    scopeId,
    filter,
    rankMode,
    groupedView,
    selectedOccurrenceId,
    revealOccurrenceSeq,
    nextGroupOrder,
    nextFlatOrder,
    effectiveReviewGroups,
    groupPage,
    flatPage,
  ]);

  const rangeRef = useRef<HTMLSpanElement>(null);
  const focusRange = useRef(false);
  useLayoutEffect(() => {
    if (!focusRange.current) return;
    focusRange.current = false;
    rangeRef.current?.focus();
    rangeRef.current?.scrollIntoView({ block: 'center' });
  }, [groupPage, flatPage]);

  const handleGroupPageChange = (nextPage: number) => {
    focusRange.current = true;
    setGroupPage(nextPage);
    prevGroupPageRef.current = nextPage;
    const firstIdx = (nextPage - 1) * DEFAULT_GROUP_PAGE_SIZE;
    groupAnchorKeyRef.current =
      effectiveReviewGroups[firstIdx]?.key ?? effectiveReviewGroups[0]?.key ?? null;
  };

  const handleFlatPageChange = (nextPage: number) => {
    focusRange.current = true;
    setFlatPage(nextPage);
    prevFlatPageRef.current = nextPage;
    const firstIdx = (nextPage - 1) * DEFAULT_CANDIDATE_PAGE_SIZE;
    flatAnchorIdRef.current =
      orderedOccurrences[firstIdx]?.id ?? orderedOccurrences[0]?.id ?? null;
  };

  const recordOccurrenceActionAnchor = (occ: Occurrence) => {
    setActedOccurrenceId(occ.id);
    flatAnchorIdRef.current = occ.id;
    groupAnchorKeyRef.current = makeReviewGroupKey(scopeId, occ.surface);
  };

  const toggleGroupExpanded = (groupKey: string) => {
    groupAnchorKeyRef.current = groupKey;
    setExpandedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const groupSlice = useMemo(
    () => paginateItems(effectiveReviewGroups, groupPage, DEFAULT_GROUP_PAGE_SIZE),
    [effectiveReviewGroups, groupPage],
  );
  const showingGroups = groupedView && occurrences.length > 0 && groupSlice.items.length > 0;
  const rangeAnchor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!selectedGroupKeys?.size) rangeAnchor.current = null;
  }, [selectedGroupKeys]);
  const publishedKeys = useRef<readonly string[] | null>(null);
  const pageListener = useRef(onPageKeysChange);
  useLayoutEffect(() => {
    pageListener.current = onPageKeysChange;
    if (!onPageKeysChange) {
      publishedKeys.current = null;
      return;
    }
    const keys = showingGroups ? groupSlice.items.map((group) => group.key) : [];
    const previous = publishedKeys.current;
    if (previous?.length === keys.length && keys.every((key, i) => previous[i] === key)) return;
    rangeAnchor.current = null;
    publishedKeys.current = keys;
    onPageKeysChange(new Set(keys));
  }, [groupSlice, showingGroups, onPageKeysChange]);

  useLayoutEffect(() => {
    return () => {
      publishedKeys.current = null;
      pageListener.current?.(new Set());
    };
  }, []);

  // The workspace explains empty results in the context of the active filters.
  if (occurrences.length === 0) return null;

  const effectiveLinkConceptLabel = effectiveLinkConceptId
    ? conceptLabelById.get(effectiveLinkConceptId) ?? effectiveLinkConceptId.slice(0, 8)
    : '';

  const renderOccurrenceRow = (occ: Occurrence) => {
    const isSelected = occ.id === selectedOccurrenceId;
    const isRejected = rejectedIds.has(occ.id);
    const sessionResolvedId = sessionResolvedMap.get(occ.id) ?? null;
    const effectiveResolved = occ.resolvedConceptId ?? sessionResolvedId;
    const spanKey = `${occ.start}:${occ.end}`;
    const evidence = evidenceBySpan?.get(spanKey);
    const packSuggestions = packSuggestionsBySpan?.get(spanKey) ?? [];
    const rankInfo = rankByOccId.get(occ.id);

    const defaultResolveConcept = resolveTargetByOcc[occ.id] ?? occ.conceptIds[0] ?? '';

    return (
      <tr
        key={occ.id}
        data-testid="candidate-row"
        className={isSelected ? 'row-selected' : undefined}
      >
        <td>
          <button
            type="button"
            className="btn btn-sm btn-subtle"
            onClick={() => {
              recordOccurrenceActionAnchor(occ);
              onSelectOccurrence(occ.id);
            }}
            style={{ fontWeight: 700, marginBottom: '0.25rem' }}
          >
            {occ.surface}
          </button>
          <div className="mono muted small">
            [{occ.start}, {occ.end})
          </div>
          {sourceText && (() => {
            const snippet = buildBoundedOccurrenceSnippet(sourceText, occ.start, occ.end);
            if (!snippet) return null;
            return (
              <div
                className="small muted"
                data-testid="occurrence-context-snippet"
                style={{ marginTop: '0.2rem', fontSize: '0.76rem' }}
              >
                <span>{snippet.prefix}</span>
                <strong style={{ color: 'var(--ink)' }}>{snippet.surface}</strong>
                <span>{snippet.suffix}</span>
              </div>
            );
          })()}
          {evidence && evidence.reasons.length > 0 && (
            <div className="row-inline" style={{ marginTop: '0.3rem', flexWrap: 'wrap', gap: '0.25rem' }}>
              {evidence.reasons.map((tag) => (
                <span key={tag} className="tag" style={{ fontSize: '0.7rem' }}>
                  {candidateReasonLabel(tag, locale)}
                </span>
              ))}
            </div>
          )}
          {evidence?.abbreviationHypothesis && (
            <div className="small muted" style={{ marginTop: '0.25rem' }}>
              {tr ? 'Olası açılım' : 'Hypothesis only'}: <span className="mono">{evidence.abbreviationHypothesis.longForm}</span> (
              <span className="mono">{evidence.abbreviationHypothesis.acronym}</span>) {tr ? '· Otomatik bağlanmadı' : '· not auto-linked'}
            </div>
          )}
          {rankInfo && rankMode !== 'source-order' && (
            <div className="mono small muted" style={{ marginTop: '0.25rem' }}>
              {rankMode === 'c-value'
                ? rankInfo.unigramGroup
                  ? `Unigram · f=${rankInfo.features.frequency} (C-value n/a)`
                  : `C-value=${rankInfo.score?.toFixed(3)} · f=${rankInfo.features.frequency}, n=${rankInfo.features.tokenCount}, nested=${rankInfo.features.nestedContainerCount}`
                : `f=${rankInfo.features.frequency}, n=${rankInfo.features.tokenCount}`}
            </div>
          )}
        </td>

        <td>
          <div className="stack-sm">
            <span className={stateBadgeClass(occ.state)}>{t(`occurrence.${occ.state}`)}</span>
            {stagedSurfaces?.has(occ.surface) && (
              <span className="tag tag-indigo" data-testid="staged-cart-badge">
                {tr ? 'İnceleme listesinde' : 'staged in cart'}
              </span>
            )}
            {isRejected && <span className="tag tag-danger">{tr ? 'Bu oturumda reddedildi' : 'rejected (session)'}</span>}
            {sessionResolvedId && (
              <span className="tag tag-accent">
                {tr ? 'Bu oturumda eşleştirildi' : 'resolved (session)'}: {sessionResolvedId.slice(0, 8)}
              </span>
            )}
          </div>
        </td>

        <td className="small">
          <div>
            {tr ? 'Kavramlar' : 'Concepts'}: <strong>{occ.conceptIds.length}</strong> · {tr ? 'Biçimler' : 'Forms'}:{' '}
            <strong>{occ.expressionIds.length}</strong>
          </div>
          <div className="muted">
            {effectiveResolved
              ? `${tr ? 'Eşleşen kavram' : 'Resolved concept'}: ${effectiveResolved.slice(0, 8)}`
              : tr ? 'Henüz eşleştirilmedi. İnceleme gerekiyor.' : 'Unresolved (requires explicit review)'}
          </div>
          {occ.conceptIds.length > 0 && (
            <div className="row-inline" style={{ marginTop: '0.3rem', flexWrap: 'wrap', gap: '0.3rem' }}>
              {occ.conceptIds.map((cid) => (
                <Link
                  key={cid}
                  href={`/library?concept=${encodeURIComponent(cid)}`}
                  className="btn btn-sm btn-subtle"
                  style={{ textDecoration: 'none', fontSize: '0.72rem' }}
                >
                  {tr ? 'İncele' : 'Inspect'} {cid.slice(0, 8)}
                </Link>
              ))}
            </div>
          )}
          {packSuggestions.length > 0 && (
            <div className="stack-sm" style={{ marginTop: '0.35rem' }}>
              {packSuggestions.map((sug) => (
                <div
                  key={`${sug.packId}:${sug.start}:${sug.end}`}
                  className="small"
                  style={{
                    padding: '0.3rem 0.45rem',
                    border: '1px solid var(--line)',
                    borderRadius: '0.35rem',
                    background: 'var(--paper)',
                  }}
                >
                  <span className="tag tag-amber" style={{ fontSize: '0.68rem' }}>
                    {t('candidates.pack')}
                  </span>{' '}
                  <strong>{sug.packName}</strong> ({sug.authority}, {sug.release}, {sug.license}) ·{' '}
                  <span className="mono">{formatBoundedEntryIds(sug)}</span>
                </div>
              ))}
            </div>
          )}
        </td>

        <td>
          <div className="stack-sm">
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={staleWarning}
                onClick={() => {
                  recordOccurrenceActionAnchor(occ);
                  onCreateConcept(occ);
                }}
              >
                {t('candidates.create')}
              </button>

              {onStageCreateConcept && (
                <button
                  type="button"
                  className="btn btn-sm btn-subtle"
                  data-testid="stage-concept-btn"
                  disabled={staleWarning}
                  onClick={() => {
                    recordOccurrenceActionAnchor(occ);
                    onStageCreateConcept(occ);
                  }}
                >
                  {t('candidates.stage')}
                </button>
              )}

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  recordOccurrenceActionAnchor(occ);
                  onRejectSession(occ);
                }}
              >
                {isRejected ? t('candidates.undoReject') : t('candidates.reject')}
              </button>

              {snapshot.concepts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-subtle"
                  disabled={staleWarning || !effectiveLinkConceptId}
                  title={`Link "${occ.surface}" to ${effectiveLinkConceptLabel}`}
                  onClick={() => {
                    recordOccurrenceActionAnchor(occ);
                    onLinkToConcept(occ, effectiveLinkConceptId);
                  }}
                >
                  {t('candidates.link')}
                </button>
              )}

              {snapshot.concepts.length > 0 && onStageLinkToConcept && (
                <button
                  type="button"
                  className="btn btn-sm btn-subtle"
                  data-testid="stage-link-btn"
                  disabled={staleWarning || !effectiveLinkConceptId}
                  title={`Stage linking "${occ.surface}" to ${effectiveLinkConceptLabel}`}
                  onClick={() => {
                    recordOccurrenceActionAnchor(occ);
                    onStageLinkToConcept(occ, effectiveLinkConceptId);
                  }}
                >
                  {t('candidates.stageLink')}
                </button>
              )}
            </div>

            {occ.state === 'ambiguous' && occ.conceptIds.length > 1 && (
              <div className="row-inline">
                <select
                  aria-label={`Resolve ambiguous concept for ${occ.surface}`}
                  className="select"
                  style={{ width: 'auto', minWidth: '10rem', padding: '0.26rem 0.45rem', fontSize: '0.78rem' }}
                  value={defaultResolveConcept}
                  onChange={(event) =>
                    setResolveTargetByOcc((prev) => ({
                      ...prev,
                      [occ.id]: event.target.value,
                    }))
                  }
                >
                  {occ.conceptIds.map((cid) => (
                    <option key={cid} value={cid}>
                      {conceptLabelById.get(cid) ?? cid}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!defaultResolveConcept}
                  onClick={() => {
                    recordOccurrenceActionAnchor(occ);
                    onResolveAmbiguous(occ, defaultResolveConcept);
                  }}
                >
                  {t('candidates.resolve')}
                </button>
              </div>
            )}
          </div>
        </td>
      </tr>
    );
  };

  const sharedLinkTargetBar =
    snapshot.concepts.length > 0 ? (
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
          padding: '0.5rem 0.75rem',
          background: 'var(--paper)',
          border: '1px solid var(--line)',
          borderRadius: '0.5rem',
        }}
      >
        <label htmlFor="candidate-link-target-select" className="small" style={{ fontWeight: 600 }}>
          {t('closure.candidate.target')}
        </label>
        <select
          id="candidate-link-target-select"
          className="select"
          style={{ width: 'auto', minWidth: '14rem', padding: '0.3rem 0.5rem', fontSize: '0.82rem' }}
          value={effectiveLinkConceptId}
          onChange={(event) => setSelectedLinkConceptId(event.target.value)}
        >
          {snapshot.concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {conceptLabelById.get(c.id) ?? c.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </div>
    ) : null;

  const viewModeBar = (
    <div className="review-view-bar" data-testid="review-view-bar">
      <div className="row-inline small" style={{ gap: '0.45rem' }}>
        <span className="tag tag-mono" data-testid="visible-review-group-count">
          {effectiveReviewGroups.length.toLocaleString(tr ? 'tr-TR' : 'en-US')}{' '}
          {tr ? 'terim' : effectiveReviewGroups.length === 1 ? 'review group' : 'review groups'}
        </span>
        <span className="muted" aria-hidden="true">·</span>
        <span className="tag tag-mono" data-testid="visible-occurrence-count">
          {orderedOccurrences.length.toLocaleString(tr ? 'tr-TR' : 'en-US')}{' '}
          {tr ? 'kullanım' : orderedOccurrences.length === 1 ? 'raw occurrence' : 'raw occurrences'}
        </span>
      </div>

      {onGroupedViewChange && (
        <div className="tabs" role="group" aria-label={t('closure.candidate.display')}>
          <button
            type="button"
            className="tab-btn"
            data-testid="view-mode-groups-btn"
            aria-pressed={groupedView}
            onClick={() => onGroupedViewChange(true)}
          >
            {t('candidates.groups')}
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="view-mode-raw-btn"
            aria-pressed={!groupedView}
            onClick={() => onGroupedViewChange(false)}
          >
            {t('candidates.raw')}
          </button>
        </div>
      )}
    </div>
  );

  if (showingGroups) {
    const selectedCount = selectedGroupKeys?.size ?? 0;
    const selectable = (group: ReviewGroup) => !rejectedGroupKeys.has(group.key);
    const pageChoices = groupSlice.items.filter(selectable);
    const listChoices = effectiveReviewGroups.filter(selectable);

    return (
      <div className="stack-sm" data-testid="grouped-candidate-list">
        {viewModeBar}
        {sharedLinkTargetBar && <details className="link-target">
          <summary>{tr ? 'Mevcut terime bağla' : 'Link to an existing term'}</summary>
          {sharedLinkTargetBar}
        </details>}

        {onToggleSelectGroup && (
          <div className="bulk-selection-bar" data-testid="bulk-selection-bar">
            <div className="row-inline small" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
              <strong data-testid="bulk-selected-count">{selectedCount} {tr ? 'seçildi' : 'selected'}</strong>
              {onSelectTopNRecommended && !!topNRecommendedCount && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid="bulk-select-top-n-recommended-btn"
                  onClick={onSelectTopNRecommended}
                >
                  {tr ? 'Önerilenleri seç' : 'Select recommended'}{topNRecommendedCount !== undefined ? ` (${topNRecommendedCount})` : ''}
                </button>
              )}
              {onSelectVisibleGroups && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={pageChoices.length === 0}
                  data-testid="bulk-select-visible-btn"
                  onClick={() => onSelectVisibleGroups(pageChoices.map((g) => g.key))}
                >
                  {tr ? 'Sayfayı seç' : 'Select page'} ({pageChoices.length})
                </button>
              )}
              {onSelectAllEligibleGroups && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={listChoices.length === 0}
                  data-testid="bulk-select-all-btn"
                  onClick={() =>
                    onSelectAllEligibleGroups(listChoices.map((g) => g.key))
                  }
                >
                  {tr ? 'Tümünü seç' : 'Select all'} ({listChoices.length})
                </button>
              )}
              {onDeselectAllGroups && selectedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="bulk-deselect-all-btn"
                  onClick={onDeselectAllGroups}
                >
                  {t('candidates.deselect')}
                </button>
              )}
            </div>

            {selectedCount > 0 && (
              <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                {onBulkCreateSelected && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    data-testid="bulk-create-concepts-btn"
                    disabled={staleWarning}
                    onClick={onBulkCreateSelected}
                  >
                    {tr ? 'Seçilenleri gözden geçir' : 'Review selected'} ({selectedCount})
                  </button>
                )}
                {onBulkStageCreateSelected && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="bulk-stage-concepts-btn"
                    disabled={staleWarning}
                    onClick={onBulkStageCreateSelected}
                  >
                    {t('candidates.stageSelected')}
                  </button>
                )}
                {snapshot.concepts.length > 0 && onBulkLinkSelected && effectiveLinkConceptId && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="bulk-link-forms-btn"
                    disabled={staleWarning}
                    onClick={() => onBulkLinkSelected(effectiveLinkConceptId)}
                  >
                    {tr ? 'Bağlantıyı gözden geçir' : 'Approve Link to'} {effectiveLinkConceptLabel}
                  </button>
                )}
                {snapshot.concepts.length > 0 &&
                  onBulkStageLinkSelected &&
                  effectiveLinkConceptId && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="bulk-stage-links-btn"
                      disabled={staleWarning}
                      onClick={() => onBulkStageLinkSelected(effectiveLinkConceptId)}
                    >
                      {t('candidates.stageLinks')}
                    </button>
                  )}
                {onBulkRoutePhrasebankSelected && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="bulk-route-phrasebank-btn"
                    disabled={staleWarning}
                    onClick={onBulkRoutePhrasebankSelected}
                  >
                    {t('candidates.route')}
                  </button>
                )}
                {onBulkRejectSelected && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    data-testid="bulk-reject-session-btn"
                    onClick={onBulkRejectSelected}
                  >
                    {t('candidates.rejectSelected')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <PaginationBar
          testId="group-pagination"
          itemKind="term"
          rangeRef={rangeRef}
          label={tr ? 'Terim sayfaları' : 'Compact review groups pagination'}
          page={groupSlice.page}
          totalPages={groupSlice.totalPages}
          totalItems={groupSlice.totalItems}
          startIndex={groupSlice.startIndex}
          endIndex={groupSlice.endIndex}
          onPageChange={handleGroupPageChange}
        />
        {groupSlice.items.map((group) => (
          <ReviewGroupCard
            key={group.key}
            group={group}
            isExpanded={expandedGroupKeys.has(group.key)}
            onToggleExpand={() => toggleGroupExpanded(group.key)}
            isChecked={selectedGroupKeys?.has(group.key)}
            onToggleSelect={
              onToggleSelectGroup ? (extend) => {
                const start = extend ? pageChoices.findIndex(g => g.key === rangeAnchor.current) : -1;
                const end = pageChoices.findIndex(g => g.key === group.key);
                if (end < 0) return;
                const range = start < 0 ? [group] :
                  pageChoices.slice(Math.min(start, end), Math.max(start, end) + 1);
                rangeAnchor.current = group.key;
                onToggleSelectGroup(group.key, range.map(g => g.key));
              } : undefined
            }
            isFocused={selectedGroupKey === group.key}
            onSelectGroup={onSelectGroup ? () => onSelectGroup(group) : undefined}
            qualityAssessment={qualityByGroupKey?.get(group.key)}
            rankMode={rankMode}
            selectedOccurrenceId={selectedOccurrenceId}
            actedOccurrenceId={actedOccurrenceId}
            revealOccurrenceSeq={revealOccurrenceSeq}
            onSubgroupPageAnchorChange={(occId) => setActedOccurrenceId(occId)}
            rejectedIds={rejectedIds}
            sessionResolvedMap={sessionResolvedMap}
            stagedSurfaces={stagedSurfaces}
            evidenceBySpan={evidenceBySpan}
            renderOccurrenceRow={renderOccurrenceRow}
          />
        ))}
        <PaginationBar
          testId="group-pagination-bottom"
          itemKind="term"
          label={tr ? 'Terim sayfaları (alt)' : 'Compact review groups bottom pagination'}
          page={groupSlice.page}
          totalPages={groupSlice.totalPages}
          totalItems={groupSlice.totalItems}
          startIndex={groupSlice.startIndex}
          endIndex={groupSlice.endIndex}
          onPageChange={handleGroupPageChange}
        />
      </div>
    );
  }

  const flatSlice = paginateItems(orderedOccurrences, flatPage, DEFAULT_CANDIDATE_PAGE_SIZE);

  return (
    <div className="stack-sm" data-testid="raw-candidate-list">
      {viewModeBar}
      {sharedLinkTargetBar}
      <PaginationBar
        testId="candidate-pagination"
        rangeRef={rangeRef}
        label={tr ? 'Kullanım sayfaları' : 'Candidate occurrences pagination'}
        page={flatSlice.page}
        totalPages={flatSlice.totalPages}
        totalItems={flatSlice.totalItems}
        startIndex={flatSlice.startIndex}
        endIndex={flatSlice.endIndex}
        onPageChange={handleFlatPageChange}
      />
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('candidates.surface')}</th>
              <th>{t('candidates.state')}</th>
              <th>{t('candidates.links')}</th>
              <th>{t('candidates.actions')}</th>
            </tr>
          </thead>
          <tbody>{flatSlice.items.map(renderOccurrenceRow)}</tbody>
        </table>
      </div>
      <PaginationBar
        testId="candidate-pagination-bottom"
        label={tr ? 'Kullanım sayfaları (alt)' : 'Candidate occurrences bottom pagination'}
        page={flatSlice.page}
        totalPages={flatSlice.totalPages}
        totalItems={flatSlice.totalItems}
        startIndex={flatSlice.startIndex}
        endIndex={flatSlice.endIndex}
        onPageChange={handleFlatPageChange}
      />
    </div>
  );
}

