import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDiscoverAiReviewPacketPlan,
  computeDiscoverPacketSerializedContentDigest,
  prepareLexiconContextInventory,
  retrieveRelevantLexiconContextForGroupsWithSummary,
} from '@/application/discover-ai-review';
import {
  buildStructuredEmbeddingInputsFromCandidates,
  ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import {
  buildFilteredTerminologyCandidates,
  buildFocusedTerminologyQueryText,
  isSemanticRequestIdentityFresh,
  retrieveLexiconSemanticClusterReport,
  retrieveTerminologyMatchesWithCoverage,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import type { ExtractionRun } from '@/domain/extraction';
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
import { computeExpectedDiscoverPacketDigest } from '@/server/ai-provider-transport';
import { DiscoverInspector } from '@/features/extraction/DiscoverInspector';
import { AiReviewPanel } from '@/features/extraction/AiReviewPanel';
import { ConceptGraphPanel } from '@/features/library/ConceptGraphPanel';
import { DuplicateReviewPanel } from '@/features/library/DuplicateReviewPanel';
import { LibraryWorkspace } from '@/features/library/LibraryWorkspace';
import { EnrichmentWorkspace } from '@/features/enrichment/EnrichmentWorkspace';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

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

const TS = '2026-12-04T09:00:00.000Z';
const REAL_FETCH = globalThis.fetch;

function makeUnitVector(axis: number, secondaryAxis?: number): number[] {
  const vec = new Array<number>(LOCAL_EMBEDDING_DIMENSION).fill(0);
  vec[axis % LOCAL_EMBEDDING_DIMENSION] = secondaryAxis !== undefined ? 0.8 : 1;
  if (secondaryAxis !== undefined) {
    vec[secondaryAxis % LOCAL_EMBEDDING_DIMENSION] = 0.6;
  }
  return vec;
}

function makeSpaceAndScopes(
  _libraryGeneration = 'lib-gen-fc08a',
  backend: 'webgpu' | 'wasm' = 'webgpu',
) {
  const space = createLocalEmbeddingSpaceIdentity({
    modelId: PINNED_EMBEDDING_MODEL_ID,
    repoId: PINNED_EMBEDDING_REPO_ID,
    artifactRevision: PINNED_EMBEDDING_REVISION,
    backend,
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
  return { space, docScope, queryScope, stsScope };
}

function makeRichTerminologySnapshot(): LibrarySnapshot {
  const base = createEmptySnapshot();

  // 1. p53 vs P53 (case-distinguished scientific forms)
  const cP53Lower = conceptFixture('concept-p53-lower', {
    labels: [{ text: 'p53', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-p53-lower',
        text: 'Tumor suppressor protein governing genomic stability and cell cycle arrest.',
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

  // 2. Co vs CO (Cobalt vs Carbon Monoxide)
  const cCobalt = conceptFixture('concept-cobalt', {
    labels: [{ text: 'Co', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-cobalt',
        text: 'Transition metal element atomic number 27 used in coordination complexes.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Inorganic Chemistry'],
  });
  const eCobalt = expressionFixture('expr-cobalt', cCobalt.id, 'Co', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  const cCarbonMonoxide = conceptFixture('concept-carbon-monoxide', {
    labels: [{ text: 'CO', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-co',
        text: 'Diatomic gas molecule acting as a heme ligand and industrial reducing agent.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Physical Chemistry'],
  });
  const eCarbonMonoxide = expressionFixture('expr-co', cCarbonMonoxide.id, 'CO', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  // 3. CD4+ vs CD4++ and TNF-α
  const cCd4Plus = conceptFixture('concept-cd4-plus', {
    labels: [{ text: 'CD4+', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-cd4-plus',
        text: 'Helper T-lymphocyte subset expressing surface glycoprotein CD4.',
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

  const cCd4DoublePlus = conceptFixture('concept-cd4-double-plus', {
    labels: [{ text: 'CD4++', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-cd4-double-plus',
        text: 'High-density double-positive gate marker in flow cytometry.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Flow Cytometry'],
  });
  const eCd4DoublePlus = expressionFixture('expr-cd4-double-plus', cCd4DoublePlus.id, 'CD4++', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  const cTnfAlpha = conceptFixture('concept-tnf-alpha', {
    labels: [{ text: 'TNF-α', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-tnf-alpha',
        text: 'Pro-inflammatory cytokine regulating macrophage and NF-κB signaling cascades.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Immunology'],
  });
  const eTnfAlpha = expressionFixture('expr-tnf-alpha', cTnfAlpha.id, 'TNF-α', {
    language: { kind: 'shared' },
    role: 'preferred',
  });

  // 4. Turkish İ/I/ı/i concepts
  const cTurkishDotted = conceptFixture('concept-tr-dotted', {
    labels: [{ text: 'İyon Kanalı', language: { kind: 'language', tag: 'tr' } }],
    definitions: [
      {
        id: 'def-tr-dotted',
        text: 'Hücre zarından seçici iyon geçişini sağlayan zar proteini.',
        language: { kind: 'language', tag: 'tr' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Biyofizik'],
  });
  const eTurkishDotted = expressionFixture('expr-tr-dotted', cTurkishDotted.id, 'İyon Kanalı', {
    language: { kind: 'language', tag: 'tr' },
    role: 'preferred',
  });

  const cTurkishDotless = conceptFixture('concept-tr-dotless', {
    labels: [{ text: 'Işık Kırılması', language: { kind: 'language', tag: 'tr' } }],
    definitions: [
      {
        id: 'def-tr-dotless',
        text: 'Optik ortamlar arasında elektromanyetik dalga yön değişimi.',
        language: { kind: 'language', tag: 'tr' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Optik'],
  });
  const eTurkishDotless = expressionFixture('expr-tr-dotless', cTurkishDotless.id, 'Işık Kırılması', {
    language: { kind: 'language', tag: 'tr' },
    role: 'preferred',
  });

  // 5. Distinct homonym concepts sharing surface "Mercury"
  const cMercuryElement = conceptFixture('concept-mercury-element', {
    labels: [{ text: 'Mercury', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-mercury-el',
        text: 'Liquid heavy metal element (Hg) used in barometry and amalgam electrodes.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Inorganic Chemistry'],
  });
  const eMercuryElement = expressionFixture('expr-mercury-el', cMercuryElement.id, 'Mercury', {
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
  });

  const cMercuryPlanet = conceptFixture('concept-mercury-planet', {
    labels: [{ text: 'Mercury', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-mercury-pl',
        text: 'Innermost terrestrial planet of the solar system with high orbital eccentricity.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Astrophysics'],
  });
  const eMercuryPlanet = expressionFixture('expr-mercury-pl', cMercuryPlanet.id, 'Mercury', {
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
  });

  // 6. Bilingual concept with English preferred and Turkish abbreviation alias (for filter testing)
  const cBilingual = conceptFixture('concept-bilingual', {
    labels: [{ text: 'Mitochondrial Respiration', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-bilingual',
        text: 'Oxidative phosphorylation driving ATP synthesis across the inner membrane.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Bioenergetics'],
  });
  const eBilingualEn = expressionFixture('expr-bilingual-en', cBilingual.id, 'Mitochondrial Respiration', {
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
  });
  const eBilingualTrAbbr = expressionFixture('expr-bilingual-tr-abbr', cBilingual.id, 'MS-ATP', {
    language: { kind: 'language', tag: 'tr' },
    role: 'abbreviation',
  });

  // 7. Archived concept (must be excluded from active retrieval by default)
  const cArchived = conceptFixture('concept-archived-legacy', {
    lifecycleStatus: 'archived',
    labels: [{ text: 'Phlogiston Flux', language: { kind: 'language', tag: 'en' } }],
    definitions: [
      {
        id: 'def-archived',
        text: 'Archived historical combustion hypothesis.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['History of Science'],
  });
  const eArchived = expressionFixture('expr-archived', cArchived.id, 'Phlogiston Flux', {
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
  });

  return {
    ...base,
    libraryGeneration: 'lib-gen-fc08a',
    libraryRevision: 12,
    concepts: [
      cP53Lower,
      cP53Upper,
      cCobalt,
      cCarbonMonoxide,
      cCd4Plus,
      cCd4DoublePlus,
      cTnfAlpha,
      cTurkishDotted,
      cTurkishDotless,
      cMercuryElement,
      cMercuryPlanet,
      cBilingual,
      cArchived,
    ],
    expressions: [
      eP53Lower,
      eP53Upper,
      eCobalt,
      eCarbonMonoxide,
      eCd4Plus,
      eCd4DoublePlus,
      eTnfAlpha,
      eTurkishDotted,
      eTurkishDotless,
      eMercuryElement,
      eMercuryPlanet,
      eBilingualEn,
      eBilingualTrAbbr,
      eArchived,
    ],
  };
}

function makeReviewGroupsFromOccurrences(
  occurrences: Occurrence[],
  scopeId = 'run-fc08a',
): ReviewGroup[] {
  return projectReviewGroups({ scopeId, occurrences });
}

afterEach(() => {
  globalThis.fetch = REAL_FETCH;
});

describe('FC-B08A Terminology Workflow Integration', () => {
  describe('§1 Shared Retrieval Consumer Contract & Stale-Result Protection', () => {
    it('keeps rawSurface strictly separate from focusedQueryText so occurrence context never fabricates exact matches', () => {
      const focusedA = buildFocusedTerminologyQueryText({
        surface: 'Mercury',
        includeContextInDenseQuery: true,
        domainContext: 'Inorganic Chemistry',
        contextSnippet: 'Liquid heavy metal amalgam electrode calibration at 298 K.',
      });
      const focusedB = buildFocusedTerminologyQueryText({
        surface: 'Mercury',
        includeContextInDenseQuery: true,
        domainContext: 'Astrophysics',
        contextSnippet: 'Perihelion precession of the innermost terrestrial planet.',
      });
      const rawOnly = buildFocusedTerminologyQueryText({
        surface: 'Mercury',
        includeContextInDenseQuery: false,
        domainContext: 'Inorganic Chemistry',
        contextSnippet: 'Liquid heavy metal amalgam electrode calibration at 298 K.',
      });

      expect(focusedA.focusedQueryText).not.toBe(focusedB.focusedQueryText);
      expect(focusedA.rawSurface).toBe('Mercury');
      expect(focusedB.rawSurface).toBe('Mercury');
      expect(focusedA.focusedQueryText).toContain('Mercury');
      expect(focusedA.focusedQueryText).toContain('Inorganic Chemistry');
      expect(focusedB.focusedQueryText).toContain('Astrophysics');
      expect(rawOnly.focusedQueryText).toBe('Mercury');
      expect(rawOnly.includesContext).toBe(false);
      expect(focusedA.focusedQueryText.length).toBeLessThanOrEqual(320);

      // Even if context mentions "p53", querying raw surface "Mercury" must NOT produce an exact match for "p53"
      const snapshot = makeRichTerminologySnapshot();
      const result = retrieveTerminologyMatchesWithCoverage({
        surface: 'Mercury',
        snapshot,
        topK: 10,
      });

      expect(result.exactMatches.map((m) => m.conceptId).sort()).toEqual([
        'concept-mercury-element',
        'concept-mercury-planet',
      ]);
      expect(result.exactMatches.some((m) => m.conceptId === 'concept-p53-lower')).toBe(false);
    });

    it('rejects stale async semantic responses when requestId, targetKey, focusedQueryText, libraryRevision, backend, or indexVersion changes even for identical rawQuery', () => {
      const baseIdentity: SemanticRequestIdentity = {
        requestId: 7,
        rawQuery: 'Mercury',
        focusedQueryText: 'Mercury | Domain: Inorganic Chemistry',
        targetKey: 'group-mercury:occ-1:10:17',
        libraryGeneration: 'lib-gen-fc08a',
        libraryRevision: 12,
        sourceGeneration: 'run-1',
        backend: 'webgpu',
        indexVersion: 4,
        documentScopeKey: 'scope-a',
      };

      expect(isSemanticRequestIdentityFresh(baseIdentity, { ...baseIdentity })).toBe(true);

      // Same rawQuery "Mercury", different occurrence targetKey
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          targetKey: 'group-mercury:occ-2:240:247',
        }),
      ).toBe(false);

      // Same rawQuery, different context toggle / focusedQueryText
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          focusedQueryText: 'Mercury',
        }),
      ).toBe(false);

      // Same rawQuery, newer libraryRevision
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          libraryRevision: 13,
        }),
      ).toBe(false);

      // Same rawQuery, different run sourceGeneration
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          sourceGeneration: 'run-2',
        }),
      ).toBe(false);

      // Same rawQuery, backend switched from webgpu to wasm
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          backend: 'wasm',
        }),
      ).toBe(false);

      // Same rawQuery, newer indexVersion
      expect(
        isSemanticRequestIdentityFresh(baseIdentity, {
          ...baseIdentity,
          indexVersion: 5,
        }),
      ).toBe(false);
    });

    it('preserves scientific case, symbols, Turkish İ/I/ı/i, and distinct homonym concepts in exact vs advisory tiers', () => {
      const snapshot = makeRichTerminologySnapshot();

      const p53Lower = retrieveTerminologyMatchesWithCoverage({
        surface: 'p53',
        snapshot,
        topK: 8,
      });
      expect(p53Lower.exactMatches.map((m) => m.conceptId)).toEqual(['concept-p53-lower']);
      expect(p53Lower.exactMatches.some((m) => m.conceptId === 'concept-p53-upper')).toBe(false);

      const cobalt = retrieveTerminologyMatchesWithCoverage({
        surface: 'Co',
        snapshot,
        topK: 8,
      });
      expect(cobalt.exactMatches.map((m) => m.conceptId)).toEqual(['concept-cobalt']);
      expect(cobalt.exactMatches.some((m) => m.conceptId === 'concept-carbon-monoxide')).toBe(false);

      const cd4Plus = retrieveTerminologyMatchesWithCoverage({
        surface: 'CD4+',
        snapshot,
        topK: 8,
      });
      expect(cd4Plus.exactMatches.map((m) => m.conceptId)).toEqual(['concept-cd4-plus']);
      expect(cd4Plus.exactMatches.some((m) => m.conceptId === 'concept-cd4-double-plus')).toBe(
        false,
      );

      const turkishDotted = retrieveTerminologyMatchesWithCoverage({
        surface: 'İyon Kanalı',
        snapshot,
        topK: 8,
      });
      expect(turkishDotted.exactMatches.map((m) => m.conceptId)).toEqual(['concept-tr-dotted']);
      expect(turkishDotted.exactMatches.some((m) => m.conceptId === 'concept-tr-dotless')).toBe(
        false,
      );
    });

    it('ranks definition and subject-field lexical matches above unrelated items without promoting them to exactMatchTier', () => {
      const snapshot = makeRichTerminologySnapshot();

      // Querying "macrophage" matches TNF-α's definitionText
      const res = retrieveTerminologyMatchesWithCoverage({
        surface: 'macrophage',
        snapshot,
        includeContextLexicalFields: true,
        topK: 8,
      });

      expect(res.exactMatches).toHaveLength(0);
      expect(res.advisoryMatches.length).toBeGreaterThan(0);
      expect(res.advisoryMatches[0]?.conceptId).toBe('concept-tnf-alpha');
      expect(res.advisoryMatches[0]?.exactMatchTier).toBe('none');
      expect(res.advisoryMatches[0]?.matchedField).toBe('definition');
    });

    it('enforces languageFilter and roleFilter on candidate expressions so cross-language or cross-role aliases never bypass active Lexicon filters', () => {
      const snapshot = makeRichTerminologySnapshot();

      // "MS-ATP" is a Turkish abbreviation on concept-bilingual (which also has an English preferred label)
      // When filtering by languageFilter: 'en', "MS-ATP" must NOT be included in aliases for concept-bilingual
      const enOnlyCandidates = buildFilteredTerminologyCandidates({
        snapshot,
        languageFilter: 'en',
        roleFilter: 'all',
      });
      const bilingualEn = enOnlyCandidates.find((c) => c.conceptId === 'concept-bilingual');
      expect(bilingualEn).toBeDefined();
      expect(bilingualEn?.primarySurface).toBe('Mitochondrial Respiration');
      expect(bilingualEn?.aliases).not.toContain('MS-ATP');

      const searchMsAtpInEnglishOnly = retrieveTerminologyMatchesWithCoverage({
        surface: 'MS-ATP',
        snapshot,
        languageFilter: 'en',
        roleFilter: 'all',
        includeContextLexicalFields: true,
      });
      expect(
        searchMsAtpInEnglishOnly.suggestions.some((s) => s.conceptId === 'concept-bilingual'),
      ).toBe(false);

      // When filtering by languageFilter: 'tr' and roleFilter: 'abbreviation', "MS-ATP" IS matched
      const searchMsAtpInTurkishAbbr = retrieveTerminologyMatchesWithCoverage({
        surface: 'MS-ATP',
        snapshot,
        languageFilter: 'tr',
        roleFilter: 'abbreviation',
        includeContextLexicalFields: true,
      });
      expect(searchMsAtpInTurkishAbbr.exactMatches.map((s) => s.conceptId)).toEqual([
        'concept-bilingual',
      ]);

      // Archived concepts are excluded by default
      const archivedSearch = retrieveTerminologyMatchesWithCoverage({
        surface: 'Phlogiston Flux',
        snapshot,
      });
      expect(archivedSearch.suggestions).toHaveLength(0);
    });

    it('supports hybrid-rrf with partial index coverage and rejects wrong task profile or wrong backend', async () => {
      const snapshot = makeRichTerminologySnapshot();
      const { space, docScope, queryScope, stsScope } = makeSpaceAndScopes(
        snapshot.libraryGeneration,
        'webgpu',
      );
      const index = new ScopedSemanticEmbeddingIndex({ pinnedSpace: space });

      const candidates = buildFilteredTerminologyCandidates({
        snapshot,
      });
      const inputs = await buildStructuredEmbeddingInputsFromCandidates(
        candidates.filter(
          (c) => c.conceptId === 'concept-tnf-alpha' || c.conceptId === 'concept-p53-lower',
        ),
        { sourceKind: 'local-directory', sourceGeneration: 1 },
        { taskProfile: 'retrieval-document' },
      );

      const tnfInput = inputs.find((i) => i.conceptId === 'concept-tnf-alpha')!;
      const p53Input = inputs.find((i) => i.conceptId === 'concept-p53-lower')!;

      // Index only 2 of the active concepts (partial coverage)
      index.upsert({
        recordKey: formatEmbeddingRecordKey('lexicon-concept', tnfInput.itemId),
        kind: 'lexicon-concept',
        itemId: tnfInput.itemId,
        surface: tnfInput.surface,
        language: tnfInput.language,
        conceptId: tnfInput.conceptId,
        scope: docScope,
        vector: new Float32Array(makeUnitVector(11)),
        contentDigest: tnfInput.contentDigest,
        inputSerializationVersion: tnfInput.inputSerializationVersion,
        freshness: tnfInput.freshness,
        computedAtIso: TS,
      });
      index.upsert({
        recordKey: formatEmbeddingRecordKey('lexicon-concept', p53Input.itemId),
        kind: 'lexicon-concept',
        itemId: p53Input.itemId,
        surface: p53Input.surface,
        language: p53Input.language,
        conceptId: p53Input.conceptId,
        scope: docScope,
        vector: new Float32Array(makeUnitVector(22)),
        contentDigest: p53Input.contentDigest,
        inputSerializationVersion: p53Input.inputSerializationVersion,
        freshness: p53Input.freshness,
        computedAtIso: TS,
      });

      const queryEmbedding: ValidatedEmbeddingRecord = {
        recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-inflammatory'),
        kind: 'ephemeral-query',
        itemId: 'q-inflammatory',
        surface: 'inflammatory cascade',
        language: 'en',
        scope: queryScope,
        vector: new Float32Array(makeUnitVector(11)),
        contentDigest: 'a'.repeat(64),
        inputSerializationVersion: tnfInput.inputSerializationVersion,
        freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
        computedAtIso: TS,
      };

      const hybridResult = retrieveTerminologyMatchesWithCoverage({
        surface: 'inflammatory cascade',
        snapshot,
        includeContextLexicalFields: true,
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbedding,
        topK: 8,
      });

      expect(hybridResult.mode).toBe('hybrid-rrf');
      expect(hybridResult.coverage.denseIndexedCount).toBe(2);
      expect(hybridResult.coverage.denseMissingCount).toBe(candidates.length - 2);
      expect(hybridResult.advisoryMatches[0]?.conceptId).toBe('concept-tnf-alpha');

      // Wrong task profile (sts-similarity query against retrieval-document index) must be rejected
      const wrongTaskQuery: ValidatedEmbeddingRecord = {
        ...queryEmbedding,
        scope: stsScope,
      };
      expect(() =>
        retrieveTerminologyMatchesWithCoverage({
          surface: 'inflammatory cascade',
          snapshot,
          embeddingIndex: index,
          documentScope: docScope,
          queryEmbedding: wrongTaskQuery,
          throwOnIncompatibleScope: true,
        }),
      ).toThrow(SemanticEmbeddingContractError);

      // Wrong backend (wasm query against webgpu document index) falls back cleanly and reports denseRejectionReason
      const { queryScope: wasmQueryScope } = makeSpaceAndScopes(
        snapshot.libraryGeneration,
        'wasm',
      );
      const wrongBackendQuery: ValidatedEmbeddingRecord = {
        ...queryEmbedding,
        scope: wasmQueryScope,
      };
      const fallbackResult = retrieveTerminologyMatchesWithCoverage({
        surface: 'macrophage',
        snapshot,
        includeContextLexicalFields: true,
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbedding: wrongBackendQuery,
      });
      expect(fallbackResult.mode).toBe('exact-and-lexical-only');
      expect(fallbackResult.denseRejectionReason).toBeTruthy();
    });
  });

  describe('§2 Discover Inspector & AI Review Context Selection', () => {
    it('scans the full eligible Lexicon inventory (>120 active concepts) across multi-packet AI review plans without pre-truncating at 120', async () => {
      const base = createEmptySnapshot();
      const concepts = [];
      const expressions = [];

      // Create 145 active concepts; place the target relevant concept at index #138 (well past 120)
      for (let i = 1; i <= 145; i++) {
        const isLateTarget = i === 138;
        const cid = `concept-scale-${String(i).padStart(3, '0')}`;
        const surface = isLateTarget
          ? 'Quantum Magnetoresistance Anomaly'
          : `Baseline Synthetic Entry ${i}`;
        const c = conceptFixture(cid, {
          labels: [{ text: surface, language: { kind: 'language', tag: 'en' } }],
          definitions: [
            {
              id: `def-${i}`,
              text: isLateTarget
                ? 'Landau-level transport oscillation in topological semimetals under high magnetic flux.'
                : `Routine synthetic control concept number ${i}.`,
              language: { kind: 'language', tag: 'en' },
              evidenceIds: [],
            },
          ],
          subjectFields: [isLateTarget ? 'Condensed Matter Physics' : 'General Control'],
        });
        const e = expressionFixture(`expr-${i}`, cid, surface, {
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
        });
        concepts.push(c);
        expressions.push(e);
      }

      const largeSnapshot: LibrarySnapshot = {
        ...base,
        libraryGeneration: 'lib-gen-145',
        libraryRevision: 5,
        concepts,
        expressions,
      };

      // Build 125 candidate review groups so buildDiscoverAiReviewPacketPlan partitions into 2 packets (120 + 5)
      const occurrences: Occurrence[] = [];
      const textParts: string[] = [];
      let cursor = 0;
      for (let i = 1; i <= 125; i++) {
        const isTargetGroup = i === 125;
        const surface = isTargetGroup
          ? 'Quantum Magnetoresistance'
          : `UnrelatedCandidateToken${i}`;
        const start = cursor;
        const end = start + surface.length;
        textParts.push(surface);
        cursor = end + 2;
        occurrences.push({
          id: `occ-${i}`,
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
        id: 'run-scale',
        text: textParts.join('. '),
        algorithmVersion: 's1-v1',
        libraryGeneration: largeSnapshot.libraryGeneration,
        libraryRevision: largeSnapshot.libraryRevision,
        occurrences,
      };

      const groups = makeReviewGroupsFromOccurrences(occurrences, run.id);
      expect(groups.length).toBe(125);

      const plan = await buildDiscoverAiReviewPacketPlan({
        run,
        groups,
        qualityByGroupKey: new Map(),
        snapshot: largeSnapshot,
        sourceLanguage: 'en',
        researchField: 'Condensed Matter Physics',
      });

      expect(plan.packets.length).toBe(2);
      expect(plan.contextRetrievalSummary?.totalEligibleActiveConcepts).toBe(145);

      const secondPacket = plan.packets[1]!.packet;
      expect(
        secondPacket.lexiconConcepts.some((c) => c.conceptId === 'concept-scale-138'),
      ).toBe(true);
    });

    it('Tier 1/2/3 ranking keeps direct occurrence matches first, exact surface matches second (without promoting case-folded protected forms), and hybrid/lexical third', () => {
      const snapshot = makeRichTerminologySnapshot();

      const occurrences: Occurrence[] = [
        {
          id: 'occ-p53',
          start: 0,
          end: 3,
          surface: 'p53',
          state: 'new-candidate',
          resolvedConceptId: null,
          conceptIds: ['concept-cobalt'], // Direct occurrence match (Tier 1)
          expressionIds: [],
        },
      ];
      const groups = makeReviewGroupsFromOccurrences(occurrences);

      const prepared = prepareLexiconContextInventory(snapshot);
      const { concepts: selected, summary } = retrieveRelevantLexiconContextForGroupsWithSummary({
        groups,
        snapshot,
        researchField: 'Immunology',
        preparedInventory: prepared,
      });

      // Tier 1: concept-cobalt (direct occurrence match)
      expect(selected[0]?.conceptId).toBe('concept-cobalt');
      expect(summary.directMatchedConceptCount).toBe(1);

      // Tier 2: concept-p53-lower (exact scientific surface match for 'p53')
      // Protected uppercase 'P53' must NOT be promoted to Tier 2 exact match
      expect(selected[1]?.conceptId).toBe('concept-p53-lower');
      expect(summary.exactSurfaceMatchedConceptCount).toBe(1);

      // Tier 3: advisory context match (e.g. TNF-α or CD4+ via 'Immunology' researchField)
      expect(selected.some((c) => c.conceptId === 'concept-tnf-alpha')).toBe(true);
    });

    it('invalidates planDigest and serialized packet digest whenever retrieved Lexicon context list, order, or concept definition changes while keeping wire packetDigest compatible', async () => {
      const snapshotA = makeRichTerminologySnapshot();
      const occurrences: Occurrence[] = [
        {
          id: 'occ-1',
          start: 0,
          end: 3,
          surface: 'p53',
          state: 'new-candidate',
          resolvedConceptId: null,
          conceptIds: [],
          expressionIds: [],
        },
      ];
      const run: ExtractionRun = {
        id: 'run-digest',
        text: 'p53 tumor suppressor activity in macrophage signaling.',
        algorithmVersion: 's1-v1',
        libraryGeneration: snapshotA.libraryGeneration,
        libraryRevision: snapshotA.libraryRevision,
        occurrences,
      };
      const groups = makeReviewGroupsFromOccurrences(occurrences, run.id);

      const planA = await buildDiscoverAiReviewPacketPlan({
        run,
        groups,
        qualityByGroupKey: new Map(),
        snapshot: snapshotA,
        sourceLanguage: 'en',
        researchField: 'Molecular Oncology',
      });

      // Wire packetDigest must match server transport expectation
      for (const item of planA.packets) {
        const expected = await computeExpectedDiscoverPacketDigest(item.packet);
        expect(item.packet.packetDigest).toBe(expected);
      }

      // Now mutate the subjectFields of concept-p53-lower without changing concept IDs
      const snapshotB: LibrarySnapshot = {
        ...snapshotA,
        concepts: snapshotA.concepts.map((c) =>
          c.id === 'concept-p53-lower'
            ? {
                ...c,
                subjectFields: ['Molecular Oncology', 'Genomic Stability'],
              }
            : c,
        ),
      };

      const planB = await buildDiscoverAiReviewPacketPlan({
        run,
        groups,
        qualityByGroupKey: new Map(),
        snapshot: snapshotB,
        sourceLanguage: 'en',
        researchField: 'Molecular Oncology',
      });

      const serA = await computeDiscoverPacketSerializedContentDigest(planA.packets[0]!.packet);
      const serB = await computeDiscoverPacketSerializedContentDigest(planB.packets[0]!.packet);
      expect(serA).not.toBe(serB);
      expect(planA.planDigest).not.toBe(planB.planDigest);

      // Now use dense query embeddings to promote concept-bilingual into Tier 3
      const { space, docScope, queryScope } = makeSpaceAndScopes(
        snapshotA.libraryGeneration,
        'webgpu',
      );
      const index = new ScopedSemanticEmbeddingIndex({ pinnedSpace: space });
      const prepared = prepareLexiconContextInventory(snapshotA);
      const inputs = await buildStructuredEmbeddingInputsFromCandidates(
        prepared.retrievalCandidates.filter((c) => c.conceptId === 'concept-bilingual'),
        { sourceKind: 'local-directory', sourceGeneration: 1 },
        { taskProfile: 'retrieval-document' },
      );
      const bilingualInput = inputs[0]!;

      index.upsert({
        recordKey: formatEmbeddingRecordKey('lexicon-concept', bilingualInput.itemId),
        kind: 'lexicon-concept',
        itemId: bilingualInput.itemId,
        surface: bilingualInput.surface,
        language: bilingualInput.language,
        conceptId: bilingualInput.conceptId,
        scope: docScope,
        vector: new Float32Array(makeUnitVector(33)),
        contentDigest: bilingualInput.contentDigest,
        inputSerializationVersion: bilingualInput.inputSerializationVersion,
        freshness: bilingualInput.freshness,
        computedAtIso: TS,
      });

      const queryEmbeddingsBySurface = new Map<string, ValidatedEmbeddingRecord>();
      queryEmbeddingsBySurface.set('p53', {
        recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-p53'),
        kind: 'ephemeral-query',
        itemId: 'q-p53',
        surface: 'p53',
        language: 'en',
        scope: queryScope,
        vector: new Float32Array(makeUnitVector(33)),
        contentDigest: 'b'.repeat(64),
        inputSerializationVersion: bilingualInput.inputSerializationVersion,
        freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
        computedAtIso: TS,
      });

      const planWithSemantic = await buildDiscoverAiReviewPacketPlan({
        run,
        groups,
        qualityByGroupKey: new Map(),
        snapshot: snapshotA,
        sourceLanguage: 'en',
        researchField: 'Molecular Oncology',
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbeddingsBySurface,
      });

      expect(planWithSemantic.contextRetrievalSummary?.mode).toBe('hybrid-rrf');
      expect(planWithSemantic.planDigest).not.toBe(planA.planDigest);
    });
  });

  describe('§3 & §4 Lexicon, Duplicate Advisory, Concept Graph STS, and Enrichment Related Terms', () => {
    it('excludes self, archived concepts, and same-cluster concepts in duplicate advisory and enrichment related-term lookup without canonical mutations', () => {
      const snapshot = makeRichTerminologySnapshot();
      const beforeJson = JSON.stringify(snapshot);

      // Query related concepts for 'concept-mercury-element' excluding self and same-cluster 'concept-mercury-planet'
      const result = retrieveTerminologyMatchesWithCoverage({
        surface: 'Inorganic Chemistry',
        snapshot,
        excludeConceptIds: ['concept-mercury-element', 'concept-mercury-planet'],
        includeContextLexicalFields: true,
        topK: 6,
      });

      expect(
        result.suggestions.some((s) => s.conceptId === 'concept-mercury-element'),
      ).toBe(false);
      expect(
        result.suggestions.some((s) => s.conceptId === 'concept-mercury-planet'),
      ).toBe(false);
      expect(
        result.suggestions.some((s) => s.conceptId === 'concept-archived-legacy'),
      ).toBe(false);
      // Should find Inorganic Chemistry neighbor 'concept-cobalt'
      expect(result.suggestions.some((s) => s.conceptId === 'concept-cobalt')).toBe(true);

      // Zero mutation of snapshot
      expect(JSON.stringify(snapshot)).toBe(beforeJson);
    });

    it('rejects non-sts-similarity scopes in Concept Graph cluster retrieval while building valid STS clusters when taskProfile is sts-similarity', async () => {
      const snapshot = makeRichTerminologySnapshot();
      const { space, docScope, stsScope } = makeSpaceAndScopes(
        snapshot.libraryGeneration,
        'webgpu',
      );
      const index = new ScopedSemanticEmbeddingIndex({ pinnedSpace: space });

      expect(() =>
        retrieveLexiconSemanticClusterReport({
          snapshot,
          embeddingIndex: index,
          stsScope: docScope,
        }),
      ).toThrow(SemanticEmbeddingContractError);

      // Valid STS scope
      const candidates = buildFilteredTerminologyCandidates({
        snapshot,
      });
      const inputs = await buildStructuredEmbeddingInputsFromCandidates(
        candidates.filter(
          (c) => c.conceptId === 'concept-cd4-plus' || c.conceptId === 'concept-tnf-alpha',
        ),
        { sourceKind: 'local-directory', sourceGeneration: 1 },
        { taskProfile: 'sts-similarity' },
      );
      const cd4Input = inputs.find((i) => i.conceptId === 'concept-cd4-plus')!;
      const tnfInput = inputs.find((i) => i.conceptId === 'concept-tnf-alpha')!;

      index.upsert({
        recordKey: formatEmbeddingRecordKey('lexicon-concept', cd4Input.itemId),
        kind: 'lexicon-concept',
        itemId: cd4Input.itemId,
        surface: cd4Input.surface,
        language: cd4Input.language,
        conceptId: cd4Input.conceptId,
        scope: stsScope,
        vector: new Float32Array(makeUnitVector(5)),
        contentDigest: cd4Input.contentDigest,
        inputSerializationVersion: cd4Input.inputSerializationVersion,
        freshness: cd4Input.freshness,
        computedAtIso: TS,
      });
      index.upsert({
        recordKey: formatEmbeddingRecordKey('lexicon-concept', tnfInput.itemId),
        kind: 'lexicon-concept',
        itemId: tnfInput.itemId,
        surface: tnfInput.surface,
        language: tnfInput.language,
        conceptId: tnfInput.conceptId,
        scope: stsScope,
        vector: new Float32Array(makeUnitVector(5)),
        contentDigest: tnfInput.contentDigest,
        inputSerializationVersion: tnfInput.inputSerializationVersion,
        freshness: tnfInput.freshness,
        computedAtIso: TS,
      });

      const report = retrieveLexiconSemanticClusterReport({
        snapshot,
        embeddingIndex: index,
        stsScope,
        minSimilarity: 0.75,
      });

      expect(report.densePairsEvaluated).toBe(1);
      expect(report.clusters.length).toBeGreaterThan(0);
      expect(
        report.clusters.some(
          (c) => c.sourceKind === 'local-embeddinggemma2-sts',
        ),
      ).toBe(true);
    });

    it('renders DiscoverInspector, AiReviewPanel, DuplicateReviewPanel, ConceptGraphPanel, LibraryWorkspace, and EnrichmentWorkspace cleanly in lexical-only mode with zero network requests', () => {
      const networkCalls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        networkCalls.push(String(input));
        throw new Error('Unexpected network call during FC-B08A SSR verification');
      }) as typeof fetch;

      const snapshot = makeRichTerminologySnapshot();
      const occurrences: Occurrence[] = [
        {
          id: 'occ-render-1',
          start: 0,
          end: 3,
          surface: 'p53',
          state: 'new-candidate',
          resolvedConceptId: null,
          conceptIds: [],
          expressionIds: [],
        },
      ];
      const run: ExtractionRun = {
        id: 'run-render',
        text: 'p53 regulates cell cycle checkpoint arrest.',
        algorithmVersion: 's1-v1',
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
        occurrences,
      };
      const groups = makeReviewGroupsFromOccurrences(occurrences, run.id);

      const wrapProviders = (node: React.ReactNode) =>
        React.createElement(UiLocaleProvider,null,React.createElement(
          DocumentContextProvider,
          null,
          React.createElement(
            LocalModelProvider,
            null,
            React.createElement(
              SemanticIndexProvider,
              null,
              React.createElement(AiSessionProvider, null, node),
            ),
          ),
        ));

      const inspectorHtml = renderToStaticMarkup(
        wrapProviders(
          React.createElement(DiscoverInspector, {
            runId: 'run-render',
            researchField: 'Molecular Oncology',
            selectedGroup: groups[0] ?? null,
            selectedOccurrence: occurrences[0] ?? null,
            selectedRanked: null,
            sourceText: run.text,
            sourceLanguage: 'en',
            snapshot,
            cartItems: [],
            rejectedOccurrenceIds: new Set<string>(),
            runtimeReady: true,
            onEmbedFocusedQuery: async () => {
              throw new Error('Should not be called during static render');
            },
            onSelectOccurrence: () => {},
            onCreateConcept: () => {},
            onLinkToExistingConcept: () => {},
            onStageCandidate: () => {},
            onRejectOccurrence: () => {},
          }),
        ),
      );
      expect(inspectorHtml).toContain('inspector-semantic-matches');
      expect(inspectorHtml).toContain('inspector-include-context-query-checkbox');

      const aiReviewHtml = renderToStaticMarkup(
        wrapProviders(
          React.createElement(AiReviewPanel, {
            run,
            sourceLanguage: 'en',
            researchField: 'Molecular Oncology',
            groups,
            qualityByGroupKey: new Map(),
            snapshot,
            onSelectGroupAndOccurrence: () => {},
            onStageOrProposeDrafts: async () => {},
            onRouteToPhrasebank: async () => {},
          }),
        ),
      );
      expect(aiReviewHtml).toContain('ai-review-panel');

      const duplicateHtml = renderToStaticMarkup(
        wrapProviders(
          React.createElement(DuplicateReviewPanel, {
            snapshot,
            onSelectConcept: () => {},
            onPropose: async () => {},
          }),
        ),
      );
      expect(duplicateHtml).toContain('duplicate-advisory-meaning-comparison');

      const graphHtml = renderToStaticMarkup(
        wrapProviders(
          React.createElement(ConceptGraphPanel, {
            snapshot,
            selectedConceptId: 'concept-p53-lower',
            onSelectConcept: () => {},
            onPropose: async () => {},
          }),
        ),
      );
      expect(graphHtml).toContain('concept-graph-panel');

      const libraryHtml = renderToStaticMarkup(
        wrapProviders(React.createElement(LibraryWorkspace)),
      );
      expect(libraryHtml).toContain('Lexicon');

      const enrichmentHtml = renderToStaticMarkup(
        wrapProviders(React.createElement(EnrichmentWorkspace)),
      );
      expect(enrichmentHtml).toContain('f2-discovery-heading');

      expect(networkCalls).toEqual([]);
    });
  });
});
