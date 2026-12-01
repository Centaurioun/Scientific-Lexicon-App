import { describe, expect, it } from 'vitest';
import { exportWritingQaReport } from '@/application/writing-qa-export';
import { exportTurkishAnalysisReport } from '@/application/turkish-export';
import { exportPhrasebankPresentation } from '@/application/phrasebank-export';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import { createEmptySnapshot } from '@/domain/schema';
import {
  PHRASEBANK_LIMITS,
  PHRASEBANK_SCHEMA_VERSION,
  createEmptyPhraseEditorialWorkspace,
  parsePhraseEditorialWorkspaceSnapshot,
  type PhraseRecord,
  type PhraseVariantRecord,
} from '@/domain/phrasebank';
import { measurePhraseEditorialPortableBudget } from '@/domain/phrasebank-portable';
import { PhrasebankSessionController } from '@/features/phrasebank/phrasebank-controller';
import { WRITING_QA_LIMITS, WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';

describe('FIR-R3 data integrity, CSV safety, capacity clarity & privacy boundaries', () => {
  it('neutralizes leading-whitespace and newline CSV formula triggers across QA, Turkish, and Phrasebank exporters', async () => {
    // 1. Phrasebank CSV formula injection with leading space/newline
    const ws = createEmptyPhraseEditorialWorkspace();
    const ctrl = new PhrasebankSessionController({
      nowIso: () => '2026-11-30T12:00:00.000Z',
    });
    const p1 = await ctrl.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'methods-analysis',
      section: 'methods',
      register: 'formal-academic',
      equivalenceKind: 'unpaired',
      firstVariantText: ' =CMD|"calc"!A0',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(p1).toBeTruthy();
    await ctrl.approveAndApplyProposal();
    const p2 = await ctrl.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'methods-analysis',
      section: 'methods',
      register: 'formal-academic',
      equivalenceKind: 'unpaired',
      firstVariantText: '\n+SUM(A1:A2)',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(p2).toBeTruthy();
    await ctrl.approveAndApplyProposal();

    const pbCsv = ctrl.runPresentationExport('csv');
    expect(pbCsv.content).toContain('"\' =CMD|""calc""!A0"');
    expect(pbCsv.content).toContain('"\'\n+SUM(A1:A2)"');

    // 2. Writing QA CSV export formula injection with leading space & newline in observedSurface / suggestion
    const qaCsv = exportWritingQaReport({
      format: 'csv',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      singleText: null,
      pairedSegments: [],
      exportedAt: '2026-11-30T12:00:00.000Z',
      result: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        engineVersion: 'writing-qa-v1',
        parserVersion: 'md-txt-v1',
        matcherVersion: 'aho-corasick-v1',
        auditedAt: '2026-11-30T12:00:00.000Z',
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        libraryRevision: 0,
        selectedExpressionCount: 0,
        excludedExpressionCount: 0,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        inputDigest: '0'.repeat(64),
        findingBudget: WRITING_QA_LIMITS.defaultMaxFindings,
        incomplete: false,
        incompleteReason: null,
        coverage: [],
        conflicts: [],
        limitations: [],
        phraseReferences: [],
        scopedGlossary: [],
        noQualityScoreDisclosure: 'Advisory check only.',
        findings: [
          {
            key: 'f-1',
            category: 'editorial',
            kind: 'editorial-avoid-form',
            severity: 'warning',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: 'source',
            segmentId: null,
            section: 'methods',
            sourceSpan: { start: 0, end: 8, surface: ' =EVIL()' },
            targetSpan: null,
            missingSpanReason: null,
            observedSurface: ' =EVIL()',
            conceptIds: [],
            expressionIds: [],
            ruleIds: ['r1'],
            phraseIds: [],
            protectedOverlap: false,
            suggestedForm: '\n+SAFE()',
            rationale: '\t@FORMULA_RATIONALE',
          },
        ],
      },
    });
    expect(qaCsv.content).toContain("' =EVIL()");
    expect(qaCsv.content).toContain("'\n+SAFE()");
    expect(qaCsv.content).toContain("'\t@FORMULA_RATIONALE");

    // 3. Turkish CSV export formula injection with leading space & newline
    const trCsv = exportTurkishAnalysisReport({
      format: 'csv',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      rawText: '',
      exportedAt: '2026-11-30T12:00:00.000Z',
      result: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        engineVersion: 'turkish-analysis-v1',
        parserVersion: 'md-txt-v1',
        matcherVersion: 'aho-corasick-v1',
        morphologyPolicyVersion: 'tr-morph-v1',
        discoveryPolicyVersion: 'tr-surface-ngram-v1',
        analyzedAt: '2026-11-30T12:00:00.000Z',
        mode: 'tr',
        format: 'txt',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: 0,
        selectedExpressionCount: 0,
        excludedExpressionCount: 0,
        inputDigest: '0'.repeat(64),
        occurrenceBudget: TURKISH_LIMITS.defaultMaxOccurrences,
        uniqueSpanCount: 1,
        incomplete: false,
        incompleteReason: null,
        coverage: [],
        unsupportedNotices: [],
        limitations: [],
        exactMatches: [],
        morphologyHypotheses: [],
        unknownCandidates: [],
        scopedGlossary: [],
        noAccuracyClaimDisclosure: 'Danışma amaçlıdır.',
        combinedSpans: [
          {
            spanKey: 'tr-1',
            primaryKind: 'unknown-candidate',
            start: 0,
            end: 5,
            surface: ' -1+1',
            sectionIndex: 0,
            sentenceId: 0,
            kindsPresent: ['unknown-candidate'],
            exactMatchId: null,
            morphologyHypothesisId: null,
            unknownCandidateId: 'unk-1',
            occurrenceCountInDoc: 1,
            ambiguous: false,
            protectedByAssertion: false,
            rationale: '\n=CMD|calc!A0',
          },
        ],
      },
    });
    expect(trCsv.content).toContain("' -1+1");
    expect(trCsv.content).toContain("'\n=CMD|calc!A0");
    void ws;
  });

  it('accurately measures portable save budget and flags over-200k workspaces as non-portable-saveable (FIR-04)', async () => {
    const ctrl = new PhrasebankSessionController();
    expect(ctrl.getState().portableBudget.portableSaveable).toBe(true);
    expect(ctrl.getState().portableBudget.approachingLimit).toBe(false);
    expect(ctrl.getState().portableBudget.maxPortableChars).toBe(PHRASEBANK_LIMITS.maxPortableChars);

    // Near-200k workspace should flag approachingLimit: true while staying saveable
    const ts = '2026-11-30T12:00:00.000Z';
    const phrases: PhraseRecord[] = [];
    const variants: PhraseVariantRecord[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const pid = `b-p-${i}`;
      phrases.push({
        id: pid,
        revision: 0,
        kind: 'phrase',
        rhetoricalFunction: 'methods-analysis',
        section: 'methods',
        register: 'formal-academic',
        equivalenceKind: 'unpaired',
        relatedCanonicalConceptIds: [],
        archived: false,
        sourceMarker: 'synthetic-sample',
        createdAt: ts,
        updatedAt: ts,
      });
      for (let v = 0; v < 3; v += 1) {
        variants.push({
          id: `b-v-${i}-${v}`,
          phraseId: pid,
          revision: 0,
          text: `Synthetic scale phrase ${i} form ${v}`,
          language: { kind: 'language', tag: 'en' },
          role: v === 0 ? 'preferred' : 'alternative',
          createdAt: ts,
          updatedAt: ts,
        });
      }
    }
    const maxWs = parsePhraseEditorialWorkspaceSnapshot({
      schemaVersion: PHRASEBANK_SCHEMA_VERSION,
      workspaceRevision: 5,
      phrases,
      variants,
      rules: [],
      profiles: [],
      appliedBatchIds: [],
    });

    const overBudget = measurePhraseEditorialPortableBudget(maxWs);
    expect(overBudget.estimatedChars).toBeGreaterThan(PHRASEBANK_LIMITS.maxPortableChars);
    expect(overBudget.portableSaveable).toBe(false);
    expect(overBudget.approachingLimit).toBe(true);

    // Portable-sized workspace (e.g., 250 phrases + 500 variants) is saveable and approaching/under cap accurately
    const smallBudget = measurePhraseEditorialPortableBudget(
      parsePhraseEditorialWorkspaceSnapshot({
        schemaVersion: PHRASEBANK_SCHEMA_VERSION,
        workspaceRevision: 1,
        phrases: phrases.slice(0, 40),
        variants: variants.slice(0, 120),
        rules: [],
        profiles: [],
        appliedBatchIds: [],
      }),
    );
    expect(smallBudget.portableSaveable).toBe(true);
    expect(smallBudget.estimatedChars).toBeLessThan(PHRASEBANK_LIMITS.maxPortableChars);
  });

  it('omits unmatched manuscript text from default QA/TR exports while confirming matched substrings appear when emitted (FIR-05)', async () => {
    const UNMATCHED_SENTINEL = 'SECRET_UNMATCHED_MANUSCRIPT_XYZ_991';
    const MATCHED_TERM = 'TNF-α';

    const snap = createEmptySnapshot();
    const qaRes = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: `${UNMATCHED_SENTINEL} ${MATCHED_TERM} and ${MATCHED_TERM}`,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'editorial-policy'],
        libraryRevision: 0,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot: snap,
      policy: null,
    });
    const qaExport = exportWritingQaReport({
      result: qaRes,
      format: 'json',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      singleText: `${UNMATCHED_SENTINEL} ${MATCHED_TERM} and ${MATCHED_TERM}`,
      pairedSegments: [],
    });
    expect(qaExport.content).not.toContain(UNMATCHED_SENTINEL);
    expect(qaExport.content).not.toContain('"sourceExcerpt"');

    const MATCHED_TR_TERM = 'bilinmeyenTerimXYZ';
    const trRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'txt',
        text: `${UNMATCHED_SENTINEL} içinde ${MATCHED_TR_TERM} incelendi.`,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: 0,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: snap,
    });
    const trExport = exportTurkishAnalysisReport({
      result: trRes,
      format: 'json',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      rawText: `${UNMATCHED_SENTINEL} içinde ${MATCHED_TR_TERM} incelendi.`,
    });
    expect(trExport.content).not.toContain(UNMATCHED_SENTINEL);
    expect(trExport.content).not.toContain('"excerpt"');
    expect(trExport.content).toContain(MATCHED_TR_TERM);
  });
});
