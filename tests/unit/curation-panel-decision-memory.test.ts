import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { matchDecisionMemoryAdvisory } from '@/application/shared-terminology-review';
import {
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
    conceptId: overrides.conceptId ?? null,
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

  it('normalizes English and LanguageUse inputs deterministically without Turkish folding', () => {
    expect(normalizeDecisionMemoryKey('  Inflammation  ', 'en')).toBe('inflammation');
    expect(normalizeDecisionMemoryKey('INFLAMMATION', { kind: 'language', tag: 'en-US' })).toBe(
      'inflammation',
    );
    expect(normalizeDecisionMemoryKey('Işık', { kind: 'language', tag: 'tr' })).toBe('ışık');
    expect(normalizeDecisionMemoryKey('TNF-α', 'en')).toBe('tnf-α');
    expect(normalizeDecisionMemoryKey('   ', 'tr')).toBe('');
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
  });
});

describe('CurationPanel relation rows', () => {
  it('renders human-readable concept labels instead of raw concept UUIDs', () => {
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
    expect(html).not.toContain(`${c1Id} → ${c2Id}`);
    // Missing concept falls back gracefully to its raw ID
    expect(html).toContain(`broader: İnflamasyon → ${missingId} (active)`);
  });
});
