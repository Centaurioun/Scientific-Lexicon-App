'use client';

import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverCandidateReviewHeaderViewProps {
  readonly primaryLayout: 'research' | 'reading';
  readonly groupedView: boolean;
  readonly aiAssistanceOpen: boolean;
  readonly algorithmVersion: string;
  readonly showShareButtons: boolean;
  readonly onSelectCandidatesMode: () => void;
  readonly onToggleAiReviewMode: () => void;
  readonly onShareSource: () => void;
  readonly onShareTarget: () => void;
  readonly t: (key: UiMessageKey) => string;
}

export function DiscoverCandidateReviewHeaderView({
  primaryLayout,
  groupedView,
  aiAssistanceOpen,
  algorithmVersion,
  showShareButtons,
  onSelectCandidatesMode,
  onToggleAiReviewMode,
  onShareSource,
  onShareTarget,
  t,
}: DiscoverCandidateReviewHeaderViewProps) {
  return (
    <>
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div className="row-inline">
          <div className="tabs" role="group" aria-label={t('discover.centerMode')}>
            <button
              type="button"
              className="tab-btn"
              data-testid="discover-mode-candidates-btn"
              aria-pressed={!aiAssistanceOpen}
              onClick={onSelectCandidatesMode}
            >
              {t('discover.manualBulk')}
            </button>
            <button
              type="button"
              className="tab-btn"
              data-testid="discover-mode-ai-review-btn"
              aria-pressed={aiAssistanceOpen}
              onClick={onToggleAiReviewMode}
            >
              {t('discover.aiReview')}
            </button>
          </div>
          <details className="small" data-testid="discover-review-details">
            <summary>{t('shell.details')}</summary>
            <span className="mono">{algorithmVersion}</span>
      {showShareButtons && (
        <div className="row-inline">
          <button type="button" className="btn btn-sm" onClick={onShareSource}>
            {t('discover.shareSource')}
          </button>
          <button type="button" className="btn btn-sm" onClick={onShareTarget}>
            {t('discover.shareTarget')}
          </button>
        </div>
      )}
          </details>
        </div>
      </div>

    </>
  );
}
