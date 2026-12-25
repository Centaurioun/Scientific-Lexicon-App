import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { reconcileExtractionRunAfterOwnCommit } from '@/application/curation-cart';
import { analyzeEnglishAdvisoryInflections } from '@/application/english-advisory-morphology';
import { analyzeText } from '@/application/extraction';
import { runTerminologyQaCheck } from '@/application/writing-qa-terminology';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { makeOccurrenceId, type ExtractionRun } from '@/domain/extraction';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-01T00:00:00.000Z';

describe('B1-06: English Advisory Inflection and Case Recognition', () => {
  it('recognizes regular English plurals (-s, -es, -ies -> -y) and sentence-initial capitalization while preserving p53/P53 and CD4+/CD4++ distinction', () => {
    const devHyps = analyzeEnglishAdvisoryInflections({
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      text: BLOCK01_SYNTHETIC_DEV_PARTITION.englishText,
    });

    const devSurfaces = devHyps.hypotheses.map((h) => h.surface);
    expect(devSurfaces).toContain('Stem cells');
    expect(devSurfaces).toContain('periodontal ligaments');
    expect(devSurfaces).toContain('cytokine storms');

    // Exact case-distinct scientific symbols p53 and P53 must NEVER be folded or treated as inflections
    expect(devSurfaces).not.toContain('p53');
    expect(devSurfaces).not.toContain('P53');

    const evalHyps = analyzeEnglishAdvisoryInflections({
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      text: BLOCK01_SYNTHETIC_EVAL_PARTITION.englishText,
    });
    const evalSurfaces = evalHyps.hypotheses.map((h) => h.surface);
    expect(evalSurfaces).toContain('Cell cultures');
    expect(evalSurfaces).toContain('flow cytometries');
    expect(evalSurfaces).not.toContain('CD4+');
    expect(evalSurfaces).not.toContain('CD4++');
  });

  it('recognizes English inflected and sentence-initial forms as possible-new-form in /extraction only when enableEnglishAdvisoryMorphology is enabled', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();
    const snapshot = BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot;
    const text = BLOCK01_SYNTHETIC_DEV_PARTITION.englishText;

    // Default: exact-only (Stem cells, periodontal ligaments, cytokine storms are not linked to known concepts)
    const defaultRun = await analyzeText(text, snapshot, nlp, matcher, {
      grammarMode: 's2-grammar-2',
    });
    const defaultPossible = defaultRun.occurrences.filter((o) => o.state === 'possible-new-form');
    expect(defaultPossible.map((o) => o.surface)).not.toContain('periodontal ligaments');

    // Opt-in advisory English morphology enabled:
    const optInRun = await analyzeText(text, snapshot, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });
    const optInPossible = optInRun.occurrences.filter((o) => o.state === 'possible-new-form');
    const optInSurfaces = optInPossible.map((o) => o.surface);
    expect(optInSurfaces).toContain('Stem cells');
    expect(optInSurfaces).toContain('periodontal ligaments');
    expect(optInSurfaces).toContain('cytokine storms');

    const plOcc = optInPossible.find((o) => o.surface === 'periodontal ligaments');
    expect(plOcc?.conceptIds).toEqual(['dev-c-bag']);
    expect(plOcc?.resolvedConceptId).toBe('dev-c-bag');

    // Exact p53 and P53 remain distinct known-form occurrences
    const p53Occ = optInRun.occurrences.find((o) => o.surface === 'p53');
    const P53Occ = optInRun.occurrences.find((o) => o.surface === 'P53');
    expect(p53Occ?.state).toBe('known-form');
    expect(p53Occ?.resolvedConceptId).toBe('dev-c-p53-gene');
    expect(P53Occ?.state).toBe('known-form');
    expect(P53Occ?.resolvedConceptId).toBe('dev-c-P53-prot');
  });

  it('preserves homonym ambiguity on inflected English surfaces and integrates with Writing QA terminology when enabled', async () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-cell-bio', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-battery', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-cell-1', 'c-cell-bio', 'cell', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-cell-2', 'c-cell-battery', 'cell', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-lig', 'c-ligament', 'periodontal ligament', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const text = 'Cells and periodontal ligaments were observed.';
    const qaOut = await runTerminologyQaCheck({
      snapshot,
      text,
      format: 'txt',
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      maxFindings: 100,
      enableEnglishAdvisoryMorphology: true,
    });

    // 'Cells' is ambiguous across c-cell-bio and c-cell-battery
    const cellEntry = qaOut.scopedGlossary.find((g) => g.conceptId === 'c-cell-bio');
    expect(cellEntry?.ambiguous).toBe(true);

    // 'periodontal ligaments' is recognized under c-ligament in scopedGlossary
    const ligEntry = qaOut.scopedGlossary.find((g) => g.conceptId === 'c-ligament');
    expect(ligEntry).toBeDefined();
    expect(ligEntry?.observedSurfaces).toContain('periodontal ligaments');
  });
});

describe('Post-commit reconciliation with English advisory morphology', () => {
  it('preserves active possible-new-form and ambiguous advisory occurrences and valid session resolution after committing another term', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();
    const initialSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-cell-bio', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-battery', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-cell-1', 'c-cell-bio', 'cell', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-cell-2', 'c-cell-battery', 'cell', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-lig', 'c-ligament', 'periodontal ligament', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const text = 'Cells and periodontal ligaments express cytokine.';
    const run = await analyzeText(text, initialSnapshot, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });
    expect(run.algorithmVersion).toContain('+en-morph-v1');

    const cellsOcc = run.occurrences.find((o) => o.surface === 'Cells');
    const ligOcc = run.occurrences.find((o) => o.surface === 'periodontal ligaments');
    expect(cellsOcc?.state).toBe('ambiguous');
    expect(ligOcc?.state).toBe('possible-new-form');

    // Commit an unrelated new term ('cytokine') into nextSnapshot
    const nextSnapshot: LibrarySnapshot = {
      ...initialSnapshot,
      libraryRevision: 2,
      concepts: [
        ...initialSnapshot.concepts,
        conceptFixture('c-cytokine', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...initialSnapshot.expressions,
        expressionFixture('e-cytokine', 'c-cytokine', 'cytokine', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const sessionResolvedMap = new Map<string, string>([
      [cellsOcc!.id, 'c-cell-bio'],
    ]);

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher,
      sessionResolvedMap,
    });

    const reconciledLig = reconciled.occurrences.find((o) => o.surface === 'periodontal ligaments');
    expect(reconciledLig).toMatchObject({
      state: 'possible-new-form',
      expressionIds: ['e-lig'],
      conceptIds: ['c-ligament'],
      resolvedConceptId: 'c-ligament',
    });

    const reconciledCells = reconciled.occurrences.find((o) => o.surface === 'Cells');
    expect(reconciledCells).toMatchObject({
      state: 'ambiguous',
      expressionIds: expect.arrayContaining(['e-cell-1', 'e-cell-2']),
      conceptIds: expect.arrayContaining(['c-cell-bio', 'c-cell-battery']),
      resolvedConceptId: 'c-cell-bio',
    });

    const reconciledCytokine = reconciled.occurrences.find((o) => o.surface === 'cytokine');
    expect(reconciledCytokine).toMatchObject({
      state: 'known-form',
      expressionIds: ['e-cytokine'],
      conceptIds: ['c-cytokine'],
      resolvedConceptId: 'c-cytokine',
    });
  });

  it('prunes archived targets from ambiguous advisory occurrences and updates state to possible-new-form when one active concept remains', async () => {
    const matcher = new RevisionCachedRegisteredMatcher();
    const text = 'Cells and periodontal ligaments were observed.';
    const cellsStart = 0;
    const cellsEnd = 5;
    const ligStart = 10;
    const ligEnd = 31;

    const run: ExtractionRun = {
      id: 'run-advisory-prune',
      text,
      algorithmVersion: 's2-grammar-2+boundary-v1+en-morph-v1',
      libraryGeneration: 'gen-1',
      libraryRevision: 1,
      occurrences: [
        {
          id: makeOccurrenceId(cellsStart, cellsEnd),
          start: cellsStart,
          end: cellsEnd,
          surface: 'Cells',
          expressionIds: ['e-cell-1', 'e-cell-2'],
          conceptIds: ['c-cell-bio', 'c-cell-battery'],
          state: 'ambiguous',
          resolvedConceptId: 'c-cell-battery',
        },
        {
          id: makeOccurrenceId(ligStart, ligEnd),
          start: ligStart,
          end: ligEnd,
          surface: 'periodontal ligaments',
          expressionIds: ['e-lig'],
          conceptIds: ['c-ligament'],
          state: 'possible-new-form',
          resolvedConceptId: 'c-ligament',
        },
      ],
    };

    // Archive e-cell-2 (even though c-cell-battery still has an unrelated active expression e-cell-2-other)
    // and archive c-ligament completely
    const nextSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryGeneration: 'gen-1',
      libraryRevision: 2,
      concepts: [
        conceptFixture('c-cell-bio', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-battery', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-ligament', { lifecycleStatus: 'archived', createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-cell-1', 'c-cell-bio', 'cell', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-cell-2', 'c-cell-battery', 'cell', { lifecycleStatus: 'archived', createdAt: TS, updatedAt: TS }),
        expressionFixture('e-cell-2-other', 'c-cell-battery', 'battery unit', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-lig', 'c-ligament', 'periodontal ligament', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher,
      sessionResolvedMap: new Map([[makeOccurrenceId(cellsStart, cellsEnd), 'c-cell-battery']]),
    });

    // 'Cells' dropped from 2 active concepts to 1 -> becomes possible-new-form with c-cell-bio
    const reconciledCells = reconciled.occurrences.find((o) => o.surface === 'Cells');
    expect(reconciledCells).toMatchObject({
      state: 'possible-new-form',
      expressionIds: ['e-cell-1'],
      conceptIds: ['c-cell-bio'],
      resolvedConceptId: 'c-cell-bio',
    });

    // 'periodontal ligaments' had its parent concept archived -> downgrades cleanly to new-candidate
    const reconciledLig = reconciled.occurrences.find((o) => o.surface === 'periodontal ligaments');
    expect(reconciledLig).toMatchObject({
      state: 'new-candidate',
      expressionIds: [],
      conceptIds: [],
      resolvedConceptId: null,
    });
  });

  it('keeps opt-out behavior unchanged when advisory morphology is disabled or explicitly false', async () => {
    const matcher = new RevisionCachedRegisteredMatcher();
    const text = 'periodontal ligaments';
    const baseSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryGeneration: 'gen-1',
      libraryRevision: 2,
      concepts: [conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS })],
      expressions: [expressionFixture('e-lig', 'c-ligament', 'periodontal ligament', { createdAt: TS, updatedAt: TS })],
    };

    // Case 1: algorithmVersion lacks +en-morph-v1
    const nonMorphRun: ExtractionRun = {
      id: 'run-no-morph',
      text,
      algorithmVersion: 's2-grammar-2+boundary-v1',
      libraryGeneration: 'gen-1',
      libraryRevision: 1,
      occurrences: [
        {
          id: makeOccurrenceId(0, text.length),
          start: 0,
          end: text.length,
          surface: text,
          expressionIds: ['e-lig'],
          conceptIds: ['c-ligament'],
          state: 'possible-new-form',
          resolvedConceptId: 'c-ligament',
        },
      ],
    };

    const reconciledDefault = await reconcileExtractionRunAfterOwnCommit({
      run: nonMorphRun,
      nextSnapshot: baseSnapshot,
      matcher,
    });
    expect(reconciledDefault.occurrences[0]).toMatchObject({
      state: 'new-candidate',
      expressionIds: [],
      conceptIds: [],
      resolvedConceptId: null,
    });

    // Case 2: explicit enableEnglishAdvisoryMorphology: false overrides +en-morph-v1
    const morphRun: ExtractionRun = {
      ...nonMorphRun,
      id: 'run-morph-opt-out',
      algorithmVersion: 's2-grammar-2+boundary-v1+en-morph-v1',
    };
    const reconciledOptOut = await reconcileExtractionRunAfterOwnCommit({
      run: morphRun,
      nextSnapshot: baseSnapshot,
      matcher,
      enableEnglishAdvisoryMorphology: false,
    });
    expect(reconciledOptOut.occurrences[0]).toMatchObject({
      state: 'new-candidate',
      expressionIds: [],
      conceptIds: [],
      resolvedConceptId: null,
    });
  });

  it('upgrades a previously advisory occurrence to known-form when its exact surface is committed', async () => {
    const matcher = new RevisionCachedRegisteredMatcher();
    const text = 'periodontal ligaments';
    const run: ExtractionRun = {
      id: 'run-advisory-upgrade',
      text,
      algorithmVersion: 's2-grammar-2+boundary-v1+en-morph-v1',
      libraryGeneration: 'gen-1',
      libraryRevision: 1,
      occurrences: [
        {
          id: makeOccurrenceId(0, text.length),
          start: 0,
          end: text.length,
          surface: text,
          expressionIds: ['e-lig'],
          conceptIds: ['c-ligament'],
          state: 'possible-new-form',
          resolvedConceptId: 'c-ligament',
        },
      ],
    };

    const nextSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryGeneration: 'gen-1',
      libraryRevision: 2,
      concepts: [conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS })],
      expressions: [
        expressionFixture('e-lig', 'c-ligament', 'periodontal ligament', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-lig-plural', 'c-ligament', 'periodontal ligaments', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher,
    });
    expect(reconciled.occurrences[0]).toMatchObject({
      state: 'known-form',
      expressionIds: ['e-lig-plural'],
      conceptIds: ['c-ligament'],
      resolvedConceptId: 'c-ligament',
    });
  });
});
