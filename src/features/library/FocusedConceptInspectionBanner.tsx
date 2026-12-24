'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import type { HomonymSibling } from '@/application/library';
import {
  formatLanguageUse,
  isExpressionProtected,
  type LibrarySnapshot,
  type Concept,
  type ConceptRelation,
  type Expression,
} from '@/domain/schema';
import { formatProvenanceAttribution } from './provenance-display';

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
  const { t } = useUiLocale();
  const active = details.expressions.filter(e => e.lifecycleStatus === 'active');
  const label = active.find(e => e.role === 'preferred' && e.language.kind === 'language' && e.language.tag.startsWith('en'))
    ?? active.find(e => e.role === 'preferred') ?? active[0] ?? details.expressions[0];
  const expressionIds = new Set(details.expressions.map(e => e.id));
  const sources = snapshot.provenance.filter(p => expressionIds.has(p.expressionId));
  const docsById = new Map(snapshot.documents.map(d => [d.id, d]));
  const provenanceLabels = {
    retainedSource: t('lexicon.retainedSource'),
    externalAttribution: t('lexicon.externalAttribution'),
    noRetainedSource: t('lexicon.noRetainedSource'),
    row: t('lexicon.provenanceRow'),
    packet: t('lexicon.provenancePacket'),
    task: t('lexicon.provenanceTask'),
  };
  return (
    <section
      className="panel stack-sm lexicon-concept-inspector"
      aria-label={t('lexicon.b03.focusedConceptInspection')}
      data-testid="focused-concept-banner"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <p className="status-label">{t('lexicon.b03.selectedConcept')}</p>
          <h2 data-testid="lexicon-inspector-title">{label?.text ?? details.concept.labels[0]?.text ?? (t('lexicon.b03.conceptWithoutExpression'))}</h2>
          <p className="small muted">{t(`lifecycle.${details.concept.lifecycleStatus}`)} · {t('lexicon.b03.readOnlyInspectionNoAutomaticLink')}</p>
        </div>
        <div className="row-inline">
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onAddExpression(details.concept)}
          >
            {t('lexicon.b03.addExpression')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onEditMetadata(details.concept)}
          >
            {t('lexicon.b03.editMetadata')}
          </button>
          <button type="button" className="btn btn-sm" onClick={onClearFocus}>
            {t('lexicon.b03.clearFocus')}
          </button>
        </div>
      </div>
      <div className="stack-xs">
        <h3>{t('lexicon.b03.meaning')}</h3>
        {details.concept.definitions.length === 0 ? <p className="small muted">{t('lexicon.b03.noStoredDefinitionConsultEvidenceBefore')}</p>
          : details.concept.definitions.map(def => <p key={def.id}><span className="small muted">{formatLanguageUse(def.language)} · {t('lexicon.storedDefinition')}</span><br />{def.text}</p>)}
      </div>
      <div className="stack-xs">
        <h3>{t('lexicon.b03.expressions')}</h3>
        {details.expressions.map(expr => {
          const confirmed = isExpressionProtected(expr, snapshot.assertions);
          return <div key={expr.id} className="lexicon-inspector-expression" data-testid="lexicon-inspector-expression">
            <strong>{expr.text}</strong>
            <p className="small muted">{formatLanguageUse(expr.language)} · {t(`termRole.${expr.role}`)} · {t(`lifecycle.${expr.lifecycleStatus}`)} · {confirmed ? (t('lexicon.b03.userConfirmed')) : (t('lexicon.b03.unasserted'))}</p>
            {!matchedExpressionIds.has(expr.id) && <p className="small muted">{t('lexicon.b03.siblingContextOutsideCurrentDirectLookup')}</p>}
            {showExpressionActions && <div className="row-inline">
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onEditExpression(expr)} aria-label={(t('lexicon.b03.editExpression')) + expr.text}>{t('lexicon.b03.edit')}</button>
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onEditLexicalMetadata(expr)} aria-label={(t('lexicon.b03.editLexicalMetadataFor')) + expr.text}>{t('lexicon.b03.lexicalPolicy')}</button>
              {!confirmed && matchedExpressionIds.has(expr.id) && <button type="button" className="btn btn-sm btn-subtle" disabled={disabled} onClick={() => onAssertExpression(expr)} aria-label={(t('lexicon.b03.confirmExpression')) + expr.text}>{t('lexicon.b03.confirm')}</button>}
            </div>}
          </div>;
        })}
        {!active.some(e => e.language.kind==='language' && (e.language.tag==='en'||e.language.tag.startsWith('en-'))) && <p className="small muted">{t('lexicon.b03.noActiveEnglishExpression')}</p>}
        {!active.some(e => e.language.kind === 'language' && (e.language.tag === 'tr'||e.language.tag.startsWith('tr-'))) && <p className="small muted">{t('lexicon.b03.noActiveTurkishExpression')}</p>}
      </div>
      <div className="stack-xs">
        <h3>{t('lexicon.b03.sourceHistory')}</h3>
        {sources.length === 0 ? <p className="small muted">{t('lexicon.b03.noRecordedExpressionProvenance')}</p> : sources.map(prov => (
          <p key={prov.id} className="small">{t(`provenance.${prov.kind}`)} · {formatProvenanceAttribution(prov, docsById, provenanceLabels)}</p>
        ))}
        <p className="small muted">{details.relations.length} {t('lexicon.relationCountBody')}</p>
        <details><summary className="small">{t('lexicon.b03.recordDetails')}</summary><p className="small mono">{details.concept.id} · {t('lexicon.b03.revision')} {details.concept.revision}</p><p className="small muted">{t('lexicon.created')} {details.concept.createdAt} · {t('lexicon.updated')} {details.concept.updatedAt}</p></details>
      </div>
      <div className="banner banner-warning small">{t('lexicon.b03.compareMeaningBeforeLinkingSimilarSpelling')}</div>
      {details.concept.subjectFields.length > 0 && (
        <div className="row-inline small">
          <span className="muted">{t('lexicon.subjectFields')}</span>
          {details.concept.subjectFields.map((sf) => (
            <span key={sf} className="tag tag-accent">
              {sf}
            </span>
          ))}
        </div>
      )}
      {details.siblings.length > 0 && (
        <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          <span className="tag tag-amber">{t('lexicon.homonymSiblings')}</span>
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
