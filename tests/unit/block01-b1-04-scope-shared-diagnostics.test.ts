import { describe, expect, it } from 'vitest';
import { discoverMissingFieldTasks } from '@/application/enrichment-tasks';
import {
  hasFormulaLeadingChar,
  inspectLibraryQuality,
} from '@/application/quality-inspector';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import { selectBoundedCanonicalExpressions } from '@/application/writing-qa-terminology';
import { createEmptySnapshot, type Concept, type Expression, type LibrarySnapshot } from '@/domain/schema';

const TS = '2026-12-01T00:00:00.000Z';

describe('B1-04: Concept-Coherent Scope, Shared Symbols, and Diagnostics', () => {
  it('separates { kind: "shared" } symbols from undetermined language in Quality Inspector and Enrichment Tasks without false missing-EN/TR flags', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        { id: 'c-shared-p53', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-en-natural', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-p53',
          conceptId: 'c-shared-p53',
          revision: 0,
          text: 'p53',
          language: { kind: 'shared' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-en-stem',
          conceptId: 'c-en-natural',
          revision: 0,
          text: 'stem cell',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      assertions: [
        {
          id: 'a-p53',
          expressionId: 'e-p53',
          field: 'text',
          value: 'p53',
          recordRevision: 0,
          kind: 'user-confirmed',
          actor: 'local-user',
          assertedAt: TS,
        },
      ],
      provenance: [
        { id: 'p-p53', expressionId: 'e-p53', kind: 'manual', createdAt: TS, source: null },
        { id: 'p-en-stem', expressionId: 'e-en-stem', kind: 'manual', createdAt: TS, source: null },
      ],
    };

    const report = inspectLibraryQuality(snapshot);
    expect(report.referentialIntegrity.status).toBe('valid');

    // Pure shared-symbol concept c-shared-p53 has preferred role and user-confirmed assertion -> 0 missing-language flags!
    const sharedCov = report.conceptCoverageItems.find((c) => c.conceptId === 'c-shared-p53');
    expect(sharedCov).toBeUndefined();

    // Natural-language EN-only concept c-en-natural still flags MISSING_TR_EXPRESSION and has sharedCount = 0
    const enCov = report.conceptCoverageItems.find((c) => c.conceptId === 'c-en-natural');
    expect(enCov).toBeDefined();
    expect(enCov?.sharedCount).toBe(0);
    expect(enCov?.undeterminedCount).toBe(0);
    expect(enCov?.flags).toEqual(['MISSING_TR_EXPRESSION']);

    // Enrichment task discovery does not flag pure shared-symbol concept c-shared-p53 as missing-en or missing-tr
    const tasks = discoverMissingFieldTasks(snapshot, { taskKind: 'all' });
    const p53Task = tasks.items.find((i) => i.conceptId === 'c-shared-p53');
    expect(p53Task).toBeUndefined();
  });

  it('aligns hasFormulaLeadingChar in Quality Inspector with CSV export formula trigger regex (leading whitespace before =, +, -, @, tab, CR, LF)', () => {
    expect(hasFormulaLeadingChar('=SUM(A1:A2)')).toBe(true);
    expect(hasFormulaLeadingChar('   =SUM(A1:A2)')).toBe(true);
    expect(hasFormulaLeadingChar('  +cmd')).toBe(true);
    expect(hasFormulaLeadingChar('  -cmd')).toBe(true);
    expect(hasFormulaLeadingChar('  @import')).toBe(true);
    expect(hasFormulaLeadingChar('\n=cmd')).toBe(true);
    expect(hasFormulaLeadingChar('TNF-α')).toBe(false);
  });

  it('keeps concepts coherent under the 1,000-expression cap and emits bilingual-cannot-assess (not bilingual-missing-target-term) when target expressions of a concept are excluded from scope', async () => {
    const concepts: Concept[] = [];
    const expressions: Expression[] = [];

    // 500 filler concepts with 2 expressions each = 1,000 expressions
    for (let i = 1; i <= 500; i += 1) {
      const cid = `c-fill-${String(i).padStart(4, '0')}`;
      concepts.push({ id: cid, revision: 0, createdAt: TS, updatedAt: TS });
      expressions.push(
        {
          id: `e-fill-${String(i).padStart(4, '0')}-a`,
          conceptId: cid,
          revision: 0,
          text: `filler term en ${i}`,
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: `e-fill-${String(i).padStart(4, '0')}-b`,
          conceptId: cid,
          revision: 0,
          text: `dolgu terim tr ${i}`,
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
      );
    }

    // Concept 501 has both EN and TR expressions
    concepts.push({ id: 'c-z-target', revision: 0, createdAt: TS, updatedAt: TS });
    expressions.push(
      {
        id: 'e-z-en',
        conceptId: 'c-z-target',
        revision: 0,
        text: 'alveolar bone graft',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-z-tr',
        conceptId: 'c-z-target',
        revision: 0,
        text: 'alveoler kemik grefti',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    );

    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts,
      expressions,
    };

    // Case A: Explicit selectedExpressionIds includes source EN expression ('e-z-en') but excludes target TR expression ('e-z-tr')
    // Paired QA must emit bilingual-cannot-assess (not bilingual-missing-target-term!) because target expression was excluded by scope.
    const biOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      selectedExpressionIds: ['e-z-en'],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 50,
      segments: [
        {
          id: 'seg-1',
          section: 'methods',
          sourceText: 'We placed an alveolar bone graft in the defect.',
          targetText: 'Defekte alveoler kemik grefti yerleştirdik.',
        },
      ],
    });

    const missingTargetFindings = biOut.findings.filter(
      (f) => f.kind === 'bilingual-missing-target-term',
    );
    expect(missingTargetFindings).toHaveLength(0);

    const cannotAssessFindings = biOut.findings.filter(
      (f) => f.kind === 'bilingual-cannot-assess' && f.conceptIds.includes('c-z-target'),
    );
    expect(cannotAssessFindings).toHaveLength(1);
    expect(cannotAssessFindings[0].rationale).toMatch(/excluded|scope/i);

    // Case B: Concept-coherent scoping prioritizes user-confirmed concepts whole so their EN+TR pairs stay together
    const snapshotWithProtectedTarget: LibrarySnapshot = {
      ...snapshot,
      assertions: [
        {
          id: 'a-z-en',
          expressionId: 'e-z-en',
          field: 'text',
          value: 'alveolar bone graft',
          recordRevision: 0,
          kind: 'user-confirmed',
          actor: 'local-user',
          assertedAt: TS,
        },
      ],
    };
    const scoped = selectBoundedCanonicalExpressions(snapshotWithProtectedTarget, null);
    const selectedIds = new Set(scoped.selected.map((e) => e.id));
    // Both e-z-en AND its sibling e-z-tr in the same concept are selected together!
    expect(selectedIds.has('e-z-en')).toBe(true);
    expect(selectedIds.has('e-z-tr')).toBe(true);
  });
});
