'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import {
  formatLanguageUse,
  isExpressionProtected,
  type Concept,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import { formatProvenanceDisplay } from './provenance-display';

interface ExpressionListProps {
  viewMode: 'concepts' | 'expressions';
  snapshot: LibrarySnapshot;
  filteredExpressions: Expression[];
  selectedConceptId: string | null;
  disabled: boolean;
  onSelectConcept: (conceptId: string) => void;
  onAddExpression: (concept: Concept) => void;
  onEditConceptMetadata: (concept: Concept) => void;
  onEditExpression: (expression: Expression) => void;
  onEditLexicalMetadata: (expression: Expression) => void;
  onAssertExpression: (expression: Expression) => void;
}

export function ExpressionList({
  viewMode,
  snapshot,
  filteredExpressions,
  selectedConceptId,
  disabled,
  onSelectConcept,
  onAddExpression,
  onEditConceptMetadata,
  onEditExpression,
  onEditLexicalMetadata,
  onAssertExpression,
}: ExpressionListProps) {
  const {t}=useUiLocale();
  const conceptsById = new Map(snapshot.concepts.map((c) => [c.id, c]));
  const docsById = new Map(snapshot.documents.map((d) => [d.id, d]));

  const assertionsByExpr = new Map<string, typeof snapshot.assertions>();
  for (const assertion of snapshot.assertions) {
    const list = assertionsByExpr.get(assertion.expressionId) ?? [];
    list.push(assertion);
    assertionsByExpr.set(assertion.expressionId, list);
  }

  const provenanceByExpr = new Map<string, typeof snapshot.provenance>();
  for (const prov of snapshot.provenance) {
    const list = provenanceByExpr.get(prov.expressionId) ?? [];
    list.push(prov);
    provenanceByExpr.set(prov.expressionId, list);
  }

  const provenanceLabels = {
    retainedSource: t('lexicon.retainedSource'),
    row: t('lexicon.provenance.row'),
    packet: t('lexicon.provenance.packet'),
    task: t('lexicon.provenance.task'),
    digest: t('lexicon.provenance.digest'),
  };

  const renderProvenanceItem = (prov: (typeof snapshot.provenance)[number]) => {
    const display = formatProvenanceDisplay(prov, docsById, provenanceLabels);
    return (
      <div
        key={prov.id}
        className="small muted"
        data-testid="expression-provenance-item"
        style={{ overflowWrap: 'anywhere' }}
      >
        <div>
          {t(`provenance.${prov.kind}`)}
          {display.sourceSummary ? ` · ${display.sourceSummary}` : ''}
          {display.externalRefSummary ? ` · ${display.externalRefSummary}` : ''}
          {!display.hasAnySource ? ` · ${t('lexicon.noRetainedSource')}` : ''}
        </div>
        {display.sourceExcerpt?.status === 'invalid-span' && (
          <div data-testid="expression-provenance-invalid-span">
            ⚠ {t('lexicon.provenance.invalidSpan')}
          </div>
        )}
        {display.sourceExcerpt?.status === 'valid' && (
          <details data-testid="expression-provenance-excerpt-disclosure">
            <summary>{t('lexicon.provenance.showSourceExcerpt')}</summary>
            <div className="stack-xs" style={{ marginTop: '0.25rem' }}>
              <div data-testid="expression-provenance-exact-span">
                <span>{t('lexicon.provenance.exactSpan')}: </span>
                <mark style={{ whiteSpace: 'pre-wrap' }}>
                  {display.sourceExcerpt.exactSpan}
                </mark>
                {display.sourceExcerpt.exactSpanTruncated && (
                  <span>… ({t('lexicon.provenance.truncated')})</span>
                )}
              </div>
              {(display.sourceExcerpt.beforeContext.length > 0 ||
                display.sourceExcerpt.afterContext.length > 0) && (
                <div data-testid="expression-provenance-context">
                  <span>{t('lexicon.provenance.surroundingContext')}: </span>
                  <span>
                    {display.sourceExcerpt.hasLeadingClip ? '…' : ''}
                    {display.sourceExcerpt.beforeContext}
                  </span>
                  <mark style={{ whiteSpace: 'pre-wrap' }}>
                    {display.sourceExcerpt.exactSpan}
                  </mark>
                  {display.sourceExcerpt.exactSpanTruncated && <span>…</span>}
                  <span>
                    {display.sourceExcerpt.afterContext}
                    {display.sourceExcerpt.hasTrailingClip ? '…' : ''}
                  </span>
                </div>
              )}
            </div>
          </details>
        )}
      </div>
    );
  };

  if (filteredExpressions.length === 0) {
    return (
      <div className="empty-state">
        <h3>{t('expressionList.empty')}</h3>
        <p>{t('expressionList.emptyBody')}</p>
      </div>
    );
  }

  if (viewMode === 'expressions') {
    return (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('expressionList.expression')}</th>
              <th>{t('expressionList.language')}</th>
              <th>{t('expressionList.role')}</th>
              <th>{t('expressionList.concept')}</th>
              <th>{t('expressionList.status')}</th>
              <th>{t('expressionList.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {filteredExpressions.map((expr) => {
              const exprAssertions = assertionsByExpr.get(expr.id) ?? [];
              const exprProv = provenanceByExpr.get(expr.id) ?? [];
              const protectedFlag = isExpressionProtected(expr, exprAssertions);

              return (
                <tr key={expr.id} data-testid="expression-row">
                  <td>
                    <div style={{ fontWeight: 700 }}>{expr.text}</div>
                    <div className="mono muted small">
                      {expr.id.slice(0, 8)} · r{expr.revision}
                    </div>
                  </td>
                  <td>
                    <span className="tag tag-mono">{formatLanguageUse(expr.language)}</span>
                  </td>
                  <td>
                    <span className="tag">{t(`termRole.${expr.role}`)}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-subtle mono"
                      onClick={() => onSelectConcept(expr.conceptId)}
                    >
                      {expr.conceptId.slice(0, 8)}
                    </button>
                  </td>
                  <td>
                    <div className="stack-sm">
                      <div className="row-inline">
                        {protectedFlag ? (
                          <span className="tag tag-accent">{t('expressionList.confirmed')}</span>
                        ) : (
                          <span className="tag tag-amber">{t('expressionList.unasserted')}</span>
                        )}
                      </div>
                      {exprProv.map(renderProvenanceItem)}
                    </div>
                  </td>
                  <td>
                    <div className="actions-nowrap">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onEditExpression(expr)}
                        disabled={disabled}
                        aria-label={t('lexicon.editExpression')+' '+expr.text}
                      >
                        {t('expressionList.edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onEditLexicalMetadata(expr)}
                        disabled={disabled}
                        aria-label={t('lexicon.editLexical')+' '+expr.text}
                      >
                        {t('expressionList.policy')}
                      </button>
                      {!protectedFlag && (
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() => onAssertExpression(expr)}
                          disabled={disabled}
                          aria-label={t('lexicon.confirmExpression')+' '+expr.text}
                        >
                          {t('expressionList.confirm')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // Group filtered expressions by conceptId in deterministic concept order
  const expressionsByConcept = new Map<string, Expression[]>();
  const filteredIdSet = new Set<string>();
  for (const expr of filteredExpressions) {
    filteredIdSet.add(expr.id);
    const list = expressionsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    expressionsByConcept.set(expr.conceptId, list);
  }

  const allExpressionsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = allExpressionsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    allExpressionsByConcept.set(expr.conceptId, list);
  }

  const orderedConcepts = snapshot.concepts.filter((c) => expressionsByConcept.has(c.id));

  return (
    <div className="concept-list">
      {orderedConcepts.map((concept) => {
        const exprs = expressionsByConcept.get(concept.id) ?? [];
        const allConceptExprs = allExpressionsByConcept.get(concept.id) ?? exprs;
        const siblingExprs = allConceptExprs.filter((e) => !filteredIdSet.has(e.id));
        const preferredEn = allConceptExprs.find(
          (e) =>
            e.lifecycleStatus === 'active' &&
            e.role === 'preferred' &&
            e.language.kind === 'language' &&
            e.language.tag.startsWith('en'),
        );
        const preferredAny =
          preferredEn ??
          allConceptExprs.find((e) => e.lifecycleStatus === 'active' && e.role === 'preferred') ??
          allConceptExprs[0];
        const preferredLabel = preferredAny?.text ?? `Concept ${concept.id.slice(0, 8)}`;
        const preferredTr = allConceptExprs.find(
          (e) =>
            e.lifecycleStatus === 'active' &&
            e.language.kind === 'language' &&
            e.language.tag === 'tr',
        );
        const hasEn = allConceptExprs.some(
          (e) => e.language.kind === 'language' && e.language.tag.startsWith('en'),
        );
        const hasTr = Boolean(preferredTr);
        const langBadge = hasEn && hasTr ? 'EN / TR' : hasEn ? 'EN' : hasTr ? 'TR' : 'Shared';
        const isSelected = selectedConceptId === concept.id;

        return (
          <article
            key={concept.id}
            className={isSelected ? 'concept-card selected' : 'concept-card'}
            data-testid="concept-card"
          >
            <div className="concept-card-header">
              <div>
                <div className="row-inline" style={{ alignItems: 'baseline', gap: '0.5rem' }}>
                  <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700 }}>
                    {preferredLabel}
                  </h3>
                  {preferredTr && preferredTr.text !== preferredLabel && (
                    <span className="muted small">· TR: {preferredTr.text}</span>
                  )}
                  <span className="tag tag-green">{langBadge}</span>
                  {concept.subjectFields.map((sf) => (
                    <span key={sf} className="tag">
                      {sf}
                    </span>
                  ))}
                </div>
                <div className="row-inline" style={{ marginTop: '0.25rem' }}>
                  <span className="tag tag-mono">Concept {concept.id.slice(0, 8)}</span>
                  <span className="tag tag-mono">rev {concept.revision}</span>
                  <span className="muted small">
                    {exprs.length} {exprs.length === 1 ? 'expression' : 'expressions'}
                    {siblingExprs.length > 0 ? ` (+${siblingExprs.length} sibling in concept)` : ''}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  onSelectConcept(concept.id);
                  onAddExpression(conceptsById.get(concept.id) ?? concept);
                }}
                disabled={disabled}
              >
                {t('expressionList.add')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onEditConceptMetadata(concept)}
                disabled={disabled}
                aria-label={`Edit metadata for concept ${concept.id}`}
              >
                {t('expressionList.metadata')}
              </button>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('expressionList.form')}</th>
                    <th>{t('expressionList.language')}</th>
                    <th>{t('expressionList.role')}</th>
                    <th>{t('expressionList.verification')}</th>
                    <th>{t('expressionList.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {exprs.map((expr) => {
                    const exprAssertions = assertionsByExpr.get(expr.id) ?? [];
                    const exprProv = provenanceByExpr.get(expr.id) ?? [];
                    const protectedFlag = isExpressionProtected(expr, exprAssertions);

                    return (
                      <tr key={expr.id} data-testid="expression-row">
                        <td>
                          <div style={{ fontWeight: 700 }}>{expr.text}</div>
                          <div className="mono muted small">r{expr.revision}</div>
                        </td>
                        <td>
                          <span className="tag tag-mono">{formatLanguageUse(expr.language)}</span>
                        </td>
                        <td>
                          <span className="tag">{t(`termRole.${expr.role}`)}</span>
                        </td>
                        <td>
                          <div className="stack-sm">
                            <div className="row-inline">
                              {protectedFlag ? (
                                <span className="tag tag-accent">{t('expressionList.confirmed')}</span>
                              ) : (
                                <span className="tag tag-amber">{t('expressionList.unasserted')}</span>
                              )}
                            </div>
                            {exprProv.map(renderProvenanceItem)}
                          </div>
                        </td>
                        <td>
                          <div className="actions-nowrap">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onEditExpression(expr)}
                              disabled={disabled}
                              aria-label={t('lexicon.editExpression')+' '+expr.text}
                            >
                              {t('expressionList.edit')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onEditLexicalMetadata(expr)}
                              disabled={disabled}
                              aria-label={t('lexicon.editLexical')+' '+expr.text}
                            >
                              {t('expressionList.policy')}
                            </button>
                            {!protectedFlag && (
                              <button
                                type="button"
                                className="btn btn-sm btn-subtle"
                                onClick={() => onAssertExpression(expr)}
                                disabled={disabled}
                                aria-label={t('lexicon.confirmExpression')+' '+expr.text}
                              >
                                {t('expressionList.confirm')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {siblingExprs.map((sib) => {
                    const sibAssertions = assertionsByExpr.get(sib.id) ?? [];
                    const protectedFlag = isExpressionProtected(sib, sibAssertions);
                    return (
                      <tr
                        key={sib.id}
                        data-testid="sibling-expression-row"
                        style={{ opacity: 0.78 }}
                      >
                        <td>
                          <div className="row-inline">
                            <span>{sib.text}</span>
                            <span className="tag tag-mono">{t('expressionList.sibling')}</span>
                          </div>
                          <div className="mono muted small">r{sib.revision}</div>
                        </td>
                        <td>
                          <span className="tag tag-mono">{formatLanguageUse(sib.language)}</span>
                        </td>
                        <td>
                          <span className="tag">{t(`termRole.${sib.role}`)}</span>
                        </td>
                        <td>
                          <div className="row-inline">
                            {protectedFlag ? (
                              <span className="tag tag-accent">{t('expressionList.confirmed')}</span>
                            ) : (
                              <span className="tag tag-amber">{t('expressionList.unasserted')}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="actions-nowrap">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onEditExpression(sib)}
                              disabled={disabled}
                              aria-label={t('lexicon.editExpression')+' '+sib.text}
                            >
                              {t('expressionList.edit')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onEditLexicalMetadata(sib)}
                              disabled={disabled}
                              aria-label={t('lexicon.editLexical')+' '+sib.text}
                            >
                              {t('expressionList.policy')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </article>
        );
      })}
    </div>
  );
}
