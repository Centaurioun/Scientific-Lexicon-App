import {
  compareCodeUnits,
  type ConceptLifecycleStatus,
  type Expression,
  type LibrarySnapshot,
} from '../domain/schema';
import {
  assertValidEmbeddingScope,
  computeSymmetricStsCosine,
  formatEmbeddingRecordKey,
  SemanticEmbeddingContractError,
  type EmbeddingIndexScopeKey,
  type ValidatedEmbeddingRecord,
} from '../domain/semantic-embeddings';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  computeDeterministicLexicalSimilarity,
  resolvePreferredConceptLabel,
  retrieveHybridMatches,
  ScopedSemanticEmbeddingIndex,
  type ExactMatchTier,
} from './hybrid-retrieval';

export {
  computeDeterministicLexicalSimilarity,
  resolvePreferredConceptLabel,
  ScopedSemanticEmbeddingIndex,
};

/**
 * FC-B06A (FC06 Part A) — Generalized Local Semantic Similarity & Advisory Engine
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
  readonly preferredLabel: string;
  readonly domain: string;
  readonly matchedSurface: string;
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
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey;
  readonly queryEmbedding?: ValidatedEmbeddingRecord;
  readonly topK?: number;
  readonly minSimilarity?: number;
  readonly rrfK?: number;
}): SemanticConceptSuggestion[] {
  const trimmed = params.surface.trim();
  if (!trimmed) return [];

  const topK = params.topK ?? 5;
  const candidates = buildRetrievalCandidatesFromLibrarySnapshot(params.snapshot, {
    includeArchived: false,
    mode: 'concept',
  });

  const minLex = params.minSimilarity ?? 0.35;
  const retrieval = retrieveHybridMatches({
    query: trimmed,
    candidates,
    embeddingIndex: params.embeddingIndex,
    documentScope: params.documentScope,
    queryEmbedding: params.queryEmbedding,
    includeArchived: false,
    topK: Math.max(topK, candidates.length),
    rrfK: params.rrfK,
    minLexicalSimilarity: minLex,
    minDenseCosine: params.minSimilarity ?? 0.45,
  });

  const suggestions: SemanticConceptSuggestion[] = [];
  for (const hit of retrieval.results) {
    if (!hit.conceptId) continue;

    // Preserve lexical threshold when dense vector was absent and match wasn't exact/prefix
    const effectiveScore =
      hit.denseCosine !== null
        ? hit.denseCosine
        : (hit.lexicalScore ?? 0);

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
    } else if (
      hit.exactMatchTier !== 'none' ||
      effectiveScore >= 0.68
    ) {
      category = 'variant-or-synonym';
    }

    const domain = hit.domainContext || 'General';
    const explanation =
      sourceKind === 'local-embeddinggemma2-hybrid-rrf'
        ? `Local EmbeddingGemma 2 (${hit.denseProvenance?.backend ?? 'local'}) RRF rank #${hit.fusedRank}: dense cosine ${hit.denseCosine!.toFixed(3)}, lexical ${hit.lexicalScore !== null ? hit.lexicalScore.toFixed(3) : 'n/a'} with "${hit.matchedSurface}" (${domain}) — similarity advisory only.`
        : `${hit.advisoryStatusLabel}: lexical score ${(hit.lexicalScore ?? 0).toFixed(3)} with "${hit.matchedSurface}" (${domain}) — deterministic advisory only.`;

    suggestions.push({
      conceptId: hit.conceptId,
      preferredLabel: hit.primarySurface,
      domain,
      matchedSurface: hit.matchedSurface,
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

  return suggestions;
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
