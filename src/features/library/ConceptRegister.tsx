'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import { useEffect, useMemo, useState } from 'react';
import { formatLanguageUse, isExpressionProtected, type Expression, type LibrarySnapshot } from '@/domain/schema';

const PAGE_SIZE = 25;

/** Display projection only: concepts are eligible exclusively through the existing strict lookup result. */
export function projectConceptRegister(snapshot: LibrarySnapshot, matchedExpressions: readonly Expression[]) {
  const matchedByConcept = new Map<string, Expression[]>();
  const confirmed = new Map<string, typeof snapshot.assertions>();
  for (const expression of matchedExpressions) {
    const bucket = matchedByConcept.get(expression.conceptId) ?? [];
    bucket.push(expression);
    matchedByConcept.set(expression.conceptId, bucket);
  }
  for (const assertion of snapshot.assertions) {
    const bucket = confirmed.get(assertion.expressionId) ?? [];
    bucket.push(assertion);
    confirmed.set(assertion.expressionId, bucket);
  }
  return snapshot.concepts.flatMap(concept => {
    const matches = matchedByConcept.get(concept.id);
    if (!matches?.length) return [];
    const representative = matches.find(e => e.role === 'preferred' && e.language.kind === 'language' && e.language.tag.startsWith('en'))
      ?? matches.find(e => e.role === 'preferred') ?? matches[0]!;
    const protectedCount = matches.filter(e => isExpressionProtected(e, confirmed.get(e.id) ?? [])).length;
    return [{
      concept, representative, matches,
      languages: [...new Set(matches.map(e => formatLanguageUse(e.language)))],
      roles: [...new Set(matches.map(e => e.role))],
      protectedCount,
    }];
  });
}

export function ConceptRegister({ snapshot, matchedExpressions, selectedConceptId, onSelectConcept }: {
  snapshot: LibrarySnapshot;
  matchedExpressions: readonly Expression[];
  selectedConceptId: string | null;
  onSelectConcept: (id: string) => void;
}) {
  const { t } = useUiLocale();
  const rows = useMemo(() => projectConceptRegister(snapshot, matchedExpressions), [snapshot, matchedExpressions]);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!selectedConceptId) return;
    const index = rows.findIndex(row => row.concept.id === selectedConceptId);
    if (index >= 0) setPage(Math.floor(index / PAGE_SIZE));
  }, [rows, selectedConceptId]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  if (!rows.length) return <div className="empty-state"><h3>{t('lexicon.b03.noMatchingExpressions')}</h3><p>{t('lexicon.b03.adjustTheDirectLookupModeOr')}</p></div>;
  return (
    <div className="stack-sm" data-testid="lexicon-concept-register">
      <div className="table-wrap lexicon-register-wrap">
        <table className="data-table lexicon-register">
          <caption className="sr-only">{t('lexicon.b03.conceptsWithMatchingExpressionsUnderThe')}</caption>
          <thead><tr><th scope="col">{t('lexicon.b03.scientificTerm')}</th><th scope="col">{t('discover.b03.language')}</th><th scope="col">{t('lexicon.b03.role')}</th><th scope="col">{t('lexicon.b03.reviewStatus')}</th></tr></thead>
          <tbody>
            {visible.map(row => (
              <tr key={row.concept.id} data-testid="lexicon-concept-row" data-selected={selectedConceptId === row.concept.id}>
                <td>
                  <button type="button" className="lexicon-register-select" aria-pressed={selectedConceptId === row.concept.id}
                    onClick={() => onSelectConcept(row.concept.id)}>{row.representative.text}</button>
                  {row.matches.length > 1 && <div className="small muted">{row.matches.length} {t('lexicon.b03.matchingExpressions')}</div>}
                </td>
                <td>{row.languages.join(' / ')}</td><td>{row.roles.map(role => t(`termRole.${role}`)).join(' / ')}</td>
                <td>{row.protectedCount === row.matches.length ? (t('lexicon.b03.userConfirmed')) : row.protectedCount > 0 ? (t('lexicon.b03.partlyUserConfirmed')) : (t('lexicon.b03.unasserted'))}
                  {row.concept.lifecycleStatus !== 'active' && <div className="small muted">{t(`lifecycle.${row.concept.lifecycleStatus}`)}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-inline lexicon-register-footer">
        <span className="small muted" data-testid="lexicon-direct-match-count">{t('lexicon.b03.showing')} {safePage * PAGE_SIZE + 1}–{safePage * PAGE_SIZE + visible.length} {t('lexicon.b03.of')} {rows.length} {t('lexicon.b03.matchingConcepts')} · {matchedExpressions.length} {t('lexicon.b03.matchingExpressions')}</span>
        {pageCount > 1 && <div className="row-inline">
          <button type="button" className="btn btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>{t('lexicon.b03.previous')}</button>
          <span className="small">{t('lexicon.b03.page')} {safePage + 1} / {pageCount}</span>
          <button type="button" className="btn btn-sm" disabled={safePage + 1 >= pageCount} onClick={() => setPage(safePage + 1)}>{t('lexicon.b03.next')}</button>
        </div>}
      </div>
    </div>
  );
}
