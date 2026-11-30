import { describe, expect, it } from 'vitest';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import {
  applyPhraseEditorialChange,
  approvePhraseEditorialChange,
  proposePhraseEditorialChange,
  type PhraseEditorialChangePayload,
} from '@/application/phrasebank-session';

const TS = '2026-11-30T12:00:00.000Z';

describe('WP05 P3: Reviewed immutable phrase & editorial session edits', () => {
  it('proposes, previews, approves, and atomically applies phrase, variant, rule, and profile edits with deterministic SHA-256 digest and idempotent replay', async () => {
    const empty = createEmptyPhraseEditorialWorkspace();

    const payload: PhraseEditorialChangePayload = {
      schemaVersion: 1,
      batchId: 'pb-batch-1',
      baseWorkspaceRevision: 0,
      ops: [
        {
          kind: 'createPhrase',
          opId: 'op-1',
          phrase: {
            id: 'phr-1',
            revision: 0,
            kind: 'phrase',
            rhetoricalFunction: 'methods-analysis',
            section: 'methods',
            register: 'formal-academic',
            grammaticalPattern: 'Statistical significance was set at [threshold].',
            usageRestrictions: 'Report exact alpha level.',
            equivalenceKind: 'functional-equivalent',
            equivalenceNote: 'EN/TR methods statistical threshold pair.',
            relatedCanonicalConceptIds: [],
            archived: false,
            sourceMarker: 'user-authored',
            createdAt: TS,
            updatedAt: TS,
          },
          firstVariant: {
            id: 'var-1',
            phraseId: 'phr-1',
            revision: 0,
            text: 'Statistical significance was set at p < 0.05.',
            language: { kind: 'language', tag: 'en' },
            role: 'preferred',
            createdAt: TS,
            updatedAt: TS,
          },
        },
        {
          kind: 'addVariant',
          opId: 'op-2',
          expectedPhraseRevision: 0,
          variant: {
            id: 'var-2',
            phraseId: 'phr-1',
            revision: 0,
            text: 'İstatistiksel anlamlılık düzeyi p < 0.05 olarak belirlendi.',
            language: { kind: 'language', tag: 'tr' },
            role: 'preferred',
            createdAt: TS,
            updatedAt: TS,
          },
        },
        {
          kind: 'createRule',
          opId: 'op-3',
          rule: {
            id: 'rule-1',
            revision: 0,
            kind: 'avoid-form',
            language: { kind: 'language', tag: 'en' },
            scopeSection: 'results',
            literalTarget: 'proves',
            rationale: 'Use hedged scientific verbs rather than absolute proof claims.',
            caseSensitive: false,
            active: true,
            advisoryOnly: true,
            createdAt: TS,
            updatedAt: TS,
          },
        },
        {
          kind: 'createProfile',
          opId: 'op-4',
          profile: {
            id: 'prof-1',
            revision: 0,
            name: 'Synthetic Academic Hedging',
            locale: 'bilingual-en-tr',
            description: 'Synthetic editorial profile.',
            ruleIds: ['rule-1'],
            active: true,
            createdAt: TS,
            updatedAt: TS,
          },
        },
      ],
    };

    const proposal = await proposePhraseEditorialChange(empty, payload);
    expect(proposal.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(proposal.previews).toHaveLength(4);
    expect(Object.isFrozen(proposal)).toBe(true);
    // Unapproved proposal leaves workspace untouched
    expect(empty.workspaceRevision).toBe(0);
    expect(empty.phrases).toHaveLength(0);

    const approval = approvePhraseEditorialChange(proposal);
    const applied = await applyPhraseEditorialChange(empty, proposal, approval);
    expect(applied.status).toBe('applied');
    if (applied.status !== 'applied') throw new Error('Expected applied');
    expect(applied.revision).toBe(1);
    expect(applied.nextSnapshot.phrases).toHaveLength(1);
    expect(applied.nextSnapshot.variants).toHaveLength(2);
    expect(applied.nextSnapshot.rules).toHaveLength(1);
    expect(applied.nextSnapshot.profiles).toHaveLength(1);
    expect(applied.nextSnapshot.phrases[0].revision).toBe(1); // bumped by addVariant

    // Idempotent replay on same batchId
    const replayed = await applyPhraseEditorialChange(applied.nextSnapshot, proposal, approval);
    expect(replayed.status).toBe('replay');
  });

  it('rejects stale revision, tampered digest, mismatched approval, and over-cap batches fail-closed', async () => {
    const empty = createEmptyPhraseEditorialWorkspace();
    const proposal = await proposePhraseEditorialChange(empty, {
      schemaVersion: 1,
      batchId: 'pb-batch-guard',
      baseWorkspaceRevision: 0,
      ops: [
        {
          kind: 'createRule',
          opId: 'op-g1',
          rule: {
            id: 'rule-g1',
            revision: 0,
            kind: 'abbreviation-policy',
            language: { kind: 'language', tag: 'en' },
            scopeSection: 'all',
            literalTarget: 'et al.',
            preferredReplacement: 'et al.',
            rationale: 'Keep period after al.',
            caseSensitive: true,
            active: true,
            advisoryOnly: true,
            createdAt: TS,
            updatedAt: TS,
          },
        },
      ],
    });
    const approval = approvePhraseEditorialChange(proposal);

    // 1. Stale base revision
    const drifted = { ...empty, workspaceRevision: 4 };
    const staleRes = await applyPhraseEditorialChange(drifted, proposal, approval);
    expect(staleRes.status).toBe('stale');

    // 2. Tampered approval digest
    const badApproval = { ...approval, proposalDigest: '0'.repeat(64) };
    const tamperedRes = await applyPhraseEditorialChange(empty, proposal, badApproval);
    expect(tamperedRes.status).toBe('invalid');

    // 3. Over 250 ops rejected
    const overCapOps = Array.from({ length: 251 }, (_, i) => ({
      kind: 'createRule' as const,
      opId: `op-cap-${i}`,
      rule: {
        id: `rule-cap-${i}`,
        revision: 0,
        kind: 'avoid-form' as const,
        language: { kind: 'language' as const, tag: 'en' as const },
        scopeSection: 'all' as const,
        literalTarget: `avoid-${i}`,
        rationale: 'Cap test',
        caseSensitive: true,
        active: true,
        advisoryOnly: true as const,
        createdAt: TS,
        updatedAt: TS,
      },
    }));
    await expect(
      proposePhraseEditorialChange(empty, {
        schemaVersion: 1,
        batchId: 'pb-batch-overcap',
        baseWorkspaceRevision: 0,
        ops: overCapOps,
      }),
    ).rejects.toThrow(/250/);
  });
});
