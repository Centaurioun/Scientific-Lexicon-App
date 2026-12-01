import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { analyzeEnglishAdvisoryInflections } from '@/application/english-advisory-morphology';
import { analyzeText } from '@/application/extraction';
import { runTerminologyQaCheck } from '@/application/writing-qa-terminology';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';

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
        { id: 'c-cell-bio', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-cell-battery', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-ligament', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-cell-1',
          conceptId: 'c-cell-bio',
          revision: 0,
          text: 'cell',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-cell-2',
          conceptId: 'c-cell-battery',
          revision: 0,
          text: 'cell',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-lig',
          conceptId: 'c-ligament',
          revision: 0,
          text: 'periodontal ligament',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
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
