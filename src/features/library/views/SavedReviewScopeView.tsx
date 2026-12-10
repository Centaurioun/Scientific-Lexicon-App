'use client';

import type { SavedLexiconSelectionMode } from '@/application/saved-lexicon-review';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type ReviewFieldKind,
  type ReviewObjective,
} from '@/domain/shared-terminology-review';

const SCOPE_COUNT_PRESETS = [25, 50, 100, 200, 500] as const;

const SCOPE_FIELD_LABELS: Record<ReviewFieldKind, { en: string; tr: string }> = {
  'en-expression': { en: 'English (EN)', tr: 'İngilizce (EN)' },
  'tr-expression': { en: 'Turkish (TR)', tr: 'Türkçe (TR)' },
  abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
  'subject-field': { en: 'Subject Field', tr: 'Konu Alanı' },
  definition: { en: 'Definition', tr: 'Tanım' },
  relation: { en: 'Relation', tr: 'İlişki' },
  'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
};

export interface SavedReviewScopeViewProps {
  readonly locale: 'en' | 'tr';
  readonly selectionMode: SavedLexiconSelectionMode;
  readonly objective: ReviewObjective;
  readonly countLimit: number;
  readonly useAllCount: boolean;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly excludeAlreadyCovered: boolean;
  readonly deepReview: boolean;
  readonly refinementInstruction: string;
  readonly selectedConceptCount: number;
  readonly currentPageConceptCount: number;
  readonly filteredConceptCount: number;
  readonly savedTargetsCount: number;
  readonly focusedConceptId: string | null;
  readonly totalEligibleCount: number;
  readonly onSelectionModeChange: (mode: SavedLexiconSelectionMode) => void;
  readonly onObjectiveChange: (objective: ReviewObjective) => void;
  readonly onCountLimitChange: (limit: number) => void;
  readonly onUseAllCountChange: (useAll: boolean) => void;
  readonly onToggleRequestedField: (fieldKind: ReviewFieldKind) => void;
  readonly onExcludeAlreadyCoveredChange: (checked: boolean) => void;
  readonly onDeepReviewChange: (checked: boolean) => void;
  readonly onRefinementInstructionChange: (value: string) => void;
}

export function SavedReviewScopeView({
  locale,
  selectionMode,
  objective,
  countLimit,
  useAllCount,
  requestedFields,
  excludeAlreadyCovered,
  deepReview,
  refinementInstruction,
  selectedConceptCount,
  currentPageConceptCount,
  filteredConceptCount,
  savedTargetsCount,
  focusedConceptId,
  totalEligibleCount,
  onSelectionModeChange,
  onObjectiveChange,
  onCountLimitChange,
  onUseAllCountChange,
  onToggleRequestedField,
  onExcludeAlreadyCoveredChange,
  onDeepReviewChange,
  onRefinementInstructionChange,
}: SavedReviewScopeViewProps) {
  return (
    <section className="collapsible-drawer stack-sm" aria-label="Review Scope and Objective">
      <div className="toolbar" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div className="field">
          <label htmlFor="saved-review-scope-mode">
            {locale === 'tr' ? 'Kapsam' : 'Selection Scope'}
          </label>
          <select
            id="saved-review-scope-mode"
            data-testid="saved-review-scope-select"
            className="select"
            value={selectionMode}
            onChange={(e) =>
              onSelectionModeChange(e.target.value as SavedLexiconSelectionMode)
            }
          >
            <option value="selected-ids">
              {locale === 'tr'
                ? `Çoklu Seçim (${selectedConceptCount})`
                : `Selected Concepts (${selectedConceptCount})`}
            </option>
            <option value="current-page">
              {locale === 'tr'
                ? `Geçerli Sayfa (${currentPageConceptCount})`
                : `Current Page (${currentPageConceptCount})`}
            </option>
            <option value="current-filter">
              {locale === 'tr'
                ? `Geçerli Filtre (${filteredConceptCount})`
                : `Current Filter (${filteredConceptCount})`}
            </option>
            <option value="explicit-all">
              {locale === 'tr'
                ? `Tüm Uygun Sözlük (${savedTargetsCount})`
                : `Entire Eligible Lexicon (${savedTargetsCount})`}
            </option>
            <option value="single" disabled={!focusedConceptId}>
              {locale === 'tr'
                ? 'Odaklanan Tek Kavram'
                : 'Single Focused Concept'}
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="saved-review-objective">
            {locale === 'tr' ? 'İnceleme Hedefi' : 'Review Objective'}
          </label>
          <select
            id="saved-review-objective"
            data-testid="saved-review-objective-select"
            className="select"
            value={objective}
            onChange={(e) => onObjectiveChange(e.target.value as ReviewObjective)}
          >
            <option value="fill-missing">
              {locale === 'tr'
                ? 'Eksik Alanları Doldur (Varsayılan)'
                : 'Fill Missing Fields (Default)'}
            </option>
            <option value="audit-existing">
              {locale === 'tr'
                ? 'Mevcut Alanları Denetle'
                : 'Audit Existing Fields'}
            </option>
            <option value="comprehensive">
              {locale === 'tr'
                ? 'Kapsamlı İnceleme'
                : 'Comprehensive Review'}
            </option>
            <option value="assessment-only">
              {locale === 'tr'
                ? 'Yalnızca Uygunluk Değerlendirmesi'
                : 'Assessment Only'}
            </option>
          </select>
        </div>

        <div className="field" style={{ minWidth: '180px' }}>
          <label htmlFor="saved-review-count-input">
            {locale === 'tr' ? 'Adet Limiti' : 'Exact Count Limit'}
          </label>
          <div className="row-inline" style={{ gap: '0.35rem' }}>
            <input
              id="saved-review-count-input"
              data-testid="saved-review-count-input"
              type="number"
              min={1}
              max={Math.max(1, totalEligibleCount)}
              className="input"
              style={{ width: '90px' }}
              disabled={useAllCount}
              value={useAllCount ? totalEligibleCount : countLimit}
              onChange={(e) => {
                onUseAllCountChange(false);
                onCountLimitChange(Math.max(1, Number(e.target.value) || 1));
              }}
            />
            <input
              type="range"
              aria-label={locale === 'tr' ? 'Adet kaydırıcısı' : 'Count slider'}
              min={1}
              max={Math.max(1, totalEligibleCount)}
              disabled={useAllCount || totalEligibleCount <= 1}
              value={
                useAllCount
                  ? totalEligibleCount
                  : Math.min(countLimit, Math.max(1, totalEligibleCount))
              }
              onChange={(e) => {
                onUseAllCountChange(false);
                onCountLimitChange(Math.max(1, Number(e.target.value) || 1));
              }}
            />
          </div>
        </div>

        <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
          {SCOPE_COUNT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="btn btn-sm"
              data-testid={`saved-review-preset-${preset}`}
              aria-pressed={!useAllCount && countLimit === preset}
              onClick={() => {
                onUseAllCountChange(false);
                onCountLimitChange(preset);
              }}
            >
              {preset}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-sm"
            data-testid="saved-review-preset-all"
            aria-pressed={useAllCount}
            onClick={() => onUseAllCountChange(true)}
          >
            {locale === 'tr' ? 'Tümü' : 'All'}
          </button>
        </div>
      </div>

      {/* Requested fields + Exclude already covered + Deep Review */}
      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        {objective !== 'assessment-only' && (
          <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
            <span className="small muted">
              {locale === 'tr' ? 'Alanlar:' : 'Fields:'}
            </span>
            {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
              <label key={fk} className="row-inline small" style={{ gap: '0.25rem' }}>
                <input
                  type="checkbox"
                  checked={requestedFields.includes(fk)}
                  onChange={() => onToggleRequestedField(fk)}
                />
                {SCOPE_FIELD_LABELS[fk][locale]}
              </label>
            ))}
          </div>
        )}

        <label className="row-inline small" style={{ gap: '0.3rem' }}>
          <input
            type="checkbox"
            data-testid="saved-review-exclude-covered-checkbox"
            checked={excludeAlreadyCovered}
            onChange={(e) => onExcludeAlreadyCoveredChange(e.target.checked)}
          />
          {locale === 'tr'
            ? 'Bu hedef için zaten kapsananları hariç tut'
            : 'Exclude already covered for this objective'}
        </label>

        <label className="row-inline small" style={{ gap: '0.3rem' }}>
          <input
            type="checkbox"
            checked={deepReview}
            onChange={(e) => onDeepReviewChange(e.target.checked)}
          />
          {locale === 'tr' ? 'Derin İnceleme' : 'Deep Review'}
        </label>
      </div>

      <div className="field">
        <label htmlFor="saved-review-instruction" className="small">
          {locale === 'tr'
            ? 'İsteğe bağlı alan/kapsam yönergesi (isteğe dahil edilir)'
            : 'Optional domain instruction (included in outbound request)'}
        </label>
        <input
          id="saved-review-instruction"
          type="text"
          className="input"
          maxLength={320}
          value={refinementInstruction}
          onChange={(e) => onRefinementInstructionChange(e.target.value)}
          placeholder={
            locale === 'tr'
              ? 'Örn: Periodontoloji ve oral immünoloji terim standartlarını kullan.'
              : 'e.g., Prefer standard clinical periodontology terminology; abstain when uncertain.'
          }
        />
      </div>
    </section>
  );
}
