'use client';

import type { ScientificQualityFilterMode } from '@/application/candidate-quality';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverScientificControlsViewProps {
  readonly qualityFilter: ScientificQualityFilterMode;
  readonly onQualityFilterChange: (mode: ScientificQualityFilterMode) => void;
  readonly prioritizeScientificQuality: boolean;
  readonly onPrioritizeScientificQualityChange: (prioritize: boolean) => void;
  readonly hasSemanticIndex: boolean;
  readonly lexiconConceptsIndexed: number;
  readonly lexiconConceptsEligible: number;
  readonly discoverGroupsIndexed: number;
  readonly allRunReviewGroupsCount: number;
  readonly localRuntimeReady: boolean;
  readonly onIndexRun: () => void;
  readonly t: (key: UiMessageKey) => string;
}

export function DiscoverScientificControlsView({
  qualityFilter,
  onQualityFilterChange,
  prioritizeScientificQuality,
  onPrioritizeScientificQualityChange,
  hasSemanticIndex,
  lexiconConceptsIndexed,
  lexiconConceptsEligible,
  discoverGroupsIndexed,
  allRunReviewGroupsCount,
  localRuntimeReady,
  onIndexRun,
  t,
}: DiscoverScientificControlsViewProps) {
  return (
    <div className="collapsible-drawer stack-sm" data-testid="scientific-quality-and-embedding-bar">
      <div className="collapsible-drawer-header">
        <div className="row-inline" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
          <label htmlFor="scientific-quality-filter-select" className="small">
            <strong>{t('discover.qualityFilter')}</strong>
          </label>
          <select
            id="scientific-quality-filter-select"
            className="select"
            data-testid="scientific-quality-filter-select"
            style={{ width: 'auto', padding: '0.28rem 0.55rem', fontSize: '0.8rem' }}
            value={qualityFilter}
            onChange={(e) => onQualityFilterChange(e.target.value as ScientificQualityFilterMode)}
          >
            <option value="all">{t('discover.allCandidates')}</option>
            <option value="hide-low-priority-noise">{t('discover.hideNoise')}</option>
            <option value="scientific-and-symbols-only">{t('discover.scientificOnly')}</option>
            <option value="academic-phrases-only">{t('discover.phrasesOnly')}</option>
            <option value="low-priority-noise-only">{t('discover.noiseOnly')}</option>
          </select>

          <label className="checkbox-row small">
            <input
              type="checkbox"
              data-testid="prioritize-scientific-quality-checkbox"
              checked={prioritizeScientificQuality}
              onChange={(e) => onPrioritizeScientificQualityChange(e.target.checked)}
            />
            <span>{t('discover.priority')}</span>
          </label>
        </div>

        <div
          className="row-inline"
          style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}
        >
          <span className="small muted" data-testid="discover-semantic-status">
            {hasSemanticIndex
              ? `Local retrieval: Lexicon ${lexiconConceptsIndexed}/${lexiconConceptsEligible} concepts · Discover (RAM) ${discoverGroupsIndexed}/${allRunReviewGroupsCount} groups`
              : t('discover.lexicalOnly')}
          </span>
          {hasSemanticIndex && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="discover-index-run-btn"
              disabled={!localRuntimeReady || allRunReviewGroupsCount === 0}
              onClick={onIndexRun}
              title={localRuntimeReady ? t('discover.indexRunHelp') : t('retrieval.loadHelp')}
            >
              {t('discover.indexRun')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
