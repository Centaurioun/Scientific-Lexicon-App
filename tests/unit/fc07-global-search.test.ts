import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  buildStructuredEmbeddingInputsFromCandidates,
  retrieveHybridMatches,
  ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import { AppHeader } from '@/components/AppHeader';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { collectTerminologyReadinessEvidence, deriveTerminologySearchReadiness } from '@/features/global-search/terminology-search-readiness';
import { createEmptyCollectionCounts } from '@/features/semantic-index/semantic-index-types';
import type { SharedDocumentSession } from '@/application/document-session-context';
import type { ExtractionRun } from '@/domain/extraction';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import {
  createPhrasebankWorkspaceRecord,
  type PhrasebankWorkspaceRecord,
} from '@/domain/phrasebank-persistence';
import {
  createEmptySnapshot,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';
import {
  LOCAL_EMBEDDING_DIMENSION,
  SemanticEmbeddingContractError,
  createLocalEmbeddingScopeKey,
  createLocalEmbeddingSpaceIdentity,
  formatEmbeddingRecordKey,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import {
  clearSessionExtractionRun,
  getSessionReviewGroups,
  setSessionExtractionRun,
  setSessionReviewGroups,
  subscribeSessionRunStore,
} from '@/features/extraction/session-run-store';
import {
  ALLOWED_WORKSPACE_ROUTES,
  type GlobalNavigationIntent,
  type GlobalSearchInventorySources,
} from '@/features/global-search/global-search-types';
import * as globalSearchEngine from '@/features/global-search/global-search-engine';
import {
  buildGlobalSearchSnapshotIndex,
  DEFAULT_GLOBAL_SEARCH_PAGE_SIZE,
  executeGlobalSearch,
  isGlobalSearchSnapshotIndexValid,
  MAX_GLOBAL_SEARCH_QUERY_LENGTH,
  sanitizeGlobalSearchQuery,
  validateNavigationIntentTarget,
} from '@/features/global-search/global-search-engine';
import { GlobalSearchProvider } from '@/features/global-search/GlobalSearchProvider';
import { SettingsInformationPanel } from '@/features/settings/SettingsInformationPanel';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelInferenceController } from '@/features/local-model/transformers-embeddinggemma2';
import { SemanticIndexCoordinator } from '@/features/semantic-index/semantic-index-coordinator';
import { InMemoryDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { assertionFixture, conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

vi.mock('next/navigation', () => ({
  usePathname: () => '/library',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const TS = '2026-12-03T14:00:00.000Z';
const REAL_FETCH = globalThis.fetch;

function makeUnitVector(axis: number, secondaryAxis?: number): number[] {
  const vec = new Array<number>(LOCAL_EMBEDDING_DIMENSION).fill(0);
  vec[axis % LOCAL_EMBEDDING_DIMENSION] = secondaryAxis !== undefined ? 0.8 : 1;
  if (secondaryAxis !== undefined) {
    vec[secondaryAxis % LOCAL_EMBEDDING_DIMENSION] = 0.6;
  }
  return vec;
}

function makeSyntheticLibrarySnapshot(): LibrarySnapshot {
  const base = createEmptySnapshot();

  const cP53Lower = conceptFixture('concept-p53-lower', {
    labels: [{ text: 'p53', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-p53-lower',
        text: 'Tumor suppressor protein governing genomic stability and apoptosis.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Molecular Oncology'],
  });
  const eP53Lower = expressionFixture('expr-p53-lower', cP53Lower.id, 'p53', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  const cP53Upper = conceptFixture('concept-p53-upper', {
    labels: [{ text: 'P53', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-p53-upper',
        text: 'Synthetic uppercase protocol identifier for thermal cycle stage 53.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Instrumentation'],
  });
  const eP53Upper = expressionFixture('expr-p53-upper', cP53Upper.id, 'P53', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  const cCd4Plus = conceptFixture('concept-cd4-plus', {
    labels: [{ text: 'CD4+', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-cd4-plus',
        text: 'Helper T-lymphocyte surface glycoprotein marker.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Immunology'],
  });
  const eCd4Plus = expressionFixture('expr-cd4-plus', cCd4Plus.id, 'CD4+', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  const cCd4PlusPlus = conceptFixture('concept-cd4-plusplus', {
    labels: [{ text: 'CD4++', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-cd4-plusplus',
        text: 'High-density synthetic CD4 double-positive gating population.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Flow Cytometry'],
  });
  const eCd4PlusPlus = expressionFixture('expr-cd4-plusplus', cCd4PlusPlus.id, 'CD4++', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  // Bilingual EN/TR concept with Turkish alias
  const cOsmotic = conceptFixture('concept-osmotic', {
    labels: [{ text: 'osmotic stress', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-osmotic',
        text: 'Physiological response triggered by hypertonic salinity gradients.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Plant Biochemistry'],
  });
  const eOsmoticEn = expressionFixture('expr-osmotic-en', cOsmotic.id, 'osmotic stress', {
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
  });
  const eOsmoticTr = expressionFixture('expr-osmotic-tr', cOsmotic.id, 'ozmotik stres', {
    language: { kind: 'language', tag: 'tr' },
    role: 'alternative',
  });

  // True homonyms sharing identical surface "PD"
  const cPdNeuro = conceptFixture('concept-pd-neuro', {
    labels: [{ text: 'PD', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-pd-neuro',
        text: 'Parkinson disease neurodegenerative disorder.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Neurology'],
  });
  const ePdNeuro = expressionFixture('expr-pd-neuro', cPdNeuro.id, 'PD', {
    language: { kind: 'language', tag: 'en' },
    role: 'abbreviation',
  });

  const cPdPharma = conceptFixture('concept-pd-pharma', {
    labels: [{ text: 'PD', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-pd-pharma',
        text: 'Pharmacodynamics dose-response kinetic modeling.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Pharmacology'],
  });
  const ePdPharma = expressionFixture('expr-pd-pharma', cPdPharma.id, 'PD', {
    language: { kind: 'language', tag: 'en' },
    role: 'abbreviation',
  });

  // Archived concept
  const cArchived = conceptFixture('concept-archived-legacy', {
    lifecycleStatus: 'archived',
    labels: [{ text: 'legacy buffer X9', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-archived-legacy',
        text: 'Deprecated synthetic reagent retained only for archive inspection.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Archived Protocols'],
  });
  const eArchived = expressionFixture(
    'expr-archived-legacy',
    cArchived.id,
    'legacy buffer X9',
    {
      lifecycleStatus: 'archived',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
    },
  );

  return {
    ...base,
    libraryGeneration: 'gen-fc07-test',
    libraryRevision: 7,
    concepts: [
      cP53Lower,
      cP53Upper,
      cCd4Plus,
      cCd4PlusPlus,
      cOsmotic,
      cPdNeuro,
      cPdPharma,
      cArchived,
    ],
    expressions: [
      eP53Lower,
      eP53Upper,
      eCd4Plus,
      eCd4PlusPlus,
      eOsmoticEn,
      eOsmoticTr,
      ePdNeuro,
      ePdPharma,
      eArchived,
    ],
    documents: [
      {
        id: 'retained-doc-01',
        title: 'Synthetic Cohort Protocol Alpha',
        // Secret full-text token MUST NEVER be indexed or matched by Global Search!
        text: 'PRIVATE_RETAINED_FULLTEXT_SENTINEL_99812 should never appear in global search hits.',
        createdAt: TS,
      },
    ],
    runs: [
      {
        id: 'retained-run-01',
        documentId: 'retained-doc-01',
        algorithmVersion: 's1-v1',
        libraryRevision: 7,
        occurrences: [],
        createdAt: TS,
      },
    ],
  };
}

async function makeSyntheticPhrasebankRecord(): Promise<PhrasebankWorkspaceRecord> {
  const snapshot: PhraseEditorialWorkspaceSnapshot = {
    schemaVersion: 1,
    workspaceRevision: 3,
    appliedBatchIds: [],
    phrases: [
      {
        id: 'phrase-methods-01',
        revision: 1,
        kind: 'phrase',
        section: 'methods',
        rhetoricalFunction: 'methods-procedure',
        register: 'formal-academic',
        equivalenceKind: 'functional-equivalent',
        grammaticalPattern: 'Samples were equilibrated prior to quantification',
        equivalenceNote: 'Bilingual synthetic methods phrase',
        usageRestrictions: 'Use in Methods only',
        relatedCanonicalConceptIds: [],
        sourceMarker: 'synthetic-sample',
        archived: false,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'phrase-archived-02',
        revision: 1,
        kind: 'phrase',
        section: 'discussion',
        rhetoricalFunction: 'general-hedging',
        register: 'formal-academic',
        equivalenceKind: 'unpaired',
        grammaticalPattern: 'Archived rhetorical hedge template',
        relatedCanonicalConceptIds: [],
        sourceMarker: 'synthetic-sample',
        archived: true,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    variants: [
      {
        id: 'var-methods-en',
        phraseId: 'phrase-methods-01',
        revision: 1,
        text: 'Samples were equilibrated prior to spectral quantification',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'var-methods-tr',
        phraseId: 'phrase-methods-01',
        revision: 1,
        text: 'Örnekler spektral ölçüm öncesinde dengelendi',
        language: { kind: 'language', tag: 'tr' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'var-archived-en',
        phraseId: 'phrase-archived-02',
        revision: 1,
        text: 'Archived rhetorical hedge template',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    rules: [
      {
        id: 'rule-avoid-utilize',
        revision: 1,
        kind: 'avoid-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'all',
        literalTarget: 'utilize',
        preferredReplacement: 'use',
        caseSensitive: false,
        rationale: 'Prefer concise academic verb "use" over "utilize".',
        advisoryOnly: true,
        active: true,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'rule-inactive-02',
        revision: 1,
        kind: 'avoid-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'methods',
        literalTarget: 'inactive-rule-token',
        preferredReplacement: 'replacement',
        caseSensitive: true,
        rationale: 'Inactive editorial rule for archive filter testing.',
        advisoryOnly: true,
        active: false,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    profiles: [],
  };

  return createPhrasebankWorkspaceRecord(snapshot, TS, 'pb-gen-fc07');
}

function makeSyntheticDiscoverRun(count: number): {
  run: ExtractionRun;
  groups: ReviewGroup[];
} {
  const occurrences: Occurrence[] = [];
  let cursor = 0;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const surface =
      i === count - 1 ? 'deep tail synthetic biomarker Z99' : `synthetic analyte term ${i + 1}`;
    const start = cursor;
    const end = start + surface.length;
    parts.push(surface);
    cursor = end + 2;
    occurrences.push({
      id: `occ-${i + 1}`,
      start,
      end,
      surface,
      state: 'new-candidate',
      resolvedConceptId: null,
      conceptIds: [],
      expressionIds: [],
    });
  }
  const run: ExtractionRun = {
    id: 'run-fc07-01',
    text: parts.join('. '),
    algorithmVersion: 's1-v1',
    libraryGeneration: 'gen-fc07-test',
    libraryRevision: 7,
    occurrences,
  };
  const groups = projectReviewGroups({
    scopeId: run.id,
    occurrences,
  });
  return { run, groups };
}

function makeSyntheticSessionDocument(
  role: 'source' | 'target',
  secretBodyToken: string,
): SharedDocumentSession {
  return {
    documentId: `session-doc-${role}-1`,
    sessionId: `sess-${role}-1`,
    epoch: 2,
    role,
    language: role === 'source' ? 'en' : 'tr',
    parsedDocument: {
      format: 'markdown',
      parserVersion: 'md-conservative-v1',
      text: `PRIVATE_SESSION_BODY_${secretBodyToken} must never be indexed by global search.`,
      sections: [],
      excludedRanges: [],
      warnings: [],
    },
    libraryGeneration: 'gen-fc07-test',
    libraryRevision: 7,
    policyIdentity: 'default',
    editorialProfileIdentity: null,
    retentionConsent: false,
    runId: role === 'source' ? 'run-fc07-01' : null,
  };
}

afterEach(() => {
  clearSessionExtractionRun();
  globalThis.fetch = REAL_FETCH;
  vi.restoreAllMocks();
});

describe('FC-B07: Global Search & Quick Navigation Engine', () => {
  it('empty query invites terminology input without history or navigation results', async () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const pb = await makeSyntheticPhrasebankRecord();
    const sources: GlobalSearchInventorySources = {librarySnapshot: snapshot, phrasebankRecord: pb, activeRun: null, discoverGroups: [], discoverEpoch: 0, sharedSource: null, sharedTarget: null};
    const res = executeGlobalSearch({query:'   ',sources});
    expect(res.isEmptyQuery).toBe(true);
    expect(res.mode).toBe('exact-and-lexical-only');
    expect(res.items).toEqual([]);
    expect(res.totalMatchedCount).toBe(0);
    expect(Object.values(res.categoryCounts).every(count => count === 0)).toBe(true);
    for (const route of ALLOWED_WORKSPACE_ROUTES) expect(validateNavigationIntentTarget({kind:'workspace-route', route, label:route},sources).valid).toBe(true);
  });

  it('restricts candidate ranking to saved Lexicon, ignoring other collections and navigation with zero raw-text leakage', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const snapshot = makeSyntheticLibrarySnapshot();
    const pb = await makeSyntheticPhrasebankRecord();
    const { run, groups } = makeSyntheticDiscoverRun(130); // > 100 Top-N cap!
    const sharedSource = makeSyntheticSessionDocument(
      'source',
      'SOURCE_ONLY_88421',
    );
    const sharedTarget = makeSyntheticSessionDocument(
      'target',
      'TARGET_ONLY_77412',
    );

    const sources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: pb,
      activeRun: run,
      discoverGroups: groups,
      discoverEpoch: 2,
      sharedSource,
      sharedTarget,
      sourceTitle: 'Synthetic Oncology Manuscript Draft',
      targetTitle: 'Sentetik Onkoloji Çeviri Taslağı',
    };

    // 1. Discover tail candidate beyond Top-100 cap is found over full run
    const tailRes = executeGlobalSearch({
      query: 'deep tail synthetic biomarker Z99',
      sources,
    });
    expect(tailRes.items.every(i => i.category === 'lexicon')).toBe(true);
    expect(tailRes.categoryCounts.discover).toBe(0);

    // 2. Turkish Lexicon expression alias resolves exact expression intent
    const trRes = executeGlobalSearch({
      query: 'ozmotik stres',
      sources,
    });
    const trExprHit = trRes.items.find((i) => i.recordKind === 'lexicon-expression');
    expect(trExprHit).toBeDefined();
    expect(trExprHit?.intent).toMatchObject({
      kind: 'lexicon-expression',
      route: '/library',
      conceptId: 'concept-osmotic',
      expressionId: 'expr-osmotic-tr',
    });

    const lexiconOnly = {...sources, phrasebankRecord:null, activeRun:null, discoverGroups:[], sharedSource:null, sharedTarget:null, sourceTitle:null, targetTitle:null};
    for (const query of ['ozmotik stres','p53','equilibrated prior to spectral','utilize','Synthetic Cohort Protocol Alpha','Synthetic Oncology Manuscript Draft','Settings','Data Management','deep tail synthetic biomarker Z99']) {
      const all = executeGlobalSearch({query, sources});
      const isolated = executeGlobalSearch({query, sources:lexiconOnly});
      expect(all.items).toEqual(isolated.items);
      expect(all.categoryCounts).toEqual(isolated.categoryCounts);
      expect(all.totalMatchedCount).toBe(isolated.totalMatchedCount);
      expect(all.retrievalCoverage).toEqual(isolated.retrievalCoverage);
      expect(all.items.every(i => i.category === 'lexicon' && i.intent.route === '/library')).toBe(true);
      for(const kind of ['phrasebank','discover','documents','navigation'] as const) expect(all.categoryCounts[kind]).toBe(0);
    }

    // STRICT PRIVACY CHECK: secret tokens inside RetainedDocument.text and SharedDocumentSession.parsedDocument.text MUST return ZERO hits!
    const secretRetained = executeGlobalSearch({
      query: 'PRIVATE_RETAINED_FULLTEXT_SENTINEL_99812',
      sources,
    });
    expect(secretRetained.totalMatchedCount).toBe(0);

    const secretSource = executeGlobalSearch({
      query: 'PRIVATE_SESSION_BODY_SOURCE_ONLY_88421',
      sources,
    });
    expect(secretSource.totalMatchedCount).toBe(0);

    const secretTarget = executeGlobalSearch({
      query: 'PRIVATE_SESSION_BODY_TARGET_ONLY_77412',
      sources,
    });
    expect(secretTarget.totalMatchedCount).toBe(0);

    // Zero network requests made
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves exact scientific case/symbol priority (p53 !== P53, CD4+ !== CD4++), searches definitions/domains without inflating exactMatchTier, and preserves true homonyms', async () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const sources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: null,
      activeRun: null,
      discoverGroups: [],
      discoverEpoch: 0,
      sharedSource: null,
      sharedTarget: null,
    };

    // p53 exact lowercase ranks strictly above uppercase P53
    const p53Res = executeGlobalSearch({ query: 'p53', sources, category: 'lexicon' });
    const exactLower = p53Res.items.find((i) => i.title === 'p53');
    const variantUpper = p53Res.items.find((i) => i.title === 'P53');
    expect(exactLower?.exactMatchTier).toBe('exact-case-unicode');
    expect(variantUpper?.exactMatchTier).toBe('case-insensitive-scientific');
    expect(p53Res.items.indexOf(exactLower!)).toBeLessThan(
      p53Res.items.indexOf(variantUpper!),
    );

    // CD4+ exact symbol ranks strictly above CD4++
    const cd4Res = executeGlobalSearch({ query: 'CD4+', sources, category: 'lexicon' });
    const exactCd4 = cd4Res.items.find((i) => i.title === 'CD4+');
    const prefixCd4 = cd4Res.items.find((i) => i.title === 'CD4++');
    expect(exactCd4?.exactMatchTier).toBe('exact-case-unicode');
    expect(prefixCd4?.exactMatchTier).toBe('exact-prefix');
    expect(cd4Res.items.indexOf(exactCd4!)).toBeLessThan(
      cd4Res.items.indexOf(prefixCd4!),
    );

    // Definition & subject-field lexical hits work WITHOUT triggering exactMatchTier!
    const defRes = executeGlobalSearch({
      query: 'hypertonic salinity',
      sources,
      category: 'lexicon',
    });
    const osmoticDefHit = defRes.items.find(
      (i) => i.intent.kind === 'lexicon-concept' && i.intent.conceptId === 'concept-osmotic',
    );
    expect(osmoticDefHit).toBeDefined();
    expect(osmoticDefHit?.matchedField).toBe('definition');
    expect(osmoticDefHit?.exactMatchTier).toBe('none');

    const domainRes = executeGlobalSearch({
      query: 'Plant Biochemistry',
      sources,
      category: 'lexicon',
    });
    const osmoticDomainHit = domainRes.items.find(
      (i) => i.intent.kind === 'lexicon-concept' && i.intent.conceptId === 'concept-osmotic',
    );
    expect(osmoticDomainHit).toBeDefined();
    expect(osmoticDomainHit?.matchedField).toBe('domain');
    expect(osmoticDomainHit?.exactMatchTier).toBe('none');

    // True homonyms ("PD" Neurology vs "PD" Pharmacology) remain distinct
    const homonymRes = executeGlobalSearch({ query: 'PD', sources, category: 'lexicon' });
    const pdConceptIds = homonymRes.items
      .filter((i) => i.intent.kind === 'lexicon-concept')
      .map((i) => (i.intent.kind === 'lexicon-concept' ? i.intent.conceptId : ''));
    expect(pdConceptIds).toContain('concept-pd-neuro');
    expect(pdConceptIds).toContain('concept-pd-pharma');
    expect(new Set(pdConceptIds).size).toBe(2);
  });

  it('excludes archived/inactive items by default, includes them only on explicit opt-in, and supports truthful bounded pagination', async () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const pb = await makeSyntheticPhrasebankRecord();
    const { run, groups } = makeSyntheticDiscoverRun(40);

    const sources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: pb,
      activeRun: run,
      discoverGroups: groups,
      discoverEpoch: 1,
      sharedSource: null,
      sharedTarget: null,
    };

    const excludedArch = executeGlobalSearch({
      query: 'legacy buffer X9',
      sources,
      includeArchived: false,
    });
    expect(excludedArch.items.some((i) => i.title === 'legacy buffer X9')).toBe(false);
    expect(excludedArch.archivedExcludedCount).toBeGreaterThan(0);

    const includedArch = executeGlobalSearch({
      query: 'legacy buffer X9',
      sources,
      includeArchived: true,
    });
    expect(includedArch.items.some((i) => i.title === 'legacy buffer X9' && i.archived)).toBe(true);

    const extraConcepts = Array.from({length:40},(_,i)=>conceptFixture('page-concept-'+i,{labels:[{text:'synthetic analyte term '+i,language:{kind:'shared'}}]}));
    const extraExpressions = extraConcepts.map((c,i)=>expressionFixture('page-expr-'+i,c.id,'synthetic analyte term '+i,{language:{kind:'shared'},role:'preferred'}));
    const expanded = {...snapshot, concepts:[...snapshot.concepts,...extraConcepts],expressions:[...snapshot.expressions,...extraExpressions]};
    const paged = executeGlobalSearch({query:'synthetic analyte term',sources:{...sources,librarySnapshot:expanded},limit:DEFAULT_GLOBAL_SEARCH_PAGE_SIZE});
    const unpaged = executeGlobalSearch({query:'synthetic analyte term',sources:{...sources,librarySnapshot:expanded},limit:1000});
    expect(paged.items).toEqual(unpaged.items.slice(0,DEFAULT_GLOBAL_SEARCH_PAGE_SIZE));
    expect(paged.items.length).toBe(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
    expect(paged.totalMatchedCount).toBe(unpaged.items.length);
    expect(paged.totalMatchedCount).toBeGreaterThan(40);
    expect(paged.hasMore).toBe(true);
    expect(paged.categoryCounts.lexicon).toBe(paged.totalMatchedCount);
    expect(paged.categoryCounts.discover).toBe(0);

    // Query length sanitization bounds overly long input
    expect(sanitizeGlobalSearchQuery('a'.repeat(500)).length).toBe(
      MAX_GLOBAL_SEARCH_QUERY_LENGTH,
    );
  });

  it('reuses local semantic index for opt-in hybrid RRF with partial coverage honesty and rejects sts-similarity query vectors', async () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const space = createLocalEmbeddingSpaceIdentity({
      modelId: PINNED_EMBEDDING_MODEL_ID,
      repoId: PINNED_EMBEDDING_REPO_ID,
      artifactRevision: PINNED_EMBEDDING_REVISION,
      backend: 'webgpu',
    });
    const docScope = createLocalEmbeddingScopeKey({
      space,
      taskProfile: 'retrieval-document',
    });
    const queryScope = createLocalEmbeddingScopeKey({
      space,
      taskProfile: 'retrieval-query',
    });
    const stsScope = createLocalEmbeddingScopeKey({
      space,
      taskProfile: 'sts-similarity',
    });

    // Index only ONE concept ("concept-osmotic") to verify truthful partial coverage
    const conceptCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      mode: 'concept',
    });
    const inputs = await buildStructuredEmbeddingInputsFromCandidates(
      conceptCandidates.filter((c) => c.itemId === 'concept-osmotic'),
      { sourceKind: 'local-directory', sourceGeneration: 1 },
      { taskProfile: 'retrieval-document' },
    );

    const index = new ScopedSemanticEmbeddingIndex({ pinnedSpace: space });
    const indexedInput = inputs[0]!;
    index.upsert({
      recordKey: formatEmbeddingRecordKey('lexicon-concept', indexedInput.itemId),
      kind: 'lexicon-concept',
      itemId: indexedInput.itemId,
      surface: indexedInput.surface,
      language: indexedInput.language,
      conceptId: indexedInput.conceptId,
      scope: docScope,
      vector: new Float32Array(makeUnitVector(10)),
      contentDigest: indexedInput.contentDigest,
      inputSerializationVersion: indexedInput.inputSerializationVersion,
      freshness: indexedInput.freshness,
      computedAtIso: TS,
    });

    const queryEmbedding: ValidatedEmbeddingRecord = {
      recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-1'),
      kind: 'ephemeral-query',
      itemId: 'q-1',
      surface: 'saline cellular dehydration response',
      language: 'en',
      scope: queryScope,
      vector: new Float32Array(makeUnitVector(10)),
      contentDigest: 'a'.repeat(64),
      inputSerializationVersion: indexedInput.inputSerializationVersion,
      freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
      computedAtIso: TS,
    };

    const sources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: null,
      activeRun: null,
      discoverGroups: [],
      discoverEpoch: 0,
      sharedSource: null,
      sharedTarget: null,
    };

    // Actual index evidence, not synthetic counters alone: same scope may hold unrelated Phrasebank vectors.
    const count = (eligible:number,indexed:number)=>({...createEmptyCollectionCounts(),eligible,indexed,validReused:indexed,pending:eligible-indexed});
    const evidenceParams = {
      install:{status:'files-installed',manifestAdmitted:true,installSourceKind:'configured-local-dir',sourceGeneration:1} as const,
      runtime:{status:'ready',backend:'webgpu',loadedSourceKind:'configured-local-dir',loadedSourceGeneration:1} as const,
      snapshot,libraryLoading:false,libraryError:null,index,
      indexState:{
        status:'partial' as const,activeSpace:space,activeDocumentScope:docScope,lastReconciledIso:TS,
        lastLibraryGeneration:snapshot.libraryGeneration,lastLibraryRevision:snapshot.libraryRevision,
        collections:{
          lexiconConcepts:count(conceptCandidates.length,1),
          lexiconExpressions:count(buildRetrievalCandidatesFromLibrarySnapshot(snapshot,{mode:'expression'}).length,0),
          phrasebankEntries:count(0,0),phrasebankRules:count(0,0),discoverGroups:count(0,0),
        },
      },
    };
    expect(deriveTerminologySearchReadiness(collectTerminologyReadinessEvidence(evidenceParams).evidence)).toMatchObject({available:true,reason:'partial',indexed:1});
    // Positive readiness through the real shared provider and both actual consumer components.
    // Only the controller boundary is mocked; actual index membership/digest/scope checks stay active.
    // SSR cannot exercise browser click/effect transitions; this proves initial positive presentation.
    const installer = new LocalModelInstallationController({ localHostBridge: null });
    const inference = new LocalModelInferenceController(installer);
    const installState = {
      ...installer.getInstallState(),
      ...evidenceParams.install,
    };
    const runtimeState = {
      ...inference.getRuntimeState(),
      ...evidenceParams.runtime,
    };
    vi.spyOn(installer, 'getInstallState').mockReturnValue(installState);
    vi.spyOn(inference, 'getRuntimeState').mockReturnValue(runtimeState);
    const embed = vi.fn(async () => { throw new Error('SSR must not invoke inference'); });
    const coordinator = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => snapshot,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => runtimeState,
      getInstallState: () => installState,
      embedTextBatch: embed,
      derivedStore: new InMemoryDerivedSemanticIndexStore(),
    });
    const initialState = coordinator.getState();
    vi.spyOn(coordinator, 'getState').mockReturnValue({
      ...initialState, ...evidenceParams.indexState,
    });
    vi.spyOn(coordinator, 'getIndex').mockReturnValue(index);
    const positiveHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider, null,
        React.createElement(LocalModelProvider, { controller: installer, inferenceController: inference,
          children: React.createElement(DocumentContextProvider, null,
            React.createElement(SemanticIndexProvider, { coordinator,
              children: React.createElement(GlobalSearchProvider, {
                initialOpen: true, sourcesOverride: sources,
                children: React.createElement(SettingsInformationPanel, { section: 'search-preferences' }),
              }),
            }),
          ),
        }),
      ),
    );
    const toggle = (id: string) => positiveHtml.match(
      new RegExp('<input[^>]*data-testid="' + id + '"[^>]*>'),
    )?.[0];
    for (const id of ['settings-semantic-toggle', 'global-search-semantic-toggle']) {
      expect(toggle(id), id).toBeDefined();
      expect(toggle(id), id).not.toMatch(/\bdisabled(?:=|\s|>)/);
      expect(toggle(id), id).not.toMatch(/\bchecked(?:=|\s|>)/);
    }
    for (const id of ['settings-search-readiness', 'global-search-readiness']) {
      expect(positiveHtml.match(new RegExp('<[^>]*data-testid="' + id + '"[^>]*>'))?.[0], id)
        .toContain('data-readiness="partial"');
    }
    expect(embed).not.toHaveBeenCalled();
    coordinator.dispose();

    const unrelatedIndex = new ScopedSemanticEmbeddingIndex({pinnedSpace:space});
    unrelatedIndex.upsert({
      recordKey:formatEmbeddingRecordKey('phrasebank-entry','unrelated-phrase'),
      itemId:'unrelated-phrase',kind:'phrasebank-entry',surface:'unrelated synthetic phrase',language:'en',
      scope:docScope,vector:new Float32Array(makeUnitVector(10)),contentDigest:indexedInput.contentDigest,
      inputSerializationVersion:indexedInput.inputSerializationVersion,
      freshness:{sourceKind:'local-directory',sourceGeneration:1,phrasebankWorkspaceId:'pb',phrasebankWorkspaceGeneration:'pb-gen',phrasebankRevision:1},
      computedAtIso:TS,
    });
    const unrelatedParams={...evidenceParams,index:unrelatedIndex,indexState:{...evidenceParams.indexState,
      collections:{...evidenceParams.indexState.collections,lexiconConcepts:count(conceptCandidates.length,0),phrasebankEntries:count(1,1)}}};
    expect(deriveTerminologySearchReadiness(collectTerminologyReadinessEvidence(unrelatedParams).evidence)).toMatchObject({available:false,reason:'index-required',indexed:0});
    expect(deriveTerminologySearchReadiness(collectTerminologyReadinessEvidence({...evidenceParams,snapshot:{...snapshot,libraryRevision:snapshot.libraryRevision+1}}).evidence)).toMatchObject({available:false,reason:'index-stale'});

    // Semantic query finds "osmotic stress" via dense RRF even with a non-overlapping query string
    const hybridRes = executeGlobalSearch({
      query: 'saline cellular dehydration response',
      sources,
      semanticEnabled: true,
      embeddingIndex: index,
      documentScope: docScope,
      queryEmbedding,
    });
    expect(hybridRes.mode).toBe('hybrid-rrf');
    const denseHit = hybridRes.items.find(
      (i) => i.intent.kind === 'lexicon-concept' && i.intent.conceptId === 'concept-osmotic',
    );
    expect(denseHit).toBeDefined();
    expect(denseHit?.denseRank).toBe(1);
    expect(denseHit?.denseCosine).toBeCloseTo(1, 5);
    expect(hybridRes.retrievalCoverage?.denseIndexedCount).toBe(1);
    expect(hybridRes.retrievalCoverage?.denseMissingCount).toBeGreaterThan(0);

    // Actions and document metadata remain strictly lexical (never dense)
    for (const item of hybridRes.items) {
      if (item.category === 'documents' || item.category === 'navigation') {
        expect(item.denseRank).toBeNull();
      }
    }

    // Wrong task profile (sts-similarity) fails closed instead of silently searching
    const wrongQueryEmbedding: ValidatedEmbeddingRecord = {
      ...queryEmbedding,
      scope: stsScope,
    };
    expect(() =>
      retrieveHybridMatches({
        query: 'saline dehydration',
        candidates: conceptCandidates,
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbedding: wrongQueryEmbedding,
      }),
    ).toThrow(SemanticEmbeddingContractError);
  });

  it('fails closed on unavailable Lexicon rather than substituting unrelated collections', async () => {
    const pb = await makeSyntheticPhrasebankRecord();
    const { run, groups } = makeSyntheticDiscoverRun(5);

    const res = executeGlobalSearch({
      query: 'utilize',
      sources: {
        librarySnapshot: null,
        libraryError: 'IndexedDB read blocked by quota error',
        phrasebankRecord: pb,
        phrasebankError: null,
        activeRun: run,
        discoverGroups: groups,
        discoverEpoch: 1,
        sharedSource: null,
        sharedTarget: null,
      },
    });

    expect(res.availability.lexicon).toBe('unavailable');
    expect(res.availability.lexiconError).toContain('IndexedDB read blocked');
    expect(res.availability.retainedDocumentsUnavailable).toBe(true);
    expect(res.availability.phrasebank).toBe('ready');
    expect(res.items).toEqual([]);
    expect(res.categoryCounts.phrasebank).toBe(0);
  });

  it('revalidates navigation intents strictly against live state and rejects deleted, merged, archived, stale, or cross-generation targets', async () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const pb = await makeSyntheticPhrasebankRecord();
    const { run, groups } = makeSyntheticDiscoverRun(3);
    const sharedSource = makeSyntheticSessionDocument('source', 'X1');

    const liveSources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: pb,
      activeRun: run,
      discoverGroups: groups,
      discoverEpoch: 2,
      sharedSource,
      sharedTarget: null,
    };

    // Valid target passes
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'lexicon-expression',
          route: '/library',
          conceptId: 'concept-osmotic',
          expressionId: 'expr-osmotic-tr',
          expectedGeneration: 'gen-fc07-test',
          expectedRevision: 7,
        },
        liveSources,
      ),
    ).toEqual({ valid: true });

    // Deleted concept fails closed
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'lexicon-concept',
          route: '/library',
          conceptId: 'concept-deleted-999',
          expectedGeneration: 'gen-fc07-test',
          expectedRevision: 7,
        },
        liveSources,
      ).valid,
    ).toBe(false);

    // Superseded library generation fails closed
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'lexicon-concept',
          route: '/library',
          conceptId: 'concept-p53-lower',
          expectedGeneration: 'gen-old-superseded',
          expectedRevision: 1,
        },
        liveSources,
      ).valid,
    ).toBe(false);

    // Archived concept rejected when includeArchived is not set
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'lexicon-concept',
          route: '/library',
          conceptId: 'concept-archived-legacy',
          expectedGeneration: 'gen-fc07-test',
          expectedRevision: 7,
        },
        liveSources,
      ).valid,
    ).toBe(false);

    // Superseded Discover run fails closed
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'discover-group',
          route: '/extraction',
          groupKey: groups[0]!.key,
          primaryOccurrenceId: groups[0]!.occurrences[0]?.id ?? null,
          expectedRunId: 'run-cleared-old',
          expectedEpoch: 1,
        },
        liveSources,
      ).valid,
    ).toBe(false);

    // Replaced session document epoch fails closed
    expect(
      validateNavigationIntentTarget(
        {
          kind: 'session-document',
          route: '/extraction',
          role: 'source',
          documentId: sharedSource.documentId,
          sessionId: sharedSource.sessionId,
          expectedEpoch: 1,
        },
        liveSources,
      ).valid,
    ).toBe(false);

    // Arbitrary / non-allowlisted route fails closed
    const badIntent = {
      kind: 'workspace-route',
      route: 'https://evil.example/phish',
      label: 'Bad',
    } as unknown as GlobalNavigationIntent;
    expect(validateNavigationIntentTarget(badIntent, liveSources).valid).toBe(false);
  });

  it('shares full-run Discover review groups in RAM-only session-run-store and clears them cleanly on run reset', () => {
    const listener = vi.fn();
    const unsub = subscribeSessionRunStore(listener);

    const { run, groups } = makeSyntheticDiscoverRun(12);
    setSessionExtractionRun(run);
    setSessionReviewGroups(groups);
    expect(getSessionReviewGroups().length).toBe(12);
    expect(listener).toHaveBeenCalled();

    setSessionExtractionRun(null);
    expect(getSessionReviewGroups().length).toBe(0);

    unsub();
  });

  it('renders accessible Global Search header trigger and dialog markup via SSR with semantic toggle honestly disabled when runtime is unloaded', () => {
    // 1. Isolated AppHeader without provider still renders cleanly with visible Search trigger
    const isolatedHeaderHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider, null, React.createElement(AppHeader, { revision: 7 })),
    );
    expect(isolatedHeaderHtml).toContain('data-testid="global-search-trigger"');
    expect(isolatedHeaderHtml).toContain('Search');
    expect(isolatedHeaderHtml).toContain('⌘K / Ctrl+K');

    // 2. GlobalSearchProvider with initialOpen renders accessible combobox/listbox/live-region
    const snapshot = makeSyntheticLibrarySnapshot();
    const html = renderToStaticMarkup(
      React.createElement(UiLocaleProvider, null, React.createElement(
        LocalModelProvider,
        null,
        React.createElement(
          DocumentContextProvider,
          null,
          React.createElement(
            SemanticIndexProvider,
            null,
            React.createElement(
              GlobalSearchProvider,
              {
                initialOpen: true,
                sourcesOverride: {
                  librarySnapshot: snapshot,
                  phrasebankRecord: null,
                  activeRun: null,
                  discoverGroups: [],
                  discoverEpoch: 0,
                  sharedSource: null,
                  sharedTarget: null,
                },
              },
              React.createElement(AppHeader, { revision: 7 }),
            ),
          ),
        ),
      )),
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-testid="global-search-semantic-toggle"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('No search history stored');
    expect(html).toContain('Enter a scientific term');
    expect(html).not.toContain('nav:route:');
  });

  it('preserves archivedExcludedCount, protectedForm, ranking, pagination, and invalidation parity with memoized GlobalSearchSnapshotIndex', () => {
    const base = makeSyntheticLibrarySnapshot();
    const mergedConcept = conceptFixture('concept-merged-source', {
      labels: [{ text: 'merged legacy assay', language: { kind: 'language', tag: 'en' } }],
      lifecycleStatus: 'merged',
      mergedIntoConceptId: 'concept-p53-lower',
    });
    const mergedActiveExpr = expressionFixture(
      'expr-merged-active',
      mergedConcept.id,
      'merged legacy assay',
      { lifecycleStatus: 'active' },
    );
    const mergedArchivedExpr = expressionFixture(
      'expr-merged-archived',
      mergedConcept.id,
      'merged archived assay',
      { lifecycleStatus: 'archived' },
    );
    const archivedConcept = conceptFixture('concept-archived-parent', {
      labels: [{ text: 'archived parent assay', language: { kind: 'language', tag: 'en' } }],
      lifecycleStatus: 'archived',
    });
    const activeExprUnderArchivedParent = expressionFixture(
      'expr-active-under-archived',
      archivedConcept.id,
      'active child under archived parent',
      { lifecycleStatus: 'active' },
    );
    const deprecatedExprUnderActiveParent = expressionFixture(
      'expr-deprecated-under-active',
      'concept-p53-lower',
      'p53 deprecated alias',
      { lifecycleStatus: 'deprecated' },
    );
    const orphanActiveExpr = expressionFixture(
      'expr-orphan-active',
      'concept-does-not-exist',
      'orphan active surface',
      { lifecycleStatus: 'active' },
    );
    const orphanArchivedExpr = expressionFixture(
      'expr-orphan-archived',
      'concept-does-not-exist',
      'orphan archived surface',
      { lifecycleStatus: 'archived' },
    );

    const activeAssertion = assertionFixture('assert-p53-active', 'expr-p53-lower', 'p53', 1, TS);
    const revokedAssertion = {
      ...assertionFixture('assert-p53-revoked', 'expr-p53-upper', 'P53', 1, TS),
      status: 'revoked' as const,
      revokedAt: TS,
    };
    const mismatchedAssertion = assertionFixture(
      'assert-cd4-mismatch',
      'expr-cd4-plus',
      'CD4-old',
      1,
      TS,
    );

    const extraConcepts = Array.from({ length: 12 }, (_, idx) =>
      conceptFixture(`concept-page-${idx}`, {
        labels: [{ text: `p53 paged marker ${idx}`, language: { kind: 'language', tag: 'en' } }],
        subjectFields: ['Molecular Oncology'],
      }),
    );
    const extraExprs = extraConcepts.map((c, idx) =>
      expressionFixture(`expr-page-${idx}`, c.id, `p53 paged marker ${idx}`),
    );

    const snapshotA: LibrarySnapshot = {
      ...base,
      concepts: [...base.concepts, mergedConcept, archivedConcept, ...extraConcepts],
      expressions: [
        ...base.expressions,
        mergedActiveExpr,
        mergedArchivedExpr,
        activeExprUnderArchivedParent,
        deprecatedExprUnderActiveParent,
        orphanActiveExpr,
        orphanArchivedExpr,
        ...extraExprs,
      ],
      assertions: [activeAssertion, revokedAssertion, mismatchedAssertion],
    };

    const expectedArchivedExcluded =
      buildRetrievalCandidatesFromLibrarySnapshot(snapshotA, {
        includeArchived: true,
        mode: 'concept',
      }).length +
      buildRetrievalCandidatesFromLibrarySnapshot(snapshotA, {
        includeArchived: true,
        mode: 'expression',
      }).length -
      (buildRetrievalCandidatesFromLibrarySnapshot(snapshotA, {
        includeArchived: false,
        mode: 'concept',
      }).length +
        buildRetrievalCandidatesFromLibrarySnapshot(snapshotA, {
          includeArchived: false,
          mode: 'expression',
        }).length);

    const indexActive = buildGlobalSearchSnapshotIndex(snapshotA, false);
    const indexWithArchived = buildGlobalSearchSnapshotIndex(snapshotA, true);
    expect(Object.isFrozen(indexActive)).toBe(true);
    expect(Object.isFrozen(indexActive.retrievalCandidates)).toBe(true);
    expect(isGlobalSearchSnapshotIndexValid(indexActive, snapshotA, false)).toBe(true);
    expect(isGlobalSearchSnapshotIndexValid(indexActive, snapshotA, true)).toBe(false);
    expect(indexActive.archivedExcludedCount).toBe(expectedArchivedExcluded);
    expect(indexWithArchived.archivedExcludedCount).toBe(0);

    const sourcesA: GlobalSearchInventorySources = {
      librarySnapshot: snapshotA,
      phrasebankRecord: null,
      activeRun: null,
      discoverGroups: [],
      discoverEpoch: 0,
      sharedSource: null,
      sharedTarget: null,
    };

    // Exact parity between unindexed and indexed execution across pagination limits
    const unindexedPage = executeGlobalSearch({
      query: 'p53',
      sources: sourcesA,
      includeArchived: false,
      limit: 5,
    });
    const indexedPage = executeGlobalSearch({
      query: 'p53',
      sources: sourcesA,
      includeArchived: false,
      limit: 5,
      snapshotIndex: indexActive,
    });
    expect(indexedPage).toEqual(unindexedPage);
    expect(indexedPage.items.length).toBe(5);
    expect(indexedPage.totalMatchedCount).toBeGreaterThan(5);
    expect(indexedPage.hasMore).toBe(true);
    expect(indexedPage.categoryCounts.lexicon).toBe(indexedPage.totalMatchedCount);
    expect(indexedPage.archivedExcludedCount).toBe(expectedArchivedExcluded);

    // Full page parity and protectedForm verification
    const fullIndexed = executeGlobalSearch({
      query: 'p53',
      sources: sourcesA,
      includeArchived: false,
      limit: 100,
      snapshotIndex: indexActive,
    });
    expect(fullIndexed.items.length).toBe(fullIndexed.totalMatchedCount);
    expect(fullIndexed.hasMore).toBe(false);
    expect(
      fullIndexed.items.find(
        (i) => i.recordKind === 'lexicon-expression' && i.intent.kind === 'lexicon-expression' && i.intent.expressionId === 'expr-p53-lower',
      )?.protectedForm,
    ).toBe(true);
    expect(
      fullIndexed.items.find(
        (i) => i.recordKind === 'lexicon-expression' && i.intent.kind === 'lexicon-expression' && i.intent.expressionId === 'expr-p53-upper',
      )?.protectedForm,
    ).toBe(false);

    // Invalidation: mismatched includeArchived flag must ignore stale snapshotIndex
    const archivedWithStaleIndex = executeGlobalSearch({
      query: 'archived parent assay',
      sources: sourcesA,
      includeArchived: true,
      snapshotIndex: indexActive,
    });
    const archivedDirect = executeGlobalSearch({
      query: 'archived parent assay',
      sources: sourcesA,
      includeArchived: true,
    });
    expect(archivedWithStaleIndex).toEqual(archivedDirect);
    expect(archivedWithStaleIndex.archivedExcludedCount).toBe(0);
    expect(
      archivedWithStaleIndex.items.some(
        (i) => i.intent.kind === 'lexicon-concept' && i.intent.conceptId === 'concept-archived-parent',
      ),
    ).toBe(true);

    // Invalidation: mismatched snapshot reference must ignore stale snapshotIndex
    const uniqueConcept = conceptFixture('concept-fresh-snap', {
      labels: [{ text: 'unique fresh thermostable marker', language: { kind: 'language', tag: 'en' } }],
    });
    const uniqueExpr = expressionFixture(
      'expr-fresh-snap',
      uniqueConcept.id,
      'unique fresh thermostable marker',
    );
    const snapshotB: LibrarySnapshot = {
      ...snapshotA,
      libraryRevision: snapshotA.libraryRevision + 1,
      concepts: [...snapshotA.concepts, uniqueConcept],
      expressions: [...snapshotA.expressions, uniqueExpr],
    };
    const sourcesB: GlobalSearchInventorySources = {
      ...sourcesA,
      librarySnapshot: snapshotB,
    };
    const freshResult = executeGlobalSearch({
      query: 'unique fresh thermostable marker',
      sources: sourcesB,
      includeArchived: false,
      snapshotIndex: indexActive, // stale index from snapshotA
    });
    expect(freshResult.items.some((i) => i.title === 'unique fresh thermostable marker')).toBe(true);

    // Ranking parity with includeArchived: true
    const unindexedArchivedRank = executeGlobalSearch({
      query: 'p53',
      sources: sourcesA,
      includeArchived: true,
      limit: 50,
    });
    const indexedArchivedRank = executeGlobalSearch({
      query: 'p53',
      sources: sourcesA,
      includeArchived: true,
      limit: 50,
      snapshotIndex: indexWithArchived,
    });
    expect(indexedArchivedRank).toEqual(unindexedArchivedRank);

    // Invalidation on in-place generation, revision, or collection mutation
    const mutableSnapshot: LibrarySnapshot = {
      ...snapshotA,
      concepts: [...snapshotA.concepts],
      expressions: [...snapshotA.expressions],
      assertions: [...snapshotA.assertions],
    };
    const mutableIndex = buildGlobalSearchSnapshotIndex(mutableSnapshot, false);
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(true);

    const revMutated = mutableSnapshot as unknown as {
      libraryRevision: number;
      libraryGeneration: string;
    };
    revMutated.libraryRevision += 1;
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(false);
    revMutated.libraryRevision -= 1;
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(true);

    revMutated.libraryGeneration = '99999999-9999-4999-8999-999999999999';
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(false);
    revMutated.libraryGeneration = snapshotA.libraryGeneration;
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(true);

    // In-place array push invalidates stale index and forces fresh rebuild inside executeGlobalSearch
    mutableSnapshot.concepts.push(uniqueConcept);
    mutableSnapshot.expressions.push(uniqueExpr);
    expect(isGlobalSearchSnapshotIndexValid(mutableIndex, mutableSnapshot, false)).toBe(false);
    const mutatedSearchResult = executeGlobalSearch({
      query: 'unique fresh thermostable marker',
      sources: { ...sourcesA, librarySnapshot: mutableSnapshot },
      includeArchived: false,
      snapshotIndex: mutableIndex,
    });
    expect(
      mutatedSearchResult.items.some((i) => i.title === 'unique fresh thermostable marker'),
    ).toBe(true);
  });

  it('skips GlobalSearchSnapshotIndex construction while the search dialog is closed', () => {
    const snapshot = makeSyntheticLibrarySnapshot();
    const sources: GlobalSearchInventorySources = {
      librarySnapshot: snapshot,
      phrasebankRecord: null,
      activeRun: null,
      discoverGroups: [],
      discoverEpoch: 0,
      sharedSource: null,
      sharedTarget: null,
    };
    const buildSpy = vi.spyOn(globalSearchEngine, 'buildGlobalSearchSnapshotIndex');
    try {
      renderToStaticMarkup(
        React.createElement(
          UiLocaleProvider,
          null,
          React.createElement(
            LocalModelProvider,
            null,
            React.createElement(
              DocumentContextProvider,
              null,
              React.createElement(
                SemanticIndexProvider,
                null,
                React.createElement(
                  GlobalSearchProvider,
                  {
                    initialOpen: false,
                    sourcesOverride: sources,
                  },
                  React.createElement(AppHeader, { revision: 7 }),
                ),
              ),
            ),
          ),
        ),
      );
      expect(buildSpy).toHaveBeenCalledTimes(0);

      renderToStaticMarkup(
        React.createElement(
          UiLocaleProvider,
          null,
          React.createElement(
            LocalModelProvider,
            null,
            React.createElement(
              DocumentContextProvider,
              null,
              React.createElement(
                SemanticIndexProvider,
                null,
                React.createElement(
                  GlobalSearchProvider,
                  {
                    initialOpen: true,
                    sourcesOverride: sources,
                  },
                  React.createElement(AppHeader, { revision: 7 }),
                ),
              ),
            ),
          ),
        ),
      );
      expect(buildSpy).toHaveBeenCalledTimes(1);
    } finally {
      buildSpy.mockRestore();
    }
  });
});
