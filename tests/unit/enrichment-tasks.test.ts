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

  it('preserves missing-en eligibility for en-US and en-GB concepts while attaching an advisory regionalEnglishWarning', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 7,
      concepts: [
        conceptFixture('c-gb-only', { revision: 1, createdAt: TS }),
        conceptFixture('c-us-and-tr', { revision: 1, createdAt: TS }),
        conceptFixture('c-both-regional', { revision: 1, createdAt: TS }),
        conceptFixture('c-strict-en-and-gb', { revision: 1, createdAt: TS }),
        conceptFixture('c-tr-only', { revision: 1, createdAt: TS }),
      ],
      expressions: [
        expressionFixture('e-gb-1', 'c-gb-only', 'haemoglobin', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-us-1', 'c-us-and-tr', 'colorimetry', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
        }),
        expressionFixture('e-tr-1', 'c-us-and-tr', 'kolorimetri', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture('e-gb-2', 'c-both-regional', 'tumour', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-us-2', 'c-both-regional', 'tumor', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
        }),
        expressionFixture('e-en-3', 'c-strict-en-and-gb', 'hemoglobin', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
        expressionFixture('e-gb-3', 'c-strict-en-and-gb', 'haemoglobin', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
        expressionFixture('e-tr-only', 'c-tr-only', 'diş minesi', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-gb-1', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-2', 'e-us-1', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-3', 'e-tr-1', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-4', 'e-gb-2', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-5', 'e-us-2', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-6', 'e-en-3', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-7', 'e-gb-3', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-8', 'e-tr-only', { kind: 'manual', createdAt: TS }),
      ],
    };

    const missingEnPage = discoverMissingFieldTasks(snapshot, { taskKind: 'missing-en' });
    // Eligibility count remains unchanged: c-gb-only, c-us-and-tr, c-both-regional, c-tr-only (4 concepts)
    expect(missingEnPage.totalItems).toBe(4);
    expect(missingEnPage.items.map((i) => i.conceptId)).toEqual([
      'c-both-regional',
      'c-gb-only',
      'c-tr-only',
      'c-us-and-tr',
    ]);

    const gbOnly = missingEnPage.items.find((i) => i.conceptId === 'c-gb-only');
    expect(gbOnly?.eligibleKinds).toContain('missing-en');
    expect(gbOnly?.missingLanguages).toContain('en');
    expect(gbOnly?.regionalEnglishTags).toEqual(['en-GB']);
    expect(gbOnly?.regionalEnglishWarning).toMatch(/en-GB/);
    expect(gbOnly?.regionalEnglishWarning).toMatch(/regional-English/i);

    const usAndTr = missingEnPage.items.find((i) => i.conceptId === 'c-us-and-tr');
    expect(usAndTr?.eligibleKinds).toContain('missing-en');
    expect(usAndTr?.eligibleKinds).not.toContain('missing-tr');
    expect(usAndTr?.regionalEnglishTags).toEqual(['en-US']);
    expect(usAndTr?.regionalEnglishWarning).toMatch(/en-US/);

    const bothRegional = missingEnPage.items.find((i) => i.conceptId === 'c-both-regional');
    expect(bothRegional?.regionalEnglishTags).toEqual(['en-GB', 'en-US']);
    expect(bothRegional?.regionalEnglishWarning).toMatch(/en-GB, en-US/);

    const trOnly = missingEnPage.items.find((i) => i.conceptId === 'c-tr-only');
    expect(trOnly?.eligibleKinds).toContain('missing-en');
    expect(trOnly?.regionalEnglishTags).toEqual([]);
    expect(trOnly?.regionalEnglishWarning).toBeNull();

    // Concept with strict 'en' + 'en-GB' is not missing-en and gets no regionalEnglishWarning
    const allPage = discoverMissingFieldTasks(snapshot, { taskKind: 'all' });
    const strictEnAndGb = allPage.items.find((i) => i.conceptId === 'c-strict-en-and-gb');
    expect(strictEnAndGb?.eligibleKinds).not.toContain('missing-en');
    expect(strictEnAndGb?.regionalEnglishTags).toEqual(['en-GB']);
    expect(strictEnAndGb?.regionalEnglishWarning).toBeNull();
  });
});
