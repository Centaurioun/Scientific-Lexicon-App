import { describe, expect, it } from 'vitest';
import { discoverMissingFieldTasks } from '@/application/enrichment-tasks';
import { selectExportRows } from '@/application/exchange';
import { buildRetrievalCandidatesFromLibrarySnapshot } from '@/application/hybrid-retrieval';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import { findTurkishCaseInsensitiveLexicalMatches } from '@/application/writing-qa-bilingual/turkish-matches';
import { buildChangePreview } from '@/domain/changes-preview';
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

  it('reflects revocation, changed expression text, and in-place source mutation across migrated projections without stale index survival', () => {
    const base = createEmptySnapshot();
    const c1 = conceptFixture('c-1', {
      labels: [{ text: 'Işıma', language: { kind: 'language', tag: 'tr' } }],
      subjectFields: ['Physics'],
      createdAt: TS,
      updatedAt: TS,
    });
    const c2 = conceptFixture('c-2', {
      labels: [{ text: 'Işıma', language: { kind: 'language', tag: 'tr' } }],
      subjectFields: ['Physics'],
      createdAt: TS,
      updatedAt: TS,
    });
    const e1 = expressionFixture('e-1', 'c-1', 'Işıma', {
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    });
    const e2 = expressionFixture('e-2', 'c-2', 'Işıma', {
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    });

    // Pad assertions above 32 items (with valid matching expressions for canonical integrity)
    // to verify operation-scoped indexing never retains a WeakMap-like stale cache if a caller
    // mutates the assertions array/record between calls.
    const padExpressions: Expression[] = Array.from({ length: 40 }, (_, i) =>
      expressionFixture(`e-pad-${i}`, 'c-2', `Pad ${i}`, {
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      }),
    );
    const assertions: VerificationAssertion[] = [
      assertionFixture('a-1', 'e-1', 'Işıma', 0, TS),
      ...padExpressions.map((expr, i) => assertionFixture(`a-pad-${i}`, expr.id, expr.text, 0, TS)),
    ];

    const snapshot: LibrarySnapshot = {
      ...base,
      libraryGeneration: 'gen-lifecycle-test',
      libraryRevision: 1,
      concepts: [c1, c2],
      expressions: [e1, e2, ...padExpressions],
      assertions,
    };

    const previewPayload = {
      schemaVersion: 2 as const,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: 'batch-preview',
      baseLibraryRevision: snapshot.libraryRevision,
      ops: [
        {
          kind: 'setExpressionLifecycle' as const,
          opId: 'op-1',
          id: 'e-1',
          expectedRevision: e1.revision,
          expectedConceptRevision: c1.revision,
          lifecycleStatus: 'archived' as const,
          acknowledgeProtectedImpact: true,
        },
      ],
    };

    const trDocText = 'ışıma ölçümü yapıldı.';
    const trTokens = tokenizeTurkishDocument(parseTurkishDocument(trDocText, 'txt')).tokens;

    const observeAllSurfaces = (snap: LibrarySnapshot) => ({
      exchangeConcepts: selectExportRows(snap, null, {
        scope: 'library-concepts',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }).find((r) => r.conceptId === 'c-1')?.state,
      exchangeExpressions: selectExportRows(snap, null, {
        scope: 'library-expressions',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }).find((r) => r.id === 'e-1')?.state,
      enrichmentProtected: discoverMissingFieldTasks(snap).items
        .find((item) => item.conceptId === 'c-1')
        ?.expressions.find((expr) => expr.id === 'e-1')?.protected,
      retrievalExprProtected: buildRetrievalCandidatesFromLibrarySnapshot(snap, { mode: 'expression' }).find(
        (c) => c.itemId === 'e-1',
      )?.protectedForm,
      retrievalConceptProtected: buildRetrievalCandidatesFromLibrarySnapshot(snap, { mode: 'concept' }).find(
        (c) => c.conceptId === 'c-1',
      )?.protectedForm,
      duplicateReviewProtected: projectLexiconDuplicateReview(snap).clusters[0]?.hasProtectedExpressions,
      changePreviewHasProtectedTag: buildChangePreview(snap, previewPayload)[0]?.includes('[PROTECTED]'),
      bilingualTrMatchProtected: findTurkishCaseInsensitiveLexicalMatches({
        text: trDocText,
        tokens: trTokens,
        expressions: [snap.expressions[0]],
        assertions: snap.assertions,
        exactSpanKeys: new Set<string>(),
      })[0]?.protectedOverlap,
    });

    // 1. Active matching text assertion -> protected across all surfaces
    const activeState = observeAllSurfaces(snapshot);
    expect(activeState).toEqual({
      exchangeConcepts: 'user-confirmed',
      exchangeExpressions: 'user-confirmed',
      enrichmentProtected: true,
      retrievalExprProtected: true,
      retrievalConceptProtected: true,
      duplicateReviewProtected: true,
      changePreviewHasProtectedTag: true,
      bilingualTrMatchProtected: true,
    });

    // 2. Changed expression text while assertion stays active for old value -> unprotected across all surfaces
    const changedTextSnapshot: LibrarySnapshot = {
      ...snapshot,
      expressions: [
        { ...e1, text: 'Işıma yeni' },
        { ...e2, text: 'Işıma yeni' },
        ...padExpressions,
      ],
    };
    const changedTextDoc = 'ışıma yeni ölçümü yapıldı.';
    const changedState = {
      exchangeConcepts: selectExportRows(changedTextSnapshot, null, {
        scope: 'library-concepts',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }).find((r) => r.conceptId === 'c-1')?.state,
      exchangeExpressions: selectExportRows(changedTextSnapshot, null, {
        scope: 'library-expressions',
        sort: 'alphabetical',
        language: 'all',
        includeKnown: true,
      }).find((r) => r.id === 'e-1')?.state,
      enrichmentProtected: discoverMissingFieldTasks(changedTextSnapshot).items
        .find((item) => item.conceptId === 'c-1')
        ?.expressions.find((expr) => expr.id === 'e-1')?.protected,
      retrievalExprProtected: buildRetrievalCandidatesFromLibrarySnapshot(changedTextSnapshot, {
        mode: 'expression',
      }).find((c) => c.itemId === 'e-1')?.protectedForm,
      retrievalConceptProtected: buildRetrievalCandidatesFromLibrarySnapshot(changedTextSnapshot, {
        mode: 'concept',
      }).find((c) => c.conceptId === 'c-1')?.protectedForm,
      duplicateReviewProtected: projectLexiconDuplicateReview(changedTextSnapshot).clusters[0]
        ?.hasProtectedExpressions,
      changePreviewHasProtectedTag: buildChangePreview(changedTextSnapshot, previewPayload)[0]?.includes(
        '[PROTECTED]',
      ),
      bilingualTrMatchProtected: findTurkishCaseInsensitiveLexicalMatches({
        text: changedTextDoc,
        tokens: tokenizeTurkishDocument(parseTurkishDocument(changedTextDoc, 'txt')).tokens,
        expressions: [{ ...e1, text: 'Işıma yeni' }],
        assertions: changedTextSnapshot.assertions,
        exactSpanKeys: new Set<string>(),
      })[0]?.protectedOverlap,
    };
    expect(changedState).toEqual({
      exchangeConcepts: 'unasserted',
      exchangeExpressions: 'unasserted',
      enrichmentProtected: false,
      retrievalExprProtected: false,
      retrievalConceptProtected: false,
      duplicateReviewProtected: false,
      changePreviewHasProtectedTag: false,
      bilingualTrMatchProtected: false,
    });

    // 3. In-place revocation on the original assertions array reference -> immediately unprotected
    // across all surfaces (proves no index survives source mutation).
    const mutableAssertion = assertions[0] as {
      status: 'active' | 'revoked';
      revokedAt: string | null;
      revocationReason: string | null;
    };
    mutableAssertion.status = 'revoked';
    mutableAssertion.revokedAt = TS;
    mutableAssertion.revocationReason = 'revoked in test';

    const revokedState = observeAllSurfaces(snapshot);
    expect(revokedState).toEqual({
      exchangeConcepts: 'unasserted',
      exchangeExpressions: 'unasserted',
      enrichmentProtected: false,
      retrievalExprProtected: false,
      retrievalConceptProtected: false,
      duplicateReviewProtected: false,
      changePreviewHasProtectedTag: false,
      bilingualTrMatchProtected: false,
    });
  });
});
