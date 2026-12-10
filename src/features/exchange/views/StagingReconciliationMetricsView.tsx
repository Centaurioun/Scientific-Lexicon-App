import type { StagingReconciliationCounts } from '@/application/staging-reconciliation';
import type { UiLocale } from '../staging-collections-i18n';

export interface StagingReconciliationMetricsViewProps {
  readonly locale: UiLocale;
  readonly counts: StagingReconciliationCounts;
}

export function StagingReconciliationMetricsView({
  locale,
  counts,
}: StagingReconciliationMetricsViewProps) {
  const tr = locale === 'tr';

  return (
    <div className="metrics-strip" data-testid="staging-reconciliation-metrics" style={{ marginBottom: 0 }}>
      <div className="metric-chip">
        <strong>{counts.totalRows.toLocaleString('en-US')}</strong>
        <span>{tr ? 'Satır' : 'Rows'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.conceptGroupCount.toLocaleString('en-US')}</strong>
        <span>{tr ? 'Kavram Grubu' : 'Groups'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.exactOverlapCount}</strong>
        <span>{tr ? 'Tam Örtüşme' : 'Exact Overlap'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.lessCompleteCount}</strong>
        <span>{tr ? 'Daha Eksik' : 'Less Complete'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.moreCompleteCount}</strong>
        <span>{tr ? 'Tamamlayıcı' : 'More Complete'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.conflictingCount}</strong>
        <span>{tr ? 'Çakışma' : 'Conflicting'}</span>
      </div>
      <div className="metric-chip">
        <strong>
          {counts.ambiguousCount + counts.homonymCount}
        </strong>
        <span>{tr ? 'Belirsiz / Eşadlı' : 'Ambiguous / Homonym'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.potentiallyNewCount}</strong>
        <span>{tr ? 'Potansiyel Yeni' : 'Potentially New'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.protectedNotationCount}</strong>
        <span>{tr ? 'Korumalı Gösterim' : 'Protected'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.unresolvedDecisionCount}</strong>
        <span>{tr ? 'Kararsız' : 'Unresolved'}</span>
      </div>
      <div className="metric-chip">
        <strong>{counts.decidedCount}</strong>
        <span>{tr ? 'Kararlı' : 'Decided'}</span>
      </div>
      {counts.staleDecisionCount > 0 && (
        <div className="metric-chip">
          <strong style={{ color: 'var(--amber)' }}>
            {counts.staleDecisionCount}
          </strong>
          <span>{tr ? 'Eski Karar' : 'Stale'}</span>
        </div>
      )}
    </div>
  );
}
