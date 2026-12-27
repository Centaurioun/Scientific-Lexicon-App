'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import type {
  DiscoverAiCoverageSummary,
  EvaluatedDiscoverAiReview,
  GroundedAiGroupRecommendation,
  GroundedAiMissingTermProposal,
} from '@/application/discover-ai-review';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverAiRecommendationResultsProps {
  readonly evaluatedReview: EvaluatedDiscoverAiReview;
  readonly coverageSummary: DiscoverAiCoverageSummary;
  readonly selectedGroupKeys: ReadonlySet<string>;
  readonly selectedMissingIds: ReadonlySet<string>;
  readonly t: (key: UiMessageKey) => string;
  readonly onSelectAllLowRisk: () => void;
  readonly onDeselectAll: () => void;
  readonly onApproveSelectedRecommendations: (
    commitMode: 'stage-cart' | 'propose-batches',
  ) => void;
  readonly onToggleGroupSelection: (groupKey: string) => void;
  readonly onToggleMissingSelection: (proposalId: string) => void;
  readonly onSelectGroupAndOccurrence: (groupKey: string, occurrenceId: string) => void;
}

export function DiscoverAiRecommendationResults({
  evaluatedReview,
  coverageSummary,
  selectedGroupKeys,
  selectedMissingIds,
  t,
  onSelectAllLowRisk,
  onDeselectAll,
  onApproveSelectedRecommendations,
  onToggleGroupSelection,
  onToggleMissingSelection,
  onSelectGroupAndOccurrence,
}: DiscoverAiRecommendationResultsProps) {
  return (
    <>
      {/* Preserved Frame 05 Group-Level Quick Approval Bar & Table */}
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
          padding: '0.75rem 0.9rem',
          backgroundColor: 'var(--d-primary-soft)',
          border: '1px solid #bfd6c8',
          borderRadius: '6px',
        }}
      >
        <div className="small">
          <strong>{t('closure.ai.approval')}</strong>{' '}
          {t('closure.ai.approvalCount').replace('{count}', String(selectedGroupKeys.size))}
          {selectedMissingIds.size > 0
            ? ', ' +
              t('closure.ai.missingCount').replace('{count}', String(selectedMissingIds.size))
            : ''}
          {coverageSummary.isPartial && (
            <span className="tag tag-amber" style={{ marginLeft: '0.5rem' }}>
              Partial coverage ({coverageSummary.reviewedCount}/
              {coverageSummary.totalEligibleGroups} groups reviewed)
            </span>
          )}
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="ai-review-select-recommended-btn"
            onClick={onSelectAllLowRisk}
          >
            Select recommended (
            {evaluatedReview.groundedGroups.filter((g) => g.defaultSelected).length})
          </button>
          <button type="button" className="btn btn-sm" onClick={onDeselectAll}>
            {t('aiReview.clear')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onApproveSelectedRecommendations('stage-cart')}
          >
            {t('aiReview.stage')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="ai-review-approve-selected-btn"
            onClick={() => onApproveSelectedRecommendations('propose-batches')}
          >
            Review &amp; Approve Selected ({selectedGroupKeys.size + selectedMissingIds.size})
          </button>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <DataTable
          caption={t('tableCaption.extractionAiRecommendations')}
          className=""
          data-testid="ai-review-recommendations-table"
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '0.82rem',
            border: '1px solid var(--d-border)',
          }}
        >
          <thead>
            <tr style={{ backgroundColor: '#f1f5ef', textAlign: 'left' }}>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.approve')}</DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.candidate')}</DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.recommend')}</DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.target')}</DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem' }}>{t('aiReview.grounding')}</DataTableHeaderCell>
            </tr>
          </thead>
          <tbody>
            {evaluatedReview.groundedGroups.map((item: GroundedAiGroupRecommendation) => {
              const groupKey = item.recommendation.groupKey;
              const checked = selectedGroupKeys.has(groupKey);
              const repOcc = item.group.occurrences[0];
              return (
                <tr
                  key={groupKey}
                  style={{
                    borderBottom: '1px solid var(--d-border)',
                    backgroundColor: checked ? '#edf5f0' : '#ffffff',
                  }}
                >
                  <td style={{ padding: '0.45rem 0.6rem' }}>
                    <input
                      type="checkbox"
                      aria-label={t('aiReview.selectRecommendation').replace(
                        '{surface}',
                        item.group.displaySurface,
                      )}
                      disabled={!item.isValid}
                      checked={checked}
                      onChange={() => onToggleGroupSelection(groupKey)}
                    />
                  </td>
                  <td style={{ padding: '0.45rem 0.6rem' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-subtle"
                      onClick={() =>
                        repOcc && onSelectGroupAndOccurrence(item.group.key, repOcc.id)
                      }
                    >
                      {item.group.displaySurface}
                    </button>{' '}
                    <span className="muted small">(&times;{item.group.occurrenceCount})</span>
                  </td>
                  <td style={{ padding: '0.45rem 0.6rem' }}>
                    <span className="tag">{item.recommendation.recommendedAction}</span>
                  </td>
                  <td style={{ padding: '0.45rem 0.6rem' }}>
                    {item.recommendation.targetConceptId
                      ? `Link -> ${item.recommendation.targetConceptId.slice(0, 8)}`
                      : item.recommendation.suggestedRole || 'preferred'}
                  </td>
                  <td style={{ padding: '0.45rem 0.6rem' }}>
                    {item.hasConflictOrRisk && (
                      <span className="tag tag-amber" style={{ marginRight: '0.35rem' }}>
                        {t('aiReview.needs')}
                      </span>
                    )}
                    {item.validationNote}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </div>

      {evaluatedReview.groundedMissingTerms.length > 0 && (
        <div className="stack-sm">
          <h4 style={{ margin: 0 }}>
            Source-Grounded Missing Term Proposals ({evaluatedReview.groundedMissingTerms.length})
          </h4>
          {evaluatedReview.groundedMissingTerms.map((m: GroundedAiMissingTermProposal) => {
            const checked = selectedMissingIds.has(m.proposal.proposalId);
            return (
              <div
                key={m.proposal.proposalId}
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  padding: '0.45rem 0.65rem',
                  borderRadius: '4px',
                  border: '1px solid var(--d-border)',
                  backgroundColor: m.isSourceGrounded ? '#ffffff' : '#fef2f2',
                  fontSize: '0.8rem',
                }}
              >
                <label className="row-inline" style={{ gap: '0.5rem' }}>
                  <input
                    type="checkbox"
                    disabled={!m.isSourceGrounded}
                    checked={checked}
                    onChange={() => onToggleMissingSelection(m.proposal.proposalId)}
                  />
                  <strong>{m.proposal.surface}</strong>
                  <span className="muted">({m.validationNote})</span>
                </label>
                <span className="tag">
                  {m.isSourceGrounded ? 'Verified UTF-16 Span' : 'Unresolved (Blocked)'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
