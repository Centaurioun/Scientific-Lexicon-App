import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { analyzeText } from '@/application/extraction';
import { describe, expect, it } from 'vitest';
import { assessReviewGroupsScientificQuality } from '@/application/candidate-quality';
import { projectDiscoveryShortlist } from '@/application/discovery-shortlist';
import { projectReviewGroups } from '@/application/review-groups';
import {
  createConceptRecord, createEmptySnapshot, createExpressionRecord, type Occurrence,
} from '@/domain/schema';

function occurrence(surface: string, start: number, fields: Partial<Occurrence> = {}): Occurrence {
  return {
    id: surface + start, surface, start, end: start + surface.length, state: 'new-candidate',
    conceptIds: [], expressionIds: [], resolvedConceptId: null, ...fields,
  };
}

function dictionary() {
  const createdAt = '2026-12-01T00:00:00.000Z';
  const concepts = [crypto.randomUUID(), crypto.randomUUID()].map(id =>
    createConceptRecord({ id, createdAt }));
  const expressions = ['PD', 'PD', 'periodontal disease', 'İltihap', 'p53', 'archived term'].map(
    (text, i) => createExpressionRecord({
      id: crypto.randomUUID(), conceptId: concepts[i === 1 ? 1 : 0]!.id, text, createdAt,
      language: { kind: 'language', tag: i === 3 ? 'tr' : 'en' },
      role: 'alternative', lifecycleStatus: i === 5 ? 'archived' : 'active',
    }),
  );
  return { ...createEmptySnapshot(), concepts, expressions };
}

function project(occurrences: Occurrence[], snapshot = createEmptySnapshot()) {
  const groups = projectReviewGroups({ scopeId: 'run', occurrences });
  return projectDiscoveryShortlist(groups, assessReviewGroupsScientificQuality(groups), snapshot, new Set<string>());
}

describe('discovery shortlist', () => {
  it('uses active aliases, conservative variants and conflicts before scientific priority', () => {
    const result = project(['PD', 'Periodontal disease', 'iltihap', 'p53', 'P53', 'archived term']
      .map((term, i) => occurrence(term, i * 30)), dictionary());
    expect(result.known.map(g => g.displaySurface)).toEqual(['Periodontal disease', 'iltihap', 'p53']);
    expect(result.needsReview.map(g => g.displaySurface)).toEqual(['PD', 'archived term']);
    expect(result.newTerms.map(g => g.displaySurface)).toEqual(['P53']);
  });

  it('excludes only redundant uses and preserves repeated evidence and independent subterms', () => {
    const result = project([
      occurrence('study', 0), occurrence('clinical attachment loss', 10),
      occurrence('attachment loss', 19), occurrence('attachment', 19),
      occurrence('clinical attachment loss', 50), occurrence('attachment loss', 59),
      occurrence('attachment', 90), occurrence('gingival inflammation', 110),
    ]);
    expect(result.excluded.map(g => g.displaySurface)).toEqual(['study', 'attachment loss']);
    expect(result.newTerms.map(g => g.displaySurface)).toEqual([
      'clinical attachment loss', 'gingival inflammation',
    ]);
    // Both mentions survive. Independent use alone does not establish a scientific term.
    expect(result.needsReview.map(g => g.displaySurface)).toEqual(['attachment']);
    expect(result.needsReview[0]?.occurrences.map(o => o.start)).toEqual([19, 90]);
    expect(result.newTerms[0]?.occurrenceCount).toBe(2);
  });

  it('keeps unresolved links for manual review and gives session rejection precedence', () => {
    const groups = projectReviewGroups({ scopeId: 'run', occurrences: [
      occurrence('PD', 0, { state: 'ambiguous', conceptIds: ['a', 'b'] }),
      occurrence('implant', 10, { state: 'possible-new-form' }),
      occurrence('Implant', 30), occurrence('p53', 50, { state: 'known-form', conceptIds: ['missing'] }),
    ] });
    const result = projectDiscoveryShortlist(groups, assessReviewGroupsScientificQuality(groups),
      dictionary(), new Set(groups[0]!.occurrences.map(o => o.id)));
    expect(result.excluded).toEqual([groups[0]]);
    expect(result.needsReview).toEqual(groups.slice(1));
    expect(result.newTerms).toEqual([]);
  });

  it('checks the actual registered expression and fails closed without a snapshot', () => {
    const snapshot = dictionary();
    const alias = snapshot.expressions[2]!;
    const links = { state: 'known-form' as const, conceptIds: [alias.conceptId], expressionIds: [alias.id] };
    const groups = projectReviewGroups({ scopeId: 'run', occurrences: [
      occurrence(alias.text, 0, links), occurrence('p53', 30, links), occurrence('IL-6', 50),
    ] });
    const quality = assessReviewGroupsScientificQuality(groups);
    const result = projectDiscoveryShortlist(groups, quality, snapshot, new Set());
    expect(result.known).toEqual([groups[0]]);
    expect(result.needsReview).toEqual([groups[1]]);
    expect(projectDiscoveryShortlist(groups, quality, null, new Set()).needsReview).toEqual(groups);
  });

  it('replays the simple discovery audit through the registered matcher', async () => {
    const text = 'The study investigated periodontal disease and gingival inflammation. Patients with periodontal disease exhibited gingival inflammation. Clinical attachment loss was associated with periodontal disease. Clinical attachment loss and gingival inflammation were measured in the study.';
    const snapshot = dictionary();
    const run = await analyzeText(text, snapshot, new WinkNlpEngine(), new RevisionCachedRegisteredMatcher());
    const result = project(run.occurrences, snapshot);
    expect(result.known.map(g => g.displaySurface)).toEqual(['periodontal disease']);
    expect(result.newTerms.map(g => g.displaySurface)).toEqual(['gingival inflammation', 'Clinical attachment loss']);
    expect(result.excluded.map(g => g.displaySurface)).toContain('Patients with periodontal disease');
  });

  it('never reselects a partially rejected group or drops its remaining evidence', () => {
    const groups = projectReviewGroups({ scopeId: 'run', occurrences: [
      occurrence('p53', 0), occurrence('p53', 10),
    ] });
    const quality = assessReviewGroupsScientificQuality(groups);
    const ids = groups[0]!.occurrences.map(o => o.id);
    const snapshot = createEmptySnapshot();
    expect(projectDiscoveryShortlist(groups, quality, snapshot, new Set(ids.slice(1))).needsReview).toEqual(groups);
    expect(projectDiscoveryShortlist(groups, quality, snapshot, new Set(ids)).excluded).toEqual(groups);
  });
});
