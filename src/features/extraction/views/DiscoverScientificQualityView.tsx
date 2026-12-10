'use client';

import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { presentCandidateSignal } from '../candidate-quality-copy';

export interface DiscoverScientificQualityViewProps {
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
  readonly qualityAssessment?: ScientificCandidateAssessment;
}

export function DiscoverScientificQualityView({
  locale,
  t,
  qualityAssessment,
}: DiscoverScientificQualityViewProps) {
  if (!qualityAssessment) return null;

  return (
    <div
      data-testid="inspector-scientific-quality"
      style={{
        padding: '0.65rem',
        borderRadius: '6px',
        backgroundColor: 'var(--d-bg)',
        border: '1px solid var(--d-border)',
      }}
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          gap: '0.4rem',
          marginBottom: '0.35rem',
        }}
      >
        <strong className="small" style={{ textTransform: 'uppercase' }}>
          {t('inspector.why')}
        </strong>
        <span className="tag">
          {t(`candidatePriority.${qualityAssessment.priorityTier}`)} &middot;{' '}
          {locale === 'en'
            ? qualityAssessment.category
            : t(`candidateCategory.${qualityAssessment.category}`)}
        </span>
      </div>
      <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.78rem' }}>
        {qualityAssessment.signals.map((sig) => {
          const copy = presentCandidateSignal(locale, sig, qualityAssessment);
          return (
            <li key={sig.code} style={{ marginBottom: '0.2rem' }}>
              <strong>{copy.label}:</strong> {copy.explanation}
            </li>
          );
        })}
      </ul>
      <p className="muted small" style={{ margin: '0.35rem 0 0 0', fontSize: '0.75rem' }}>
        {t('inspector.notVerification')}
      </p>
    </div>
  );
}
