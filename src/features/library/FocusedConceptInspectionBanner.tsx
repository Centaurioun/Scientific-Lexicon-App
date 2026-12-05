'use client';

import type { HomonymSibling } from '@/application/library';
import {
  formatLanguageUse,
  isExpressionProtected,
  type LibrarySnapshot,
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
  details, snapshot, disabled, showExpressionActions, matchedExpressionIds,
  onEditExpression, onEditLexicalMetadata, onAssertExpression,
  onAddExpression,
  onEditMetadata,
  onClearFocus,
  onSelectSiblingConcept,
}: {
  readonly details: SelectedConceptDetails;
  readonly snapshot: LibrarySnapshot;
  readonly disabled: boolean;
  readonly showExpressionActions: boolean;
  readonly matchedExpressionIds: ReadonlySet<string>;
  readonly onEditExpression: (expression: Expression) => void;
  readonly onEditLexicalMetadata: (expression: Expression) => void;
  readonly onAssertExpression: (expression: Expression) => void;
  readonly onAddExpression: (concept: Concept) => void;
  readonly onEditMetadata: (concept: Concept) => void;
  readonly onClearFocus: () => void;
  readonly onSelectSiblingConcept: (conceptId: string) => void;
}) {
  const active = details.expressions.filter(e => e.lifecycleStatus === 'active');
  const label = active.find(e => e.role === 'preferred' && e.language.kind === 'language' && e.language.tag.startsWith('en'))
    ?? active.find(e => e.role === 'preferred') ?? active[0] ?? details.expressions[0];
  const expressionIds = new Set(details.expressions.map(e => e.id));
  const sources = snapshot.provenance.filter(p => expressionIds.has(p.expressionId));
  const docsById = new Map(snapshot.documents.map(d => [d.id, d]));
  return (
    <section
      className="panel stack-sm lexicon-concept-inspector"
      aria-label="Focused concept inspection"
      data-testid="focused-concept-banner"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <p className="status-label">SELECTED CONCEPT</p>
          <h2 data-testid="lexicon-inspector-title">{label?.text ?? details.concept.labels[0]?.text ?? 'Concept without expression'}</h2>
          <p className="small muted">{details.concept.lifecycleStatus} · Read-only inspection; no automatic link or edit applied.</p>
        </div>
        <div className="row-inline">
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onAddExpression(details.concept)}
          >
            + Add expression
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onEditMetadata(details.concept)}
          >
            Edit metadata
          </button>
          <button type="button" className="btn btn-sm" onClick={onClearFocus}>
            Clear focus
          </button>
        </div>
      </div>
      <div className="stack-xs">
        <h3>Meaning</h3>
        {details.concept.definitions.length === 0 ? <p className="small muted">No stored definition. Consult evidence before linking or revising.</p>
          : details.concept.definitions.map(def => <p key={def.id}><span className="small muted">{formatLanguageUse(def.language)} · Stored definition</span><br />{def.text}</p>)}
      </div>
      <div className="stack-xs">
        <h3>Expressions</h3>
        {details.expressions.map(expr => {
          const confirmed = isExpressionProtected(expr, snapshot.assertions);
          return <div key={expr.id} className="lexicon-inspector-expression" data-testid="lexicon-inspector-expression">
            <strong>{expr.text}</strong>
            <p className="small muted">{formatLanguageUse(expr.language)} · {expr.role} · {expr.lifecycleStatus} · {confirmed ? 'User-confirmed' : 'Unasserted'}</p>
            {!matchedExpressionIds.has(expr.id) && <p className="small muted">Sibling context — outside current direct lookup.</p>}
            {showExpressionActions && <div className="row-inline">
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onEditExpression(expr)} aria-label={'Edit expression ' + expr.text}>Edit</button>
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onEditLexicalMetadata(expr)} aria-label={'Edit lexical metadata for ' + expr.text}>Lexical policy</button>
              {!confirmed && matchedExpressionIds.has(expr.id) && <button type="button" className="btn btn-sm btn-subtle" disabled={disabled} onClick={() => onAssertExpression(expr)} aria-label={'Confirm expression ' + expr.text}>Confirm</button>}
            </div>}
          </div>;
        })}
        {!active.some(e => e.language.kind === 'language' && e.language.tag === 'tr') && <p className="small muted">No active Turkish expression.</p>}
      </div>
      <div className="stack-xs">
        <h3>Source &amp; history</h3>
        {sources.length === 0 ? <p className="small muted">No recorded expression provenance.</p> : sources.map(prov => (
          <p key={prov.id} className="small">{prov.kind}{prov.source
            ? ' · Retained source: ' + (docsById.get(prov.source.documentId)?.title ?? prov.source.documentId.slice(0, 8)) + ' [' + prov.source.start + ', ' + prov.source.end + ')'
            : ' · No retained source'}</p>
        ))}
        <p className="small muted">{details.relations.length} recorded relation(s) · Inspect approved and advisory relations in the Relations view.</p>
        <details><summary className="small">Record details</summary><p className="small mono">{details.concept.id} · revision {details.concept.revision}</p><p className="small muted">Created {details.concept.createdAt} · Updated {details.concept.updatedAt}</p></details>
      </div>
      <div className="banner banner-warning small">Compare meaning before linking. Similar spelling is not scientific identity.</div>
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
