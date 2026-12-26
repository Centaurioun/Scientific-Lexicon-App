import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { reconcileExtractionRunAfterOwnCommit } from '@/application/curation-cart';
import { ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION } from '@/application/english-advisory-morphology';
import { analyzeText } from '@/application/extraction';
import { analyzeTextInBoundedBlocks } from '@/application/extraction-chunked';
import { parseDocumentText } from '@/application/document-input';
import type { NlpEngine, Token } from '@/domain/extraction';
import { DEFAULT_PROCESSING_LIMITS } from '@/domain/processing-limits';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-01T00:00:00.000Z';

const fastSyntheticNlp: NlpEngine = {
  async analyze(text: string): Promise<Token[]> {
    const tokens: Token[] = [];
    const re = /[A-Za-z0-9α-ωΑ-Ω+-]+/g;
    let sentenceId = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const surface = m[0];
      const lower = surface.toLowerCase();
      const start = m.index;
      const end = start + surface.length;
      const pos: Token['pos'] =
        lower === 'showed' || lower === 'measured' || lower === 'observed'
          ? 'VERB'
          : lower === 'in' || lower === 'during' || lower === 'with' || lower === 'from'
            ? 'ADP'
            : lower === 'and' || lower === 'the' || lower === 'that' || lower === 'were'
              ? 'OTHER'
              : lower === 'clinical'
                ? 'ADJ'
                : 'NOUN';
      tokens.push({
        start,
        end,
        surface,
        pos,
        sentenceId,
      });
      if (text[end] === '.') {
        sentenceId += 1;
      }
    }
    return tokens;
  },
};

describe('reconcileExtractionRunAfterOwnCommit — English advisory morphology', () => {
  it('preserves existing possible-new-form and ambiguous advisory matches on single-block runs (explicit flag and +en-morph-v1 fallback)', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const snapshotRev1: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-bio', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-battery', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-p53-gene', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-P53-prot', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-ligament', 'c-ligament', 'periodontal ligament', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-cell-bio', 'c-cell-bio', 'cell', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-cell-battery', 'c-cell-battery', 'cell', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-p53', 'c-p53-gene', 'p53', {
          language: { kind: 'shared' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-P53', 'c-P53-prot', 'P53', {
          language: { kind: 'shared' },
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const text =
      'Cells in periodontal ligaments expressed p53 and P53 alongside alveolar bone.';
    const run = await analyzeText(text, snapshotRev1, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });

    expect(run.algorithmVersion).toContain(`+${ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION}`);
    expect(
      run.occurrences.find((o) => o.surface === 'periodontal ligaments')?.state,
    ).toBe('possible-new-form');
    expect(run.occurrences.find((o) => o.surface === 'Cells')?.state).toBe('ambiguous');

    // Commit an unrelated term ('alveolar bone') at revision 2
    const snapshotRev2: LibrarySnapshot = {
      ...snapshotRev1,
      libraryRevision: 2,
      concepts: [
        ...snapshotRev1.concepts,
        conceptFixture('c-alveolar', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...snapshotRev1.expressions,
        expressionFixture('e-alveolar', 'c-alveolar', 'alveolar bone', {
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    // 1. With explicit enableEnglishAdvisoryMorphology: true
    const reconciledExplicit = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: snapshotRev2,
      matcher,
      enableEnglishAdvisoryMorphology: true,
    });

    expect(reconciledExplicit.libraryRevision).toBe(2);
    expect(
      reconciledExplicit.occurrences.find((o) => o.surface === 'alveolar bone')?.state,
    ).toBe('known-form');
    const ligExplicit = reconciledExplicit.occurrences.find(
      (o) => o.surface === 'periodontal ligaments',
    );
    expect(ligExplicit?.state).toBe('possible-new-form');
    expect(ligExplicit?.conceptIds).toEqual(['c-ligament']);
    expect(ligExplicit?.resolvedConceptId).toBe('c-ligament');

    const cellsExplicit = reconciledExplicit.occurrences.find((o) => o.surface === 'Cells');
    expect(cellsExplicit?.state).toBe('ambiguous');
    expect(cellsExplicit?.conceptIds).toEqual(['c-cell-battery', 'c-cell-bio']);
    expect(cellsExplicit?.resolvedConceptId).toBeNull();

    // Case-distinct scientific symbols remain exact known-form
    expect(
      reconciledExplicit.occurrences.find((o) => o.surface === 'p53')?.resolvedConceptId,
    ).toBe('c-p53-gene');
    expect(
      reconciledExplicit.occurrences.find((o) => o.surface === 'P53')?.resolvedConceptId,
    ).toBe('c-P53-prot');

    // 2. When flag is omitted, falls back to +en-morph-v1 in run.algorithmVersion
    const reconciledFallback = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: snapshotRev2,
      matcher,
    });
    expect(reconciledFallback.occurrences).toEqual(reconciledExplicit.occurrences);
  });

  it('upgrades inflected and sentence-initial spans to possible-new-form when a new base term is committed', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const snapshotRev0 = createEmptySnapshot();
    const text =
      'Cytokine storm pathways and cytokine storms were evaluated alongside cytokine storm.';

    const run = await analyzeText(text, snapshotRev0, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });

    // Before commit, none of the forms are linked
    expect(run.occurrences.every((o) => o.state === 'new-candidate')).toBe(true);

    // Own commit registers 'cytokine storm'
    const snapshotRev1: LibrarySnapshot = {
      ...snapshotRev0,
      libraryRevision: 1,
      concepts: [conceptFixture('c-cytokine', { createdAt: TS, updatedAt: TS })],
      expressions: [
        expressionFixture('e-cytokine', 'c-cytokine', 'cytokine storm', {
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: snapshotRev1,
      matcher,
      enableEnglishAdvisoryMorphology: true,
    });

    const exactOcc = reconciled.occurrences.find((o) => o.surface === 'cytokine storm');
    expect(exactOcc?.state).toBe('known-form');
    expect(exactOcc?.resolvedConceptId).toBe('c-cytokine');

    const sentenceInitialOcc = reconciled.occurrences.find(
      (o) => o.surface === 'Cytokine storm',
    );
    expect(sentenceInitialOcc?.state).toBe('possible-new-form');
    expect(sentenceInitialOcc?.conceptIds).toEqual(['c-cytokine']);
    expect(sentenceInitialOcc?.resolvedConceptId).toBe('c-cytokine');

    const pluralOcc = reconciled.occurrences.find((o) => o.surface === 'cytokine storms');
    expect(pluralOcc?.state).toBe('possible-new-form');
    expect(pluralOcc?.conceptIds).toEqual(['c-cytokine']);
    expect(pluralOcc?.resolvedConceptId).toBe('c-cytokine');
  });

  it('cleanly reverts advisory spans to new-candidate when their base expression is retired', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const snapshotRev1: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS })],
      expressions: [
        expressionFixture('e-ligament', 'c-ligament', 'periodontal ligament', {
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const text = 'The periodontal ligaments showed inflammation.';
    const run = await analyzeText(text, snapshotRev1, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });

    expect(
      run.occurrences.find((o) => o.surface === 'periodontal ligaments')?.state,
    ).toBe('possible-new-form');

    // Archive/retire the base expression at revision 2
    const snapshotRev2: LibrarySnapshot = {
      ...snapshotRev1,
      libraryRevision: 2,
      expressions: [
        expressionFixture('e-ligament', 'c-ligament', 'periodontal ligament', {
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: snapshotRev2,
      matcher,
      enableEnglishAdvisoryMorphology: true,
    });

    const reverted = reconciled.occurrences.find(
      (o) => o.surface === 'periodontal ligaments',
    );
    expect(reverted).toBeDefined();
    expect(reverted?.state).toBe('new-candidate');
    expect(reverted?.expressionIds).toEqual([]);
    expect(reverted?.conceptIds).toEqual([]);
    expect(reverted?.resolvedConceptId).toBeNull();
  });

  it('preserves valid sessionResolvedMap selections on ambiguous advisory matches and clears invalid ones', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const snapshotRev1: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-cell-bio', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-cell-battery', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-cell-bio', 'c-cell-bio', 'cell', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-cell-battery', 'c-cell-battery', 'cell', {
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const text = 'Cells were counted in the assay.';
    const run = await analyzeText(text, snapshotRev1, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });

    const cellsOcc = run.occurrences.find((o) => o.surface === 'Cells');
    expect(cellsOcc?.state).toBe('ambiguous');
    expect(cellsOcc).toBeDefined();

    // 1. Valid selection in sessionResolvedMap is preserved
    const validResolvedMap = new Map<string, string>([[cellsOcc!.id, 'c-cell-bio']]);
    const reconciledValid = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: { ...snapshotRev1, libraryRevision: 2 },
      matcher,
      sessionResolvedMap: validResolvedMap,
      enableEnglishAdvisoryMorphology: true,
    });
    const reconciledCellsValid = reconciledValid.occurrences.find(
      (o) => o.surface === 'Cells',
    );
    expect(reconciledCellsValid?.state).toBe('ambiguous');
    expect(reconciledCellsValid?.resolvedConceptId).toBe('c-cell-bio');

    // 2. Selection for a concept ID not in conceptIds is cleared to null
    const staleResolvedMap = new Map<string, string>([[cellsOcc!.id, 'c-nonexistent']]);
    const reconciledStale = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: { ...snapshotRev1, libraryRevision: 2 },
      matcher,
      sessionResolvedMap: staleResolvedMap,
      enableEnglishAdvisoryMorphology: true,
    });
    const reconciledCellsStale = reconciledStale.occurrences.find(
      (o) => o.surface === 'Cells',
    );
    expect(reconciledCellsStale?.state).toBe('ambiguous');
    expect(reconciledCellsStale?.resolvedConceptId).toBeNull();
  });

  it('reconciles chunked runs using WholeRunOccurrenceLimitTracker and respects AbortSignal', async () => {
    const matcher = new RevisionCachedRegisteredMatcher();
    const baseSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        createConceptRecord({ id: 'c-lig', createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        createExpressionRecord({
          id: 'e-lig',
          conceptId: 'c-lig',
          text: 'periodontal ligament',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    // >200k UTF-16 chars and >5k occurrences to force bounded-block chunked extraction and WholeRunOccurrenceLimitTracker
    const sentence =
      'During the clinical study we measured that periodontal ligaments and cytokine storms were observed in the group. ';
    const repeatCount = 2_000; // ~226,000 chars > 200,000 default maxTextUtf16CodeUnits, ~10k occurrences < 25,000 cap
    const longText = sentence.repeat(repeatCount);
    expect(longText.length).toBeGreaterThan(DEFAULT_PROCESSING_LIMITS.maxTextUtf16CodeUnits);

    const parsed = parseDocumentText(longText, 'txt', DEFAULT_PROCESSING_LIMITS, {
      allowChunkedDocumentCapacity: true,
    });

    const { run, blockCoverage } = await analyzeTextInBoundedBlocks(
      longText,
      baseSnapshot,
      fastSyntheticNlp,
      matcher,
      {
        parsedDocument: parsed,
        enableEnglishAdvisoryMorphology: true,
        maxBlockChars: 32_000,
      },
    );

    expect(run.algorithmVersion).toContain(`+${ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION}`);
    const initialLig = run.occurrences.filter((o) => o.surface === 'periodontal ligaments');
    expect(initialLig.length).toBe(repeatCount);
    expect(initialLig.every((o) => o.state === 'possible-new-form')).toBe(true);

    // Commit a new base term 'cytokine storm'
    const nextSnapshot: LibrarySnapshot = {
      ...baseSnapshot,
      libraryRevision: 2,
      concepts: [
        ...baseSnapshot.concepts,
        createConceptRecord({ id: 'c-cyt', createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...baseSnapshot.expressions,
        createExpressionRecord({
          id: 'e-cyt',
          conceptId: 'c-cyt',
          text: 'cytokine storm',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    // Reconcile chunked run without capacity or tracker type errors
    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher,
      limits: DEFAULT_PROCESSING_LIMITS,
      wholeRunOccurrenceLimit: blockCoverage.wholeRunOccurrenceLimit,
      enableEnglishAdvisoryMorphology: true,
    });

    const reconciledLig = reconciled.occurrences.filter(
      (o) => o.surface === 'periodontal ligaments',
    );
    expect(reconciledLig.length).toBe(repeatCount);
    expect(reconciledLig.every((o) => o.state === 'possible-new-form')).toBe(true);

    const reconciledCyt = reconciled.occurrences.filter(
      (o) => o.surface === 'cytokine storms',
    );
    expect(reconciledCyt.length).toBe(repeatCount);
    expect(
      reconciledCyt.every(
        (o) => o.state === 'possible-new-form' && o.resolvedConceptId === 'c-cyt',
      ),
    ).toBe(true);

    // AbortSignal is respected
    const abortController = new AbortController();
    abortController.abort();
    await expect(
      reconcileExtractionRunAfterOwnCommit({
        run,
        nextSnapshot,
        matcher,
        limits: DEFAULT_PROCESSING_LIMITS,
        wholeRunOccurrenceLimit: blockCoverage.wholeRunOccurrenceLimit,
        enableEnglishAdvisoryMorphology: true,
        signal: abortController.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps exact-only behavior on opt-out runs and respects explicit enableEnglishAdvisoryMorphology: false', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const snapshotRev1: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-ligament', { createdAt: TS, updatedAt: TS })],
      expressions: [
        expressionFixture('e-ligament', 'c-ligament', 'periodontal ligament', {
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const text = 'The periodontal ligaments and periodontal ligament were examined.';

    // 1. Default opt-out run (no +en-morph-v1 in algorithmVersion)
    const optOutRun = await analyzeText(text, snapshotRev1, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: false,
    });
    expect(optOutRun.algorithmVersion).not.toContain(
      `+${ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION}`,
    );

    const reconciledOptOut = await reconcileExtractionRunAfterOwnCommit({
      run: optOutRun,
      nextSnapshot: { ...snapshotRev1, libraryRevision: 2 },
      matcher,
      enableEnglishAdvisoryMorphology: false,
    });
    expect(
      reconciledOptOut.occurrences.find((o) => o.surface === 'periodontal ligament')?.state,
    ).toBe('known-form');
    expect(
      reconciledOptOut.occurrences.find((o) => o.surface === 'periodontal ligaments')?.state,
    ).toBe('new-candidate');

    // 2. Explicit enableEnglishAdvisoryMorphology: false overrides +en-morph-v1 on run metadata
    const optInRun = await analyzeText(text, snapshotRev1, nlp, matcher, {
      grammarMode: 's2-grammar-2',
      enableEnglishAdvisoryMorphology: true,
    });
    const reconciledDisabled = await reconcileExtractionRunAfterOwnCommit({
      run: optInRun,
      nextSnapshot: { ...snapshotRev1, libraryRevision: 2 },
      matcher,
      enableEnglishAdvisoryMorphology: false,
    });
    expect(
      reconciledDisabled.occurrences.find((o) => o.surface === 'periodontal ligaments')
        ?.state,
    ).toBe('new-candidate');
  });
});
