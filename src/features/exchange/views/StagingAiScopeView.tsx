'use client';

import type { StagingAiReviewScopeMode } from '@/application/staging-ai-review';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type ReviewFieldKind,
  type ReviewObjective,
} from '@/domain/shared-terminology-review';
import { getReviewFieldLabel } from '../staging-collections-i18n';

const SCOPE_COUNT_PRESETS = [25, 50, 100] as const;

export interface StagingAiScopeViewProps {
  readonly locale: 'en' | 'tr';
  readonly scopeMode: StagingAiReviewScopeMode;
  readonly objective: ReviewObjective;
  readonly countLimit: number;
  readonly useAllCount: boolean;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly excludeAlreadyCovered: boolean;
  readonly deepReview: boolean;
  readonly refinementInstruction: string;
  readonly checkedRowCount: number;
  readonly currentPageRowCount: number;
  readonly filteredRowCount: number;
  readonly totalRowsCount: number;
  readonly validRowCount: number;
  readonly onScopeModeChange: (mode: StagingAiReviewScopeMode) => void;
  readonly onObjectiveChange: (objective: ReviewObjective) => void;
  readonly onCountLimitChange: (limit: number) => void;
  readonly onUseAllCountChange: (useAll: boolean) => void;
  readonly onToggleRequestedField: (fieldKind: ReviewFieldKind) => void;
  readonly onExcludeAlreadyCoveredChange: (checked: boolean) => void;
  readonly onDeepReviewChange: (checked: boolean) => void;
  readonly onRefinementInstructionChange: (value: string) => void;
}

export function StagingAiScopeView({
  locale,
  scopeMode,
  objective,
  countLimit,
  useAllCount,
  requestedFields,
  excludeAlreadyCovered,
  deepReview,
  refinementInstruction,
  checkedRowCount,
  currentPageRowCount,
  filteredRowCount,
  totalRowsCount,
  validRowCount,
  onScopeModeChange,
  onObjectiveChange,
  onCountLimitChange,
  onUseAllCountChange,
  onToggleRequestedField,
  onExcludeAlreadyCoveredChange,
  onDeepReviewChange,
  onRefinementInstructionChange,
}: StagingAiScopeViewProps) {
  const tr = locale === 'tr';

  return (
    <div className="collapsible-drawer stack-sm">
      <div className="form-grid" style={{ alignItems: 'end' }}>
        <div className="field">
          <label htmlFor="staging-ai-scope-select">
            {tr ? 'Hedef Kapsamı' : 'Row Scope'}
          </label>
          <select
            id="staging-ai-scope-select"
            data-testid="staging-ai-scope-select"
            className="select"
            value={scopeMode}
            onChange={(e) => onScopeModeChange(e.target.value as StagingAiReviewScopeMode)}
          >
            <option value="unresolved-or-partial">
              {tr
                ? 'Kararsız / Eksik veya Tutarsız Satırlar'
                : 'Unresolved / Incomplete / Conflicted Rows'}
            </option>
            <option value="selected-rows">
              {tr ? `İşaretlenen Satırlar (${checkedRowCount})` : `Checked Rows (${checkedRowCount})`}
            </option>
            <option value="current-page">
              {tr
                ? `Geçerli Sayfa (${currentPageRowCount})`
                : `Current Page (${currentPageRowCount})`}
            </option>
            <option value="filtered-rows">
              {tr
                ? `Filtrelenen Satırlar (${filteredRowCount})`
                : `Filtered Rows (${filteredRowCount})`}
            </option>
            <option value="all-valid">
              {tr
                ? `Tüm Geçerli Satırlar (${totalRowsCount})`
                : `All Valid Staged Rows (${totalRowsCount})`}
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="staging-ai-objective-select">
            {tr ? 'İnceleme Hedefi' : 'Review Objective'}
          </label>
          <select
            id="staging-ai-objective-select"
            data-testid="staging-ai-objective-select"
            className="select"
            value={objective}
            onChange={(e) => onObjectiveChange(e.target.value as ReviewObjective)}
          >
            <option value="fill-missing">
              {tr
                ? 'Eksik Alanları Doldur (Uyumluları Atla)'
                : 'Fill Missing Fields (Omit Compatible)'}
            </option>
            <option value="audit-existing">
              {tr ? 'Mevcut Değerleri Denetle' : 'Audit Existing Fields'}
            </option>
            <option value="comprehensive">
              {tr ? 'Kapsamlı İnceleme' : 'Comprehensive Review'}
            </option>
            <option value="assessment-only">
              {tr ? 'Yalnızca Uygunluk Değerlendirmesi' : 'Assessment Only'}
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="staging-ai-count-input">
            {tr ? 'Adet Limiti' : 'Exact Count Limit'}
          </label>
          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            <input
              id="staging-ai-count-input"
              data-testid="staging-ai-count-input"
              type="number"
              min={1}
              max={Math.max(1, validRowCount)}
              className="input"
              style={{ width: '5.5rem' }}
              disabled={useAllCount}
              value={useAllCount ? validRowCount : countLimit}
              onChange={(e) => {
                onUseAllCountChange(false);
                onCountLimitChange(Math.max(1, Number(e.target.value) || 1));
              }}
            />
            {SCOPE_COUNT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="btn btn-sm"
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
              aria-pressed={useAllCount}
              onClick={() => onUseAllCountChange(true)}
            >
              {tr ? 'Tümü' : 'All'}
            </button>
          </div>
        </div>
      </div>

      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        {objective !== 'assessment-only' && (
          <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
            <span className="small muted">{tr ? 'Alanlar:' : 'Fields:'}</span>
            {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
              <label key={fk} className="checkbox-row small">
                <input
                  type="checkbox"
                  checked={requestedFields.includes(fk)}
                  onChange={() => onToggleRequestedField(fk)}
                />
                <span>{getReviewFieldLabel(fk, locale)}</span>
              </label>
            ))}
          </div>
        )}

        <label className="checkbox-row small">
          <input
            type="checkbox"
            data-testid="staging-ai-exclude-covered-checkbox"
            checked={excludeAlreadyCovered}
            onChange={(e) => onExcludeAlreadyCoveredChange(e.target.checked)}
          />
          <span>
            {tr
              ? 'Değişmemiş ve zaten kapsanan satırları atla'
              : 'Exclude unchanged already-covered rows'}
          </span>
        </label>

        <label className="checkbox-row small">
          <input
            type="checkbox"
            checked={deepReview}
            onChange={(e) => onDeepReviewChange(e.target.checked)}
          />
          <span>{tr ? 'Derin İnceleme' : 'Deep Review'}</span>
        </label>
      </div>

      <div className="field">
        <label htmlFor="staging-ai-instruction-input" className="small">
          {tr
            ? 'İsteğe bağlı alan yönergesi (gönderim özetine bağlanır)'
            : 'Optional domain instruction (bound into outbound packet digest & consent)'}
        </label>
        <input
          id="staging-ai-instruction-input"
          data-testid="staging-ai-instruction-input"
          type="text"
          className="input"
          maxLength={320}
          value={refinementInstruction}
          onChange={(e) => onRefinementInstructionChange(e.target.value)}
          placeholder={
            tr
              ? 'Örn: Korumalı bilimsel sembolleri değiştirme; emin değilsen çekimser kal.'
              : 'e.g., Preserve protected scientific symbols exactly; abstain when uncertain.'
          }
        />
      </div>
    </div>
  );
}
