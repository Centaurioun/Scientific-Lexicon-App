import { describe, expect, it } from 'vitest';
import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { AhoCorasickRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { analyzeText } from '@/application/extraction';
import { S2_CANDIDATE_GRAMMAR_VERSION } from '@/application/scientific-candidates';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import {
  ACADEMIC_MARKDOWN_PARSER_VERSION,
  isSpanEligibleForNumericOrStatisticalQa,
  isSpanEligibleInDocument,
  MARKDOWN_PARSER_VERSION,
} from '@/domain/document-input';
import { TURKISH_ANALYSIS_SCHEMA_VERSION } from '@/domain/turkish-analysis';
import { WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';

describe('B1-09: Academic Markup Dialect and Bounded Usability', () => {
  it('preserves default md-conservative-v1 behavior when enableAcademicMarkupExclusion is not enabled', () => {
    const devText = BLOCK01_SYNTHETIC_DEV_PARTITION.academicMarkdownText;
    const defaultParsed = parseMarkdownDocument(devText);

    expect(defaultParsed.parserVersion).toBe(MARKDOWN_PARSER_VERSION);
    const smithIdx = devText.indexOf('smith2024');
    expect(isSpanEligibleInDocument(smithIdx, smithIdx + 'smith2024'.length, defaultParsed)).toBe(
      true,
    );
  });

  it('excludes inline/display math, Pandoc citations, and bounded LaTeX commands in opt-in md-academic-v1 while preserving currency, escaped dollars, and exact UTF-16 offsets across dev and eval partitions', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new AhoCorasickRegisteredMatcher();

    // 1. Dev partition
    const devText = BLOCK01_SYNTHETIC_DEV_PARTITION.academicMarkdownText;
    const devParsed = parseMarkdownDocument(devText, { enableAcademicMarkupExclusion: true });
    expect(devParsed.parserVersion).toBe(ACADEMIC_MARKDOWN_PARSER_VERSION);
    expect(devParsed.text).toBe(devText);

    const devRun = await analyzeText(
      devText,
      BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      nlp,
      matcher,
      {
        grammarMode: S2_CANDIDATE_GRAMMAR_VERSION,
        parsedDocument: devParsed,
      },
    );

    const devSurfaces = new Set(devRun.occurrences.map((o) => o.surface));
    for (const forbidden of BLOCK01_SYNTHETIC_DEV_PARTITION.expectedSignals
      .academicCitationAndLatexPollutionSurfaces) {
      expect(devSurfaces.has(forbidden)).toBe(false);
      for (const s of devSurfaces) {
        expect(s.includes(forbidden)).toBe(false);
      }
    }

    // Genuine scientific terms remain extracted with exact UTF-16 offsets
    const stemCellOcc = devRun.occurrences.find((o) => o.surface === 'stem cell');
    const pdlOcc = devRun.occurrences.find((o) => o.surface === 'periodontal ligament');
    expect(stemCellOcc).toBeDefined();
    expect(pdlOcc).toBeDefined();
    expect(devText.slice(stemCellOcc!.start, stemCellOcc!.end)).toBe('stem cell');
    expect(devText.slice(pdlOcc!.start, pdlOcc!.end)).toBe('periodontal ligament');

    // Currency ($50, escaped \$100) and surrounding word "cost" are NOT excluded
    const costIdx = devText.indexOf('cost');
    expect(isSpanEligibleInDocument(costIdx, costIdx + 'cost'.length, devParsed)).toBe(true);
    const fiftyIdx = devText.indexOf('50');
    expect(isSpanEligibleInDocument(fiftyIdx, fiftyIdx + 2, devParsed)).toBe(true);
    const hundredIdx = devText.indexOf('100');
    expect(isSpanEligibleInDocument(hundredIdx, hundredIdx + 3, devParsed)).toBe(true);

    // 2. Eval partition
    const evalText = BLOCK01_SYNTHETIC_EVAL_PARTITION.academicMarkdownText;
    const evalParsed = parseMarkdownDocument(evalText, { enableAcademicMarkupExclusion: true });
    expect(evalParsed.parserVersion).toBe(ACADEMIC_MARKDOWN_PARSER_VERSION);

    const evalRun = await analyzeText(
      evalText,
      BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      nlp,
      matcher,
      {
        grammarMode: S2_CANDIDATE_GRAMMAR_VERSION,
        parsedDocument: evalParsed,
      },
    );

    const evalSurfaces = new Set(evalRun.occurrences.map((o) => o.surface));
    for (const forbidden of BLOCK01_SYNTHETIC_EVAL_PARTITION.expectedSignals
      .academicCitationAndLatexPollutionSurfaces) {
      expect(evalSurfaces.has(forbidden)).toBe(false);
      for (const s of evalSurfaces) {
        expect(s.includes(forbidden)).toBe(false);
      }
    }

    const cellCultureOcc = evalRun.occurrences.find((o) => o.surface === 'cell culture');
    const boneMarrowOcc = evalRun.occurrences.find((o) => o.surface === 'bone marrow');
    expect(cellCultureOcc).toBeDefined();
    expect(boneMarrowOcc).toBeDefined();
    expect(evalText.slice(cellCultureOcc!.start, cellCultureOcc!.end)).toBe('cell culture');
    expect(evalText.slice(boneMarrowOcc!.start, boneMarrowOcc!.end)).toBe('bone marrow');

    // 3. Turkish engine with enableAcademicMarkupExclusion: true
    const trAcademicRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        text: evalText,
        format: 'markdown',
        mode: 'mixed',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        enableAcademicMarkupExclusion: true,
        libraryRevision: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: 500,
      },
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
    });
    const trUnknownSurfaces = new Set(
      trAcademicRes.unknownCandidates.map((u) => u.surface),
    );
    for (const forbidden of BLOCK01_SYNTHETIC_EVAL_PARTITION.expectedSignals
      .academicCitationAndLatexPollutionSurfaces) {
      expect(trUnknownSurfaces.has(forbidden)).toBe(false);
    }
  });

  it('distinguishes candidate/prose exclusions from numeric/statistical QA evidence and never swallows prose on malformed or unclosed delimiters', () => {
    const devText = BLOCK01_SYNTHETIC_DEV_PARTITION.academicMarkdownText;
    const devParsed = parseMarkdownDocument(devText, { enableAcademicMarkupExclusion: true });

    // "$p < 0.05$" is excluded from terminology candidate extraction, but eligible for numeric/statistical QA
    const pValIdx = devText.indexOf('p < 0.05');
    expect(isSpanEligibleInDocument(pValIdx, pValIdx + 'p < 0.05'.length, devParsed)).toBe(false);
    expect(
      isSpanEligibleForNumericOrStatisticalQa(pValIdx, pValIdx + 'p < 0.05'.length, devParsed),
    ).toBe(true);

    // Citations and LaTeX reference commands remain excluded from numeric/statistical QA as well
    const citeIdx = devText.indexOf('smith2024');
    expect(
      isSpanEligibleForNumericOrStatisticalQa(citeIdx, citeIdx + 'smith2024'.length, devParsed),
    ).toBe(false);
    const refIdx = devText.indexOf('refAlpha');
    expect(
      isSpanEligibleForNumericOrStatisticalQa(refIdx, refIdx + 'refAlpha'.length, devParsed),
    ).toBe(false);

    // Malformed / unclosed delimiters & multiple currency tokens on the same line never swallow prose
    const hostileText = [
      'Cost was $50 and $100 for stem cell expansion.',
      'Unclosed inline $alpha = 0.05 with periodontal ligament preserved.',
      'Unclosed display $$E = mc^2 with cytokine storm observed.',
      'Unclosed citation [@smith2024; @kaya2025 with bone marrow intact.',
      'Nested LaTeX \\cite{outer{inner}} with flow cytometry measured.',
    ].join('\n\n');

    const hostileParsed = parseMarkdownDocument(hostileText, {
      enableAcademicMarkupExclusion: true,
    });
    expect(hostileParsed.warnings.length).toBeGreaterThanOrEqual(3);

    for (const term of [
      'stem cell',
      'periodontal ligament',
      'cytokine storm',
      'bone marrow',
      'flow cytometry',
    ]) {
      const idx = hostileText.indexOf(term);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(isSpanEligibleInDocument(idx, idx + term.length, hostileParsed)).toBe(true);
    }
  });

  it('preserves bilingual numeric QA checks inside inline math ($p < 0.05$ vs $p < 0.01$) when enableAcademicMarkupExclusion is true', async () => {
    const qaRes = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'bilingual-pair',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'results',
        singleText: null,
        pairedSegments: [
          {
            id: 'math-num-seg',
            section: 'results',
            sourceText: 'Difference was significant ($p < 0.05$) [@smith2024].',
            targetText: 'Fark anlamlıydı ($p < 0.01$) [@smith2024].',
          },
        ],
        enabledChecks: ['bilingual-surface-checks'],
        libraryRevision: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 100,
      },
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      policy: null,
      enableAcademicMarkupExclusion: true,
    });

    expect(qaRes.parserVersion).toBe(ACADEMIC_MARKDOWN_PARSER_VERSION);
    const numMismatch = qaRes.findings.find((f) => f.kind === 'bilingual-numeric-surface-diff');
    expect(numMismatch).toBeDefined();
    expect(numMismatch?.observedSurface).toContain('0.05');
  });
});
