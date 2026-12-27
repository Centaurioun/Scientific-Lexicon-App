import { describe, expect, it } from 'vitest';
import {
  formatExport,
  selectExportProjection,
  selectExportRows,
  summarizeInactiveExportRecords,
  type ExportSelection,
} from '@/application/exchange';
import type { ExtractionRun } from '@/domain/extraction';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

describe('deterministic presentation exports (C1)', () => {
  const snapshot: LibrarySnapshot = {
    ...createEmptySnapshot(),
    libraryRevision: 3,
    concepts: [
      conceptFixture('c1', { createdAt: TS, updatedAt: TS }),
      conceptFixture('c2', { createdAt: TS, updatedAt: TS }),
      conceptFixture('c3', { createdAt: TS, updatedAt: TS }),
    ],
    expressions: [
      expressionFixture('e1', 'c1', '=1+1', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e2', 'c2', '2,4-dinitrophenol', { language: { kind: 'shared' }, createdAt: TS, updatedAt: TS }),
      expressionFixture('e3', 'c3', 'TNF-α | IL-1', { createdAt: TS, updatedAt: TS }),
    ],
    provenance: [
      provenanceFixture('p1', 'e1', { kind: 'manual', createdAt: TS }),
      provenanceFixture('p2', 'e2', { kind: 'manual', createdAt: TS }),
      provenanceFixture('p3', 'e3', { kind: 'manual', createdAt: TS }),
    ],
  };

  it('protects CSV against formula injection (including leading whitespace), quotes commas cleanly, escapes Markdown pipes, and never mutates stored forms', () => {
    const selection: ExportSelection = {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    };
    const rows = selectExportRows(snapshot, null, selection);
    const csv = formatExport(rows, 'csv');

    expect(csv).toContain("'=1+1");
    expect(csv).toContain('"2,4-dinitrophenol"');
    expect(csv).toContain('TNF-α | IL-1');
    // Stored canonical expression text untouched
    expect(snapshot.expressions[0].text).toBe('=1+1');

    // Also test leading-whitespace formula payload
    const wsCsv = formatExport(
      [{ id: 'r1', conceptId: null, text: '  +SUM(A1)', language: 'en', frequency: 1, state: 'new-candidate' }],
      'csv',
    );
    expect(wsCsv).toContain("'\x20\x20+SUM(A1)");

    const md = formatExport(rows, 'md');
    expect(md).toContain('TNF-α \\| IL-1');

    const jsonStr = formatExport(rows, 'json');
    const parsed = JSON.parse(jsonStr);
    expect(parsed.format).toBe('termforge-export');
    expect(parsed.version).toBe(1);
    expect(parsed.rows).toHaveLength(3);

    const txt = formatExport(rows, 'txt');
    expect(txt.split('\n')).toHaveLength(3);
  });

  it('never infers missing Turkish translations, orders frequency with null last, and handles current-run grouping, known filter, and unresolved conceptId null', () => {
    // Filtering concepts to Turkish when none exist yields 0 rows (no invented tr!)
    const trConcepts = selectExportRows(snapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'tr',
      includeKnown: true,
    });
    expect(trConcepts).toEqual([]);

    // Library frequency without retained runs is null (not 0)
    const libFreq = selectExportRows(snapshot, null, {
      scope: 'library-concepts',
      sort: 'frequency',
      language: 'all',
      includeKnown: true,
    });
    expect(libFreq.every((r) => r.frequency === null)).toBe(true);

    // Current run grouping + includeKnown filter + unresolved conceptId null
    const run: ExtractionRun = {
      id: 'run-1',
      text: 'TNF-α and TNF-α plus PD and newterm',
      algorithmVersion: 's1-grammar-1+s1-boundary-v1',
      libraryRevision: 3,
      occurrences: [
        {
          id: 'occ:0:5',
          start: 0,
          end: 5,
          surface: 'TNF-α',
          expressionIds: ['e3'],
          conceptIds: ['c3'],
          state: 'known-form',
          resolvedConceptId: 'c3',
        },
        {
          id: 'occ:10:15',
          start: 10,
          end: 15,
          surface: 'TNF-α',
          expressionIds: ['e3'],
          conceptIds: ['c3'],
          state: 'known-form',
          resolvedConceptId: 'c3',
        },
        {
          id: 'occ:21:23',
          start: 21,
          end: 23,
          surface: 'PD',
          expressionIds: [],
          conceptIds: ['c1', 'c2'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:28:35',
          start: 28,
          end: 35,
          surface: 'newterm',
          expressionIds: [],
          conceptIds: [],
          state: 'new-candidate',
          resolvedConceptId: null,
        },
      ],
    };

    const allRunRows = selectExportRows(snapshot, run, {
      scope: 'current-run',
      sort: 'frequency',
      language: 'all',
      includeKnown: true,
    });
    expect(allRunRows).toHaveLength(3);
    expect(allRunRows[0]).toMatchObject({ text: 'TNF-α', frequency: 2, conceptId: 'c3' });
    const pdRow = allRunRows.find((r) => r.text === 'PD');
    expect(pdRow?.conceptId).toBeNull();
    expect(pdRow?.frequency).toBe(1);

    const unknownOnly = selectExportRows(snapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: false,
    });
    expect(unknownOnly.map((r) => r.text)).toEqual(['PD', 'newterm']);
    expect(unknownOnly.every((r) => r.language === 'undetermined')).toBe(true);
  });

  it('resolves unknown, mixed-language, and unresolved current-run occurrences to undetermined while preserving common language for same-language matches', () => {
    const bilingualSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 4,
      concepts: [
        conceptFixture('c-tr', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-tr-2', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-en', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-tr', 'c-tr', 'periodontal bağ', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr-homonym-1', 'c-tr', 'kök', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr-homonym-2', 'c-tr-2', 'kök', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-en', 'c-en', 'periodontal ligament', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      provenance: [
        provenanceFixture('p-tr', 'e-tr', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-tr-h1', 'e-tr-homonym-1', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-tr-h2', 'e-tr-homonym-2', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-en', 'e-en', { kind: 'manual', createdAt: TS }),
      ],
    };

    const run: ExtractionRun = {
      id: 'run-tr-unknown',
      text: 'periodontal bağ, kök, yeni terim, çapraz aday ve eksik',
      algorithmVersion: 's1-grammar-1+s1-boundary-v1',
      libraryRevision: 4,
      occurrences: [
        {
          id: 'occ:0:15',
          start: 0,
          end: 15,
          surface: 'periodontal bağ',
          expressionIds: ['e-tr'],
          conceptIds: ['c-tr'],
          state: 'known-form',
          resolvedConceptId: 'c-tr',
        },
        {
          id: 'occ:17:20',
          start: 17,
          end: 20,
          surface: 'kök',
          expressionIds: ['e-tr-homonym-1', 'e-tr-homonym-2'],
          conceptIds: ['c-tr', 'c-tr-2'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:22:32',
          start: 22,
          end: 32,
          surface: 'yeni terim',
          expressionIds: [],
          conceptIds: [],
          state: 'new-candidate',
          resolvedConceptId: null,
        },
        {
          id: 'occ:34:45',
          start: 34,
          end: 45,
          surface: 'çapraz aday',
          expressionIds: ['e-tr', 'e-en'],
          conceptIds: ['c-tr', 'c-en'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:49:54',
          start: 49,
          end: 54,
          surface: 'eksik',
          expressionIds: ['e-tr', 'e-missing'],
          conceptIds: ['c-tr'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
      ],
    };

    const allRows = selectExportRows(bilingualSnapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    expect(allRows).toHaveLength(5);
    expect(allRows.find((r) => r.text === 'periodontal bağ')?.language).toBe('tr');
    expect(allRows.find((r) => r.text === 'kök')?.language).toBe('tr');
    expect(allRows.find((r) => r.text === 'yeni terim')?.language).toBe('undetermined');
    expect(allRows.find((r) => r.text === 'çapraz aday')?.language).toBe('undetermined');
    expect(allRows.find((r) => r.text === 'eksik')?.language).toBe('undetermined');

    // Unknown, mixed-language, and unresolved occurrences must not be mislabeled or included under language='en'
    const enRows = selectExportRows(bilingualSnapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'en',
      includeKnown: true,
    });
    expect(enRows).toEqual([]);

    // Multiple same-language Turkish matches are preserved under language='tr'
    const trRows = selectExportRows(bilingualSnapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'tr',
      includeKnown: true,
    });
    expect(trRows.map((r) => r.text)).toEqual(['kök', 'periodontal bağ']);
  });

  it('summarizes archived, merged, and deprecated records included in the current export preview', () => {
    const activeOnlySummary = summarizeInactiveExportRecords(snapshot, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    expect(activeOnlySummary).toEqual({
      inactiveRowCount: 0,
      inactiveConceptCount: 0,
      inactiveExpressionCount: 0,
    });

    const mixedSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 5,
      concepts: [
        conceptFixture('c-active', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived', { lifecycleStatus: 'archived', createdAt: TS, updatedAt: TS }),
        conceptFixture('c-merged', {
          lifecycleStatus: 'merged',
          mergedIntoConceptId: 'c-active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-active-en', 'c-active', 'osteoblast', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-deprecated-tr', 'c-active', 'eski terim', {
          language: { kind: 'language', tag: 'tr' },
          role: 'historical',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-archived-en', 'c-archived', 'retired term', {
          language: { kind: 'language', tag: 'en' },
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-merged-en', 'c-merged', 'merged synonym', {
          language: { kind: 'language', tag: 'en' },
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      provenance: [
        provenanceFixture('p1', 'e-active-en', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p2', 'e-deprecated-tr', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p3', 'e-archived-en', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p4', 'e-merged-en', { kind: 'manual', createdAt: TS }),
      ],
    };

    expect(
      summarizeInactiveExportRecords(mixedSnapshot, null, {
        scope: 'library-expressions',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }),
    ).toEqual({
      inactiveRowCount: 3,
      inactiveConceptCount: 2,
      inactiveExpressionCount: 3,
    });

    // Filtering to Turkish only includes the deprecated Turkish expression
    expect(
      summarizeInactiveExportRecords(mixedSnapshot, null, {
        scope: 'library-expressions',
        sort: 'alphabetical',
        language: 'tr',
        includeKnown: true,
      }),
    ).toEqual({
      inactiveRowCount: 1,
      inactiveConceptCount: 0,
      inactiveExpressionCount: 1,
    });

    // Concept scope includes archived and merged concepts
    expect(
      summarizeInactiveExportRecords(mixedSnapshot, null, {
        scope: 'library-concepts',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }),
    ).toEqual({
      inactiveRowCount: 2,
      inactiveConceptCount: 2,
      inactiveExpressionCount: 2,
    });

    // Current-run scope respects includeKnown filter
    const runWithInactive: ExtractionRun = {
      id: 'run-inactive',
      text: 'retired term',
      algorithmVersion: 's1-grammar-1+s1-boundary-v1',
      libraryRevision: 5,
      occurrences: [
        {
          id: 'occ:0:12',
          start: 0,
          end: 12,
          surface: 'retired term',
          expressionIds: ['e-archived-en'],
          conceptIds: ['c-archived'],
          state: 'known-form',
          resolvedConceptId: 'c-archived',
        },
      ],
    };

    const currentRunSelection: ExportSelection = {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    };
    const currentRunProjection = selectExportProjection(
      mixedSnapshot,
      runWithInactive,
      currentRunSelection,
    );
    expect(currentRunProjection.rows).toEqual(
      selectExportRows(mixedSnapshot, runWithInactive, currentRunSelection),
    );
    expect(currentRunProjection.inactiveSummary).toEqual({
      inactiveRowCount: 1,
      inactiveConceptCount: 1,
      inactiveExpressionCount: 1,
    });
    expect(
      summarizeInactiveExportRecords(mixedSnapshot, runWithInactive, currentRunSelection),
    ).toEqual(currentRunProjection.inactiveSummary);

    expect(
      summarizeInactiveExportRecords(mixedSnapshot, runWithInactive, {
        scope: 'current-run',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: false,
      }),
    ).toEqual({
      inactiveRowCount: 0,
      inactiveConceptCount: 0,
      inactiveExpressionCount: 0,
    });
  });
});
