import { describe, expect, it } from 'vitest';
import { rankCandidates } from '@/application/ranking';
import {
  classifyReviewGroupSurface,
  findReviewGroupForOccurrence,
  makeReviewGroupKey,
  projectReviewGroups,
  REVIEW_GROUP_CASE_POLICY_VERSION,
} from '@/application/review-groups';
import type { Occurrence } from '@/domain/schema';

function makeOcc(
  id: string,
  start: number,
  surface: string,
  overrides: Partial<Occurrence> = {},
): Occurrence {
  return {
    id,
    start,
    end: start + surface.length,
    surface,
    expressionIds: [],
    conceptIds: [],
    state: 'new-candidate',
    resolvedConceptId: null,
    ...overrides,
  };
}

describe('PR01: Compact unique review groups projection (read-only)', () => {
  it('collapses 100 identical exact surfaces into one top-level review group while preserving all 100 original IDs and spans', () => {
    const occurrences: Occurrence[] = Array.from({ length: 100 }, (_, i) =>
      makeOcc(`occ:${i * 6}:${i * 6 + 4}`, i * 6, 'CD4+'),
    );
    const ranked = rankCandidates(occurrences, 'source-order');

    const groups = projectReviewGroups({
      scopeId: 'run-100',
      occurrences,
      rankedGroups: ranked,
      rankMode: 'source-order',
    });

    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group.displaySurface).toBe('CD4+');
    expect(group.occurrenceCount).toBe(100);
    expect(group.familyKind).toBe('exact');
    expect(group.variants).toEqual([{ surface: 'CD4+', count: 100, firstStart: 0 }]);
    expect(group.hasMixedState).toBe(false);
    expect(group.hasMixedAssociations).toBe(false);
    expect(group.subgroups).toHaveLength(1);
    expect(group.occurrences).toHaveLength(100);
    expect(group.occurrences[0]?.id).toBe('occ:0:4');
    expect(group.occurrences[99]?.id).toBe('occ:594:598');
    expect(group.occurrences[99]?.start).toBe(594);
    expect(group.occurrences[99]?.end).toBe(598);
    expect(new Set(group.occurrences.map((o) => o.id)).size).toBe(100);
  });

  it('groups conservative EN ordinary-word case variants while keeping symbols, units, acronyms, mixed-case identifiers, and non-ASCII exact', () => {
    // Ordinary EN lexical words/phrases SHOULD group
    expect(classifyReviewGroupSurface('Bruxism').familyKind).toBe('en-ordinary-case');
    expect(classifyReviewGroupSurface('bruxism').familyKind).toBe('en-ordinary-case');
    expect(classifyReviewGroupSurface('Bruxism').normalizedSurface).toBe('bruxism');
    expect(classifyReviewGroupSurface('bruxism').normalizedSurface).toBe('bruxism');

    expect(classifyReviewGroupSurface('Oral Health').familyKind).toBe('en-ordinary-case');
    expect(classifyReviewGroupSurface('oral health').familyKind).toBe('en-ordinary-case');
    expect(classifyReviewGroupSurface('Oral health').normalizedSurface).toBe('oral health');

    expect(classifyReviewGroupSurface('Loss of heterozygosity').normalizedSurface).toBe(
      'loss of heterozygosity',
    );
    expect(classifyReviewGroupSurface('loss of heterozygosity').normalizedSurface).toBe(
      'loss of heterozygosity',
    );

    // Scientific symbols, digits, short tokens, ALL-CAPS acronyms, mixed-case, units, Turkish/Unicode MUST stay exact
    const mustBeExact = [
      'p53',
      'P53',
      'Co',
      'CO',
      'TNF-α',
      'Na+/K+-ATPase',
      'CD4+',
      'HLA-B27',
      'mRNA',
      'MRNA',
      'DNA',
      'WHO',
      'BRUXISM',
      'Cal',
      'cal',
      'Mol',
      'mol',
      'mg',
      'Mg',
      'pH',
      'Ph',
      'vitamin A',
      'vitamin a',
      'İstanbul',
      'Işık',
      'tümör',
      '🧬 Bruxism',
      'periodontal ligament-derived stem cells',
    ];
    for (const surface of mustBeExact) {
      const cls = classifyReviewGroupSurface(surface);
      expect(cls.familyKind, `Expected "${surface}" to remain exact`).toBe('exact');
      expect(cls.normalizedSurface).toBe(surface);
    }

    // End-to-end projection check
    const source =
      '🧬 Bruxism and bruxism affect Oral Health and oral health. p53 differs from P53; Co differs from CO; TNF-α and Cal vs cal stay separate.';
    const makeFromText = (surface: string, fromIndex = 0) => {
      const start = source.indexOf(surface, fromIndex);
      if (start < 0) throw new Error(`Missing "${surface}" in test source`);
      return makeOcc(`occ:${start}:${start + surface.length}`, start, surface);
    };

    const occurrences: Occurrence[] = [
      makeFromText('Bruxism'),
      makeFromText('bruxism'),
      makeFromText('Oral Health'),
      makeFromText('oral health'),
      makeFromText('p53'),
      makeFromText('P53'),
      makeFromText('Co'),
      makeFromText('CO'),
      makeFromText('TNF-α'),
      makeFromText('Cal'),
      makeFromText('cal'),
    ];

    const groups = projectReviewGroups({
      scopeId: 'run-case-check',
      occurrences,
      rankedGroups: rankCandidates(occurrences, 'source-order'),
      rankMode: 'source-order',
    });

    // Bruxism + bruxism => 1 group, preserving exact UTF-16 offsets after 2-unit emoji '🧬 '
    const bruxismGroup = groups.find((g) => g.normalizedSurface === 'bruxism');
    expect(bruxismGroup).toBeDefined();
    expect(bruxismGroup!.occurrenceCount).toBe(2);
    expect(bruxismGroup!.familyKind).toBe('en-ordinary-case');
    expect(bruxismGroup!.variants.map((v) => v.surface).sort()).toEqual(['Bruxism', 'bruxism']);
    const bruxCap = bruxismGroup!.occurrences.find((o) => o.surface === 'Bruxism')!;
    expect(bruxCap.start).toBe(3); // '🧬' is 2 UTF-16 code units + ' ' = 3
    expect(source.slice(bruxCap.start, bruxCap.end)).toBe('Bruxism');

    // Oral Health + oral health => 1 group
    const oralGroup = groups.find((g) => g.normalizedSurface === 'oral health');
    expect(oralGroup).toBeDefined();
    expect(oralGroup!.occurrenceCount).toBe(2);
    expect(oralGroup!.variants.map((v) => v.surface).sort()).toEqual(['Oral Health', 'oral health']);

    // p53 vs P53 separate
    expect(groups.filter((g) => g.displaySurface === 'p53')).toHaveLength(1);
    expect(groups.filter((g) => g.displaySurface === 'P53')).toHaveLength(1);

    // Co vs CO separate
    expect(groups.filter((g) => g.displaySurface === 'Co')).toHaveLength(1);
    expect(groups.filter((g) => g.displaySurface === 'CO')).toHaveLength(1);

    // Cal vs cal separate
    expect(groups.filter((g) => g.displaySurface === 'Cal')).toHaveLength(1);
    expect(groups.filter((g) => g.displaySurface === 'cal')).toHaveLength(1);

    // TNF-α exact
    expect(groups.filter((g) => g.displaySurface === 'TNF-α')).toHaveLength(1);

    // Total: 11 occurrences -> 9 groups (Bruxism/bruxism and Oral Health/oral health combined)
    expect(groups).toHaveLength(9);
  });

  it('groups exact repeated surface with differing states/concept associations into one top-level group with mixed flags and distinct subgroups', () => {
    const occurrences: Occurrence[] = [
      makeOcc('occ:0:2', 0, 'PD', {
        state: 'ambiguous',
        conceptIds: ['concept-a', 'concept-b'],
        expressionIds: ['expr-a', 'expr-b'],
        resolvedConceptId: null,
      }),
      makeOcc('occ:10:12', 10, 'PD', {
        state: 'known-form',
        conceptIds: ['concept-a'],
        expressionIds: ['expr-a'],
        resolvedConceptId: 'concept-a',
      }),
      makeOcc('occ:20:22', 20, 'PD', {
        state: 'ambiguous',
        conceptIds: ['concept-a', 'concept-b'],
        expressionIds: ['expr-a', 'expr-b'],
        resolvedConceptId: null,
      }),
    ];

    const ranked = rankCandidates(occurrences, 'source-order');
    const groups = projectReviewGroups({
      scopeId: 'run-mixed',
      occurrences,
      rankedGroups: ranked,
      rankMode: 'source-order',
    });

    expect(groups).toHaveLength(1);
    const pd = groups[0]!;
    expect(pd.displaySurface).toBe('PD');
    expect(pd.occurrenceCount).toBe(3);
    expect(pd.hasMixedState).toBe(true);
    expect(pd.hasMixedAssociations).toBe(true);
    expect(pd.states).toEqual(['ambiguous', 'known-form']);
    expect(pd.countsByState).toEqual({ ambiguous: 2, 'known-form': 1 });
    expect(pd.subgroups).toHaveLength(2);

    const ambSubgroup = pd.subgroups.find((sg) => sg.state === 'ambiguous')!;
    const knownSubgroup = pd.subgroups.find((sg) => sg.state === 'known-form')!;
    expect(ambSubgroup.occurrences.map((o) => o.id)).toEqual(['occ:0:2', 'occ:20:22']);
    expect(ambSubgroup.conceptIds).toEqual(['concept-a', 'concept-b']);
    expect(ambSubgroup.occurrences.every((o) => o.resolvedConceptId === null)).toBe(true);
    expect(knownSubgroup.occurrences.map((o) => o.id)).toEqual(['occ:10:12']);
    expect(knownSubgroup.conceptIds).toEqual(['concept-a']);
  });

  it('produces stable deterministic group keys independent of mutable review status, associations, and count, scoped to run/document identity', () => {
    expect(REVIEW_GROUP_CASE_POLICY_VERSION).toBe('en-conservative-case-v1');

    const k1 = makeReviewGroupKey('run-A', 'Bruxism');
    const k2 = makeReviewGroupKey('run-A', 'bruxism');
    const kOtherRun = makeReviewGroupKey('run-B', 'bruxism');

    expect(k1).toBe(k2);
    expect(k1).not.toBe(kOtherRun);

    // Mutating state, conceptIds, expressionIds, resolvedConceptId, or count must NOT change group.key
    const before = projectReviewGroups({
      scopeId: 'run-A',
      occurrences: [makeOcc('occ:0:7', 0, 'Bruxism', { state: 'new-candidate' })],
      rankedGroups: [],
      rankMode: 'source-order',
    });
    const after = projectReviewGroups({
      scopeId: 'run-A',
      occurrences: [
        makeOcc('occ:0:7', 0, 'Bruxism', {
          state: 'known-form',
          conceptIds: ['c-1'],
          expressionIds: ['e-1'],
          resolvedConceptId: 'c-1',
        }),
        makeOcc('occ:20:27', 20, 'bruxism', {
          state: 'ambiguous',
          conceptIds: ['c-1', 'c-2'],
          expressionIds: ['e-1', 'e-2'],
        }),
      ],
      rankedGroups: [],
      rankMode: 'source-order',
    });

    expect(before[0]!.key).toBe(after[0]!.key);
    expect(before[0]!.key).toBe(k1);
  });

  it('derives group order from existing rankedGroups without recalculating C-value from case-normalized groups', () => {
    const occurrences: Occurrence[] = [
      // 'Oral Health' (2) + 'oral health' (2) -> combined count is 4,
      // but raw exact C-value for each exact surface is log2(2) * 2 = 2.0 (NOT log2(2) * 4 = 4.0)
      makeOcc('oh-1', 0, 'Oral Health'),
      makeOcc('oh-2', 20, 'Oral Health'),
      makeOcc('oh-3', 40, 'oral health'),
      makeOcc('oh-4', 60, 'oral health'),
      // 'bone marrow' (3) -> exact C-value is log2(2) * 3 = 3.0 > 2.0
      makeOcc('bm-1', 100, 'bone marrow'),
      makeOcc('bm-2', 120, 'bone marrow'),
      makeOcc('bm-3', 140, 'bone marrow'),
      // Unigram 'TNF-α' (5) -> unigram section after multiword C-value
      ...Array.from({ length: 5 }, (_, i) => makeOcc(`tnf-${i}`, 200 + i * 10, 'TNF-α')),
    ];

    const rawRanked = rankCandidates(occurrences, 'c-value');
    const cValueGroups = projectReviewGroups({
      scopeId: 'run-rank',
      occurrences,
      rankedGroups: rawRanked,
      rankMode: 'c-value',
    });

    // Under C-value: 'bone marrow' (raw C-value 3.0) MUST rank ahead of 'oral health' (raw C-value 2.0),
    // proving C-value was NOT recalculated from the normalized group count (4).
    expect(cValueGroups.map((g) => g.normalizedSurface)).toEqual([
      'bone marrow',
      'oral health',
      'TNF-α',
    ]);
    const oralGroup = cValueGroups.find((g) => g.normalizedSurface === 'oral health')!;
    expect(oralGroup.occurrenceCount).toBe(4);
    expect(oralGroup.primaryRankedCandidate?.score).toBeCloseTo(2.0, 10);
    expect(oralGroup.subgroups.every((sg) => sg.rankedCandidate?.score === 2)).toBe(true);

    // Under frequency mode: 'TNF-α' (f=5) -> 'bone marrow' (f=3) -> 'oral health' (best raw exact f=2)
    const freqRanked = rankCandidates(occurrences, 'frequency');
    const freqGroups = projectReviewGroups({
      scopeId: 'run-rank',
      occurrences,
      rankedGroups: freqRanked,
      rankMode: 'frequency',
    });
    expect(freqGroups.map((g) => g.normalizedSurface)).toEqual([
      'TNF-α',
      'bone marrow',
      'oral health',
    ]);
  });

  it('locates exact group, subgroup, and occurrence indices for source-panel selection navigation', () => {
    const occurrences: Occurrence[] = [
      makeOcc('occ-1', 0, 'Bruxism'),
      makeOcc('occ-2', 15, 'p53'),
      makeOcc('occ-3', 30, 'bruxism'),
    ];
    const groups = projectReviewGroups({
      scopeId: 'run-nav',
      occurrences,
      rankedGroups: rankCandidates(occurrences, 'source-order'),
      rankMode: 'source-order',
    });

    const loc = findReviewGroupForOccurrence(groups, 'occ-3');
    expect(loc).not.toBeNull();
    expect(groups[loc!.groupIndex]!.normalizedSurface).toBe('bruxism');
    expect(loc!.group.key).toBe(makeReviewGroupKey('run-nav', 'bruxism'));
    expect(loc!.occurrence.id).toBe('occ-3');
    expect(loc!.occurrence.surface).toBe('bruxism');
    expect(loc!.subgroup.surface).toBe('bruxism');

    expect(findReviewGroupForOccurrence(groups, 'non-existent')).toBeNull();
  });

  it('applies filters consistently with zero silent dropping and never mutates input occurrences', () => {
    const raw: Occurrence[] = [
      makeOcc('o1', 0, 'Bruxism', {
        state: 'known-form',
        conceptIds: ['c-1'],
        expressionIds: ['e-1'],
        resolvedConceptId: 'c-1',
      }),
      makeOcc('o2', 12, 'bruxism', { state: 'new-candidate' }),
      makeOcc('o3', 24, 'Oral Health', { state: 'new-candidate' }),
      makeOcc('o4', 40, 'oral health', {
        state: 'ambiguous',
        conceptIds: ['c-2', 'c-3'],
        expressionIds: ['e-2', 'e-3'],
      }),
      makeOcc('o5', 56, 'p53', { state: 'new-candidate' }),
    ];
    const snapshotBefore = JSON.stringify(raw);
    const ranked = rankCandidates(raw, 'c-value');

    const allGroups = projectReviewGroups({
      scopeId: 'run-filter',
      occurrences: raw,
      rankedGroups: ranked,
      rankMode: 'c-value',
    });
    expect(allGroups.reduce((sum, g) => sum + g.occurrenceCount, 0)).toBe(raw.length);
    expect(allGroups).toHaveLength(3); // bruxism, oral health, p53

    const newOnly = raw.filter((o) => o.state === 'new-candidate');
    const newGroups = projectReviewGroups({
      scopeId: 'run-filter',
      occurrences: newOnly,
      rankedGroups: ranked,
      rankMode: 'c-value',
    });
    expect(newGroups.reduce((sum, g) => sum + g.occurrenceCount, 0)).toBe(newOnly.length);
    expect(newGroups).toHaveLength(3);
    expect(newGroups.every((g) => !g.hasMixedState)).toBe(true);
    // Group key for 'bruxism' stays identical across filtered and unfiltered views
    expect(newGroups.find((g) => g.normalizedSurface === 'bruxism')!.key).toBe(
      allGroups.find((g) => g.normalizedSurface === 'bruxism')!.key,
    );

    // Input occurrences strictly untouched
    expect(JSON.stringify(raw)).toBe(snapshotBefore);
  });
});

