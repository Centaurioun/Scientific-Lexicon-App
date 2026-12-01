import { describe, expect, it } from 'vitest';
import { AhoCorasickRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { BrowserLocalNlpEngine } from '@/adapters/nlp/wink-engine';
import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import { analyzeText } from '@/application/extraction';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import { loadWp06PolicyFromWorkspace } from '@/application/writing-qa-editorial';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import {
  BLOCK01_CHALLENGE_DATASET_VERSION,
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
  computeBlock01ChallengeDatasetDigest,
  type Block01SyntheticPartition,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { parseTurkishAnalysisRequest } from '@/domain/turkish-analysis';
import { parseQaAuditRequest } from '@/domain/writing-qa';

async function evaluatePartitionBaseline(partition: Block01SyntheticPartition) {
  const policy = await loadWp06PolicyFromWorkspace(
    partition.editorialWorkspace,
    partition.editorialProfileId,
  );

  // 1. Over-cap protected expression overlapped by editorial rule with terminology disabled
  const overCapEditorialAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.wholeManuscriptMarkdown,
      pairedSegments: [],
      enabledChecks: ['editorial-policy'],
      libraryRevision: partition.overCapSnapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: policy.profileId,
      policyWorkspaceRevision: policy.workspaceRevision,
      policyDigest: policy.policyDigest,
      maxFindings: 500,
    }),
    snapshot: partition.overCapSnapshot,
    policy,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  const overCapCollisionFinding = overCapEditorialAudit.findings.find(
    (f) => f.observedSurface === partition.targetProtectedOverCapSurface && f.category === 'editorial',
  );

  // 2. Turkish morphology analysis
  const trResult = await runTurkishAnalysis({
    request: parseTurkishAnalysisRequest({
      schemaVersion: 1,
      mode: 'mixed',
      format: 'markdown',
      text: partition.turkishText,
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      maxOccurrences: 500,
    }),
    snapshot: partition.snapshot,
    analyzedAt: '2026-12-01T00:00:00.000Z',
  });

  const trMorphSurfaces = trResult.morphologyHypotheses.map((h) => h.surface);
  const trRecalledExpected = partition.expectedSignals.turkishInflectedSurfaces.filter((s) =>
    trMorphSurfaces.includes(s),
  );
  const trFalsePositives = partition.expectedSignals.turkishForbiddenFalsePositives.filter((s) =>
    trMorphSurfaces.includes(s),
  );

  // 3. English extraction and single-doc QA
  const nlp = new BrowserLocalNlpEngine();
  const matcher = new AhoCorasickRegisteredMatcher();
  const parsedEn = parseMarkdownDocument(partition.englishText);
  const enRun = await analyzeText(partition.englishText, partition.snapshot, nlp, matcher, {
    grammarMode: 's2-grammar-2',
    parsedDocument: parsedEn,
  });

  const enSingleAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.englishText,
      pairedSegments: [],
      enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy: null,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  // 4. Bilingual paired QA
  const biAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'bilingual-pair',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      declaredSection: 'all',
      singleText: null,
      pairedSegments: [...partition.bilingualSegments],
      enabledChecks: ['bilingual-terminology', 'bilingual-surface-checks'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy: null,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  const biMissingConceptIds = biAudit.findings
    .filter((f) => f.kind === 'bilingual-missing-target-term')
    .flatMap((f) => f.conceptIds);

  // 5. Turkish case-insensitive editorial rule check
  const trEditorialAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'tr',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.turkishText,
      pairedSegments: [],
      enabledChecks: ['editorial-policy'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: policy.profileId,
      policyWorkspaceRevision: policy.workspaceRevision,
      policyDigest: policy.policyDigest,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  // 6. Academic markdown extraction pollution check (default conservative markdown)
  const parsedAcademicDefault = parseMarkdownDocument(partition.academicMarkdownText);
  const academicDefaultRun = await analyzeText(
    partition.academicMarkdownText,
    partition.snapshot,
    nlp,
    matcher,
    {
      grammarMode: 's2-grammar-2',
      parsedDocument: parsedAcademicDefault,
    },
  );
  const academicDefaultSurfaces = academicDefaultRun.occurrences.map((o) => o.surface);
  const academicPollutionMatched =
    partition.expectedSignals.academicCitationAndLatexPollutionSurfaces.filter((p) =>
      academicDefaultSurfaces.some((s) => s.includes(p)),
    );

  return {
    partitionId: partition.partitionId,
    overCapProtectedGuard: {
      protectedOverlapped: overCapCollisionFinding?.protectedOverlap ?? false,
      suggestedFormSuppressed: overCapCollisionFinding?.suggestedForm === null,
      observedSuggestedForm: overCapCollisionFinding?.suggestedForm ?? null,
    },
    turkishMorphology: {
      expectedInflectedCount: partition.expectedSignals.turkishInflectedSurfaces.length,
      recalledCount: trRecalledExpected.length,
      recalledSurfaces: trRecalledExpected,
      falsePositiveCount: trFalsePositives.length,
    },
    englishRecognition: {
      knownFormCount: enRun.occurrences.filter((o) => o.state === 'known-form').length,
      caseAdvisoryCount: enSingleAudit.findings.filter((f) => f.kind === 'advisory-case-mismatch').length,
    },
    bilingualQa: {
      missingTargetFindingsForInflectedTargets:
        partition.expectedSignals.bilingualInflectedTargetConceptIds.filter((cid) =>
          biMissingConceptIds.includes(cid),
        ),
      trueMissingDetected: partition.expectedSignals.bilingualTrueMissingTargetConceptIds.filter(
        (cid) => biMissingConceptIds.includes(cid),
      ),
    },
    wholeManuscriptSectionRules: {
      methodsRuleFiredCount: overCapEditorialAudit.findings.filter((f) =>
        f.observedSurface.toLowerCase().includes(partition.expectedSignals.sectionScopedMethodsTarget),
      ).length,
      resultsRuleFiredCount: overCapEditorialAudit.findings.filter((f) =>
        f.observedSurface.toLowerCase().includes(partition.expectedSignals.sectionScopedResultsTarget.trim()),
      ).length,
    },
    turkishEditorialCaseInsensitive: {
      matchedCount: trEditorialAudit.findings.filter(
        (f) => f.observedSurface === partition.expectedSignals.turkishCaseInsensitiveLiteralTarget,
      ).length,
    },
    academicMarkdownDefault: {
      pollutionMatchCount: academicPollutionMatched.length,
      pollutionSurfaces: academicPollutionMatched,
    },
  };
}

async function evaluatePartitionPostBlock01(partition: Block01SyntheticPartition) {
  const policy = await loadWp06PolicyFromWorkspace(
    partition.editorialWorkspace,
    partition.editorialProfileId,
  );

  // 1. Over-cap protected expression overlapped by editorial rule with terminology disabled (B1-02 + B1-08)
  const overCapEditorialAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.wholeManuscriptMarkdown,
      pairedSegments: [],
      enabledChecks: ['editorial-policy'],
      libraryRevision: partition.overCapSnapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: policy.profileId,
      policyWorkspaceRevision: policy.workspaceRevision,
      policyDigest: policy.policyDigest,
      maxFindings: 500,
    }),
    snapshot: partition.overCapSnapshot,
    policy,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  const overCapCollisionFinding = overCapEditorialAudit.findings.find(
    (f) => f.observedSurface === partition.targetProtectedOverCapSurface && f.category === 'editorial',
  );

  // 2. Turkish morphology analysis (B1-05 tr-morph-v2 vs legacy tr-morph-v1)
  const trV1Result = await runTurkishAnalysis({
    request: parseTurkishAnalysisRequest({
      schemaVersion: 1,
      mode: 'mixed',
      format: 'markdown',
      text: partition.turkishText,
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      morphologyPolicyVersion: 'tr-morph-v1',
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      maxOccurrences: 500,
    }),
    snapshot: partition.snapshot,
    analyzedAt: '2026-12-01T00:00:00.000Z',
  });

  const trV2Result = await runTurkishAnalysis({
    request: parseTurkishAnalysisRequest({
      schemaVersion: 1,
      mode: 'mixed',
      format: 'markdown',
      text: partition.turkishText,
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      morphologyPolicyVersion: 'tr-morph-v2',
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      maxOccurrences: 500,
    }),
    snapshot: partition.snapshot,
    analyzedAt: '2026-12-01T00:00:00.000Z',
  });

  const trV1Surfaces = trV1Result.morphologyHypotheses.map((h) => h.surface);
  const trV2Surfaces = trV2Result.morphologyHypotheses.map((h) => h.surface);
  const trV2Recalled = partition.expectedSignals.turkishInflectedSurfaces.filter((s) =>
    trV2Surfaces.includes(s),
  );
  const trV2FalsePositives = partition.expectedSignals.turkishForbiddenFalsePositives.filter((s) =>
    trV2Surfaces.includes(s),
  );

  // 3. English opt-in advisory morphology & first-mention abbreviation (B1-06 + B1-07)
  const nlp = new BrowserLocalNlpEngine();
  const matcher = new AhoCorasickRegisteredMatcher();
  const parsedEn = parseMarkdownDocument(partition.englishText);
  const enRunAdvisory = await analyzeText(partition.englishText, partition.snapshot, nlp, matcher, {
    grammarMode: 's2-grammar-2',
    parsedDocument: parsedEn,
    enableEnglishAdvisoryMorphology: true,
  });
  const enAdvisorySurfaces = enRunAdvisory.occurrences
    .filter((o) => o.state === 'possible-new-form')
    .map((o) => o.surface);
  const enRecalled = partition.expectedSignals.englishInflectedOrCapitalizedSurfaces.filter((s) =>
    enAdvisorySurfaces.includes(s),
  );

  const enSingleAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.englishText,
      pairedSegments: [],
      enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy: null,
    enableEnglishAdvisoryMorphology: true,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  const firstMentionAbbrFindings = enSingleAudit.findings.filter(
    (f) => f.kind === 'abbreviation-used-before-expansion',
  );

  // 4. Bilingual paired QA with opt-in Turkish/English advisory morphology (B1-07)
  const biAuditOptIn = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'bilingual-pair',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      declaredSection: 'all',
      singleText: null,
      pairedSegments: [...partition.bilingualSegments],
      enabledChecks: ['bilingual-terminology', 'bilingual-surface-checks'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy: null,
    enableTurkishMorphologyAdvisories: true,
    enableEnglishAdvisoryMorphology: true,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  const biMissingConceptIds = biAuditOptIn.findings
    .filter((f) => f.kind === 'bilingual-missing-target-term')
    .flatMap((f) => f.conceptIds);
  const biInflectedConceptIds = biAuditOptIn.findings
    .filter((f) => f.kind === 'bilingual-possible-inflected-target')
    .flatMap((f) => f.conceptIds);

  // 5. Turkish case-insensitive editorial rule check (B1-08)
  const trEditorialAudit = await runScientificWritingQaAudit({
    request: parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'tr',
      targetLanguage: null,
      declaredSection: 'all',
      singleText: partition.turkishText,
      pairedSegments: [],
      enabledChecks: ['editorial-policy'],
      libraryRevision: partition.snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: policy.profileId,
      policyWorkspaceRevision: policy.workspaceRevision,
      policyDigest: policy.policyDigest,
      maxFindings: 500,
    }),
    snapshot: partition.snapshot,
    policy,
    auditedAt: '2026-12-01T00:00:00.000Z',
  });

  // 6. Academic markdown opt-in exclusion (B1-09 md-academic-v1)
  const parsedAcademicOptIn = parseMarkdownDocument(partition.academicMarkdownText, {
    enableAcademicMarkupExclusion: true,
  });
  const academicOptInRun = await analyzeText(
    partition.academicMarkdownText,
    partition.snapshot,
    nlp,
    matcher,
    {
      grammarMode: 's2-grammar-2',
      parsedDocument: parsedAcademicOptIn,
    },
  );
  const academicOptInSurfaces = academicOptInRun.occurrences.map((o) => o.surface);
  const academicOptInPollution =
    partition.expectedSignals.academicCitationAndLatexPollutionSurfaces.filter((p) =>
      academicOptInSurfaces.some((s) => s.includes(p)),
    );

  return {
    partitionId: partition.partitionId,
    overCapProtectedGuard: {
      protectedOverlapped: overCapCollisionFinding?.protectedOverlap ?? false,
      suggestedFormSuppressed: overCapCollisionFinding?.suggestedForm === null,
      observedSuggestedForm: overCapCollisionFinding?.suggestedForm ?? null,
      protectedCoverageStatus: overCapEditorialAudit.protectedCoverage?.status ?? null,
    },
    turkishMorphologyV1Legacy: {
      recalledCount: partition.expectedSignals.turkishInflectedSurfaces.filter((s) =>
        trV1Surfaces.includes(s),
      ).length,
    },
    turkishMorphologyV2: {
      expectedInflectedCount: partition.expectedSignals.turkishInflectedSurfaces.length,
      recalledCount: trV2Recalled.length,
      recalledSurfaces: trV2Recalled,
      falsePositiveCount: trV2FalsePositives.length,
    },
    englishAdvisoryRecognition: {
      expectedCount: partition.expectedSignals.englishInflectedOrCapitalizedSurfaces.length,
      recalledCount: enRecalled.length,
      recalledSurfaces: enRecalled,
      enQaMorphFindings: enSingleAudit.findings.filter(
        (f) => f.kind === 'english-morphology-advisory',
      ).length,
      firstMentionAbbreviationFindings: firstMentionAbbrFindings.map((f) => f.observedSurface),
    },
    bilingualQaOptIn: {
      inflectedTargetsMatchedAsAdvisory:
        partition.expectedSignals.bilingualInflectedTargetConceptIds.filter((cid) =>
          biInflectedConceptIds.includes(cid),
        ),
      missingTargetFindingsForInflectedTargets:
        partition.expectedSignals.bilingualInflectedTargetConceptIds.filter((cid) =>
          biMissingConceptIds.includes(cid),
        ),
      trueMissingDetected: partition.expectedSignals.bilingualTrueMissingTargetConceptIds.filter(
        (cid) => biMissingConceptIds.includes(cid),
      ),
    },
    wholeManuscriptSectionRules: {
      methodsRuleFiredCount: overCapEditorialAudit.findings.filter((f) =>
        f.observedSurface.toLowerCase().includes(partition.expectedSignals.sectionScopedMethodsTarget),
      ).length,
      resultsRuleFiredCount: overCapEditorialAudit.findings.filter((f) =>
        f.observedSurface.toLowerCase().includes(partition.expectedSignals.sectionScopedResultsTarget.trim()),
      ).length,
    },
    turkishEditorialCaseInsensitive: {
      matchedCount: trEditorialAudit.findings.filter(
        (f) => f.observedSurface === partition.expectedSignals.turkishCaseInsensitiveLiteralTarget,
      ).length,
    },
    academicMarkdownOptIn: {
      parserVersion: parsedAcademicOptIn.parserVersion,
      pollutionMatchCount: academicOptInPollution.length,
      pollutionSurfaces: academicOptInPollution,
    },
  };
}

describe('B1-01 & B1-10: Frozen Block 01 synthetic challenge dataset, legacy reproducibility, and post-change evaluation', () => {
  it('enforces strict concept-level and document-level disjointness, preserves the frozen SHA-256 digest, and verifies Block 01 post-change metrics across dev and eval partitions', async () => {
    const devConceptIds = new Set(BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.concepts.map((c) => c.id));
    const evalConceptIds = new Set(BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.concepts.map((c) => c.id));
    for (const cid of devConceptIds) {
      expect(evalConceptIds.has(cid)).toBe(false);
    }

    expect(BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText).not.toBe(
      BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText,
    );
    expect(BLOCK01_SYNTHETIC_DEV_PARTITION.englishText).not.toBe(
      BLOCK01_SYNTHETIC_EVAL_PARTITION.englishText,
    );

    const datasetDigest = await computeBlock01ChallengeDatasetDigest();
    expect(datasetDigest).toBe(
      '081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91',
    );

    const devLegacy = await evaluatePartitionBaseline(BLOCK01_SYNTHETIC_DEV_PARTITION);
    const evalLegacy = await evaluatePartitionBaseline(BLOCK01_SYNTHETIC_EVAL_PARTITION);
    const devPost = await evaluatePartitionPostBlock01(BLOCK01_SYNTHETIC_DEV_PARTITION);
    const evalPost = await evaluatePartitionPostBlock01(BLOCK01_SYNTHETIC_EVAL_PARTITION);

    // Assert Block 01 improvements hold cleanly across BOTH dev and reserved eval partitions
    for (const post of [devPost, evalPost]) {
      const partition =
        post.partitionId === 'dev'
          ? BLOCK01_SYNTHETIC_DEV_PARTITION
          : BLOCK01_SYNTHETIC_EVAL_PARTITION;

      // B1-02: Over-cap protected term guard
      expect(post.overCapProtectedGuard.protectedOverlapped).toBe(true);
      expect(post.overCapProtectedGuard.suggestedFormSuppressed).toBe(true);
      expect(post.overCapProtectedGuard.protectedCoverageStatus).toBe('complete');

      // B1-05: Turkish morphology v2 full recall on synthetic challenge & 0 false positives
      expect(post.turkishMorphologyV2.recalledCount).toBe(
        post.turkishMorphologyV2.expectedInflectedCount,
      );
      expect(post.turkishMorphologyV2.falsePositiveCount).toBe(0);

      // B1-06: English advisory inflection & sentence-initial case recognition
      expect(post.englishAdvisoryRecognition.recalledCount).toBe(
        post.englishAdvisoryRecognition.expectedCount,
      );

      // B1-07: Bilingual QA inflected target recognition + true missing preserved + first-mention abbreviation
      expect(post.bilingualQaOptIn.inflectedTargetsMatchedAsAdvisory).toHaveLength(
        partition.expectedSignals.bilingualInflectedTargetConceptIds.length,
      );
      expect(post.bilingualQaOptIn.missingTargetFindingsForInflectedTargets).toHaveLength(0);
      expect(post.bilingualQaOptIn.trueMissingDetected).toHaveLength(
        partition.expectedSignals.bilingualTrueMissingTargetConceptIds.length,
      );
      expect(post.englishAdvisoryRecognition.firstMentionAbbreviationFindings).toContain(
        partition.expectedSignals.firstMentionBeforeExpansionAbbreviation,
      );

      // B1-08: Whole-Manuscript section-scoped editorial rules & Turkish case-insensitive literals
      expect(post.wholeManuscriptSectionRules.methodsRuleFiredCount).toBe(1);
      expect(post.wholeManuscriptSectionRules.resultsRuleFiredCount).toBe(1);
      expect(post.turkishEditorialCaseInsensitive.matchedCount).toBe(1);

      // B1-09: Academic Markdown exclusion eliminates citation/LaTeX pollution
      expect(post.academicMarkdownOptIn.parserVersion).toBe('md-academic-v1');
      expect(post.academicMarkdownOptIn.pollutionMatchCount).toBe(0);
    }

    // Legacy tr-morph-v1 reproducibility still matches pre-change counts (dev: 1, eval: 0)
    expect(devPost.turkishMorphologyV1Legacy.recalledCount).toBe(1);
    expect(evalPost.turkishMorphologyV1Legacy.recalledCount).toBe(0);

    console.log(
      JSON.stringify({
        probe: 'B1_10_SYNTHETIC_COMPARISON',
        datasetVersion: BLOCK01_CHALLENGE_DATASET_VERSION,
        datasetDigest,
        devLegacy,
        evalLegacy,
        devPost,
        evalPost,
      }),
    );
  });

  it('observes bounded local performance on 5,000-expression diverse library protected guard and paired QA without silent truncation', async () => {
    const baseSnapshot = BLOCK01_SYNTHETIC_DEV_PARTITION.overCapSnapshot;
    // Scale up to 5,000 expressions (including 2,500 active user-confirmed protected expressions)
    const concepts = [...baseSnapshot.concepts];
    const expressions = [...baseSnapshot.expressions];
    const assertions = [...baseSnapshot.assertions];
    const existingCount = expressions.length;
    for (let i = existingCount; i < 5000; i += 1) {
      const cid = `scale-c-${String(i).padStart(5, '0')}`;
      const eid = `scale-e-${String(i).padStart(5, '0')}`;
      const text = `synthetic scale term ${i}`;
      concepts.push({
        id: cid,
        revision: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      expressions.push({
        id: eid,
        conceptId: cid,
        revision: 0,
        text,
        language: { kind: 'language', tag: i % 2 === 0 ? 'en' : 'tr' },
        role: 'preferred',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      if (i % 2 === 0) {
        assertions.push({
          id: `scale-a-${String(i).padStart(5, '0')}`,
          expressionId: eid,
          field: 'text',
          value: text,
          recordRevision: 0,
          kind: 'user-confirmed',
          actor: 'local-user',
          assertedAt: '2026-12-01T00:00:00.000Z',
        });
      }
    }
    const scale5kSnapshot = {
      ...baseSnapshot,
      concepts,
      expressions,
      assertions,
    };

    const policy = await loadWp06PolicyFromWorkspace(
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialWorkspace,
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialProfileId,
    );

    const t0 = performance.now();
    const qa5k = await runScientificWritingQaAudit({
      request: parseQaAuditRequest({
        schemaVersion: 1,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'all',
        singleText: BLOCK01_SYNTHETIC_DEV_PARTITION.wholeManuscriptMarkdown,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'editorial-policy'],
        libraryRevision: scale5kSnapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: 500,
      }),
      snapshot: scale5kSnapshot,
      policy,
      auditedAt: '2026-12-01T00:00:00.000Z',
    });
    const qa5kMs = Number((performance.now() - t0).toFixed(2));

    expect(qa5k.protectedCoverage?.status).toBe('complete');
    expect(qa5k.protectedCoverage?.protectedExpressionCount).toBeGreaterThanOrEqual(1900);
    const overCapHit = qa5k.findings.find(
      (f) =>
        f.category === 'editorial' &&
        f.observedSurface === BLOCK01_SYNTHETIC_DEV_PARTITION.targetProtectedOverCapSurface,
    );
    expect(overCapHit?.protectedOverlap).toBe(true);
    expect(overCapHit?.suggestedForm).toBeNull();

    const t1 = performance.now();
    const bi5k = await runScientificWritingQaAudit({
      request: parseQaAuditRequest({
        schemaVersion: 1,
        mode: 'bilingual-pair',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'all',
        singleText: null,
        pairedSegments: [...BLOCK01_SYNTHETIC_DEV_PARTITION.bilingualSegments],
        enabledChecks: ['bilingual-terminology', 'bilingual-surface-checks'],
        libraryRevision: scale5kSnapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 500,
      }),
      snapshot: scale5kSnapshot,
      policy: null,
      enableTurkishMorphologyAdvisories: true,
      enableEnglishAdvisoryMorphology: true,
      auditedAt: '2026-12-01T00:00:00.000Z',
    });
    const bi5kMs = Number((performance.now() - t1).toFixed(2));
    expect(bi5k.incomplete).toBe(false);

    console.log(
      JSON.stringify({
        probe: 'B1_10_SCALE_OBSERVATION_5K',
        totalExpressions: scale5kSnapshot.expressions.length,
        protectedExpressions: qa5k.protectedCoverage?.protectedExpressionCount ?? 0,
        singleDocQaWith5kLibMs: qa5kMs,
        bilingualPairedQaWith5kLibMs: bi5kMs,
      }),
    );
  });
});
