import { describe, expect, it } from 'vitest';
import {
  createEmptySnapshot,
  parseConcept,
  parseExpression,
  parseLibrarySnapshot,
  parseProvenance,
  parseVerificationAssertion,
  type Expression,
  type LibrarySnapshot,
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
});
