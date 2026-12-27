import { describe, expect, it } from 'vitest';
import {
  buildActiveTextAssertionsByExpressionId,
  buildProtectedExpressionIdSet,
  createEmptySnapshot,
  isExpressionProtected,
  isExpressionProtectedByIndex,
  parseConcept,
  parseExpression,
  parseLibrarySnapshot,
  parseProvenance,
  parseVerificationAssertion,
  type Expression,
  type LibrarySnapshot,
  type VerificationAssertion,
} from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

describe('canonical record schemas (A2)', () => {
  const validTr: Expression = expressionFixture('expr-tr-1', 'concept-1', 'tümör nekroz faktörü alfa', {
    language: { kind: 'language', tag: 'tr' }, createdAt: TS, updatedAt: TS,
  });

  it('parses valid Turkish, English, regional, shared, and undetermined expressions while preserving Unicode and case', () => {
    expect(parseExpression(validTr).language).toEqual({ kind: 'language', tag: 'tr' });

    const enGb = parseExpression({
      ...validTr,
      id: 'expr-en-gb',
      text: 'TNF-α',
      language: { kind: 'language', tag: 'en-GB' },
      role: 'abbreviation',
    });
    expect(enGb.text).toBe('TNF-α');
    expect(enGb.language).toEqual({ kind: 'language', tag: 'en-GB' });

    const shared = parseExpression({
      ...validTr,
      id: 'expr-shared',
      text: '2,4-dinitrophenol',
      language: { kind: 'shared' },
      role: 'unspecified',
    });
    expect(shared.language).toEqual({ kind: 'shared' });
    expect(shared.text).toBe('2,4-dinitrophenol');

    const undet = parseExpression({
      ...validTr,
      id: 'expr-undet',
      text: 'p53',
      language: { kind: 'undetermined' },
      role: 'alternative',
    });
    expect(undet.language).toEqual({ kind: 'undetermined' });
    expect(undet.text).toBe('p53');
  });

  it('rejects whitespace-only text, unsupported language code, unknown keys, negative revision, and non-UTC timestamps', () => {
    expect(() => parseExpression({ ...validTr, text: '   \t\n ' })).toThrow();
    expect(() => parseExpression({ ...validTr, text: '' })).toThrow();
    expect(() =>
      parseExpression({
        ...validTr,
        language: { kind: 'language', tag: 'de' },
      }),
    ).toThrow();
    expect(() =>
      parseExpression({
        ...validTr,
        extraKey: 'not-allowed',
      }),
    ).toThrow();
    expect(() => parseExpression({ ...validTr, revision: -1 })).toThrow();
    expect(() => parseExpression({ ...validTr, revision: 1.5 })).toThrow();
    expect(() => parseExpression({ ...validTr, createdAt: '2026-11-26' })).toThrow();
    expect(() =>
      parseConcept({ ...conceptFixture('c1', { createdAt: TS, updatedAt: TS }), revision: -1 }),
    ).toThrow();
  });

  it('validates empty snapshot and allows partial bilingual records and identical PD expressions under distinct concepts', () => {
    const empty = createEmptySnapshot();
    expect(parseLibrarySnapshot(empty)).toEqual(empty);

    const snapshot: LibrarySnapshot = {
      ...empty,
      libraryRevision: 2,
      concepts: [
        conceptFixture('c1', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c2', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e1', 'c1', 'PD', { role: 'abbreviation', createdAt: TS, updatedAt: TS }),
        expressionFixture('e2', 'c2', 'PD', { role: 'abbreviation', createdAt: TS, updatedAt: TS }),
      ],
      provenance: [
        provenanceFixture('p1', 'e1', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p2', 'e2', { kind: 'manual', createdAt: TS }),
      ],
    };

    const parsed = parseLibrarySnapshot(snapshot);
    expect(parsed.concepts).toHaveLength(2);
    expect(parsed.expressions.map((e) => e.text)).toEqual(['PD', 'PD']);
  });

  it('rejects a concept with no expressions and rejects an orphan expression', () => {
    const empty = createEmptySnapshot();

    expect(() =>
      parseLibrarySnapshot({
        ...empty,
        libraryRevision: 1,
        concepts: [conceptFixture('c1', { createdAt: TS, updatedAt: TS })],
      }),
    ).toThrow(/concept.*expression/i);

    expect(() =>
      parseLibrarySnapshot({
        ...empty,
        libraryRevision: 1,
        expressions: [
          expressionFixture('e-orphan', 'missing-concept', 'TNF-α', { createdAt: TS, updatedAt: TS }),
        ],
      }),
    ).toThrow(/orphan|concept/i);
  });

  it('validates verification assertions, provenance, and retained document span integrity', () => {
    const assertion = parseVerificationAssertion(assertionFixture('a1', 'e1', 'TNF-α', 0, TS));
    expect(assertion.kind).toBe('user-confirmed');

    const prov = parseProvenance(provenanceFixture('p1', 'e1', { kind: 'reviewed-candidate', createdAt: TS }));
    expect(prov.source).toBeNull();

    // Non-null provenance source pointing to missing document must fail snapshot validation
    expect(() =>
      parseLibrarySnapshot({
        ...createEmptySnapshot(),
        libraryRevision: 1,
        concepts: [conceptFixture('c1', { createdAt: TS, updatedAt: TS })],
        expressions: [expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS })],
        provenance: [
          provenanceFixture('p1', 'e1', { kind: 'reviewed-candidate', createdAt: TS, source: { documentId: 'missing-doc', runId: 'missing-run', start: 0, end: 5 } }),
        ],
      }),
    ).toThrow(/document|source/i);
  });

  it('matches isExpressionProtected exactly across active, revoked, non-text, mismatched, and multi-assertion cases', () => {
    const expressions: Expression[] = [
      expressionFixture('e-active', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e-revoked', 'c1', 'IL-6', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e-non-text', 'c1', 'CRP', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e-mismatch', 'c1', 'IFN-γ', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e-multi', 'c1', 'TGF-β', { createdAt: TS, updatedAt: TS }),
      expressionFixture('e-unasserted', 'c1', 'VEGF', { createdAt: TS, updatedAt: TS }),
    ];

    const assertions: VerificationAssertion[] = [
      // Active matching text assertion
      assertionFixture('a-active', 'e-active', 'TNF-α', 0, TS),
      // Revoked assertion with matching text
      {
        ...assertionFixture('a-revoked', 'e-revoked', 'IL-6', 0, TS),
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'superseded',
      },
      // Active assertion with non-text field
      {
        ...assertionFixture('a-non-text', 'e-non-text', 'CRP', 0, TS),
        field: 'role' as unknown as 'text',
      },
      // Active text assertion with stale/mismatched value
      assertionFixture('a-mismatch', 'e-mismatch', 'IFN-gamma', 0, TS),
      // Active text assertion for a different expressionId with same text as e-unasserted
      assertionFixture('a-other-id', 'e-other', 'VEGF', 0, TS),
      // Multiple assertions on e-multi: revoked + stale + non-text + active matching
      {
        ...assertionFixture('a-multi-revoked', 'e-multi', 'TGF-β', 0, TS),
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'old',
      },
      assertionFixture('a-multi-stale', 'e-multi', 'TGF-beta', 0, TS),
      {
        ...assertionFixture('a-multi-non-text', 'e-multi', 'TGF-β', 0, TS),
        field: 'language' as unknown as 'text',
      },
      assertionFixture('a-multi-active', 'e-multi', 'TGF-β', 1, TS),
    ];

    const index = buildActiveTextAssertionsByExpressionId(assertions);
    const protectedIdSet = buildProtectedExpressionIdSet(expressions, assertions);

    for (const expr of expressions) {
      const expected = isExpressionProtected(expr, assertions);
      expect(isExpressionProtectedByIndex(expr, index)).toBe(expected);
      expect(protectedIdSet.has(expr.id)).toBe(expected);
    }

    expect(isExpressionProtectedByIndex(expressions[0], index)).toBe(true);
    expect(isExpressionProtectedByIndex(expressions[1], index)).toBe(false);
    expect(isExpressionProtectedByIndex(expressions[2], index)).toBe(false);
    expect(isExpressionProtectedByIndex(expressions[3], index)).toBe(false);
    expect(isExpressionProtectedByIndex(expressions[4], index)).toBe(true);
    expect(isExpressionProtectedByIndex(expressions[5], index)).toBe(false);

    // Empty assertions array
    const emptyIndex = buildActiveTextAssertionsByExpressionId([]);
    expect(emptyIndex.size).toBe(0);
    for (const expr of expressions) {
      expect(isExpressionProtectedByIndex(expr, emptyIndex)).toBe(false);
      expect(isExpressionProtected(expr, [])).toBe(false);
    }
    expect(buildProtectedExpressionIdSet(expressions, []).size).toBe(0);
  });

  it('preserves Turkish/Unicode exact-match parity and isolates snapshot lifetime from source mutation', () => {
    const trExact = expressionFixture('e-tr', 'c1', 'Işıma', {
      language: { kind: 'language', tag: 'tr' },
      createdAt: TS,
      updatedAt: TS,
    });
    const trLowercaseMismatch = { ...trExact, text: 'ışıma' };
    const trIstanbulMismatch = expressionFixture('e-ist', 'c1', 'İstanbul', {
      language: { kind: 'language', tag: 'tr' },
      createdAt: TS,
      updatedAt: TS,
    });
    const trDiacritic = expressionFixture('e-diac', 'c1', 'tümör nekroz faktörü alfa', {
      language: { kind: 'language', tag: 'tr' },
      createdAt: TS,
      updatedAt: TS,
    });

    const mutableAssertions: VerificationAssertion[] = [
      assertionFixture('a-tr', 'e-tr', 'Işıma', 0, TS),
      assertionFixture('a-ist-lower', 'e-ist', 'istanbul', 0, TS),
      assertionFixture('a-diac', 'e-diac', 'tümör nekroz faktörü alfa', 0, TS),
    ];

    const snapshotIndex = buildActiveTextAssertionsByExpressionId(mutableAssertions);
    for (const candidate of [trExact, trLowercaseMismatch, trIstanbulMismatch, trDiacritic]) {
      expect(isExpressionProtectedByIndex(candidate, snapshotIndex)).toBe(
        isExpressionProtected(candidate, mutableAssertions),
      );
    }
    expect(isExpressionProtectedByIndex(trExact, snapshotIndex)).toBe(true);
    expect(isExpressionProtectedByIndex(trLowercaseMismatch, snapshotIndex)).toBe(false);
    expect(isExpressionProtectedByIndex(trIstanbulMismatch, snapshotIndex)).toBe(false);
    expect(isExpressionProtectedByIndex(trDiacritic, snapshotIndex)).toBe(true);

    // Mutate source assertions in place: revoke a-tr and push a new active assertion for e-ist
    (mutableAssertions[0] as { status: 'active' | 'revoked' }).status = 'revoked';
    mutableAssertions.push(assertionFixture('a-ist-active', 'e-ist', 'İstanbul', 0, TS));

    // Existing snapshotIndex retains its immutable snapshot of build-time state
    expect(isExpressionProtectedByIndex(trExact, snapshotIndex)).toBe(true);
    expect(isExpressionProtectedByIndex(trIstanbulMismatch, snapshotIndex)).toBe(false);

    // Fresh index immediately reflects source mutations (no hidden global cache survives mutation)
    const rebuiltIndex = buildActiveTextAssertionsByExpressionId(mutableAssertions);
    expect(isExpressionProtectedByIndex(trExact, rebuiltIndex)).toBe(false);
    expect(isExpressionProtected(trExact, mutableAssertions)).toBe(false);
    expect(isExpressionProtectedByIndex(trIstanbulMismatch, rebuiltIndex)).toBe(true);
    expect(isExpressionProtected(trIstanbulMismatch, mutableAssertions)).toBe(true);
  });
});
