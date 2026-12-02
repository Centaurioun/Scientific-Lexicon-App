import {
  compareCodeUnits,
  type Concept,
  type ConceptLifecycleStatus,
  type Expression,
  type LibrarySnapshot,
} from '../domain/schema';
import {
  areEmbeddingScopesCompatible,
  computeScopedCosineSimilarity,
  formatEmbeddingScopeKey,
  type EmbeddingBatchRequestItem,
  type EmbeddingIndexScopeKey,
  type ValidatedEmbeddingRecord,
} from '../domain/semantic-embeddings';
import type { ReviewGroup } from './review-groups';

/**
 * PR12 — Semantic Similarity Engine
 *
 * Retrieval and recommendation layer that identifies semantically close
 * existing concepts, candidate variants, near-duplicates, and related terms.
 *
 * Supports:
 * 1. Scoped Embedding Cosine Similarity (when PR11 Gemini Embedding 2 vectors
 *    have been explicitly computed for the active session).
 * 2. Clearly labeled deterministic lexical/character-trigram similarity fallback
 *    when external embeddings have not been run or are unavailable—never
 *    fabricating embedding vectors.
 */

export type SemanticSimilaritySourceKind =
  | 'gemini-embedding-2-cosine'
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
  readonly recommendedRelationType: 'broader' | 'related';
  readonly explanation: string;
}

export interface SemanticLexiconCluster {
  readonly clusterId: string;
  readonly conceptAId: string;
  readonly conceptALabel: string;
  readonly conceptBId: string;
  readonly conceptBLabel: string;
  readonly similarity: number;
  readonly sourceKind: SemanticSimilaritySourceKind;
  readonly suggestedAction:
    | 'review-merge-or-synonym'
    | 'propose-related-link'
    | 'propose-broader-link';
  readonly explanation: string;
}

export function resolvePreferredConceptLabel(
  concept: Concept,
  expressions: readonly Expression[],
): string {
  const activePreferred = expressions.find(
    (e) => e.lifecycleStatus === 'active' && e.role === 'preferred',
  );
  if (activePreferred) return activePreferred.text;
  const anyPreferred = expressions.find((e) => e.role === 'preferred');
  if (anyPreferred) return anyPreferred.text;
  const anyActive = expressions.find((e) => e.lifecycleStatus === 'active');
  if (anyActive) return anyActive.text;
  if (concept.labels.length > 0) return concept.labels[0]!.text;
  return expressions[0]?.text ?? concept.id.slice(0, 8);
}

/**
 * Session-scoped in-memory embedding cache partitioned by strict scope key.
 * Automatically invalidates when model, version, taskType, or dimension changes.
 */
export class ScopedSemanticEmbeddingIndex {
  private activeScope: EmbeddingIndexScopeKey | null = null;
  private recordsById = new Map<string, ValidatedEmbeddingRecord>();

  constructor(initialScope?: EmbeddingIndexScopeKey | null) {
    if (initialScope) {
      this.activeScope = initialScope;
    }
  }

  public getActiveScope(): EmbeddingIndexScopeKey | null {
    return this.activeScope;
  }

  public getRecordCount(): number {
    return this.recordsById.size;
  }

  public size(): number {
    return this.recordsById.size;
  }

  public clear(): void {
    this.activeScope = null;
    this.recordsById.clear();
  }

  public upsert(record: ValidatedEmbeddingRecord): void {
    this.ingestValidatedRecords([record]);
  }

  public ingestValidatedRecords(records: readonly ValidatedEmbeddingRecord[]): void {
    for (const rec of records) {
      if (!this.activeScope) {
        this.activeScope = rec.scope;
      } else if (!areEmbeddingScopesCompatible(this.activeScope, rec.scope)) {
        this.recordsById.clear();
        this.activeScope = rec.scope;
      }
      this.recordsById.set(rec.itemId, rec);
    }
  }

  public getRecord(itemId: string): ValidatedEmbeddingRecord | undefined {
    return this.recordsById.get(itemId);
  }

  public getAllRecords(): ValidatedEmbeddingRecord[] {
    return Array.from(this.recordsById.values());
  }
}

/**
 * Builds the bounded payload of unique candidate groups and active lexicon concepts
 * to be embedded when the researcher explicitly invokes Gemini Embedding 2.
 */
export function buildEmbeddingBatchItems(
  snapshot: LibrarySnapshot,
  groups: readonly ReviewGroup[],
  maxItems = 120,
): EmbeddingBatchRequestItem[] {
  const items: EmbeddingBatchRequestItem[] = [];
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  for (const concept of snapshot.concepts) {
    if (concept.lifecycleStatus !== 'active') continue;
    if (items.length >= maxItems) break;
    const exprs = exprsByConcept.get(concept.id) ?? [];
    const label = resolvePreferredConceptLabel(concept, exprs);
    const domain = concept.subjectFields[0] ?? 'General';
    const defText = concept.definitions[0]?.text ?? '';
    items.push({
      itemId: `concept:${concept.id}`,
      surface: label,
      language: 'en',
      kind: 'lexicon-concept',
      conceptId: concept.id,
      contextHint: defText ? `${domain}: ${defText}`.trim() : domain,
    });
  }

  for (const group of groups) {
    if (items.length >= maxItems) break;
    items.push({
      itemId: `group:${group.key}`,
      surface: group.displaySurface,
      language: 'en',
      kind: 'candidate-group',
    });
  }

  return items;
}

function normalizeForTrigrams(surface: string): string {
  return surface.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildCharTrigrams(text: string): Set<string> {
  const padded = `  ${normalizeForTrigrams(text)}  `;
  const grams = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i++) {
    grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

export function computeDeterministicLexicalSimilarity(a: string, b: string): number {
  const normA = normalizeForTrigrams(a);
  const normB = normalizeForTrigrams(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const gramsA = buildCharTrigrams(normA);
  const gramsB = buildCharTrigrams(normB);
  if (gramsA.size === 0 || gramsB.size === 0) return 0;

  let intersection = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) intersection++;
  }
  const union = gramsA.size + gramsB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Retrieves top-K semantic concept matches for a candidate surface or review group.
 */
export function retrieveSemanticMatchesForSurface(params: {
  surface: string;
  groupKey?: string;
  snapshot: LibrarySnapshot;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  topK?: number;
  minSimilarity?: number;
}): SemanticConceptSuggestion[] {
  const topK = params.topK ?? 5;
  const normQuery = normalizeForTrigrams(params.surface);
  if (!normQuery) return [];

  const queryEmbedding =
    params.groupKey && params.embeddingIndex
      ? params.embeddingIndex.getRecord(`group:${params.groupKey}`)
      : undefined;

  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    if (expr.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const suggestions: SemanticConceptSuggestion[] = [];

  for (const concept of params.snapshot.concepts) {
    if (concept.lifecycleStatus !== 'active') continue;
    const exprs = exprsByConcept.get(concept.id) ?? [];
    const preferredLabel = resolvePreferredConceptLabel(concept, exprs);
    const domain = concept.subjectFields[0] ?? 'General';

    const conceptEmbedding = params.embeddingIndex?.getRecord(`concept:${concept.id}`);

    let similarity = 0;
    let sourceKind: SemanticSimilaritySourceKind = 'lexical-trigram-advisory';
    let matchedSurface = preferredLabel;

    if (
      queryEmbedding &&
      conceptEmbedding &&
      areEmbeddingScopesCompatible(queryEmbedding.scope, conceptEmbedding.scope)
    ) {
      similarity = computeScopedCosineSimilarity(queryEmbedding, conceptEmbedding);
      sourceKind = 'gemini-embedding-2-cosine';
    } else {
      similarity = computeDeterministicLexicalSimilarity(params.surface, preferredLabel);
      for (const expr of exprs) {
        const s = computeDeterministicLexicalSimilarity(params.surface, expr.text);
        if (s > similarity) {
          similarity = s;
          matchedSurface = expr.text;
        }
      }
    }

    const threshold =
      params.minSimilarity ??
      (sourceKind === 'gemini-embedding-2-cosine' ? 0.55 : 0.35);

    if (similarity < threshold) continue;

    let category: SemanticSuggestionCategory = 'broader-or-related-concept';
    let recommendedRelationType: 'broader' | 'related' = 'related';

    if (similarity >= 0.85) {
      category = 'near-duplicate-concept';
    } else if (similarity >= 0.68) {
      category = 'variant-or-synonym';
    } else {
      const queryWords = normQuery.split(/\s+/).length;
      const conceptWords = normalizeForTrigrams(preferredLabel).split(/\s+/).length;
      recommendedRelationType = queryWords > conceptWords ? 'broader' : 'related';
    }

    const sourceLabel =
      sourceKind === 'gemini-embedding-2-cosine'
        ? `Gemini Embedding 2 (${queryEmbedding?.scope.modelId})`
        : 'Deterministic Lexical Trigram Similarity';

    suggestions.push({
      conceptId: concept.id,
      preferredLabel,
      domain,
      matchedSurface,
      similarity: Number(similarity.toFixed(3)),
      sourceKind,
      category,
      recommendedRelationType,
      explanation: `${sourceLabel}: ${(similarity * 100).toFixed(1)}% match with "${matchedSurface}" (${domain}).`,
    });
  }

  suggestions.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return compareCodeUnits(a.conceptId, b.conceptId);
  });

  return suggestions.slice(0, topK);
}

/**
 * Computes pairwise semantic similarity clusters across active Lexicon concepts
 * for Lexicon Duplicate Review and PR13 Concept Graph proposed edges.
 */
export function retrieveLexiconSemanticClusters(params: {
  snapshot: LibrarySnapshot;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  maxClusters?: number;
  minSimilarity?: number;
}): SemanticLexiconCluster[] {
  const activeConcepts = params.snapshot.concepts.filter(
    (c) => (c.lifecycleStatus as ConceptLifecycleStatus) === 'active',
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
    existingRelationPairs.add(`${rel.fromConceptId}::${rel.toConceptId}`);
    existingRelationPairs.add(`${rel.toConceptId}::${rel.fromConceptId}`);
  }

  const clusters: SemanticLexiconCluster[] = [];

  for (let i = 0; i < activeConcepts.length; i++) {
    for (let j = i + 1; j < activeConcepts.length; j++) {
      const a = activeConcepts[i]!;
      const b = activeConcepts[j]!;
      const labelA = resolvePreferredConceptLabel(a, exprsByConcept.get(a.id) ?? []);
      const labelB = resolvePreferredConceptLabel(b, exprsByConcept.get(b.id) ?? []);

      const embA = params.embeddingIndex?.getRecord(`concept:${a.id}`);
      const embB = params.embeddingIndex?.getRecord(`concept:${b.id}`);

      let similarity = 0;
      let sourceKind: SemanticSimilaritySourceKind = 'lexical-trigram-advisory';

      if (embA && embB && areEmbeddingScopesCompatible(embA.scope, embB.scope)) {
        similarity = computeScopedCosineSimilarity(embA, embB);
        sourceKind = 'gemini-embedding-2-cosine';
      } else {
        similarity = computeDeterministicLexicalSimilarity(labelA, labelB);
      }

      const threshold =
        params.minSimilarity ??
        (sourceKind === 'gemini-embedding-2-cosine' ? 0.62 : 0.42);

      if (similarity < threshold) continue;

      const alreadyRelated = existingRelationPairs.has(`${a.id}::${b.id}`);
      if (alreadyRelated && similarity < 0.85) continue;

      const wordsA = labelA.trim().split(/\s+/).length;
      const wordsB = labelB.trim().split(/\s+/).length;

      let suggestedAction: SemanticLexiconCluster['suggestedAction'] = 'propose-related-link';
      if (similarity >= 0.86) {
        suggestedAction = 'review-merge-or-synonym';
      } else if (wordsA !== wordsB) {
        suggestedAction = 'propose-broader-link';
      }

      const scopeInfo =
        sourceKind === 'gemini-embedding-2-cosine' && embA
          ? `Embedding (${formatEmbeddingScopeKey(embA.scope)})`
          : 'Lexical trigram similarity';

      clusters.push({
        clusterId: `sem-cluster:${a.id}:${b.id}`,
        conceptAId: a.id,
        conceptALabel: labelA,
        conceptBId: b.id,
        conceptBLabel: labelB,
        similarity: Number(similarity.toFixed(3)),
        sourceKind,
        suggestedAction,
        explanation: `${scopeInfo}: ${(similarity * 100).toFixed(1)}% similarity between "${labelA}" and "${labelB}".`,
      });
    }
  }

  clusters.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return compareCodeUnits(a.clusterId, b.clusterId);
  });

  return clusters.slice(0, params.maxClusters ?? 30);
}
