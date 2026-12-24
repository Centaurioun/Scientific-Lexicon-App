import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { matchDecisionMemoryAdvisory } from '@/application/shared-terminology-review';
import {
  filterScopedCurationDecisions,
  matchesDecisionMemorySurface,
  normalizeDecisionMemoryKey,
} from '@/domain/decision-memory';
import {
  CANONICAL_SCHEMA_VERSION,
  createConceptRecord,
  createExpressionRecord,
  type CurationDecision,
  type LibrarySnapshot,
} from '@/domain/schema';
import { CurationPanel } from '@/features/library/CurationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';

const NOW = '2026-12-24T12:00:00.000Z';

function makeSnapshot(overrides: Partial<LibrarySnapshot> = {}): LibrarySnapshot {
  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration: 'gen-curation-panel-test-01',
    libraryRevision: 1,
    concepts: [],
    expressions: [],
    assertions: [],
    relations: [],
    provenance: [],
    evidence: [],
    decisions: [],
    domainProfiles: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
    recoveryHistory: [],
    ...overrides,
  };
}

function makeDecision(overrides: Partial<CurationDecision>): CurationDecision {
  const observedSurface = overrides.observedSurface ?? 'İnflamasyon';
  const language = overrides.language ?? { kind: 'language', tag: 'tr' };
  return {
    id: overrides.id ?? 'dec-01',
    revision: 0,
    observedSurface,
    normalizedKey:
      overrides.normalizedKey ?? normalizeDecisionMemoryKey(observedSurface, language),
    domainScope: overrides.domainScope ?? 'general',
    language,
    conceptId: overrides.conceptId === undefined ? null : overrides.conceptId,
    action: overrides.action ?? 'defer',
    reason: overrides.reason ?? 'Reviewed synthetic Turkish terminology decision.',
    policyVersion: overrides.policyVersion ?? 'curation-memory-v1',
    status: overrides.status ?? 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('Decision Memory language-aware normalization (Turkish I/İ/ı/i & English)', () => {
  it('normalizes Turkish dotted İ -> i and dotless I -> ı deterministically without cross-colliding', () => {
    expect(normalizeDecisionMemoryKey('İnflamasyon', 'tr')).toBe('inflamasyon');
    expect(normalizeDecisionMemoryKey('İNFLAMASYON', 'tr')).toBe('inflamasyon');
    expect(normalizeDecisionMemoryKey('I\u0307nflamasyon', 'tr')).toBe('inflamasyon');
    expect(normalizeDecisionMemoryKey('i\u0307nflamasyon', 'tr')).toBe('inflamasyon');

    expect(normalizeDecisionMemoryKey('Işık', 'tr')).toBe('ışık');
    expect(normalizeDecisionMemoryKey('IŞIK', 'tr')).toBe('ışık');
    expect(normalizeDecisionMemoryKey('ışık', 'tr')).toBe('ışık');

    expect(normalizeDecisionMemoryKey('IŞIK', 'tr')).not.toBe(
      normalizeDecisionMemoryKey('İŞIK', 'tr'),
    );
    expect(normalizeDecisionMemoryKey('INFLAMASYON', 'tr')).not.toBe(
      normalizeDecisionMemoryKey('İNFLAMASYON', 'tr'),
    );
  });

  it('constrains U+0307 removal to legacy Turkish i+U+0307 without collapsing unrelated combining sequences', () => {
    // Unrelated combining dot-above sequences (e.g., scientific time-derivative notation)
    // must NOT have U+0307 globally stripped.
    expect(normalizeDecisionMemoryKey('q\u0307', 'tr')).toBe('q\u0307');
    expect(normalizeDecisionMemoryKey('q\u0307', 'tr')).not.toBe('q');
    expect(normalizeDecisionMemoryKey('v\u0307', 'tr')).toBe('v\u0307');
    expect(normalizeDecisionMemoryKey('x\u0307', 'tr')).toBe('\u1e8b');
    expect(normalizeDecisionMemoryKey('x\u0307', 'tr')).not.toBe('x');

    // Documented legacy Turkish i\u0307 and decomposed I\u0307 still normalize to 'i'.
    expect(normalizeDecisionMemoryKey('i\u0307mmünoloji', 'tr')).toBe('immünoloji');
    expect(normalizeDecisionMemoryKey('I\u0307mmünoloji', 'tr')).toBe('immünoloji');
  });

  it('normalizes English and LanguageUse inputs deterministically without Turkish folding', () => {
    expect(normalizeDecisionMemoryKey('  Inflammation  ', 'en')).toBe('inflammation');
    expect(normalizeDecisionMemoryKey('INFLAMMATION', { kind: 'language', tag: 'en-US' })).toBe(
      'inflammation',
    );
    expect(normalizeDecisionMemoryKey('Işık', { kind: 'language', tag: 'tr' })).toBe('ışık');
    expect(normalizeDecisionMemoryKey('TNF-α', 'en')).toBe('tnf-α');
    expect(normalizeDecisionMemoryKey('   ', 'tr')).toBe('');
  });

  it('matches shared and undetermined decisions with ASCII I symmetrically under Turkish and English queries', () => {
    const sharedIso = makeDecision({
      id: 'dec-shared-iso',
      observedSurface: 'ISO-1234',
      normalizedKey: normalizeDecisionMemoryKey('ISO-1234', { kind: 'shared' }),
      domainScope: 'ISO-Standards',
      language: { kind: 'shared' },
      action: 'accept',
    });
    const undeterminedMarker = makeDecision({
      id: 'dec-undetermined-il6',
      observedSurface: 'IL-6',
      normalizedKey: normalizeDecisionMemoryKey('IL-6', { kind: 'undetermined' }),
      domainScope: 'Immunology',
      language: { kind: 'undetermined' },
      action: 'defer',
    });
    const snapshot = makeSnapshot({ decisions: [sharedIso, undeterminedMarker] });

    // Direct surface helper: ASCII I in shared/undetermined decisions matches Turkish query symmetrically
    expect(matchesDecisionMemorySurface(sharedIso, 'ISO-1234', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(sharedIso, 'iso-1234', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(sharedIso, 'ISO-1234', 'en')).toBe(true);
    expect(matchesDecisionMemorySurface(undeterminedMarker, 'IL-6', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(undeterminedMarker, 'il-6', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(undeterminedMarker, 'IL-6', 'en')).toBe(true);

    // Advisory matcher: ASCII I in surface AND domainScope matches under Turkish query
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'ISO-1234',
        languageTag: 'tr',
        subjectFields: ['ISO-Standards'],
        snapshot,
      })?.decisionId,
    ).toBe('dec-shared-iso');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'IL-6',
        languageTag: 'tr',
        subjectFields: ['Immunology'],
        snapshot,
      })?.decisionId,
    ).toBe('dec-undetermined-il6');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'il-6',
        languageTag: 'en-US',
        subjectFields: ['immunology'],
        snapshot,
      })?.decisionId,
    ).toBe('dec-undetermined-il6');
  });

  it('matches Turkish I/İ Decision Memory advisories accurately in matchDecisionMemoryAdvisory', () => {
    const decDotlessI = makeDecision({
      id: 'dec-tr-dotless-i',
      observedSurface: 'Işık',
      normalizedKey: normalizeDecisionMemoryKey('Işık', 'tr'),
      domainScope: 'Fotonik',
      action: 'accept',
      reason: 'Dotless I Turkish optics term.',
    });
    const decDottedI = makeDecision({
      id: 'dec-tr-dotted-i',
      observedSurface: 'İnflamasyon',
      normalizedKey: normalizeDecisionMemoryKey('İnflamasyon', 'tr'),
      domainScope: 'İmmünoloji',
      action: 'reject',
      reason: 'Dotted İ Turkish immunology term.',
    });
    const snapshot = makeSnapshot({ decisions: [decDotlessI, decDottedI] });

    // Dotless I matches IŞIK / ışık, does not match İŞIK / işık
    const matchedDotless = matchDecisionMemoryAdvisory({
      surface: 'IŞIK',
      languageTag: 'tr',
      subjectFields: ['fotonik'],
      snapshot,
    });
    expect(matchedDotless?.decisionId).toBe('dec-tr-dotless-i');
    expect(matchedDotless?.decisionKind).toBe('accept');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'İŞIK',
        languageTag: 'tr',
        subjectFields: ['fotonik'],
        snapshot,
      }),
    ).toBeUndefined();

    // Dotted İ matches İNFLAMASYON / inflamasyon / decomposed I\u0307, does not match INFLAMASYON
    const matchedDotted = matchDecisionMemoryAdvisory({
      surface: 'İNFLAMASYON',
      languageTag: 'tr',
      subjectFields: ['immünoloji'],
      snapshot,
    });
    expect(matchedDotted?.decisionId).toBe('dec-tr-dotted-i');
    expect(matchedDotted?.decisionKind).toBe('reject');

    const matchedDecomposed = matchDecisionMemoryAdvisory({
      surface: 'I\u0307nflamasyon',
      languageTag: 'tr',
      subjectFields: ['İMMÜNOLOJİ'],
      snapshot,
    });
    expect(matchedDecomposed?.decisionId).toBe('dec-tr-dotted-i');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'INFLAMASYON',
        languageTag: 'tr',
        subjectFields: ['immünoloji'],
        snapshot,
      }),
    ).toBeUndefined();
  });

  it('preserves backward compatibility with legacy Turkish records saved via ASCII .toLowerCase()', () => {
    const legacyDotless = makeDecision({
      id: 'dec-legacy-dotless',
      observedSurface: 'Işık',
      // Legacy bug: 'Işık'.toLowerCase() produced 'işık'
      normalizedKey: 'Işık'.toLowerCase(),
      domainScope: 'general',
    });
    const legacyDotted = makeDecision({
      id: 'dec-legacy-dotted',
      observedSurface: 'İnflamasyon',
      // Legacy bug: 'İnflamasyon'.toLowerCase() produced 'i\u0307nflamasyon'
      normalizedKey: 'İnflamasyon'.toLowerCase(),
      domainScope: 'general',
    });
    const snapshot = makeSnapshot({ decisions: [legacyDotless, legacyDotted] });

    // Legacy records still match their true Turkish surfaces
    expect(matchesDecisionMemorySurface(legacyDotless, 'IŞIK', 'tr')).toBe(true);
    expect(matchesDecisionMemorySurface(legacyDotless, 'ışık', 'tr')).toBe(true);
    // And do NOT falsely match dotted İŞIK despite the corrupted legacy normalizedKey
    expect(matchesDecisionMemorySurface(legacyDotless, 'İŞIK', 'tr')).toBe(false);
    expect(matchesDecisionMemorySurface(legacyDotless, 'işık', 'tr')).toBe(false);

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'IŞIK',
        languageTag: 'tr',
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-dotless');
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'İŞIK',
        languageTag: 'tr',
        snapshot,
      }),
    ).toBeUndefined();

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'İNFLAMASYON',
        languageTag: 'tr',
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-dotted');
    expect(
      matchDecisionMemoryAdvisory({
        surface: 'INFLAMASYON',
        languageTag: 'tr',
        snapshot,
      }),
    ).toBeUndefined();

    // Stored records remain unmutated
    expect(legacyDotless.normalizedKey).toBe('Işık'.toLowerCase());
    expect(legacyDotted.normalizedKey).toBe('İnflamasyon'.toLowerCase());
  });
});

describe('filterScopedCurationDecisions (browsing, scope consistency & legacy-key guard)', () => {
  it('lists active concept-scoped and global decisions deterministically without requiring query or scope', () => {
    const decisions: CurationDecision[] = [
      makeDecision({ id: 'dec-b', conceptId: 'concept-1', observedSurface: 'İnflamasyon', domainScope: 'İmmünoloji' }),
      makeDecision({ id: 'dec-a', conceptId: null, observedSurface: 'Global term', domainScope: 'General', language: { kind: 'language', tag: 'en' } }),
      makeDecision({ id: 'dec-other', conceptId: 'concept-2', observedSurface: 'Other concept' }),
      makeDecision({ id: 'dec-archived', conceptId: 'concept-1', status: 'archived', observedSurface: 'Archived' }),
    ];

    const visible = filterScopedCurationDecisions({
      decisions,
      conceptId: 'concept-1',
    });
    expect(visible.map((d) => d.id)).toEqual(['dec-a', 'dec-b']);
  });

  it('normalizes domainScope and query consistently with advisory matching across Turkish, English, and shared decisions', () => {
    const decisions: CurationDecision[] = [
      makeDecision({
        id: 'dec-tr-dotted',
        conceptId: 'concept-1',
        observedSurface: 'İnflamasyon',
        domainScope: 'İmmünoloji',
        language: { kind: 'language', tag: 'tr' },
      }),
      makeDecision({
        id: 'dec-tr-legacy-dotless',
        conceptId: 'concept-1',
        observedSurface: 'Işık',
        normalizedKey: 'Işık'.toLowerCase(),
        domainScope: 'Fotonik',
        language: { kind: 'language', tag: 'tr' },
      }),
      makeDecision({
        id: 'dec-shared-iso',
        conceptId: 'concept-1',
        observedSurface: 'ISO-1234',
        normalizedKey: 'iso-1234',
        domainScope: 'ISO-Standards',
        language: { kind: 'shared' },
      }),
    ];

    // Scope comparison is normalized (case/Turkish-folded), not exact-string only
    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        domainScope: 'immünoloji',
        language: 'en',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-dotted']);

    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        domainScope: 'İMMÜN',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-dotted']);

    // Legacy-key guard prevents dotted 'işık' from falsely matching legacy dotless 'Işık' in browse filter
    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'ışık',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-legacy-dotless']);

    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'işık',
        language: 'tr',
      }),
    ).toEqual([]);

    // Shared decision with ASCII I matches Turkish query and scope symmetrically
    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'ISO-1234',
        domainScope: 'ISO-Standards',
        language: 'tr',
      }).map((d) => d.id),
    ).toEqual(['dec-shared-iso']);
  });
});

describe('CurationPanel relation rows & static locale-safety invariant', () => {
  it('renders human-readable concept labels with raw ID tooltips instead of raw concept UUIDs', () => {
    const c1Id = '11111111-1111-4111-8111-111111111111';
    const c2Id = '22222222-2222-4222-8222-222222222222';
    const missingId = '33333333-3333-4333-8333-333333333333';

    const c1 = createConceptRecord({
      id: c1Id,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const c2 = createConceptRecord({
      id: c2Id,
      createdAt: NOW,
      updatedAt: NOW,
    });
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
      text: 'Sitokin',
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: NOW,
      updatedAt: NOW,
    });

    const snapshot = makeSnapshot({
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

    expect(html).toContain('related: İnflamasyon → Sitokin (active)');
    expect(html).toContain(`title="${c1Id} → ${c2Id}"`);
    expect(html).not.toContain(`related: ${c1Id} → ${c2Id}`);
    // Missing concept falls back gracefully to its raw ID
    expect(html).toContain(`broader: İnflamasyon → ${missingId} (active)`);
  });

  it('has zero host-locale toLocaleLowerCase() or localeCompare() calls in CurationPanel.tsx', () => {
    const source = readFileSync(
      path.resolve(process.cwd(), 'src/features/library/CurationPanel.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/\.toLocaleLowerCase\s*\(/);
    expect(source).not.toMatch(/\.localeCompare\s*\(/);
  });
});
