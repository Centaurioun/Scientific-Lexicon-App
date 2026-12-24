import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { buildRetrievalCandidatesFromLibrarySnapshot } from '@/application/hybrid-retrieval';
import { projectLexiconDuplicateReview } from '@/domain/duplicate-policy';
import {
  createEmptySnapshot,
  isExpressionProtected,
  parseLibrarySnapshot,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type VerificationAssertion,
} from '@/domain/schema';
import {
  assertionFixture,
  conceptFixture,
  expressionFixture,
} from '../fixtures/canonical-v2';

const TS = '2026-12-24T12:00:00.000Z';

function freezeAssertions(assertions: VerificationAssertion[]): readonly VerificationAssertion[] {
  return Object.freeze(assertions.map((assertion) => Object.freeze({ ...assertion })));
}

function referenceLinearIsExpressionProtected(
  expression: Pick<Expression, 'id' | 'text'>,
  assertions: readonly VerificationAssertion[],
): boolean {
  return assertions.some(
    (assertion) =>
      assertion.status === 'active' &&
      assertion.expressionId === expression.id &&
      assertion.field === 'text' &&
      assertion.value === expression.text,
  );
}

function buildSyntheticScalingSnapshot(size: number): LibrarySnapshot {
  const empty = createEmptySnapshot();
  const concepts: Concept[] = new Array(size);
  const expressions: Expression[] = new Array(size);
  const assertions: VerificationAssertion[] = new Array(size);

  for (let i = 0; i < size; i += 1) {
    const conceptId = `concept-${String(i).padStart(5, '0')}`;
    const exprId = `expr-${String(i).padStart(5, '0')}`;
    // Distribute 40% cross-concept duplicate pairs uniformly across indices (size / 5 clusters)
    // so projectLexiconDuplicateReview exercises isExpressionProtected without positional bias.
    const surface =
      i % 5 < 2
        ? `Duplicate Term ${String(Math.floor(i / 5)).padStart(5, '0')}`
        : `Unique Term ${String(i).padStart(5, '0')}`;

    concepts[i] = conceptFixture(conceptId, { createdAt: TS, updatedAt: TS });
    expressions[i] = expressionFixture(exprId, conceptId, surface, {
      createdAt: TS,
      updatedAt: TS,
    });

    if (i % 2 === 0) {
      assertions[i] = assertionFixture(`assert-${i}`, exprId, surface, 0, TS);
    } else if (i % 4 === 1) {
      assertions[i] = {
        ...assertionFixture(`assert-${i}`, exprId, surface, 0, TS),
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'synthetic revocation',
      };
    } else {
      assertions[i] = assertionFixture(`assert-${i}`, exprId, `${surface} (stale)`, 0, TS);
    }
  }

  return {
    ...empty,
    libraryRevision: 1,
    concepts,
    expressions,
    assertions,
  };
}

describe('isExpressionProtected WeakMap memoization', () => {
  it('matches the reference linear predicate across edge cases below, at, and above threshold', () => {
    const expressions: Array<Pick<Expression, 'id' | 'text'>> = [
      { id: 'e-active', text: 'tümör nekroz faktörü alfa' },
      { id: 'e-revoked', text: 'TNF-α' },
      { id: 'e-mismatch', text: 'İstanbul' },
      { id: 'e-multi', text: 'variant-two' },
      { id: 'e-multi', text: 'variant-one' },
      { id: 'e-multi', text: 'variant-three' },
      { id: 'e-non-text', text: 'IL-6' },
      { id: 'e-missing', text: 'unasserted' },
      { id: 'e-tr-case', text: 'Işıma' },
      { id: 'e-tr-case', text: 'ışıma' },
    ];

    const nonTextAssertion = {
      ...assertionFixture('a-non-text', 'e-non-text', 'IL-6', 0, TS),
      field: 'role',
    } as unknown as VerificationAssertion;

    const baseAssertions: VerificationAssertion[] = [
      assertionFixture('a-active', 'e-active', 'tümör nekroz faktörü alfa', 0, TS),
      {
        ...assertionFixture('a-revoked', 'e-revoked', 'TNF-α', 0, TS),
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'superseded',
      },
      assertionFixture('a-mismatch', 'e-mismatch', 'istanbul', 0, TS),
      assertionFixture('a-multi-1', 'e-multi', 'variant-one', 0, TS),
      assertionFixture('a-multi-2', 'e-multi', 'variant-two', 1, TS),
      {
        ...assertionFixture('a-multi-revoked', 'e-multi', 'variant-three', 2, TS),
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'revoked',
      },
      nonTextAssertion,
      assertionFixture('a-tr-case', 'e-tr-case', 'Işıma', 0, TS),
    ];

    // Empty array
    for (const expr of expressions) {
      expect(isExpressionProtected(expr, [])).toBe(false);
    }

    // Below threshold (8 items), at threshold (32 items), and above threshold (64 items, deeply frozen)
    const sizes = [baseAssertions.length, 32, 64];
    for (const targetSize of sizes) {
      const padded = [...baseAssertions];
      while (padded.length < targetSize) {
        const idx = padded.length;
        padded.push(assertionFixture(`a-pad-${idx}`, `e-pad-${idx}`, `Pad ${idx}`, 0, TS));
      }
      const assertions = targetSize >= 32 ? freezeAssertions(padded) : padded;

      for (const expr of expressions) {
        const expected = referenceLinearIsExpressionProtected(expr, assertions);
        expect(isExpressionProtected(expr, assertions)).toBe(expected);
      }
      // Verify repeated calls on the same reference remain identical
      for (const expr of expressions) {
        const expected = referenceLinearIsExpressionProtected(expr, assertions);
        expect(isExpressionProtected(expr, assertions)).toBe(expected);
      }
    }
  });

  it('memoizes active text assertions per deeply frozen array reference at or above threshold (cache hits)', () => {
    let statusReads = 0;
    const base = assertionFixture('a-probe', 'e-probe', 'cytokine', 0, TS);
    const probeAssertion: VerificationAssertion = { ...base };
    Object.defineProperty(probeAssertion, 'status', {
      enumerable: true,
      get() {
        statusReads += 1;
        return 'active';
      },
    });
    Object.freeze(probeAssertion);

    const assertions: VerificationAssertion[] = [probeAssertion];
    for (let i = 1; i < 40; i += 1) {
      assertions.push(Object.freeze(assertionFixture(`a-fill-${i}`, `e-fill-${i}`, `Term ${i}`, 0, TS)));
    }
    Object.freeze(assertions);

    expect(isExpressionProtected({ id: 'e-probe', text: 'cytokine' }, assertions)).toBe(true);
    expect(statusReads).toBe(1);

    // Subsequent calls with the same deeply frozen array reference must hit the WeakMap cache
    expect(isExpressionProtected({ id: 'e-probe', text: 'cytokine' }, assertions)).toBe(true);
    expect(isExpressionProtected({ id: 'e-probe', text: 'wrong-text' }, assertions)).toBe(false);
    expect(isExpressionProtected({ id: 'e-fill-39', text: 'Term 39' }, assertions)).toBe(true);
    expect(isExpressionProtected({ id: 'e-absent', text: 'none' }, assertions)).toBe(false);
    expect(statusReads).toBe(1);
  });

  it('isolates cached indexes across distinct deeply frozen array references', () => {
    const sharedFiller: VerificationAssertion[] = [];
    for (let i = 0; i < 35; i += 1) {
      sharedFiller.push(assertionFixture(`a-shared-${i}`, `e-shared-${i}`, `Shared ${i}`, 0, TS));
    }

    const assertionsA = freezeAssertions([
      ...sharedFiller,
      assertionFixture('a-only-a', 'e-target', 'Alpha', 0, TS),
    ]);
    const assertionsB = freezeAssertions([
      ...sharedFiller,
      assertionFixture('a-only-b', 'e-target', 'Beta', 0, TS),
    ]);

    expect(isExpressionProtected({ id: 'e-target', text: 'Alpha' }, assertionsA)).toBe(true);
    expect(isExpressionProtected({ id: 'e-target', text: 'Beta' }, assertionsA)).toBe(false);

    expect(isExpressionProtected({ id: 'e-target', text: 'Alpha' }, assertionsB)).toBe(false);
    expect(isExpressionProtected({ id: 'e-target', text: 'Beta' }, assertionsB)).toBe(true);

    // Re-checking assertionsA confirms assertionsB did not overwrite its cached index
    expect(isExpressionProtected({ id: 'e-target', text: 'Alpha' }, assertionsA)).toBe(true);
  });

  it('bypasses WeakMap allocation for small deeply frozen arrays below the threshold', () => {
    let statusReads = 0;
    const base = assertionFixture('a-small-probe', 'e-small', 'small-term', 0, TS);
    const probeAssertion: VerificationAssertion = { ...base };
    Object.defineProperty(probeAssertion, 'status', {
      enumerable: true,
      get() {
        statusReads += 1;
        return 'active';
      },
    });
    Object.freeze(probeAssertion);

    // 31 assertions: just below threshold 32
    const smallAssertions: VerificationAssertion[] = [];
    for (let i = 0; i < 30; i += 1) {
      smallAssertions.push(Object.freeze(assertionFixture(`a-s-${i}`, `e-s-${i}`, `Small ${i}`, 0, TS)));
    }
    smallAssertions.push(probeAssertion);
    Object.freeze(smallAssertions);

    expect(isExpressionProtected({ id: 'e-small', text: 'small-term' }, smallAssertions)).toBe(true);
    expect(statusReads).toBe(1);

    // Second call must scan directly rather than reading from a WeakMap index
    expect(isExpressionProtected({ id: 'e-small', text: 'small-term' }, smallAssertions)).toBe(true);
    expect(statusReads).toBe(2);
  });

  it.each([32, 64])(
    'never returns stale results when unfrozen arrays or records are mutated in place (length = %i)',
    (size) => {
      const targetExpr = { id: 'e-target', text: 'cytokine' };
      const targetAssertion = assertionFixture('a-target', 'e-target', 'cytokine', 0, TS);
      const assertions: VerificationAssertion[] = [targetAssertion];
      for (let i = 1; i < size; i += 1) {
        assertions.push(assertionFixture(`a-mut-${i}`, `e-mut-${i}`, `Term ${i}`, 0, TS));
      }

      // Initial active assertion
      expect(isExpressionProtected(targetExpr, assertions)).toBe(true);

      // 1. In-place record revocation on unfrozen array must immediately reflect false
      targetAssertion.status = 'revoked';
      targetAssertion.revokedAt = TS;
      targetAssertion.revocationReason = 'revoked in place';
      expect(isExpressionProtected(targetExpr, assertions)).toBe(false);

      // 2. Re-activating and changing value in place must reflect value mismatch
      targetAssertion.status = 'active';
      targetAssertion.revokedAt = null;
      targetAssertion.revocationReason = null;
      expect(isExpressionProtected(targetExpr, assertions)).toBe(true);
      targetAssertion.value = 'different-text';
      expect(isExpressionProtected(targetExpr, assertions)).toBe(false);
      expect(isExpressionProtected({ id: 'e-target', text: 'different-text' }, assertions)).toBe(true);

      // 3. In-place array push of a new active assertion must immediately reflect true
      const addedExpr = { id: 'e-added', text: 'interleukin' };
      expect(isExpressionProtected(addedExpr, assertions)).toBe(false);
      assertions.push(assertionFixture('a-added', 'e-added', 'interleukin', 0, TS));
      expect(isExpressionProtected(addedExpr, assertions)).toBe(true);

      // 4. In-place array pop removing the assertion must immediately reflect false
      assertions.pop();
      expect(isExpressionProtected(addedExpr, assertions)).toBe(false);
    },
  );

  it.each([32, 64])(
    'never returns stale results for shallowly frozen arrays whose assertion records are mutated in place (length = %i)',
    (size) => {
      const targetExpr = { id: 'e-shallow', text: 'TNF-α' };
      const mutableRecord = assertionFixture('a-shallow', 'e-shallow', 'TNF-α', 0, TS);
      const assertions: VerificationAssertion[] = [mutableRecord];
      for (let i = 1; i < size; i += 1) {
        assertions.push(Object.freeze(assertionFixture(`a-sh-${i}`, `e-sh-${i}`, `Term ${i}`, 0, TS)));
      }
      // Freeze the outer array only, leaving mutableRecord unfrozen
      Object.freeze(assertions);

      expect(isExpressionProtected(targetExpr, assertions)).toBe(true);

      mutableRecord.status = 'revoked';
      mutableRecord.revokedAt = TS;
      mutableRecord.revocationReason = 'revoked in place';
      expect(isExpressionProtected(targetExpr, assertions)).toBe(false);

      mutableRecord.status = 'active';
      mutableRecord.revokedAt = null;
      mutableRecord.revocationReason = null;
      mutableRecord.value = 'TNF-beta';
      expect(isExpressionProtected(targetExpr, assertions)).toBe(false);
      expect(isExpressionProtected({ id: 'e-shallow', text: 'TNF-beta' }, assertions)).toBe(true);
    },
  );

  it('deeply freezes snapshot.assertions in parseLibrarySnapshot and reflects revocation across snapshots', () => {
    const base = buildSyntheticScalingSnapshot(40);
    const parsedBefore = parseLibrarySnapshot(base);

    expect(Object.isFrozen(parsedBefore.assertions)).toBe(true);
    expect(parsedBefore.assertions.every((a) => Object.isFrozen(a))).toBe(true);

    const targetExpr = parsedBefore.expressions[0];
    expect(isExpressionProtected(targetExpr, parsedBefore.assertions)).toBe(true);

    const parsedAfterRevocation = parseLibrarySnapshot({
      ...parsedBefore,
      libraryRevision: parsedBefore.libraryRevision + 1,
      assertions: parsedBefore.assertions.map((a) =>
        a.expressionId === targetExpr.id
          ? { ...a, status: 'revoked' as const, revokedAt: TS, revocationReason: 'superseded' }
          : a,
      ),
    });

    expect(Object.isFrozen(parsedAfterRevocation.assertions)).toBe(true);
    expect(isExpressionProtected(targetExpr, parsedAfterRevocation.assertions)).toBe(false);
    // Earlier immutable snapshot remains unaffected
    expect(isExpressionProtected(targetExpr, parsedBefore.assertions)).toBe(true);
  });

  it('scales linearly across 1,000, 5,000, and 10,000 records for direct, retrieval, and duplicate review workflows', () => {
    const sizes = [1_000, 5_000, 10_000] as const;
    const timings: Record<
      number,
      {
        directMs: number;
        retrievalExprMs: number;
        retrievalConceptMs: number;
        duplicateReviewMs: number;
      }
    > = {};

    for (const size of sizes) {
      const snapshot = buildSyntheticScalingSnapshot(size);
      const expectedProtected = size / 2;

      // Fresh deeply frozen array reference per measurement so each workflow includes its own index build cost
      const directAssertions = freezeAssertions(snapshot.assertions);
      const t0 = performance.now();
      let protectedCount = 0;
      for (const expr of snapshot.expressions) {
        if (isExpressionProtected(expr, directAssertions)) {
          protectedCount += 1;
        }
      }
      const directMs = performance.now() - t0;
      expect(protectedCount).toBe(expectedProtected);

      const exprSnapshot: LibrarySnapshot = {
        ...snapshot,
        assertions: freezeAssertions(snapshot.assertions) as VerificationAssertion[],
      };
      const t1 = performance.now();
      const exprCandidates = buildRetrievalCandidatesFromLibrarySnapshot(exprSnapshot, {
        mode: 'expression',
      });
      const retrievalExprMs = performance.now() - t1;
      expect(exprCandidates).toHaveLength(size);
      expect(exprCandidates.filter((c) => c.protectedForm)).toHaveLength(expectedProtected);

      const conceptSnapshot: LibrarySnapshot = {
        ...snapshot,
        assertions: freezeAssertions(snapshot.assertions) as VerificationAssertion[],
      };
      const t2 = performance.now();
      const conceptCandidates = buildRetrievalCandidatesFromLibrarySnapshot(conceptSnapshot, {
        mode: 'concept',
      });
      const retrievalConceptMs = performance.now() - t2;
      expect(conceptCandidates).toHaveLength(size);
      expect(conceptCandidates.filter((c) => c.protectedForm)).toHaveLength(expectedProtected);

      const dupSnapshot: LibrarySnapshot = {
        ...snapshot,
        assertions: freezeAssertions(snapshot.assertions) as VerificationAssertion[],
      };
      const t3 = performance.now();
      const dupReview = projectLexiconDuplicateReview(dupSnapshot);
      const duplicateReviewMs = performance.now() - t3;
      expect(dupReview.clusters).toHaveLength(size / 5);

      timings[size] = {
        directMs,
        retrievalExprMs,
        retrievalConceptMs,
        duplicateReviewMs,
      };
    }

    if (process.env.PRINT_PROTECTION_BENCHMARK === '1') {
      console.log('PROTECTION_BENCHMARK_JSON:' + JSON.stringify(timings));
    }

    // Verify linear (non-quadratic) scaling at 10,000 records
    expect(timings[10_000].directMs).toBeLessThan(100);
    expect(timings[10_000].retrievalExprMs).toBeLessThan(250);
    expect(timings[10_000].retrievalConceptMs).toBeLessThan(250);
    expect(timings[10_000].duplicateReviewMs).toBeLessThan(500);
  });
});
