'use client';

import type { HomonymSibling } from '@/application/library';
import {
  formatLanguageUse,
  type Concept,
  type ConceptRelation,
  type Expression,
} from '@/domain/schema';

export interface SelectedConceptDetails {
  readonly concept: Concept;
  readonly expressions: readonly Expression[];
  readonly siblings: readonly HomonymSibling[];
  readonly relations: readonly ConceptRelation[];
}

export function FocusedConceptInspectionBanner({
  details,
  onAddExpression,
  onEditMetadata,
  onClearFocus,
  onSelectSiblingConcept,
}: {
  readonly details: SelectedConceptDetails;
  readonly onAddExpression: (concept: Concept) => void;
  readonly onEditMetadata: (concept: Concept) => void;
  readonly onClearFocus: () => void;
  readonly onSelectSiblingConcept: (conceptId: string) => void;
}) {
  return (
    <section
      className="banner banner-info stack-sm"
      aria-label="Focused concept inspection"
      data-testid="focused-concept-banner"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <strong>Inspecting concept {details.concept.id.slice(0, 8)}</strong>{' '}
          <span className="tag tag-mono">rev {details.concept.revision}</span>{' '}
          <span className="tag tag-mono">{details.concept.lifecycleStatus}</span>{' '}
          <span className="muted small">
            (read-only inspection; no automatic link or edit applied)
          </span>
        </div>
        <div className="row-inline">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onAddExpression(details.concept)}
          >
            + Add expression
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onEditMetadata(details.concept)}
          >
            Edit metadata
          </button>
          <button type="button" className="btn btn-sm" onClick={onClearFocus}>
            Clear focus
          </button>
        </div>
      </div>
      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
        {details.expressions.map((expr) => (
          <span key={expr.id} className="tag" style={{ gap: '0.3rem' }}>
            <strong>{expr.text}</strong>
            <span>
              ({formatLanguageUse(expr.language)} · {expr.role})
            </span>
          </span>
        ))}
      </div>
      {details.concept.subjectFields.length > 0 && (
        <div className="row-inline small">
          <span className="muted">Subject fields:</span>
          {details.concept.subjectFields.map((sf) => (
            <span key={sf} className="tag tag-accent">
              {sf}
            </span>
          ))}
        </div>
      )}
      {details.siblings.length > 0 && (
        <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          <span className="tag tag-amber">Homonym siblings (distinct concepts):</span>
          {details.siblings.map((sib) => (
            <button
              key={`${sib.sharedSurface}:${sib.conceptId}`}
              type="button"
              className="btn btn-sm btn-subtle mono"
              onClick={() => onSelectSiblingConcept(sib.conceptId)}
            >
              {sib.sharedSurface} → {sib.conceptId.slice(0, 8)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
