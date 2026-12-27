import {
  buildActiveTextAssertionsByExpressionId,
  compareCodeUnits,
  isExpressionProtectedByIndex,
  type ConceptLifecycleStatus,
  type ConceptRelation,
  type ConceptRelationKind,
  type Expression,
  type LibrarySnapshot,
} from '../domain/schema';
import {
  resolvePreferredConceptLabel,
  type SemanticLexiconCluster,
} from './semantic-similarity';

/**
 * PR13 — Concept Graph Projection & Deterministic Bounded Layout Engine
 */

export interface ConceptGraphNode {
  readonly conceptId: string;
  readonly preferredLabel: string;
  readonly domain: string;
  readonly lifecycleStatus: ConceptLifecycleStatus;
  readonly mergedIntoConceptId: string | null;
  readonly isUserConfirmed: boolean;
  readonly expressionCount: number;
  readonly degree: number;
  readonly x: number;
  readonly y: number;
}

export type ConceptGraphEdgeOrigin =
  | 'approved-lexicon'
  | 'archived-lexicon'
  | 'proposed-semantic'
  | 'proposed-ai-review';

export interface ConceptGraphEdge {
  readonly edgeId: string;
  readonly relationRecord?: ConceptRelation;
  readonly fromConceptId: string;
  readonly fromLabel: string;
  readonly toConceptId: string;
  readonly toLabel: string;
  readonly relationKind: ConceptRelationKind;
  readonly origin: ConceptGraphEdgeOrigin;
  readonly similarityScore?: number;
  readonly rationale?: string;
}

export interface ConceptGraphProjection {
  readonly nodes: readonly ConceptGraphNode[];
  readonly edges: readonly ConceptGraphEdge[];
  readonly domains: readonly string[];
}

export interface ConceptGraphFilterOptions {
  readonly focusConceptId?: string | 'all';
  readonly domainFilter?: string | 'all';
  readonly relationKindFilter?: ConceptRelationKind | 'all';
  readonly includeArchived?: boolean;
  readonly includeProposedEdges?: boolean;
  readonly neighborhoodDepth?: 1 | 2 | 'all';
  readonly maxNodes?: number;
}

export function buildConceptGraphProjection(params: {
  readonly snapshot: LibrarySnapshot;
  readonly semanticClusters?: readonly SemanticLexiconCluster[];
  readonly aiProposedRelations?: ReadonlyArray<{
    readonly proposalId: string;
    readonly fromConceptId: string;
    readonly toConceptId: string;
    readonly relationKind: ConceptRelationKind;
    readonly rationale: string;
  }>;
  readonly options?: ConceptGraphFilterOptions;
}): ConceptGraphProjection {
  const opts = params.options ?? {};
  const includeArchived = opts.includeArchived ?? false;
  const includeProposedEdges = opts.includeProposedEdges ?? true;
  const maxNodes = opts.maxNodes ?? 80;

  const conceptsById = new Map(params.snapshot.concepts.map((c) => [c.id, c]));
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    if (!includeArchived && expr.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const labelByConceptId = new Map<string, string>();
  const domainByConceptId = new Map<string, string>();
  const protectedByConceptId = new Map<string, boolean>();
  const domainSet = new Set<string>();
  const activeTextAssertions = buildActiveTextAssertionsByExpressionId(params.snapshot.assertions);

  for (const concept of params.snapshot.concepts) {
    const exprs = exprsByConcept.get(concept.id) ?? [];
    labelByConceptId.set(concept.id, resolvePreferredConceptLabel(concept, exprs));
    const dom = concept.subjectFields[0] ?? 'General';
    domainByConceptId.set(concept.id, dom);
    domainSet.add(dom);
    protectedByConceptId.set(
      concept.id,
      exprs.some((e) => isExpressionProtectedByIndex(e, activeTextAssertions)),
    );
  }

  const allDomains = Array.from(domainSet).sort(compareCodeUnits);

  const edges: ConceptGraphEdge[] = [];
  const seenEdgeKeys = new Set<string>();

  for (const rel of params.snapshot.relations) {
    if (!includeArchived && rel.status !== 'active') continue;
    if (
      opts.relationKindFilter &&
      opts.relationKindFilter !== 'all' &&
      rel.kind !== opts.relationKindFilter
    ) {
      continue;
    }

    const fromConcept = conceptsById.get(rel.fromConceptId);
    const toConcept = conceptsById.get(rel.toConceptId);
    if (!fromConcept || !toConcept) continue;

    if (
      !includeArchived &&
      (fromConcept.lifecycleStatus !== 'active' || toConcept.lifecycleStatus !== 'active')
    ) {
      continue;
    }

    const edgeKey = `${rel.fromConceptId}::${rel.toConceptId}::${rel.kind}`;
    seenEdgeKeys.add(edgeKey);

    edges.push({
      edgeId: `rel:${rel.id}`,
      relationRecord: rel,
      fromConceptId: rel.fromConceptId,
      fromLabel: labelByConceptId.get(rel.fromConceptId) ?? rel.fromConceptId,
      toConceptId: rel.toConceptId,
      toLabel: labelByConceptId.get(rel.toConceptId) ?? rel.toConceptId,
      relationKind: rel.kind,
      origin: rel.status === 'active' ? 'approved-lexicon' : 'archived-lexicon',
    });
  }

  if (includeProposedEdges) {
    for (const sem of params.semanticClusters ?? []) {
      const relationKind: ConceptRelationKind = 'related';
      if (
        opts.relationKindFilter &&
        opts.relationKindFilter !== 'all' &&
        relationKind !== opts.relationKindFilter
      ) {
        continue;
      }
      const edgeKey = `${sem.conceptAId}::${sem.conceptBId}::${relationKind}`;
      const reverseKey = `${sem.conceptBId}::${sem.conceptAId}::${relationKind}`;
      if (seenEdgeKeys.has(edgeKey) || seenEdgeKeys.has(reverseKey)) continue;

      if (!conceptsById.has(sem.conceptAId) || !conceptsById.has(sem.conceptBId)) continue;

      seenEdgeKeys.add(edgeKey);
      edges.push({
        edgeId: `sem:${sem.clusterId}`,
        fromConceptId: sem.conceptAId,
        fromLabel: sem.conceptALabel,
        toConceptId: sem.conceptBId,
        toLabel: sem.conceptBLabel,
        relationKind,
        origin: 'proposed-semantic',
        similarityScore: sem.similarity,
        rationale: sem.explanation,
      });
    }

    for (const aiRel of params.aiProposedRelations ?? []) {
      if (
        opts.relationKindFilter &&
        opts.relationKindFilter !== 'all' &&
        aiRel.relationKind !== opts.relationKindFilter
      ) {
        continue;
      }
      const edgeKey = `${aiRel.fromConceptId}::${aiRel.toConceptId}::${aiRel.relationKind}`;
      if (seenEdgeKeys.has(edgeKey)) continue;

      if (!conceptsById.has(aiRel.fromConceptId) || !conceptsById.has(aiRel.toConceptId)) {
        continue;
      }

      seenEdgeKeys.add(edgeKey);
      edges.push({
        edgeId: `ai:${aiRel.proposalId}`,
        fromConceptId: aiRel.fromConceptId,
        fromLabel: labelByConceptId.get(aiRel.fromConceptId) ?? aiRel.fromConceptId,
        toConceptId: aiRel.toConceptId,
        toLabel: labelByConceptId.get(aiRel.toConceptId) ?? aiRel.toConceptId,
        relationKind: aiRel.relationKind,
        origin: 'proposed-ai-review',
        rationale: aiRel.rationale,
      });
    }
  }

  let eligibleConcepts = params.snapshot.concepts.filter((c) => {
    if (!includeArchived && c.lifecycleStatus !== 'active') return false;
    const dom = domainByConceptId.get(c.id) ?? 'General';
    if (opts.domainFilter && opts.domainFilter !== 'all' && dom !== opts.domainFilter) {
      return false;
    }
    return true;
  });

  if (
    opts.focusConceptId &&
    opts.focusConceptId !== 'all' &&
    opts.neighborhoodDepth &&
    opts.neighborhoodDepth !== 'all'
  ) {
    const focusId = opts.focusConceptId;
    const allowedIds = new Set<string>([focusId]);
    const depth = opts.neighborhoodDepth;

    for (let step = 0; step < depth; step++) {
      const currentLayer = Array.from(allowedIds);
      for (const edge of edges) {
        if (currentLayer.includes(edge.fromConceptId)) allowedIds.add(edge.toConceptId);
        if (currentLayer.includes(edge.toConceptId)) allowedIds.add(edge.fromConceptId);
      }
    }
    eligibleConcepts = eligibleConcepts.filter((c) => allowedIds.has(c.id));
  }

  eligibleConcepts = eligibleConcepts.slice(0, maxNodes);
  const includedIds = new Set(eligibleConcepts.map((c) => c.id));

  const filteredEdges = edges.filter(
    (e) => includedIds.has(e.fromConceptId) && includedIds.has(e.toConceptId),
  );

  const degreeByConcept = new Map<string, number>();
  for (const edge of filteredEdges) {
    degreeByConcept.set(edge.fromConceptId, (degreeByConcept.get(edge.fromConceptId) ?? 0) + 1);
    degreeByConcept.set(edge.toConceptId, (degreeByConcept.get(edge.toConceptId) ?? 0) + 1);
  }

  const centerX = 420;
  const centerY = 260;
  const sortedConcepts = [...eligibleConcepts].sort((a, b) => {
    if (opts.focusConceptId && a.id === opts.focusConceptId) return -1;
    if (opts.focusConceptId && b.id === opts.focusConceptId) return 1;
    const degDiff = (degreeByConcept.get(b.id) ?? 0) - (degreeByConcept.get(a.id) ?? 0);
    if (degDiff !== 0) return degDiff;
    return compareCodeUnits(a.id, b.id);
  });

  const nodes: ConceptGraphNode[] = sortedConcepts.map((concept, idx) => {
    let x = centerX;
    let y = centerY;

    if (idx > 0) {
      const ring = idx <= 8 ? 1 : idx <= 24 ? 2 : 3;
      const ringRadius = ring === 1 ? 135 : ring === 2 ? 215 : 245;
      const ringStart = ring === 1 ? 1 : ring === 2 ? 9 : 25;
      const ringCap =
        ring === 1
          ? Math.min(8, sortedConcepts.length - 1)
          : ring === 2
            ? Math.min(16, Math.max(1, sortedConcepts.length - 9))
            : Math.max(1, sortedConcepts.length - 25);
      const posInRing = idx - ringStart;
      const angle = (2 * Math.PI * posInRing) / Math.max(1, ringCap) - Math.PI / 2;
      x = Math.round(centerX + ringRadius * Math.cos(angle));
      y = Math.round(centerY + ringRadius * Math.sin(angle));
    }

    return {
      conceptId: concept.id,
      preferredLabel: labelByConceptId.get(concept.id) ?? concept.id.slice(0, 8),
      domain: domainByConceptId.get(concept.id) ?? 'General',
      lifecycleStatus: concept.lifecycleStatus,
      mergedIntoConceptId: concept.mergedIntoConceptId,
      isUserConfirmed: protectedByConceptId.get(concept.id) ?? false,
      expressionCount: (exprsByConcept.get(concept.id) ?? []).length,
      degree: degreeByConcept.get(concept.id) ?? 0,
      x,
      y,
    };
  });

  return {
    nodes,
    edges: filteredEdges,
    domains: allDomains,
  };
}
