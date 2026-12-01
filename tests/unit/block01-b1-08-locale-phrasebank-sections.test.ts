import { describe, expect, it } from 'vitest';
import { detectEditorialRuleConflicts } from '@/application/editorial-profiles';
import { extractBoundedLocalNgramCandidates } from '@/application/phrasebank-discovery';
import {
  loadWp06PolicyFromWorkspace,
  runEditorialAndPhraseQaCheck,
} from '@/application/writing-qa-editorial';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { parseQaDocument } from '@/application/writing-qa-terminology';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { EditorialRuleRecordSchema } from '@/domain/phrasebank';
import { WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';

const TS = '2026-12-01T00:00:00.000Z';

describe('B1-08: Locale, Phrasebank Nesting, and Section-Aware Editorial QA', () => {
  it('applies Turkish-aware case-insensitive literal matching (İ -> i, I -> ı) with exact UTF-16 spans and conflict detection without cross-colliding I and i across Turkish/English', async () => {
    // 1. Conflict detection for Turkish İ / i vs I / ı
    const trRuleLower = EditorialRuleRecordSchema.parse({
      id: 'tr-r1',
      revision: 0,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'tr' },
      scopeSection: 'all',
      literalTarget: 'istatistiksel',
      preferredReplacement: 'sayımsal',
      caseSensitive: false,
      active: true,
      advisoryOnly: true,
      rationale: 'Lowercase Turkish target.',
      createdAt: TS,
      updatedAt: TS,
    });
    const trRuleUpperI = EditorialRuleRecordSchema.parse({
      id: 'tr-r2',
      revision: 0,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'tr' },
      scopeSection: 'all',
      literalTarget: 'İstatistiksel',
      preferredReplacement: 'niceliksel',
      caseSensitive: false,
      active: true,
      advisoryOnly: true,
      rationale: 'Uppercase dotted İ Turkish target.',
      createdAt: TS,
      updatedAt: TS,
    });
    const trRuleDotlessI = EditorialRuleRecordSchema.parse({
      id: 'tr-r3',
      revision: 0,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'tr' },
      scopeSection: 'all',
      literalTarget: 'Istatistiksel',
      preferredReplacement: 'başka',
      caseSensitive: false,
      active: true,
      advisoryOnly: true,
      rationale: 'Dotless I (ıstatistiksel) must NOT collide with dotted İ/i in Turkish.',
      createdAt: TS,
      updatedAt: TS,
    });

    const conflicts = detectEditorialRuleConflicts([trRuleLower, trRuleUpperI, trRuleDotlessI]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].ruleIds).toEqual(['tr-r1', 'tr-r2']);

    // 2. Dev partition Turkish text: 'limitasyon' rule (caseSensitive: false) matches 'Limitasyon'
    const devPolicy = await loadWp06PolicyFromWorkspace(
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialWorkspace,
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialProfileId,
    );
    const devParsed = parseQaDocument(BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText, 'markdown');
    const devEd = await runEditorialAndPhraseQaCheck({
      policy: devPolicy,
      text: BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText,
      parsedDocument: devParsed,
      language: 'tr',
      section: 'methods',
      side: 'single',
      segmentId: null,
      protectedSpans: [],
      enableEditorial: true,
      enablePhraseCheck: false,
      maxFindings: 100,
    });
    const devLimFinding = devEd.findings.find((f) => f.observedSurface === 'Limitasyon');
    expect(devLimFinding).toBeDefined();
    expect(devLimFinding?.suggestedForm).toBe('kısıtlılık');
    expect(
      BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText.slice(
        devLimFinding!.sourceSpan!.start,
        devLimFinding!.sourceSpan!.end,
      ),
    ).toBe('Limitasyon');

    // 3. Eval partition Turkish text: 'istatistiksel' rule (caseSensitive: false) matches 'İstatistiksel'
    const evalPolicy = await loadWp06PolicyFromWorkspace(
      BLOCK01_SYNTHETIC_EVAL_PARTITION.editorialWorkspace,
      BLOCK01_SYNTHETIC_EVAL_PARTITION.editorialProfileId,
    );
    const evalParsed = parseQaDocument(BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText, 'markdown');
    const evalEd = await runEditorialAndPhraseQaCheck({
      policy: evalPolicy,
      text: BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText,
      parsedDocument: evalParsed,
      language: 'tr',
      section: 'methods',
      side: 'single',
      segmentId: null,
      protectedSpans: [],
      enableEditorial: true,
      enablePhraseCheck: false,
      maxFindings: 100,
    });
    const evalIstFinding = evalEd.findings.find((f) => f.observedSurface === 'İstatistiksel');
    expect(evalIstFinding).toBeDefined();
    expect(evalIstFinding?.suggestedForm).toBe('sayımsal');
    expect(
      BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText.slice(
        evalIstFinding!.sourceSpan!.start,
        evalIstFinding!.sourceSpan!.end,
      ),
    ).toBe('İstatistiksel');
  });

  it('computes nestedInsideLonger in extractBoundedLocalNgramCandidates by contiguous token subsequence rather than character substring', () => {
    // "in group" is a character substring of "within group A", but NOT a token subsequence!
    const text = 'We observed in group responses. We also compared within group A cohorts.';
    const res = extractBoundedLocalNgramCandidates(text, { minN: 2, maxN: 3 });

    const inGroup = res.candidates.find((c) => c.surface === 'in group');
    const withinGroup = res.candidates.find((c) => c.surface === 'within group');
    const withinGroupA = res.candidates.find((c) => c.surface === 'within group A');

    expect(inGroup).toBeDefined();
    expect(withinGroup).toBeDefined();
    expect(withinGroupA).toBeDefined();

    // "within group" IS a strict contiguous token subsequence of "within group A"
    expect(withinGroup?.nestedInsideLonger).toBe(true);
    // "in group" is NOT a token subsequence of "within group A" (only of "in group responses")
    // Let's test a case where "in group" is at sentence end so there is no longer 3-gram containing "in group" as tokens:
    const endText = 'in group. Cohort comparison within group A succeeded.';
    const endRes = extractBoundedLocalNgramCandidates(endText, { minN: 2, maxN: 3 });
    const endInGroup = endRes.candidates.find((c) => c.surface === 'in group');
    expect(endInGroup).toBeDefined();
    expect(endInGroup?.nestedInsideLonger).toBe(false);
  });

  it('segments Whole Manuscript (declaredSection: all) Markdown by IMRaD headings so section-scoped editorial rules apply only inside their matching section ranges without duplicate all-scoped findings', async () => {
    // 1. Dev partition wholeManuscriptMarkdown:
    // # Introduction has "we utilized" (should NOT trigger methods-scoped rule!)
    // # Methods has "we utilized" (SHOULD trigger methods-scoped rule!) and "alveolar bone matrix" (all-scoped rule)
    // # Results has " clearly proved" (SHOULD trigger results-scoped rule!)
    const devPolicy = await loadWp06PolicyFromWorkspace(
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialWorkspace,
      BLOCK01_SYNTHETIC_DEV_PARTITION.editorialProfileId,
    );

    const devAudit = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'all',
        singleText: BLOCK01_SYNTHETIC_DEV_PARTITION.wholeManuscriptMarkdown,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'editorial-policy'],
        libraryRevision: BLOCK01_SYNTHETIC_DEV_PARTITION.overCapSnapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: devPolicy.profileId,
        policyWorkspaceRevision: devPolicy.workspaceRevision,
        policyDigest: devPolicy.policyDigest,
        maxFindings: 500,
      },
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.overCapSnapshot,
      policy: devPolicy,
    });

    const utilizedFindings = devAudit.findings.filter(
      (f) => f.observedSurface.toLowerCase() === 'we utilized',
    );
    // Only the occurrence inside # Methods should fire, NOT the one inside # Introduction!
    expect(utilizedFindings).toHaveLength(1);
    expect(utilizedFindings[0].section).toBe('methods');
    const methodsHeadingIdx =
      BLOCK01_SYNTHETIC_DEV_PARTITION.wholeManuscriptMarkdown.indexOf('# Methods');
    expect(utilizedFindings[0].sourceSpan!.start).toBeGreaterThan(methodsHeadingIdx);

    const provedFindings = devAudit.findings.filter(
      (f) => f.observedSurface.toLowerCase() === ' clearly proved',
    );
    expect(provedFindings).toHaveLength(1);
    expect(provedFindings[0].section).toBe('results');

    // All-scoped rule on 'alveolar bone matrix' fires once (and is protected by B1-02 overCapSnapshot!)
    const overCapEdFindings = devAudit.findings.filter(
      (f) =>
        f.category === 'editorial' &&
        f.observedSurface === BLOCK01_SYNTHETIC_DEV_PARTITION.targetProtectedOverCapSurface,
    );
    expect(overCapEdFindings).toHaveLength(1);
    expect(overCapEdFindings[0].protectedOverlap).toBe(true);
    expect(overCapEdFindings[0].suggestedForm).toBeNull();

    // 2. Eval partition wholeManuscriptMarkdown:
    const evalPolicy = await loadWp06PolicyFromWorkspace(
      BLOCK01_SYNTHETIC_EVAL_PARTITION.editorialWorkspace,
      BLOCK01_SYNTHETIC_EVAL_PARTITION.editorialProfileId,
    );
    const evalAudit = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'all',
        singleText: BLOCK01_SYNTHETIC_EVAL_PARTITION.wholeManuscriptMarkdown,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'editorial-policy'],
        libraryRevision: BLOCK01_SYNTHETIC_EVAL_PARTITION.overCapSnapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: evalPolicy.profileId,
        policyWorkspaceRevision: evalPolicy.workspaceRevision,
        policyDigest: evalPolicy.policyDigest,
        maxFindings: 500,
      },
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.overCapSnapshot,
      policy: evalPolicy,
    });

    const performedFindings = evalAudit.findings.filter(
      (f) => f.observedSurface.toLowerCase() === 'was performed using',
    );
    expect(performedFindings).toHaveLength(1);
    expect(performedFindings[0].section).toBe('methods');

    const showedFindings = evalAudit.findings.filter(
      (f) => f.observedSurface.toLowerCase() === 'undoubtedly showed',
    );
    expect(showedFindings).toHaveLength(1);
    expect(showedFindings[0].section).toBe('results');
  });
});
