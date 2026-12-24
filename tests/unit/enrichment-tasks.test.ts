import { describe, expect, it } from 'vitest';
import {
  discoverMissingFieldTasks,
  ENRICHMENT_TASK_MAX_PAGE_SIZE,
  ENRICHMENT_TASK_MAX_TARGETS,
  selectEnrichmentTargets,
} from '@/application/enrichment-tasks';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-27T12:00:00.000Z';

function makeTestSnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    libraryRevision: 4,
    concepts: [
      conceptFixture('c-en-only', { revision: 1, createdAt: TS }),
      conceptFixture('c-tr-only', { revision: 2, createdAt: TS }),
      conceptFixture('c-shared-unspec', { createdAt: TS }),
      conceptFixture('c-homonym-a', { revision: 3, createdAt: TS }),
      conceptFixture('c-homonym-b', { createdAt: TS }),
      conceptFixture('c-complete-protected', { revision: 5, createdAt: TS }),
    ],
    expressions: [
      expressionFixture('e-1', 'c-en-only', 'gingival sulcus', { revision: 1, createdAt: TS }),
      expressionFixture('e-2', 'c-tr-only', 'dişeti oluğu', { language: { kind: 'language', tag: 'tr' }, createdAt: TS }),
      expressionFixture('e-3', 'c-shared-unspec', 'H2O2', { language: { kind: 'shared' }, role: 'unspecified', createdAt: TS }),
      expressionFixture('e-4', 'c-shared-unspec', 'undet-token', { language: { kind: 'undetermined' }, role: 'alternative', createdAt: TS }),
      expressionFixture('e-5', 'c-homonym-a', 'PD', { revision: 1, role: 'abbreviation', createdAt: TS }),
      expressionFixture('e-6', 'c-homonym-b', 'PD', { role: 'abbreviation', createdAt: TS }),
      expressionFixture('e-7', 'c-complete-protected', 'dental plaque', { revision: 2, createdAt: TS }),
      expressionFixture('e-8', 'c-complete-protected', 'diş plağı', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: TS }),
    ],
    assertions: [
      assertionFixture('a-1', 'e-7', 'dental plaque', 2, TS),
      assertionFixture('a-2', 'e-8', 'diş plağı', 1, TS),
    ],
    provenance: [
      ...Array.from({ length: 8 }, (_, index) => provenanceFixture(`p-${index + 1}`, `e-${index + 1}`, { kind: index === 3 ? 'reviewed-candidate' : 'manual', createdAt: TS })),
    ],
    documents: [
      {
        id: 'doc-secret',
        title: 'Private Manuscript',
        text: 'PRIVATE_SYNTH_DOC_TEXT_F2_MUST_NOT_LEAK gingival sulcus',
        createdAt: TS,
      },
    ],
  };
}

describe('WP04 F2: Missing-field task discovery & bounded target selection', () => {
  it('handles an empty library cleanly without errors', () => {
    const empty = createEmptySnapshot();
    const page = discoverMissingFieldTasks(empty);
    expect(page.baseLibraryRevision).toBe(0);
    expect(page.totalItems).toBe(0);
    expect(page.items).toEqual([]);
  });

  it('discovers missing-tr, missing-en, unspecified-role, undetermined-language, candidate-review, protected flags, and homonym siblings deterministically without leaking document text', () => {
    const snapshot = makeTestSnapshot();
    const page = discoverMissingFieldTasks(snapshot, { taskKind: 'all' });

    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain('PRIVATE_SYNTH_DOC_TEXT_F2_MUST_NOT_LEAK');

    const enOnly = page.items.find((i) => i.conceptId === 'c-en-only');
    expect(enOnly?.conceptRevision).toBe(1);
    expect(enOnly?.eligibleKinds).toContain('missing-tr');
    expect(enOnly?.eligibleKinds).not.toContain('missing-en');
    expect(enOnly?.uncertaintyNotice).toMatch(/absence.*not an error|no inferred translation/i);

    const trOnly = page.items.find((i) => i.conceptId === 'c-tr-only');
    expect(trOnly?.conceptRevision).toBe(2);
    expect(trOnly?.eligibleKinds).toContain('missing-en');
    expect(trOnly?.eligibleKinds).not.toContain('missing-tr');

    const shared = page.items.find((i) => i.conceptId === 'c-shared-unspec');
    expect(shared?.eligibleKinds).toEqual(
      expect.arrayContaining([
        'missing-en',
        'missing-tr',
        'unspecified-role',
        'undetermined-language',
        'candidate-review',
      ]),
    );

    const homA = page.items.find((i) => i.conceptId === 'c-homonym-a');
    const homB = page.items.find((i) => i.conceptId === 'c-homonym-b');
    expect(homA?.homonymSiblingCount).toBe(1);
    expect(homB?.homonymSiblingCount).toBe(1);

    const completeProtected = page.items.find((i) => i.conceptId === 'c-complete-protected');
    expect(completeProtected).toBeUndefined();
  });

  it('filters cleanly by specific taskKind and preserves protected status on partially asserted concepts', () => {
    const snapshot = makeTestSnapshot();
    snapshot.assertions.push(assertionFixture('a-en-only', 'e-1', 'gingival sulcus', 1, TS));

    const missingTr = discoverMissingFieldTasks(snapshot, { taskKind: 'missing-tr' });
    expect(missingTr.items.map((i) => i.conceptId)).toContain('c-en-only');
    const enOnly = missingTr.items.find((i) => i.conceptId === 'c-en-only');
    expect(enOnly?.hasProtectedExpression).toBe(true);
    expect(enOnly?.expressions[0].protected).toBe(true);
  });

  it('enforces bounded pagination (<= 50/page) and bounded explicit target selection with stale revision rejection', () => {
    const base = createEmptySnapshot();
    const concepts: LibrarySnapshot['concepts'] = [];
    const expressions: LibrarySnapshot['expressions'] = [];
    const provenance: LibrarySnapshot['provenance'] = [];
    for (let i = 0; i < 65; i += 1) {
      const cid = `c-${String(i).padStart(3, '0')}`;
      const eid = `e-${String(i).padStart(3, '0')}`;
      concepts.push(conceptFixture(cid, { revision: i % 3, createdAt: TS }));
      expressions.push(expressionFixture(eid, cid, `synthetic term ${i}`, { createdAt: TS }));
      provenance.push(provenanceFixture(`p-${String(i).padStart(3, '0')}`, eid, { createdAt: TS }));
    }
    const largeSnapshot: LibrarySnapshot = {
      ...base,
      libraryRevision: 9,
      concepts,
      expressions,
      provenance,
    };

    expect(() =>
      discoverMissingFieldTasks(largeSnapshot, { pageSize: ENRICHMENT_TASK_MAX_PAGE_SIZE + 1 }),
    ).toThrow(/pageSize/i);

    const page1 = discoverMissingFieldTasks(largeSnapshot, { page: 1, pageSize: 50 });
    const page2 = discoverMissingFieldTasks(largeSnapshot, { page: 2, pageSize: 50 });
    expect(page1.items.length).toBe(50);
    expect(page2.items.length).toBe(15);

    const validSelection = selectEnrichmentTargets(
      largeSnapshot,
      [
        { conceptId: 'c-000', expectedConceptRevision: 0 },
        { conceptId: 'c-001', expectedConceptRevision: 1 },
      ],
      'missing-tr',
    );
    expect(validSelection.baseLibraryRevision).toBe(9);
    expect(validSelection.targets.length).toBe(2);

    // Over 50 targets fails closed
    const tooMany = Array.from({ length: ENRICHMENT_TASK_MAX_TARGETS + 1 }, (_, i) => ({
      conceptId: `c-${String(i).padStart(3, '0')}`,
      expectedConceptRevision: i % 3,
    }));
    expect(() => selectEnrichmentTargets(largeSnapshot, tooMany, 'missing-tr')).toThrow(/50/);

    // Stale concept revision fails closed
    expect(() =>
      selectEnrichmentTargets(
        largeSnapshot,
        [{ conceptId: 'c-001', expectedConceptRevision: 0 }],
        'missing-tr',
      ),
    ).toThrow(/revision/i);

    // Missing concept fails closed
    expect(() =>
      selectEnrichmentTargets(
        largeSnapshot,
        [{ conceptId: 'c-nonexistent', expectedConceptRevision: 0 }],
        'missing-tr',
      ),
    ).toThrow(/missing/i);

    // Empty selection fails closed
    expect(() => selectEnrichmentTargets(largeSnapshot, [], 'missing-tr')).toThrow(/at least one/i);
  });

  it('treats en-US and en-GB expressions as present English and preserves missing-tr for shared + en-GB concepts', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 3,
      concepts: [
        conceptFixture('c-en-us-only', { revision: 1, createdAt: TS }),
        conceptFixture('c-en-gb-only', { revision: 1, createdAt: TS }),
        conceptFixture('c-shared-plus-gb', { revision: 1, createdAt: TS }),
        conceptFixture('c-pure-shared', { revision: 1, createdAt: TS }),
      ],
      expressions: [
        expressionFixture('e-us', 'c-en-us-only', 'hemoglobin', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
        }),
        expressionFixture('e-gb', 'c-en-gb-only', 'haemoglobin', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-sh-sym', 'c-shared-plus-gb', 'HbA1c', {
          language: { kind: 'shared' },
          createdAt: TS,
        }),
        expressionFixture('e-sh-gb', 'c-shared-plus-gb', 'glycated haemoglobin', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-pure-sh', 'c-pure-shared', 'H2O', {
          language: { kind: 'shared' },
          createdAt: TS,
        }),
      ],
      assertions: [],
      provenance: [
        provenanceFixture('p-us', 'e-us', { createdAt: TS }),
        provenanceFixture('p-gb', 'e-gb', { createdAt: TS }),
        provenanceFixture('p-sh-sym', 'e-sh-sym', { createdAt: TS }),
        provenanceFixture('p-sh-gb', 'e-sh-gb', { createdAt: TS }),
        provenanceFixture('p-pure-sh', 'e-pure-sh', { createdAt: TS }),
      ],
    };

    const missingEn = discoverMissingFieldTasks(snapshot, { taskKind: 'missing-en' });
    expect(missingEn.items).toEqual([]);

    const missingTr = discoverMissingFieldTasks(snapshot, { taskKind: 'missing-tr' });
    const missingTrIds = missingTr.items.map((i) => i.conceptId);
    expect(missingTrIds).toEqual(['c-en-gb-only', 'c-en-us-only', 'c-shared-plus-gb']);
    expect(missingTrIds).not.toContain('c-pure-shared');

    const sharedPlusGb = missingTr.items.find((i) => i.conceptId === 'c-shared-plus-gb');
    expect(sharedPlusGb?.eligibleKinds).toContain('missing-tr');
    expect(sharedPlusGb?.eligibleKinds).not.toContain('missing-en');

    // Original regional tags are preserved verbatim on candidate expressions
    const usOnly = missingTr.items.find((i) => i.conceptId === 'c-en-us-only');
    expect(usOnly?.expressions[0]?.language).toEqual({ kind: 'language', tag: 'en-US' });
    const gbOnly = missingTr.items.find((i) => i.conceptId === 'c-en-gb-only');
    expect(gbOnly?.expressions[0]?.language).toEqual({ kind: 'language', tag: 'en-GB' });

    // Undetermined language alongside en-GB keeps undetermined-language and missing-tr while omitting missing-en
    const withUndetSnapshot: LibrarySnapshot = {
      ...snapshot,
      concepts: [
        ...snapshot.concepts,
        conceptFixture('c-gb-plus-undet', { revision: 1, createdAt: TS }),
      ],
      expressions: [
        ...snapshot.expressions,
        expressionFixture('e-gb-u1', 'c-gb-plus-undet', 'oedema', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-undet-u2', 'c-gb-plus-undet', 'odm-x', {
          language: { kind: 'undetermined' },
          createdAt: TS,
        }),
      ],
      provenance: [
        ...snapshot.provenance,
        provenanceFixture('p-gb-u1', 'e-gb-u1', { createdAt: TS }),
        provenanceFixture('p-undet-u2', 'e-undet-u2', { createdAt: TS }),
      ],
    };
    const undetPage = discoverMissingFieldTasks(withUndetSnapshot, { taskKind: 'all' });
    const gbPlusUndet = undetPage.items.find((i) => i.conceptId === 'c-gb-plus-undet');
    expect(gbPlusUndet?.eligibleKinds).toContain('undetermined-language');
    expect(gbPlusUndet?.eligibleKinds).toContain('missing-tr');
    expect(gbPlusUndet?.eligibleKinds).not.toContain('missing-en');
  });
});
