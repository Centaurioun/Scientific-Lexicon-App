import type { DiscoverAiPacketLexiconConceptSummary } from '../../domain/discover-ai-review';
import {
  compareCodeUnits,
  isExpressionProtected,
  type Expression,
  type LibrarySnapshot,
} from '../../domain/schema';
import {
  areEmbeddingSpacesCompatible,
  assertValidEmbeddingScope,
  formatEmbeddingRecordKey,
  type EmbeddingIndexScopeKey,
  type ValidatedEmbeddingRecord,
} from '../../domain/semantic-embeddings';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  computeDeterministicLexicalSimilarity,
  evaluateExactMatchTier,
  resolveCandidateSurfaceLanguageSpecs,
  retrieveHybridMatches,
  type ExactMatchTier,
  type HybridRetrievalCandidate,
  type ScopedSemanticEmbeddingIndex,
} from '../hybrid-retrieval';
import type { ReviewGroup } from '../review-groups';
import { resolvePreferredConceptLabel } from '../semantic-similarity';
import {
  MAX_AI_CONTEXT_HYBRID_QUERIES_PER_PACKET,
  type DiscoverAiLexiconContextRetrievalSummary,
  type PreparedLexiconContextEntry,
  type PreparedLexiconContextInventory,
} from './contracts';

/**
 * Pre-builds the active Lexicon retrieval candidate inventory and summary lookup once
 * per snapshot so multi-packet AI review planning avoids repeating O(library) work per slice.
 */
export function prepareLexiconContextInventory(
  snapshot: LibrarySnapshot,
): PreparedLexiconContextInventory {
  const retrievalCandidates = buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
    includeArchived: false,
    mode: 'concept',
  });
  const candidateByConceptId = new Map<string, HybridRetrievalCandidate>();
  for (const cand of retrievalCandidates) {
    if (cand.conceptId) {
      candidateByConceptId.set(cand.conceptId, cand);
    }
  }

  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    if (expr.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const entries: PreparedLexiconContextEntry[] = [];
  const entryByConceptId = new Map<string, PreparedLexiconContextEntry>();

  for (const concept of snapshot.concepts) {
    if (concept.lifecycleStatus !== 'active') continue;
    const exprs = exprsByConcept.get(concept.id) ?? [];
    const preferredLabel = resolvePreferredConceptLabel(concept, exprs);
    const hasProtectedExpressions = exprs.some((e) =>
      isExpressionProtected(e, snapshot.assertions),
    );
    const exprTexts = exprs.map((e) => e.text);
    const recordKey = formatEmbeddingRecordKey('lexicon-concept', concept.id);
    const retrievalCandidate: HybridRetrievalCandidate =
      candidateByConceptId.get(concept.id) ?? {
        recordKey,
        resultIdentityKey: recordKey,
        kind: 'lexicon-concept',
        itemType: 'lexicon-concept',
        itemId: concept.id,
        conceptId: concept.id,
        primarySurface: preferredLabel,
        aliases: exprTexts.filter((t) => t !== preferredLabel),
        domainContext: concept.subjectFields.join(', ') || 'General',
        definitionText: concept.definitions.map((d) => d.text).join(' '),
        language: 'undetermined',
        lifecycleStatus: concept.lifecycleStatus,
        archived: false,
        protectedForm: hasProtectedExpressions,
      };

    const subjectFieldTokens = new Set<string>();
    for (const sf of concept.subjectFields) {
      for (const tok of sf.toLowerCase().split(/[^a-z0-9ğüşıöç]+/i)) {
        if (tok.length >= 3) subjectFieldTokens.add(tok);
      }
    }

    const expressionTokens = new Set<string>();
    for (const text of exprTexts) {
      for (const tok of text.toLowerCase().split(/[^a-z0-9ğüşıöçα-ω+-]+/i)) {
        if (tok.length >= 2) expressionTokens.add(tok);
      }
    }

    const entry: PreparedLexiconContextEntry = {
      conceptId: concept.id,
      summary: {
        conceptId: concept.id,
        preferredLabel,
        subjectFields: concept.subjectFields,
        lifecycleStatus: concept.lifecycleStatus,
        hasProtectedExpressions,
        expressions: exprTexts.slice(0, 8),
      },
      retrievalCandidate,
      subjectFieldTokens,
      expressionTokens,
    };

    entries.push(entry);
    entryByConceptId.set(concept.id, entry);
  }

  return {
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    entries,
    retrievalCandidates,
    entryByConceptId,
  };
}

function collectGroupRetrievalSignals(
  groups: readonly ReviewGroup[],
  researchField?: string,
): {
  readonly directMatchedConceptIds: ReadonlySet<string>;
  readonly uniqueSurfaces: readonly string[];
  readonly candidateTokens: ReadonlySet<string>;
  readonly researchFieldTokens: ReadonlySet<string>;
} {
  const directMatchedConceptIds = new Set<string>();
  const uniqueSurfaces: string[] = [];
  const seenSurfaces = new Set<string>();
  const candidateTokens = new Set<string>();

  for (const group of groups) {
    const trimmed = group.displaySurface.trim();
    if (trimmed && !seenSurfaces.has(trimmed)) {
      seenSurfaces.add(trimmed);
      uniqueSurfaces.push(trimmed);
    }
    for (const tok of trimmed.toLowerCase().split(/[^a-z0-9ğüşıöçα-ω+-]+/i)) {
      if (tok.length >= 2) candidateTokens.add(tok);
    }
    for (const occ of group.occurrences) {
      for (const cid of occ.conceptIds) {
        directMatchedConceptIds.add(cid);
      }
    }
  }

  const researchFieldTokens = new Set<string>(
    (researchField ?? '')
      .toLowerCase()
      .split(/[^a-z0-9ğüşıöç]+/i)
      .filter((t) => t.length >= 3),
  );

  return {
    directMatchedConceptIds,
    uniqueSurfaces,
    candidateTokens,
    researchFieldTokens,
  };
}

function validateRetrievalDocumentScope(params: {
  readonly documentScope: EmbeddingIndexScopeKey | null | undefined;
  readonly snapshotLibraryGeneration: string;
}): {
  readonly validDocScope: EmbeddingIndexScopeKey | null;
  readonly fallbackReason: string | null;
} {
  let validDocScope: EmbeddingIndexScopeKey | null = params.documentScope ?? null;
  let fallbackReason: string | null = null;
  if (validDocScope) {
    try {
      assertValidEmbeddingScope(validDocScope);
      const docGen = (
        validDocScope as EmbeddingIndexScopeKey & {
          readonly libraryGeneration?: string;
        }
      ).libraryGeneration;
      if (validDocScope.taskProfile !== 'retrieval-document') {
        fallbackReason = `Document scope taskProfile "${validDocScope.taskProfile}" is not "retrieval-document"; using exact/lexical retrieval.`;
        validDocScope = null;
      } else if (docGen && docGen !== params.snapshotLibraryGeneration) {
        fallbackReason = `Document scope generation "${docGen}" does not match active generation "${params.snapshotLibraryGeneration}"; using exact/lexical retrieval.`;
        validDocScope = null;
      }
    } catch (err) {
      fallbackReason =
        err instanceof Error
          ? err.message
          : 'Document embedding scope is invalid; using exact/lexical retrieval.';
      validDocScope = null;
    }
  }
  return { validDocScope, fallbackReason };
}

function accumulateDenseHybridQueryScores(params: {
  readonly uniqueSurfaces: readonly string[];
  readonly totalEligibleActiveConcepts: number;
  readonly denseIndexedConceptCount: number;
  readonly retrievalCandidates: readonly HybridRetrievalCandidate[];
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly validDocScope: EmbeddingIndexScopeKey | null;
  readonly queryEmbeddingsBySurface?: ReadonlyMap<string, ValidatedEmbeddingRecord>;
  readonly initialFallbackReason: string | null;
}): {
  readonly rrfScoreByConceptId: ReadonlyMap<string, number>;
  readonly bestDenseCosineByConceptId: ReadonlyMap<string, number>;
  readonly queryVectorsUsedCount: number;
  readonly fallbackReason: string | null;
} {
  const rrfScoreByConceptId = new Map<string, number>();
  const bestDenseCosineByConceptId = new Map<string, number>();
  let queryVectorsUsedCount = 0;
  let fallbackReason = params.initialFallbackReason;

  if (
    params.embeddingIndex &&
    params.validDocScope &&
    params.denseIndexedConceptCount > 0 &&
    params.queryEmbeddingsBySurface &&
    params.queryEmbeddingsBySurface.size > 0
  ) {
    for (const surface of params.uniqueSurfaces) {
      if (queryVectorsUsedCount >= MAX_AI_CONTEXT_HYBRID_QUERIES_PER_PACKET) {
        break;
      }
      const qVec = params.queryEmbeddingsBySurface.get(surface);
      if (!qVec) continue;
      try {
        assertValidEmbeddingScope(qVec.scope);
        if (qVec.scope.taskProfile !== 'retrieval-query') {
          fallbackReason = `Query vector taskProfile "${qVec.scope.taskProfile}" is not "retrieval-query"; dense vector ignored.`;
          continue;
        }
        if (!areEmbeddingSpacesCompatible(qVec.scope.space, params.validDocScope.space)) {
          fallbackReason = `Query vector backend/space "${qVec.scope.space.backend}" does not match document scope "${params.validDocScope.space.backend}"; dense vector ignored.`;
          continue;
        }
      } catch (err) {
        fallbackReason =
          err instanceof Error
            ? err.message
            : 'Query vector space is incompatible with document scope; dense vector ignored.';
        continue;
      }

      const hybrid = retrieveHybridMatches({
        query: surface,
        candidates: params.retrievalCandidates,
        embeddingIndex: params.embeddingIndex,
        documentScope: params.validDocScope,
        queryEmbedding: qVec,
        includeArchived: false,
        includeContextLexicalFields: true,
        topK: Math.min(30, params.totalEligibleActiveConcepts),
        minLexicalSimilarity: 0.3,
        minDenseCosine: 0.35,
      });

      if (hybrid.mode === 'hybrid-rrf') {
        queryVectorsUsedCount += 1;
        for (const hit of hybrid.results) {
          if (!hit.conceptId) continue;
          const prevRrf = rrfScoreByConceptId.get(hit.conceptId) ?? 0;
          if (hit.rrfScore > prevRrf) {
            rrfScoreByConceptId.set(hit.conceptId, hit.rrfScore);
          }
          if (hit.denseCosine !== null) {
            const prevCos = bestDenseCosineByConceptId.get(hit.conceptId) ?? -1;
            if (hit.denseCosine > prevCos) {
              bestDenseCosineByConceptId.set(hit.conceptId, hit.denseCosine);
            }
          }
        }
      }
    }
  }

  return {
    rrfScoreByConceptId,
    bestDenseCosineByConceptId,
    queryVectorsUsedCount,
    fallbackReason,
  };
}

function scorePreparedLexiconEntry(params: {
  readonly entry: PreparedLexiconContextEntry;
  readonly directMatchedConceptIds: ReadonlySet<string>;
  readonly uniqueSurfaces: readonly string[];
  readonly candidateTokens: ReadonlySet<string>;
  readonly researchFieldTokens: ReadonlySet<string>;
  readonly rrfScoreByConceptId: ReadonlyMap<string, number>;
  readonly bestDenseCosineByConceptId: ReadonlyMap<string, number>;
}): {
  readonly isDirectMatched: boolean;
  readonly bestExactTier: ExactMatchTier;
  readonly bestExactRank: number;
  readonly advisoryRelevanceScore: number;
  readonly summary: DiscoverAiPacketLexiconConceptSummary;
} {
  const { entry } = params;
  const isDirectMatched = params.directMatchedConceptIds.has(entry.conceptId);

  const cand = entry.retrievalCandidate;
  const candSurfaces = [cand.primarySurface, ...cand.aliases];
  const candSurfaceLanguages = resolveCandidateSurfaceLanguageSpecs(cand);
  const isCaseSensitiveScientificOrProtected =
    cand.protectedForm ||
    (/^[A-Za-z0-9α-ωΑ-Ω+-]{1,6}$/.test(cand.primarySurface) &&
      /[A-Z]/.test(cand.primarySurface));
  let bestExactTier: ExactMatchTier = 'none';
  let bestExactRank = 0;

  for (const surface of params.uniqueSurfaces) {
    const evalRes = evaluateExactMatchTier(
      surface,
      candSurfaces,
      cand.language,
      candSurfaceLanguages,
    );
    // Do not promote case-folded short/protected scientific tokens (e.g. P53 vs p53, CO vs Co) to exact surface tier
    const effectivePriority =
      isCaseSensitiveScientificOrProtected &&
      (evalRes.tier === 'case-insensitive-scientific' ||
        evalRes.tier === 'case-insensitive-substring')
        ? 0
        : evalRes.priority;
    if (effectivePriority > bestExactRank) {
      bestExactRank = effectivePriority;
      bestExactTier = evalRes.tier;
      if (effectivePriority === 5) break; // maximum exact-case-unicode tier
    }
  }

  let tokenOverlapCount = 0;
  for (const tok of entry.expressionTokens) {
    if (params.candidateTokens.has(tok)) {
      tokenOverlapCount += 1;
    }
  }

  let bestLexicalSim = 0;
  if (bestExactRank > 0 || tokenOverlapCount > 0 || params.uniqueSurfaces.length <= 24) {
    for (const surface of params.uniqueSurfaces) {
      const primarySim = computeDeterministicLexicalSimilarity(
        surface,
        cand.primarySurface,
        candSurfaceLanguages[0] ?? cand.language,
      );
      if (primarySim > bestLexicalSim) bestLexicalSim = primarySim;
      for (let aliasIdx = 0; aliasIdx < cand.aliases.length; aliasIdx++) {
        const alias = cand.aliases[aliasIdx]!;
        const aliasSim = computeDeterministicLexicalSimilarity(
          surface,
          alias,
          candSurfaceLanguages[aliasIdx + 1] ?? cand.language,
        );
        if (aliasSim > bestLexicalSim) bestLexicalSim = aliasSim;
      }
      if (cand.definitionText) {
        const defSim =
          computeDeterministicLexicalSimilarity(
            surface,
            cand.definitionText,
            cand.language,
          ) * 0.85;
        if (defSim > bestLexicalSim) bestLexicalSim = defSim;
      }
    }
  }

  let fieldMatchBonus = 0;
  if (params.researchFieldTokens.size > 0 && entry.subjectFieldTokens.size > 0) {
    for (const tok of entry.subjectFieldTokens) {
      if (params.researchFieldTokens.has(tok)) {
        fieldMatchBonus = 60;
        break;
      }
    }
  }

  const rrfScore = params.rrfScoreByConceptId.get(entry.conceptId) ?? 0;
  const denseCosine = params.bestDenseCosineByConceptId.get(entry.conceptId) ?? null;

  // Strict hierarchical priority:
  // 1. Direct occurrence conceptId match
  // 2. Scientific exact match tier (exact-case-unicode > case-insensitive-scientific > exact-prefix > exact-substring > case-insensitive-substring)
  //    Protected forms (p53 vs P53, Co vs CO) never receive case-folded exact tier promotion!
  // 3. Hybrid RRF + deterministic lexical similarity + token overlap + researchField context
  const advisoryRelevanceScore =
    rrfScore * 1200 +
    (denseCosine !== null ? denseCosine * 120 : 0) +
    bestLexicalSim * 100 +
    Math.min(4, tokenOverlapCount) * 25 +
    fieldMatchBonus;

  return {
    isDirectMatched,
    bestExactTier,
    bestExactRank,
    advisoryRelevanceScore,
    summary: entry.summary,
  };
}

/**
 * Retrieves relevant Lexicon concept summaries across the ENTIRE active Lexicon snapshot
 * (never blindly truncating via `.slice(0, 120)` before relevance scoring — TF-03)
 * using the shared hybrid retrieval contract:
 * 1. Direct matched concept IDs (`occ.conceptIds`) rank first.
 * 2. Exact scientific surface matches (`evaluateExactMatchTier`, preserving `p53`/`P53`,
 *    `Co`/`CO`, `CD4+`/`CD4++`, `TNF-α`, and Turkish `İ/I/ı/i` without promoting folded
 *    protected forms to exact match) rank before advisory lexical/semantic neighbors.
 * 3. Optional compatible local EmbeddingGemma 2 hybrid RRF (`k = 60`) and deterministic
 *    lexical/domain context signals rank remaining concepts across the full active inventory.
 */
export function retrieveRelevantLexiconContextForGroupsWithSummary(params: {
  readonly groups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
  readonly maxConcepts?: number;
  readonly researchField?: string;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
  readonly queryEmbeddingsBySurface?: ReadonlyMap<string, ValidatedEmbeddingRecord>;
  readonly preparedInventory?: PreparedLexiconContextInventory;
}): {
  readonly concepts: DiscoverAiPacketLexiconConceptSummary[];
  readonly summary: DiscoverAiLexiconContextRetrievalSummary;
} {
  const maxConcepts = params.maxConcepts ?? 120;
  const inventory =
    params.preparedInventory &&
    params.preparedInventory.libraryGeneration === params.snapshot.libraryGeneration &&
    params.preparedInventory.libraryRevision === params.snapshot.libraryRevision
      ? params.preparedInventory
      : prepareLexiconContextInventory(params.snapshot);

  const totalEligibleActiveConcepts = inventory.entries.length;
  if (totalEligibleActiveConcepts === 0) {
    return {
      concepts: [],
      summary: {
        mode: 'exact-and-lexical-only',
        totalEligibleActiveConcepts: 0,
        attachedConceptCount: 0,
        directMatchedConceptCount: 0,
        exactSurfaceMatchedConceptCount: 0,
        denseIndexedConceptCount: 0,
        denseMissingConceptCount: 0,
        queryVectorsUsedCount: 0,
        unprocessedOrOmittedConceptCount: 0,
        fallbackReason: null,
      },
    };
  }

  const {
    directMatchedConceptIds,
    uniqueSurfaces,
    candidateTokens,
    researchFieldTokens,
  } = collectGroupRetrievalSignals(params.groups, params.researchField);

  const { validDocScope, fallbackReason: docScopeFallbackReason } =
    validateRetrievalDocumentScope({
      documentScope: params.documentScope,
      snapshotLibraryGeneration: params.snapshot.libraryGeneration,
    });

  let denseIndexedConceptCount = 0;
  if (params.embeddingIndex && validDocScope) {
    for (const entry of inventory.entries) {
      const rec = params.embeddingIndex.getRecordByKey(
        validDocScope,
        formatEmbeddingRecordKey('lexicon-concept', entry.conceptId),
      );
      if (rec) denseIndexedConceptCount += 1;
    }
  }
  const denseMissingConceptCount = Math.max(
    0,
    totalEligibleActiveConcepts - denseIndexedConceptCount,
  );

  const {
    rrfScoreByConceptId,
    bestDenseCosineByConceptId,
    queryVectorsUsedCount,
    fallbackReason,
  } = accumulateDenseHybridQueryScores({
    uniqueSurfaces,
    totalEligibleActiveConcepts,
    denseIndexedConceptCount,
    retrievalCandidates: inventory.retrievalCandidates,
    embeddingIndex: params.embeddingIndex,
    validDocScope,
    queryEmbeddingsBySurface: params.queryEmbeddingsBySurface,
    initialFallbackReason: docScopeFallbackReason,
  });

  let directMatchedConceptCount = 0;
  let exactSurfaceMatchedConceptCount = 0;

  const scored = inventory.entries.map((entry) => {
    const item = scorePreparedLexiconEntry({
      entry,
      directMatchedConceptIds,
      uniqueSurfaces,
      candidateTokens,
      researchFieldTokens,
      rrfScoreByConceptId,
      bestDenseCosineByConceptId,
    });
    if (item.isDirectMatched) {
      directMatchedConceptCount += 1;
    }
    if (item.bestExactRank >= 3) {
      exactSurfaceMatchedConceptCount += 1;
    }
    return item;
  });

  scored.sort((a, b) => {
    if (a.isDirectMatched !== b.isDirectMatched) {
      return a.isDirectMatched ? -1 : 1;
    }
    if (b.bestExactRank !== a.bestExactRank) {
      return b.bestExactRank - a.bestExactRank;
    }
    if (Math.abs(b.advisoryRelevanceScore - a.advisoryRelevanceScore) > 1e-6) {
      return b.advisoryRelevanceScore - a.advisoryRelevanceScore;
    }
    const labelCmp = compareCodeUnits(
      a.summary.preferredLabel,
      b.summary.preferredLabel,
    );
    if (labelCmp !== 0) return labelCmp;
    return compareCodeUnits(a.summary.conceptId, b.summary.conceptId);
  });

  const selectedSummaries = scored.slice(0, maxConcepts).map((item) => item.summary);
  const mode: 'hybrid-rrf' | 'exact-and-lexical-only' =
    queryVectorsUsedCount > 0 && denseIndexedConceptCount > 0
      ? 'hybrid-rrf'
      : 'exact-and-lexical-only';

  return {
    concepts: selectedSummaries,
    summary: {
      mode,
      totalEligibleActiveConcepts,
      attachedConceptCount: selectedSummaries.length,
      directMatchedConceptCount,
      exactSurfaceMatchedConceptCount,
      denseIndexedConceptCount,
      denseMissingConceptCount,
      queryVectorsUsedCount,
      unprocessedOrOmittedConceptCount: Math.max(
        0,
        totalEligibleActiveConcepts - selectedSummaries.length,
      ),
      fallbackReason,
    },
  };
}

/**
 * Retrieves relevant Lexicon concept summaries across the ENTIRE active Lexicon snapshot
 * (never blindly truncating via `.slice(0, 120)` before relevance scoring — TF-03).
 */
export function retrieveRelevantLexiconContextForGroups(params: {
  readonly groups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
  readonly maxConcepts?: number;
  readonly researchField?: string;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
  readonly queryEmbeddingsBySurface?: ReadonlyMap<string, ValidatedEmbeddingRecord>;
  readonly preparedInventory?: PreparedLexiconContextInventory;
}): DiscoverAiPacketLexiconConceptSummary[] {
  return [
    ...retrieveRelevantLexiconContextForGroupsWithSummary(params).concepts,
  ];
}
