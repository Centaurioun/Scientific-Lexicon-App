import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DERIVED_SEMANTIC_DB_NAME,
  DERIVED_SEMANTIC_SCHEMA_VERSION,
  DERIVED_VECTOR_BYTE_LENGTH,
  InMemoryDerivedSemanticIndexStore,
  decodeAndValidateFloat32VectorBuffer,
  encodeFloat32VectorBuffer,
  formatDerivedStorageKey,
  serializeValidatedRecordToDerivedRow,
  validateUntrustedDerivedRow,
} from '@/adapters/storage/derived-semantic-index';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  buildRetrievalCandidatesFromPhrasebankRecord,
  buildStructuredEmbeddingInputsFromCandidates,
  retrieveHybridMatches,
} from '@/application/hybrid-retrieval';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import { retrieveLexiconSemanticClusterReport } from '@/application/semantic-similarity';
import { LocalModelInstallCard } from '@/components/LocalModelInstallCard';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import {
  createPhrasebankWorkspaceRecord,
  type PhrasebankWorkspaceRecord,
} from '@/domain/phrasebank-persistence';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import {
  LOCAL_EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  MAX_EMBEDDING_INPUT_RENDERED_CHARS,
  MAX_EMBEDDING_PRIMARY_SURFACE_CHARS,
  SemanticEmbeddingContractError,
  computeEmbeddingContentDigest,
  createLocalEmbeddingScopeKey,
  createLocalEmbeddingSpaceIdentity,
  formatEmbeddingRecordKey,
  formatEmbeddingScopeKey,
  formatEmbeddingSpaceKey,
  renderStructuredEmbeddingRuntimeInput,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { DiscoverInspector } from '@/features/extraction/DiscoverInspector';
import { ConceptGraphPanel } from '@/features/library/ConceptGraphPanel';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import type {
  LocalEmbeddingBatchResult,
  LocalEmbeddingInput,
  LocalEmbeddingTaskProfile,
  LocalModelInstallState,
  LocalModelRuntimeState,
} from '@/features/local-model/local-model-types';
import {
  DEFAULT_INDEX_BATCH_SIZE,
  SemanticIndexCoordinator,
} from '@/features/semantic-index/semantic-index-coordinator';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-03T13:00:00.000Z';
const REAL_FETCH = globalThis.fetch;

/**
 * Deterministic synthetic 768-dimensional L2-unit vector derived from text hash.
 * Unit-test fixture ONLY — mocked vectors never constitute scientific quality
 * or GPU/WASM performance evidence.
 */
function syntheticUnitVectorForText(seedText: string): number[] {
  const vec = new Array<number>(LOCAL_EMBEDDING_DIMENSION).fill(0);
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let d = 0; d < 16; d++) {
    const idx = Math.abs((h + d * 37) % LOCAL_EMBEDDING_DIMENSION);
    vec[idx] = ((d % 2 === 0 ? 1 : -1) * (1 + ((h >>> d) & 7))) / 8;
  }
  // Ensure semantic similarity cluster signal for specific synthetic terms
  const lower = seedText.toLowerCase();
  if (lower.includes('p53') || lower.includes('tp53')) {
    vec[0] = (vec[0] ?? 0) + 4.0;
    vec[1] = (vec[1] ?? 0) + 2.0;
  }
  if (lower.includes('mitochondri') || lower.includes('mitokondri')) {
    vec[2] = (vec[2] ?? 0) + 4.0;
    vec[3] = (vec[3] ?? 0) + 2.0;
  }
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i]! * vec[i]!;
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => v / norm);
}

function makeReadyInstallState(sourceGeneration = 1): LocalModelInstallState {
  return {
    status: 'files-installed',
    statusLabel: 'Files installed',
    manifestAdmitted: true,
    blockedReason: null,
    storageSupported: true,
    storageSupportReason: null,
    browserCacheSupported: true,
    browserCacheSupportReason: null,
    storageScopeNote: 'Origin-scoped synthetic cache',
    memoryBoundNote: 'Synthetic bound',
    crossTabCoordinationNote: 'Synthetic lock',
    quotaEstimate: {
      usageBytes: 0,
      quotaBytes: 1_000_000_000,
      availableBytes: 1_000_000_000,
      sufficient: true,
    },
    totalBytesRequired: 206_729_315,
    verifiedBytes: 206_729_315,
    downloadedBytes: 206_729_315,
    verifiedFiles: [],
    missingOrInvalidFiles: [],
    currentFilePath: null,
    lastVerifiedIso: TS,
    errorCode: null,
    errorMessage: null,
    installSourceKind: 'configured-local-dir',
    sourceLabel: 'Existing local model (synthetic)',
    sourceReadOnly: true,
    sourceGeneration,
    loopbackHostEnabled: true,
    activeDownloadTarget: null,
    managedDiskHasPartialOrInstalled: false,
    browserCacheHasPartialOrInstalled: false,
    inferenceImplemented: true,
  };
}

function makeRuntimeState(options?: {
  status?: LocalModelRuntimeState['status'];
  backend?: 'webgpu' | 'wasm' | 'none';
  sourceGeneration?: number;
}): LocalModelRuntimeState {
  const status = options?.status ?? 'ready';
  const backend = options?.backend ?? (status === 'ready' ? 'webgpu' : 'none');
  return {
    status,
    statusLabel: status === 'ready' ? `Inference ready (${backend.toUpperCase()})` : 'Not loaded',
    backend,
    backendReason: null,
    executionIsolation: 'main-thread-bounded-async',
    loadedSourceKind: status === 'ready' ? 'configured-local-dir' : 'none',
    loadedSourceGeneration: status === 'ready' ? (options?.sourceGeneration ?? 1) : null,
    diagnostic: null,
    errorCode: null,
    errorMessage: null,
  };
}

function makeMockEmbedder(options?: {
  backend?: 'webgpu' | 'wasm';
  getSourceGeneration?: () => number;
  failOnInputTextContains?: string;
  onBeforeBatch?: (
    batchIndex: number,
    inputs: readonly LocalEmbeddingInput[],
    taskProfile: LocalEmbeddingTaskProfile,
    signal?: AbortSignal,
  ) => Promise<void> | void;
}) {
  const calls: Array<{
    readonly taskProfile: LocalEmbeddingTaskProfile;
    readonly inputs: readonly LocalEmbeddingInput[];
  }> = [];

  const embedTextBatch = async (
    inputs: readonly LocalEmbeddingInput[],
    taskProfile: LocalEmbeddingTaskProfile,
    signal?: AbortSignal,
  ): Promise<LocalEmbeddingBatchResult> => {
    const batchIdx = calls.length;
    calls.push({ taskProfile, inputs: [...inputs] });
    if (options?.onBeforeBatch) {
      await options.onBeforeBatch(batchIdx, inputs, taskProfile, signal);
    }
    if (signal?.aborted) {
      const err = new Error('Embedding aborted');
      err.name = 'AbortError';
      throw err;
    }

    const texts = inputs.map((inp) =>
      typeof inp === 'string' ? inp : `${inp.title ?? ''}|${inp.text}`,
    );
    if (
      options?.failOnInputTextContains &&
      texts.some((t) => t.includes(options.failOnInputTextContains!))
    ) {
      throw new Error(`Injected inference failure for ${options.failOnInputTextContains}`);
    }

    const taskType =
      taskProfile === 'retrieval-query'
        ? 'RETRIEVAL_QUERY'
        : taskProfile === 'retrieval-document'
          ? 'RETRIEVAL_DOCUMENT'
          : taskProfile === 'sts-similarity'
            ? 'SEMANTIC_SIMILARITY'
            : 'CLUSTERING';

    return {
      vectors: texts.map((t) => syntheticUnitVectorForText(`${taskProfile}::${t}`)),
      metadata: {
        modelId: PINNED_EMBEDDING_MODEL_ID,
        repoId: PINNED_EMBEDDING_REPO_ID,
        revision: PINNED_EMBEDDING_REVISION,
        quantization: 'q4',
        modality: 'text-only',
        backend: options?.backend ?? 'webgpu',
        taskProfile,
        taskType,
        taskProfileVersion: 'embeddinggemma2-prompts-v1',
        dimension: PINNED_EMBEDDING_DIMENSION,
        normalization: 'l2-unit-v1',
        executionIsolation: 'main-thread-bounded-async',
        sourceKind: 'local-directory',
        sourceGeneration: options?.getSourceGeneration?.() ?? 1,
        durationMs: 1,
        tokenCounts: texts.map(() => 12),
        totalPaddedTokensProcessed: texts.length * 12,
      },
    };
  };

  return { embedTextBatch, calls };
}

function buildSyntheticLibrary(options: {
  conceptCount: number;
  generation?: string;
  revision?: number;
  includeArchived?: boolean;
  customFirstDefinition?: string;
  customFirstAlias?: string;
  includeOversizedConcept?: boolean;
}): LibrarySnapshot {
  const base = createEmptySnapshot(options.generation ?? 'gen-lex-1');
  const concepts: LibrarySnapshot['concepts'] = [];
  const expressions: LibrarySnapshot['expressions'] = [];

  for (let i = 0; i < options.conceptCount; i++) {
    const cid = `c-${String(i + 1).padStart(4, '0')}`;
    const eid = `e-${String(i + 1).padStart(4, '0')}`;
    const surface =
      i === 0
        ? 'p53'
        : i === 1
          ? 'P53'
          : i === 2
            ? 'CD4+'
            : i === 3
              ? 'CD4++'
              : i === 4
                ? 'mitochondrial membrane'
                : i === 5
                  ? 'mitokondriyal zar'
                  : `synthetic-term-${i + 1}`;
    const lang = i === 5 ? 'tr' : 'en';
    const defText =
      i === 0 && options.customFirstDefinition
        ? options.customFirstDefinition
        : `Synthetic definition for ${surface} in domain ${i % 3}.`;

    concepts.push(
      conceptFixture(cid, {
        revision: options.revision ?? 1,
        definitions: [
          {
            id: `def-${cid}`,
            text: defText,
            language: { kind: 'language', tag: lang },
            evidenceIds: [],
          },
        ],
        subjectFields: i % 2 === 0 ? ['molecular-biology'] : ['biochemistry'],
        labels:
          i === 0 && options.customFirstAlias
            ? [{ text: options.customFirstAlias, language: { kind: 'language', tag: 'en' } }]
            : [],
        createdAt: TS,
        updatedAt: TS,
      }),
    );

    expressions.push(
      expressionFixture(eid, cid, surface, {
        revision: options.revision ?? 1,
        language: { kind: 'language', tag: lang },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      }),
    );
  }

  if (options.includeArchived) {
    concepts.push(
      conceptFixture('c-archived', {
        revision: 1,
        lifecycleStatus: 'archived',
        definitions: [
          {
            id: 'def-c-archived',
            text: 'Archived synthetic concept',
            language: { kind: 'language', tag: 'en' },
            evidenceIds: [],
          },
        ],
        createdAt: TS,
        updatedAt: TS,
      }),
    );
    expressions.push(
      expressionFixture('e-archived', 'c-archived', 'archived surface', {
        revision: 1,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      }),
    );
  }

  if (options.includeOversizedConcept) {
    const hugeSurface = 'X'.repeat(MAX_EMBEDDING_PRIMARY_SURFACE_CHARS + 120);
    concepts.push(
      conceptFixture('c-oversized', {
        revision: 1,
        definitions: [
          {
            id: 'def-c-oversized',
            text: 'Oversized synthetic test concept',
            language: { kind: 'language', tag: 'en' },
            evidenceIds: [],
          },
        ],
        createdAt: TS,
        updatedAt: TS,
      }),
    );
    expressions.push(
      expressionFixture('e-oversized', 'c-oversized', hugeSurface, {
        revision: 1,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      }),
    );
  }

  return {
    ...base,
    libraryGeneration: options.generation ?? 'gen-lex-1',
    libraryRevision: options.revision ?? 1,
    concepts,
    expressions,
  };
}

async function buildSyntheticPhrasebankRecord(options: {
  entryCount: number;
  ruleCount: number;
  workspaceRevision?: number;
  workspaceGeneration?: string;
  firstRuleRationale?: string;
}): Promise<PhrasebankWorkspaceRecord> {
  const phrases: PhraseEditorialWorkspaceSnapshot['phrases'] = [];
  const variants: PhraseEditorialWorkspaceSnapshot['variants'] = [];
  const rules: PhraseEditorialWorkspaceSnapshot['rules'] = [];

  for (let i = 0; i < options.entryCount; i++) {
    const pid = `ph-${String(i + 1).padStart(3, '0')}`;
    phrases.push({
      id: pid,
      revision: 1,
      kind: 'phrase',
      rhetoricalFunction: 'methods-analysis',
      section: 'methods',
      register: 'formal-academic',
      grammaticalPattern: `evaluated using [method-${i + 1}]`,
      usageRestrictions: 'Methods prose only',
      equivalenceKind: 'functional-equivalent',
      equivalenceNote: `TR counterpart ${i + 1}`,
      relatedCanonicalConceptIds: [],
      archived: false,
      sourceMarker: 'user-authored',
      createdAt: TS,
      updatedAt: TS,
    });
    variants.push({
      id: `pv-${i + 1}-en`,
      phraseId: pid,
      revision: 1,
      text: `was evaluated using protocol ${i + 1}`,
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    });
    variants.push({
      id: `pv-${i + 1}-tr`,
      phraseId: pid,
      revision: 1,
      text: `protokol ${i + 1} kullanılarak değerlendirildi`,
      language: { kind: 'language', tag: 'tr' },
      role: 'alternative',
      createdAt: TS,
      updatedAt: TS,
    });
  }

  for (let r = 0; r < options.ruleCount; r++) {
    rules.push({
      id: `rule-${String(r + 1).padStart(3, '0')}`,
      revision: 1,
      kind: 'preferred-form',
      language: { kind: 'shared' },
      scopeSection: 'methods',
      literalTarget: r === 0 ? 'p53' : `sym-${r + 1}`,
      preferredReplacement: r === 0 ? 'p53 protein' : `sym-${r + 1} complex`,
      rationale:
        r === 0 && options.firstRuleRationale
          ? options.firstRuleRationale
          : `Preserve exact scientific symbol ${r + 1}.`,
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    });
  }

  const snapshot: PhraseEditorialWorkspaceSnapshot = {
    schemaVersion: 1,
    workspaceRevision: options.workspaceRevision ?? 1,
    phrases,
    variants,
    rules,
    profiles: [],
    appliedBatchIds: [],
  };

  return createPhrasebankWorkspaceRecord(
    snapshot,
    TS,
    options.workspaceGeneration ?? 'pb-gen-1',
  );
}

function buildSyntheticDiscoverGroups(count: number, runId = 'run-1'): readonly ReviewGroup[] {
  const occurrences = Array.from({ length: count }, (_, idx) => ({
    id: `occ-${runId}-${idx + 1}`,
    start: idx * 20,
    end: idx * 20 + 12,
    surface: idx === 0 ? 'p53' : idx === 1 ? 'mitochondrial membrane' : `discover-term-${idx + 1}`,
    state: 'new-candidate' as const,
    conceptIds: [] as string[],
    expressionIds: [] as string[],
    resolvedConceptId: null,
  }));
  return projectReviewGroups({
    scopeId: runId,
    occurrences,
  });
}

function assertCollectionAccountingInvariants(
  counts: {
    readonly eligible: number;
    readonly validReused: number;
    readonly newlyIndexed: number;
    readonly indexed: number;
    readonly pending: number;
    readonly running: number;
    readonly skipped: number;
    readonly failed: number;
    readonly cancelled: number;
  },
): void {
  expect(counts.indexed).toBe(counts.validReused + counts.newlyIndexed);
  expect(
    counts.indexed +
      counts.pending +
      counts.running +
      counts.skipped +
      counts.failed +
      counts.cancelled,
  ).toBe(counts.eligible);
}

afterEach(() => {
  globalThis.fetch = REAL_FETCH;
  vi.restoreAllMocks();
});

describe('FC-B06B: Persistent and incremental semantic index', () => {
  it('1. Canonical input serialization & digest v2 covers all effective inputs, preserves exact scientific forms, compacts secondary context, and flags oversized primary surfaces', async () => {
    // Order-insensitive canonical alias list -> identical digest
    const dAliases1 = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53', 'tumor protein p53'],
      domainContext: 'oncology',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'retrieval-document',
    });
    const dAliases2 = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['tumor protein p53', 'TP53', 'p53', 'TP53'],
      domainContext: 'oncology',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'retrieval-document',
    });
    expect(dAliases1).toBe(dAliases2);

    // Every effective input mutation changes the digest
    const dAliasChanged = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53', 'guardian of the genome'],
      domainContext: 'oncology',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'retrieval-document',
    });
    const dDomainChanged = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53', 'tumor protein p53'],
      domainContext: 'cell-cycle',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'retrieval-document',
    });
    const dDefChanged = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53', 'tumor protein p53'],
      domainContext: 'oncology',
      definitionText: 'Updated scientific definition.',
      taskProfile: 'retrieval-document',
    });
    const dLangChanged = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'tr',
      title: 'p53',
      aliases: ['TP53', 'tumor protein p53'],
      domainContext: 'oncology',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'retrieval-document',
    });
    const dTaskChanged = await computeEmbeddingContentDigest({
      kind: 'lexicon-concept',
      itemId: 'c-1',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53', 'tumor protein p53'],
      domainContext: 'oncology',
      definitionText: 'Tumor suppressor transcription factor.',
      taskProfile: 'sts-similarity',
    });

    expect(new Set([dAliases1, dAliasChanged, dDomainChanged, dDefChanged, dLangChanged, dTaskChanged]).size).toBe(6);

    // Preserves exact scientific forms (case, symbols, Turkish dotted/dotless İ/I/ı/i)
    const renderedScientific = renderStructuredEmbeddingRuntimeInput({
      kind: 'lexicon-concept',
      surface: 'CD4++ / p53 / İstanbul-ıslak',
      language: 'mixed',
      title: 'CD4++',
      aliases: ['P53', 'CD4+'],
      domainContext: 'immunology',
      definitionText: 'Distinct from CD4+ and P53.',
      taskProfile: 'retrieval-document',
    });
    expect(renderedScientific.skippedReason).toBeNull();
    expect(renderedScientific.text).toContain('CD4++ / p53 / İstanbul-ıslak');
    expect(renderedScientific.text).toContain('Aliases: CD4+, P53');

    // Deterministic compaction when secondary context exceeds MAX_EMBEDDING_INPUT_RENDERED_CHARS
    const longDef = 'Detailed pathway note '.repeat(260);
    const compacted = renderStructuredEmbeddingRuntimeInput({
      kind: 'lexicon-concept',
      surface: 'p53',
      language: 'en',
      title: 'p53',
      aliases: ['TP53'],
      domainContext: 'oncology',
      definitionText: longDef,
      taskProfile: 'retrieval-document',
    });
    expect(compacted.skippedReason).toBeNull();
    expect(compacted.compacted).toBe(true);
    expect(compacted.text.length).toBeLessThanOrEqual(MAX_EMBEDDING_INPUT_RENDERED_CHARS);
    expect(compacted.text.startsWith('p53')).toBe(true);

    // Oversized primary surface -> explicit skip reason, NEVER silently truncated
    const oversized = renderStructuredEmbeddingRuntimeInput({
      kind: 'lexicon-concept',
      surface: 'A'.repeat(MAX_EMBEDDING_PRIMARY_SURFACE_CHARS + 50),
      language: 'en',
      taskProfile: 'retrieval-document',
    });
    expect(oversized.skippedReason).toBe('oversized-primary-surface');
    expect(oversized.text).toBe('');
  });

  it('2. Full inventory > 120 without starvation, bounded batches, exact accounting, oversized skip, resource budget exhaustion, and synthetic 320-item stress observation', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Unexpected external network fetch during local semantic indexing!');
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const library = buildSyntheticLibrary({
      conceptCount: 135,
      includeArchived: true,
      includeOversizedConcept: true,
    });
    const phrasebank = await buildSyntheticPhrasebankRecord({
      entryCount: 12,
      ruleCount: 6,
    });
    const store = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch, calls } = makeMockEmbedder();

    const coordinator = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => library,
      readCanonicalPhrasebank: async () => phrasebank,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      yieldBetweenBatches: async () => undefined,
    });

    // Startup initialization MUST NOT run inference or auto-enable persistence
    const initState = await coordinator.initialize();
    expect(initState.persistenceEnabled).toBe(false);
    expect(initState.status).toBe('disabled');
    expect(calls).toHaveLength(0);

    // Explicit reconciliation inspects full eligible inventory without running inference
    const reconciledInit = await coordinator.reconcileWithCanonical();
    expect(calls).toHaveLength(0);
    expect(reconciledInit.collections.lexiconConcepts.eligible).toBe(136); // 135 + 1 oversized; archived excluded
    expect(reconciledInit.collections.lexiconExpressions.eligible).toBe(136);
    expect(reconciledInit.collections.phrasebankEntries.eligible).toBe(12);
    expect(reconciledInit.collections.phrasebankRules.eligible).toBe(6);

    // Explicitly opt-in persistence and build full durable index
    await coordinator.setPersistenceEnabled(true);
    const built = await coordinator.buildOrUpdateDurableIndex();

    // Every single batch strictly bounded <= DEFAULT_INDEX_BATCH_SIZE (<= 64 runtime max)
    expect(calls.length).toBeGreaterThan(15);
    for (const c of calls) {
      expect(c.taskProfile).toBe('retrieval-document');
      expect(c.inputs.length).toBeGreaterThan(0);
      expect(c.inputs.length).toBeLessThanOrEqual(DEFAULT_INDEX_BATCH_SIZE);
    }

    // All 135 normal concepts + 135 normal expressions + 12 Phrasebank entries + 6 rules indexed; 2 oversized skipped
    expect(built.collections.lexiconConcepts.indexed).toBe(135);
    expect(built.collections.lexiconConcepts.skipped).toBe(1);
    expect(built.collections.lexiconConcepts.skippedReasons['oversized-primary-surface']).toBe(1);
    expect(built.collections.lexiconExpressions.indexed).toBe(135);
    expect(built.collections.lexiconExpressions.skipped).toBe(1);
    expect(built.collections.phrasebankEntries.indexed).toBe(12);
    expect(built.collections.phrasebankRules.indexed).toBe(6);
    expect(built.status).toBe('partial'); // truthful partial because oversized items were skipped

    assertCollectionAccountingInvariants(built.collections.lexiconConcepts);
    assertCollectionAccountingInvariants(built.collections.lexiconExpressions);
    assertCollectionAccountingInvariants(built.collections.phrasebankEntries);
    assertCollectionAccountingInvariants(built.collections.phrasebankRules);
    assertCollectionAccountingInvariants(built.durableTotals);
    expect(built.durableTotals.eligible).toBe(290);
    expect(built.durableTotals.indexed).toBe(288);
    expect(built.durableTotals.skipped).toBe(2);

    // Resource budget exhaustion produces explicit skipped reason and partial status
    const tightBudgetStore = new InMemoryDerivedSemanticIndexStore();
    const tightMock = makeMockEmbedder();
    const tightCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => buildSyntheticLibrary({ conceptCount: 30 }),
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: tightMock.embedTextBatch,
      derivedStore: tightBudgetStore,
      maxTotalVectorsBudget: 25,
      yieldBetweenBatches: async () => undefined,
    });
    await tightCoord.initialize();
    const budgetState = await tightCoord.buildOrUpdateDurableIndex();
    expect(budgetState.status).toBe('partial');
    expect(budgetState.durableTotals.indexed).toBe(25);
    expect(budgetState.durableTotals.skipped).toBe(35);
    expect(budgetState.durableTotals.skippedReasons['resource-budget-exhausted']).toBe(35);
    assertCollectionAccountingInvariants(budgetState.durableTotals);

    // Focused synthetic inventory stress observation (320 durable items, mocked vectors — NOT a GPU benchmark)
    const stressLibrary = buildSyntheticLibrary({ conceptCount: 150 });
    const stressPb = await buildSyntheticPhrasebankRecord({ entryCount: 14, ruleCount: 6 });
    const stressStore = new InMemoryDerivedSemanticIndexStore();
    const stressMock = makeMockEmbedder();
    const stressCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => stressLibrary,
      readCanonicalPhrasebank: async () => stressPb,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: stressMock.embedTextBatch,
      derivedStore: stressStore,
      yieldBetweenBatches: async () => undefined,
    });
    await stressCoord.initialize();
    await stressCoord.setPersistenceEnabled(true);
    const stressState = await stressCoord.buildOrUpdateDurableIndex();
    expect(stressState.durableTotals.eligible).toBe(320);
    expect(stressState.durableTotals.indexed).toBe(320);
    expect(stressState.status).toBe('ready');
    expect(stressMock.calls.every((c) => c.inputs.length <= DEFAULT_INDEX_BATCH_SIZE)).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
    coordinator.dispose();
    tightCoord.dispose();
    stressCoord.dispose();
  });

  it('3. Incremental edit recomputes ONLY changed items and fresh reload reuses 100% of persisted vectors with ZERO inference', async () => {
    let currentLibrary = buildSyntheticLibrary({ conceptCount: 24, revision: 1 });
    let currentPhrasebank = await buildSyntheticPhrasebankRecord({
      entryCount: 4,
      ruleCount: 2,
      workspaceRevision: 1,
    });

    const sharedStore = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch, calls } = makeMockEmbedder();

    const coord1 = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => currentLibrary,
      readCanonicalPhrasebank: async () => currentPhrasebank,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: sharedStore,
      yieldBetweenBatches: async () => undefined,
    });

    await coord1.initialize();
    await coord1.setPersistenceEnabled(true);
    const firstBuild = await coord1.buildOrUpdateDurableIndex();
    expect(firstBuild.durableTotals.eligible).toBe(54); // 24 concepts + 24 exprs + 4 pb entries + 2 rules
    expect(firstBuild.durableTotals.newlyIndexed).toBe(54);
    expect(firstBuild.durableTotals.validReused).toBe(0);

    // (a) Add a concept-only alias label on c-0001 and bump libraryRevision 1 -> 2 (same libraryGeneration)
    //     Only c-0001 changes effective input -> EXACTLY 1 item recomputed, 53 reused!
    calls.length = 0;
    currentLibrary = buildSyntheticLibrary({
      conceptCount: 24,
      revision: 2,
      customFirstAlias: 'TP53 tumor protein',
    });
    await coord1.handleCanonicalSourceChanged();
    const afterAliasEdit = await coord1.buildOrUpdateDurableIndex();
    expect(afterAliasEdit.status).toBe('ready');
    expect(afterAliasEdit.durableTotals.eligible).toBe(54);
    expect(afterAliasEdit.durableTotals.validReused).toBe(53);
    expect(afterAliasEdit.durableTotals.newlyIndexed).toBe(1);
    expect(calls.reduce((acc, c) => acc + c.inputs.length, 0)).toBe(1);

    // (b) Edit concept c-0001 definition and bump libraryRevision 2 -> 3 (same libraryGeneration)
    //     Concept c-0001 and its child expression e-0001 both inherit definition context -> 2 recomputed, 52 reused!
    calls.length = 0;
    currentLibrary = buildSyntheticLibrary({
      conceptCount: 24,
      revision: 3,
      customFirstAlias: 'TP53 tumor protein',
      customFirstDefinition: 'Updated definition for p53 tumor suppressor.',
    });

    await coord1.handleCanonicalSourceChanged();
    const afterEdit = await coord1.buildOrUpdateDurableIndex();
    expect(afterEdit.status).toBe('ready');
    expect(afterEdit.durableTotals.eligible).toBe(54);
    expect(afterEdit.durableTotals.validReused).toBe(52);
    expect(afterEdit.durableTotals.newlyIndexed).toBe(2);
    const totalEmbeddedOnEdit = calls.reduce((acc, c) => acc + c.inputs.length, 0);
    expect(totalEmbeddedOnEdit).toBe(2);

    coord1.dispose();

    // Simulate full page reload with runtime UNLOADED (zero inference possible!)
    const reloadCalls: LocalEmbeddingInput[] = [];
    const coord2 = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => currentLibrary,
      readCanonicalPhrasebank: async () => currentPhrasebank,
      getRuntimeState: () => makeRuntimeState({ status: 'unloaded', backend: 'none' }),
      getInstallState: () => makeReadyInstallState(99), // Different sourceGeneration after reload!
      embedTextBatch: async (inputs) => {
        reloadCalls.push(...inputs);
        throw new Error('Reload MUST NOT call embedTextBatch!');
      },
      derivedStore: sharedStore,
      yieldBetweenBatches: async () => undefined,
    });

    const reloaded = await coord2.initialize();
    expect(reloadCalls).toHaveLength(0);
    expect(reloaded.persistenceEnabled).toBe(true);
    expect(reloaded.status).toBe('ready');
    expect(reloaded.durableTotals.eligible).toBe(54);
    expect(reloaded.durableTotals.validReused).toBe(54);
    expect(reloaded.durableTotals.newlyIndexed).toBe(0);
    expect(reloaded.activeDocumentScope).not.toBeNull();

    // Rehydrated vectors are immediately usable by FC-B06A retrieveHybridMatches
    const candidates = [
      ...buildRetrievalCandidatesFromLibrarySnapshot(currentLibrary, { mode: 'concept' }),
      ...buildRetrievalCandidatesFromLibrarySnapshot(currentLibrary, { mode: 'expression' }),
      ...buildRetrievalCandidatesFromPhrasebankRecord(currentPhrasebank),
    ];
    const queryScope = createLocalEmbeddingScopeKey({
      space: reloaded.activeDocumentScope!.space,
      taskProfile: 'retrieval-query',
    });
    const ephemeralQuery: ValidatedEmbeddingRecord = {
      recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-reload'),
      itemId: 'q-reload',
      kind: 'ephemeral-query',
      surface: 'p53',
      language: 'en',
      title: null,
      contentDigest: 'a'.repeat(64),
      scope: queryScope,
      vector: Float32Array.from(syntheticUnitVectorForText('retrieval-query::|p53')),
      freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
      computedAtIso: TS,
    };

    const report = retrieveHybridMatches({
      query: 'p53',
      candidates,
      embeddingIndex: coord2.getIndex(),
      documentScope: reloaded.activeDocumentScope!,
      queryEmbedding: ephemeralQuery,
    });
    expect(report.mode).toBe('hybrid-rrf');
    expect(report.coverage.denseIndexedCount).toBe(54);
    expect(report.results[0]!.primarySurface).toBe('p53');
    expect(report.results[0]!.exactMatchTier).toBe('exact-case-unicode');

    coord2.dispose();
  });

  it('4. Derived store enforces 3,072-byte Float32 payloads, stores zero raw text/queries/candidates, rejects corrupt & cross-space rows, and degrades cleanly on quota/unsupported storage', async () => {
    const library = buildSyntheticLibrary({ conceptCount: 6 });
    const store = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch } = makeMockEmbedder({ backend: 'webgpu' });

    const coord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => library,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      yieldBetweenBatches: async () => undefined,
    });

    await coord.initialize();
    await coord.setPersistenceEnabled(true);
    await coord.buildOrUpdateDurableIndex();

    // Inspect exact disk payloads: exact 3,072-byte Float32 ArrayBuffer & ZERO text/definitions/manuscripts
    const rawRows = store.inspectRawRowsForTest();
    expect(rawRows.size).toBe(12); // 6 concepts + 6 expressions
    for (const raw of rawRows.values()) {
      const row = raw as Record<string, unknown>;
      expect(row.schemaVersion).toBe(DERIVED_SEMANTIC_SCHEMA_VERSION);
      expect(row.inputSerializationVersion).toBe(LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION);
      expect(row.vectorBuffer).toBeInstanceOf(ArrayBuffer);
      expect((row.vectorBuffer as ArrayBuffer).byteLength).toBe(DERIVED_VECTOR_BYTE_LENGTH);
      expect(row.vectorBuffer instanceof Array).toBe(false);
      // Verify no raw surfaces, definitions, labels, or manuscript text are stored on disk
      expect('surface' in row).toBe(false);
      expect('definitionText' in row).toBe(false);
      expect('title' in row).toBe(false);
      expect('text' in row).toBe(false);
      const serializedJson = JSON.stringify({ ...row, vectorBuffer: undefined });
      expect(serializedJson).not.toContain('Synthetic definition');
      expect(serializedJson).not.toContain('mitochondrial membrane');
    }

    // Encode/decode Float32 round-trip fidelity
    const unitVec = Float32Array.from(syntheticUnitVectorForText('roundtrip'));
    const encoded = encodeFloat32VectorBuffer(unitVec);
    expect(encoded.byteLength).toBe(DERIVED_VECTOR_BYTE_LENGTH);
    const decoded = decodeAndValidateFloat32VectorBuffer(encoded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.vector.length).toBe(LOCAL_EMBEDDING_DIMENSION);
    }

    // Persistence boundary rejects candidate-group and ephemeral-query even on direct malicious call
    const docScope = createLocalEmbeddingScopeKey({
      space: createLocalEmbeddingSpaceIdentity({ backend: 'webgpu' }),
      taskProfile: 'retrieval-document',
    });
    const badCandidateRecord: ValidatedEmbeddingRecord = {
      recordKey: formatEmbeddingRecordKey('candidate-group', 'grp-1'),
      itemId: 'grp-1',
      kind: 'candidate-group',
      surface: 'secret manuscript phrase',
      language: 'en',
      title: null,
      contentDigest: 'b'.repeat(64),
      scope: docScope,
      vector: unitVec,
      freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
      computedAtIso: TS,
    };
    expect(() => serializeValidatedRecordToDerivedRow(badCandidateRecord)).toThrow(
      SemanticEmbeddingContractError,
    );
    await expect(store.putValidatedRecords([badCandidateRecord], 1)).rejects.toThrow(
      SemanticEmbeddingContractError,
    );

    // Inject corrupted rows (wrong byte length, NaN/zero vector, legacy Gemini shape, cross-backend wasm row)
    store.injectRawRowForTest('corrupt-short-buf', {
      storageKey: 'corrupt-short-buf',
      schemaVersion: 1,
      vectorBuffer: new ArrayBuffer(16),
    });
    store.injectRawRowForTest('corrupt-legacy-gemini', {
      storageKey: 'corrupt-legacy-gemini',
      model: 'gemini-embedding-2',
      values: new Array(768).fill(0.1),
    });
    // Valid WASM row (cross-backend) MUST NOT mix into active WebGPU space
    const wasmScope = createLocalEmbeddingScopeKey({
      space: createLocalEmbeddingSpaceIdentity({ backend: 'wasm' }),
      taskProfile: 'retrieval-document',
    });
    const firstValidRow = Array.from(rawRows.values())[0] as Record<string, unknown>;
    const wasmScopeKey = formatEmbeddingScopeKey(wasmScope);
    const wasmRow = {
      ...firstValidRow,
      storageKey: formatDerivedStorageKey(
        wasmScopeKey,
        firstValidRow.recordKey as string,
      ),
      scope: wasmScope,
      scopeKey: wasmScopeKey,
      spaceKey: formatEmbeddingSpaceKey(wasmScope.space),
      vectorBuffer: encoded.slice(0),
    };
    expect(validateUntrustedDerivedRow(wasmRow).ok).toBe(true);
    store.injectRawRowForTest(wasmRow.storageKey, wasmRow);

    const reconciled = await coord.reconcileWithCanonical();
    expect(reconciled.corruptedRowsQuarantined).toBeGreaterThanOrEqual(2);
    expect(reconciled.durableTotals.validReused).toBe(12); // Only the 12 matching WebGPU rows, NOT the WASM row

    // QuotaExceededError degrades cleanly without losing canonical data
    const quotaStore = new InMemoryDerivedSemanticIndexStore();
    const quotaCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => library,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: quotaStore,
      yieldBetweenBatches: async () => undefined,
    });
    await quotaCoord.initialize();
    await quotaCoord.setPersistenceEnabled(true);
    quotaStore.injectQuotaFailureOnNextWrite(true);
    const quotaState = await quotaCoord.buildOrUpdateDurableIndex();
    expect(quotaState.errorCode).toBe('QUOTA_EXCEEDED');
    expect(library.concepts).toHaveLength(6); // Canonical data completely untouched

    // Unsupported IndexedDB degrades cleanly to RAM/lexical without throwing
    const unsupportedStore = new InMemoryDerivedSemanticIndexStore({ supported: false });
    const unsupportedCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => library,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: unsupportedStore,
      yieldBetweenBatches: async () => undefined,
    });
    const unsupInit = await unsupportedCoord.initialize();
    expect(unsupInit.storageSupported).toBe(false);
    expect(unsupInit.persistenceEnabled).toBe(false);
    const unsupEnable = await unsupportedCoord.setPersistenceEnabled(true);
    expect(unsupEnable.errorCode).toBe('STORAGE_UNSUPPORTED');
    // Separate DB name constant check (never touches canonical termforge-library-v1)
    expect(DEFAULT_DERIVED_SEMANTIC_DB_NAME).toBe('termforge-derived-semantic-index-v1');

    coord.dispose();
    quotaCoord.dispose();
    unsupportedCoord.dispose();
  });

  it('5. Canonical lifecycle invalidation: read failure fails closed, delete/archive/merge physically purges both partitions, reset/restore same IDs & Phrasebank same-revision new-generation invalidate cleanly, and epoch/cancel/retry/stale-sourceGeneration work safely', async () => {
    let failCanonicalRead = false;
    let currentLibrary = buildSyntheticLibrary({
      conceptCount: 10,
      generation: 'lex-gen-A',
      revision: 1,
    });
    let currentPhrasebank: PhrasebankWorkspaceRecord | null =
      await buildSyntheticPhrasebankRecord({
        entryCount: 3,
        ruleCount: 2,
        workspaceGeneration: 'pb-gen-A',
        workspaceRevision: 2,
      });
    let sourceGen = 1;

    const store = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch } = makeMockEmbedder({
      getSourceGeneration: () => sourceGen,
    });

    const coord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => {
        if (failCanonicalRead) throw new Error('Simulated canonical IndexedDB read failure');
        return currentLibrary;
      },
      readCanonicalPhrasebank: async () => currentPhrasebank,
      getRuntimeState: () =>
        makeRuntimeState({ status: 'ready', backend: 'webgpu', sourceGeneration: sourceGen }),
      getInstallState: () => makeReadyInstallState(sourceGen),
      embedTextBatch,
      derivedStore: store,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });

    await coord.initialize();
    await coord.setPersistenceEnabled(true);
    await coord.buildOrUpdateDurableIndex();
    await coord.buildBoundedStsVectorsForConcepts({ maxConcepts: 10 });
    expect(store.inspectRawRowsForTest().size).toBe(35); // 20 lex + 5 pb + 10 sts

    // (a) Canonical read failure fails closed: does NOT treat error as empty library and does NOT expose stale vectors
    failCanonicalRead = true;
    const readFailState = await coord.reconcileWithCanonical();
    expect(readFailState.status).toBe('error');
    expect(readFailState.errorCode).toBe('CANONICAL_READ_FAILED');
    expect(readFailState.lastReconciledIso).toBeNull();
    expect(readFailState.lastLibraryRevision).toBeNull();
    expect(coord.getIndex().size()).toBe(0); // Stale vectors revoked from RAM
    expect(store.inspectRawRowsForTest().size).toBe(35); // Disk rows NOT mistakenly wiped as "empty library"
    failCanonicalRead = false;

    // Recover after transient canonical read error
    const recovered = await coord.reconcileWithCanonical();
    expect(recovered.status).toBe('ready');
    expect(recovered.durableTotals.validReused).toBe(25);

    // (b) Delete/archive/merge removes orphaned rows from BOTH retrieval-document AND sts-similarity partitions on disk
    currentLibrary = {
      ...currentLibrary,
      libraryRevision: 2,
      concepts: currentLibrary.concepts.filter((c) => c.id !== 'c-0001' && c.id !== 'c-0002'),
      expressions: currentLibrary.expressions.filter(
        (e) => e.conceptId !== 'c-0001' && e.conceptId !== 'c-0002',
      ),
    };
    const afterDelete = await coord.reconcileWithCanonical();
    expect(afterDelete.durableTotals.eligible).toBe(21); // 8 concepts + 8 exprs + 5 pb
    const remainingKeys = Array.from(store.inspectRawRowsForTest().keys());
    expect(remainingKeys.some((k) => k.includes('c-0001') || k.includes('c-0002'))).toBe(false);
    expect(remainingKeys.some((k) => k.includes('e-0001') || k.includes('e-0002'))).toBe(false);

    // (c) Lexicon reset/restore with IDENTICAL IDs and IDENTICAL revision (2) but NEW libraryGeneration invalidates all old Lexicon rows
    currentLibrary = buildSyntheticLibrary({
      conceptCount: 8,
      generation: 'lex-gen-B-restored',
      revision: 2,
    });
    const afterLexRestore = await coord.reconcileWithCanonical();
    expect(afterLexRestore.collections.lexiconConcepts.validReused).toBe(0);
    expect(afterLexRestore.collections.lexiconExpressions.validReused).toBe(0);
    // Phrasebank (same generation) still reused!
    expect(afterLexRestore.collections.phrasebankEntries.validReused).toBe(3);
    expect(afterLexRestore.collections.phrasebankRules.validReused).toBe(2);

    // (d) Phrasebank reset/restore with IDENTICAL workspaceRevision (2) and IDENTICAL IDs but NEW workspaceGeneration invalidates old Phrasebank rows
    currentPhrasebank = await buildSyntheticPhrasebankRecord({
      entryCount: 3,
      ruleCount: 2,
      workspaceGeneration: 'pb-gen-B-restored',
      workspaceRevision: 2,
    });
    const afterPbRestore = await coord.reconcileWithCanonical();
    expect(afterPbRestore.collections.phrasebankEntries.validReused).toBe(0);
    expect(afterPbRestore.collections.phrasebankRules.validReused).toBe(0);
    expect(store.inspectRawRowsForTest().size).toBe(0); // All old generation rows physically deleted!

    coord.dispose();

    // (e) Cancellation mid-job + retryFailedOrMissing retries ONLY remaining/failed items + concurrent clear epoch conflict
    let clearMidJob = false;
    let cancelAfterBatch = -1;
    let failSpecificOnce = true;

    const raceStore = new InMemoryDerivedSemanticIndexStore();
    let coordRace: SemanticIndexCoordinator;
    const raceMock = makeMockEmbedder({
      onBeforeBatch: async (batchIdx) => {
        if (clearMidJob && batchIdx === 1) {
          await coordRace.clearDerivedIndex(true);
        }
        if (cancelAfterBatch === batchIdx) {
          coordRace.cancelActiveJob();
        }
        if (failSpecificOnce && batchIdx === 1) {
          failSpecificOnce = false;
          throw new Error('Transient batch 1 inference error');
        }
      },
    });

    const raceLib = buildSyntheticLibrary({ conceptCount: 12 });
    coordRace = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => raceLib,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: raceMock.embedTextBatch,
      derivedStore: raceStore,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });

    await coordRace.initialize();
    await coordRace.setPersistenceEnabled(true);

    // Run 1: batch 1 fails transiently -> partial with failed items; retryFailedOrMissing retries ONLY missing/failed
    const partialWithFail = await coordRace.buildOrUpdateDurableIndex();
    expect(partialWithFail.durableTotals.failed).toBe(4);
    expect(partialWithFail.durableTotals.indexed).toBe(20);
    assertCollectionAccountingInvariants(partialWithFail.durableTotals);

    const callsBeforeRetry = raceMock.calls.length;
    const afterRetry = await coordRace.buildOrUpdateDurableIndex({ retryFailedOnly: true });
    expect(afterRetry.status).toBe('ready');
    expect(afterRetry.durableTotals.failed).toBe(0);
    expect(afterRetry.durableTotals.indexed).toBe(24);
    const retriedItems = raceMock.calls
      .slice(callsBeforeRetry)
      .reduce((acc, c) => acc + c.inputs.length, 0);
    expect(retriedItems).toBe(4); // Retried ONLY the 4 failed items!

    // Run 2: clear mid-job -> cacheEpoch increments, in-flight job aborted/discarded, ZERO resurrected rows on disk
    const clearedInventory = await coordRace.clearDerivedIndex(true);
    expect(clearedInventory.lastReconciledIso).toBeNull();
    expect(clearedInventory.lastLibraryRevision).toBeNull();
    raceMock.calls.length = 0;
    clearMidJob = true;
    await coordRace.buildOrUpdateDurableIndex();
    clearMidJob = false;
    expect(raceStore.inspectRawRowsForTest().size).toBe(0);

    // Run 3: mid-job cancellation leaves running === 0 and explicit cancelled count
    raceMock.calls.length = 0;
    cancelAfterBatch = 1;
    const afterCancel = await coordRace.buildOrUpdateDurableIndex();
    cancelAfterBatch = -1;
    expect(afterCancel.durableTotals.running).toBe(0);
    expect(afterCancel.durableTotals.cancelled).toBeGreaterThan(0);
    assertCollectionAccountingInvariants(afterCancel.durableTotals);

    // Run 4: stale sourceGeneration mid-job discards stale batch without publishing
    let dynamicSourceGen = 1;
    const staleStore = new InMemoryDerivedSemanticIndexStore();
    const staleMock = makeMockEmbedder({
      getSourceGeneration: () => dynamicSourceGen,
      onBeforeBatch: async (batchIdx) => {
        if (batchIdx === 0) {
          // Runtime model source swaps while batch 0 is running
          dynamicSourceGen = 2;
        }
      },
    });
    const staleCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => buildSyntheticLibrary({ conceptCount: 6 }),
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () =>
        makeRuntimeState({
          status: 'ready',
          backend: 'webgpu',
          sourceGeneration: dynamicSourceGen,
        }),
      getInstallState: () => makeReadyInstallState(dynamicSourceGen),
      embedTextBatch: staleMock.embedTextBatch,
      derivedStore: staleStore,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });
    await staleCoord.initialize();
    await staleCoord.setPersistenceEnabled(true);
    const staleResult = await staleCoord.buildOrUpdateDurableIndex();
    expect(staleResult.durableTotals.indexed).toBe(0);
    expect(staleStore.inspectRawRowsForTest().size).toBe(0);

    coordRace.dispose();
    staleCoord.dispose();
  });

  it('6. RAM-only Discover groups, ephemeral query non-persistence, isolated bounded STS partition, and real React consumer wiring (LocalModelInstallCard, DiscoverInspector, ConceptGraphPanel)', async () => {
    const library = buildSyntheticLibrary({ conceptCount: 14 });
    const store = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch } = makeMockEmbedder();

    const coord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => library,
      readCanonicalPhrasebank: async () => null,
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      yieldBetweenBatches: async () => undefined,
    });

    await coord.initialize();
    await coord.setPersistenceEnabled(true);
    await coord.buildOrUpdateDurableIndex();

    // (a) Full Discover run (> 64 groups) indexed in RAM ONLY, never persisted to disk
    const discoverGroups = buildSyntheticDiscoverGroups(72, 'run-discover-A');
    const sessionCtx = {
      sessionRunId: 'run-discover-A',
      sessionEpoch: 1,
      sessionDocumentId: 'doc-A',
      sessionPolicyIdentity: 'policy-en-default',
      language: 'en' as const,
    };
    const afterDiscover = await coord.indexDiscoverSessionGroups(discoverGroups, sessionCtx);
    expect(afterDiscover.collections.discoverGroups.eligible).toBe(72);
    expect(afterDiscover.collections.discoverGroups.indexed).toBe(72);
    assertCollectionAccountingInvariants(afterDiscover.collections.discoverGroups);

    // Zero candidate-group rows in derived disk store
    for (const key of store.inspectRawRowsForTest().keys()) {
      expect(key).not.toContain('candidate-group');
    }

    // (b) Ephemeral query vector never enters index or disk store
    const beforeTotalIndexRecords = coord.getIndex().size();
    const queryRec = await coord.embedEphemeralQuery('p53', 'en');
    expect(queryRec.kind).toBe('ephemeral-query');
    expect(queryRec.scope.taskProfile).toBe('retrieval-query');
    expect(coord.getIndex().size()).toBe(beforeTotalIndexRecords);
    for (const key of store.inspectRawRowsForTest().keys()) {
      expect(key).not.toContain('ephemeral-query');
    }

    // (c) Bounded STS partition strictly separate from retrieval-document
    const afterSts = await coord.buildBoundedStsVectorsForConcepts({ maxConcepts: 6 });
    expect(afterSts.stsSummary.scopedConceptCount).toBe(6);
    expect(afterSts.stsSummary.indexedCount).toBe(6);
    expect(afterSts.stsSummary.scope?.taskProfile).toBe('sts-similarity');
    expect(afterSts.activeDocumentScope?.taskProfile).toBe('retrieval-document');

    const clusterReport = retrieveLexiconSemanticClusterReport({
      snapshot: library,
      embeddingIndex: coord.getIndex(),
      stsScope: afterSts.stsSummary.scope!,
    });
    expect(clusterReport.densePairsEvaluated).toBeGreaterThan(0);
    expect(clusterReport.missingStsVectorConceptIds).toHaveLength(8); // 14 active - 6 STS indexed = 8 missing

    // (d) Real React consumer wiring via SemanticIndexProvider (LocalModelInstallCard + DiscoverInspector + ConceptGraphPanel)
    const cardHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(
        LocalModelProvider,
        null,
        React.createElement(
          DocumentContextProvider,
          null,
          React.createElement(SemanticIndexProvider, {
            coordinator: coord,
            children: React.createElement(LocalModelInstallCard),
          }),
        ),
      )),
    );
    expect(cardHtml).toContain('data-testid="semantic-index-panel"');
    expect(cardHtml).toContain('data-testid="semantic-index-status-badge"');
    expect(cardHtml).toContain('28/28 eligible records indexed');
    expect(cardHtml).toContain('data-testid="semantic-index-persist-checkbox"');
    expect(cardHtml).toContain('data-testid="semantic-index-coverage"');
    expect(cardHtml).toContain('data-testid="semantic-index-build-btn"');
    expect(cardHtml).toContain('data-testid="semantic-index-clear-btn"');
    expect(cardHtml).toContain('14/14'); // Lexicon concepts coverage
    expect(cardHtml).toContain('72/72'); // Discover RAM-only coverage

    const selectedGroup = discoverGroups[0]!;
    const inspectorHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(DiscoverInspector, {
        selectedGroup,
        selectedOccurrence: selectedGroup.occurrences[0]!,
        selectedRanked: null,
        sourceText: 'p53 regulates apoptosis in this synthetic paragraph.',
        sourceLanguage: 'en',
        snapshot: library,
        cartItems: [],
        rejectedOccurrenceIds: new Set<string>(),
        embeddingIndex: coord.getIndex(),
        indexVersion: coord.getState().indexVersion,
        activeDocumentScope: coord.getState().activeDocumentScope,
        runtimeReady: true,
        onEmbedFocusedQuery: (q, lang, sig) => coord.embedEphemeralQuery(q, lang, sig),
        onSelectOccurrence: () => undefined,
        onCreateConcept: () => undefined,
        onLinkToExistingConcept: () => undefined,
        onStageCandidate: () => undefined,
        onRejectOccurrence: () => undefined,
      })),
    );
    expect(inspectorHtml).toContain('data-testid="inspector-run-hybrid-btn"');
    expect(inspectorHtml).toContain('data-testid="inspector-semantic-coverage"');
    expect(inspectorHtml).toContain('RRF');

    const graphHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider, null, React.createElement(ConceptGraphPanel, {
        snapshot: library,
        selectedConceptId: 'c-0001',
        onSelectConcept: () => undefined,
        onPropose: async () => undefined,
        embeddingIndex: coord.getIndex(),
        indexVersion: coord.getState().indexVersion,
        stsScope: coord.getState().stsSummary.scope,
      })),
    );
    expect(graphHtml).toContain('Local EmbeddingGemma 2 STS');

    // (e) Changing Discover session/policy or clearing document IMMEDIATELY purges all RAM candidate-group vectors
    coord.syncDiscoverSessionContext({
      ...sessionCtx,
      sessionRunId: 'run-discover-B',
      sessionEpoch: 2,
    });
    expect(coord.getState().collections.discoverGroups.indexed).toBe(0);
    expect(coord.getState().collections.discoverGroups.eligible).toBe(0);
    // Durable Lexicon vectors remain completely intact after Discover purge!
    expect(coord.getState().collections.lexiconConcepts.indexed).toBe(14);
    expect(
      coord
        .getIndex()
        .getRecordsByScope(coord.getState().activeDocumentScope!)
        .some((r) => r.kind === 'candidate-group'),
    ).toBe(false);

    // Clearing Discover context to null also leaves zero candidate vectors
    coord.syncDiscoverSessionContext(null);
    expect(coord.getState().discoverSessionContext).toBeNull();

    coord.dispose();
  });

  it('7. Revision headers avoid per-batch full canonical reads, meta watermarks eliminate unchanged vector rewrites on edit, and cross-tab drift / epoch conflicts remain enforced', async () => {
    let currentLibrary = buildSyntheticLibrary({
      conceptCount: 80,
      generation: 'lex-gen-perf',
      revision: 1,
    });
    let currentPhrasebank: PhrasebankWorkspaceRecord | null =
      await buildSyntheticPhrasebankRecord({
        entryCount: 4,
        ruleCount: 2,
        workspaceGeneration: 'pb-gen-perf',
        workspaceRevision: 1,
      });

    let lexiconReadCount = 0;
    let phrasebankReadCount = 0;
    let revisionHeaderReadCount = 0;

    const store = new InMemoryDerivedSemanticIndexStore();
    const putSpy = vi.spyOn(store, 'putValidatedRecords');
    const updateMetaSpy = vi.spyOn(store, 'updateCollectionMeta');
    const { embedTextBatch } = makeMockEmbedder();

    const coord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => {
        lexiconReadCount++;
        return currentLibrary;
      },
      readCanonicalPhrasebank: async () => {
        phrasebankReadCount++;
        return currentPhrasebank;
      },
      readCanonicalRevisions: async () => {
        revisionHeaderReadCount++;
        return {
          libraryGeneration: currentLibrary.libraryGeneration,
          libraryRevision: currentLibrary.libraryRevision,
          workspaceGeneration: currentPhrasebank?.workspaceGeneration ?? null,
          workspaceRevision: currentPhrasebank?.workspaceRevision ?? null,
          workspaceSnapshotDigest: currentPhrasebank?.snapshotDigest ?? null,
        };
      },
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      batchSize: DEFAULT_INDEX_BATCH_SIZE,
      yieldBetweenBatches: async () => undefined,
    });

    await coord.initialize();
    await coord.setPersistenceEnabled(true);

    // (a) Multi-batch build (166 items -> 11 batches of <= 16) calls full canonical readers ONLY ONCE
    lexiconReadCount = 0;
    phrasebankReadCount = 0;
    revisionHeaderReadCount = 0;
    putSpy.mockClear();

    const built = await coord.buildOrUpdateDurableIndex();
    expect(built.status).toBe('ready');
    expect(built.durableTotals.eligible).toBe(166);
    expect(built.durableTotals.indexed).toBe(166);
    expect(lexiconReadCount).toBe(1);
    expect(phrasebankReadCount).toBe(1);
    // 1 pre-commit canonical fence in reconcileWithCanonical + 1 per batch in runDurableIndexJob
    expect(revisionHeaderReadCount).toBe(1 + Math.ceil(166 / DEFAULT_INDEX_BATCH_SIZE));

    const metaAfterBuild = await store.readMeta();
    expect(metaAfterBuild.ok).toBe(true);
    if (metaAfterBuild.ok) {
      expect(metaAfterBuild.meta.lexiconGeneration).toBe('lex-gen-perf');
      expect(metaAfterBuild.meta.lexiconRevision).toBe(1);
      expect(metaAfterBuild.meta.phrasebankGeneration).toBe('pb-gen-perf');
      expect(metaAfterBuild.meta.phrasebankRevision).toBe(1);
      expect(metaAfterBuild.meta.phrasebankSnapshotDigest).toBe(
        currentPhrasebank.snapshotDigest,
      );
    }

    // (b) Single-item edit (concept-only alias change, libraryRevision 1 -> 2) writes ZERO unchanged vectors
    putSpy.mockClear();
    updateMetaSpy.mockClear();
    currentLibrary = buildSyntheticLibrary({
      conceptCount: 80,
      generation: 'lex-gen-perf',
      revision: 2,
      customFirstAlias: 'TP53 alias watermark check',
    });

    const reconciledAfterEdit = await coord.reconcileWithCanonical();
    expect(reconciledAfterEdit.durableTotals.validReused).toBe(165);
    expect(reconciledAfterEdit.durableTotals.pending).toBe(1);
    // Zero vectors rewritten during reconciliation!
    expect(putSpy).not.toHaveBeenCalled();
    expect(updateMetaSpy).toHaveBeenCalledTimes(1);

    // Meta watermark reflects revision 2 and in-memory freshness reflects revision 2
    const metaAfterEdit = await store.readMeta();
    expect(metaAfterEdit.ok).toBe(true);
    if (metaAfterEdit.ok) {
      expect(metaAfterEdit.meta.lexiconRevision).toBe(2);
      expect(metaAfterEdit.meta.lexiconGeneration).toBe('lex-gen-perf');
    }
    const unchangedRec = coord
      .getIndex()
      .getRecordByKey(
        reconciledAfterEdit.activeDocumentScope!,
        formatEmbeddingRecordKey('lexicon-concept', 'c-0002'),
      );
    expect(unchangedRec?.freshness.libraryRevision).toBe(2);

    // Incremental build writes ONLY the 1 modified record (zero unchanged vectors rewritten)
    lexiconReadCount = 0;
    phrasebankReadCount = 0;
    revisionHeaderReadCount = 0;
    putSpy.mockClear();
    const afterIncrementalBuild = await coord.buildOrUpdateDurableIndex();
    expect(afterIncrementalBuild.status).toBe('ready');
    expect(afterIncrementalBuild.durableTotals.validReused).toBe(165);
    expect(afterIncrementalBuild.durableTotals.newlyIndexed).toBe(1);
    expect(lexiconReadCount).toBe(1);
    expect(phrasebankReadCount).toBe(1);
    // 1 pre-commit canonical fence in reconcileWithCanonical + 1 batch check
    expect(revisionHeaderReadCount).toBe(2);
    const totalRecordsWrittenOnEdit = putSpy.mock.calls.reduce(
      (sum, [recs]) => sum + recs.length,
      0,
    );
    expect(totalRecordsWrittenOnEdit).toBe(1);

    // (c) Cross-tab revision drift detected via readCanonicalRevisions aborts stale batch cleanly
    //     (including when readCanonicalRevisions returns null header values for uninitialized/reset DB)
    const driftStore = new InMemoryDerivedSemanticIndexStore();
    let driftLib = buildSyntheticLibrary({
      conceptCount: 20,
      generation: 'lex-gen-drift',
      revision: 1,
    });
    let simulateMissingMetaHeader = false;
    let driftRevHeaderReads = 0;
    const driftEmbedder = makeMockEmbedder({
      onBeforeBatch: async (batchIdx) => {
        if (batchIdx === 1) {
          // Simulate another tab advancing libraryRevision while batch 1 is in flight
          driftLib = buildSyntheticLibrary({
            conceptCount: 20,
            generation: 'lex-gen-drift',
            revision: 2,
            customFirstAlias: 'Cross-tab edit',
          });
        }
      },
    });

    const driftCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => driftLib,
      readCanonicalPhrasebank: async () => null,
      readCanonicalRevisions: async () => {
        driftRevHeaderReads++;
        if (simulateMissingMetaHeader) {
          return {
            libraryGeneration: null,
            libraryRevision: null,
            workspaceGeneration: null,
            workspaceRevision: null,
          };
        }
        return {
          libraryGeneration: driftLib.libraryGeneration,
          libraryRevision: driftLib.libraryRevision,
          workspaceGeneration: null,
          workspaceRevision: null,
        };
      },
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: driftEmbedder.embedTextBatch,
      derivedStore: driftStore,
      batchSize: 8,
      yieldBetweenBatches: async () => undefined,
    });

    await driftCoord.initialize();
    await driftCoord.setPersistenceEnabled(true);
    driftRevHeaderReads = 0;
    const driftRes = await driftCoord.buildOrUpdateDurableIndex();
    // Batch 0 (8 items) committed before drift; batch 1 detected drift and reconciled to rev 2!
    // 1 pre-commit fence in initial reconcile + 2 per-batch checks + 1 pre-commit fence in drift reconcile
    expect(driftRevHeaderReads).toBe(4);
    expect(driftRes.lastLibraryRevision).toBe(2);
    expect(driftRes.durableTotals.indexed).toBeLessThan(40);

    // Null header values from readCanonicalRevisions also trigger drift & reconciliation cleanly
    simulateMissingMetaHeader = true;
    const nullHeaderRes = await driftCoord.buildOrUpdateDurableIndex();
    expect(nullHeaderRes.status).toBe('partial');
    expect(nullHeaderRes.lastLibraryRevision).toBe(2);

    // (d) updateCollectionMeta rejects stale cacheEpoch with EPOCH_CONFLICT and discards update
    const epochBeforeClear = (await driftStore.readMeta());
    expect(epochBeforeClear.ok).toBe(true);
    const staleEpoch = epochBeforeClear.ok ? epochBeforeClear.meta.cacheEpoch : 1;
    await driftStore.clearAllVectors(TS);
    const conflictRes = await driftStore.updateCollectionMeta(
      {
        lexiconGeneration: 'stale-gen',
        lexiconRevision: 999,
      },
      staleEpoch,
      TS,
    );
    expect(conflictRes.ok).toBe(false);
    if (!conflictRes.ok) {
      expect(conflictRes.errorCode).toBe('EPOCH_CONFLICT');
    }
    const metaAfterConflict = await driftStore.readMeta();
    expect(metaAfterConflict.ok).toBe(true);
    if (metaAfterConflict.ok) {
      expect(metaAfterConflict.meta.lexiconGeneration).toBeUndefined();
      expect(metaAfterConflict.meta.lexiconRevision).toBeUndefined();
    }

    coord.dispose();
    driftCoord.dispose();
  });

  it('8. DATA-06 audit hardening: atomic delete+watermark abort on non-epoch failure, concurrent coordinators & monotonic revision fencing, unchanged-revision digest drift, malformed header fail-closed, and restart hydration never trusts watermark as completeness proof', async () => {
    // (a) Non-epoch deletion failure aborts atomic commit and NEVER publishes updated watermarks
    let currentLib = buildSyntheticLibrary({
      conceptCount: 6,
      generation: 'lex-gen-audit',
      revision: 1,
    });
    let currentPb: PhrasebankWorkspaceRecord | null =
      await buildSyntheticPhrasebankRecord({
        entryCount: 2,
        ruleCount: 1,
        workspaceGeneration: 'pb-gen-audit',
        workspaceRevision: 1,
      });

    const store = new InMemoryDerivedSemanticIndexStore();
    const { embedTextBatch } = makeMockEmbedder();

    const coord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => currentLib,
      readCanonicalPhrasebank: async () => currentPb,
      readCanonicalRevisions: async () => ({
        libraryGeneration: currentLib.libraryGeneration,
        libraryRevision: currentLib.libraryRevision,
        workspaceGeneration: currentPb?.workspaceGeneration ?? null,
        workspaceRevision: currentPb?.workspaceRevision ?? null,
        workspaceSnapshotDigest: currentPb?.snapshotDigest ?? null,
      }),
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });

    await coord.initialize();
    await coord.setPersistenceEnabled(true);
    await coord.buildOrUpdateDurableIndex();

    const metaRev1 = await store.readMeta();
    expect(metaRev1.ok && metaRev1.meta.lexiconRevision).toBe(1);

    // Delete concept c-0001 at rev 2, but inject a non-epoch deletion failure
    currentLib = {
      ...currentLib,
      libraryRevision: 2,
      concepts: currentLib.concepts.filter((c) => c.id !== 'c-0001'),
      expressions: currentLib.expressions.filter((e) => e.conceptId !== 'c-0001'),
    };
    store.injectDeleteFailureOnNextWrite(true);
    const failedDelState = await coord.reconcileWithCanonical();
    expect(failedDelState.storageError).toContain('non-epoch storage failure');
    // Watermark MUST NOT have advanced to rev 2 while orphan deletion failed!
    const metaAfterFailedDel = await store.readMeta();
    expect(metaAfterFailedDel.ok).toBe(true);
    if (metaAfterFailedDel.ok) {
      expect(metaAfterFailedDel.meta.lexiconRevision).toBe(1);
    }
    // Recovery: next reconcile succeeds atomically — deletes orphans AND publishes rev 2
    const recoveredDelState = await coord.reconcileWithCanonical();
    expect(recoveredDelState.storageError).toBeNull();
    const metaAfterRecovery = await store.readMeta();
    expect(metaAfterRecovery.ok && metaAfterRecovery.meta.lexiconRevision).toBe(2);
    expect(
      Array.from(store.inspectRawRowsForTest().keys()).some((k) => k.includes('c-0001')),
    ).toBe(false);

    // (b) Out-of-order watermark updates rejected by monotonic canonical revision fencing
    const liveEpoch = metaAfterRecovery.ok ? metaAfterRecovery.meta.cacheEpoch : 1;
    const lexRegression = await store.updateCollectionMeta(
      {
        lexiconGeneration: 'lex-gen-audit',
        lexiconRevision: 1, // < 2 on same generation!
        phrasebankWorkspaceId: currentPb.workspaceId,
        phrasebankGeneration: currentPb.workspaceGeneration,
        phrasebankRevision: currentPb.workspaceRevision,
        phrasebankSnapshotDigest: currentPb.snapshotDigest,
      },
      liveEpoch,
      TS,
    );
    expect(lexRegression.ok).toBe(false);
    if (!lexRegression.ok) {
      expect(lexRegression.errorCode).toBe('STALE_REVISION');
    }
    const metaAfterRegression = await store.readMeta();
    expect(metaAfterRegression.ok && metaAfterRegression.meta.lexiconRevision).toBe(2);

    // Advance Phrasebank to rev 2, then verify rev 1 regression is rejected
    currentPb = await buildSyntheticPhrasebankRecord({
      entryCount: 2,
      ruleCount: 1,
      workspaceGeneration: 'pb-gen-audit',
      workspaceRevision: 2,
    });
    await coord.reconcileWithCanonical();
    const pbRegression = await store.updateCollectionMeta(
      {
        lexiconGeneration: 'lex-gen-audit',
        lexiconRevision: 2,
        phrasebankWorkspaceId: currentPb.workspaceId,
        phrasebankGeneration: currentPb.workspaceGeneration,
        phrasebankRevision: 1, // < 2 on same generation!
        phrasebankSnapshotDigest: currentPb.snapshotDigest,
      },
      liveEpoch,
      TS,
    );
    expect(pbRegression.ok).toBe(false);
    if (!pbRegression.ok) {
      expect(pbRegression.errorCode).toBe('STALE_REVISION');
    }

    // (c) Concurrent coordinators: stale Coordinator A paused at rev 2 cannot regress Coordinator B's rev 3 commit
    let releaseCoordA!: () => void;
    const coordAPause = new Promise<void>((resolve) => {
      releaseCoordA = resolve;
    });
    const libAtRev2 = currentLib;
    const libAtRev3 = buildSyntheticLibrary({
      conceptCount: 6,
      generation: 'lex-gen-audit',
      revision: 3,
      customFirstAlias: 'Concurrent rev 3 edit',
    });
    let liveConcurrentLib = libAtRev2;

    const coordA = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => {
        const snap = libAtRev2;
        await coordAPause;
        return snap;
      },
      readCanonicalPhrasebank: async () => currentPb,
      readCanonicalRevisions: async () => ({
        libraryGeneration: liveConcurrentLib.libraryGeneration,
        libraryRevision: liveConcurrentLib.libraryRevision,
        workspaceGeneration: currentPb?.workspaceGeneration ?? null,
        workspaceRevision: currentPb?.workspaceRevision ?? null,
        workspaceSnapshotDigest: currentPb?.snapshotDigest ?? null,
      }),
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      yieldBetweenBatches: async () => undefined,
    });

    const coordB = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => liveConcurrentLib,
      readCanonicalPhrasebank: async () => currentPb,
      readCanonicalRevisions: async () => ({
        libraryGeneration: liveConcurrentLib.libraryGeneration,
        libraryRevision: liveConcurrentLib.libraryRevision,
        workspaceGeneration: currentPb?.workspaceGeneration ?? null,
        workspaceRevision: currentPb?.workspaceRevision ?? null,
        workspaceSnapshotDigest: currentPb?.snapshotDigest ?? null,
      }),
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch,
      derivedStore: store,
      yieldBetweenBatches: async () => undefined,
    });

    const coordAPromise = coordA.reconcileWithCanonical();
    // Canonical advances to rev 3 and Coordinator B reconciles & commits rev 3 first
    liveConcurrentLib = libAtRev3;
    await coordB.reconcileWithCanonical();
    const metaAfterB = await store.readMeta();
    expect(metaAfterB.ok && metaAfterB.meta.lexiconRevision).toBe(3);

    // Now release stale Coordinator A: it must NOT regress the watermark to rev 2!
    releaseCoordA();
    await coordAPromise;
    const metaAfterA = await store.readMeta();
    expect(metaAfterA.ok && metaAfterA.meta.lexiconRevision).toBe(3);

    coordA.dispose();
    coordB.dispose();

    // (d) Unchanged-revision Phrasebank snapshotDigest drift + malformed header fail-closed vs genuinely absent Phrasebank
    let tamperedDigest = currentPb.snapshotDigest;
    let simulateMalformedHeader = false;
    const digestDriftEmbedder = makeMockEmbedder({
      onBeforeBatch: async (batchIdx) => {
        if (batchIdx === 0) {
          // Same workspaceGeneration & workspaceRevision, but different snapshotDigest!
          tamperedDigest = 'f'.repeat(64);
        }
      },
    });
    const digestStore = new InMemoryDerivedSemanticIndexStore();
    const digestCoord = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => libAtRev3,
      readCanonicalPhrasebank: async () => currentPb,
      readCanonicalRevisions: async () => {
        if (simulateMalformedHeader) {
          throw new Error('Corrupted canonical Phrasebank workspace header.');
        }
        return {
          libraryGeneration: libAtRev3.libraryGeneration,
          libraryRevision: libAtRev3.libraryRevision,
          workspaceGeneration: currentPb?.workspaceGeneration ?? null,
          workspaceRevision: currentPb?.workspaceRevision ?? null,
          workspaceSnapshotDigest: tamperedDigest,
        };
      },
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: digestDriftEmbedder.embedTextBatch,
      derivedStore: digestStore,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });

    await digestCoord.initialize();
    await digestCoord.setPersistenceEnabled(true);
    const digestDriftRes = await digestCoord.buildOrUpdateDurableIndex();
    // Unchanged-revision digest mismatch aborted batch 0 before committing any vectors!
    expect(digestDriftRes.durableTotals.indexed).toBe(0);
    expect(digestStore.inspectRawRowsForTest().size).toBe(0);

    // Malformed header throws -> fails closed with CANONICAL_READ_FAILED (not treated as absent)
    simulateMalformedHeader = true;
    const malformedRes = await digestCoord.reconcileWithCanonical();
    expect(malformedRes.status).toBe('error');
    expect(malformedRes.errorCode).toBe('CANONICAL_READ_FAILED');
    expect(digestCoord.getIndex().size()).toBe(0);
    digestCoord.dispose();

    // (e) Partial build + corrupted row at unchanged canonical revision:
    //     Restart hydration MUST NOT treat matching meta watermark as proof of complete valid rows
    const restartStore = new InMemoryDerivedSemanticIndexStore();
    const restartLib = buildSyntheticLibrary({
      conceptCount: 6,
      generation: 'lex-gen-restart',
      revision: 1,
    });
    let failSecondBatchOnce = true;
    const partialEmbedder = makeMockEmbedder({
      onBeforeBatch: async (batchIdx) => {
        if (failSecondBatchOnce && batchIdx === 1) {
          failSecondBatchOnce = false;
          throw new Error('Transient partial failure on batch 1');
        }
      },
    });

    const coordBeforeRestart = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => restartLib,
      readCanonicalPhrasebank: async () => null,
      readCanonicalRevisions: async () => ({
        libraryGeneration: restartLib.libraryGeneration,
        libraryRevision: restartLib.libraryRevision,
        workspaceGeneration: null,
        workspaceRevision: null,
        workspaceSnapshotDigest: null,
      }),
      getRuntimeState: () => makeRuntimeState({ status: 'ready', backend: 'webgpu' }),
      getInstallState: () => makeReadyInstallState(1),
      embedTextBatch: partialEmbedder.embedTextBatch,
      derivedStore: restartStore,
      batchSize: 4,
      yieldBetweenBatches: async () => undefined,
    });

    await coordBeforeRestart.initialize();
    await coordBeforeRestart.setPersistenceEnabled(true);
    const partialRes = await coordBeforeRestart.buildOrUpdateDurableIndex();
    expect(partialRes.status).toBe('partial');
    expect(partialRes.durableTotals.indexed).toBe(8);
    expect(partialRes.durableTotals.failed).toBe(4);
    // Meta watermark matches live canonical gen/rev, yet 4 rows are missing and we also corrupt 1 persisted row!
    const metaBeforeRestart = await restartStore.readMeta();
    expect(metaBeforeRestart.ok && metaBeforeRestart.meta.lexiconRevision).toBe(1);
    const firstPersistedKey = Array.from(restartStore.inspectRawRowsForTest().keys())[0]!;
    restartStore.injectRawRowForTest(firstPersistedKey, {
      storageKey: firstPersistedKey,
      schemaVersion: 1,
      vectorBuffer: new ArrayBuffer(8), // Corrupt buffer at unchanged revision!
    });
    coordBeforeRestart.dispose();

    // Fresh coordinator after restart (runtime unloaded): must inspect every row, quarantine corrupt row, and report partial (7 reused, 5 pending)
    const coordAfterRestart = new SemanticIndexCoordinator({
      readCanonicalLexicon: async () => restartLib,
      readCanonicalPhrasebank: async () => null,
      readCanonicalRevisions: async () => ({
        libraryGeneration: restartLib.libraryGeneration,
        libraryRevision: restartLib.libraryRevision,
        workspaceGeneration: null,
        workspaceRevision: null,
        workspaceSnapshotDigest: null,
      }),
      getRuntimeState: () => makeRuntimeState({ status: 'unloaded', backend: 'none' }),
      getInstallState: () => makeReadyInstallState(2),
      embedTextBatch: async () => {
        throw new Error('Restart hydration MUST NOT call embedTextBatch');
      },
      derivedStore: restartStore,
      yieldBetweenBatches: async () => undefined,
    });

    const hydrated = await coordAfterRestart.initialize();
    expect(hydrated.status).toBe('partial');
    expect(hydrated.durableTotals.eligible).toBe(12);
    expect(hydrated.durableTotals.validReused).toBe(7);
    expect(hydrated.durableTotals.pending).toBe(5);
    expect(hydrated.corruptedRowsQuarantined).toBe(1);

    coord.dispose();
    coordAfterRestart.dispose();
  });
});
