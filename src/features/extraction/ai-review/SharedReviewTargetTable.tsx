'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import type {
  HumanFieldDecisionKind,
  HumanSuitabilityDecision,
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';

export const SHARED_REVIEW_FIELD_KIND_LABELS: Record<
  ReviewFieldKind,
  { readonly en: string; readonly tr: string }
> = {
  'en-expression': { en: 'EN Expression', tr: 'İngilizce İfade' },
  'tr-expression': { en: 'TR Expression', tr: 'Türkçe İfade' },
  abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
  'subject-field': { en: 'Subject Field', tr: 'Alan / Disiplin' },
  definition: { en: 'Definition', tr: 'Tanım' },
  relation: { en: 'Relation', tr: 'İlişki' },
  'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
};

export const SHARED_REVIEW_SUITABILITY_LABELS: Record<
  SuitabilityClassification,
  { readonly en: string; readonly tr: string; readonly tone: string }
> = {
  suitable: { en: 'Suitable Term', tr: 'Uygun Terim', tone: 'tag-green' },
  'academic-phrasebank': {
    en: 'Phrasebank Candidate',
    tr: 'İfade Bankası Adayı',
    tone: 'tag-amber',
  },
  'possibly-non-term': {
    en: 'Possibly Non-Term',
    tr: 'Terim Olmayabilir',
    tone: 'tag-amber',
  },
  'context-dependent': { en: 'Context-Dependent', tr: 'Bağlama Bağlı', tone: 'tag' },
  'possible-duplicate': {
    en: 'Possible Duplicate',
    tr: 'Olası Tekrar / Eşdeğer',
    tone: 'tag-amber',
  },
  uncertain: { en: 'Uncertain Suitability', tr: 'Belirsiz Uygunluk', tone: 'tag' },
};

export interface SharedReviewTargetTableProps {
  readonly filteredEvaluations: readonly SharedReviewTargetEvaluation[];
  readonly fieldKindFilter: 'all' | ReviewFieldKind;
  readonly suitabilityFilter: 'all' | SuitabilityClassification;
  readonly missingOnlyFilter: boolean;
  readonly conflictsOnlyFilter: boolean;
  readonly editingProposalId: string | null;
  readonly editingProposalText: string;
  readonly locale: UiLocale;
  readonly onBulkFieldAction: (
    fieldKind: ReviewFieldKind | 'all-actionable',
    decision: 'accept' | 'reject' | 'defer' | 'pending',
  ) => void;
  readonly onFieldKindFilterChange: (value: 'all' | ReviewFieldKind) => void;
  readonly onSuitabilityFilterChange: (value: 'all' | SuitabilityClassification) => void;
  readonly onMissingOnlyFilterChange: (checked: boolean) => void;
  readonly onConflictsOnlyFilterChange: (checked: boolean) => void;
  readonly onSuitabilityDecision: (
    targetId: string,
    decision: HumanSuitabilityDecision,
  ) => void;
  readonly onFieldDecision: (
    targetId: string,
    proposalId: string,
    decision: HumanFieldDecisionKind,
    editedValue?: string,
  ) => void;
  readonly onStartEditProposal: (proposalId: string, initialText: string) => void;
  readonly onEditingProposalTextChange: (text: string) => void;
  readonly onCancelEditProposal: () => void;
}

export function SharedReviewTargetTable({
  filteredEvaluations,
  fieldKindFilter,
  suitabilityFilter,
  missingOnlyFilter,
  conflictsOnlyFilter,
  editingProposalId,
  editingProposalText,
  locale,
  onBulkFieldAction,
  onFieldKindFilterChange,
  onSuitabilityFilterChange,
  onMissingOnlyFilterChange,
  onConflictsOnlyFilterChange,
  onSuitabilityDecision,
  onFieldDecision,
  onStartEditProposal,
  onEditingProposalTextChange,
  onCancelEditProposal,
}: SharedReviewTargetTableProps) {
  return (
    <>
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
          borderBottom: '1px solid var(--d-border)',
          paddingBottom: '0.65rem',
        }}
      >
        <div>
          <strong style={{ fontSize: '1rem' }}>
            {locale === 'tr'
              ? 'Ortak Terminoloji İnceleme Tezgâhı (Alan Düzeyinde Karar ve Uygunluk)'
              : 'Shared Terminology Review Workbench (Field-Level Decisions & Suitability)'}
          </strong>
          <p className="small muted" style={{ margin: '0.15rem 0 0' }}>
            {locale === 'tr'
              ? 'Her alan önerisini (EN, TR, Kısaltma, Alan, Tanım) ve terim uygunluk değerlendirmesini birbirinden bağımsız olarak kabul edin, düzenleyin, reddedin veya erteleyin.'
              : 'Accept, edit, reject, or defer individual field proposals (EN, TR, Abbreviation, Subject Field, Definition) independently of term suitability.'}
          </p>
        </div>

        {/* Risk-aware bulk-by-field actions */}
        <div
          data-testid="shared-review-bulk-actions"
          className="row-inline"
          style={{ flexWrap: 'wrap', gap: '0.35rem' }}
        >
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-bulk-accept-en-btn"
            onClick={() => onBulkFieldAction('en-expression', 'accept')}
          >
            {locale === 'tr' ? 'Güvenli EN İfadeleri Kabul Et' : 'Accept safe EN'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-bulk-accept-tr-btn"
            onClick={() => onBulkFieldAction('tr-expression', 'accept')}
          >
            {locale === 'tr' ? 'Güvenli TR İfadeleri Kabul Et' : 'Accept safe TR'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-bulk-accept-subject-btn"
            onClick={() => onBulkFieldAction('subject-field', 'accept')}
          >
            {locale === 'tr' ? 'Güvenli Alanları Kabul Et' : 'Accept safe Subject Fields'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="shared-review-bulk-accept-all-safe-btn"
            onClick={() => onBulkFieldAction('all-actionable', 'accept')}
          >
            {locale === 'tr'
              ? 'Tüm Çakışmasız Alanları Kabul Et'
              : 'Accept all safe non-conflicting fields'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-bulk-reset-btn"
            onClick={() => onBulkFieldAction('all-actionable', 'pending')}
          >
            {locale === 'tr' ? 'Alan Kararlarını Sıfırla' : 'Reset field decisions'}
          </button>
        </div>
      </div>

      {/* Filter strip */}
      <div
        className="row-inline"
        style={{
          flexWrap: 'wrap',
          gap: '0.65rem',
          fontSize: '0.78rem',
          padding: '0.45rem 0.6rem',
          backgroundColor: '#f8faf7',
          borderRadius: '4px',
        }}
      >
        <label className="row-inline" style={{ gap: '0.3rem' }}>
          <span>{locale === 'tr' ? 'Alan Türü:' : 'Field Kind:'}</span>
          <select
            className="select"
            data-testid="shared-review-field-kind-filter"
            style={{ width: 'auto', padding: '0.15rem 0.4rem', fontSize: '0.76rem' }}
            value={fieldKindFilter}
            onChange={(e) =>
              onFieldKindFilterChange(e.target.value as 'all' | ReviewFieldKind)
            }
          >
            <option value="all">{locale === 'tr' ? 'Tüm Alanlar' : 'All Fields'}</option>
            <option value="en-expression">EN Expression</option>
            <option value="tr-expression">TR Expression</option>
            <option value="abbreviation">Abbreviation</option>
            <option value="subject-field">Subject Field</option>
            <option value="definition">Definition</option>
            <option value="concept-link">Concept Link</option>
          </select>
        </label>

        <label className="row-inline" style={{ gap: '0.3rem' }}>
          <span>{locale === 'tr' ? 'Uygunluk:' : 'Suitability:'}</span>
          <select
            className="select"
            data-testid="shared-review-suitability-filter"
            style={{ width: 'auto', padding: '0.15rem 0.4rem', fontSize: '0.76rem' }}
            value={suitabilityFilter}
            onChange={(e) =>
              onSuitabilityFilterChange(
                e.target.value as 'all' | SuitabilityClassification,
              )
            }
          >
            <option value="all">{locale === 'tr' ? 'Tümü' : 'All'}</option>
            <option value="suitable">Suitable</option>
            <option value="academic-phrasebank">Phrasebank Candidate</option>
            <option value="possibly-non-term">Possibly Non-Term</option>
            <option value="context-dependent">Context-Dependent</option>
            <option value="possible-duplicate">Possible Duplicate</option>
            <option value="uncertain">Uncertain</option>
          </select>
        </label>

        <label className="row-inline" style={{ gap: '0.3rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            data-testid="shared-review-missing-only-checkbox"
            checked={missingOnlyFilter}
            onChange={(e) => onMissingOnlyFilterChange(e.target.checked)}
          />
          <span>{locale === 'tr' ? 'Yalnızca eksik alanlar' : 'Missing fields only'}</span>
        </label>

        <label className="row-inline" style={{ gap: '0.3rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            data-testid="shared-review-conflicts-only-checkbox"
            checked={conflictsOnlyFilter}
            onChange={(e) => onConflictsOnlyFilterChange(e.target.checked)}
          />
          <span>
            {locale === 'tr' ? 'Yalnızca çakışma / risk' : 'Conflicts / risk only'}
          </span>
        </label>
      </div>

      {/* Wide Shared Terminology Review Table */}
      <div style={{ overflowX: 'auto' }}>
        <DataTable
          caption={translate(locale, 'tableCaption.extractionSharedReviewTargets')}
          className=""
          data-testid="shared-review-targets-table"
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '0.8rem',
            border: '1px solid var(--d-border)',
          }}
        >
          <thead>
            <tr style={{ backgroundColor: '#f1f5ef', textAlign: 'left' }}>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem', minWidth: '170px' }}>
                {locale === 'tr' ? 'Aday Terim ve Bağlam' : 'Target Term & Context'}
              </DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem', minWidth: '210px' }}>
                {locale === 'tr'
                  ? 'Bağımsız Uygunluk Değerlendirmesi'
                  : 'Independent Suitability Assessment'}
              </DataTableHeaderCell>
              <DataTableHeaderCell style={{ padding: '0.5rem 0.6rem', minWidth: '380px' }}>
                {locale === 'tr'
                  ? 'Alan Düzeyinde Öneriler ve Kararlar (Accept / Edit / Reject / Defer)'
                  : 'Field-Level Proposals & Decisions (Accept / Edit / Reject / Defer)'}
              </DataTableHeaderCell>
            </tr>
          </thead>
          <tbody>
            {filteredEvaluations.map((ev) => {
              const targetId = ev.identity.targetId;
              const suitMeta = SHARED_REVIEW_SUITABILITY_LABELS[ev.suitability.classification];
              const visibleProposals =
                fieldKindFilter === 'all'
                  ? ev.fieldProposals
                  : ev.fieldProposals.filter((p) => p.fieldKind === fieldKindFilter);
              return (
                <tr
                  key={targetId}
                  data-testid={`shared-review-target-row-${targetId}`}
                  style={{
                    borderBottom: '1px solid var(--d-border)',
                    verticalAlign: 'top',
                  }}
                >
                  <td style={{ padding: '0.55rem 0.6rem' }}>
                    <div>
                      <strong>{ev.displaySurface}</strong>{' '}
                      <span className="muted small">(&times;{ev.occurrenceCount})</span>
                    </div>
                    {ev.isProtected && (
                      <div style={{ marginTop: '0.25rem' }}>
                        <span className="tag">
                          {locale === 'tr'
                            ? 'Korunan Bilimsel Gösterim'
                            : 'Protected Notation'}
                        </span>
                      </div>
                    )}
                    <div
                      className="row-inline"
                      style={{ flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}
                    >
                      <span
                        className={ev.isFullyFieldCovered ? 'tag tag-green' : 'tag tag-amber'}
                      >
                        {ev.isFullyFieldCovered
                          ? locale === 'tr'
                            ? `Kapsam: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} alan`
                            : `Covered: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} fields`
                          : locale === 'tr'
                            ? `Eksik Kapsam: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} alan`
                            : `Partial coverage: ${ev.coveredFields?.length ?? 0}/${ev.requestedFields?.length ?? 0} fields`}
                      </span>
                      {ev.canonicalApplicationStatus === 'staged' && (
                        <span className="tag">
                          {locale === 'tr' ? 'Sepette (Staged)' : 'Staged in Cart'}
                        </span>
                      )}
                      {ev.canonicalApplicationStatus === 'approved-pending-commit' && (
                        <span className="tag tag-amber">
                          {locale === 'tr' ? 'Onay Bekliyor' : 'Pending Commit'}
                        </span>
                      )}
                      {ev.canonicalApplicationStatus === 'committed' && (
                        <span className="tag tag-green">
                          {locale === 'tr'
                            ? `Kaydedildi${ev.appliedLibraryRevision !== undefined ? ` (Rev ${ev.appliedLibraryRevision})` : ''}`
                            : `Committed${ev.appliedLibraryRevision !== undefined ? ` (Rev ${ev.appliedLibraryRevision})` : ''}`}
                        </span>
                      )}
                    </div>
                    {ev.contextSnippet && (
                      <div
                        className="small muted"
                        style={{
                          marginTop: '0.25rem',
                          maxWidth: '240px',
                          fontSize: '0.73rem',
                        }}
                      >
                        &ldquo;{ev.contextSnippet.slice(0, 120)}&rdquo;
                      </div>
                    )}
                  </td>

                  <td style={{ padding: '0.55rem 0.6rem' }}>
                    <div className="stack-xs">
                      <div>
                        <span className={`tag ${suitMeta.tone}`}>
                          {locale === 'tr' ? suitMeta.tr : suitMeta.en}
                        </span>
                      </div>
                      <div className="small muted" style={{ fontSize: '0.74rem' }}>
                        {ev.suitability.rationale}
                      </div>
                      <label className="small" style={{ display: 'block', marginTop: '0.2rem' }}>
                        <span className="muted">
                          {locale === 'tr' ? 'Uygunluk Kararı:' : 'Suitability Decision:'}
                        </span>
                        <select
                          className="select"
                          data-testid={`shared-review-suitability-select-${targetId}`}
                          value={ev.suitability.humanDecision}
                          onChange={(e) =>
                            onSuitabilityDecision(
                              targetId,
                              e.target.value as HumanSuitabilityDecision,
                            )
                          }
                          style={{
                            width: '100%',
                            marginTop: '0.15rem',
                            padding: '0.15rem 0.35rem',
                            fontSize: '0.75rem',
                          }}
                        >
                          <option value="pending">
                            {locale === 'tr' ? 'Beklemede (Varsayılan)' : 'Pending (Default)'}
                          </option>
                          <option value="keep-for-lexicon">
                            {locale === 'tr' ? 'Terim Olarak Korunsun' : 'Keep for Lexicon'}
                          </option>
                          <option value="route-phrasebank">
                            {locale === 'tr' ? 'İfade Bankasına Yönlendir' : 'Route to Phrasebank'}
                          </option>
                          <option value="reject-session">
                            {locale === 'tr' ? 'Oturumda Reddet' : 'Reject in Session'}
                          </option>
                          <option value="defer">
                            {locale === 'tr' ? 'Ertele (Defer)' : 'Defer'}
                          </option>
                        </select>
                      </label>
                    </div>
                  </td>

                  <td style={{ padding: '0.55rem 0.6rem' }}>
                    <div className="stack-xs">
                      {visibleProposals.map((prop) => {
                        const labelMeta = SHARED_REVIEW_FIELD_KIND_LABELS[prop.fieldKind];
                        const effectiveValue =
                          prop.humanDecision === 'edit' && prop.editedValue
                            ? prop.editedValue
                            : prop.proposedValue;
                        const isEditing = editingProposalId === prop.proposalId;
                        const isActionable =
                          prop.status === 'proposed' || prop.status === 'conflict-flagged';

                        return (
                          <div
                            key={prop.proposalId}
                            data-testid={`shared-review-field-row-${prop.proposalId}`}
                            style={{
                              padding: '0.4rem 0.55rem',
                              borderRadius: '4px',
                              border: '1px solid var(--d-border)',
                              backgroundColor:
                                prop.humanDecision === 'accept' || prop.humanDecision === 'edit'
                                  ? '#edf5f0'
                                  : prop.humanDecision === 'reject'
                                    ? '#fef2f2'
                                    : '#f8fafc',
                            }}
                          >
                            <div
                              className="row-inline"
                              style={{
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '0.4rem',
                              }}
                            >
                              <div>
                                <strong>{locale === 'tr' ? labelMeta.tr : labelMeta.en}:</strong>{' '}
                                <span className="muted">
                                  {prop.originalValue ? `"${prop.originalValue}"` : '∅'}
                                </span>{' '}
                                &rarr;{' '}
                                {isActionable ? (
                                  <strong>{effectiveValue ?? '—'}</strong>
                                ) : prop.status === 'kept-existing' ? (
                                  <span className="tag">
                                    {locale === 'tr'
                                      ? 'Dolu Alan Korundu (yalnızca eksik alanlar)'
                                      : 'Protected (kept existing)'}
                                  </span>
                                ) : prop.status === 'unreviewed' ? (
                                  <span className="tag tag-amber">
                                    {locale === 'tr'
                                      ? 'İncelenmedi (Sağlayıcı yanıtında eksik)'
                                      : 'Unreviewed (omitted by provider)'}
                                  </span>
                                ) : (
                                  <span className="tag">
                                    {locale === 'tr' ? 'Çekimser:' : 'Abstained:'}{' '}
                                    {prop.abstentionReason === 'insufficient-evidence'
                                      ? locale === 'tr'
                                        ? 'yetersiz kanıt'
                                        : 'insufficient evidence'
                                      : prop.abstentionReason === 'not-applicable'
                                        ? locale === 'tr'
                                          ? 'uygulanamaz'
                                          : 'not applicable'
                                        : prop.abstentionReason === 'omitted-by-provider'
                                          ? locale === 'tr'
                                            ? 'sağlayıcı atladı'
                                            : 'omitted by provider'
                                          : locale === 'tr'
                                            ? 'bilinmiyor'
                                            : 'unknown'}
                                  </span>
                                )}
                                {prop.hasConflict && (
                                  <span
                                    className="tag tag-amber"
                                    style={{ marginLeft: '0.35rem' }}
                                    title={prop.conflictReason}
                                  >
                                    {locale === 'tr' ? 'Çakışma / Risk' : 'Conflict / Risk'}
                                  </span>
                                )}
                              </div>

                              {isActionable && (
                                <div
                                  className="row-inline"
                                  style={{ gap: '0.25rem', flexWrap: 'wrap' }}
                                >
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${
                                      prop.humanDecision === 'accept' ? 'btn-primary' : ''
                                    }`}
                                    data-testid={`shared-review-field-accept-${prop.proposalId}`}
                                    style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                    onClick={() =>
                                      onFieldDecision(targetId, prop.proposalId, 'accept')
                                    }
                                  >
                                    {locale === 'tr' ? 'Kabul' : 'Accept'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${
                                      prop.humanDecision === 'edit' ? 'btn-primary' : ''
                                    }`}
                                    data-testid={`shared-review-field-edit-${prop.proposalId}`}
                                    style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                    onClick={() =>
                                      onStartEditProposal(
                                        prop.proposalId,
                                        prop.editedValue ?? prop.proposedValue ?? '',
                                      )
                                    }
                                  >
                                    {locale === 'tr' ? 'Düzenle' : 'Edit'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${
                                      prop.humanDecision === 'reject' ? 'btn-primary' : ''
                                    }`}
                                    data-testid={`shared-review-field-reject-${prop.proposalId}`}
                                    style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                    onClick={() =>
                                      onFieldDecision(targetId, prop.proposalId, 'reject')
                                    }
                                  >
                                    {locale === 'tr' ? 'Reddet' : 'Reject'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${
                                      prop.humanDecision === 'defer' ? 'btn-primary' : ''
                                    }`}
                                    data-testid={`shared-review-field-defer-${prop.proposalId}`}
                                    style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                                    onClick={() =>
                                      onFieldDecision(targetId, prop.proposalId, 'defer')
                                    }
                                  >
                                    {locale === 'tr' ? 'Ertele' : 'Defer'}
                                  </button>
                                </div>
                              )}
                            </div>

                            {isEditing && (
                              <div
                                className="row-inline"
                                style={{ gap: '0.35rem', marginTop: '0.3rem' }}
                              >
                                <input
                                  type="text"
                                  className="input"
                                  data-testid={`shared-review-field-edit-input-${prop.proposalId}`}
                                  value={editingProposalText}
                                  onChange={(e) => onEditingProposalTextChange(e.target.value)}
                                  style={{
                                    flex: 1,
                                    padding: '0.15rem 0.4rem',
                                    fontSize: '0.75rem',
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  data-testid={`shared-review-field-edit-save-${prop.proposalId}`}
                                  style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                                  onClick={() =>
                                    onFieldDecision(
                                      targetId,
                                      prop.proposalId,
                                      'edit',
                                      editingProposalText,
                                    )
                                  }
                                >
                                  {locale === 'tr' ? 'Kaydet' : 'Save'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                                  onClick={onCancelEditProposal}
                                >
                                  {locale === 'tr' ? 'İptal' : 'Cancel'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </div>
    </>
  );
}
