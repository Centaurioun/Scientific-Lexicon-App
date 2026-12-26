import { describe, expect, it } from 'vitest';
import {
  createEmptySnapshot,
  type Concept,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  buildConceptTargetOptions,
  type ConceptTargetOption,
} from '@/features/exchange/DataOperationsPanel';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-24T12:00:00.000Z';

function buildLegacyConceptTargetOptions(
  snapshot: LibrarySnapshot,
  noExpressionsLabel: string,
): ConceptTargetOption[] {
  return snapshot.concepts.map((c) => {
    const exprPreview = snapshot.expressions
      .filter((ex) => ex.conceptId === c.id)
      .map((ex) => ex.text)
      .slice(0, 2)
      .join(' / ');
    return {
      id: c.id,
      label: `${c.id.slice(0, 8)} (${exprPreview || noExpressionsLabel})`,
    };
  });
}

function buildSyntheticScaleSnapshot(expressionCount: number): LibrarySnapshot {
  const conceptCount = Math.floor(expressionCount / 2);
  const concepts: Concept[] = new Array(conceptCount);
  const expressions: Expression[] = new Array(expressionCount);

  for (let i = 0; i < conceptCount; i += 1) {
    const cid = `c-${String(i).padStart(6, '0')}-scale`;
    concepts[i] = conceptFixture(cid, { revision: 1, createdAt: TS });

    const eidEn = `e-${String(i).padStart(6, '0')}-en`;
    const eidTr = `e-${String(i).padStart(6, '0')}-tr`;

    expressions[i * 2] = expressionFixture(
      eidEn,
      cid,
      `Synthetic_Periodontal_Biomarker_${i}_EN`,
      { createdAt: TS },
    );
    expressions[i * 2 + 1] = expressionFixture(
      eidTr,
      cid,
      `Sentetik_Periodontal_Biyobelirteç_${i}_TR`,
      { language: { kind: 'language', tag: 'tr' }, createdAt: TS },
    );
  }

  return {
    ...createEmptySnapshot(),
    libraryRevision: 42,
    concepts,
    expressions,
  };
}

describe('buildConceptTargetOptions (DataOperationsPanel memoized concept dropdown options)', () => {
  it('returns an empty array for null, undefined, or empty snapshots', () => {
    expect(buildConceptTargetOptions(null, 'no expressions')).toEqual([]);
    expect(buildConceptTargetOptions(undefined, 'no expressions')).toEqual([]);
    expect(buildConceptTargetOptions(createEmptySnapshot(), 'no expressions')).toEqual([]);
  });

  it('formats concepts with 0, 1, 2, and 3 expressions identically to legacy inline filtering while preserving expression order', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      concepts: [
        conceptFixture('concept-zero-0001', { createdAt: TS }),
        conceptFixture('concept-one-0002', { createdAt: TS }),
        conceptFixture('concept-two-0003', { createdAt: TS }),
        conceptFixture('concept-three-0004', { createdAt: TS }),
        conceptFixture('short', { createdAt: TS }),
      ],
      expressions: [
        // Orphan expression referencing a non-existent concept should be ignored cleanly.
        expressionFixture('e-orphan', 'nonexistent-concept', 'Orphan Term', { createdAt: TS }),
        expressionFixture('e-1a', 'concept-one-0002', 'gingival crevicular fluid', { createdAt: TS }),
        expressionFixture('e-2a', 'concept-two-0003', 'osteoclastogenesis', { createdAt: TS }),
        expressionFixture('e-2b', 'concept-two-0003', 'osteoklastogenez', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture('e-3a', 'concept-three-0004', 'First Term', { createdAt: TS }),
        expressionFixture('e-3b', 'concept-three-0004', 'Second Term', { createdAt: TS }),
        expressionFixture('e-3c', 'concept-three-0004', 'Third Term (truncated)', { createdAt: TS }),
        expressionFixture('e-short', 'short', 'Short ID Term', { createdAt: TS }),
      ],
    };

    const actual = buildConceptTargetOptions(snapshot, 'no expressions');
    const expected = buildLegacyConceptTargetOptions(snapshot, 'no expressions');

    expect(actual).toEqual(expected);
    expect(actual).toEqual([
      { id: 'concept-zero-0001', label: 'concept- (no expressions)' },
      { id: 'concept-one-0002', label: 'concept- (gingival crevicular fluid)' },
      { id: 'concept-two-0003', label: 'concept- (osteoclastogenesis / osteoklastogenez)' },
      { id: 'concept-three-0004', label: 'concept- (First Term / Second Term)' },
      { id: 'short', label: 'short (Short ID Term)' },
    ]);
  });

  it('uses the localized fallback label when a concept has zero expressions', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      concepts: [
        conceptFixture('c-empty-tr-0001', { createdAt: TS }),
        conceptFixture('c-with-expr-0002', { createdAt: TS }),
      ],
      expressions: [
        expressionFixture('e-1', 'c-with-expr-0002', 'periodontal ligament', { createdAt: TS }),
      ],
    };

    const enOptions = buildConceptTargetOptions(snapshot, 'no expressions');
    const trOptions = buildConceptTargetOptions(snapshot, 'ifade yok');

    expect(enOptions[0]).toEqual({ id: 'c-empty-tr-0001', label: 'c-empty- (no expressions)' });
    expect(trOptions[0]).toEqual({ id: 'c-empty-tr-0001', label: 'c-empty- (ifade yok)' });
    expect(trOptions[1]).toEqual({ id: 'c-with-expr-0002', label: 'c-with-e (periodontal ligament)' });
  });

  it('scales linearly on a 10,000-expression (5,000-concept) snapshot and avoids per-row quadratic rescans', () => {
    const snap10k = buildSyntheticScaleSnapshot(10000);
    const noExpressionsLabel = 'no expressions';

    // Pre-index once in O(C + E)
    const t0Indexed = performance.now();
    const indexedOptions = buildConceptTargetOptions(snap10k, noExpressionsLabel);
    const indexedMs = performance.now() - t0Indexed;

    // Reusing memoized options across 10 linked rows performs O(1) reference reuse
    const t0Reuse = performance.now();
    const reusedAcross10Rows = Array.from({ length: 10 }, () => indexedOptions);
    const reuseMs = performance.now() - t0Reuse;

    expect(indexedOptions).toHaveLength(5000);
    expect(reusedAcross10Rows).toHaveLength(10);
    expect(reusedAcross10Rows[0]).toBe(indexedOptions);
    expect(indexedOptions[0]).toEqual({
      id: 'c-000000-scale',
      label: 'c-000000 (Synthetic_Periodontal_Biomarker_0_EN / Sentetik_Periodontal_Biyobelirteç_0_TR)',
    });
    expect(indexedOptions[4999]).toEqual({
      id: 'c-004999-scale',
      label: 'c-004999 (Synthetic_Periodontal_Biomarker_4999_EN / Sentetik_Periodontal_Biyobelirteç_4999_TR)',
    });

    // Compare against 1 legacy row (10 linked rows would be ~10x slower) to verify output parity and speedup
    const t0Legacy1Row = performance.now();
    const legacyOptions = buildLegacyConceptTargetOptions(snap10k, noExpressionsLabel);
    const legacy1RowMs = performance.now() - t0Legacy1Row;

    expect(indexedOptions).toEqual(legacyOptions);
    // Indexed precomputation should be dramatically faster than even a single legacy O(C * E) pass
    expect(indexedMs).toBeLessThan(legacy1RowMs);
    expect(indexedMs).toBeLessThan(200);
    expect(reuseMs).toBeLessThan(5);
  });
});
