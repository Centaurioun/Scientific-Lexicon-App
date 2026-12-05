import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { lookupExpressions } from '@/application/library';
import { ConceptRegister, projectConceptRegister } from '@/features/library/ConceptRegister';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { conceptFixture, expressionFixture, snapshotFixture, assertionFixture } from '../fixtures/canonical-v2';

describe('UXP-03 compact concept register uses only direct lookup results', () => {
  const c1 = conceptFixture('c1');
  const c2 = conceptFixture('c2');
  const a = expressionFixture('e1', 'c1', 'p53');
  const b = expressionFixture('e2', 'c1', 'protein p53', { language: {kind:'language', tag:'tr'}, role:'alternative' });
  const upper = expressionFixture('e3', 'c2', 'P53');
  const snapshot = snapshotFixture({ concepts:[c1,c2], expressions:[a,b,upper], assertions:[assertionFixture('a1','e1','p53',1)] });
  it('preserves case-sensitive direct identity and never counts sibling context as a match', () => {
    const rows = projectConceptRegister(snapshot, lookupExpressions(snapshot, {query:'p53', mode:'exact', language:'all', role:'all'}));
    expect(rows.map(r => [r.concept.id,r.representative.text,r.matches.length,r.protectedCount])).toEqual([['c1','p53',1,1]]);
  });
  it('keeps matching language and role visible instead of substituting a nonmatching preferred form', () => {
    const rows = projectConceptRegister(snapshot, lookupExpressions(snapshot, {query:'p53',mode:'substring',language:'tr',role:'alternative'}));
    expect(rows.map(r => [r.representative.text,r.languages,r.roles,r.protectedCount])).toEqual([['protein p53',['tr'],['alternative'],0]]);
  });
  it('renders a bounded page while retaining full eligible concept count and explicit navigation', () => {
    const concepts = Array.from({length:30}, (_,i) => conceptFixture('c-'+i));
    const expressions = concepts.map((c,i) => expressionFixture('e-'+i,c.id,'Synthetic '+i));
    const s = snapshotFixture({concepts,expressions});
    const html = renderToStaticMarkup(React.createElement(UiLocaleProvider,null,React.createElement(ConceptRegister,{snapshot:s,matchedExpressions:expressions,selectedConceptId:null,onSelectConcept:()=>{}})));
    expect(html.match(/data-testid="lexicon-concept-row"/g)).toHaveLength(25);
    expect(html).toContain('of 30 matching concepts');
    expect(html).toContain('Next');
  });
});
