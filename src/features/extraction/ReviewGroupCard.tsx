'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  REVIEW_GROUP_CASE_POLICY_VERSION,
  type ReviewGroup,
  type ReviewGroupSubgroup,
} from '@/application/review-groups';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CandidateEvidence } from '@/domain/candidate-evidence';
import type { DictionaryPackSuggestion } from '@/domain/dictionary-pack';
import type { RankMode } from '@/domain/ranking';
import type { Occurrence } from '@/domain/schema';
import {
  DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
  paginateItems,
  reconcileSubgroupOccurrencePages,
  type PreviousSubgroupPaginationState,
} from './pagination';

const MAX_DISPLAY_PACK_ENTRIES = 5;
const MAX_DISPLAY_NESTED_CONTAINERS = 6;
const MAX_DISPLAY_VARIANTS = 5;

export function buildBoundedOccurrenceSnippet(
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

export function stateBadgeClass(state: Occurrence['state']): string {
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

export function qualityBadgeInfo(
  assessment: ScientificCandidateAssessment | undefined,
  locale: UiLocale = 'en',
): { label: string; className: string } | null {
  if (!assessment) return null;
  switch (assessment.category) {
    case 'domain-terminology':
      return {
        label:
          assessment.priorityTier === 'high-priority'
            ? translate(locale, 'candidateBadge.high')
            : translate(locale, 'candidateBadge.scientific'),
        className: 'tag tag-accent',
      };
    case 'clinical-procedure':
      return { label: translate(locale, 'candidateBadge.clinical'), className: 'tag tag-accent' };
    case 'methods-or-statistics':
      return { label: translate(locale, 'candidateBadge.methods'), className: 'tag tag-indigo' };
    case 'abbreviation-or-symbol':
      return { label: translate(locale, 'candidateBadge.symbol'), className: 'tag tag-indigo' };
    case 'academic-phraseology':
      return { label: translate(locale, 'candidateBadge.phrase'), className: 'tag tag-amber' };
    case 'nested-subterm':
      return { label: translate(locale, 'candidateBadge.nested'), className: 'tag tag-indigo' };
    case 'study-local-label':
      return { label: translate(locale, 'candidateBadge.study'), className: 'tag' };
    case 'uncertain':
      return { label: translate(locale, 'candidateBadge.review'), className: 'tag tag-amber' };
    case 'low-priority-fragment-or-noise':
      return { label: translate(locale, 'candidateBadge.noise'), className: 'tag' };
  }
}

export function formatBoundedEntryIds(sug: DictionaryPackSuggestion): string {
  const total = sug.entries.length;
  const head = sug.entries
    .slice(0, MAX_DISPLAY_PACK_ENTRIES)
    .map((e) => e.externalId ?? e.id)
    .join(', ');
  if (total <= MAX_DISPLAY_PACK_ENTRIES) return head;
  return `${head} (+${(total - MAX_DISPLAY_PACK_ENTRIES).toLocaleString('en-US')} more of ${total.toLocaleString('en-US')})`;
}

export function formatBoundedNestedSurfaces(surfaces: readonly string[]): string {
  if (surfaces.length <= MAX_DISPLAY_NESTED_CONTAINERS) {
    return surfaces.join(', ');
  }
  const head = surfaces.slice(0, MAX_DISPLAY_NESTED_CONTAINERS).join(', ');
  return `${head} (+${surfaces.length - MAX_DISPLAY_NESTED_CONTAINERS} more)`;
}

export function formatBoundedVariants(
  variants: readonly { surface: string; count: number }[],
): string {
  const head = variants
    .slice(0, MAX_DISPLAY_VARIANTS)
    .map((v) => `${v.surface} (${v.count.toLocaleString('en-US')})`)
    .join(', ');
  if (variants.length <= MAX_DISPLAY_VARIANTS) return head;
  return `${head} (+${(variants.length - MAX_DISPLAY_VARIANTS).toLocaleString('en-US')} more)`;
}

export function PaginationBar({
  itemKind = 'occurrence',
  rangeRef,
  testId,
  label,
  page,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
}: {
  itemKind?: 'term' | 'occurrence';
  rangeRef?: React.Ref<HTMLSpanElement>;
  testId: string;
  label: string;
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (nextPage: number) => void;
}) {
  const { t, locale } = useUiLocale();
  const tr = locale === 'tr';
  const format = (n: number) => n.toLocaleString(tr ? 'tr-TR' : 'en-US');
  const range = `${format(startIndex + 1)}–${format(endIndex)}`;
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
      <span className="small muted mono" ref={rangeRef} tabIndex={rangeRef ? -1 : undefined}>
        {tr
          ? `${format(totalItems)} ${itemKind === 'term' ? 'terimden' : 'kullanımdan'} ${range} gösteriliyor (Sayfa ${format(page)} / ${format(totalPages)})`
          : `Showing ${range} of ${format(totalItems)} (Page ${format(page)} of ${format(totalPages)})`}
      </span>
      <div className="row-inline" style={{ gap: '0.35rem' }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(1)}
        >
          {t('groups.first')}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          {t('groups.previous')}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        >
          {t('groups.next')}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(totalPages)}
        >
          {t('groups.last')}
        </button>
      </div>
    </nav>
  );
}

export function ReviewSubgroupTable({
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
  const { t, locale } = useUiLocale();
  const tr = locale === 'tr';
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
            <span className={stateBadgeClass(subgroup.state)}>{t(`occurrence.${subgroup.state}`)}</span>
            <span className="tag tag-mono">
              {subgroup.count.toLocaleString('en-US')}{' '}
              {tr ? 'kullanım' : subgroup.count === 1 ? 'occurrence' : 'occurrences'}
            </span>
            <span className="small muted">
              {tr ? 'Kavramlar' : 'Concepts'}: {subgroup.conceptIds.length} · {tr ? 'Biçimler' : 'Forms'}: {subgroup.expressionIds.length}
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
          label={tr
            ? `${subgroup.surface} kullanımları (${t(`occurrence.${subgroup.state}`)})`
            : `Occurrences for ${subgroup.surface} (${subgroup.state})`}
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
              <th style={{ width: '34%' }}>{t('groups.span')}</th>
              <th style={{ width: '18%' }}>{t('groups.state')}</th>
              <th style={{ width: '22%' }}>{t('groups.links')}</th>
              <th style={{ width: '26%' }}>{t('groups.actions')}</th>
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

export function ReviewGroupCard({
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
  onToggleSelect?: (extend: boolean) => void;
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
  const { t, locale } = useUiLocale();
  const tr = locale === 'tr';
  const countLabel = tr ? 'kullanım' : group.occurrenceCount === 1 ? 'occurrence' : 'occurrences';
  const [subgroupPageByKey, setSubgroupPageByKey] = useState<Record<string, number>>({});
  const prevSubgroupsRef = useRef<PreviousSubgroupPaginationState[]>([]);
  const lastRevealRef = useRef<number>(revealOccurrenceSeq);

  // The first selection can add several lines of bulk actions above the focused row.
  const checkboxRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const checkbox = checkboxRef.current;
    if (checkbox && checkbox === document.activeElement) {
      checkbox.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [isChecked]);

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
  const qualityBadge = group.states.every(state => state === 'new-candidate')
    ? qualityBadgeInfo(qualityAssessment, locale) : null;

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
            ref={checkboxRef}
            type="checkbox"
            aria-label={tr ? `${group.displaySurface} terimini seç` : `Select review group ${group.displaySurface}`}
            data-testid={`select-review-group-${group.displaySurface}`}
            disabled={rejectedCount > 0}
            checked={Boolean(isChecked)}
            title={tr ? 'Aralık seçmek için Shift ile tıklayın' : 'Shift-click to select a range'}
            onChange={event => onToggleSelect('shiftKey' in event.nativeEvent && event.nativeEvent.shiftKey === true)}
            style={{ marginTop: '0.2rem', flexShrink: 0 }}
          />
        )}
        <div
          className="review-group-main"
          onClick={onSelectGroup}
          style={onSelectGroup ? { cursor: 'pointer' } : undefined}
        >
          <div className="row-inline" style={{ gap: '0.4rem' }}>
            <button type="button" className="review-group-title" aria-expanded={isExpanded}
              aria-label={tr ? `${group.displaySurface} ayrıntıları` : `${group.displaySurface} details`}
              onClick={onToggleExpand}>{group.displaySurface}</button>
            <span className="tag tag-mono" data-testid="review-group-occurrence-count">
              {group.occurrenceCount.toLocaleString('en-US')}{' '}
              {countLabel}
            </span>

            {group.hasMixedState ? (
              <>
                <span className="tag tag-amber" data-testid="review-group-mixed-state">
                  {t('groups.mixed')}
                </span>
                {group.states.map((st) => (
                  <span key={st} className={stateBadgeClass(st)}>
                    {t(`occurrence.${st}`)}: {(group.countsByState[st] ?? 0).toLocaleString('en-US')}
                  </span>
                ))}
              </>
            ) : (
              group.states[0] && (
                <span className={stateBadgeClass(group.states[0])}>{t(`occurrence.${group.states[0]}`)}</span>
              )
            )}

            {qualityBadge && (
              <span className={qualityBadge.className} data-testid="review-group-quality-badge">
                {qualityBadge.label}
              </span>
            )}

            {group.hasMixedAssociations && (
              <span className="tag tag-amber" data-testid="review-group-mixed-associations">
                {tr ? 'Farklı bağlantılar' : 'Mixed associations'} ({group.subgroups.length} {tr ? 'alt grup' : 'subgroups'})
              </span>
            )}

            {group.variants.length > 1 && (
              <span className="tag" data-testid="review-group-case-family-tag">
                {tr ? 'İngilizce yazım biçimleri' : 'EN case variants'} ({group.variants.length})
              </span>
            )}

            {primaryRank &&
              rankMode === 'c-value' &&
              (primaryRank.unigramGroup ? (
                <span className="tag tag-amber">{t('groups.unigram')}</span>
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
                {tr ? 'İnceleme listesinde' : 'staged in cart'}
              </span>
            )}
            {rejectedCount > 0 && (
              <span className="tag tag-danger">{rejectedCount} {tr ? 'bu oturumda reddedildi' : 'rejected (session)'}</span>
            )}
            {sessionResolvedCount > 0 && (
              <span className="tag tag-accent">{sessionResolvedCount} {tr ? 'bu oturumda eşleştirildi' : 'resolved (session)'}</span>
            )}
          </div>

          {group.variants.length > 1 && (
            <div className="small muted" data-testid="review-group-variants">
              {tr ? 'Metindeki biçimler' : 'Observed variants'}: <span className="mono">{formatBoundedVariants(group.variants)}</span>
            </div>
          )}

          {firstHypothesis && (
            <div className="small muted">
              {tr ? 'Olası açılım' : 'Hypothesis only'}: <span className="mono">{firstHypothesis.longForm}</span> (
              <span className="mono">{firstHypothesis.acronym}</span>) {tr ? '· Otomatik bağlanmadı' : '· not auto-linked'}
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn btn-sm"
          data-testid="review-group-toggle"
          aria-expanded={isExpanded}
          aria-label={tr
            ? `${group.displaySurface} kullanımlarını ${isExpanded ? 'gizle' : 'göster'} (${group.occurrenceCount})`
            : `${isExpanded ? 'Collapse' : 'Expand'} review group ${group.displaySurface} (${group.occurrenceCount} ${countLabel})`}
          onClick={onToggleExpand}
        >
          {isExpanded ? t('groups.hide') : t('groups.inspect')}
        </button>
      </div>

      {isExpanded && (
        <div className="review-group-detail stack-sm" data-testid="review-group-detail">
          {(group.variants.length > 1 || group.subgroups.length > 1) && (
            <div className="small muted">
              {group.variants.length > 1
                ? tr ? `İngilizce yazım biçimleri büyük/küçük harf kuralına göre gruplandı (${REVIEW_GROUP_CASE_POLICY_VERSION}). ` : `Grouped by conservative EN ordinary-word casing (${REVIEW_GROUP_CASE_POLICY_VERSION}). `
                : ''}
              {tr ? 'Yazım biçimleri, UTF-16 konumları, kavram bağlantıları ve her kullanıma ait işlemler ayrı tutulur. Her birini inceleyin.' : 'Exact surfaces, UTF-16 spans, concept associations, and per-occurrence actions stay separate and require explicit review.'}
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
