import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  browseScopedCurationDecisions,
  matchesDecisionMemorySurface,
  matchScopedAdvisoryDecisions,
  normalizeDecisionKey,
} from '@/application/decision-memory';
import { matchDecisionMemoryAdvisory } from '@/application/shared-terminology-review';
import {
  CANONICAL_SCHEMA_VERSION,
  createConceptRecord,
  createExpressionRecord,
  DEFAULT_EMPTY_GENERATION,
  type CurationDecision,
  type LibrarySnapshot,
} from '@/domain/schema';
import { CurationPanel } from '@/features/library/CurationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';

const NOW = '2026-12-24T00:00:00.000Z';

function makeDecision(overrides: Partial<CurationDecision> = {}): CurationDecision {
  const observedSurface = overrides.observedSurface ?? 'İnflamasyon';
  const language = overrides.language ?? { kind: 'language', tag: 'tr' as const };
  return {
    id: overrides.id ?? 'dec-1',
    revision: overrides.revision ?? 0,
    observedSurface,
    normalizedKey:
      overrides.normalizedKey ?? normalizeDecisionKey(observedSurface, language),
    domainScope: overrides.domainScope ?? 'İmmünoloji',
    language,
    conceptId: overrides.conceptId === undefined ? 'concept-1' : overrides.conceptId,
    action: overrides.action ?? 'defer',
    reason: overrides.reason ?? 'Reviewed bilingual fixture',
    policyVersion: overrides.policyVersion ?? 'curation-memory-v1',
    status: overrides.status ?? 'active',
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

function makeSnapshot(
  decisions: readonly CurationDecision[],
  overrides: Partial<LibrarySnapshot> = {},
): LibrarySnapshot {
  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration: DEFAULT_EMPTY_GENERATION,
    libraryRevision: 1,
    concepts: [],
    expressions: [],
    assertions: [],
    provenance: [],
    evidence: [],
    relations: [],
    domainProfiles: [],
    decisions: [...decisions],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
    recoveryHistory: [],
    ...overrides,
  };
}

describe('normalizeDecisionKey', () => {
  it('folds Turkish dotted and dotless I deterministically without U+0307 expansion', () => {
    expect(normalizeDecisionKey('İSTANBUL', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('İstanbul', { kind: 'language', tag: 'tr' })).toBe('istanbul');
    expect(normalizeDecisionKey('I\u0307stanbul', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('i\u0307stanbul', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('Işık', 'tr')).toBe('ışık');
    expect(normalizeDecisionKey('IŞIK', 'tr')).toBe('ışık');
    expect(normalizeDecisionKey('ISIK', 'tr')).toBe('ısık');
    expect(normalizeDecisionKey('Işık', 'tr')).not.toBe(normalizeDecisionKey('işık', 'tr'));
    expect(normalizeDecisionKey('IŞIK', 'tr')).not.toBe(normalizeDecisionKey('İŞIK', 'tr'));
  });

  it('folds English and non-Turkish surfaces deterministically regardless of host locale', () => {
    expect(normalizeDecisionKey('  Inflammation  ', 'en')).toBe('inflammation');
    expect(normalizeDecisionKey('INFLAMMATION', 'en-US')).toBe('inflammation');
    expect(normalizeDecisionKey('INFLAMMATION', { kind: 'language', tag: 'en-GB' })).toBe('inflammation');
    expect(normalizeDecisionKey('ISO-1234', { kind: 'shared' })).toBe('iso-1234');
    expect(normalizeDecisionKey('   ', 'tr')).toBe('');
  });
});

describe('matchesDecisionMemorySurface legacy-key guard and no canonical mutation', () => {
  it('prevents observedSurface IŞIK with legacy normalizedKey işik from matching dotted-I queries', () => {
    const legacyUpper = Object.freeze(
      makeDecision({
        id: 'dec-legacy-isik-upper',
        observedSurface: 'IŞIK',
        // Legacy ASCII .toLowerCase() produced 'işik' (dotted i) from dotless 'IŞIK'
        normalizedKey: 'IŞIK'.toLowerCase(),
        domainScope: 'Optik',
        language: { kind: 'language', tag: 'tr' },
        conceptId: null,
      }),
    );
    const legacyTitle = Object.freeze(
      makeDecision({
        id: 'dec-legacy-isik-title',
        observedSurface: 'Işık',
        // Legacy ASCII .toLowerCase() produced 'işık'
        normalizedKey: 'Işık'.toLowerCase(),
        domainScope: 'Optik',
        language: { kind: 'language', tag: 'tr' },
        conceptId: null,
      }),
    );
    const legacyDotted = Object.freeze(
      makeDecision({
        id: 'dec-legacy-inflamasyon',
        observedSurface: 'İnflamasyon',
        // Legacy ASCII .toLowerCase() produced 'i\u0307nflamasyon'
        normalizedKey: 'İnflamasyon'.toLowerCase(),
        domainScope: 'İmmünoloji',
        language: { kind: 'language', tag: 'tr' },
        conceptId: null,
      }),
    );

    const snapshot = makeSnapshot([legacyUpper, legacyTitle, legacyDotted]);
    const snapshotBefore = JSON.stringify(snapshot);

    // Dotless queries match dotless legacy records
    expect(matchesDecisionMemorySurface(legacyUpper, 'IŞIK', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(legacyUpper, 'ışık', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(legacyTitle, 'IŞIK', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(legacyTitle, 'ışık', 'tr')).toBe(true);

    // Dotted queries MUST NOT match dotless legacy records despite corrupted normalizedKey
    expect(matchesDecisionMemorySurface(legacyUpper, 'İŞIK', 'tr')).toBe(false);
    expect(matchesDecisionMemorySurface(legacyUpper, 'işik', 'tr')).toBe(false);
    expect(matchesDecisionMemorySurface(legacyUpper, 'işık', 'tr')).toBe(false);
    expect(matchesDecisionMemorySurface(legacyTitle, 'İŞIK', 'tr')).toBe(false);
    expect(matchesDecisionMemorySurface(legacyTitle, 'işık', 'tr')).toBe(false);

    // Advisory lookup enforces the same legacy-key guard
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'ışık',
        languageTag: 'tr',
        subjectFields: ['optik'],
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-isik-upper');
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'işik',
        languageTag: 'tr',
        subjectFields: ['optik'],
        snapshot,
      }),
    ).toBeUndefined();
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'İŞIK',
        languageTag: 'tr',
        subjectFields: ['optik'],
        snapshot,
      }),
    ).toBeUndefined();

    // Dotted legacy record matches dotted queries, rejects dotless queries
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'inflamasyon',
        languageTag: 'tr',
        subjectFields: ['immünoloji'],
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-inflamasyon');
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'INFLAMASYON',
        languageTag: 'tr',
        subjectFields: ['immünoloji'],
        snapshot,
      }),
    ).toBeUndefined();

    // Exact scoped advisory and broad browsing also honor the legacy-key guard
    expect(
      matchScopedAdvisoryDecisions({
        decisions: snapshot.decisions,
        conceptId: null,
        surface: 'işik',
        domainScope: 'Optik',
        language: 'tr',
      }),
    ).toEqual([]);
    expect(
      browseScopedCurationDecisions({
        decisions: snapshot.decisions,
        conceptId: null,
        query: 'işik',
        language: 'tr',
      }),
    ).toEqual([]);
    expect(
      browseScopedCurationDecisions({
        decisions: snapshot.decisions,
        conceptId: null,
        query: 'ışık',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-legacy-isik-title', 'dec-legacy-isik-upper']);

    // Canonical snapshot & stored records must never be mutated
    expect(JSON.stringify(snapshot)).toBe(snapshotBefore);
    expect(legacyUpper.normalizedKey).toBe('IŞIK'.toLowerCase());
    expect(legacyTitle.normalizedKey).toBe('Işık'.toLowerCase());
    expect(legacyDotted.normalizedKey).toBe('İnflamasyon'.toLowerCase());
  });
});

describe('matchDecisionMemoryAdvisory Turkish/English round-trip', () => {
  it('matches Turkish İ/i and I/ı decisions round-trip without cross-colliding dotless and dotted I', () => {
    const dottedDecision = makeDecision({
      id: 'dec-tr-dotted',
      observedSurface: 'İnflamasyon',
      domainScope: 'İmmünoloji',
      language: { kind: 'language', tag: 'tr' },
      conceptId: 'concept-tr-1',
    });
    const dotlessDecision = makeDecision({
      id: 'dec-tr-dotless',
      observedSurface: 'Işık',
      domainScope: 'Optik',
      language: { kind: 'language', tag: 'tr' },
      conceptId: 'concept-tr-2',
    });
    const snapshot = makeSnapshot([dottedDecision, dotlessDecision]);

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'inflamasyon',
        languageTag: 'tr',
        subjectFields: ['immünoloji'],
        conceptId: 'concept-tr-1',
        snapshot,
      })?.decisionId,
    ).toBe('dec-tr-dotted');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'İNFLAMASYON',
        languageTag: 'tr',
        subjectFields: ['İMMÜNOLOJİ'],
        conceptId: 'concept-tr-1',
        snapshot,
      })?.decisionId,
    ).toBe('dec-tr-dotted');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'ışık',
        languageTag: 'tr',
        subjectFields: ['optik'],
        conceptId: 'concept-tr-2',
        snapshot,
      })?.decisionId,
    ).toBe('dec-tr-dotless');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'işık',
        languageTag: 'tr',
        subjectFields: ['optik'],
        conceptId: 'concept-tr-2',
        snapshot,
      }),
    ).toBeUndefined();
  });

  it('matches English decisions deterministically under en and en-US/en-GB tags', () => {
    const enDecision = makeDecision({
      id: 'dec-en-1',
      observedSurface: 'Inflammatory Response',
      domainScope: 'Immunology',
      language: { kind: 'language', tag: 'en' },
      conceptId: 'concept-en-1',
    });
    const snapshot = makeSnapshot([enDecision]);

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'INFLAMMATORY RESPONSE',
        languageTag: 'en-US',
        subjectFields: ['immunology'],
        conceptId: 'concept-en-1',
        snapshot,
      })?.decisionId,
    ).toBe('dec-en-1');
  });
});

describe('separation of exact advisory matching vs broad browsing', () => {
  const decisions: CurationDecision[] = [
    makeDecision({
      id: 'dec-tr-1',
      conceptId: 'concept-1',
      observedSurface: 'İnflamasyon',
      domainScope: 'İmmünoloji',
      language: { kind: 'language', tag: 'tr' },
    }),
    makeDecision({
      id: 'dec-en-1',
      conceptId: null,
      observedSurface: 'Inflammation',
      domainScope: 'Immunology',
      language: { kind: 'language', tag: 'en' },
    }),
    makeDecision({
      id: 'dec-other-concept',
      conceptId: 'concept-2',
      observedSurface: 'Other concept',
      domainScope: 'General',
      language: { kind: 'language', tag: 'en' },
    }),
    makeDecision({
      id: 'dec-archived',
      conceptId: 'concept-1',
      status: 'archived',
      observedSurface: 'İnflamasyon',
      domainScope: 'İmmünoloji',
      language: { kind: 'language', tag: 'tr' },
    }),
  ];

  it('matchScopedAdvisoryDecisions enforces exact surface, exact domain scope, and explicit language filter', () => {
    // Exact Turkish match succeeds
    expect(
      matchScopedAdvisoryDecisions({
        decisions,
        conceptId: 'concept-1',
        surface: 'İNFLAMASYON',
        domainScope: 'immünoloji',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);

    // Substring-only surface or substring-only domain scope MUST NOT match exact advisory
    expect(
      matchScopedAdvisoryDecisions({
        decisions,
        conceptId: 'concept-1',
        surface: 'inflam',
        domainScope: 'immünoloji',
        language: 'tr',
      }),
    ).toEqual([]);
    expect(
      matchScopedAdvisoryDecisions({
        decisions,
        conceptId: 'concept-1',
        surface: 'inflamasyon',
        domainScope: 'immün',
        language: 'tr',
      }),
    ).toEqual([]);

    // Wrong language MUST NOT match exact advisory
    expect(
      matchScopedAdvisoryDecisions({
        decisions,
        conceptId: 'concept-1',
        surface: 'İnflamasyon',
        domainScope: 'İmmünoloji',
        language: 'en',
      }),
    ).toEqual([]);

    // Empty surface or empty domain scope returns []
    expect(
      matchScopedAdvisoryDecisions({
        decisions,
        conceptId: 'concept-1',
        surface: '',
        domainScope: 'İmmünoloji',
        language: 'tr',
      }),
    ).toEqual([]);
  });

  it('browseScopedCurationDecisions lists active concept/global decisions and supports optional language/query/scope filters', () => {
    // Unfiltered browse returns active decisions for selected concept + global decisions
    expect(
      browseScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
      }).map((d) => d.id),
    ).toEqual(['dec-en-1', 'dec-tr-1']);

    // Explicit language filter narrows browse results
    expect(
      browseScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);
    expect(
      browseScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        language: 'en',
      }).map((d) => d.id),
    ).toEqual(['dec-en-1']);

    // Optional substring query & scope narrow browse results with Turkish-safe folding
    expect(
      browseScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'inflam',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);
    expect(
      browseScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        domainScope: 'immün',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);
  });
});

describe('CurationPanel relation labels and static locale-safety invariant', () => {
  it('renders human-readable concept labels on relation rows with raw ID tooltip and fallback', () => {
    const c1Id = '11111111-1111-4111-8111-111111111111';
    const c2Id = '22222222-2222-4222-8222-222222222222';
    const missingId = '33333333-3333-4333-8333-333333333333';

    const c1 = createConceptRecord({ id: c1Id, createdAt: NOW, updatedAt: NOW });
    const c2 = createConceptRecord({ id: c2Id, createdAt: NOW, updatedAt: NOW });
    const e1 = createExpressionRecord({
      id: 'expr-1',
      conceptId: c1Id,
      text: 'İnflamasyon',
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const e2 = createExpressionRecord({
      id: 'expr-2',
      conceptId: c2Id,
      text: 'Işık',
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: NOW,
      updatedAt: NOW,
    });

    const snapshot = makeSnapshot([], {
      concepts: [c1, c2],
      expressions: [e1, e2],
      relations: [
        {
          id: 'rel-1',
          kind: 'related',
          fromConceptId: c1Id,
          toConceptId: c2Id,
          evidenceIds: [],
          status: 'active',
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: 'rel-fallback',
          kind: 'broader',
          fromConceptId: c1Id,
          toConceptId: missingId,
          evidenceIds: [],
          status: 'active',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });

    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(CurationPanel, {
          snapshot,
          disabled: false,
          onPropose: async () => {},
        }),
      ),
    );

    expect(html).toContain('related: İnflamasyon → Işık (active)');
    expect(html).toContain(`title="${c1Id} → ${c2Id}"`);
    expect(html).toContain(`broader: İnflamasyon → ${missingId} (active)`);
  });

  it('has zero host-locale toLocaleLowerCase() or localeCompare() calls', () => {
    const source = readFileSync(
      path.resolve(process.cwd(), 'src/features/library/CurationPanel.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/\.toLocaleLowerCase\s*\(/);
    expect(source).not.toMatch(/\.localeCompare\s*\(/);
  });
});
