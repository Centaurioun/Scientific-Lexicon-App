'use client';

import type { StudioContextualAdvisoryResponse } from '@/domain/writing-qa-advisory';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface StudioAdvisoryResultsViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly response: StudioContextualAdvisoryResponse | null;
}

export function StudioAdvisoryResultsView({
  t,
  response,
}: StudioAdvisoryResultsViewProps) {
  if (!response) return null;

  return (
    <div className="stack-xs" data-testid="studio-llm-advisory-results">
      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
        <strong className="small">
          {t('studio.notes')} ({response.items.length}) · {response.modelId}
        </strong>
        <span className="tag tag-amber">{t('studio.readOnly')}</span>
      </div>
      {response.items.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          {t('studio.noNotes')}
        </p>
      ) : (
        response.items.map((item) => (
          <div key={item.advisoryId} className="concept-card stack-xs">
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <div className="row-inline">
                <span className="tag tag-indigo">{t(`studio.itemStatus.${item.status}`)}</span>
                <strong className="mono small">{item.focusSurface}</strong>
                {item.groundedConceptId && (
                  <span className="tag tag-mono">
                    {t('studio.conceptLabel')} {item.groundedConceptId.slice(0, 8)}
                  </span>
                )}
              </div>
              {item.optionalSuggestedPhrasing ? (
                <span className="tag tag-accent">
                  {t('studio.phrasing')} {item.optionalSuggestedPhrasing}
                </span>
              ) : (
                <span className="small muted">{t('studio.noReplacement')}</span>
              )}
            </div>
            <p className="small" style={{ margin: 0 }}>
              {item.explanation}
            </p>
          </div>
        ))
      )}
    </div>
  );
}
