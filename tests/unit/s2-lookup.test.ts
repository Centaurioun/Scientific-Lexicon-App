import { describe, expect, it } from 'vitest';
import {
  findExpressions,
  findHomonymSiblings,
  lookupExpressions,
} from '@/application/library';
import type { LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

function createLookupSnapshot(): LibrarySnapshot {
  const now = '2026-11-27T00:00:00Z';
  return snapshotFixture({
    libraryRevision: 4,
    concepts: ['c-pd-1', 'c-pd-2', 'c-p53-gene', 'c-p53-prot', 'c-hla-1', 'c-hla-2', 'c-tr-1', 'c-tnf']
      .map((id) => conceptFixture(id, { revision: 1, createdAt: now })),
    expressions: [
      expressionFixture('e-pd-1', 'c-pd-1', 'PD', { revision: 1, language: { kind: 'shared' }, role: 'abbreviation', createdAt: now }),
      expressionFixture('e-pd-1-full', 'c-pd-1', 'probing depth', { revision: 1, createdAt: now }),
      expressionFixture('e-pd-2', 'c-pd-2', 'PD', { revision: 1, language: { kind: 'shared' }, role: 'abbreviation', createdAt: now }),
      expressionFixture('e-pd-2-full', 'c-pd-2', 'Parkinson disease', { revision: 1, createdAt: now }),
      expressionFixture('e-p53-lo', 'c-p53-gene', 'p53', { revision: 1, language: { kind: 'shared' }, createdAt: now }),
      expressionFixture('e-p53-hi', 'c-p53-prot', 'P53', { revision: 1, language: { kind: 'shared' }, createdAt: now }),
      expressionFixture('e-hla-b', 'c-hla-1', 'HLA-B', { revision: 1, language: { kind: 'shared' }, createdAt: now }),
      expressionFixture('e-hla-b27', 'c-hla-2', 'HLA-B27', { revision: 1, language: { kind: 'shared' }, createdAt: now }),
      expressionFixture('e-tr-ist', 'c-tr-1', 'İstanbul', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: now }),
      expressionFixture('e-tr-isik', 'c-tr-1', 'ışık', { revision: 1, language: { kind: 'language', tag: 'tr' }, role: 'alternative', createdAt: now }),
      expressionFixture('e-tnf', 'c-tnf', 'TNF-α', { revision: 1, language: { kind: 'shared' }, role: 'abbreviation', createdAt: now }),
    ],
    assertions: [],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  });
}

describe('D9: Improved terminology lookup modes and homonym navigation', () => {
  it('finds canonically equivalent Turkish spellings only in the advisory view', () => {
    const snapshot = createLookupSnapshot();
    const query = 'IŞIK'.normalize('NFD');
    const options = { language: 'tr', query } as const;
    expect(lookupExpressions(snapshot, { ...options, mode: 'case-insensitive-view' })
      .map(e => [e.id, e.text])).toEqual([['e-tr-isik', 'ışık']]);
    expect(lookupExpressions(snapshot, { query: 'ışık'.normalize('NFD'), mode: 'exact' })).toEqual([]);
    expect(lookupExpressions(snapshot, { ...options, language: 'en', mode: 'case-insensitive-view' })).toEqual([]);
  });

  it('preserves default case-sensitive literal substring lookup for p53/P53, Greek, and Turkish', () => {
    const snapshot = createLookupSnapshot();
    const beforeRevision = snapshot.libraryRevision;

    expect(findExpressions(snapshot, 'p53').map((e) => e.text)).toEqual(['p53']);
    expect(lookupExpressions(snapshot, { query: 'p53', mode: 'substring' }).map((e) => e.text)).toEqual([
      'p53',
    ]);
    expect(lookupExpressions(snapshot, { query: 'TNF-α', mode: 'exact' }).map((e) => e.text)).toEqual([
      'TNF-α',
    ]);
    expect(lookupExpressions(snapshot, { query: 'İstanbul', mode: 'exact' }).map((e) => e.text)).toEqual([
      'İstanbul',
    ]);
    expect(lookupExpressions(snapshot, { query: 'ışık', mode: 'exact' }).map((e) => e.text)).toEqual([
      'ışık',
    ]);

    // Exact mode distinguishes HLA-B from HLA-B27; prefix mode matches both
    expect(lookupExpressions(snapshot, { query: 'HLA-B', mode: 'exact' }).map((e) => e.text)).toEqual([
      'HLA-B',
    ]);
    expect(lookupExpressions(snapshot, { query: 'HLA-B', mode: 'prefix' }).map((e) => e.text)).toEqual([
      'HLA-B',
      'HLA-B27',
    ]);

    expect(snapshot.libraryRevision).toBe(beforeRevision);
  });

  it('supports opt-in case-insensitive view mode without mutating stored case or collapsing concepts', () => {
    const snapshot = createLookupSnapshot();

    const matches = lookupExpressions(snapshot, {
      query: 'p53',
      mode: 'case-insensitive-view',
    });
    expect(matches.map((e) => e.text)).toEqual(['P53', 'p53']);
    expect(matches.map((e) => e.conceptId)).toEqual(['c-p53-prot', 'c-p53-gene']);

    // Turkish-aware opt-in view matches İstanbul from "istanbul" and ışık from "IŞIK" while keeping stored forms exact
    const trIst = lookupExpressions(snapshot, {
      query: 'istanbul',
      mode: 'case-insensitive-view',
      language: 'tr',
    });
    expect(trIst.map((e) => e.text)).toEqual(['İstanbul']);

    const trIsik = lookupExpressions(snapshot, {
      query: 'IŞIK',
      mode: 'case-insensitive-view',
      language: 'tr',
    });
    expect(trIsik.map((e) => e.text)).toEqual(['ışık']);

    // Canonical stored strings remain untouched
    expect(snapshot.expressions.find((e) => e.id === 'e-tr-ist')?.text).toBe('İstanbul');
    expect(snapshot.expressions.find((e) => e.id === 'e-p53-lo')?.text).toBe('p53');
  });

  it('surfaces distinct PD homonym sibling concepts for navigation without merging or mutating', () => {
    const snapshot = createLookupSnapshot();
    const pdExact = lookupExpressions(snapshot, { query: 'PD', mode: 'exact' });
    expect(pdExact.map((e) => e.conceptId)).toEqual(['c-pd-1', 'c-pd-2']);

    const siblingsOfPd1 = findHomonymSiblings(snapshot, 'c-pd-1');
    expect(siblingsOfPd1).toEqual([
      { sharedSurface: 'PD', conceptId: 'c-pd-2' },
    ]);
    expect(snapshot.libraryRevision).toBe(4);
  });

  it('hides expressions whose concept is archived or merged from active lookup', () => {
    const snapshot = createLookupSnapshot();
    snapshot.concepts.find((concept) => concept.id === 'c-pd-1')!.lifecycleStatus = 'archived';
    snapshot.concepts.find((concept) => concept.id === 'c-pd-2')!.lifecycleStatus = 'merged';

    expect(findExpressions(snapshot, 'PD')).toEqual([]);
    expect(lookupExpressions(snapshot, { query: 'PD', includeArchived: true }).map((e) => e.id)).toEqual([
      'e-pd-1', 'e-pd-2',
    ]);
  });

  it('matches İnsülin across tr, shared, and undetermined tags and equates NFC/NFD inputs in case-insensitive-view', () => {
    const now = '2026-11-27T00:00:00Z';
    const nfdStored = 'I\u0307nsu\u0308lin';
    const snapshot = snapshotFixture({
      libraryRevision: 5,
      concepts: ['c-ins-tr', 'c-ins-shared', 'c-ins-undet', 'c-ins-nfd', 'c-tr-isik'].map((id) =>
        conceptFixture(id, { revision: 1, createdAt: now }),
      ),
      expressions: [
        expressionFixture('e-ins-tr', 'c-ins-tr', 'İnsülin', {
          revision: 1,
          language: { kind: 'language', tag: 'tr' },
          createdAt: now,
        }),
        expressionFixture('e-ins-shared', 'c-ins-shared', 'İnsülin', {
          revision: 1,
          language: { kind: 'shared' },
          createdAt: now,
        }),
        expressionFixture('e-ins-undet', 'c-ins-undet', 'İnsülin', {
          revision: 1,
          language: { kind: 'undetermined' },
          createdAt: now,
        }),
        expressionFixture('e-ins-nfd', 'c-ins-nfd', nfdStored, {
          revision: 1,
          language: { kind: 'shared' },
          createdAt: now,
        }),
        expressionFixture('e-isik-tr', 'c-tr-isik', 'IŞIK', {
          revision: 1,
          language: { kind: 'language', tag: 'tr' },
          createdAt: now,
        }),
      ],
      assertions: [],
      provenance: [],
      documents: [],
      runs: [],
      batches: [],
      audit: [],
    });

    // Querying "ins" in case-insensitive-view matches İnsülin across tr, shared, undetermined, and NFD stored forms
    const insMatches = lookupExpressions(snapshot, {
      query: 'ins',
      mode: 'case-insensitive-view',
    });
    expect(insMatches.map((e) => e.id).sort()).toEqual([
      'e-ins-nfd',
      'e-ins-shared',
      'e-ins-tr',
      'e-ins-undet',
    ]);

    // NFD query I\u0307nsülin matches NFC and NFD stored expressions identically to NFC query İnsülin / insülin
    const nfdQueryMatches = lookupExpressions(snapshot, {
      query: 'I\u0307nsülin',
      mode: 'case-insensitive-view',
    });
    const nfcLowerMatches = lookupExpressions(snapshot, {
      query: 'insülin',
      mode: 'case-insensitive-view',
    });
    expect(nfdQueryMatches.map((e) => e.id)).toEqual(nfcLowerMatches.map((e) => e.id));
    expect(nfdQueryMatches).toHaveLength(4);

    // Exact/prefix/substring modes preserve strict raw UTF-16 literal identity without NFC rewriting
    const exactNfc = lookupExpressions(snapshot, {
      query: 'İnsülin',
      mode: 'exact',
    });
    expect(exactNfc.map((e) => e.id).sort()).toEqual([
      'e-ins-shared',
      'e-ins-tr',
      'e-ins-undet',
    ]);
    const exactNfdStored = lookupExpressions(snapshot, {
      query: nfdStored,
      mode: 'exact',
    });
    expect(exactNfdStored.map((e) => e.id)).toEqual(['e-ins-nfd']);
    expect(
      lookupExpressions(snapshot, { query: 'I\u0307nsülin', mode: 'exact' }),
    ).toEqual([]);
    expect(
      lookupExpressions(snapshot, { query: 'insülin', mode: 'exact' }),
    ).toEqual([]);

    // Turkish dotted/dotless contrast preserved in case-insensitive-view
    expect(
      lookupExpressions(snapshot, {
        query: 'ışık',
        mode: 'case-insensitive-view',
      }).map((e) => e.id),
    ).toEqual(['e-isik-tr']);
    expect(
      lookupExpressions(snapshot, {
        query: 'işik',
        mode: 'case-insensitive-view',
      }),
    ).toEqual([]);

    // Canonical stored strings remain untouched
    expect(snapshot.expressions.find((e) => e.id === 'e-ins-nfd')?.text).toBe(nfdStored);
    expect(snapshot.expressions.find((e) => e.id === 'e-ins-shared')?.text).toBe('İnsülin');
  });
});
