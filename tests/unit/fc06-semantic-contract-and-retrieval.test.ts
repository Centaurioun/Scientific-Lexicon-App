import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as geminiEmbedPost } from '@/app/api/embeddings/gemini/route';
import { GET as aiStatusGet } from '@/app/api/ai-review/status/route';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  buildRetrievalCandidatesFromPhrasebank,
  buildRetrievalCandidatesFromReviewGroups,
  buildStructuredEmbeddingInputsFromCandidates,
  DEFAULT_RRF_K,
  evaluateExactMatchTier,
  retrieveHybridMatches,
  ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import {
  buildFilteredPhrasebankCandidates,
  retrievePhrasebankContextualMatches,
} from '@/application/phrasebank-discovery';
import {
  retrieveLexiconSemanticClusterReport,
  retrieveLexiconSemanticClusters,
  retrieveSemanticMatchesForSurface,
} from '@/application/semantic-similarity';
import { projectReviewGroups } from '@/application/review-groups';
import {
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import {
  areEmbeddingSpacesCompatible,
  areStorageScopesIdentical,
  computeAsymmetricRetrievalCosine,
  computeEmbeddingContentDigest,
  computeScopedCosineSimilarity,
  computeSymmetricStsCosine,
  convertLocalBatchResultToValidatedRecords,
  createLocalEmbeddingScopeKey,
  createLocalEmbeddingSpaceIdentity,
  formatEmbeddingRecordKey,
  formatEmbeddingScopeKey,
  formatEmbeddingSpaceKey,
  LOCAL_EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_NORMALIZATION,
  LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION,
  SemanticEmbeddingContractError,
  validateEmbeddingComparisonCompatibility,
  type EmbeddingIndexScopeKey,
  type EmbeddingTaskProfile,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-03T12:00:00.000Z';
const REAL_FETCH = globalThis.fetch;

/**
 * Deterministic synthetic 768-dimensional unit vector helper for unit tests ONLY.
 * Mocked vectors never constitute scientific quality evidence.
 */
function makeSyntheticUnitVector(weights: Readonly<Record<number, number>>): number[] {
  const vec = new Array<number>(LOCAL_EMBEDDING_DIMENSION).fill(0);
  for (const [idxStr, val] of Object.entries(weights)) {
    vec[Number(idxStr)] = val;
  }
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i]! * vec[i]!;
  }
  if (sumSq === 0) {
    vec[0] = 1;
    return vec;
  }
  const norm = Math.sqrt(sumSq);
  return vec.map((v) => v / norm);
}

async function makeRecord(params: {
  itemId: string;
  kind?: ValidatedEmbeddingRecord['kind'];
  surface: string;
  language?: string;
  conceptId?: string;
  title?: string | null;
  domainContext?: string;
  definitionText?: string;
  weights: Readonly<Record<number, number>>;
  backend?: 'webgpu' | 'wasm';
  taskProfile?: EmbeddingTaskProfile;
  sourceKind?: 'local-directory' | 'browser-cache';
  sourceGeneration?: number;
  contentDigest?: string;
}): Promise<ValidatedEmbeddingRecord> {
  const kind = params.kind ?? 'lexicon-concept';
  const language = params.language ?? 'en';
  const taskProfile = params.taskProfile ?? 'retrieval-document';
  const space = createLocalEmbeddingSpaceIdentity({
    backend: params.backend ?? 'webgpu',
  });
  const scope = createLocalEmbeddingScopeKey({ space, taskProfile });
  const digestHex =
    params.contentDigest ??
    (await computeEmbeddingContentDigest({
      kind,
      itemId: params.itemId,
      surface: params.surface,
      language,
      title: params.title ?? null,
      domainContext: params.domainContext ?? '',
      definitionText: params.definitionText ?? '',
    }));

  const unit = makeSyntheticUnitVector(params.weights);
  return {
    recordKey: formatEmbeddingRecordKey(kind, params.itemId),
    itemId: params.itemId,
    kind,
    surface: params.surface,
    language,
    conceptId: params.conceptId,
    title: params.title ?? null,
    contentDigest: digestHex,
    vector: new Float32Array(unit),
    scope,
    freshness: {
      sourceKind: params.sourceKind ?? 'local-directory',
      sourceGeneration: params.sourceGeneration ?? 1,
    },
    computedAtIso: TS,
  };
}

function buildScientificFixtureSnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    libraryRevision: 7,
    concepts: [
      {
        ...conceptFixture('c-p53-lower', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Oncology'],
        definitions: [
          {
            id: 'def-p53',
            language: { kind: 'language', tag: 'en' },
            text: 'Tumor suppressor protein p53 symbol',
            evidenceIds: [],
          },
        ],
      },
      {
        ...conceptFixture('c-P53-upper', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Genetics'],
        definitions: [
          {
            id: 'def-P53',
            language: { kind: 'language', tag: 'en' },
            text: 'Uppercase P53 variant label',
            evidenceIds: [],
          },
        ],
      },
      {
        ...conceptFixture('c-cd4-plus', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Immunology'],
      },
      {
        ...conceptFixture('c-cd4-plus-plus', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Immunology'],
      },
      {
        ...conceptFixture('c-bank-river', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Hydrology'],
        definitions: [
          {
            id: 'def-bank-1',
            language: { kind: 'language', tag: 'en' },
            text: 'Sloping land bordering a river channel',
            evidenceIds: [],
          },
        ],
      },
      {
        ...conceptFixture('c-bank-finance', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Economics'],
        definitions: [
          {
            id: 'def-bank-2',
            language: { kind: 'language', tag: 'en' },
            text: 'Depository financial institution',
            evidenceIds: [],
          },
        ],
      },
      {
        ...conceptFixture('c-tr-hucre', { createdAt: TS, updatedAt: TS }),
        subjectFields: ['Biyoloji'],
        definitions: [
          {
            id: 'def-tr-hucre',
            language: { kind: 'language', tag: 'tr' },
            text: 'Canlıların en küçük yapısal ve işlevsel birimi',
            evidenceIds: [],
          },
        ],
      },
      {
        ...conceptFixture('c-archived', { createdAt: TS, updatedAt: TS }),
        lifecycleStatus: 'archived',
        subjectFields: ['Historical'],
      },
    ],
    expressions: [
      expressionFixture('e-p53-lower', 'c-p53-lower', 'p53', {
        language: { kind: 'shared' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-P53-upper', 'c-P53-upper', 'P53', {
        language: { kind: 'shared' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-cd4-plus', 'c-cd4-plus', 'CD4+', {
        language: { kind: 'shared' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-cd4-plus-plus', 'c-cd4-plus-plus', 'CD4++', {
        language: { kind: 'shared' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-bank-river', 'c-bank-river', 'bank', {
        language: { kind: 'language', tag: 'en' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-bank-finance', 'c-bank-finance', 'bank', {
        language: { kind: 'language', tag: 'en' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-tr-hucre', 'c-tr-hucre', 'hücre zarının seçici geçirgenliği', {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-tr-hucre-alt', 'c-tr-hucre', 'hücre zarı', {
        role: 'alternative',
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
        updatedAt: TS,
      }),
      expressionFixture('e-archived', 'c-archived', 'obsolete p53 alias', {
        lifecycleStatus: 'archived',
        language: { kind: 'language', tag: 'en' },
        createdAt: TS,
        updatedAt: TS,
      }),
    ],
  };
}

describe('FC-B06A Unified local embedding contract and hybrid retrieval', () => {
  afterEach(() => {
    globalThis.fetch = REAL_FETCH;
    vi.restoreAllMocks();
  });

  it('enforces strict local EmbeddingGemma 2 space identity, delimiter-safe canonical keys, and valid vs disallowed task pairs', async () => {
    const webgpuSpace = createLocalEmbeddingSpaceIdentity({ backend: 'webgpu' });
    const wasmSpace = createLocalEmbeddingSpaceIdentity({ backend: 'wasm' });
    expect(webgpuSpace.modelId).toBe(PINNED_EMBEDDING_MODEL_ID);
    expect(webgpuSpace.repoId).toBe(PINNED_EMBEDDING_REPO_ID);
    expect(webgpuSpace.artifactRevision).toBe(PINNED_EMBEDDING_REVISION);
    expect(webgpuSpace.quantization).toBe('q4');
    expect(webgpuSpace.modality).toBe('text-only');
    expect(webgpuSpace.promptProfileVersion).toBe(LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION);
    expect(webgpuSpace.dimension).toBe(LOCAL_EMBEDDING_DIMENSION);
    expect(webgpuSpace.normalization).toBe(LOCAL_EMBEDDING_NORMALIZATION);

    expect(areEmbeddingSpacesCompatible(webgpuSpace, wasmSpace)).toBe(false);

    // Unambiguous canonical keys resist '::' / ':' delimiter collisions
    const recKeyA = formatEmbeddingRecordKey('lexicon-concept', 'a::b');
    const recKeyB = formatEmbeddingRecordKey('lexicon-expression', 'a::b');
    const recKeyC = formatEmbeddingRecordKey('lexicon-concept', 'a:b');
    expect(new Set([recKeyA, recKeyB, recKeyC]).size).toBe(3);
    expect(formatEmbeddingSpaceKey(webgpuSpace)).not.toBe(
      formatEmbeddingSpaceKey(wasmSpace),
    );

    const queryScope = createLocalEmbeddingScopeKey({
      space: webgpuSpace,
      taskProfile: 'retrieval-query',
    });
    const docScope = createLocalEmbeddingScopeKey({
      space: webgpuSpace,
      taskProfile: 'retrieval-document',
    });
    const stsScope = createLocalEmbeddingScopeKey({
      space: webgpuSpace,
      taskProfile: 'sts-similarity',
    });
    const clusterScope = createLocalEmbeddingScopeKey({
      space: webgpuSpace,
      taskProfile: 'clustering',
    });
    const wasmDocScope = createLocalEmbeddingScopeKey({
      space: wasmSpace,
      taskProfile: 'retrieval-document',
    });

    expect(formatEmbeddingScopeKey(queryScope)).not.toBe(
      formatEmbeddingScopeKey(docScope),
    );
    expect(areStorageScopesIdentical(queryScope, docScope)).toBe(false);

    // Allowed pairs
    expect(
      validateEmbeddingComparisonCompatibility(
        queryScope,
        docScope,
        'asymmetric-retrieval',
      ).ok,
    ).toBe(true);
    expect(
      validateEmbeddingComparisonCompatibility(
        stsScope,
        stsScope,
        'symmetric-similarity',
      ).ok,
    ).toBe(true);
    expect(
      validateEmbeddingComparisonCompatibility(
        clusterScope,
        clusterScope,
        'clustering',
      ).ok,
    ).toBe(true);

    // Disallowed task pairings
    expect(
      validateEmbeddingComparisonCompatibility(
        queryScope,
        queryScope,
        'asymmetric-retrieval',
      ).ok,
    ).toBe(false);
    expect(
      validateEmbeddingComparisonCompatibility(
        docScope,
        docScope,
        'asymmetric-retrieval',
      ).ok,
    ).toBe(false);
    expect(
      validateEmbeddingComparisonCompatibility(
        docScope,
        queryScope,
        'asymmetric-retrieval',
      ).ok,
    ).toBe(false);
    expect(
      validateEmbeddingComparisonCompatibility(
        stsScope,
        docScope,
        'asymmetric-retrieval',
      ).ok,
    ).toBe(false);
    expect(
      validateEmbeddingComparisonCompatibility(
        docScope,
        docScope,
        'symmetric-similarity',
      ).ok,
    ).toBe(false);
    expect(
      validateEmbeddingComparisonCompatibility(
        clusterScope,
        stsScope,
        'symmetric-similarity',
      ).ok,
    ).toBe(false);

    // Space mismatches across revision, runtimeVersion, backend, preprocessing, dimension, normalization
    expect(
      validateEmbeddingComparisonCompatibility(
        queryScope,
        wasmDocScope,
        'asymmetric-retrieval',
      ),
    ).toMatchObject({ ok: false, errorCode: 'INCOMPATIBLE_EMBEDDING_SPACE' });

    const altRuntimeScope: EmbeddingIndexScopeKey = {
      ...docScope,
      space: { ...webgpuSpace, runtimeVersion: '4.3.1' },
    };
    const altPrepScope: EmbeddingIndexScopeKey = {
      ...docScope,
      space: { ...webgpuSpace, preprocessingVersion: 'other-tok-v2' },
    };
    expect(
      validateEmbeddingComparisonCompatibility(
        queryScope,
        altRuntimeScope,
        'asymmetric-retrieval',
      ),
    ).toMatchObject({ ok: false, errorCode: 'INCOMPATIBLE_EMBEDDING_SPACE' });
    expect(
      validateEmbeddingComparisonCompatibility(
        queryScope,
        altPrepScope,
        'asymmetric-retrieval',
      ),
    ).toMatchObject({ ok: false, errorCode: 'INCOMPATIBLE_EMBEDDING_SPACE' });

    // Source location/generation differs for freshness, NOT embedding space equality
    const dirDoc = await makeRecord({
      itemId: 'c-1',
      surface: 'apoptosis',
      weights: { 0: 1 },
      sourceKind: 'local-directory',
      sourceGeneration: 1,
      taskProfile: 'retrieval-document',
    });
    const cacheQuery = await makeRecord({
      itemId: 'q-1',
      kind: 'ephemeral-query',
      surface: 'programmed cell death',
      weights: { 0: 0.8, 1: 0.6 },
      sourceKind: 'browser-cache',
      sourceGeneration: 4,
      taskProfile: 'retrieval-query',
    });
    expect(computeAsymmetricRetrievalCosine(cacheQuery, dirDoc)).toBeCloseTo(0.8, 4);

    // STS vs STS works; STS vs retrieval throws
    const stsA = await makeRecord({
      itemId: 'c-1',
      surface: 'mitochondrial membrane',
      weights: { 0: 1 },
      taskProfile: 'sts-similarity',
    });
    const stsB = await makeRecord({
      itemId: 'c-2',
      surface: 'mitokondri zarı',
      language: 'tr',
      weights: { 0: 0.9, 1: 0.4358899 },
      taskProfile: 'sts-similarity',
    });
    expect(computeSymmetricStsCosine(stsA, stsB)).toBeCloseTo(0.9, 4);
    expect(() =>
      computeScopedCosineSimilarity(stsA, dirDoc, 'symmetric-similarity'),
    ).toThrow(SemanticEmbeddingContractError);
  });

  it('atomically validates batch conversion and partitioned ScopedSemanticEmbeddingIndex without silent eviction or legacy Gemini leakage', async () => {
    const snapshot = buildScientificFixtureSnapshot();
    const candidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      mode: 'concept',
    });
    const inputs = await buildStructuredEmbeddingInputsFromCandidates(
      candidates.slice(0, 2),
      { sourceKind: 'local-directory', sourceGeneration: 3 },
    );

    const validVectors = [
      makeSyntheticUnitVector({ 0: 1 }),
      makeSyntheticUnitVector({ 1: 1 }),
    ];
    const baseMeta = {
      modelId: PINNED_EMBEDDING_MODEL_ID,
      repoId: PINNED_EMBEDDING_REPO_ID,
      revision: PINNED_EMBEDDING_REVISION,
      quantization: 'q4' as const,
      modality: 'text-only' as const,
      backend: 'webgpu' as const,
      taskProfile: 'retrieval-document' as const,
      taskType: 'RETRIEVAL_DOCUMENT' as const,
      taskProfileVersion: 'embeddinggemma2-prompts-v1' as const,
      dimension: 768 as const,
      normalization: 'l2-unit-v1' as const,
      sourceKind: 'local-directory' as const,
      sourceGeneration: 3,
    };

    const converted = convertLocalBatchResultToValidatedRecords({
      items: inputs,
      batchResult: { vectors: validVectors, metadata: baseMeta },
      expectedTaskProfile: 'retrieval-document',
      expectedSourceGeneration: 3,
      computedAtIso: TS,
    });
    expect(converted.records).toHaveLength(2);
    expect(converted.records[0]!.vector).toBeInstanceOf(Float32Array);

    // Reject stale generation, count mismatch, non-unit vector, wrong dimension, NaN, duplicate item
    expect(() =>
      convertLocalBatchResultToValidatedRecords({
        items: inputs,
        batchResult: { vectors: validVectors, metadata: baseMeta },
        expectedTaskProfile: 'retrieval-document',
        expectedSourceGeneration: 4,
      }),
    ).toThrow(/Stale embedding batch/i);

    expect(() =>
      convertLocalBatchResultToValidatedRecords({
        items: inputs,
        batchResult: { vectors: [validVectors[0]!], metadata: baseMeta },
        expectedTaskProfile: 'retrieval-document',
      }),
    ).toThrow(/count mismatch/i);

    const nonUnit = new Array<number>(768).fill(0);
    nonUnit[0] = 2.0; // norm = 2.0 (unnormalized)
    expect(() =>
      convertLocalBatchResultToValidatedRecords({
        items: inputs,
        batchResult: { vectors: [validVectors[0]!, nonUnit], metadata: baseMeta },
        expectedTaskProfile: 'retrieval-document',
      }),
    ).toThrow(/not unit L2-normalized/i);

    const nanVec = makeSyntheticUnitVector({ 0: 1 });
    nanVec[10] = Number.NaN;
    expect(() =>
      convertLocalBatchResultToValidatedRecords({
        items: inputs,
        batchResult: { vectors: [nanVec, validVectors[1]!], metadata: baseMeta },
        expectedTaskProfile: 'retrieval-document',
      }),
    ).toThrow(/non-finite/i);

    expect(() =>
      convertLocalBatchResultToValidatedRecords({
        items: [inputs[0]!, inputs[0]!],
        batchResult: { vectors: validVectors, metadata: baseMeta },
        expectedTaskProfile: 'retrieval-document',
      }),
    ).toThrow(/Duplicate item/i);

    // Partitioned index: no silent clearing across task profiles or spaces, atomic failure on bad batch
    const index = new ScopedSemanticEmbeddingIndex({
      pinnedSpace: createLocalEmbeddingSpaceIdentity({ backend: 'webgpu' }),
    });
    index.ingestValidatedRecords(converted.records);
    expect(index.getRecordCount()).toBe(2);

    const stsRec = await makeRecord({
      itemId: 'c-p53-lower',
      surface: 'p53',
      weights: { 0: 1 },
      taskProfile: 'sts-similarity',
      backend: 'webgpu',
    });
    index.upsert(stsRec);
    // Both partitions coexist cleanly without evicting retrieval-document
    expect(index.getPartitionScopes()).toHaveLength(2);
    expect(index.getRecordCount()).toBe(3);

    // Inserting WASM record when pinned to WebGPU throws without silent eviction
    const wasmRec = await makeRecord({
      itemId: 'c-other',
      surface: 'other',
      weights: { 2: 1 },
      backend: 'wasm',
    });
    expect(() => index.ingestValidatedRecords([wasmRec])).toThrow(
      SemanticEmbeddingContractError,
    );
    expect(index.getRecordCount()).toBe(3);

    // Legacy Gemini record is rejected atomically with zero partial writes
    const legacyFake = {
      itemId: 'legacy-1',
      surface: 'legacy',
      language: 'en',
      kind: 'lexicon-concept',
      vector: makeSyntheticUnitVector({ 0: 1 }),
      scope: {
        modelId: 'gemini-embedding-2-preview',
        modelVersion: '2026',
        taskType: 'SEMANTIC_SIMILARITY',
        dimension: 768,
        normalization: 'l2-unit-v1',
      },
      computedAtIso: TS,
    };
    expect(() =>
      index.ingestValidatedRecords([
        converted.records[0]!,
        legacyFake as unknown as ValidatedEmbeddingRecord,
      ]),
    ).toThrow(/Legacy/i);
    expect(index.getRecordCount()).toBe(3);

    // Ephemeral query vectors cannot be stored inside the document index
    const ephemeralQ = await makeRecord({
      itemId: 'q-temp',
      kind: 'ephemeral-query',
      surface: 'p53',
      weights: { 0: 1 },
      taskProfile: 'retrieval-query',
    });
    expect(() => index.upsert(ephemeralQ)).toThrow(/Ephemeral query/i);

    // Remove by identity removes across all partitions
    expect(index.removeByIdentity('lexicon-concept', 'c-p53-lower')).toBe(2);
    expect(index.getRecordCount()).toBe(1);
  });

  it('extracts full-scope candidates across Lexicon, Phrasebank, and Review Groups preserving EN/TR/mixed language, lifecycle, and homonyms without silent 64 truncation', async () => {
    // Build >150 concepts to verify zero first-64 or first-120 silent truncation
    const manyConcepts = Array.from({ length: 150 }, (_, idx) =>
      conceptFixture(`c-many-${String(idx).padStart(3, '0')}`, {
        createdAt: TS,
        updatedAt: TS,
      }),
    );
    const manyExprs = manyConcepts.map((c, idx) =>
      expressionFixture(`e-many-${idx}`, c.id, `biomarker-${idx}`, {
        language: { kind: 'language', tag: idx % 2 === 0 ? 'en' : 'tr' },
        createdAt: TS,
        updatedAt: TS,
      }),
    );
    const largeSnap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 10,
      concepts: manyConcepts,
      expressions: manyExprs,
    };

    const allCandidates = buildRetrievalCandidatesFromLibrarySnapshot(largeSnap);
    expect(allCandidates).toHaveLength(150);
    expect(allCandidates[149]!.primarySurface).toBe('biomarker-149');
    expect(allCandidates[0]!.language).toBe('en');
    expect(allCandidates[1]!.language).toBe('tr');

    // Verify full retrieval scans beyond item 64
    const hit149 = retrieveHybridMatches({
      query: 'biomarker-149',
      candidates: allCandidates,
      topK: 5,
    });
    expect(hit149.coverage.totalEligibleCount).toBe(150);
    expect(hit149.results[0]?.itemId).toBe('c-many-149');
    expect(hit149.results[0]?.exactMatchTier).toBe('exact-case-unicode');

    // Scientific snapshot lifecycle & homonyms
    const sciSnap = buildScientificFixtureSnapshot();
    const activeOnly = buildRetrievalCandidatesFromLibrarySnapshot(sciSnap);
    expect(activeOnly.some((c) => c.itemId === 'c-archived')).toBe(false);
    const withArchived = buildRetrievalCandidatesFromLibrarySnapshot(sciSnap, {
      includeArchived: true,
    });
    expect(withArchived.some((c) => c.itemId === 'c-archived')).toBe(true);

    // True homonyms preserved as distinct concept identities
    const bankRiver = activeOnly.find((c) => c.itemId === 'c-bank-river');
    const bankFinance = activeOnly.find((c) => c.itemId === 'c-bank-finance');
    expect(bankRiver).toBeDefined();
    expect(bankFinance).toBeDefined();
    expect(bankRiver!.resultIdentityKey).not.toBe(bankFinance!.resultIdentityKey);

    // Turkish record retains 'tr' language (never hardcoded 'en')
    const trConcept = activeOnly.find((c) => c.itemId === 'c-tr-hucre');
    expect(trConcept?.language).toBe('tr');
    expect(trConcept?.aliases).toContain('hücre zarı');

    // Phrasebank extraction preserves active/archived rules & actual language
    const pb: PhraseEditorialWorkspaceSnapshot = {
      schemaVersion: 1,
      workspaceRevision: 2,
      phrases: [
        {
          id: 'ph-1',
          revision: 1,
          kind: 'phrase',
          rhetoricalFunction: 'methods-analysis',
          section: 'methods',
          register: 'formal-academic',
          grammaticalPattern: 'evaluated using [method]',
          usageRestrictions: 'Methods prose only',
          equivalenceKind: 'functional-equivalent',
          equivalenceNote: 'TR counterpart: [yöntem] ile değerlendirildi',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'ph-arch',
          revision: 1,
          kind: 'phrase',
          rhetoricalFunction: 'general-hedging',
          section: 'discussion',
          register: 'neutral',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: true,
          sourceMarker: 'synthetic-sample',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      variants: [
        {
          id: 'pv-1',
          phraseId: 'ph-1',
          revision: 1,
          text: 'was evaluated using',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'pv-2',
          phraseId: 'ph-1',
          revision: 1,
          text: 'kullanılarak değerlendirildi',
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'pv-arch',
          phraseId: 'ph-arch',
          revision: 1,
          text: 'archived hedge',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      rules: [
        {
          id: 'rule-1',
          revision: 1,
          kind: 'preferred-form',
          language: { kind: 'shared' },
          scopeSection: 'methods',
          literalTarget: 'p53',
          preferredReplacement: 'p53 protein',
          rationale: 'Keep lowercase p53 symbol exact.',
          caseSensitive: true,
          active: true,
          advisoryOnly: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      profiles: [],
      appliedBatchIds: [],
    };
    const pbCandidates = buildRetrievalCandidatesFromPhrasebank(pb);
    expect(pbCandidates).toHaveLength(2);
    expect(pbCandidates[0]!.language).toBe('mixed');
    expect(pbCandidates[1]!.kind).toBe('phrasebank-rule');

    // Discover session review groups extraction
    const groups = projectReviewGroups({
      scopeId: 'run-1',
      occurrences: [
        {
          id: 'occ-1',
          start: 0,
          end: 3,
          surface: 'p53',
          state: 'new-candidate',
          conceptIds: [],
          expressionIds: [],
          resolvedConceptId: null,
        },
      ],
    });
    const rgCandidates = buildRetrievalCandidatesFromReviewGroups(groups, {
      language: 'en',
      sessionRunId: 'run-1',
    });
    expect(rgCandidates).toHaveLength(1);
    expect(rgCandidates[0]!.kind).toBe('candidate-group');
  });

  it('keeps canonical equivalents advisory and preserves the original matched surface', () => {
    const surface = 'ışık'.normalize('NFD');
    expect(evaluateExactMatchTier('IŞIK', [surface], 'tr')).toMatchObject({
      matchedSurface: surface, tier: 'case-insensitive-scientific', exactCaseMatched: false,
    });
    expect(evaluateExactMatchTier('ışık', [surface, 'ışık'], 'tr').tier).toBe('exact-case-unicode');
    const base = buildRetrievalCandidatesFromLibrarySnapshot(buildScientificFixtureSnapshot())[0]!;
    const candidates = [surface, 'ışık'].map((primarySurface, i) => {
      const id = 'concept-' + i;
      return { ...base, primarySurface, aliases: [], language: 'tr', itemId: id,
        conceptId: id, resultIdentityKey: id, recordKey: id };
    });
    for (const order of [candidates, [...candidates].reverse()]) {
      expect(retrieveHybridMatches({ query: 'ışık', candidates: order }).results.map(r => r.itemId))
        .toEqual(['concept-1', 'concept-0']);
    }
    expect(evaluateExactMatchTier('µ', ['μ']).tier).toBe('none');
  });

  it('enforces exact-match priority (p53 vs P53, CD4+ vs CD4++), separate lexical/dense lists, RRF k=60 math, tie-breaks, and partial coverage without network calls', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const snap = buildScientificFixtureSnapshot();
    const candidates = buildRetrievalCandidatesFromLibrarySnapshot(snap);

    // 1. Exact case/symbol distinction
    expect(evaluateExactMatchTier('p53', ['P53'])).toMatchObject({
      tier: 'case-insensitive-scientific',
      exactCaseMatched: false,
    });
    expect(evaluateExactMatchTier('p53', ['p53'])).toMatchObject({
      tier: 'exact-case-unicode',
      exactCaseMatched: true,
    });
    expect(evaluateExactMatchTier('CD4+', ['CD4++'])).toMatchObject({
      tier: 'exact-prefix',
      exactCaseMatched: false,
    });

    // 2. Hybrid RRF with synthetic vectors where P53 gets HIGHER dense cosine than p53
    //    Exact case 'p53' MUST STILL outrank 'P53' independently!
    const index = new ScopedSemanticEmbeddingIndex();
    const recP53Lower = await makeRecord({
      itemId: 'c-p53-lower',
      surface: 'p53',
      language: 'shared',
      weights: { 0: 0.7, 1: 0.7141428 },
    });
    const recP53Upper = await makeRecord({
      itemId: 'c-P53-upper',
      surface: 'P53',
      language: 'shared',
      weights: { 0: 0.99, 1: 0.14106736 },
    });
    const recBankRiver = await makeRecord({
      itemId: 'c-bank-river',
      surface: 'bank',
      language: 'en',
      weights: { 0: 0.8, 2: 0.6 },
    });
    const recBankFinance = await makeRecord({
      itemId: 'c-bank-finance',
      surface: 'bank',
      language: 'en',
      weights: { 0: 0.8, 2: 0.6 },
    });
    index.ingestValidatedRecords([
      recP53Lower,
      recP53Upper,
      recBankRiver,
      recBankFinance,
    ]);

    const queryP53 = await makeRecord({
      itemId: 'q-p53',
      kind: 'ephemeral-query',
      surface: 'p53',
      language: 'shared',
      weights: { 0: 1 },
      taskProfile: 'retrieval-query',
    });

    const p53Result = retrieveHybridMatches({
      query: 'p53',
      candidates,
      embeddingIndex: index,
      queryEmbedding: queryP53,
      rrfK: DEFAULT_RRF_K,
    });

    expect(p53Result.mode).toBe('hybrid-rrf');
    expect(p53Result.results[0]!.itemId).toBe('c-p53-lower');
    expect(p53Result.results[0]!.exactMatchTier).toBe('exact-case-unicode');
    expect(p53Result.results[0]!.exactCaseMatched).toBe(true);
    expect(p53Result.results[1]!.itemId).toBe('c-P53-upper');
    expect(p53Result.results[1]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(p53Result.results[1]!.exactCaseMatched).toBe(false);

    // Dense list ranked P53 #1 (0.99 cosine) and p53 #4 (0.70 cosine), proving raw
    // dense/lexical scores are tracked separately and RRF uses 1/(k+rank)
    const p53DenseHit = p53Result.denseRankedList.find(
      (d) => d.itemId === 'c-p53-lower',
    )!;
    const p53LexHit = p53Result.lexicalRankedList.find(
      (l) => l.itemId === 'c-p53-lower',
    )!;
    const expectedRrf =
      1 / (60 + p53LexHit.lexicalRank) + 1 / (60 + p53DenseHit.denseRank);
    expect(p53Result.results[0]!.rrfScore).toBeCloseTo(expectedRrf, 9);

    // Partial coverage disclosed honestly (CD4+, CD4++, hücre missing vectors)
    expect(p53Result.coverage.denseIndexedCount).toBe(4);
    expect(p53Result.coverage.denseMissingCount).toBe(3);
    expect(
      p53Result.coverage.omittedDenseItems.some(
        (o) => o.itemId === 'c-cd4-plus' && o.reason === 'vector-missing',
      ),
    ).toBe(true);

    // CD4+ vs CD4++ distinction
    const cd4Res = retrieveHybridMatches({
      query: 'CD4+',
      candidates,
    });
    expect(cd4Res.mode).toBe('exact-and-lexical-only');
    expect(cd4Res.results[0]!.itemId).toBe('c-cd4-plus');
    expect(cd4Res.results[0]!.exactMatchTier).toBe('exact-case-unicode');
    expect(cd4Res.results[1]!.itemId).toBe('c-cd4-plus-plus');
    expect(cd4Res.results[1]!.exactMatchTier).toBe('exact-prefix');

    // Homonym preservation + deterministic tie-break by stable identity key
    const bankRes = retrieveHybridMatches({
      query: 'bank',
      candidates,
      embeddingIndex: index,
      queryEmbedding: queryP53,
    });
    const bankHits = bankRes.results.filter((r) => r.primarySurface === 'bank');
    expect(bankHits).toHaveLength(2);
    expect(bankHits.map((b) => b.itemId)).toEqual([
      'c-bank-finance',
      'c-bank-river',
    ]);

    // Stale contentDigest record omitted from dense without fake zero
    const staleCandidates = candidates.map((c) =>
      c.itemId === 'c-p53-lower'
        ? { ...c, contentDigest: 'f'.repeat(64) }
        : c,
    );
    const staleRes = retrieveHybridMatches({
      query: 'p53',
      candidates: staleCandidates,
      embeddingIndex: index,
      queryEmbedding: queryP53,
    });
    expect(staleRes.coverage.denseStaleCount).toBe(1);
    expect(
      staleRes.coverage.omittedDenseItems.some(
        (o) => o.itemId === 'c-p53-lower' && o.reason === 'stale-content-digest',
      ),
    ).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('adapts existing semantic-similarity entrypoints without percent-match copy, word-count broader inference, or unbounded O(n^2) scans, and keeps paid /api/embeddings/gemini retired', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const snap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 4,
      concepts: [
        {
          ...conceptFixture('c-short', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Cell Biology'],
        },
        {
          ...conceptFixture('c-long', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Cell Biology'],
        },
        {
          ...conceptFixture('c-related-already', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Cell Biology'],
        },
      ],
      expressions: [
        expressionFixture('e-short', 'c-short', 'cell division', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-long', 'c-long', 'mitotic cell division cycle', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-rel', 'c-related-already', 'cell division rate', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      relations: [
        {
          id: 'rel-existing',
          fromConceptId: 'c-short',
          toConceptId: 'c-related-already',
          kind: 'related',
          evidenceIds: [],
          status: 'active',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    };

    const index = new ScopedSemanticEmbeddingIndex();
    // Put retrieval-document vectors ONLY — symmetric clustering must NOT misuse them
    index.ingestValidatedRecords([
      await makeRecord({
        itemId: 'c-short',
        surface: 'cell division',
        weights: { 0: 1 },
        taskProfile: 'retrieval-document',
      }),
      await makeRecord({
        itemId: 'c-long',
        surface: 'mitotic cell division cycle',
        weights: { 0: 0.99, 1: 0.14106736 },
        taskProfile: 'retrieval-document',
      }),
    ]);

    const queryVec = await makeRecord({
      itemId: 'q-surface',
      kind: 'ephemeral-query',
      surface: 'mitotic cell division checkpoint pathway',
      weights: { 0: 0.99, 1: 0.14106736 },
      taskProfile: 'retrieval-query',
    });

    const matches = retrieveSemanticMatchesForSurface({
      surface: 'mitotic cell division checkpoint pathway',
      snapshot: snap,
      embeddingIndex: index,
      queryEmbedding: queryVec,
      topK: 5,
    });
    expect(matches.length).toBeGreaterThan(0);
    for (const m of matches) {
      expect(m.sourceKind).not.toBe('gemini-embedding-2-cosine' as string);
      expect(m.recommendedRelationType).toBe('related'); // no word-count 'broader' guess
      expect(m.explanation).not.toMatch(/%\s*match|%\s*similarity/i);
    }

    // Concept graph symmetric clustering excludes existing active relation and falls
    // back to lexical cleanly when index lacks sts-similarity vectors
    const report = retrieveLexiconSemanticClusterReport({
      snapshot: snap,
      embeddingIndex: index,
      maxCandidatePairs: 1, // bounded scan check
    });
    expect(report.densePairsEvaluated).toBe(0);
    expect(report.boundedScanTruncated).toBe(true);
    expect(report.omissionSummary).toMatch(/Bounded scan evaluated/i);

    const fullLexClusters = retrieveLexiconSemanticClusters({
      snapshot: snap,
      embeddingIndex: index,
      minSimilarity: 0.2,
    });
    expect(
      fullLexClusters.some(
        (c) =>
          (c.conceptAId === 'c-short' && c.conceptBId === 'c-related-already') ||
          (c.conceptAId === 'c-related-already' && c.conceptBId === 'c-short'),
      ),
    ).toBe(false);
    for (const cl of fullLexClusters) {
      expect(cl.sourceKind).toBe('lexical-trigram-advisory');
      expect(cl.explanation).not.toMatch(/%\s*similarity/i);
      expect(cl.suggestedAction).not.toBe('propose-broader-link' as string);
    }

    // Explicit wrong taskProfile passed as stsScope must throw fail-closed
    const retrievalDocScope = index.getPartitionScopes()[0]!;
    expect(() =>
      retrieveLexiconSemanticClusterReport({
        snapshot: snap,
        embeddingIndex: index,
        stsScope: retrievalDocScope,
      }),
    ).toThrow(SemanticEmbeddingContractError);

    // With genuine sts-similarity vectors, symmetric cosine works cleanly
    const stsA = await makeRecord({
      itemId: 'c-short',
      surface: 'cell division',
      weights: { 3: 1 },
      taskProfile: 'sts-similarity',
    });
    const stsB = await makeRecord({
      itemId: 'c-long',
      surface: 'mitotic cell division cycle',
      weights: { 3: 0.9, 4: 0.4358899 },
      taskProfile: 'sts-similarity',
    });
    index.ingestValidatedRecords([stsA, stsB]);
    const stsClusters = retrieveLexiconSemanticClusters({
      snapshot: snap,
      embeddingIndex: index,
    });
    const densePair = stsClusters.find(
      (c) => c.conceptAId === 'c-long' && c.conceptBId === 'c-short',
    );
    expect(densePair?.sourceKind).toBe('local-embeddinggemma2-sts');

    // Retired paid Gemini route & status stay fail-closed 410
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = 'test-caller-token';
    const embedRes = await geminiEmbedPost(
      new NextRequest('http://localhost:3000/api/embeddings/gemini', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': 'test-caller-token',
        },
        body: JSON.stringify({
          userConsented: true,
          items: [
            {
              itemId: 'x',
              surface: 'p53',
              language: 'shared',
              kind: 'candidate-group',
            },
          ],
        }),
      }),
    );
    expect(embedRes.status).toBe(410);
    expect((await embedRes.json()).errorCode).toBe('PAID_EMBEDDING_RETIRED');

    const statusRes = await aiStatusGet();
    const statusBody = await statusRes.json();
    expect(statusBody.embeddings.disabledByPolicy).toBe(true);
    expect(statusBody.embeddings.configured).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves per-surface language tags on bilingual mixed concepts and phrasebank entries with NFC-first folding', () => {
    const bilingualSnap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 9,
      concepts: [
        {
          ...conceptFixture('c-il6', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Immunology'],
        },
        {
          ...conceptFixture('c-igg', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Immunology'],
        },
        {
          ...conceptFixture('c-ig', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Immunology'],
        },
        {
          ...conceptFixture('c-ifng', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Immunology'],
        },
        {
          ...conceptFixture('c-ic50', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Pharmacology'],
        },
        {
          ...conceptFixture('c-insulin', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Endocrinology'],
        },
        {
          ...conceptFixture('c-tr-contrast', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Optics'],
        },
      ],
      expressions: [
        expressionFixture('e-il6-en', 'c-il6', 'IL-6', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-il6-tr', 'c-il6', 'İnterlökin-6', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-igg-en', 'c-igg', 'IgG', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-igg-tr', 'c-igg', 'İmmünoglobulin G', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ig-en', 'c-ig', 'Ig', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ig-tr', 'c-ig', 'İmmünoglobulin', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ifng-en', 'c-ifng', 'IFN-γ', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ifng-tr', 'c-ifng', 'İnterferon gama', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ic50-en', 'c-ic50', 'IC50', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ic50-tr', 'c-ic50', 'yarı maksimal inhibitör konsantrasyon', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-insulin-en', 'c-insulin', 'Insulin', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-insulin-tr', 'c-insulin', 'İnsülin', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-contrast-en', 'c-tr-contrast', 'Illumination', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-contrast-tr-ist', 'c-tr-contrast', 'İstanbul', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-contrast-tr-isik', 'c-tr-contrast', 'IŞIK', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const candidates = buildRetrievalCandidatesFromLibrarySnapshot(bilingualSnap);
    const il6Candidate = candidates.find((c) => c.itemId === 'c-il6')!;
    expect(il6Candidate.language).toBe('mixed');
    expect(il6Candidate.primarySurface).toBe('IL-6');
    expect(il6Candidate.primarySurfaceLanguage).toBe('en');
    expect(il6Candidate.aliases).toEqual(['İnterlökin-6']);
    expect(il6Candidate.aliasLanguages).toEqual(['tr']);

    const igCandidate = candidates.find((c) => c.itemId === 'c-ig')!;
    expect(igCandidate.language).toBe('mixed');
    expect(igCandidate.primarySurfaceLanguage).toBe('en-GB');
    expect(igCandidate.aliasLanguages).toEqual(['tr']);

    // Lowercase English biomarker queries achieve case-insensitive-scientific tier and lexicalScore 1.0
    const englishQueries: Array<readonly [string, string, string]> = [
      ['il-6', 'c-il6', 'IL-6'],
      ['igg', 'c-igg', 'IgG'],
      ['ig', 'c-ig', 'Ig'],
      ['ifn-γ', 'c-ifng', 'IFN-γ'],
      ['ic50', 'c-ic50', 'IC50'],
      ['insulin', 'c-insulin', 'Insulin'],
    ];

    for (const [query, expectedConceptId, expectedSurface] of englishQueries) {
      const res = retrieveHybridMatches({ query, candidates });
      const top = res.results[0];
      expect(top, `Expected match for query "${query}"`).toBeDefined();
      expect(top!.itemId).toBe(expectedConceptId);
      expect(top!.matchedSurface).toBe(expectedSurface);
      expect(top!.exactMatchTier).toBe('case-insensitive-scientific');
      expect(top!.exactCaseMatched).toBe(false);
      expect(top!.lexicalScore).toBe(1);
    }

    // Turkish surfaces on mixed concepts preserve dotted/dotless I contrast with zero false positives
    const istRes = retrieveHybridMatches({ query: 'istanbul', candidates });
    expect(istRes.results[0]!.itemId).toBe('c-tr-contrast');
    expect(istRes.results[0]!.matchedSurface).toBe('İstanbul');
    expect(istRes.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(istRes.results[0]!.lexicalScore).toBe(1);

    const wrongDotlessIst = retrieveHybridMatches({ query: 'ıstanbul', candidates });
    expect(wrongDotlessIst.results[0]?.exactMatchTier ?? 'none').not.toBe(
      'case-insensitive-scientific',
    );
    expect(wrongDotlessIst.results[0]?.lexicalScore ?? 0).toBeLessThan(1);

    const isikRes = retrieveHybridMatches({ query: 'ışık', candidates });
    expect(isikRes.results[0]!.itemId).toBe('c-tr-contrast');
    expect(isikRes.results[0]!.matchedSurface).toBe('IŞIK');
    expect(isikRes.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(isikRes.results[0]!.lexicalScore).toBe(1);

    const wrongDottedIsik = retrieveHybridMatches({ query: 'işik', candidates });
    expect(wrongDottedIsik.results[0]?.exactMatchTier ?? 'none').not.toBe(
      'case-insensitive-scientific',
    );
    expect(wrongDottedIsik.results[0]?.lexicalScore ?? 0).toBeLessThan(1);

    // Raw UTF-16 exact vs NFC canonical-equivalent contract for Turkish İnsülin
    const nfcExactRes = retrieveHybridMatches({ query: 'İnsülin', candidates });
    const nfdExactRes = retrieveHybridMatches({ query: 'I\u0307nsu\u0308lin', candidates });
    expect(nfcExactRes.results[0]!.exactMatchTier).toBe('exact-case-unicode');
    expect(nfcExactRes.results[0]!.exactCaseMatched).toBe(true);
    expect(nfdExactRes.results[0]!.itemId).toBe(nfcExactRes.results[0]!.itemId);
    expect(nfdExactRes.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(nfdExactRes.results[0]!.exactCaseMatched).toBe(false);
    expect(nfdExactRes.results[0]!.matchedSurface).toBe('İnsülin');
    expect(nfdExactRes.results[0]!.lexicalScore).toBe(1);

    const nfcLowerRes = retrieveHybridMatches({ query: 'insülin', candidates });
    const nfdLowerRes = retrieveHybridMatches({ query: 'insu\u0308lin', candidates });
    expect(nfcLowerRes.results[0]!.itemId).toBe('c-insulin');
    expect(nfcLowerRes.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(nfcLowerRes.results[0]!.lexicalScore).toBe(1);
    expect(nfdLowerRes.results[0]!.itemId).toBe(nfcLowerRes.results[0]!.itemId);
    expect(nfdLowerRes.results[0]!.exactMatchTier).toBe(nfcLowerRes.results[0]!.exactMatchTier);
    expect(nfdLowerRes.results[0]!.lexicalScore).toBe(nfcLowerRes.results[0]!.lexicalScore);

    // Phrasebank mixed-language candidate preserves per-surface language tags and sets
    const mixedPhrasebank: PhraseEditorialWorkspaceSnapshot = {
      schemaVersion: 1,
      workspaceRevision: 1,
      phrases: [
        {
          id: 'p-il6',
          revision: 1,
          kind: 'phrase',
          section: 'results',
          rhetoricalFunction: 'results-finding',
          register: 'formal-academic',
          grammaticalPattern: 'IL-6 levels increased',
          equivalenceKind: 'functional-equivalent',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'p-isil',
          revision: 1,
          kind: 'phrase',
          section: 'methods',
          rhetoricalFunction: 'methods-procedure',
          register: 'formal-academic',
          grammaticalPattern: 'ISIL etki',
          equivalenceKind: 'functional-equivalent',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      variants: [
        {
          id: 'v-en',
          phraseId: 'p-il6',
          revision: 1,
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          text: 'IL-6 levels increased',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'v-tr',
          phraseId: 'p-il6',
          revision: 1,
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          text: 'İnterlökin-6 düzeyleri arttı',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'v-isil-tr',
          phraseId: 'p-isil',
          revision: 1,
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          text: 'ISIL etki',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'v-isil-en',
          phraseId: 'p-isil',
          revision: 1,
          language: { kind: 'language', tag: 'en' },
          role: 'alternative',
          text: 'Thermal effect',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      rules: [],
      profiles: [],
      appliedBatchIds: [],
    };
    const pbCandidates = buildRetrievalCandidatesFromPhrasebank(mixedPhrasebank);
    expect(pbCandidates[0]!.language).toBe('mixed');
    expect(pbCandidates[0]!.primarySurfaceLanguage).toBe('en');
    expect(pbCandidates[0]!.primarySurfaceLanguages).toEqual(['en']);
    expect(pbCandidates[0]!.aliasLanguages).toEqual(['tr']);
    expect(pbCandidates[0]!.aliasLanguageSets).toEqual([['tr']]);
    const pbRes = retrieveHybridMatches({
      query: 'il-6 levels increased',
      candidates: pbCandidates,
    });
    expect(pbRes.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(pbRes.results[0]!.lexicalScore).toBe(1);

    // Filtered Phrasebank contextual candidates preserve per-surface provenance so 'ısıl' matches 'ISIL etki'
    const filteredBundle = buildFilteredPhrasebankCandidates(mixedPhrasebank);
    const isilFiltered = filteredBundle.phraseCandidates.find((c) => c.itemId === 'p-isil')!;
    expect(isilFiltered.language).toBe('mixed');
    expect(isilFiltered.primarySurfaceLanguage).toBe('tr');
    expect(isilFiltered.primarySurfaceLanguages).toEqual(['tr']);
    expect(isilFiltered.aliasLanguages).toEqual(['en']);
    expect(isilFiltered.aliasLanguageSets).toEqual([['en']]);

    const pbIsilReport = retrievePhrasebankContextualMatches({
      query: 'ısıl',
      workspace: mixedPhrasebank,
    });
    expect(pbIsilReport.phraseMatches.map((m) => m.phrase.id)).toContain('p-isil');
    expect(pbIsilReport.phraseMatches[0]!.hit.matchedSurface).toBe('ISIL etki');
    expect(pbIsilReport.phraseMatches[0]!.hit.exactMatchTier).toBe('case-insensitive-substring');

    // Dotted 'isil' does not falsely match 'ISIL etki' because per-surface provenance is ['tr']
    const pbWrongIsil = retrievePhrasebankContextualMatches({
      query: 'isil',
      workspace: mixedPhrasebank,
    });
    expect(
      pbWrongIsil.phraseMatches.some(
        (m) => m.phrase.id === 'p-isil' && m.hit.exactMatchTier !== 'none',
      ),
    ).toBe(false);

    // Graceful fallback when callers pass custom RetrievalCandidateRecord without per-surface metadata:
    // explicit symmetric ambiguity policy matches BOTH English ('IL-6' vs 'il-6') AND ASCII-only Turkish ('ISIL' vs 'ısıl')
    const customMixedCandidate = {
      recordKey: 'lexicon-concept:custom-mixed',
      resultIdentityKey: 'lexicon-concept:custom-mixed',
      itemId: 'custom-mixed',
      kind: 'lexicon-concept' as const,
      primarySurface: 'IL-6',
      aliases: ['IŞIK', 'ISIL', 'İstanbul'],
      language: 'mixed',
      domainContext: 'Immunology',
      definitionText: '',
      lifecycleStatus: 'active' as const,
      archived: false,
      protectedForm: false,
    };
    const fallbackEn = retrieveHybridMatches({
      query: 'il-6',
      candidates: [customMixedCandidate],
    });
    expect(fallbackEn.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(fallbackEn.results[0]!.lexicalScore).toBe(1);

    const fallbackTr = retrieveHybridMatches({
      query: 'ışık',
      candidates: [customMixedCandidate],
    });
    expect(fallbackTr.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(fallbackTr.results[0]!.lexicalScore).toBe(1);

    // ASCII-only Turkish surface 'ISIL' on bare 'mixed' candidate matches 'ısıl' symmetrically
    const fallbackAsciiTr = retrieveHybridMatches({
      query: 'ısıl',
      candidates: [customMixedCandidate],
    });
    expect(fallbackAsciiTr.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(fallbackAsciiTr.results[0]!.matchedSurface).toBe('ISIL');
    expect(fallbackAsciiTr.results[0]!.lexicalScore).toBe(1);

    // Turkish dotted/dotless mismatch still rejected on bare 'mixed' candidate
    const fallbackWrongIst = retrieveHybridMatches({
      query: 'ıstanbul',
      candidates: [customMixedCandidate],
    });
    expect(fallbackWrongIst.results[0]?.exactMatchTier ?? 'none').not.toBe(
      'case-insensitive-scientific',
    );
  });

  it('preserves multi-language surface provenance sets, original matchedSurface, alias alignment, and embedding digest parity', async () => {
    const nfdStored = 'I\u0307nsu\u0308lin';
    const snap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 10,
      concepts: [
        {
          ...conceptFixture('c-dual-surface', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Physics'],
        },
        {
          ...conceptFixture('c-nfd-surface', { createdAt: TS, updatedAt: TS }),
          subjectFields: ['Endocrinology'],
        },
      ],
      expressions: [
        expressionFixture('e-dual-en', 'c-dual-surface', 'ISIL', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-dual-tr', 'c-dual-surface', 'ISIL', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-dual-alias-tr', 'c-dual-surface', 'IŞIK', {
          role: 'alternative',
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-dual-alias-en', 'c-dual-surface', 'IL-6', {
          role: 'alternative',
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-nfd-tr', 'c-nfd-surface', nfdStored, {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    };

    const candidates = buildRetrievalCandidatesFromLibrarySnapshot(snap);
    const dualCand = candidates.find((c) => c.itemId === 'c-dual-surface')!;
    expect(dualCand.language).toBe('mixed');
    expect(dualCand.primarySurface).toBe('ISIL');
    expect(dualCand.primarySurfaceLanguage).toBe('mixed');
    expect(dualCand.primarySurfaceLanguages).toEqual(['en', 'tr']);
    expect(dualCand.aliases).toEqual(['IŞIK', 'IL-6']);
    expect(dualCand.aliasLanguages).toEqual(['tr', 'en']);
    expect(dualCand.aliasLanguageSets).toEqual([['tr'], ['en']]);

    // Same surface with ['en', 'tr'] provenance matches BOTH Turkish 'ısıl' and English 'isil'
    const dualTrQuery = retrieveHybridMatches({ query: 'ısıl', candidates: [dualCand] });
    expect(dualTrQuery.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(dualTrQuery.results[0]!.matchedSurface).toBe('ISIL');
    expect(dualTrQuery.results[0]!.lexicalScore).toBe(1);

    const dualEnQuery = retrieveHybridMatches({ query: 'isil', candidates: [dualCand] });
    expect(dualEnQuery.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(dualEnQuery.results[0]!.matchedSurface).toBe('ISIL');
    expect(dualEnQuery.results[0]!.lexicalScore).toBe(1);

    // Original unmutated NFD matchedSurface is preserved when queried with NFC
    const nfdCand = candidates.find((c) => c.itemId === 'c-nfd-surface')!;
    const nfcAgainstNfd = retrieveHybridMatches({ query: 'İnsülin', candidates: [nfdCand] });
    expect(nfcAgainstNfd.results[0]!.exactMatchTier).toBe('case-insensitive-scientific');
    expect(nfcAgainstNfd.results[0]!.exactCaseMatched).toBe(false);
    expect(nfcAgainstNfd.results[0]!.matchedSurface).toBe(nfdStored);
    expect(nfcAgainstNfd.results[0]!.matchedSurface).not.toBe('İnsülin');

    // Embedding digest parity: adding per-surface provenance fields must NOT alter v2 contentDigest
    const strippedCandidates = candidates.map(
      ({
        primarySurfaceLanguage: _psl,
        aliasLanguages: _al,
        primarySurfaceLanguages: _psls,
        aliasLanguageSets: _als,
        ...rest
      }) => rest,
    );
    const withProvenance = await buildStructuredEmbeddingInputsFromCandidates(candidates, {
      sourceKind: 'browser-cache',
      sourceGeneration: 1,
    });
    const withoutProvenance = await buildStructuredEmbeddingInputsFromCandidates(strippedCandidates, {
      sourceKind: 'browser-cache',
      sourceGeneration: 1,
    });
    expect(withProvenance.map((item) => item.contentDigest)).toEqual(
      withoutProvenance.map((item) => item.contentDigest),
    );
  });
});
