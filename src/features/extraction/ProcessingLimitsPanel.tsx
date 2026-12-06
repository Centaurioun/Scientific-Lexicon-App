'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

import { useEffect, useState } from 'react';
import {
  MAX_CANDIDATE_OCCURRENCES,
  MAX_TEXT_UTF16_CODE_UNITS,
  MAX_TXT_INPUT_BYTES,
  MIN_CANDIDATE_OCCURRENCES,
  parseProcessingLimits,
  type ProcessingLimits,
} from '@/domain/processing-limits';

interface ProcessingLimitsPanelProps {
  limits: ProcessingLimits;
  disabled: boolean;
  notice: UiMessageKey | null;
  onSave: (limits: ProcessingLimits) => void;
}

export function ProcessingLimitsPanel({ limits, disabled, notice, onSave }: ProcessingLimitsPanelProps) {
  const { t, locale } = useUiLocale();
  const [draft, setDraft] = useState<ProcessingLimits>(limits);
  const [error, setError] = useState<UiMessageKey | null>(null);

  useEffect(() => setDraft(limits), [limits]);

  const update = (field: keyof ProcessingLimits, value: string) => {
    setDraft((current) => ({ ...current, [field]: value === '' ? Number.NaN : Number(value) }));
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      onSave(parseProcessingLimits(draft));
    } catch {
      setError('limits.invalid');
    }
  };

  return (
    <section className="panel stack-sm" aria-labelledby="processing-limits-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">{t('limits.label')}</p>
          <h2 id="processing-limits-heading">{t('discover.b03.processingLimits')}</h2>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {t('discover.b03.thesePreferencesAreStoredInThis')}
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        {t('limits.countBody')}
      </p>
      <form className="stack-sm" onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="processing-max-txt-bytes">{t('discover.b03.maximumTxtInputBytes')}</label>
            <input
              id="processing-max-txt-bytes"
              type="number"
              min={1}
              max={MAX_TXT_INPUT_BYTES}
              step={1}
              className="input"
              value={Number.isNaN(draft.maxTxtInputBytes) ? '' : draft.maxTxtInputBytes}
              disabled={disabled}
              onChange={(event) => update('maxTxtInputBytes', event.target.value)}
            />
            <span className="muted small">1–{MAX_TXT_INPUT_BYTES.toLocaleString(locale)} {t('limits.bytesLower')}</span>
          </div>
          <div className="field">
            <label htmlFor="processing-max-text-units">{t('discover.b03.maximumTextUtf16CodeUnits')}</label>
            <input
              id="processing-max-text-units"
              type="number"
              min={1}
              max={MAX_TEXT_UTF16_CODE_UNITS}
              step={1}
              className="input"
              value={Number.isNaN(draft.maxTextUtf16CodeUnits) ? '' : draft.maxTextUtf16CodeUnits}
              disabled={disabled}
              onChange={(event) => update('maxTextUtf16CodeUnits', event.target.value)}
            />
            <span className="muted small">1–{MAX_TEXT_UTF16_CODE_UNITS.toLocaleString(locale)} {t('limits.unitsLower')}</span>
          </div>
          <div className="field">
            <label htmlFor="processing-max-occurrences">{t('discover.b03.maximumCandidateOccurrences')}</label>
            <input
              id="processing-max-occurrences"
              type="number"
              min={MIN_CANDIDATE_OCCURRENCES}
              max={MAX_CANDIDATE_OCCURRENCES}
              step={1}
              className="input"
              value={Number.isNaN(draft.maxCandidateOccurrences) ? '' : draft.maxCandidateOccurrences}
              disabled={disabled}
              onChange={(event) => update('maxCandidateOccurrences', event.target.value)}
            />
            <span className="muted small">
              {MIN_CANDIDATE_OCCURRENCES.toLocaleString(locale)}–{MAX_CANDIDATE_OCCURRENCES.toLocaleString(locale)} {t('limits.occDefault')}
            </span>
          </div>
        </div>
        <div className="row-inline">
          <button type="submit" className="btn" disabled={disabled}>{t('discover.b03.saveProcessingLimits')}</button>
          <span className="muted small" aria-live="polite">
            {t('limits.effective')} {limits.maxTxtInputBytes.toLocaleString(locale)} {t('limits.txtBytes')} ·{' '}
            {limits.maxTextUtf16CodeUnits.toLocaleString(locale)} {t('limits.utf16Units')} ·{' '}
            {limits.maxCandidateOccurrences.toLocaleString(locale)} {t('limits.spans')}
          </span>
        </div>
      </form>
      {error && <div className="banner banner-error" role="alert">{t(error)}</div>}
      {!error && notice && <div className="banner banner-info" role="status">{t(notice)}</div>}
    </section>
  );
}
