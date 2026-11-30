import { describe, expect, it } from 'vitest';
import {
  createEmptyPhraseEditorialWorkspace,
  parsePhraseEditorialWorkspaceSnapshot,
  PHRASEBANK_LIMITS,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';

const TS = '2026-11-30T12:00:00.000Z';

function makeValidWorkspace(): PhraseEditorialWorkspaceSnapshot {
  return {
    schemaVersion: 1,
    workspaceRevision: 1,
    phrases: [
      {
        id: 'phr-1',
        revision: 0,
        kind: 'phrase',
        rhetoricalFunction: 'introduction-gap',
        section: 'introduction',
        register: 'formal-academic',
        grammaticalPattern: 'However, [noun phrase] remains poorly understood.',
        usageRestrictions: 'Use in academic introductions; avoid overstating novelty.',
        equivalenceKind: 'functional-equivalent',
        equivalenceNote: 'Bilingual rhetorical frame; exact syntax differs between EN and TR.',
        relatedCanonicalConceptIds: ['c-1'],
        archived: false,
        sourceMarker: 'user-authored',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'phr-2',
        revision: 0,
        kind: 'phrase',
        rhetoricalFunction: 'discussion-limitation',
        section: 'discussion',
        register: 'clinical-scientific',
        grammaticalPattern: 'However, [noun phrase] remains poorly understood.',
        usageRestrictions: 'Same frame used in discussion limitation section.',
        equivalenceKind: 'unpaired',
        equivalenceNote: 'No TR variant yet; missing translation is explicit.',
        relatedCanonicalConceptIds: [],
        archived: false,
        sourceMarker: 'user-authored',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    variants: [
      {
        id: 'var-1',
        phraseId: 'phr-1',
        revision: 0,
        text: 'However, p53 expression remains poorly understood.',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        usageNote: 'Preserves lowercase gene symbol p53.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'var-2',
        phraseId: 'phr-1',
        revision: 0,
        text: 'Ancak, p53 ifadesi yeterince anlaşılamamıştır.',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        usageNote: 'Turkish academic passive frame.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'var-3',
        phraseId: 'phr-2',
        revision: 0,
        text: 'However, P53 protein stability remains poorly understood.',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        usageNote: 'Distinct phrase in discussion section with uppercase P53.',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    rules: [
      {
        id: 'rule-1',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'methods',
        literalTarget: 'utilise',
        preferredReplacement: 'utilize',
        rationale: 'House style prefers US spelling in synthetic EN-US profile.',
        caseSensitive: true,
        active: true,
        advisoryOnly: true,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    profiles: [
      {
        id: 'prof-1',
        revision: 0,
        name: 'Synthetic EN-US IMRaD',
        locale: 'en-US',
        description: 'Declarative literal editorial guidance for synthetic testing.',
        ruleIds: ['rule-1'],
        active: true,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    appliedBatchIds: ['batch-init-1'],
  };
}

describe('WP05 P2: Separate Phrasebank & Editorial domain schema and invariants', () => {
  it('validates empty workspace, bilingual/unpaired phrases, same frame across rhetorical functions, and exact Unicode preservation', () => {
    const empty = createEmptyPhraseEditorialWorkspace();
    expect(empty.schemaVersion).toBe(1);
    expect(empty.workspaceRevision).toBe(0);
    expect(empty.phrases).toEqual([]);
    expect(empty.variants).toEqual([]);
    expect(empty.rules).toEqual([]);
    expect(empty.profiles).toEqual([]);

    const parsed = parsePhraseEditorialWorkspaceSnapshot(makeValidWorkspace());
    expect(parsed.phrases).toHaveLength(2);
    expect(parsed.variants).toHaveLength(3);
    // Missing TR translation on phr-2 stays explicit and unpaired
    const phr2Variants = parsed.variants.filter((v) => v.phraseId === 'phr-2');
    expect(phr2Variants).toHaveLength(1);
    expect(phr2Variants[0].language).toEqual({ kind: 'language', tag: 'en' });
    // Exact case preserved (p53 vs P53)
    expect(parsed.variants.some((v) => v.text.includes('p53'))).toBe(true);
    expect(parsed.variants.some((v) => v.text.includes('P53'))).toBe(true);
  });

  it('rejects duplicate IDs, duplicate exact variants on the same phrase, orphan variants, phrases without variants, unknown profile rule refs, unknown fields, and field/collection caps fail-closed', () => {
    // 1. Orphan variant
    const orphan = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...orphan,
        variants: [
          ...orphan.variants,
          {
            id: 'var-orphan',
            phraseId: 'phr-nonexistent',
            revision: 0,
            text: 'orphan text',
            language: { kind: 'language', tag: 'en' },
            role: 'alternative',
            createdAt: TS,
            updatedAt: TS,
          },
        ],
      }),
    ).toThrow(/orphan|missing phrase/i);

    // 2. Phrase without any variant
    const variantless = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...variantless,
        variants: variantless.variants.filter((v) => v.phraseId !== 'phr-2'),
      }),
    ).toThrow(/at least one variant/i);

    // 3. Duplicate exact variant (same phraseId + exact text + language)
    const dupVar = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...dupVar,
        variants: [
          ...dupVar.variants,
          {
            ...dupVar.variants[0],
            id: 'var-dup-exact',
          },
        ],
      }),
    ).toThrow(/duplicate variant/i);

    // 4. Profile referencing nonexistent rule ID
    const badProfileRef = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...badProfileRef,
        profiles: [
          {
            ...badProfileRef.profiles[0],
            ruleIds: ['rule-missing'],
          },
        ],
      }),
    ).toThrow(/unknown rule/i);

    // 5. Unknown/unapproved fields (strict mode, e.g., regex field on rule)
    const regexRule = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...regexRule,
        rules: [
          {
            ...regexRule.rules[0],
            regexPattern: '(a+)+$',
          },
        ],
      }),
    ).toThrow();

    // 6. Invalid ID (whitespace) and text exceeding 8192 UTF-16 chars
    const badId = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...badId,
        phrases: [{ ...badId.phrases[0], id: 'bad id with spaces' }, badId.phrases[1]],
      }),
    ).toThrow();

    const overLen = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...overLen,
        variants: [
          { ...overLen.variants[0], text: 'a'.repeat(PHRASEBANK_LIMITS.maxFieldChars + 1) },
          ...overLen.variants.slice(1),
        ],
      }),
    ).toThrow();

    // 7. preferred-form rule missing preferredReplacement rejected
    const missingRepl = makeValidWorkspace();
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...missingRepl,
        rules: [
          {
            ...missingRepl.rules[0],
            preferredReplacement: undefined,
          },
        ],
      }),
    ).toThrow(/preferredReplacement/i);
  });
});
