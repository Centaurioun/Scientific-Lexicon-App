import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import type { ReviewComparisonSummary } from '@/domain/review-comparison';
import { formatLanguageUse } from '@/domain/schema';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface EnrichmentComparisonViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly comparisonSummary: ReviewComparisonSummary;
  readonly pagedComparisonGroups: ReviewComparisonSummary['groups'];
  readonly safeComparisonPage: number;
  readonly comparisonTotalPages: number;
  readonly comparisonPageSize: number;
  readonly selectedGroupKeys: readonly string[];
  readonly onToggleComparisonGroupSelection: (groupKey: string) => void;
  readonly onPageChange: (page: number) => void;
}

export function EnrichmentComparisonView({
  t,
  comparisonSummary,
  pagedComparisonGroups,
  safeComparisonPage,
  comparisonTotalPages,
  comparisonPageSize,
  selectedGroupKeys,
  onToggleComparisonGroupSelection,
  onPageChange,
}: EnrichmentComparisonViewProps) {
  const totalGroupCount = comparisonSummary.groups.length;

  return (
    <div className="stack-md" data-testid="f6-comparison-panel">
      <div className="banner banner-info small">
        {comparisonSummary.blindReviewLimitationDisclosure}
      </div>

      <div className="row-inline">
        <span className="tag" data-testid="f6-responded-count">
          Responded: {comparisonSummary.respondedSlotCount} /{' '}
          {comparisonSummary.eligibleSlotCount}
        </span>
        <span className="tag" data-testid="f6-abstain-count">
          Abstentions: {comparisonSummary.abstainSlotCount}
        </span>
        <span className="tag" data-testid="f6-missing-count">
          Missing slots: {comparisonSummary.missingSlotCount}
        </span>
        <span className="tag tag-danger" data-testid="f6-invalid-count">
          Invalid/rejected: {comparisonSummary.invalidResponseCount}
        </span>
      </div>

      <DataTable wrapped caption={t('tableCaption.enrichmentComparison')}>
        <thead>
          <tr>
            <DataTableHeaderCell>{t('review.selectProposal')}</DataTableHeaderCell>
            <DataTableHeaderCell>{t('review.targetConcept')}</DataTableHeaderCell>
            <DataTableHeaderCell>{t('review.proposedExpression')}</DataTableHeaderCell>
            <DataTableHeaderCell>{t('review.slotVotes')}</DataTableHeaderCell>
            <DataTableHeaderCell>{t('review.evidenceValidity')}</DataTableHeaderCell>
            <DataTableHeaderCell>{t('review.claimedDetails')}</DataTableHeaderCell>
          </tr>
        </thead>
          <tbody>
            {pagedComparisonGroups.map((group, idx) => {
              const absoluteIdx = (safeComparisonPage - 1) * comparisonPageSize + idx;
              const isAddable = group.operation === 'proposeExpression';
              const checked = selectedGroupKeys.includes(group.groupKey);
              return (
                <tr key={group.groupKey} className={checked ? 'row-selected' : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select proposal group ${absoluteIdx + 1} for ${group.targetConceptId}`}
                      data-testid={`select-comparison-group-${absoluteIdx}`}
                      disabled={!isAddable}
                      checked={checked}
                      onChange={() =>
                        onToggleComparisonGroupSelection(group.groupKey)
                      }
                    />
                  </td>
                  <td className="mono">
                    {group.targetConceptId}
                    <div className="muted small">rev {group.expectedConceptRevision}</div>
                  </td>
                  <td>
                    {group.text ? (
                      <>
                        <strong>{group.text}</strong>{' '}
                        <span className="tag">
                          {group.language ? formatLanguageUse(group.language) : '—'}
                        </span>{' '}
                        <span className="tag">{group.role}</span>
                      </>
                    ) : (
                      <span className="tag tag-amber">{group.operation}</span>
                    )}
                  </td>
                  <td>
                    <span
                      className={
                        group.disagreementDetected ? 'tag tag-amber' : 'tag tag-accent'
                      }
                    >
                      {group.voteSummaryLabel}
                    </span>
                    {group.disagreementDetected && (
                      <div className="small muted">{t('review.disagreement')}</div>
                    )}
                    <div className="small muted">{t('review.noAutoAccept')}</div>
                  </td>
                  <td>
                    <span
                      className={
                        group.evidenceValidity === 'supported-by-allowlisted-source'
                          ? 'tag tag-accent'
                          : group.evidenceValidity === 'mixed-supported-and-unverified'
                            ? 'tag tag-amber'
                            : group.evidenceValidity === 'unverified-claim'
                              ? 'tag tag-danger'
                              : 'tag'
                      }
                    >
                      {group.evidenceValidity}
                    </span>
                    {group.unverifiedEvidenceCount > 0 && (
                      <div className="small muted">
                        Unverified claim(s): {group.unverifiedEvidenceCount}
                      </div>
                    )}
                  </td>
                  <td className="small">
                    {group.slotDetails.map((d) => (
                      <div key={d.responseId} className="muted">
                        [{d.slotId}] ({d.claimedModel}, unauthenticated): {d.rationale}
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>

      {comparisonTotalPages > 1 && (
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <span className="muted small">
            Comparison page {safeComparisonPage} of {comparisonTotalPages} (
            {totalGroupCount} group(s), {comparisonPageSize} per page)
          </span>
          <div className="row-inline">
            <button
              type="button"
              className="btn btn-sm"
              disabled={safeComparisonPage <= 1}
              onClick={() => onPageChange(safeComparisonPage - 1)}
            >
              {t('closure.review.prev')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safeComparisonPage >= comparisonTotalPages}
              onClick={() => onPageChange(safeComparisonPage + 1)}
            >
              {t('closure.review.next')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
