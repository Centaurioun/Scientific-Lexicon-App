import { describe, expect, it } from 'vitest';
import { activeCanonicalExpressions, createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';
import {
  inspectLibraryQuality,
  paginateQualityItems,
  QUALITY_INSPECTOR_PAGE_SIZE,
} from '@/application/quality-inspector';

const TS = '2026-11-27T11:00:00.000Z';

describe('WP03 E7: Read-only quality and maintenance inspector', () => {
  it('handles zero-data empty snapshot cleanly with referential integrity PASS and zero findings', () => {
    const empty = createEmptySnapshot();
    const report = inspectLibraryQuality(empty);

    expect(report.referentialIntegrity.status).toBe('valid');
    expect(report.referentialIntegrity.errorMessage).toBeNull();
    expect(report.exactSameConceptDuplicates).toEqual([]);
    expect(report.homonymGroups).toEqual([]);
    expect(report.conceptCoverageItems).toEqual([]);
    expect(report.expressionAdvisoryItems).toEqual([]);
    expect(report.protectedExpressionItems).toEqual([]);
  });

  it('distinguishes exact same-concept duplicate candidates, non-error homonym groups across concepts, EN/TR/undetermined coverage, formula/whitespace flags, and protected expressions', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 9,
      concepts: [
        conceptFixture('c-1', { revision: 2, createdAt: TS, updatedAt: TS }), // EN-only, has exact same-concept duplicate for 'PD' + user-confirmed assertion
        conceptFixture('c-2', { revision: 1, createdAt: TS, updatedAt: TS }), // TR-only + shared homonym 'PD' (alternative role, no preferred role)
        conceptFixture('c-3', { revision: 0, createdAt: TS, updatedAt: TS }), // undetermined language + unspecified role + formula-leading text
      ],
      expressions: [
        expressionFixture('e-1a', 'c-1', 'PD', { revision: 1, role: 'abbreviation', createdAt: TS, updatedAt: TS }),
        expressionFixture('e-1b', 'c-1', 'PD', { role: 'abbreviation', createdAt: TS, updatedAt: TS }),
        expressionFixture('e-1c', 'c-1', 'probing depth', { createdAt: TS, updatedAt: TS }),
        expressionFixture('e-2a', 'c-2', 'PD', { role: 'abbreviation', createdAt: TS, updatedAt: TS }),
        expressionFixture('e-2b', 'c-2', 'Parkinson hastalığı', { language: { kind: 'language', tag: 'tr' }, role: 'alternative', createdAt: TS, updatedAt: TS }),
        expressionFixture('e-3a', 'c-3', '=1+1+TNF-α', { language: { kind: 'undetermined' }, role: 'unspecified', createdAt: TS, updatedAt: TS }),
      ],
      assertions: [
        assertionFixture('a-1a', 'e-1a', 'PD', 1, TS),
      ],
      provenance: [
        provenanceFixture('p-1a', 'e-1a', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-1b', 'e-1b', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-1c', 'e-1c', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-2a', 'e-2a', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-2b', 'e-2b', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-3a', 'e-3a', { kind: 'manual', createdAt: TS }),
      ],
    };

    const report = inspectLibraryQuality(snapshot);

    expect(report.referentialIntegrity.status).toBe('valid');

    // 1. Exact same-concept duplicate: c-1 has two identical ('PD', 'en', 'abbreviation') expressions e-1a and e-1b
    expect(report.exactSameConceptDuplicates).toHaveLength(1);
    expect(report.exactSameConceptDuplicates[0]).toMatchObject({
      conceptId: 'c-1',
      text: 'PD',
      language: 'en',
      role: 'abbreviation',
      expressionIds: ['e-1a', 'e-1b'],
    });

    // 2. Homonym group across distinct concepts (informational, NOT an error by itself): 'PD' appears in c-1 and c-2
    expect(report.homonymGroups).toHaveLength(1);
    expect(report.homonymGroups[0]).toMatchObject({
      surface: 'PD',
      conceptIds: ['c-1', 'c-2'],
      isError: false,
    });

    // 3. Concept coverage items: c-1 missing TR, c-2 missing preferred form, c-3 missing both EN and TR
    const covC1 = report.conceptCoverageItems.find((i) => i.conceptId === 'c-1');
    expect(covC1?.flags).toContain('MISSING_TR_EXPRESSION');
    expect(covC1?.flags).not.toContain('NO_PREFERRED_EXPRESSION');

    const covC2 = report.conceptCoverageItems.find((i) => i.conceptId === 'c-2');
    expect(covC2?.flags).toContain('NO_PREFERRED_EXPRESSION');

    const covC3 = report.conceptCoverageItems.find((i) => i.conceptId === 'c-3');
    expect(covC3?.flags).toContain('MISSING_EN_EXPRESSION');
    expect(covC3?.flags).toContain('MISSING_TR_EXPRESSION');
    expect(covC3?.flags).toContain('NO_PREFERRED_EXPRESSION');

    // 4. Expression advisory items: e-3a has UNDETERMINED_LANGUAGE, UNSPECIFIED_ROLE, FORMULA_LEADING_TEXT
    const advE3 = report.expressionAdvisoryItems.find((i) => i.expressionId === 'e-3a');
    expect(advE3?.flags).toEqual([
      'UNDETERMINED_LANGUAGE',
      'UNSPECIFIED_ROLE',
      'FORMULA_LEADING_TEXT',
    ]);

    // 5. Protected expression inventory: e-1a is user-confirmed protected
    expect(report.protectedExpressionItems).toHaveLength(1);
    expect(report.protectedExpressionItems[0]).toMatchObject({
      expressionId: 'e-1a',
      conceptId: 'c-1',
      text: 'PD',
      assertionId: 'a-1a',
    });
  });

  it('surfaces canonical parser/referential integrity failures fail-closed without attempting automatic repair and supports bounded pagination at scale', () => {
    // 1. Corrupted snapshot (orphan expression pointing to missing concept) fails closed
    const corrupted = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [],
      expressions: [
        expressionFixture('e-orphan', 'c-missing', 'Orphan term', { createdAt: TS, updatedAt: TS }),
      ],
    };

    const badReport = inspectLibraryQuality(corrupted);
    expect(badReport.referentialIntegrity.status).toBe('invalid-fail-closed');
    expect(badReport.referentialIntegrity.errorMessage).toMatch(/Orphan expression/i);
    expect(badReport.exactSameConceptDuplicates).toEqual([]);

    // 2. Bounded scale: 2,500 concepts / 5,000 expressions inspected deterministically + paginated at 50 items per page
    const concepts = [];
    const expressions = [];
    const provenance = [];
    for (let i = 0; i < 2500; i += 1) {
      const cid = `c-${String(i).padStart(5, '0')}`;
      const eid1 = `e-${String(i).padStart(5, '0')}-en`;
      const eid2 = `e-${String(i).padStart(5, '0')}-tr`;
      concepts.push(conceptFixture(cid, { revision: 1, createdAt: TS, updatedAt: TS }));
      expressions.push(expressionFixture(eid1, cid, `Term_EN_${i}`, { createdAt: TS, updatedAt: TS }));
      expressions.push(expressionFixture(eid2, cid, `Term_TR_${i}`, { language: { kind: 'language', tag: 'tr' }, role: 'unspecified', createdAt: TS, updatedAt: TS }));
      provenance.push(provenanceFixture(`p-${eid1}`, eid1, { kind: 'manual', createdAt: TS }));
      provenance.push(provenanceFixture(`p-${eid2}`, eid2, { kind: 'manual', createdAt: TS }));
    }

    const scaleSnap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 100,
      concepts,
      expressions,
      provenance,
    };

    const scaleReport = inspectLibraryQuality(scaleSnap);
    expect(scaleReport.referentialIntegrity.status).toBe('valid');
    expect(scaleReport.expressionAdvisoryItems).toHaveLength(2500);

    const page1 = paginateQualityItems(scaleReport.expressionAdvisoryItems, 1, QUALITY_INSPECTOR_PAGE_SIZE);
    expect(page1.items).toHaveLength(50);
    expect(page1.totalItems).toBe(2500);
    expect(page1.totalPages).toBe(50);
    expect(page1.currentPage).toBe(1);
  });

  it('defaults to active-only concepts and expressions and supports opt-in includeInactive history parity with deterministic ordering', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 12,
      concepts: [
        // Active concept with active EN preferred + only deprecated TR -> must flag MISSING_TR_EXPRESSION in active mode
        // Also has an archived duplicate of 'stem cell' and an archived advisory expression
        conceptFixture('c-active-1', { revision: 2, createdAt: TS, updatedAt: TS }),
        // Active concept with active EN + active TR (healthy)
        conceptFixture('c-active-2', { revision: 1, createdAt: TS, updatedAt: TS }),
        // Archived concept with archived expression sharing surface 'stem cell' (would create false homonym + advisory)
        conceptFixture('c-archived', {
          revision: 2,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        // Merged concept with zero expressions (would create false EMPTY_CONCEPT / MISSING_* flags)
        conceptFixture('c-merged', {
          revision: 2,
          lifecycleStatus: 'merged',
          mergedIntoConceptId: 'c-active-2',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-a1-en-active', 'c-active-1', 'stem cell', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-a1-en-archived-dup', 'c-active-1', 'stem cell', {
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-a1-tr-deprecated', 'c-active-1', 'kök hücre', {
          language: { kind: 'language', tag: 'tr' },
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-a1-adv-archived', 'c-active-1', '=bad-formula', {
          language: { kind: 'undetermined' },
          role: 'unspecified',
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-a2-en', 'c-active-2', 'probing depth', {
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-a2-tr', 'c-active-2', 'sondalama derinliği', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-arch-en', 'c-archived', 'stem cell', {
          lifecycleStatus: 'archived',
          role: 'unspecified',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-a1-en-active', { createdAt: TS }),
        provenanceFixture('p-2', 'e-a1-en-archived-dup', { createdAt: TS }),
        provenanceFixture('p-3', 'e-a1-tr-deprecated', { createdAt: TS }),
        provenanceFixture('p-4', 'e-a1-adv-archived', { createdAt: TS }),
        provenanceFixture('p-5', 'e-a2-en', { createdAt: TS }),
        provenanceFixture('p-6', 'e-a2-tr', { createdAt: TS }),
        provenanceFixture('p-7', 'e-arch-en', { createdAt: TS }),
      ],
    };

    // Default: active-only mode (includeInactive: false)
    const activeReport = inspectLibraryQuality(snapshot);
    expect(activeReport.referentialIntegrity.status).toBe('valid');
    expect(activeReport.includeInactive).toBe(false);
    expect(activeReport.totalConcepts).toBe(4);
    expect(activeReport.activeConcepts).toBe(2);
    expect(activeReport.totalExpressions).toBe(7);
    expect(activeReport.activeExpressions).toBe(3);

    // No false duplicate from archived 'stem cell', no false homonym from c-archived, no advisories from archived expressions
    expect(activeReport.exactSameConceptDuplicates).toEqual([]);
    expect(activeReport.homonymGroups).toEqual([]);
    expect(activeReport.expressionAdvisoryItems).toEqual([]);

    // c-active-1's only TR expression is deprecated -> flagged MISSING_TR_EXPRESSION
    // c-archived and c-merged are excluded from active coverage alerts
    expect(activeReport.conceptCoverageItems.map((item) => item.conceptId)).toEqual(['c-active-1']);
    expect(activeReport.conceptCoverageItems[0]).toMatchObject({
      conceptId: 'c-active-1',
      expressionCount: 1,
      enCount: 1,
      trCount: 0,
      flags: ['MISSING_TR_EXPRESSION'],
    });

    // Opt-in history mode (includeInactive: true)
    const historyReport = inspectLibraryQuality(snapshot, { includeInactive: true });
    expect(historyReport.referentialIntegrity.status).toBe('valid');
    expect(historyReport.includeInactive).toBe(true);
    expect(historyReport.totalConcepts).toBe(4);
    expect(historyReport.activeConcepts).toBe(2);
    expect(historyReport.totalExpressions).toBe(7);
    expect(historyReport.activeExpressions).toBe(3);

    // Historical duplicate, homonym, advisories, and inactive concepts are all surfaced in deterministic code-unit order
    expect(historyReport.exactSameConceptDuplicates).toHaveLength(1);
    expect(historyReport.exactSameConceptDuplicates[0]).toMatchObject({
      conceptId: 'c-active-1',
      text: 'stem cell',
      expressionIds: ['e-a1-en-active', 'e-a1-en-archived-dup'],
    });
    expect(historyReport.homonymGroups).toHaveLength(1);
    expect(historyReport.homonymGroups[0]).toMatchObject({
      surface: 'stem cell',
      conceptIds: ['c-active-1', 'c-archived'],
    });
    expect(historyReport.expressionAdvisoryItems.map((item) => item.expressionId)).toEqual([
      'e-a1-adv-archived',
      'e-arch-en',
    ]);
    // c-active-1 now sees its deprecated TR expression in history mode; c-archived and c-merged appear in coverage
    expect(historyReport.conceptCoverageItems.map((item) => item.conceptId)).toEqual([
      'c-archived',
      'c-merged',
    ]);
    expect(historyReport.conceptCoverageItems.find((i) => i.conceptId === 'c-merged')?.flags).toEqual([
      'EMPTY_CONCEPT',
      'MISSING_EN_EXPRESSION',
      'MISSING_TR_EXPRESSION',
      'NO_PREFERRED_EXPRESSION',
    ]);
  });

  it('uses canonical isExpressionProtected so revoked and value-mismatched assertions are never listed as actively protected', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 5,
      concepts: [
        conceptFixture('c-1', { revision: 2, createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived', {
          revision: 2,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-active-protected', 'c-1', 'osteointegration', {
          revision: 2,
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-revoked-only', 'c-1', 'periodontitis', {
          revision: 2,
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-mismatched-value', 'c-1', 'alveolar crest', {
          revision: 2,
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-archived-active-assertion', 'c-archived', 'retired term', {
          revision: 2,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      assertions: [
        // Revoked historical assertion on e-active-protected (must NOT be listed)
        {
          ...assertionFixture('a-1-revoked', 'e-active-protected', 'osteointegration', 1, TS),
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Superseded during review',
        },
        // Valid active assertion on e-active-protected (MUST be listed)
        assertionFixture('a-2-active', 'e-active-protected', 'osteointegration', 2, TS),
        // Revoked assertion on e-revoked-only (must NOT be listed)
        {
          ...assertionFixture('a-3-revoked', 'e-revoked-only', 'periodontitis', 1, TS),
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Revoked by curator',
        },
        // Value-mismatched active assertion on e-mismatched-value (must NOT be listed)
        assertionFixture('a-4-stale-value', 'e-mismatched-value', 'alveolar bone', 1, TS),
        // Active assertion on an archived expression (excluded in active mode, visible in includeInactive mode)
        assertionFixture('a-5-archived-expr', 'e-archived-active-assertion', 'retired term', 2, TS),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-active-protected', { createdAt: TS }),
        provenanceFixture('p-2', 'e-revoked-only', { createdAt: TS }),
        provenanceFixture('p-3', 'e-mismatched-value', { createdAt: TS }),
        provenanceFixture('p-4', 'e-archived-active-assertion', { createdAt: TS }),
      ],
    };

    const activeReport = inspectLibraryQuality(snapshot);
    expect(activeReport.referentialIntegrity.status).toBe('valid');
    expect(activeReport.protectedExpressionItems).toEqual([
      {
        expressionId: 'e-active-protected',
        conceptId: 'c-1',
        text: 'osteointegration',
        assertionId: 'a-2-active',
        actor: 'local-user',
        assertedAt: TS,
        lifecycleStatus: 'active',
        conceptLifecycleStatus: 'active',
        assertionStatus: 'active',
      },
    ]);

    const historyReport = inspectLibraryQuality(snapshot, { includeInactive: true });
    expect(historyReport.referentialIntegrity.status).toBe('valid');
    expect(historyReport.protectedExpressionItems.map((item) => item.assertionId)).toEqual([
      'a-2-active',
      'a-5-archived-expr',
    ]);
    expect(historyReport.protectedExpressionItems[1]).toMatchObject({
      expressionId: 'e-archived-active-assertion',
      conceptId: 'c-archived',
      assertionId: 'a-5-archived-expr',
      lifecycleStatus: 'archived',
      conceptLifecycleStatus: 'archived',
      assertionStatus: 'active',
    });
  });

  it('fails closed on inactive-parent/active-child snapshots in both active and history modes, preserving whole-snapshot integrity validation', () => {
    const invalidSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 14,
      concepts: [
        conceptFixture('c-archived-parent', {
          revision: 2,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-active-child', 'c-archived-parent', 'orphaned active term', {
          lifecycleStatus: 'active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      provenance: [provenanceFixture('p-1', 'e-active-child', { createdAt: TS })],
    };

    const activeReport = inspectLibraryQuality(invalidSnapshot);
    expect(activeReport.referentialIntegrity.status).toBe('invalid-fail-closed');
    expect(activeReport.referentialIntegrity.errorMessage).toMatch(
      /Active expression e-active-child cannot belong to inactive concept c-archived-parent/i
    );
    expect(activeReport.activeExpressions).toBe(0);
    expect(activeReport.exactSameConceptDuplicates).toEqual([]);
    expect(activeReport.protectedExpressionItems).toEqual([]);

    const historyReport = inspectLibraryQuality(invalidSnapshot, { includeInactive: true });
    expect(historyReport.referentialIntegrity.status).toBe('invalid-fail-closed');
    expect(historyReport.referentialIntegrity.errorMessage).toMatch(
      /Active expression e-active-child cannot belong to inactive concept c-archived-parent/i
    );
    expect(historyReport.activeExpressions).toBe(0);
  });

  it('reconciles activeExpressions with activeCanonicalExpressions and propagates historical lifecycle and assertion statuses across all five report categories', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 15,
      concepts: [
        conceptFixture('c-active', { revision: 2, createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived-parent', {
          revision: 2,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        conceptFixture('c-merged-parent', {
          revision: 2,
          lifecycleStatus: 'merged',
          mergedIntoConceptId: 'c-active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        // Active parent + active expressions + deprecated duplicate
        expressionFixture('e-active-en', 'c-active', 'PD', {
          revision: 1,
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-deprecated-dup', 'c-active', 'PD', {
          revision: 1,
          role: 'preferred',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-active-tr', 'c-active', 'sondalama derinliği', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        // Archived concept with archived duplicate expressions + homonym 'PD' + advisory + active assertion
        expressionFixture('e-archived-1', 'c-archived-parent', 'PD', {
          revision: 1,
          lifecycleStatus: 'archived',
          role: 'unspecified',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-archived-2', 'c-archived-parent', 'PD', {
          revision: 1,
          lifecycleStatus: 'archived',
          role: 'unspecified',
          createdAt: TS,
          updatedAt: TS,
        }),
        // Merged concept with deprecated expression carrying advisory + active assertion
        expressionFixture('e-merged-1', 'c-merged-parent', '=legacy', {
          revision: 1,
          lifecycleStatus: 'deprecated',
          language: { kind: 'undetermined' },
          role: 'unspecified',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      assertions: [
        assertionFixture('a-active', 'e-active-en', 'PD', 1, TS),
        assertionFixture('a-archived-expr', 'e-archived-1', 'PD', 1, TS),
        assertionFixture('a-merged-expr', 'e-merged-1', '=legacy', 1, TS),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-active-en', { createdAt: TS }),
        provenanceFixture('p-2', 'e-deprecated-dup', { createdAt: TS }),
        provenanceFixture('p-3', 'e-active-tr', { createdAt: TS }),
        provenanceFixture('p-4', 'e-archived-1', { createdAt: TS }),
        provenanceFixture('p-5', 'e-archived-2', { createdAt: TS }),
        provenanceFixture('p-6', 'e-merged-1', { createdAt: TS }),
      ],
    };

    const canonicalActiveCount = activeCanonicalExpressions(snapshot).length;
    expect(canonicalActiveCount).toBe(2);

    // Default active-only mode: denominator and scoped diagnostics match activeCanonicalExpressions
    const activeReport = inspectLibraryQuality(snapshot);
    expect(activeReport.referentialIntegrity.status).toBe('valid');
    expect(activeReport.totalConcepts).toBe(3);
    expect(activeReport.activeConcepts).toBe(1);
    expect(activeReport.totalExpressions).toBe(6);
    expect(activeReport.activeExpressions).toBe(canonicalActiveCount);
    expect(activeReport.exactSameConceptDuplicates).toEqual([]);
    expect(activeReport.homonymGroups).toEqual([]);
    expect(activeReport.conceptCoverageItems).toEqual([]);
    expect(activeReport.expressionAdvisoryItems).toEqual([]);
    expect(activeReport.protectedExpressionItems.map((i) => i.expressionId)).toEqual(['e-active-en']);

    // History mode: activeExpressions denominator remains reconciled with activeCanonicalExpressions
    // while historical items carry concept and expression lifecycle statuses for badge rendering
    const historyReport = inspectLibraryQuality(snapshot, { includeInactive: true });
    expect(historyReport.referentialIntegrity.status).toBe('valid');
    expect(historyReport.activeExpressions).toBe(canonicalActiveCount);
    expect(historyReport.totalExpressions).toBe(6);

    expect(historyReport.exactSameConceptDuplicates).toEqual([
      expect.objectContaining({
        conceptId: 'c-active',
        text: 'PD',
        lifecycleStatus: 'active',
        expressionIds: ['e-active-en', 'e-deprecated-dup'],
        expressionLifecycleStatuses: {
          'e-active-en': 'active',
          'e-deprecated-dup': 'deprecated',
        },
      }),
      expect.objectContaining({
        conceptId: 'c-archived-parent',
        text: 'PD',
        lifecycleStatus: 'archived',
        expressionIds: ['e-archived-1', 'e-archived-2'],
        expressionLifecycleStatuses: {
          'e-archived-1': 'archived',
          'e-archived-2': 'archived',
        },
      }),
    ]);

    expect(historyReport.homonymGroups).toEqual([
      expect.objectContaining({
        surface: 'PD',
        conceptIds: ['c-active', 'c-archived-parent'],
        lifecycleStatus: 'active',
        conceptLifecycleStatuses: {
          'c-active': 'active',
          'c-archived-parent': 'archived',
        },
        expressionLifecycleStatuses: ['active', 'archived', 'deprecated'],
      }),
    ]);

    expect(
      historyReport.conceptCoverageItems.map((i) => ({
        conceptId: i.conceptId,
        lifecycleStatus: i.lifecycleStatus,
      }))
    ).toEqual([
      { conceptId: 'c-archived-parent', lifecycleStatus: 'archived' },
      { conceptId: 'c-merged-parent', lifecycleStatus: 'merged' },
    ]);

    expect(historyReport.expressionAdvisoryItems).toEqual([
      expect.objectContaining({
        expressionId: 'e-archived-1',
        conceptId: 'c-archived-parent',
        lifecycleStatus: 'archived',
        conceptLifecycleStatus: 'archived',
      }),
      expect.objectContaining({
        expressionId: 'e-archived-2',
        conceptId: 'c-archived-parent',
        lifecycleStatus: 'archived',
        conceptLifecycleStatus: 'archived',
      }),
      expect.objectContaining({
        expressionId: 'e-merged-1',
        conceptId: 'c-merged-parent',
        lifecycleStatus: 'deprecated',
        conceptLifecycleStatus: 'merged',
      }),
    ]);

    expect(historyReport.protectedExpressionItems).toEqual([
      expect.objectContaining({
        expressionId: 'e-active-en',
        conceptId: 'c-active',
        lifecycleStatus: 'active',
        conceptLifecycleStatus: 'active',
        assertionStatus: 'active',
      }),
      expect.objectContaining({
        expressionId: 'e-archived-1',
        conceptId: 'c-archived-parent',
        lifecycleStatus: 'archived',
        conceptLifecycleStatus: 'archived',
        assertionStatus: 'active',
      }),
      expect.objectContaining({
        expressionId: 'e-merged-1',
        conceptId: 'c-merged-parent',
        lifecycleStatus: 'deprecated',
        conceptLifecycleStatus: 'merged',
        assertionStatus: 'active',
      }),
    ]);
  });
});
