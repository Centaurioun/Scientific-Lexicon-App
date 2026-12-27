import {
  compareCodeUnits,
  isExpressionProtected,
  type ConceptLifecycleStatus,
  type Expression,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
} from '../domain/schema';
import {
  areEmbeddingSpacesCompatible,
  assertValidEmbeddingScope,
  computeSymmetricStsCosine,
  formatEmbeddingRecordKey,
  formatEmbeddingScopeKey,
  SemanticEmbeddingContractError,
  type EmbeddingIndexScopeKey,
  type LocalEmbeddingBackend,
  type ValidatedEmbeddingRecord,
} from '../domain/semantic-embeddings';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  computeDeterministicLexicalSimilarity,
  resolveCollectionLanguage,
  resolvePreferredConceptLabel,
  resolveSurfaceLanguageSet,
  retrieveHybridMatches,
  ScopedSemanticEmbeddingIndex,
  type ExactMatchTier,
  type HybridMatchedField,
  type HybridRetrievalCandidate,
  type HybridRetrievalCoverage,
} from './hybrid-retrieval';

export {
  computeDeterministicLexicalSimilarity,
  resolvePreferredConceptLabel,
  ScopedSemanticEmbeddingIndex,
};

/**
 * FC-B06A / FC-B08A — Generalized Local Semantic Similarity & Terminology Workflow Retrieval
 *
 * Adapts surface matching and Lexicon neighbor advisory workflows to the shared
 * hybrid retrieval contract and local EmbeddingGemma 2 space:
 * - Retires legacy `gemini-embedding-2-cosine` labels and raw-score mixing.
 * - Uses directional `retrieval-query -> retrieval-document` RRF (`k = 60`) for
 *   surface retrieval, or strict symmetric `sts-similarity` for concept-pair
 *   similarity when compatible STS vectors exist; falls back transparently to
 *   exact/lexical retrieval otherwise.
 * - Never infers `broader` relations from word count or displays `% match`.
 * - Bounds pairwise graph candidate scans cleanly and reports truthful omissions.
 */

export type SemanticSimilaritySourceKind =
  | 'local-embeddinggemma2-hybrid-rrf'
  | 'local-embeddinggemma2-sts'
  | 'lexical-trigram-advisory';

export type SemanticSuggestionCategory =
  | 'near-duplicate-concept'
  | 'variant-or-synonym'
  | 'broader-or-related-concept';

export interface SemanticConceptSuggestion {
  readonly conceptId: string;
  readonly expressionId?: string;
  readonly preferredLabel: string;
  readonly domain: string;
  readonly definitionText?: string;
  readonly aliases?: readonly string[];
  readonly language?: LanguageTag | 'mixed' | 'undetermined';
  readonly protectedForm?: boolean;
  readonly matchedSurface: string;
  readonly matchedField?: HybridMatchedField;
  readonly similarity: number;
  readonly sourceKind: SemanticSimilaritySourceKind;
  readonly category: SemanticSuggestionCategory;
  readonly recommendedRelationType: 'related';
  readonly exactMatchTier: ExactMatchTier;
  readonly exactCaseMatched: boolean;
  readonly lexicalScore: number | null;
  readonly lexicalRank: number | null;
  readonly denseCosine: number | null;
  readonly denseRank: number | null;
  readonly rrfScore: number;
  readonly fusedRank: number;
  readonly advisoryStatusLabel: string;
  readonly explanation: string;
}

export interface SemanticRequestIdentity {
  readonly requestId: number;
  readonly rawQuery: string;
  readonly focusedQueryText: string;
  readonly targetKey: string;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly sourceGeneration: string;
  readonly backend: LocalEmbeddingBackend | null;
  readonly indexVersion: number;
  readonly documentScopeKey: string;
}

/**
 * Verifies that an async semantic retrieval or focused query embedding response
 * still matches the live workflow context before publishing results.
 */
export function isSemanticRequestIdentityFresh(
  captured: SemanticRequestIdentity,
  current: SemanticRequestIdentity,
): boolean {
  return (
    captured.requestId === current.requestId &&
    captured.rawQuery === current.rawQuery &&
    captured.focusedQueryText === current.focusedQueryText &&
    captured.targetKey === current.targetKey &&
    captured.libraryGeneration === current.libraryGeneration &&
    captured.libraryRevision === current.libraryRevision &&
    captured.sourceGeneration === current.sourceGeneration &&
    captured.backend === current.backend &&
    captured.indexVersion === current.indexVersion &&
    captured.documentScopeKey === current.documentScopeKey
  );
}

export interface FocusedTerminologyQuerySpec {
  readonly rawSurface: string;
  readonly focusedQueryText: string;
  readonly includesContext: boolean;
}

/**
 * Builds a bounded focused query string for explicit local `retrieval-query`
 * embedding while keeping `rawSurface` separate for exact/lexical tier matching.
 * Never concatenates context into `rawSurface`.
 */
export function buildFocusedTerminologyQueryText(params: {
  readonly surface: string;
  readonly includeContextInDenseQuery?: boolean;
  readonly domainContext?: string;
  readonly contextSnippet?: string;
  readonly definitionSnippet?: string;
}): FocusedTerminologyQuerySpec {
  const rawSurface = params.surface.trim();
  if (!rawSurface || !params.includeContextInDenseQuery) {
    return {
      rawSurface,
      focusedQueryText: rawSurface,
      includesContext: false,
    };
  }

  const contextParts: string[] = [];
  const domain = params.domainContext?.trim() ?? '';
  if (domain && domain.toLowerCase() !== 'general') {
    contextParts.push(`Field: ${domain.slice(0, 64)}`);
  }
  const defText = params.definitionSnippet?.trim() ?? '';
  if (defText) {
    contextParts.push(`Meaning: ${defText.slice(0, 120)}`);
  }
  const snippet = params.contextSnippet?.trim() ?? '';
  if (snippet && snippet !== rawSurface) {
    contextParts.push(`Context: ${snippet.slice(0, 140)}`);
  }

  if (contextParts.length === 0) {
    return {
      rawSurface,
      focusedQueryText: rawSurface,
      includesContext: false,
    };
  }

  const combined = `${rawSurface} | ${contextParts.join(' | ')}`.slice(0, 320);
  return {
    rawSurface,
    focusedQueryText: combined,
    includesContext: true,
  };
}

export type TerminologyLanguageFilter =
  | LanguageTag
  | 'all'
  | 'shared'
  | 'undetermined';

function expressionMatchesTerminologyLanguageFilter(
  expr: Expression,
  langFilter: TerminologyLanguageFilter,
): boolean {
  if (langFilter === 'all') return true;
  if (langFilter === 'shared') return expr.language.kind === 'shared';
  if (langFilter === 'undetermined') return expr.language.kind === 'undetermined';
  if (expr.language.kind === 'shared') return true;
  if (expr.language.kind !== 'language') return false;
  if (langFilter === 'en') {
    return (
      expr.language.tag === 'en' ||
      expr.language.tag === 'en-US' ||
      expr.language.tag === 'en-GB'
    );
  }
  return expr.language.tag === langFilter;
}

/**
 * Builds retrieval candidates from a LibrarySnapshot while enforcing active
 * `languageFilter` and `roleFilter` directly on each concept's matched expressions
 * so an unrelated-language or unrelated-role alias can never bypass active filters.
 */
export function buildFilteredTerminologyCandidates(params: {
  readonly snapshot: LibrarySnapshot;
  readonly includeArchived?: boolean;
  readonly excludeConceptIds?: ReadonlySet<string> | readonly string[];
  readonly languageFilter?: TerminologyLanguageFilter;
  readonly roleFilter?: ExpressionRole | 'all';
}): HybridRetrievalCandidate[] {
  const includeArchived = params.includeArchived ?? false;
  const langFilter = params.languageFilter ?? 'all';
  const roleFilter = params.roleFilter ?? 'all';
  const excluded =
    params.excludeConceptIds instanceof Set
      ? params.excludeConceptIds
      : new Set(params.excludeConceptIds ?? []);

  if (langFilter === 'all' && roleFilter === 'all') {
    const base = buildRetrievalCandidatesFromLibrarySnapshot(params.snapshot, {
      includeArchived,
      mode: 'concept',
    });
    if (excluded.size === 0) return base;
    return base.filter((c) => !c.conceptId || !excluded.has(c.conceptId));
  }

  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    if (!includeArchived && expr.lifecycleStatus !== 'active') continue;
    if (!expressionMatchesTerminologyLanguageFilter(expr, langFilter)) {
      continue;
    }
    if (roleFilter !== 'all' && expr.role !== roleFilter) {
      continue;
    }
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const candidates: HybridRetrievalCandidate[] = [];
  for (const concept of params.snapshot.concepts) {
    if (!includeArchived && concept.lifecycleStatus !== 'active') continue;
    if (excluded.has(concept.id)) continue;

    const matchingExprs = exprsByConcept.get(concept.id) ?? [];
    if (matchingExprs.length === 0) continue;

    const primarySurface = resolvePreferredConceptLabel(concept, matchingExprs);
    const surfaceLangSources = new Map<string, LanguageUse[]>();
    const aliasSet = new Set<string>();
    for (const expr of matchingExprs) {
      const list = surfaceLangSources.get(expr.text) ?? [];
      list.push(expr.language);
      surfaceLangSources.set(expr.text, list);
      if (expr.text !== primarySurface) {
        aliasSet.add(expr.text);
      }
    }
    const aliases = Array.from(aliasSet);
    const primaryLangSources = surfaceLangSources.get(primarySurface);
    const primarySurfaceLanguage = primaryLangSources
      ? resolveCollectionLanguage(primaryLangSources)
      : 'undetermined';
    const primarySurfaceLanguages = primaryLangSources
      ? resolveSurfaceLanguageSet(primaryLangSources)
      : ['undetermined'];
    const aliasLanguages = aliases.map((alias) => {
      const langs = surfaceLangSources.get(alias);
      return langs ? resolveCollectionLanguage(langs) : 'undetermined';
    });
    const aliasLanguageSets = aliases.map((alias) => {
      const langs = surfaceLangSources.get(alias);
      return langs ? resolveSurfaceLanguageSet(langs) : ['undetermined'];
    });
    const firstValidExpr = [...matchingExprs].sort((a, b) =>
      compareCodeUnits(a.id, b.id),
    )[0];

    const langs = new Set<string>();
    for (const e of matchingExprs) {
      if (e.language.kind === 'language') langs.add(e.language.tag);
    }
    const language: LanguageTag | 'mixed' | 'undetermined' =
      langs.size === 1
        ? ([...langs][0] as LanguageTag)
        : langs.size > 1
          ? 'mixed'
          : 'undetermined';

    const protectedForm = matchingExprs.some((e) =>
      isExpressionProtected(e, params.snapshot.assertions),
    );
    const definitionText = concept.definitions.map((d) => d.text).join(' ');
    const recordKey = formatEmbeddingRecordKey('lexicon-concept', concept.id);
    const isArchived = concept.lifecycleStatus !== 'active';

    candidates.push({
      recordKey,
      resultIdentityKey: recordKey,
      kind: 'lexicon-concept',
      itemType: 'lexicon-concept',
      itemId: concept.id,
      conceptId: concept.id,
      expressionId: firstValidExpr?.id,
      primarySurface,
      aliases,
      domainContext: concept.subjectFields.join(', ') || 'General',
      definitionText,
      language,
      primarySurfaceLanguage,
      aliasLanguages,
      primarySurfaceLanguages,
      aliasLanguageSets,
      lifecycleStatus: isArchived ? 'archived' : 'active',
      archived: isArchived,
      protectedForm,
      freshness: {
        libraryGeneration: params.snapshot.libraryGeneration,
        libraryRevision: params.snapshot.libraryRevision,
      },
    });
  }

  return candidates;
}

export interface TerminologyRetrievalReport {
  readonly query: string;
  readonly mode: 'hybrid-rrf' | 'exact-and-lexical-only';
  readonly suggestions: readonly SemanticConceptSuggestion[];
  readonly exactMatches: readonly SemanticConceptSuggestion[];
  readonly advisoryMatches: readonly SemanticConceptSuggestion[];
  readonly coverage: HybridRetrievalCoverage;
  readonly denseRejectionReason: string | null;
}

/**
 * Single-pass terminology retrieval helper over the active eligible Lexicon
 * inventory returning both ranked suggestions (separated into exact vs advisory)
 * and truthful coverage/omission diagnostics.
 *
 * - Never fabricates dense scores when local vectors are missing or incompatible.
 * - Rejects wrong task profiles (`sts-similarity` for retrieval) and incompatible
 *   backends (`webgpu` vs `wasm`), falling back cleanly to exact/lexical unless
 *   `throwOnIncompatibleScope: true` is requested.
 */
export function retrieveTerminologyMatchesWithCoverage(params: {
  readonly surface: string;
  readonly snapshot: LibrarySnapshot;
  readonly prebuiltCandidates?: readonly HybridRetrievalCandidate[];
  readonly includeContextLexicalFields?: boolean;
  readonly includeArchived?: boolean;
  readonly excludeConceptIds?: ReadonlySet<string> | readonly string[];
  readonly languageFilter?: TerminologyLanguageFilter;
  readonly roleFilter?: ExpressionRole | 'all';
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
  readonly queryEmbedding?: ValidatedEmbeddingRecord | null;
  readonly topK?: number;
  readonly minSimilarity?: number;
  readonly minDenseCosine?: number;
  readonly rrfK?: number;
  readonly throwOnIncompatibleScope?: boolean;
}): TerminologyRetrievalReport {
  const trimmed = params.surface.trim();
  const topK = params.topK ?? 6;
  const minLex = params.minSimilarity ?? 0.35;
  const minDense = params.minDenseCosine ?? params.minSimilarity ?? 0.45;
  const includeArchived = params.includeArchived ?? false;

  const excluded =
    params.excludeConceptIds instanceof Set
      ? params.excludeConceptIds
      : new Set(params.excludeConceptIds ?? []);

  const candidates = params.prebuiltCandidates
    ? excluded.size === 0
      ? params.prebuiltCandidates
      : params.prebuiltCandidates.filter(
          (c) => !c.conceptId || !excluded.has(c.conceptId),
        )
    : buildFilteredTerminologyCandidates({
        snapshot: params.snapshot,
        includeArchived,
        excludeConceptIds: excluded,
        languageFilter: params.languageFilter,
        roleFilter: params.roleFilter,
      });

  let effectiveDocScope: EmbeddingIndexScopeKey | undefined =
    params.documentScope ?? undefined;
  let effectiveQueryEmbedding: ValidatedEmbeddingRecord | undefined =
    params.queryEmbedding ?? undefined;
  let denseRejectionReason: string | null = null;

  if (effectiveDocScope) {
    try {
      assertValidEmbeddingScope(effectiveDocScope);
      if (effectiveDocScope.taskProfile !== 'retrieval-document') {
        throw new SemanticEmbeddingContractError(
          'INCOMPATIBLE_TASK_PURPOSE',
          `Document retrieval scope requires taskProfile "retrieval-document", received "${effectiveDocScope.taskProfile}".`,
        );
      }
      const docGen = (
        effectiveDocScope as EmbeddingIndexScopeKey & {
          readonly libraryGeneration?: string;
        }
      ).libraryGeneration;
      if (docGen && docGen !== params.snapshot.libraryGeneration) {
        throw new SemanticEmbeddingContractError(
          'INCOMPATIBLE_EMBEDDING_SPACE',
          `Document scope libraryGeneration "${docGen}" does not match active snapshot generation "${params.snapshot.libraryGeneration}".`,
        );
      }
    } catch (err) {
      if (params.throwOnIncompatibleScope) throw err;
      denseRejectionReason =
        err instanceof Error
          ? err.message
          : 'Document embedding scope is incompatible with retrieval.';
      effectiveDocScope = undefined;
      effectiveQueryEmbedding = undefined;
    }
  }

  if (effectiveQueryEmbedding) {
    try {
      assertValidEmbeddingScope(effectiveQueryEmbedding.scope);
      if (effectiveQueryEmbedding.scope.taskProfile !== 'retrieval-query') {
        throw new SemanticEmbeddingContractError(
          'INCOMPATIBLE_TASK_PURPOSE',
          `Query embedding requires taskProfile "retrieval-query", received "${effectiveQueryEmbedding.scope.taskProfile}".`,
        );
      }
      if (
        effectiveDocScope &&
        !areEmbeddingSpacesCompatible(
          effectiveQueryEmbedding.scope.space,
          effectiveDocScope.space,
        )
      ) {
        throw new SemanticEmbeddingContractError(
          'INCOMPATIBLE_EMBEDDING_SPACE',
          `Query embedding backend/space "${effectiveQueryEmbedding.scope.space.backend}" does not match document scope "${effectiveDocScope.space.backend}".`,
        );
      }
    } catch (err) {
      if (params.throwOnIncompatibleScope) throw err;
      denseRejectionReason =
        err instanceof Error
          ? err.message
          : 'Query embedding vector is incompatible with the active retrieval document space.';
      effectiveQueryEmbedding = undefined;
    }
  }

  if (!trimmed) {
    const emptyRetrieval = retrieveHybridMatches({
      query: '',
      candidates,
      embeddingIndex: params.embeddingIndex,
      documentScope: effectiveDocScope,
      includeArchived,
      includeContextLexicalFields: params.includeContextLexicalFields,
      topK,
      rrfK: params.rrfK,
      minLexicalSimilarity: minLex,
      minDenseCosine: minDense,
    });
    return {
      query: '',
      mode: emptyRetrieval.mode,
      suggestions: [],
      exactMatches: [],
      advisoryMatches: [],
      coverage: emptyRetrieval.coverage,
      denseRejectionReason,
    };
  }

  const retrieval = retrieveHybridMatches({
    query: trimmed,
    candidates,
    embeddingIndex: params.embeddingIndex,
    documentScope: effectiveDocScope,
    queryEmbedding: effectiveQueryEmbedding,
    includeArchived,
    includeContextLexicalFields: params.includeContextLexicalFields,
    topK: Math.max(topK, candidates.length),
    rrfK: params.rrfK,
    minLexicalSimilarity: minLex,
    minDenseCosine: minDense,
  });

  const candidateById = new Map<string, HybridRetrievalCandidate>();
  for (const cand of candidates) {
    candidateById.set(cand.itemId, cand);
  }

  const suggestions: SemanticConceptSuggestion[] = [];
  for (const hit of retrieval.results) {
    if (!hit.conceptId) continue;

    const effectiveScore =
      hit.denseCosine !== null ? hit.denseCosine : (hit.lexicalScore ?? 0);

    if (
      hit.exactMatchTier === 'none' &&
      hit.denseCosine === null &&
      effectiveScore < minLex
    ) {
      continue;
    }

    const sourceKind: SemanticSimilaritySourceKind =
      hit.denseCosine !== null
        ? 'local-embeddinggemma2-hybrid-rrf'
        : 'lexical-trigram-advisory';

    let category: SemanticSuggestionCategory = 'broader-or-related-concept';
    if (hit.exactCaseMatched || effectiveScore >= 0.85) {
      category = 'near-duplicate-concept';
    } else if (hit.exactMatchTier !== 'none' || effectiveScore >= 0.68) {
      category = 'variant-or-synonym';
    }

    const cand = candidateById.get(hit.itemId);
    const domain = hit.domainContext || 'General';
    const fieldLabel =
      hit.matchedField && hit.matchedField !== 'surface'
        ? ` [matched via ${hit.matchedField}]`
        : '';
    const explanation =
      sourceKind === 'local-embeddinggemma2-hybrid-rrf'
        ? `Local EmbeddingGemma 2 (${hit.denseProvenance?.backend ?? 'local'}) RRF rank #${hit.fusedRank}: dense cosine ${hit.denseCosine!.toFixed(3)}, lexical ${hit.lexicalScore !== null ? hit.lexicalScore.toFixed(3) : 'n/a'} with "${hit.matchedSurface}"${fieldLabel} (${domain}) — similarity advisory only.`
        : `${hit.advisoryStatusLabel}: lexical score ${(hit.lexicalScore ?? 0).toFixed(3)} with "${hit.matchedSurface}"${fieldLabel} (${domain}) — deterministic advisory only.`;

    suggestions.push({
      conceptId: hit.conceptId,
      expressionId: cand?.expressionId,
      preferredLabel: hit.primarySurface,
      domain,
      definitionText: cand?.definitionText,
      aliases: cand?.aliases,
      language: hit.language as LanguageTag | 'mixed' | 'undetermined',
      protectedForm: hit.protectedForm,
      matchedSurface: hit.matchedSurface,
      matchedField: hit.matchedField,
      similarity: Number(effectiveScore.toFixed(3)),
      sourceKind,
      category,
      recommendedRelationType: 'related',
      exactMatchTier: hit.exactMatchTier,
      exactCaseMatched: hit.exactCaseMatched,
      lexicalScore: hit.lexicalScore,
      lexicalRank: hit.lexicalRank,
      denseCosine: hit.denseCosine,
      denseRank: hit.denseRank,
      rrfScore: hit.rrfScore,
      fusedRank: hit.fusedRank,
      advisoryStatusLabel: hit.advisoryStatusLabel,
      explanation,
    });

    if (suggestions.length >= topK) break;
  }

  const exactMatches = suggestions.filter((s) => s.exactCaseMatched);
  const advisoryMatches = suggestions.filter((s) => !s.exactCaseMatched);

  return {
    query: trimmed,
    mode: retrieval.mode,
    suggestions,
    exactMatches,
    advisoryMatches,
    coverage: retrieval.coverage,
    denseRejectionReason,
  };
}

export function formatOptionalScopeKey(
  scope: EmbeddingIndexScopeKey | null | undefined,
): string {
  if (!scope) return 'none';
  try {
    return formatEmbeddingScopeKey(scope);
  } catch {
    return 'invalid-scope';
  }
}

/**
 * Retrieves top-K semantic concept matches for a candidate surface using the
 * unified hybrid retrieval engine (`retrieval-query` -> `retrieval-document` RRF,
 * or deterministic exact/lexical fallback). Preserves exact scientific case/symbol
 * priority and homonyms; never displays percent-match or infers `broader` by word count.
 */
export function retrieveSemanticMatchesForSurface(params: {
  readonly surface: string;
  readonly groupKey?: string;
  readonly snapshot: LibrarySnapshot;
  readonly includeContextLexicalFields?: boolean;
  readonly excludeConceptIds?: ReadonlySet<string> | readonly string[];
  readonly languageFilter?: LanguageTag | 'all';
  readonly roleFilter?: ExpressionRole | 'all';
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey;
  readonly queryEmbedding?: ValidatedEmbeddingRecord;
  readonly topK?: number;
  readonly minSimilarity?: number;
  readonly rrfK?: number;
}): SemanticConceptSuggestion[] {
  return [
    ...retrieveTerminologyMatchesWithCoverage({
      surface: params.surface,
      snapshot: params.snapshot,
      includeContextLexicalFields: params.includeContextLexicalFields,
      excludeConceptIds: params.excludeConceptIds,
      languageFilter: params.languageFilter,
      roleFilter: params.roleFilter,
      embeddingIndex: params.embeddingIndex,
      documentScope: params.documentScope,
      queryEmbedding: params.queryEmbedding,
      topK: params.topK,
      minSimilarity: params.minSimilarity,
      rrfK: params.rrfK,
      throwOnIncompatibleScope: true,
    }).suggestions,
  ];
}

export interface SemanticLexiconCluster {
  readonly clusterId: string;
  readonly conceptAId: string;
  readonly conceptALabel: string;
  readonly conceptBId: string;
  readonly conceptBLabel: string;
  readonly similarity: number;
  readonly sourceKind: Exclude<
    SemanticSimilaritySourceKind,
    'local-embeddinggemma2-hybrid-rrf'
  >;
  readonly suggestedAction: 'review-merge-or-synonym' | 'propose-related-link';
  readonly explanation: string;
}

export interface SemanticLexiconClusterReport {
  readonly clusters: readonly SemanticLexiconCluster[];
  readonly totalActiveConcepts: number;
  readonly scannedConceptCount: number;
  readonly omittedConceptCount: number;
  readonly candidatePairsEvaluated: number;
  readonly densePairsEvaluated: number;
  readonly lexicalPairsEvaluated: number;
  readonly missingStsVectorConceptIds: readonly string[];
  readonly boundedScanTruncated: boolean;
  readonly omissionSummary: string | null;
}

export const DEFAULT_MAX_CLUSTER_CONCEPTS_SCANNED = 80 as const;
export const DEFAULT_MAX_CLUSTER_PAIRS_EVALUATED = 2_000 as const;

/**
 * Bounded pairwise concept similarity advisory report for Lexicon Duplicate Review
 * and Concept Graph proposed edges.
 *
 * - Dense comparison uses ONLY compatible `'sts-similarity'` vectors in the same
 *   verified `LocalEmbeddingSpaceIdentity` (never retrieval or clustering vectors).
 * - Falls back cleanly to deterministic lexical trigram similarity per pair when
 *   STS vectors are missing/unindexed.
 * - Excludes existing active canonical relations, avoids unbounded O(n²) scans,
 *   never emits word-count `broader` links, and reports all omissions truthfully.
 */
export function retrieveLexiconSemanticClusterReport(params: {
  readonly snapshot: LibrarySnapshot;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly stsScope?: EmbeddingIndexScopeKey;
  readonly focusConceptId?: string | 'all';
  readonly maxClusters?: number;
  readonly maxConceptsScanned?: number;
  readonly maxCandidatePairs?: number;
  readonly minSimilarity?: number;
}): SemanticLexiconClusterReport {
  if (params.stsScope) {
    assertValidEmbeddingScope(params.stsScope);
    if (params.stsScope.taskProfile !== 'sts-similarity') {
      throw new SemanticEmbeddingContractError(
        'INCOMPATIBLE_TASK_PURPOSE',
        `Symmetric concept clustering requires taskProfile "sts-similarity", received "${params.stsScope.taskProfile}".`,
      );
    }
  }

  const activeConceptsAll = params.snapshot.concepts
    .filter((c) => (c.lifecycleStatus as ConceptLifecycleStatus) === 'active')
    .slice()
    .sort((a, b) => {
      if (params.focusConceptId && params.focusConceptId !== 'all') {
        if (a.id === params.focusConceptId) return -1;
        if (b.id === params.focusConceptId) return 1;
      }
      return compareCodeUnits(a.id, b.id);
    });

  const maxConceptsScanned = Math.max(
    1,
    params.maxConceptsScanned ?? DEFAULT_MAX_CLUSTER_CONCEPTS_SCANNED,
  );
  const maxCandidatePairs = Math.max(
    1,
    params.maxCandidatePairs ?? DEFAULT_MAX_CLUSTER_PAIRS_EVALUATED,
  );
  const scannedConcepts = activeConceptsAll.slice(0, maxConceptsScanned);
  const omittedConceptCount = Math.max(
    0,
    activeConceptsAll.length - scannedConcepts.length,
  );

  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    if (expr.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const existingRelationPairs = new Set<string>();
  for (const rel of params.snapshot.relations) {
    if (rel.status !== 'active') continue;
    existingRelationPairs.add(`${rel.fromConceptId}\u0000${rel.toConceptId}`);
    existingRelationPairs.add(`${rel.toConceptId}\u0000${rel.fromConceptId}`);
  }

  let activeStsScope: EmbeddingIndexScopeKey | null = params.stsScope ?? null;
  if (!activeStsScope && params.embeddingIndex) {
    const stsScopes =
      params.embeddingIndex.findPartitionsByTaskProfile('sts-similarity');
    if (stsScopes.length === 1) {
      activeStsScope = stsScopes[0]!;
    }
  }

  const missingStsSet = new Set<string>();
  if (params.embeddingIndex && activeStsScope) {
    for (const c of scannedConcepts) {
      const rec = params.embeddingIndex.getRecordByKey(
        activeStsScope,
        formatEmbeddingRecordKey('lexicon-concept', c.id),
      );
      if (!rec) missingStsSet.add(c.id);
    }
  } else {
    for (const c of scannedConcepts) {
      missingStsSet.add(c.id);
    }
  }

  const clusters: SemanticLexiconCluster[] = [];
  let candidatePairsEvaluated = 0;
  let densePairsEvaluated = 0;
  let lexicalPairsEvaluated = 0;
  let pairBudgetReached = false;

  for (let i = 0; i < scannedConcepts.length && !pairBudgetReached; i++) {
    for (let j = i + 1; j < scannedConcepts.length; j++) {
      if (candidatePairsEvaluated >= maxCandidatePairs) {
        pairBudgetReached = true;
        break;
      }

      const a = scannedConcepts[i]!;
      const b = scannedConcepts[j]!;

      if (existingRelationPairs.has(`${a.id}\u0000${b.id}`)) {
        continue;
      }

      candidatePairsEvaluated++;

      const exprsA = exprsByConcept.get(a.id) ?? [];
      const exprsB = exprsByConcept.get(b.id) ?? [];
      const labelA = resolvePreferredConceptLabel(a, exprsA);
      const labelB = resolvePreferredConceptLabel(b, exprsB);

      const embA =
        params.embeddingIndex && activeStsScope
          ? params.embeddingIndex.getRecordByKey(
              activeStsScope,
              formatEmbeddingRecordKey('lexicon-concept', a.id),
            )
          : undefined;
      const embB =
        params.embeddingIndex && activeStsScope
          ? params.embeddingIndex.getRecordByKey(
              activeStsScope,
              formatEmbeddingRecordKey('lexicon-concept', b.id),
            )
          : undefined;

      let similarity = 0;
      let sourceKind: SemanticLexiconCluster['sourceKind'] =
        'lexical-trigram-advisory';

      if (embA && embB) {
        similarity = computeSymmetricStsCosine(embA, embB);
        sourceKind = 'local-embeddinggemma2-sts';
        densePairsEvaluated++;
      } else {
        const langHint =
          exprsA.some((e) => e.language.kind === 'language' && e.language.tag === 'tr') ||
          exprsB.some((e) => e.language.kind === 'language' && e.language.tag === 'tr')
            ? 'tr'
            : 'undetermined';
        similarity = computeDeterministicLexicalSimilarity(
          labelA,
          labelB,
          langHint,
        );
        lexicalPairsEvaluated++;
      }

      const threshold =
        params.minSimilarity ??
        (sourceKind === 'local-embeddinggemma2-sts' ? 0.62 : 0.42);

      if (similarity < threshold) continue;

      const suggestedAction: SemanticLexiconCluster['suggestedAction'] =
        similarity >= 0.86
          ? 'review-merge-or-synonym'
          : 'propose-related-link';

      const provenanceNote =
        sourceKind === 'local-embeddinggemma2-sts' && embA
          ? `Local EmbeddingGemma 2 STS (${embA.scope.space.backend}, cosine ${similarity.toFixed(3)})`
          : `Lexical trigram similarity (score ${similarity.toFixed(3)})`;

      clusters.push({
        clusterId: `sem-cluster:${a.id}:${b.id}`,
        conceptAId: a.id,
        conceptALabel: labelA,
        conceptBId: b.id,
        conceptBLabel: labelB,
        similarity: Number(similarity.toFixed(3)),
        sourceKind,
        suggestedAction,
        explanation: `${provenanceNote} between "${labelA}" and "${labelB}" — unverified similarity advisory (never auto-merged).`,
      });
    }
  }

  clusters.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return compareCodeUnits(a.clusterId, b.clusterId);
  });

  const boundedScanTruncated = omittedConceptCount > 0 || pairBudgetReached;
  const missingStsVectorConceptIds = Array.from(missingStsSet).sort(compareCodeUnits);

  const omissionParts: string[] = [];
  if (boundedScanTruncated) {
    omissionParts.push(
      `Bounded scan evaluated ${scannedConcepts.length}/${activeConceptsAll.length} concepts (${candidatePairsEvaluated} pairs; ${omittedConceptCount} concepts omitted from O(n²) pair scan).`,
    );
  }
  if (missingStsVectorConceptIds.length > 0 && densePairsEvaluated === 0) {
    omissionParts.push(
      'Compatible local STS vectors unavailable; deterministic lexical trigram similarity used without fabricated dense scores.',
    );
  } else if (missingStsVectorConceptIds.length > 0) {
    omissionParts.push(
      `${missingStsVectorConceptIds.length} scanned concept(s) lacked compatible local STS vectors and used lexical-only comparison.`,
    );
  }

  return {
    clusters: clusters.slice(0, params.maxClusters ?? 30),
    totalActiveConcepts: activeConceptsAll.length,
    scannedConceptCount: scannedConcepts.length,
    omittedConceptCount,
    candidatePairsEvaluated,
    densePairsEvaluated,
    lexicalPairsEvaluated,
    missingStsVectorConceptIds,
    boundedScanTruncated,
    omissionSummary: omissionParts.length > 0 ? omissionParts.join(' ') : null,
  };
}

/**
 * Compatibility wrapper returning the cluster array directly for callers such as
 * ConceptGraphPanel.
 */
export function retrieveLexiconSemanticClusters(params: {
  readonly snapshot: LibrarySnapshot;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly stsScope?: EmbeddingIndexScopeKey;
  readonly focusConceptId?: string | 'all';
  readonly maxClusters?: number;
  readonly maxConceptsScanned?: number;
  readonly maxCandidatePairs?: number;
  readonly minSimilarity?: number;
}): SemanticLexiconCluster[] {
  return [...retrieveLexiconSemanticClusterReport(params).clusters];
}
