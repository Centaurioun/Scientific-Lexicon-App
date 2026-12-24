'use client';

import type {
  DiscoverAiCoverageSummary,
  DiscoverAiReviewScopeSelection,
} from '@/application/discover-ai-review';
import type { AiReviewLedgerSummary } from '@/features/extraction/ai-review-controller';
import {
  SegmentedCoverageBar,
  coverageSegmentClassName,
  type CoverageBarSegment,
} from '@/components/SegmentedCoverageBar';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverAiHumanDecisionCounts {
  readonly awaitingHumanReview: number;
  readonly decidedTargets: number;
  readonly stagedTargets: number;
  readonly pendingCommitTargets: number;
  readonly committedTargets: number;
}

export interface DiscoverAiReviewStatusViewProps {
  readonly coverageSummary: DiscoverAiCoverageSummary;
  readonly resolvedScope: DiscoverAiReviewScopeSelection;
  readonly ledgerSummary: AiReviewLedgerSummary | null;
  readonly humanDecisionCounts: DiscoverAiHumanDecisionCounts;
  readonly planIsStale: boolean;
  readonly reviewedPct: number;
  readonly pendingPct: number;
  readonly failedPct: number;
  readonly excludedPct: number;
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
}

export function DiscoverAiReviewStatusView({
  coverageSummary,
  resolvedScope,
  ledgerSummary,
  humanDecisionCounts,
  planIsStale,
  reviewedPct,
  pendingPct,
  failedPct,
  excludedPct,
  locale,
  t,
}: DiscoverAiReviewStatusViewProps) {
  const pendingTotal = coverageSummary.pendingCount + coverageSummary.runningCount;
  const reviewedLabel = t('closure26.ai.reviewed').replace(
    '{count}',
    String(coverageSummary.reviewedCount),
  );
  const pendingLabel = t('closure26.ai.pending').replace('{count}', String(pendingTotal));
  const failedLabel = t('closure26.ai.failed').replace(
    '{count}',
    String(coverageSummary.failedCount),
  );
  const excludedLabel = t('closure26.ai.excluded').replace(
    '{count}',
    String(coverageSummary.excludedOrCancelledCount),
  );
  const coverageSegments: readonly CoverageBarSegment[] = [
    {
      kind: 'reviewed',
      count: coverageSummary.reviewedCount,
      percentage: reviewedPct,
      label: reviewedLabel,
    },
    {
      kind: 'pending',
      count: pendingTotal,
      percentage: pendingPct,
      label: pendingLabel,
    },
    {
      kind: 'failed',
      count: coverageSummary.failedCount,
      percentage: failedPct,
      label: failedLabel,
    },
    {
      kind: 'excluded',
      count: coverageSummary.excludedOrCancelledCount,
      percentage: excludedPct,
      label: excludedLabel,
    },
  ];
  const coverageAriaValueText = t('closure26.ai.coverageProgressValue')
    .replace('{reviewed}', String(coverageSummary.reviewedCount))
    .replace('{total}', String(coverageSummary.totalEligibleGroups))
    .replace('{pending}', String(pendingTotal))
    .replace('{failed}', String(coverageSummary.failedCount))
    .replace('{excluded}', String(coverageSummary.excludedOrCancelledCount));

  return (
    <div
      data-testid="ai-review-coverage-bar"
      style={{
        padding: '0.85rem 1rem',
        backgroundColor: '#ffffff',
        border: '1px solid var(--d-border)',
        borderRadius: 'var(--radius-sm)',
      }}
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '0.45rem',
        }}
      >
        <strong style={{ fontSize: '0.95rem' }} data-testid="ai-review-scope-total">
          {t('closure26.ai.scopeTotal').replace('{count}', String(coverageSummary.totalEligibleGroups))}
          {coverageSummary.scopeMode === 'selected-subset'
            ? t('closure26.ai.scopeSubset')
                .replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups))
                .replace(
                  '{rejected}',
                  (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                    ? t('closure26.ai.scopeRejectedSuffix').replace(
                        '{count}',
                        String(coverageSummary.excludedBySessionRejectionCount),
                      )
                    : '',
                )
            : (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
              ? t('closure26.ai.scopeEligible')
                  .replace('{count}', String(coverageSummary.excludedBySessionRejectionCount))
                  .replace('{total}', String(coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups))
              : ''}
        </strong>
        <span
          className="coverage-legend-item"
          style={{
            fontSize: '0.85rem',
            fontWeight: 600,
            color:
              coverageSummary.reviewedCount > 0 ? 'var(--d-primary)' : 'var(--d-muted)',
          }}
        >
          <span
            className={`coverage-swatch ${coverageSegmentClassName('reviewed')}`}
            aria-hidden="true"
          />
          {reviewedLabel}
        </span>
        <span
          className="coverage-legend-item"
          style={{ fontSize: '0.85rem', color: 'var(--d-text)' }}
        >
          <span
            className={`coverage-swatch ${coverageSegmentClassName('pending')}`}
            aria-hidden="true"
          />
          {pendingLabel}
        </span>
        <span
          className="coverage-legend-item"
          style={{
            fontSize: '0.85rem',
            fontWeight: coverageSummary.failedCount > 0 ? 600 : 400,
            color:
              coverageSummary.failedCount > 0 ? 'var(--d-warning)' : 'var(--d-muted)',
          }}
        >
          <span
            className={`coverage-swatch ${coverageSegmentClassName('failed')}`}
            aria-hidden="true"
          />
          {failedLabel}
        </span>
        <span
          className="coverage-legend-item"
          style={{ fontSize: '0.85rem', color: 'var(--d-muted)' }}
        >
          <span
            className={`coverage-swatch ${coverageSegmentClassName('excluded')}`}
            aria-hidden="true"
          />
          {excludedLabel}
        </span>
      </div>

      <SegmentedCoverageBar
        segments={coverageSegments}
        total={coverageSummary.totalEligibleGroups}
        reviewedCount={coverageSummary.reviewedCount}
        ariaLabel={t('closure26.ai.coverageProgressLabel')}
        ariaValueText={coverageAriaValueText}
      />

      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          marginTop: '0.4rem',
          fontSize: '0.76rem',
          color: 'var(--d-muted)',
        }}
      >
        <span>
          {coverageSummary.reviewedCount} +{' '}
          {coverageSummary.pendingCount + coverageSummary.runningCount} +{' '}
          {coverageSummary.failedCount} + {coverageSummary.excludedOrCancelledCount} ={' '}
          {coverageSummary.totalEligibleGroups}. {t('closure26.ai.countNote')}
          {resolvedScope.visibleFilteredGroupCount !== resolvedScope.fullRunGroupCount && (
            <>
              {' '}
              {t('closure26.ai.filterNote')
                .replace('{visible}', String(resolvedScope.visibleFilteredGroupCount))
                .replace('{total}', String(resolvedScope.fullRunGroupCount))}
            </>
          )}
        </span>
        <span>
          {coverageSummary.isComplete
            ? t('closure26.ai.complete')
            : coverageSummary.isPartial
              ? t('closure26.ai.partial')
              : t('closure26.ai.ready')}
        </span>
      </div>

      {/* G01 Explicit Queue & Lifecycle Status Breakdown */}
      <div
        data-testid="ai-review-status-breakdown"
        className="row-inline"
        style={{
          flexWrap: 'wrap',
          gap: '0.35rem',
          marginTop: '0.55rem',
          paddingTop: '0.5rem',
          borderTop: '1px dashed var(--d-border)',
          fontSize: '0.74rem',
        }}
      >
        <span className="tag">
          {locale === 'tr' ? 'AI İçin Hazır:' : 'Ready:'}{' '}
          <strong>{resolvedScope.readyForAiPoolCount}</strong>
        </span>
        <span className="tag">
          {locale === 'tr' ? 'Kuyrukta / Bekleyen:' : 'Queued / Pending:'}{' '}
          <strong>{coverageSummary.pendingCount}</strong>
        </span>
        <span className="tag">
          {locale === 'tr' ? 'Çalışıyor:' : 'Running:'}{' '}
          <strong>{coverageSummary.runningCount}</strong>
        </span>
        <span className={coverageSummary.reviewedCount > 0 ? 'tag tag-green' : 'tag'}>
          {locale === 'tr' ? 'Başarılı:' : 'Succeeded:'}{' '}
          <strong>{coverageSummary.reviewedCount}</strong>
        </span>
        {coverageSummary.isPartial && (
          <span className="tag tag-amber">
            {locale === 'tr' ? 'Kısmi:' : 'Partial'}
          </span>
        )}
        <span className={(ledgerSummary?.failedGroups ?? 0) > 0 ? 'tag tag-amber' : 'tag'}>
          {locale === 'tr' ? 'Başarısız:' : 'Failed:'}{' '}
          <strong>{ledgerSummary?.failedGroups ?? 0}</strong>
        </span>
        <span className={(ledgerSummary?.unknownGroups ?? 0) > 0 ? 'tag tag-amber' : 'tag'}>
          {locale === 'tr' ? 'Belirsiz (Unknown):' : 'Unknown / Uncertain:'}{' '}
          <strong>{ledgerSummary?.unknownGroups ?? 0}</strong>
        </span>
        <span className="tag">
          {locale === 'tr' ? 'İptal:' : 'Cancelled:'}{' '}
          <strong>{ledgerSummary?.cancelledGroups ?? 0}</strong>
        </span>
        {planIsStale && (
          <span className="tag tag-amber">
            {locale === 'tr' ? 'Eski Plan (Stale)' : 'Stale'}
          </span>
        )}
        <span className="tag">
          {locale === 'tr' ? 'İnsan İncelemesi Bekleyen:' : 'Awaiting Human Review:'}{' '}
          <strong>{humanDecisionCounts.awaitingHumanReview}</strong>
        </span>
        <span className="tag">
          {locale === 'tr' ? 'Karar Verilen:' : 'Decided:'}{' '}
          <strong>{humanDecisionCounts.decidedTargets}</strong>
        </span>
        {humanDecisionCounts.stagedTargets > 0 && (
          <span className="tag">
            {locale === 'tr' ? 'Sepette (Staged):' : 'Staged:'}{' '}
            <strong>{humanDecisionCounts.stagedTargets}</strong>
          </span>
        )}
        {humanDecisionCounts.pendingCommitTargets > 0 && (
          <span className="tag tag-amber">
            {locale === 'tr' ? 'Onay Bekleyen (Pending Commit):' : 'Pending Commit:'}{' '}
            <strong>{humanDecisionCounts.pendingCommitTargets}</strong>
          </span>
        )}
        <span className={humanDecisionCounts.committedTargets > 0 ? 'tag tag-green' : 'tag'}>
          {locale === 'tr' ? 'Kanonik Kaydedilen (Committed):' : 'Committed:'}{' '}
          <strong>{humanDecisionCounts.committedTargets}</strong>
        </span>
      </div>
    </div>
  );
}
