import { describe, expect, it } from 'vitest';
import {
  formatExport,
  PRESENTATION_EXPORT_FORMAT,
  PRESENTATION_EXPORT_VERSION,
  selectExportRows,
  summarizeExportProjection,
  type ExportSelection,
} from '@/application/exchange';
import { digest, evaluateChangeOnSnapshot, parseChangePayload } from '@/domain/changes';
import type { ExtractionRun } from '@/domain/extraction';
import { createAssertionRecord, createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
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
  });

  it('excludes archived, merged, and deprecated records by default and exposes lifecycleStatus and role when includeInactive is enabled', () => {
    const lifecycleSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 4,
      concepts: [
        conceptFixture('c-active', { lifecycleStatus: 'active', createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived', { lifecycleStatus: 'archived', createdAt: TS, updatedAt: TS }),
        conceptFixture('c-merged', {
          lifecycleStatus: 'merged',
          mergedIntoConceptId: 'c-active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-active-pref', 'c-active', 'oxidative stress', {
          role: 'preferred',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-active-alt', 'c-active', 'OS', {
          role: 'abbreviation',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-deprecated', 'c-active', '=legacy_stress', {
          role: 'historical',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-archived', 'c-archived', 'retired term', {
          role: 'preferred',
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-merged-legacy', 'c-merged', 'merged legacy term', {
          role: 'alternative',
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    // Default (includeInactive omitted / false) exports only active concepts and active expressions
    const defaultConcepts = selectExportRows(lifecycleSnapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    expect(defaultConcepts).toHaveLength(1);
    expect(defaultConcepts[0]).toMatchObject({
      id: 'c-active',
      text: 'oxidative stress',
      role: 'preferred',
      lifecycleStatus: 'active',
    });

    const defaultExpressions = selectExportRows(lifecycleSnapshot, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
      includeInactive: false,
    });
    expect(defaultExpressions.map((r) => r.id)).toEqual(['e-active-alt', 'e-active-pref']);
    expect(defaultExpressions.every((r) => r.lifecycleStatus === 'active')).toBe(true);
    expect(defaultExpressions[0].role).toBe('abbreviation');

    // Opt-in includeInactive: true includes retired history with explicit lifecycleStatus and role
    const allConcepts = selectExportRows(lifecycleSnapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
      includeInactive: true,
    });
    expect(allConcepts.map((r) => ({ id: r.id, lifecycleStatus: r.lifecycleStatus, role: r.role }))).toEqual([
      { id: 'c-merged', lifecycleStatus: 'merged', role: 'alternative' },
      { id: 'c-active', lifecycleStatus: 'active', role: 'preferred' },
      { id: 'c-archived', lifecycleStatus: 'archived', role: 'preferred' },
    ]);

    const allExpressions = selectExportRows(lifecycleSnapshot, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
      includeInactive: true,
    });
    expect(allExpressions).toHaveLength(5);
    expect(allExpressions.find((r) => r.id === 'e-deprecated')).toMatchObject({
      lifecycleStatus: 'deprecated',
      role: 'historical',
    });
    expect(allExpressions.find((r) => r.id === 'e-archived')).toMatchObject({
      lifecycleStatus: 'archived',
      role: 'preferred',
    });

    // Verify CSV formula neutralization and metadata columns remain intact
    const csv = formatExport(allExpressions, 'csv');
    expect(csv.split('\r\n')[0]).toBe('id,conceptId,text,language,frequency,state,role,lifecycleStatus');
    expect(csv).toContain("'=legacy_stress");
    expect(csv).toContain(',historical,deprecated');
    expect(csv).toContain(',preferred,archived');

    const md = formatExport(allExpressions, 'md');
    expect(md.split('\n')[0]).toBe(
      '| ID | Concept ID | Text | Language | Frequency | State | Role | Lifecycle Status |',
    );
    expect(md).toContain('| historical | deprecated |');

    const txt = formatExport(allExpressions, 'txt');
    expect(txt).toContain('\thistorical\tdeprecated');

    const parsedJson = JSON.parse(formatExport(allExpressions, 'json'));
    expect(parsedJson.version).toBe(1);
    expect(parsedJson.rows.find((r: { id: string }) => r.id === 'e-deprecated')).toMatchObject({
      role: 'historical',
      lifecycleStatus: 'deprecated',
    });
  });

  it('resolves current-run occurrence language truthfully without fabricating English for unknown or conflicting candidates', () => {
    const bilingualSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 5,
      concepts: [
        conceptFixture('c-tr-1', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-tr-2', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-en-1', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-tr-1', 'c-tr-1', 'kök hücre', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr-2', 'c-tr-2', 'kök', {
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr-3', 'c-tr-1', 'kök', {
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-en-1', 'c-en-1', 'bar', {
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr-4', 'c-tr-2', 'bar', {
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const run: ExtractionRun = {
      id: 'run-tr',
      text: 'kök hücre ve kök ve bar ile yeni terim',
      algorithmVersion: 's1-grammar-1+s1-boundary-v1',
      libraryRevision: 5,
      occurrences: [
        {
          id: 'occ:0:9',
          start: 0,
          end: 9,
          surface: 'kök hücre',
          expressionIds: ['e-tr-1'],
          conceptIds: ['c-tr-1'],
          state: 'known-form',
          resolvedConceptId: 'c-tr-1',
        },
        {
          id: 'occ:13:16',
          start: 13,
          end: 16,
          surface: 'kök',
          expressionIds: ['e-tr-2', 'e-tr-3'],
          conceptIds: ['c-tr-2', 'c-tr-1'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:20:23',
          start: 20,
          end: 23,
          surface: 'bar',
          expressionIds: ['e-en-1', 'e-tr-4'],
          conceptIds: ['c-en-1', 'c-tr-2'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:28:38',
          start: 28,
          end: 38,
          surface: 'yeni terim',
          expressionIds: [],
          conceptIds: [],
          state: 'new-candidate',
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
    expect(allRows).toHaveLength(4);
    expect(allRows.find((r) => r.text === 'kök hücre')).toMatchObject({
      language: 'tr',
      role: 'preferred',
      lifecycleStatus: 'active',
    });
    // Multi-expression homonym sharing 'tr' resolves to 'tr'
    expect(allRows.find((r) => r.text === 'kök')?.language).toBe('tr');
    // Multi-expression homonym with conflicting languages ('en' + 'tr') resolves to 'undetermined'
    expect(allRows.find((r) => r.text === 'bar')?.language).toBe('undetermined');
    // Unknown candidate resolves to 'undetermined', never fabricated 'en'
    expect(allRows.find((r) => r.text === 'yeni terim')?.language).toBe('undetermined');

    // English filter MUST NOT include unknown Turkish candidate or cross-language homonym
    const enRows = selectExportRows(bilingualSnapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'en',
      includeKnown: true,
    });
    expect(enRows).toEqual([]);

    // Turkish filter includes single-tr and common-tr homonym occurrences
    const trRows = selectExportRows(bilingualSnapshot, run, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'tr',
      includeKnown: true,
    });
    expect(trRows.map((r) => r.text)).toEqual(['kök', 'kök hücre']);
    expect(trRows.find((r) => r.text === 'kök')).toMatchObject({
      language: 'tr',
      lifecycleStatus: 'active',
      role: 'alternative',
    });
  });

  it('projects merged concepts with zero remaining expressions after mergeConcepts when includeInactive is enabled without inventing language translations', async () => {
    const initial: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-target', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-source-unlabeled', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-source-labeled', {
          labels: [{ language: { kind: 'language', tag: 'tr' }, text: 'eski kavram' }],
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-target', 'c-target', 'target term', {
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-src-1', 'c-source-unlabeled', 'legacy alias', {
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-src-2', 'c-source-labeled', 'eski ifade', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const payload = parseChangePayload({
      schemaVersion: 2,
      batchId: 'batch-merge-export-test',
      libraryGeneration: initial.libraryGeneration,
      baseLibraryRevision: initial.libraryRevision,
      ops: [
        {
          kind: 'mergeConcepts',
          opId: 'op-merge-1',
          sourceConceptId: 'c-source-unlabeled',
          expectedSourceRevision: 0,
          targetConceptId: 'c-target',
          expectedTargetRevision: 0,
          duplicateStrategy: 'keep-distinct',
          acknowledgeProtectedImpact: false,
        },
        {
          kind: 'mergeConcepts',
          opId: 'op-merge-2',
          sourceConceptId: 'c-source-labeled',
          expectedSourceRevision: 0,
          targetConceptId: 'c-target',
          expectedTargetRevision: 1,
          duplicateStrategy: 'keep-distinct',
          acknowledgeProtectedImpact: false,
        },
      ],
    });
    const mergeOutcome = evaluateChangeOnSnapshot(initial, payload, {
      batchId: payload.batchId,
      libraryGeneration: payload.libraryGeneration,
      digest: await digest(payload),
      actor: 'local-user',
      approvedAt: TS,
    });
    expect(mergeOutcome.kind).toBe('apply');
    if (mergeOutcome.kind !== 'apply') return;
    const mergedSnapshot = mergeOutcome.nextSnapshot;

    // Confirm real mergeConcepts moved all expressions off merged source concepts
    expect(
      mergedSnapshot.expressions.filter((e) => e.conceptId === 'c-source-unlabeled'),
    ).toHaveLength(0);
    expect(
      mergedSnapshot.expressions.filter((e) => e.conceptId === 'c-source-labeled'),
    ).toHaveLength(0);

    // Default active-only export excludes both merged concepts
    const activeOnly = selectExportRows(mergedSnapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    expect(activeOnly.map((r) => r.id)).toEqual(['c-target']);
    expect(summarizeExportProjection(activeOnly).inactiveRowCount).toBe(0);

    // Opt-in includeInactive: true under language='all' projects BOTH merged concepts
    const allWithInactive = selectExportRows(mergedSnapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
      includeInactive: true,
    });
    expect(allWithInactive.find((r) => r.id === 'c-source-unlabeled')).toMatchObject({
      conceptId: 'c-source-unlabeled',
      text: 'c-source-unlabeled -> c-target',
      language: 'undetermined',
      lifecycleStatus: 'merged',
      role: null,
      state: 'unasserted',
    });
    expect(allWithInactive.find((r) => r.id === 'c-source-labeled')).toMatchObject({
      conceptId: 'c-source-labeled',
      text: 'eski kavram',
      language: 'tr',
      lifecycleStatus: 'merged',
      role: null,
      state: 'unasserted',
    });
    expect(summarizeExportProjection(allWithInactive)).toMatchObject({
      totalRows: 3,
      inactiveRowCount: 2,
      mergedCount: 2,
      archivedCount: 0,
      deprecatedCount: 0,
    });

    // Under language='tr', labeled Turkish merged concept appears, unlabeled one is NOT fabricated
    // ('eski ifade' on c-target sorts before 'eski kavram' on c-source-labeled)
    const trWithInactive = selectExportRows(mergedSnapshot, null, {
      scope: 'library-concepts',
      sort: 'alphabetical',
      language: 'tr',
      includeKnown: true,
      includeInactive: true,
    });
    expect(trWithInactive.map((r) => r.id)).toEqual(['c-target', 'c-source-labeled']);
  });

  it('handles historical run vs current snapshot parent/child lifecycle, regional tags, missing IDs, multi-match conflicts, and protection index equivalence', () => {
    const edgeSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 7,
      concepts: [
        conceptFixture('c-active', { lifecycleStatus: 'active', createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived', { lifecycleStatus: 'archived', createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-active-under-archived', 'c-archived', 'stale active child', {
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-en-us-1', 'c-active', 'tumor', {
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-en-us-2', 'c-active', 'tumor', {
          language: { kind: 'language', tag: 'en-US' },
          role: 'alternative',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-en-gb', 'c-active', 'tumour', {
          language: { kind: 'language', tag: 'en-GB' },
          role: 'orthographic',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-tr', 'c-active', 'tümör', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      assertions: [
        // Active matching text assertion -> protected
        createAssertionRecord({
          id: 'a-active',
          expressionId: 'e-en-us-1',
          value: 'tumor',
          recordRevision: 0,
          assertedAt: TS,
          status: 'active',
        }),
        // Revoked assertion -> NOT protected
        createAssertionRecord({
          id: 'a-revoked',
          expressionId: 'e-tr',
          value: 'tümör',
          recordRevision: 0,
          assertedAt: TS,
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Re-review needed',
        }),
        // Active assertion with stale/mismatched text -> NOT protected
        createAssertionRecord({
          id: 'a-stale-val',
          expressionId: 'e-en-us-2',
          value: 'different spelling',
          recordRevision: 0,
          assertedAt: TS,
          status: 'active',
        }),
      ],
    };

    // 1. Protection index equivalence in library-expressions
    const activeExprs = selectExportRows(edgeSnapshot, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    expect(activeExprs.find((r) => r.id === 'e-en-us-1')?.state).toBe('user-confirmed');
    expect(activeExprs.find((r) => r.id === 'e-tr')?.state).toBe('unasserted');
    expect(activeExprs.find((r) => r.id === 'e-en-us-2')?.state).toBe('unasserted');
    // Active child under archived parent is excluded by default
    expect(activeExprs.find((r) => r.id === 'e-active-under-archived')).toBeUndefined();
    // Projection summary has 0 inactive rows -> no false warning
    expect(summarizeExportProjection(activeExprs).inactiveRowCount).toBe(0);

    // Language filter excluding all inactive rows yields inactiveRowCount === 0 even when includeInactive: true
    const trIncludeInactive = selectExportRows(edgeSnapshot, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'tr',
      includeKnown: true,
      includeInactive: true,
    });
    expect(summarizeExportProjection(trIncludeInactive).inactiveRowCount).toBe(0);

    // 2. Historical current-run occurrences against updated snapshot
    const historicalRun: ExtractionRun = {
      id: 'run-hist',
      text: 'stale active child tumor tumour-variant missing-one partial-missing cross-regional',
      algorithmVersion: 's1-grammar-1+s1-boundary-v1',
      libraryRevision: 2,
      occurrences: [
        {
          id: 'occ:parent-archived',
          start: 0,
          end: 18,
          surface: 'stale active child',
          expressionIds: ['e-active-under-archived'],
          conceptIds: ['c-archived'],
          state: 'known-form',
          resolvedConceptId: 'c-archived',
        },
        {
          id: 'occ:same-regional',
          start: 19,
          end: 24,
          surface: 'tumor',
          expressionIds: ['e-en-us-1', 'e-en-us-2'],
          conceptIds: ['c-active'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:mixed-regional-and-lifecycle',
          start: 25,
          end: 39,
          surface: 'tumour-variant',
          expressionIds: ['e-en-us-1', 'e-en-gb'],
          conceptIds: ['c-active'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:single-missing',
          start: 40,
          end: 51,
          surface: 'missing-one',
          expressionIds: ['e-does-not-exist'],
          conceptIds: ['c-deleted'],
          state: 'known-form',
          resolvedConceptId: 'c-deleted',
        },
        {
          id: 'occ:partial-missing',
          start: 52,
          end: 67,
          surface: 'partial-missing',
          expressionIds: ['e-tr', 'e-does-not-exist'],
          conceptIds: ['c-active', 'c-deleted'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
        {
          id: 'occ:cross-regional-tr',
          start: 68,
          end: 82,
          surface: 'cross-regional',
          expressionIds: ['e-en-us-1', 'e-tr'],
          conceptIds: ['c-active'],
          state: 'ambiguous',
          resolvedConceptId: null,
        },
      ],
    };

    const runRows = selectExportRows(edgeSnapshot, historicalRun, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });

    // Single-expression occurrence under archived parent inherits parent 'archived' lifecycle
    expect(runRows.find((r) => r.text === 'stale active child')).toMatchObject({
      language: 'en',
      lifecycleStatus: 'archived',
      role: 'preferred',
    });
    // Same regional tag (en-US + en-US) preserves 'en-US'; both active -> 'active'; differing roles -> null
    expect(runRows.find((r) => r.text === 'tumor')).toMatchObject({
      language: 'en-US',
      lifecycleStatus: 'active',
      role: null,
    });
    // Mixed English regional tags (en-US + en-GB) collapse to 'en'; mixed lifecycle (active + deprecated) -> null
    expect(runRows.find((r) => r.text === 'tumour-variant')).toMatchObject({
      language: 'en',
      lifecycleStatus: null,
      role: null,
    });
    // Missing expression IDs resolve truthfully to 'undetermined' and null metadata
    expect(runRows.find((r) => r.text === 'missing-one')).toMatchObject({
      language: 'undetermined',
      lifecycleStatus: null,
      role: null,
    });
    expect(runRows.find((r) => r.text === 'partial-missing')).toMatchObject({
      language: 'undetermined',
      lifecycleStatus: null,
      role: null,
    });
    // Cross-language en-US + tr -> 'undetermined'
    expect(runRows.find((r) => r.text === 'cross-regional')).toMatchObject({
      language: 'undetermined',
      lifecycleStatus: 'active',
      role: 'preferred',
    });

    // Projection summary catches the archived parent row in current-run
    expect(summarizeExportProjection(runRows)).toMatchObject({
      totalRows: 6,
      inactiveRowCount: 1,
      archivedCount: 1,
    });

    // English filter includes en-US, en-US+en-GB ('en'), and archived-parent 'en', excludes missing & cross-language
    const enRunRows = selectExportRows(edgeSnapshot, historicalRun, {
      scope: 'current-run',
      sort: 'alphabetical',
      language: 'en',
      includeKnown: true,
    });
    expect(enRunRows.map((r) => r.text)).toEqual(['stale active child', 'tumor', 'tumour-variant']);

    // Verify exported format/version constants match JSON envelope
    const jsonPayload = JSON.parse(formatExport(runRows, 'json'));
    expect(jsonPayload.format).toBe(PRESENTATION_EXPORT_FORMAT);
    expect(jsonPayload.version).toBe(PRESENTATION_EXPORT_VERSION);
  });
});
