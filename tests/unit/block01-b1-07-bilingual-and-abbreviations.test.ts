import { describe, expect, it } from 'vitest';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { runTerminologyQaCheck } from '@/application/writing-qa-terminology';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';

const TS = '2026-12-01T00:00:00.000Z';

describe('B1-07: Bilingual QA Integration and First-Mention Abbreviation', () => {
  it('distinguishes inflected Turkish target equivalents (bilingual-possible-inflected-target) from true missing target terms on dev and eval partitions when opt-in morphology is enabled', async () => {
    // 1. Default exact-only behavior on dev partition: emits bilingual-missing-target-term for inflected forms
    const devDefault = await runBilingualConsistencyQaCheck({
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: BLOCK01_SYNTHETIC_DEV_PARTITION.bilingualSegments,
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      maxFindings: 500,
    });
    const devDefaultMissing = devDefault.findings.filter(
      (f) => f.kind === 'bilingual-missing-target-term',
    );
    expect(devDefaultMissing.length).toBeGreaterThanOrEqual(3);

    // 2. Opt-in Turkish morphology enabled on dev partition:
    const devOptIn = await runBilingualConsistencyQaCheck({
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: BLOCK01_SYNTHETIC_DEV_PARTITION.bilingualSegments,
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 500,
    });

    const devInflected = devOptIn.findings.filter(
      (f) => f.kind === 'bilingual-possible-inflected-target',
    );
    const devInflectedConcepts = devInflected.flatMap((f) => f.conceptIds);
    expect(devInflectedConcepts).toContain('dev-c-bagisiklik');
    expect(devInflectedConcepts).toContain('dev-c-sitokin');
    for (const f of devInflected) {
      expect(f.severity).toBe('info');
      expect(f.advisoryOnly).toBe(true);
      expect(f.suggestedForm).toBeNull();
      expect(f.sourceSpan).not.toBeNull();
      expect(f.targetSpan).not.toBeNull();
    }

    // Genuinely missing target term ('periodontal ligament' in dev-seg-2) STILL emits bilingual-missing-target-term
    // while 'stem cell' -> 'Kök hücre' in dev-seg-2 is recognized and NOT flagged as missing!
    const devOptInMissing = devOptIn.findings.filter(
      (f) => f.kind === 'bilingual-missing-target-term',
    );
    expect(devOptInMissing).toHaveLength(1);
    expect(devOptInMissing[0].conceptIds).toEqual(['dev-c-bag']);
    expect(devOptInMissing[0].observedSurface).toBe('periodontal ligament');

    // 3. Opt-in Turkish morphology enabled on reserved eval partition:
    const evalOptIn = await runBilingualConsistencyQaCheck({
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: BLOCK01_SYNTHETIC_EVAL_PARTITION.bilingualSegments,
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 500,
    });

    const evalInflected = evalOptIn.findings.filter(
      (f) => f.kind === 'bilingual-possible-inflected-target',
    );
    const evalInflectedConcepts = evalInflected.flatMap((f) => f.conceptIds);
    expect(evalInflectedConcepts).toContain('eval-c-kultur');
    expect(evalInflectedConcepts).toContain('eval-c-akis');

    const evalOptInMissing = evalOptIn.findings.filter(
      (f) => f.kind === 'bilingual-missing-target-term',
    );
    expect(evalOptInMissing).toHaveLength(1);
    expect(evalOptInMissing[0].conceptIds).toEqual(['eval-c-mine']);
    expect(evalOptInMissing[0].observedSurface).toBe('dental enamel');
  });

  it('emits abbreviation-used-before-expansion when an unambiguous abbreviation/acronym appears before its preferred full form, and suppresses it when full form appears first or abbreviation is a homonym', async () => {
    // 1. Dev partition englishText: PDLSC appears before periodontal ligament stem cell
    const devAudit = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'introduction',
        singleText: BLOCK01_SYNTHETIC_DEV_PARTITION.englishText,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
        libraryRevision: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 500,
      },
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      policy: null,
    });

    const devAbbrFinding = devAudit.findings.find(
      (f) => f.kind === 'abbreviation-used-before-expansion',
    );
    expect(devAbbrFinding).toBeDefined();
    expect(devAbbrFinding?.observedSurface).toBe('PDLSC');
    expect(devAbbrFinding?.conceptIds).toEqual(['dev-c-pdlsc']);
    expect(devAbbrFinding?.suggestedForm).toBeNull();
    expect(devAbbrFinding?.sourceSpan?.surface).toBe('PDLSC');

    // 2. Eval partition englishText: BMSC appears before bone marrow stromal cell
    const evalTerm = await runTerminologyQaCheck({
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      text: BLOCK01_SYNTHETIC_EVAL_PARTITION.englishText,
      format: 'markdown',
      language: 'en',
      section: 'introduction',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
    });
    const evalAbbrFinding = evalTerm.findings.find(
      (f) => f.kind === 'abbreviation-used-before-expansion',
    );
    expect(evalAbbrFinding).toBeDefined();
    expect(evalAbbrFinding?.observedSurface).toBe('BMSC');
    expect(evalAbbrFinding?.conceptIds).toEqual(['eval-c-bmsc']);

    // 3. When full form appears BEFORE abbreviation, no abbreviation-used-before-expansion is emitted
    const orderedText =
      'We isolated periodontal ligament stem cell (PDLSC) cultures and expanded PDLSC lines.';
    const orderedTerm = await runTerminologyQaCheck({
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      text: orderedText,
      format: 'txt',
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
    });
    expect(
      orderedTerm.findings.some((f) => f.kind === 'abbreviation-used-before-expansion'),
    ).toBe(false);

    // 4. When abbreviation is a homonym across two concepts, no abbreviation-used-before-expansion is emitted
    const homonymSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        { id: 'c-1', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-2', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-1-full',
          conceptId: 'c-1',
          revision: 0,
          text: 'periodontal ligament',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-1-abbr',
          conceptId: 'c-1',
          revision: 0,
          text: 'PDL',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-2-full',
          conceptId: 'c-2',
          revision: 0,
          text: 'programmed death ligand',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-2-abbr',
          conceptId: 'c-2',
          revision: 0,
          text: 'PDL',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    };
    const homonymTerm = await runTerminologyQaCheck({
      snapshot: homonymSnapshot,
      text: 'PDL was measured before periodontal ligament and programmed death ligand.',
      format: 'txt',
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
    });
    expect(
      homonymTerm.findings.some((f) => f.kind === 'abbreviation-used-before-expansion'),
    ).toBe(false);
  });
});
