import { describe, expect, it } from 'vitest';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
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

  it('propagates per-record lifecycle statuses, parent concept statuses, and separates historical assertion status from effective protection without altering existing default counts', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 12,
      concepts: [
        conceptFixture('c-active', { revision: 2, createdAt: TS, updatedAt: TS }),
        conceptFixture('c-archived', {
          revision: 1,
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        conceptFixture('c-merged', {
          revision: 1,
          lifecycleStatus: 'merged',
          mergedIntoConceptId: 'c-active',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      expressions: [
        // Active concept with an active expression + deprecated exact duplicate + active/revoked/stale assertions
        expressionFixture('e-active-1', 'c-active', 'PD', {
          revision: 2,
          role: 'abbreviation',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-deprecated-dup', 'c-active', 'PD', {
          revision: 1,
          role: 'abbreviation',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-active-pref', 'c-active', 'probing depth', {
          revision: 2,
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        // Archived concept with archived duplicate expressions + homonym 'PD' + advisory flag
        expressionFixture('e-arch-1', 'c-archived', 'PD', {
          revision: 1,
          role: 'unspecified',
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-arch-2', 'c-archived', 'PD', {
          role: 'unspecified',
          lifecycleStatus: 'archived',
          createdAt: TS,
          updatedAt: TS,
        }),
        // Merged concept with deprecated expression carrying advisory flag + active matching assertion on inactive parent
        expressionFixture('e-merged-1', 'c-merged', '=legacy', {
          revision: 1,
          language: { kind: 'undetermined' },
          role: 'unspecified',
          lifecycleStatus: 'deprecated',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      assertions: [
        // 1. Effectively protected: active assertion matching current text on active expression & active concept
        assertionFixture('a-active', 'e-active-1', 'PD', 2, TS),
        // 2. Stale-value assertion: historical status is still 'active', but value no longer matches current text
        assertionFixture('a-stale', 'e-active-pref', 'probing depth (old)', 1, TS),
        // 3. Revoked assertion on deprecated expression under active concept
        {
          ...assertionFixture('a-revoked', 'e-deprecated-dup', 'PD', 1, TS),
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Superseded during curation',
        },
        // 4. Revoked assertion on archived expression under archived parent concept
        {
          ...assertionFixture('a-arch-revoked', 'e-arch-1', 'PD', 0, TS),
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Archived expression',
        },
        // 5. Historical active assertion matching text, but expression is deprecated and parent concept is merged
        assertionFixture('a-inactive-parent', 'e-merged-1', '=legacy', 1, TS),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-active-1', { createdAt: TS }),
        provenanceFixture('p-2', 'e-deprecated-dup', { createdAt: TS }),
        provenanceFixture('p-3', 'e-active-pref', { createdAt: TS }),
        provenanceFixture('p-4', 'e-arch-1', { createdAt: TS }),
        provenanceFixture('p-5', 'e-arch-2', { createdAt: TS }),
        provenanceFixture('p-6', 'e-merged-1', { createdAt: TS }),
      ],
    };

    const report = inspectLibraryQuality(snapshot);
    expect(report.referentialIntegrity.status).toBe('valid');

    // 1. Exact same-concept duplicates preserve counts and expose concept + expression lifecycle statuses
    expect(report.exactSameConceptDuplicates).toHaveLength(2);
    const activeDup = report.exactSameConceptDuplicates.find((i) => i.conceptId === 'c-active');
    expect(activeDup).toMatchObject({
      conceptId: 'c-active',
      lifecycleStatus: 'active',
      expressionIds: ['e-active-1', 'e-deprecated-dup'],
      expressionLifecycleStatuses: {
        'e-active-1': 'active',
        'e-deprecated-dup': 'deprecated',
      },
    });
    const archivedDup = report.exactSameConceptDuplicates.find((i) => i.conceptId === 'c-archived');
    expect(archivedDup).toMatchObject({
      conceptId: 'c-archived',
      lifecycleStatus: 'archived',
      expressionIds: ['e-arch-1', 'e-arch-2'],
      expressionLifecycleStatuses: {
        'e-arch-1': 'archived',
        'e-arch-2': 'archived',
      },
    });

    // 2. Mixed homonym groups expose per-record concept & expression statuses without a misleading group aggregate
    expect(report.homonymGroups).toHaveLength(1);
    const homonym = report.homonymGroups[0];
    expect('lifecycleStatus' in homonym).toBe(false);
    expect(homonym).toMatchObject({
      surface: 'PD',
      conceptIds: ['c-active', 'c-archived'],
      expressionIds: ['e-active-1', 'e-arch-1', 'e-arch-2', 'e-deprecated-dup'],
      conceptLifecycleStatuses: {
        'c-active': 'active',
        'c-archived': 'archived',
      },
      expressionLifecycleStatuses: {
        'e-active-1': 'active',
        'e-arch-1': 'archived',
        'e-arch-2': 'archived',
        'e-deprecated-dup': 'deprecated',
      },
      expressions: [
        { expressionId: 'e-active-1', conceptId: 'c-active', lifecycleStatus: 'active', conceptLifecycleStatus: 'active' },
        { expressionId: 'e-deprecated-dup', conceptId: 'c-active', lifecycleStatus: 'deprecated', conceptLifecycleStatus: 'active' },
        { expressionId: 'e-arch-1', conceptId: 'c-archived', lifecycleStatus: 'archived', conceptLifecycleStatus: 'archived' },
        { expressionId: 'e-arch-2', conceptId: 'c-archived', lifecycleStatus: 'archived', conceptLifecycleStatus: 'archived' },
      ],
    });

    // 3. Concept coverage items propagate concept lifecycleStatus (active, archived, merged)
    expect(report.conceptCoverageItems).toHaveLength(3);
    expect(report.conceptCoverageItems.find((i) => i.conceptId === 'c-active')?.lifecycleStatus).toBe('active');
    expect(report.conceptCoverageItems.find((i) => i.conceptId === 'c-archived')?.lifecycleStatus).toBe('archived');
    expect(report.conceptCoverageItems.find((i) => i.conceptId === 'c-merged')?.lifecycleStatus).toBe('merged');

    // 4. Expression advisory items propagate both expression lifecycleStatus and parent conceptLifecycleStatus
    expect(report.expressionAdvisoryItems.find((i) => i.expressionId === 'e-arch-1')).toMatchObject({
      lifecycleStatus: 'archived',
      conceptLifecycleStatus: 'archived',
    });
    expect(report.expressionAdvisoryItems.find((i) => i.expressionId === 'e-merged-1')).toMatchObject({
      lifecycleStatus: 'deprecated',
      conceptLifecycleStatus: 'merged',
    });

    // 5. Protected expression items separate historical assertionStatus from effective protection
    expect(report.protectedExpressionItems).toHaveLength(5);
    expect(report.protectedExpressionItems.find((i) => i.assertionId === 'a-active')).toMatchObject({
      expressionId: 'e-active-1',
      lifecycleStatus: 'active',
      conceptLifecycleStatus: 'active',
      assertionStatus: 'active',
      assertionValueMatchesText: true,
      isEffectivelyProtected: true,
      effectiveProtectionStatus: 'effective',
    });
    expect(report.protectedExpressionItems.find((i) => i.assertionId === 'a-stale')).toMatchObject({
      expressionId: 'e-active-pref',
      lifecycleStatus: 'active',
      conceptLifecycleStatus: 'active',
      assertionStatus: 'active',
      assertionValueMatchesText: false,
      isEffectivelyProtected: false,
      effectiveProtectionStatus: 'stale-value',
    });
    expect(report.protectedExpressionItems.find((i) => i.assertionId === 'a-revoked')).toMatchObject({
      expressionId: 'e-deprecated-dup',
      lifecycleStatus: 'deprecated',
      conceptLifecycleStatus: 'active',
      assertionStatus: 'revoked',
      assertionValueMatchesText: true,
      isEffectivelyProtected: false,
      effectiveProtectionStatus: 'revoked',
    });
    expect(report.protectedExpressionItems.find((i) => i.assertionId === 'a-arch-revoked')).toMatchObject({
      expressionId: 'e-arch-1',
      lifecycleStatus: 'archived',
      conceptLifecycleStatus: 'archived',
      assertionStatus: 'revoked',
      assertionValueMatchesText: true,
      isEffectivelyProtected: false,
      effectiveProtectionStatus: 'revoked',
    });
    expect(report.protectedExpressionItems.find((i) => i.assertionId === 'a-inactive-parent')).toMatchObject({
      expressionId: 'e-merged-1',
      lifecycleStatus: 'deprecated',
      conceptLifecycleStatus: 'merged',
      assertionStatus: 'active',
      assertionValueMatchesText: true,
      isEffectivelyProtected: false,
      effectiveProtectionStatus: 'inactive-record',
    });
  });
});
