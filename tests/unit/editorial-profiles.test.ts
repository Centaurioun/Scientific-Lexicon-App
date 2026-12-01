import { describe, expect, it } from 'vitest';
import {
  buildWp06EditorialQaPolicy,
  detectEditorialRuleConflicts,
  inspectEditorialProfile,
} from '@/application/editorial-profiles';
import {
  createEmptyPhraseEditorialWorkspace,
  type EditorialProfileRecord,
  type EditorialRuleRecord,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';

const TS = '2026-11-30T12:00:00.000Z';

function makeConflictWorkspace(): PhraseEditorialWorkspaceSnapshot {
  const rules: EditorialRuleRecord[] = [
    {
      id: 'r-pref-1',
      revision: 0,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'methods',
      literalTarget: 'utilise',
      preferredReplacement: 'utilize',
      rationale: 'EN-US synthetic house preference.',
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'r-pref-conflict',
      revision: 0,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'all',
      literalTarget: 'utilise',
      preferredReplacement: 'use',
      rationale: 'Conflicting replacement in overlapping "all" scope.',
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'r-avoid-conflict',
      revision: 0,
      kind: 'avoid-form',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'methods',
      literalTarget: 'utilize',
      rationale: 'Avoids preferredReplacement of r-pref-1 in same methods scope.',
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'r-other-section',
      revision: 0,
      kind: 'avoid-form',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'discussion',
      literalTarget: 'utilise',
      rationale: 'Disjoint section from methods (though overlaps with all-scope rule).',
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'r-inactive',
      revision: 0,
      kind: 'avoid-form',
      language: { kind: 'language', tag: 'tr' },
      scopeSection: 'all',
      literalTarget: 'örnek',
      rationale: 'Inactive rule should not trigger active conflicts.',
      caseSensitive: true,
      active: false,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ];

  const profiles: EditorialProfileRecord[] = [
    {
      id: 'prof-test',
      revision: 0,
      name: 'Synthetic Conflict Demo Profile',
      locale: 'en-US',
      description: 'Contains overlapping contradictory literal rules.',
      ruleIds: ['r-pref-1', 'r-pref-conflict', 'r-avoid-conflict', 'r-other-section', 'r-inactive'],
      active: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ];

  return {
    ...createEmptyPhraseEditorialWorkspace(),
    workspaceRevision: 1,
    rules,
    profiles,
  };
}

describe('WP05 P5: Declarative editorial profiles, literal rule conflict inspector, and typed WP06 QA policy projection', () => {
  it('detects contradictory preferred-vs-avoid and conflicting preferred replacements across overlapping scopes deterministically without silently resolving them', () => {
    const ws = makeConflictWorkspace();
    const inspection = inspectEditorialProfile(ws, 'prof-test');

    expect(inspection.advisoryOnly).toBe(true);
    expect(inspection.preferredIsNotVerified).toBe(true);
    expect(inspection.activeRules).toHaveLength(4);
    expect(inspection.inactiveRules).toHaveLength(1);

    // Must detect BOTH conflicting preferred replacements AND preferred-vs-avoid contradiction
    expect(
      inspection.conflicts.some(
        (c) =>
          c.kind === 'conflicting-preferred-replacements' &&
          c.ruleIds.includes('r-pref-1') &&
          c.ruleIds.includes('r-pref-conflict'),
      ),
    ).toBe(true);
    expect(
      inspection.conflicts.some(
        (c) =>
          c.kind === 'preferred-vs-avoid-contradiction' &&
          c.ruleIds.includes('r-pref-1') &&
          c.ruleIds.includes('r-avoid-conflict'),
      ),
    ).toBe(true);
    expect(inspection.conflicts.every((c) => c.advisoryOnly && !c.autoResolved)).toBe(true);

    // Disjoint languages never falsely conflict
    const disjointConflicts = detectEditorialRuleConflicts([
      ws.rules[0],
      {
        ...ws.rules[2],
        id: 'r-tr-only',
        language: { kind: 'language', tag: 'tr' },
      },
    ]);
    expect(disjointConflicts).toHaveLength(0);
  });

  it('builds a frozen read-only WP06 editorial QA policy projection honoring protected canonical surfaces without executing WP06 audit', () => {
    const ws = makeConflictWorkspace();
    const policy = buildWp06EditorialQaPolicy(ws, 'prof-test', ['p53', 'gingival sulcus']);

    expect(policy.policyVersion).toBe(1);
    expect(policy.advisoryOnly).toBe(true);
    expect(policy.autoApplyForbidden).toBe(true);
    expect(policy.wp06AuditExecuted).toBe(false);
    expect(policy.literalRules).toHaveLength(4);
    expect(policy.protectedCanonicalSurfaces).toEqual(['gingival sulcus', 'p53']);
    expect(Object.isFrozen(policy)).toBe(true);
  });

  it('excludes preferred variants belonging to archived phrases from buildWp06EditorialQaPolicy projection (FIR-03)', () => {
    const ws = makeConflictWorkspace();
    const withArchived: PhraseEditorialWorkspaceSnapshot = {
      ...ws,
      phrases: [
        {
          id: 'phr-active',
          revision: 0,
          kind: 'phrase',
          section: 'methods',
          rhetoricalFunction: 'methods-analysis',
          register: 'formal-academic',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'phr-archived',
          revision: 1,
          kind: 'phrase',
          section: 'methods',
          rhetoricalFunction: 'methods-analysis',
          register: 'formal-academic',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: true,
          sourceMarker: 'user-authored',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      variants: [
        {
          id: 'var-active',
          phraseId: 'phr-active',
          revision: 0,
          text: 'Samples were analyzed identically.',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'var-archived',
          phraseId: 'phr-archived',
          revision: 0,
          text: 'Archived phrasing must not project.',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    };

    const policy = buildWp06EditorialQaPolicy(withArchived, 'prof-test');
    expect(policy.preferredVariants.map((v) => v.variantId)).toEqual(['var-active']);
  });
});
