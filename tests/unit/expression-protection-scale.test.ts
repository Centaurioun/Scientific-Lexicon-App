import { describe, expect, it } from 'vitest';
import { buildRetrievalCandidatesFromLibrarySnapshot } from '@/application/hybrid-retrieval';
import { projectLexiconDuplicateReview } from '@/domain/duplicate-policy';
import {
  buildActiveTextAssertionsByExpressionId,
  createEmptySnapshot,
  isExpressionProtected,
  isExpressionProtectedByIndex,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type VerificationAssertion,
} from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

function buildSyntheticLargeSnapshot(recordCount: number): LibrarySnapshot {
  const base = createEmptySnapshot();
  const concepts: Concept[] = [];
  const expressions: Expression[] = [];
  const assertions: VerificationAssertion[] = [];

  for (let i = 0; i < recordCount; i += 1) {
    const conceptId = `c-${i}`;
    const expressionId = `e-${i}`;
    // Pair every 20th expression into a duplicate cluster so duplicate review exercises cluster projection
    const text = i % 20 < 2 ? `dup-term-${Math.floor(i / 20)}` : `term-${i}`;

    concepts.push(
      conceptFixture(conceptId, {
        labels: [{ text, language: { kind: 'language', tag: 'en' } }],
        subjectFields: ['Biology'],
        createdAt: TS,
        updatedAt: TS,
      }),
    );

    expressions.push(
      expressionFixture(expressionId, conceptId, text, {
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      }),
    );

    const isRevoked = i % 3 === 0;
    const isStaleValue = i % 2 === 1;
    assertions.push({
      ...assertionFixture(`a-${i}`, expressionId, isStaleValue ? `${text}-stale` : text, 0, TS),
      status: isRevoked ? 'revoked' : 'active',
      revokedAt: isRevoked ? TS : null,
      revocationReason: isRevoked ? 'superseded' : null,
    });
  }

  return {
    ...base,
    libraryGeneration: 'gen-scale-test',
    libraryRevision: 1,
    concepts,
    expressions,
    assertions,
  };
}

describe('pre-indexed active text assertion scaling', () => {
  it('produces identical protection flags in retrieval candidates and duplicate review', () => {
    const snapshot = buildSyntheticLargeSnapshot(200);
    const expectedProtectedByExprId = new Map(
      snapshot.expressions.map((expr) => [expr.id, isExpressionProtected(expr, snapshot.assertions)]),
    );

    const exprCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      mode: 'expression',
    });
    expect(exprCandidates).toHaveLength(200);
    for (const candidate of exprCandidates) {
      expect(candidate.protectedForm).toBe(expectedProtectedByExprId.get(candidate.itemId));
    }

    const conceptCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      mode: 'concept',
    });
    expect(conceptCandidates).toHaveLength(200);
    for (const candidate of conceptCandidates) {
      const exprId = candidate.conceptId!.replace('c-', 'e-');
      expect(candidate.protectedForm).toBe(expectedProtectedByExprId.get(exprId));
    }

    const dupReview = projectLexiconDuplicateReview(snapshot);
    expect(dupReview.clusters.length).toBe(10);
    for (const cluster of dupReview.clusters) {
      let expectedClusterProtected = false;
      for (const conceptEntry of cluster.concepts) {
        for (const match of conceptEntry.matchingExpressions) {
          const expected = expectedProtectedByExprId.get(match.expressionId);
          expect(match.isProtected).toBe(expected);
          if (expected) expectedClusterProtected = true;
        }
      }
      expect(cluster.hasProtectedExpressions).toBe(expectedClusterProtected);
    }
  });

  it('scales linearly across 1,000, 5,000, and 10,000 records without quadratic stalls', () => {
    const sizes = [1_000, 5_000, 10_000] as const;
    const timings = new Map<
      number,
      { indexLoopMs: number; exprModeMs: number; conceptModeMs: number; dupReviewMs: number }
    >();

    // Warm up JIT on a small snapshot before measuring
    const warmup = buildSyntheticLargeSnapshot(200);
    buildRetrievalCandidatesFromLibrarySnapshot(warmup, { mode: 'expression' });
    buildRetrievalCandidatesFromLibrarySnapshot(warmup, { mode: 'concept' });
    projectLexiconDuplicateReview(warmup);

    for (const size of sizes) {
      const snapshot = buildSyntheticLargeSnapshot(size);
      const expectedProtectedCount = snapshot.expressions.filter(
        (_, i) => i % 3 !== 0 && i % 2 === 0,
      ).length;

      const t0 = performance.now();
      const index = buildActiveTextAssertionsByExpressionId(snapshot.assertions);
      let protectedCount = 0;
      for (const expr of snapshot.expressions) {
        if (isExpressionProtectedByIndex(expr, index)) {
          protectedCount += 1;
        }
      }
      const indexLoopMs = performance.now() - t0;
      expect(protectedCount).toBe(expectedProtectedCount);

      const t1 = performance.now();
      const exprCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
        mode: 'expression',
      });
      const exprModeMs = performance.now() - t1;
      expect(exprCandidates).toHaveLength(size);
      expect(exprCandidates.filter((c) => c.protectedForm)).toHaveLength(expectedProtectedCount);

      const t2 = performance.now();
      const conceptCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
        mode: 'concept',
      });
      const conceptModeMs = performance.now() - t2;
      expect(conceptCandidates).toHaveLength(size);
      expect(conceptCandidates.filter((c) => c.protectedForm)).toHaveLength(expectedProtectedCount);

      const t3 = performance.now();
      const dupReview = projectLexiconDuplicateReview(snapshot);
      const dupReviewMs = performance.now() - t3;
      expect(dupReview.clusters).toHaveLength(size / 20);

      timings.set(size, { indexLoopMs, exprModeMs, conceptModeMs, dupReviewMs });
    }

    const t1k = timings.get(1_000)!;
    const t10k = timings.get(10_000)!;

    // Linear growth from 1k -> 10k should be ~10x (not ~100x quadratic) and well below old >1,200 ms stalls
    expect(t10k.indexLoopMs).toBeLessThan(200);
    expect(t10k.exprModeMs).toBeLessThan(600);
    expect(t10k.conceptModeMs).toBeLessThan(600);
    expect(t10k.dupReviewMs).toBeLessThan(600);

    expect(t10k.exprModeMs / Math.max(t1k.exprModeMs, 1)).toBeLessThan(35);
    expect(t10k.conceptModeMs / Math.max(t1k.conceptModeMs, 1)).toBeLessThan(35);
    expect(t10k.dupReviewMs / Math.max(t1k.dupReviewMs, 1)).toBeLessThan(35);
  });
});
