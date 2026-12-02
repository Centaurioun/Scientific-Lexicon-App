'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  findReviewGroupForOccurrence,
  makeReviewGroupKey,
  projectReviewGroups,
  REVIEW_GROUP_CASE_POLICY_VERSION,
  type ReviewGroup,
  type ReviewGroupSubgroup,
} from '@/application/review-groups';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import {
  formatCandidateReason,
  type CandidateEvidence,
} from '@/domain/candidate-evidence';
import type { DictionaryPackSuggestion } from '@/domain/dictionary-pack';
import type { CandidateFilter } from '@/domain/extraction';
import type { RankedCandidate, RankMode } from '@/domain/ranking';
import type { LibrarySnapshot, Occurrence } from '@/domain/schema';
import {
  DEFAULT_CANDIDATE_PAGE_SIZE,
  DEFAULT_GROUP_PAGE_SIZE,
  DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
  findPageForIndex,
  paginateItems,
  reconcileSubgroupOccurrencePages,
  resolveAnchoredPage,
  type PreviousSubgroupPaginationState,
} from './pagination';

const MAX_DISPLAY_PACK_ENTRIES = 5;
const MAX_DISPLAY_NESTED_CONTAINERS = 6;
const MAX_DISPLAY_VARIANTS = 5;

interface CandidateTableProps {
  occurrences: readonly Occurrence[];
  snapshot: LibrarySnapshot;
  scopeId?: string;
  filter?: CandidateFilter;
  sourceText?: string;
  selectedOccurrenceId: string | null;
  revealOccurrenceSeq?: number;
  rejectedIds: ReadonlySet<string>;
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
  onToggleSelectGroup?: (groupKey: string) => void;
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

function buildBoundedOccurrenceSnippet(
  sourceText: string | undefined,
  start: number,
  end: number,
  windowChars = 36,
): { prefix: string; surface: string; suffix: string } | null {
  if (!sourceText || start < 0 || end <= start || end > sourceText.length) return null;
  const from = Math.max(0, start - windowChars);
  const to = Math.min(sourceText.length, end + windowChars);
  const prefix = `${from > 0 ? '…' : ''}${sourceText.slice(from, start).replace(/\s+/g, ' ')}`;
  const surface = sourceText.slice(start, end);
  const suffix = `${sourceText.slice(end, to).replace(/\s+/g, ' ')}${to < sourceText.length ? '…' : ''}`;
  return { prefix, surface, suffix };
}

function stateBadgeClass(state: Occurrence['state']): string {
  switch (state) {
    case 'known-form':
      return 'tag tag-indigo';
    case 'new-candidate':
      return 'tag tag-accent';
    case 'possible-new-form':
    case 'ambiguous':
      return 'tag tag-amber';
  }
}

function qualityBadgeInfo(
  assessment: ScientificCandidateAssessment | undefined,
): { label: string; className: string } | null {
  if (!assessment) return null;
  switch (assessment.category) {
    case 'domain-terminology':
      return {
        label:
          assessment.priorityTier === 'high-priority'
            ? 'New term · High priority'
            : 'Scientific term',
        className: 'tag tag-accent',
      };
    case 'clinical-procedure':
      return { label: 'Clinical / diagnostic', className: 'tag tag-accent' };
    case 'methods-or-statistics':
      return { label: 'Methods / statistics', className: 'tag tag-indigo' };
    case 'abbreviation-or-symbol':
      return { label: 'Symbol / formula', className: 'tag tag-indigo' };
    case 'academic-phraseology':
      return { label: 'Academic phrase', className: 'tag tag-amber' };
    case 'nested-subterm':
      return { label: 'Nested subterm', className: 'tag tag-indigo' };
    case 'study-local-label':
      return { label: 'Not recommended · Study label', className: 'tag' };
    case 'uncertain':
      return { label: 'Needs review', className: 'tag tag-amber' };
    case 'low-priority-fragment-or-noise':
      return { label: 'Not recommended · Generic prose', className: 'tag' };
  }
}

function formatBoundedEntryIds(sug: DictionaryPackSuggestion): string {
  const total = sug.entries.length;
  const head = sug.entries
    .slice(0, MAX_DISPLAY_PACK_ENTRIES)
    .map((e) => e.externalId ?? e.id)
    .join(', ');
  if (total <= MAX_DISPLAY_PACK_ENTRIES) return head;
  return `${head} (+${(total - MAX_DISPLAY_PACK_ENTRIES).toLocaleString('en-US')} more of ${total.toLocaleString('en-US')})`;
}

function formatBoundedNestedSurfaces(surfaces: readonly string[]): string {
  if (surfaces.length <= MAX_DISPLAY_NESTED_CONTAINERS) {
    return surfaces.join(', ');
  }
  const head = surfaces.slice(0, MAX_DISPLAY_NESTED_CONTAINERS).join(', ');
  return `${head} (+${surfaces.length - MAX_DISPLAY_NESTED_CONTAINERS} more)`;
}

function formatBoundedVariants(variants: readonly { surface: string; count: number }[]): string {
  const head = variants
    .slice(0, MAX_DISPLAY_VARIANTS)
    .map((v) => `${v.surface} (${v.count.toLocaleString('en-US')})`)
    .join(', ');
  if (variants.length <= MAX_DISPLAY_VARIANTS) return head;
  return `${head} (+${(variants.length - MAX_DISPLAY_VARIANTS).toLocaleString('en-US')} more)`;
}

function PaginationBar({
  testId,
  label,
  page,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
}: {
  testId: string;
  label: string;
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav
      className="row-inline"
      aria-label={label}
      data-testid={testId}
      style={{
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.5rem',
        padding: '0.45rem 0.7rem',
        background: 'var(--paper)',
        border: '1px solid var(--line)',
        borderRadius: '0.5rem',
      }}
    >
      <span className="small muted mono">
        Showing {(startIndex + 1).toLocaleString('en-US')}–{endIndex.toLocaleString('en-US')} of{' '}
        {totalItems.toLocaleString('en-US')} (Page {page.toLocaleString('en-US')} of{' '}
        {totalPages.toLocaleString('en-US')})
      </span>
      <div className="row-inline" style={{ gap: '0.35rem' }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(1)}
        >
          First
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        >
          Next
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(totalPages)}
        >
          Last
        </button>
      </div>
    </nav>
  );
}

function ReviewSubgroupTable({
  subgroup,
  showSubgroupHeader,
  rankMode,
  page,
  onPageChange,
  renderOccurrenceRow,
}: {
  subgroup: ReviewGroupSubgroup;
  showSubgroupHeader: boolean;
  rankMode: RankMode;
  page: number;
  onPageChange: (nextPage: number) => void;
  renderOccurrenceRow: (occ: Occurrence) => React.ReactNode;
}) {
  const occSlice = paginateItems(
    subgroup.occurrences,
    page,
    DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
  );
  const rc = subgroup.rankedCandidate;

  const content = (
    <div className="stack-sm">
      {showSubgroupHeader && (
        <div className="review-subgroup-header">
          <div className="row-inline" style={{ gap: '0.35rem' }}>
            <strong>{subgroup.surface}</strong>
            <span className={stateBadgeClass(subgroup.state)}>{subgroup.state}</span>
            <span className="tag tag-mono">
              {subgroup.count.toLocaleString('en-US')}{' '}
              {subgroup.count === 1 ? 'occurrence' : 'occurrences'}
            </span>
            <span className="small muted">
              Concepts: {subgroup.conceptIds.length} · Forms: {subgroup.expressionIds.length}
            </span>
          </div>
          {rc && rankMode === 'c-value' && (
            <span className={rc.unigramGroup ? 'tag tag-amber' : 'tag tag-indigo'}>
              {rc.unigramGroup
                ? `Unigram · f=${rc.features.frequency}`
                : `C-value: ${rc.score?.toFixed(3)}`}
            </span>
          )}
        </div>
      )}

      {rc && rankMode !== 'source-order' && (
        <div className="small muted mono">
          {rc.features.formulaDescription}: {rc.features.formulaDetails}
          {rc.features.nestedContainerSurfaces.length > 0
            ? ` · nested in: ${formatBoundedNestedSurfaces(rc.features.nestedContainerSurfaces)}`
            : ''}
        </div>
      )}

      {occSlice.totalPages > 1 && (
        <PaginationBar
          testId="group-occurrences-pagination"
          label={`Occurrences for ${subgroup.surface} (${subgroup.state})`}
          page={occSlice.page}
          totalPages={occSlice.totalPages}
          totalItems={occSlice.totalItems}
          startIndex={occSlice.startIndex}
          endIndex={occSlice.endIndex}
          onPageChange={onPageChange}
        />
      )}

      <div className="table-wrap" style={{ overflowX: 'auto' }}>
        <table className="data-table" style={{ tableLayout: 'auto', width: '100%' }}>
          <thead>
            <tr>
              <th style={{ width: '34%' }}>Span &amp; Evidence</th>
              <th style={{ width: '18%' }}>State</th>
              <th style={{ width: '22%' }}>Links</th>
              <th style={{ width: '26%' }}>Actions</th>
            </tr>
          </thead>
          <tbody>{occSlice.items.map(renderOccurrenceRow)}</tbody>
        </table>
      </div>
    </div>
  );

  if (showSubgroupHeader) {
    return (
      <div className="review-subgroup-block" data-testid="review-group-subgroup">
        {content}
      </div>
    );
  }

  return content;
}

function ReviewGroupCard({
  group,
  isExpanded,
  onToggleExpand,
  isChecked,
  onToggleSelect,
  isFocused,
  onSelectGroup,
  qualityAssessment,
  rankMode,
  selectedOccurrenceId,
  actedOccurrenceId,
  revealOccurrenceSeq,
  onSubgroupPageAnchorChange,
  rejectedIds,
  sessionResolvedMap,
  stagedSurfaces,
  evidenceBySpan,
  renderOccurrenceRow,
}: {
  group: ReviewGroup;
  isExpanded: boolean;
  onToggleExpand: () => void;
  isChecked?: boolean;
  onToggleSelect?: () => void;
  isFocused?: boolean;
  onSelectGroup?: () => void;
  qualityAssessment?: ScientificCandidateAssessment;
  rankMode: RankMode;
  selectedOccurrenceId: string | null;
  actedOccurrenceId: string | null;
  revealOccurrenceSeq: number;
  onSubgroupPageAnchorChange: (occurrenceId: string | null) => void;
  rejectedIds: ReadonlySet<string>;
  sessionResolvedMap: ReadonlyMap<string, string>;
  stagedSurfaces?: ReadonlySet<string>;
  evidenceBySpan?: ReadonlyMap<string, CandidateEvidence>;
  renderOccurrenceRow: (occ: Occurrence) => React.ReactNode;
}) {
  const [subgroupPageByKey, setSubgroupPageByKey] = useState<Record<string, number>>({});
  const prevSubgroupsRef = useRef<PreviousSubgroupPaginationState[]>([]);
  const lastRevealRef = useRef<number>(revealOccurrenceSeq);

  const isExplicitReveal = revealOccurrenceSeq !== lastRevealRef.current;

  const reconciledSubgroups = useMemo(
    () =>
      reconcileSubgroupOccurrencePages({
        prevSubgroups: prevSubgroupsRef.current,
        nextSubgroups: group.subgroups,
        pageSize: DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
        preferredAnchorOccurrenceId: actedOccurrenceId,
        explicitRevealOccurrenceId:
          isExplicitReveal || prevSubgroupsRef.current.length === 0
            ? selectedOccurrenceId
            : null,
      }),
    [group.subgroups, actedOccurrenceId, isExplicitReveal, selectedOccurrenceId],
  );

  const resolveEffectiveSubgroupPage = (subgroup: ReviewGroupSubgroup): number => {
    const reconciled = reconciledSubgroups.get(subgroup.subgroupKey);
    if (isExplicitReveal && selectedOccurrenceId) {
      if (subgroup.occurrences.some((o) => o.id === selectedOccurrenceId)) {
        return reconciled?.page ?? 1;
      }
    }
    const prevMatch = prevSubgroupsRef.current.find(
      (p) =>
        p.subgroupKey === subgroup.subgroupKey &&
        p.occurrenceIds.length === subgroup.occurrences.length,
    );
    const storedPage = subgroupPageByKey[subgroup.subgroupKey];
    if (prevMatch && storedPage !== undefined) {
      const totalPages = Math.max(
        1,
        Math.ceil(subgroup.occurrences.length / DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE),
      );
      return Math.min(totalPages, Math.max(1, storedPage));
    }
    return reconciled?.page ?? 1;
  };

  useEffect(() => {
    const revealChanged = revealOccurrenceSeq !== lastRevealRef.current;
    lastRevealRef.current = revealOccurrenceSeq;

    const nextPageMap: Record<string, number> = {};
    const nextPrevState: PreviousSubgroupPaginationState[] = [];
    let mapChanged =
      Object.keys(subgroupPageByKey).length !== group.subgroups.length || revealChanged;

    for (const sg of group.subgroups) {
      const effectivePage = resolveEffectiveSubgroupPage(sg);
      nextPageMap[sg.subgroupKey] = effectivePage;
      if (subgroupPageByKey[sg.subgroupKey] !== effectivePage) {
        mapChanged = true;
      }
      const reconciled = reconciledSubgroups.get(sg.subgroupKey);
      const startIdx = (effectivePage - 1) * DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE;
      const defaultAnchor = sg.occurrences[startIdx]?.id ?? sg.occurrences[0]?.id ?? null;
      nextPrevState.push({
        subgroupKey: sg.subgroupKey,
        surface: sg.surface,
        occurrenceIds: sg.occurrences.map((o) => o.id),
        page: effectivePage,
        preferredAnchorOccurrenceId: reconciled?.anchorOccurrenceId ?? defaultAnchor,
      });
    }

    prevSubgroupsRef.current = nextPrevState;
    if (mapChanged) {
      setSubgroupPageByKey(nextPageMap);
    }
  });

  const handleSubgroupPageChange = (subgroup: ReviewGroupSubgroup, nextPage: number) => {
    const startIdx = (nextPage - 1) * DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE;
    const nextAnchorId = subgroup.occurrences[startIdx]?.id ?? subgroup.occurrences[0]?.id ?? null;
    setSubgroupPageByKey((prev) => ({
      ...prev,
      [subgroup.subgroupKey]: nextPage,
    }));
    prevSubgroupsRef.current = prevSubgroupsRef.current.map((item) =>
      item.subgroupKey === subgroup.subgroupKey
        ? { ...item, page: nextPage, preferredAnchorOccurrenceId: nextAnchorId }
        : item,
    );
    onSubgroupPageAnchorChange(nextAnchorId);
  };

  const containsSelected = Boolean(
    isFocused ||
      (selectedOccurrenceId && group.occurrences.some((o) => o.id === selectedOccurrenceId)),
  );

  let rejectedCount = 0;
  let sessionResolvedCount = 0;
  let hasStaged = false;
  let firstHypothesis: { longForm: string; acronym: string } | null = null;

  for (const occ of group.occurrences) {
    if (rejectedIds.has(occ.id)) rejectedCount += 1;
    if (sessionResolvedMap.has(occ.id)) sessionResolvedCount += 1;
    if (!hasStaged && stagedSurfaces?.has(occ.surface)) hasStaged = true;
    if (!firstHypothesis && evidenceBySpan) {
      const ev = evidenceBySpan.get(`${occ.start}:${occ.end}`);
      if (ev?.abbreviationHypothesis) {
        firstHypothesis = ev.abbreviationHypothesis;
      }
    }
  }

  const primaryRank = group.primaryRankedCandidate;
  const showExactScoreQualifier = group.variants.length > 1 || group.subgroups.length > 1;
  const qualityBadge = qualityBadgeInfo(qualityAssessment);

  return (
    <article
      className={containsSelected ? 'review-group-card selected' : 'review-group-card'}
      data-testid="review-group-card"
      data-group-key={group.key}
      data-expanded={isExpanded ? 'true' : 'false'}
    >
      <div className="review-group-header">
        {onToggleSelect && (
          <input
            type="checkbox"
            aria-label={`Select review group ${group.displaySurface}`}
            data-testid={`select-review-group-${group.displaySurface}`}
            checked={Boolean(isChecked)}
            onChange={onToggleSelect}
            style={{ marginTop: '0.2rem', flexShrink: 0 }}
          />
        )}
        <div
          className="review-group-main"
          onClick={onSelectGroup}
          style={onSelectGroup ? { cursor: 'pointer' } : undefined}
        >
          <div className="row-inline" style={{ gap: '0.4rem' }}>
            <strong className="review-group-title">{group.displaySurface}</strong>
            <span className="tag tag-mono" data-testid="review-group-occurrence-count">
              {group.occurrenceCount.toLocaleString('en-US')}{' '}
              {group.occurrenceCount === 1 ? 'occurrence' : 'occurrences'}
            </span>

            {group.hasMixedState ? (
              <>
                <span className="tag tag-amber" data-testid="review-group-mixed-state">
                  Mixed state
                </span>
                {group.states.map((st) => (
                  <span key={st} className={stateBadgeClass(st)}>
                    {st}: {(group.countsByState[st] ?? 0).toLocaleString('en-US')}
                  </span>
                ))}
              </>
            ) : (
              group.states[0] && (
                <span className={stateBadgeClass(group.states[0])}>{group.states[0]}</span>
              )
            )}

            {qualityBadge && (
              <span className={qualityBadge.className} data-testid="review-group-quality-badge">
                {qualityBadge.label}
              </span>
            )}

            {group.hasMixedAssociations && (
              <span className="tag tag-amber" data-testid="review-group-mixed-associations">
                Mixed associations ({group.subgroups.length} subgroups)
              </span>
            )}

            {group.variants.length > 1 && (
              <span className="tag" data-testid="review-group-case-family-tag">
                EN case variants ({group.variants.length})
              </span>
            )}

            {primaryRank && rankMode === 'c-value' &&
              (primaryRank.unigramGroup ? (
                <span className="tag tag-amber">Unigram (raw frequency only)</span>
              ) : (
                <span className="tag tag-indigo">
                  C-value
                  {showExactScoreQualifier ? ` (${primaryRank.group.surface})` : ''}:{' '}
                  {primaryRank.score?.toFixed(3)}
                </span>
              ))}

            {primaryRank && rankMode === 'frequency' && (
              <span className="tag tag-mono">f={primaryRank.features.frequency}</span>
            )}

            {hasStaged && (
              <span className="tag tag-indigo" data-testid="staged-cart-badge">
                staged in cart
              </span>
            )}
            {rejectedCount > 0 && (
              <span className="tag tag-danger">{rejectedCount} rejected (session)</span>
            )}
            {sessionResolvedCount > 0 && (
              <span className="tag tag-accent">{sessionResolvedCount} resolved (session)</span>
            )}
          </div>

          {group.variants.length > 1 && (
            <div className="small muted" data-testid="review-group-variants">
              Observed variants: <span className="mono">{formatBoundedVariants(group.variants)}</span>
            </div>
          )}

          {firstHypothesis && (
            <div className="small muted">
              Hypothesis only: <span className="mono">{firstHypothesis.longForm}</span> (
              <span className="mono">{firstHypothesis.acronym}</span>) — not auto-linked
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn btn-sm"
          data-testid="review-group-toggle"
          aria-expanded={isExpanded}
          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} review group ${group.displaySurface} (${group.occurrenceCount} ${group.occurrenceCount === 1 ? 'occurrence' : 'occurrences'})`}
          onClick={onToggleExpand}
        >
          {isExpanded ? 'Hide occurrences' : 'Inspect occurrences'}
        </button>
      </div>

      {isExpanded && (
        <div className="review-group-detail stack-sm" data-testid="review-group-detail">
          {(group.variants.length > 1 || group.subgroups.length > 1) && (
            <div className="small muted">
              {group.variants.length > 1
                ? `Grouped by conservative EN ordinary-word casing (${REVIEW_GROUP_CASE_POLICY_VERSION}). `
                : ''}
              Exact surfaces, UTF-16 spans, concept associations, and per-occurrence actions stay
              separate and require explicit review.
            </div>
          )}

          {group.subgroups.map((subgroup) => (
            <ReviewSubgroupTable
              key={subgroup.subgroupKey}
              subgroup={subgroup}
              showSubgroupHeader={group.subgroups.length > 1}
              rankMode={rankMode}
              page={resolveEffectiveSubgroupPage(subgroup)}
              onPageChange={(nextPage) => handleSubgroupPageChange(subgroup, nextPage)}
              renderOccurrenceRow={renderOccurrenceRow}
            />
          ))}
        </div>
      )}
    </article>
  );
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
  sessionResolvedMap,
  stagedSurfaces,
  staleWarning,
  evidenceBySpan,
  packSuggestionsBySpan,
  rankMode = 'source-order',
  groupedView = true,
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

  const handleGroupPageChange = (nextPage: number) => {
    setGroupPage(nextPage);
    prevGroupPageRef.current = nextPage;
    const firstIdx = (nextPage - 1) * DEFAULT_GROUP_PAGE_SIZE;
    groupAnchorKeyRef.current =
      effectiveReviewGroups[firstIdx]?.key ?? effectiveReviewGroups[0]?.key ?? null;
  };

  const handleFlatPageChange = (nextPage: number) => {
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

  if (occurrences.length === 0) {
    return (
      <div className="empty-state">
        <h3>No occurrences in this filter</h3>
        <p>Switch filter tabs or analyze another scientific passage to inspect candidates.</p>
      </div>
    );
  }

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
                  {formatCandidateReason(tag)}
                </span>
              ))}
            </div>
          )}
          {evidence?.abbreviationHypothesis && (
            <div className="small muted" style={{ marginTop: '0.25rem' }}>
              Hypothesis only: <span className="mono">{evidence.abbreviationHypothesis.longForm}</span> (
              <span className="mono">{evidence.abbreviationHypothesis.acronym}</span>) — not auto-linked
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
            <span className={stateBadgeClass(occ.state)}>{occ.state}</span>
            {stagedSurfaces?.has(occ.surface) && (
              <span className="tag tag-indigo" data-testid="staged-cart-badge">
                staged in cart
              </span>
            )}
            {isRejected && <span className="tag tag-danger">rejected (session)</span>}
            {sessionResolvedId && (
              <span className="tag tag-accent">
                resolved (session): {sessionResolvedId.slice(0, 8)}
              </span>
            )}
          </div>
        </td>

        <td className="small">
          <div>
            Concepts: <strong>{occ.conceptIds.length}</strong> · Forms:{' '}
            <strong>{occ.expressionIds.length}</strong>
          </div>
          <div className="muted">
            {effectiveResolved
              ? `Resolved concept: ${effectiveResolved.slice(0, 8)}`
              : 'Unresolved (requires explicit review)'}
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
                  Inspect {cid.slice(0, 8)}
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
                    Pack hint (unverified)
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
                Create concept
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
                  Stage concept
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
                {isRejected ? 'Undo reject' : 'Reject'}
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
                  Link form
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
                  Stage link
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
                  Resolve in session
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
          Target concept for &ldquo;Link form&rdquo; actions:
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
          {effectiveReviewGroups.length.toLocaleString('en-US')}{' '}
          {effectiveReviewGroups.length === 1 ? 'review group' : 'review groups'}
        </span>
        <span className="muted" aria-hidden="true">·</span>
        <span className="tag tag-mono" data-testid="visible-occurrence-count">
          {orderedOccurrences.length.toLocaleString('en-US')}{' '}
          {orderedOccurrences.length === 1 ? 'raw occurrence' : 'raw occurrences'}
        </span>
      </div>

      {onGroupedViewChange && (
        <div className="tabs" role="group" aria-label="Candidate review display mode">
          <button
            type="button"
            className="tab-btn"
            data-testid="view-mode-groups-btn"
            aria-pressed={groupedView}
            onClick={() => onGroupedViewChange(true)}
          >
            Review groups
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="view-mode-raw-btn"
            aria-pressed={!groupedView}
            onClick={() => onGroupedViewChange(false)}
          >
            Raw occurrences
          </button>
        </div>
      )}
    </div>
  );

  if (groupedView && effectiveReviewGroups.length > 0) {
    const groupSlice = paginateItems(effectiveReviewGroups, groupPage, DEFAULT_GROUP_PAGE_SIZE);
    const selectedCount = selectedGroupKeys?.size ?? 0;

    return (
      <div className="stack-sm" data-testid="grouped-candidate-list">
        {viewModeBar}
        {sharedLinkTargetBar}

        {onToggleSelectGroup && (
          <div className="bulk-selection-bar" data-testid="bulk-selection-bar">
            <div className="row-inline small" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
              <strong data-testid="bulk-selected-count">{selectedCount} selected</strong>
              {onSelectTopNRecommended && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid="bulk-select-top-n-recommended-btn"
                  onClick={onSelectTopNRecommended}
                >
                  Select recommended{topNRecommendedCount !== undefined ? ` (${topNRecommendedCount})` : ''}
                </button>
              )}
              {onSelectVisibleGroups && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="bulk-select-visible-btn"
                  onClick={() => onSelectVisibleGroups(groupSlice.items.map((g) => g.key))}
                >
                  Select page ({groupSlice.items.length})
                </button>
              )}
              {onSelectAllEligibleGroups && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="bulk-select-all-btn"
                  onClick={() =>
                    onSelectAllEligibleGroups(effectiveReviewGroups.map((g) => g.key))
                  }
                >
                  Select all ({effectiveReviewGroups.length})
                </button>
              )}
              {onDeselectAllGroups && selectedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="bulk-deselect-all-btn"
                  onClick={onDeselectAllGroups}
                >
                  Deselect all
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
                    Approve Selected as Concepts ({selectedCount})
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
                    Stage Selected Concepts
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
                    Approve Link to {effectiveLinkConceptLabel}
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
                      Stage Links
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
                    Route to Phrasebank
                  </button>
                )}
                {onBulkRejectSelected && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    data-testid="bulk-reject-session-btn"
                    onClick={onBulkRejectSelected}
                  >
                    Reject Selected (session)
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <PaginationBar
          testId="group-pagination"
          label="Compact review groups pagination"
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
              onToggleSelectGroup ? () => onToggleSelectGroup(group.key) : undefined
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
          label="Compact review groups bottom pagination"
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
        label="Candidate occurrences pagination"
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
              <th>Surface &amp; Span</th>
              <th>State</th>
              <th>Associations</th>
              <th>Explicit Review Actions</th>
            </tr>
          </thead>
          <tbody>{flatSlice.items.map(renderOccurrenceRow)}</tbody>
        </table>
      </div>
      <PaginationBar
        testId="candidate-pagination-bottom"
        label="Candidate occurrences bottom pagination"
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

