import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  filterScopedCurationDecisions,
  normalizeDecisionKey,
} from '@/application/decision-memory';
import { matchDecisionMemoryAdvisory } from '@/application/shared-terminology-review';
import {
  CANONICAL_SCHEMA_VERSION,
  DEFAULT_EMPTY_GENERATION,
  type CurationDecision,
  type LibrarySnapshot,
} from '@/domain/schema';

function makeDecision(overrides: Partial<CurationDecision> = {}): CurationDecision {
  const now = '2026-12-24T00:00:00.000Z';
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
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

function makeSnapshot(decisions: readonly CurationDecision[]): LibrarySnapshot {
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
  };
}

describe('normalizeDecisionKey', () => {
  it('folds Turkish dotted and dotless I deterministically without U+0307 expansion', () => {
    expect(normalizeDecisionKey('İSTANBUL', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('İstanbul', { kind: 'language', tag: 'tr' })).toBe('istanbul');
    expect(normalizeDecisionKey('I\u0307stanbul', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('i\u0307stanbul', 'tr')).toBe('istanbul');
    expect(normalizeDecisionKey('Işık', 'tr')).toBe('ışık');
    expect(normalizeDecisionKey('ISIK', 'tr')).toBe('ısık');
    expect(normalizeDecisionKey('Işık', 'tr')).not.toBe(normalizeDecisionKey('işık', 'tr'));
  });

  it('folds English and non-Turkish surfaces deterministically regardless of host locale', () => {
    expect(normalizeDecisionKey('  Inflammation  ', 'en')).toBe('inflammation');
    expect(normalizeDecisionKey('INFLAMMATION', 'en-US')).toBe('inflammation');
    expect(normalizeDecisionKey('INFLAMMATION', { kind: 'language', tag: 'en-GB' })).toBe('inflammation');
    expect(normalizeDecisionKey('ISO-1234', { kind: 'shared' })).toBe('iso-1234');
    expect(normalizeDecisionKey('   ', 'tr')).toBe('');
  });
});

describe('matchDecisionMemoryAdvisory Turkish/English round-trip and legacy compatibility', () => {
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

    const matchDotted = matchDecisionMemoryAdvisory({
      surface: 'inflamasyon',
      languageTag: 'tr',
      subjectFields: ['immünoloji'],
      conceptId: 'concept-tr-1',
      snapshot,
    });
    expect(matchDotted?.decisionId).toBe('dec-tr-dotted');

    const matchDottedUpper = matchDecisionMemoryAdvisory({
      surface: 'İNFLAMASYON',
      languageTag: 'tr',
      subjectFields: ['İMMÜNOLOJİ'],
      conceptId: 'concept-tr-1',
      snapshot,
    });
    expect(matchDottedUpper?.decisionId).toBe('dec-tr-dotted');

    const matchDotless = matchDecisionMemoryAdvisory({
      surface: 'ışık',
      languageTag: 'tr',
      subjectFields: ['optik'],
      conceptId: 'concept-tr-2',
      snapshot,
    });
    expect(matchDotless?.decisionId).toBe('dec-tr-dotless');

    // Dotted lowercase 'işık' must NOT match dotless 'Işık' in Turkish
    const nonMatch = matchDecisionMemoryAdvisory({
      surface: 'işık',
      languageTag: 'tr',
      subjectFields: ['optik'],
      conceptId: 'concept-tr-2',
      snapshot,
    });
    expect(nonMatch).toBeUndefined();
  });

  it('matches legacy stored records created with en-US toLowerCase/toLocaleLowerCase without mutating stored keys', () => {
    // Legacy en-US browser stored 'İnflamasyon'.toLowerCase() -> 'i\u0307nflamasyon'
    const legacyDotted = makeDecision({
      id: 'dec-legacy-dotted',
      observedSurface: 'İnflamasyon',
      normalizedKey: 'İnflamasyon'.toLowerCase(),
      domainScope: 'General',
      language: { kind: 'language', tag: 'tr' },
      conceptId: null,
    });
    // Legacy en-US browser stored 'Işık'.toLowerCase() -> 'işık' while observedSurface stayed 'Işık'
    const legacyDotless = makeDecision({
      id: 'dec-legacy-dotless',
      observedSurface: 'Işık',
      normalizedKey: 'Işık'.toLowerCase(),
      domainScope: 'General',
      language: { kind: 'language', tag: 'tr' },
      conceptId: null,
    });
    const snapshot = makeSnapshot([legacyDotted, legacyDotless]);

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'inflamasyon',
        languageTag: 'tr',
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-dotted');

    expect(
      matchDecisionMemoryAdvisory({
        surface: 'ışık',
        languageTag: 'tr',
        snapshot,
      })?.decisionId,
    ).toBe('dec-legacy-dotless');

    // Stored records remain unmutated
    expect(legacyDotted.normalizedKey).toBe('İnflamasyon'.toLowerCase());
    expect(legacyDotless.normalizedKey).toBe('Işık'.toLowerCase());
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

describe('filterScopedCurationDecisions', () => {
  it('shows active decisions for the selected concept and global decisions without requiring query or scope', () => {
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

  it('narrows decisions using optional query and domainScope with Turkish-safe folding', () => {
    const decisions: CurationDecision[] = [
      makeDecision({ id: 'dec-tr-1', conceptId: 'concept-1', observedSurface: 'İnflamasyon', domainScope: 'İmmünoloji' }),
      makeDecision({ id: 'dec-tr-2', conceptId: 'concept-1', observedSurface: 'Işık', domainScope: 'Optik' }),
    ];

    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'inflam',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);

    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        query: 'ışık',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-2']);

    expect(
      filterScopedCurationDecisions({
        decisions,
        conceptId: 'concept-1',
        domainScope: 'immün',
      }).map((d) => d.id),
    ).toEqual(['dec-tr-1']);
  });
});

describe('CurationPanel static locale-safety invariant', () => {
  it('has zero host-locale toLocaleLowerCase() or localeCompare() calls', () => {
    const source = readFileSync(
      path.resolve(process.cwd(), 'src/features/library/CurationPanel.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/\.toLocaleLowerCase\s*\(/);
    expect(source).not.toMatch(/\.localeCompare\s*\(/);
  });
});
