import { describe, expect, it } from 'vitest';
import {
  compareQaFindings,
  computeAuditInputDigest,
  parseQaAuditRequest,
  parseQaAuditResult,
  parseQaFinding,
  WRITING_QA_LIMITS,
  WRITING_QA_SCHEMA_VERSION,
} from '@/domain/writing-qa';

describe('WP06 Q1 — Scientific Writing QA domain contracts & invariants', () => {
  it('validates strict immutable AuditRequest, deterministic input digests, and UTF-16/segment limits', async () => {
    const req = parseQaAuditRequest({
      schemaVersion: WRITING_QA_SCHEMA_VERSION,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      declaredSection: 'methods',
      singleText: 'Statistical significance was set at p < 0.05 for p53 assays.',
      pairedSegments: [],
      enabledChecks: ['terminology-occurrences', 'terminology-consistency', 'editorial-policy'],
      libraryRevision: 3,
      selectedExpressionIds: ['expr-1', 'expr-2'],
      policyProfileId: 'syn-prof-en-us',
      policyWorkspaceRevision: 1,
      policyDigest: 'a'.repeat(64),
      maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
    });

    expect(Object.isFrozen(req)).toBe(true);
    const d1 = await computeAuditInputDigest(req);
    const d2 = await computeAuditInputDigest(req);
    expect(d1).toMatch(/^[0-9a-f]{64}$/);
    expect(d1).toBe(d2);

    // Reject unsupported format (DOCX excluded)
    expect(() =>
      parseQaAuditRequest({
        ...req,
        format: 'docx',
      }),
    ).toThrow();

    // Reject unknown fields (.strict())
    expect(() =>
      parseQaAuditRequest({
        ...req,
        extraField: true,
      }),
    ).toThrow();

    // Reject > 200k UTF-16 chars
    expect(() =>
      parseQaAuditRequest({
        ...req,
        singleText: 'a'.repeat(WRITING_QA_LIMITS.maxInputUtf16Chars + 1),
      }),
    ).toThrow();

    // Reject > 100 paired segments
    expect(() =>
      parseQaAuditRequest({
        ...req,
        mode: 'bilingual-pair',
        singleText: null,
        targetLanguage: 'tr',
        pairedSegments: Array.from({ length: WRITING_QA_LIMITS.maxPairedSegments + 1 }, (_, i) => ({
          id: `seg-${i}`,
          section: 'methods',
          sourceText: 'Source sentence.',
          targetText: 'Hedef cümle.',
        })),
      }),
    ).toThrow();
  });

  it('enforces exact UTF-16 span invariants, missing-span reasons, protected-span suggestion prohibition, and deterministic sorting', () => {
    const validProtected = parseQaFinding({
      key: 'f-prot-1',
      category: 'terminology',
      kind: 'protected-expression-review',
      severity: 'info',
      advisoryOnly: true,
      autoRewriteForbidden: true,
      side: 'single',
      segmentId: null,
      section: 'methods',
      sourceSpan: { start: 0, end: 3, surface: 'p53' },
      targetSpan: null,
      missingSpanReason: null,
      observedSurface: 'p53',
      conceptIds: ['c-p53'],
      expressionIds: ['e-p53'],
      ruleIds: [],
      phraseIds: [],
      protectedOverlap: true,
      suggestedForm: null,
      rationale: 'Protected user-confirmed canonical expression observed.',
    });
    expect(validProtected.suggestedForm).toBeNull();

    // Protected overlap MUST NOT carry a suggestedForm
    expect(() =>
      parseQaFinding({
        ...validProtected,
        suggestedForm: 'P53',
      }),
    ).toThrow(/protected/i);

    // Ambiguous homonym MUST NOT carry a suggestedForm
    expect(() =>
      parseQaFinding({
        ...validProtected,
        kind: 'ambiguous-homonym',
        protectedOverlap: false,
        suggestedForm: 'something',
      }),
    ).toThrow(/ambiguous/i);

    // Span surface length must match UTF-16 end - start (emoji = 2 UTF-16 code units)
    const emojiFinding = parseQaFinding({
      ...validProtected,
      key: 'f-emoji-1',
      protectedOverlap: false,
      sourceSpan: { start: 0, end: 2, surface: '🧪' },
      observedSurface: '🧪',
    });
    expect(emojiFinding.sourceSpan?.end).toBe(2);

    expect(() =>
      parseQaFinding({
        ...validProtected,
        sourceSpan: { start: 0, end: 1, surface: '🧪' },
      }),
    ).toThrow(/UTF-16/i);

    // Missing both spans without missingSpanReason must fail closed
    expect(() =>
      parseQaFinding({
        ...validProtected,
        sourceSpan: null,
        targetSpan: null,
        missingSpanReason: null,
      }),
    ).toThrow(/missingSpanReason/i);

    // Deterministic ordering by side/segment/span/key
    const fLater = parseQaFinding({
      ...validProtected,
      key: 'f-2',
      sourceSpan: { start: 10, end: 13, surface: 'P53' },
      observedSurface: 'P53',
    });
    const sorted = [fLater, validProtected].sort(compareQaFindings);
    expect(sorted[0].key).toBe('f-prot-1');
    expect(sorted[1].key).toBe('f-2');

    // Full AuditResult rejects fabricated scores or extra keys
    expect(() =>
      parseQaAuditResult({
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        engineVersion: 'writing-qa-v1',
        parserVersion: 'txt-utf8-v1',
        matcherVersion: 'ahocorasick-1.0.2-tables-v1',
        auditedAt: '2026-11-30T12:00:00.000Z',
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        libraryRevision: 1,
        selectedExpressionCount: 2,
        excludedExpressionCount: 0,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        inputDigest: 'b'.repeat(64),
        findingBudget: 5000,
        incomplete: false,
        incompleteReason: null,
        coverage: [],
        findings: [validProtected],
        scopedGlossary: [],
        phraseReferences: [],
        conflicts: [],
        limitations: ['Deterministic advisory checks only; not G5 scientific accuracy.'],
        noQualityScoreDisclosure:
          'No scientific accuracy, translation quality, or grammar score is produced.',
        qualityScore: 98, // forbidden unknown field!
      }),
    ).toThrow();
  });
});
