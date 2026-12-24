'use client';

import { Fragment } from 'react';
import type {
  DiscoverAiCoverageSummary,
  DiscoverAiReviewScopeSelection,
} from '@/application/discover-ai-review';
import type { AiReviewLedgerSummary } from '@/features/extraction/ai-review-controller';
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
  const safeTotal = Math.max(0, coverageSummary.totalEligibleGroups);
  const safeReviewed = Math.min(safeTotal, Math.max(0, coverageSummary.reviewedCount));
  const progressMax = Math.max(1, safeTotal);
  const pendingTotal = coverageSummary.pendingCount + coverageSummary.runningCount;
  const progressAriaLabel =
    locale === 'tr' ? 'Yapay zekâ inceleme kapsamı' : 'AI review coverage';
  const progressValueText = [
    t('closure26.ai.reviewed').replace('{count}', String(coverageSummary.reviewedCount)),
    t('closure26.ai.pending').replace('{count}', String(pendingTotal)),
    t('closure26.ai.failed').replace('{count}', String(coverageSummary.failedCount)),
    t('closure26.ai.excluded').replace(
      '{count}',
      String(coverageSummary.excludedOrCancelledCount),
    ),
    t('closure26.ai.scopeTotal').replace('{count}', String(safeTotal)),
  ].join(', ');

  const normalizePct = (pct: number): number =>
    safeTotal > 0 && Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;

  const visibleSegments = [
    normalizePct(reviewedPct) > 0
      ? { key: 'reviewed', pct: normalizePct(reviewedPct), backgroundColor: 'var(--d-primary)' }
      : null,
    normalizePct(pendingPct) > 0
      ? { key: 'pending', pct: normalizePct(pendingPct), backgroundColor: '#54675D' }
      : null,
    normalizePct(failedPct) > 0
      ? { key: 'failed', pct: normalizePct(failedPct), backgroundColor: 'var(--d-warning)' }
      : null,
    normalizePct(excludedPct) > 0
      ? { key: 'excluded', pct: normalizePct(excludedPct), backgroundColor: '#475569' }
      : null,
  ].filter(
    (segment): segment is { key: string; pct: number; backgroundColor: string } =>
      segment !== null,
  );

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
          style={{
            fontSize: '0.85rem',
            fontWeight: 600,
            color:
              coverageSummary.reviewedCount > 0 ? 'var(--d-primary)' : 'var(--d-muted)',
          }}
        >
          {t('closure26.ai.reviewed').replace('{count}', String(coverageSummary.reviewedCount))}
        </span>
        <span style={{ fontSize: '0.85rem', color: 'var(--d-text)' }}>
          {t('closure26.ai.pending').replace('{count}', String(pendingTotal))}
        </span>
        <span
          style={{
            fontSize: '0.85rem',
            fontWeight: coverageSummary.failedCount > 0 ? 600 : 400,
            color:
              coverageSummary.failedCount > 0 ? 'var(--d-warning)' : 'var(--d-muted)',
          }}
        >
          {t('closure26.ai.failed').replace('{count}', String(coverageSummary.failedCount))}
        </span>
        <span style={{ fontSize: '0.85rem', color: 'var(--d-muted)' }}>
          {t('closure26.ai.excluded').replace('{count}', String(coverageSummary.excludedOrCancelledCount))}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={progressAriaLabel}
        aria-valuemin={0}
        aria-valuemax={progressMax}
        aria-valuenow={safeReviewed}
        aria-valuetext={progressValueText}
        style={{
          display: 'flex',
          height: '8px',
          width: '100%',
          borderRadius: '4px',
          overflow: 'hidden',
          backgroundColor: '#e2e8dc',
          border: '1px solid #54675D',
        }}
      >
        {visibleSegments.map((segment, index) => (
          <Fragment key={segment.key}>
            {index > 0 && (
              <div
                aria-hidden="true"
                data-segment-separator="true"
                style={{
                  width: '2px',
                  flexShrink: 0,
                  backgroundColor: '#FFFFFF',
                }}
              />
            )}
            <div
              aria-hidden="true"
              data-segment-kind={segment.key}
              style={{
                width: `${segment.pct}%`,
                backgroundColor: segment.backgroundColor,
              }}
            />
          </Fragment>
        ))}
      </div>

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
