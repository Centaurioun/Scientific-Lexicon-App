import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  DEFAULT_RRF_K,
  retrieveHybridMatches,
  type RetrievalCandidateRecord,
  type ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import type { Concept, LibrarySnapshot } from '@/domain/schema';
import { areEmbeddingSpacesCompatible, type EmbeddingIndexScopeKey, type ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import {
  isAllowedWorkspaceRoute, SETTINGS_PANEL_KEYS,
  type AllowedWorkspaceRoute, type GlobalNavigationIntent, type GlobalSearchCategory,
  type GlobalSearchCollectionAvailability, type GlobalSearchInventorySources,
  type GlobalSearchResponse, type GlobalSearchResultItem, type TargetValidationResult,
} from './global-search-types';

export const MAX_GLOBAL_SEARCH_QUERY_LENGTH = 200 as const;
export const DEFAULT_GLOBAL_SEARCH_PAGE_SIZE = 24 as const;

export function sanitizeGlobalSearchQuery(raw: string): string {
  return typeof raw === 'string' ? raw.slice(0, MAX_GLOBAL_SEARCH_QUERY_LENGTH) : '';
}

export function resolveCollectionAvailability(
  sources: GlobalSearchInventorySources,
): GlobalSearchCollectionAvailability {
  const lexiconUnavailable = Boolean(sources.libraryError) || sources.librarySnapshot === null;
  const lexiconHasItems =
    sources.librarySnapshot !== null &&
    (sources.librarySnapshot.concepts.length > 0 ||
      sources.librarySnapshot.expressions.length > 0);

  const phrasebankUnavailable = Boolean(sources.phrasebankError);
  const phrasebankHasItems =
    sources.phrasebankRecord !== null &&
    (sources.phrasebankRecord.snapshot.phrases.length > 0 ||
      sources.phrasebankRecord.snapshot.rules.length > 0);

  const discoverHasItems =
    sources.activeRun !== null && sources.discoverGroups.length > 0;

  const hasSessionDocs =
    sources.sharedSource !== null || sources.sharedTarget !== null;
  const hasRetainedDocs =
    sources.librarySnapshot !== null && sources.librarySnapshot.documents.length > 0;

  let documentsStatus: GlobalSearchCollectionAvailability['documents'] = 'empty';
  if (hasSessionDocs || hasRetainedDocs) {
    documentsStatus = 'ready';
  } else if (lexiconUnavailable) {
    documentsStatus = 'unavailable';
  }

  return {
    lexicon: lexiconUnavailable ? 'unavailable' : lexiconHasItems ? 'ready' : 'empty',
    lexiconError: sources.libraryError ?? null,
    phrasebank: phrasebankUnavailable
      ? 'unavailable'
      : phrasebankHasItems
        ? 'ready'
        : 'empty',
    phrasebankError: sources.phrasebankError ?? null,
    discover: discoverHasItems ? 'ready' : 'empty',
    documents: documentsStatus,
    retainedDocumentsUnavailable: lexiconUnavailable,
    navigation: 'ready',
  };
}

export interface GlobalSearchSnapshotIndex {
  readonly snapshot: LibrarySnapshot;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly conceptsRef: LibrarySnapshot['concepts'];
  readonly expressionsRef: LibrarySnapshot['expressions'];
  readonly assertionsRef: LibrarySnapshot['assertions'];
  readonly conceptCount: number;
  readonly expressionCount: number;
  readonly assertionCount: number;
  readonly includeArchived: boolean;
  readonly retrievalCandidates: readonly RetrievalCandidateRecord[];
  readonly conceptsById: ReadonlyMap<string, Concept>;
  readonly conceptArchivedById: ReadonlyMap<string, boolean>;
  readonly expressionArchivedById: ReadonlyMap<string, boolean>;
  readonly archivedExcludedCount: number;
}

export function isGlobalSearchSnapshotIndexValid(
  index: GlobalSearchSnapshotIndex | null | undefined,
  snapshot: LibrarySnapshot,
  includeArchived: boolean,
): index is GlobalSearchSnapshotIndex {
  if (!index) return false;
  return (
    index.snapshot === snapshot &&
    index.includeArchived === includeArchived &&
    index.libraryGeneration === snapshot.libraryGeneration &&
    index.libraryRevision === snapshot.libraryRevision &&
    index.conceptsRef === snapshot.concepts &&
    index.expressionsRef === snapshot.expressions &&
    index.assertionsRef === snapshot.assertions &&
    index.conceptCount === snapshot.concepts.length &&
    index.expressionCount === snapshot.expressions.length &&
    index.assertionCount === snapshot.assertions.length
  );
}

export function buildGlobalSearchSnapshotIndex(
  snapshot: LibrarySnapshot,
  includeArchived: boolean = false,
): GlobalSearchSnapshotIndex {
  const retrievalCandidates: readonly RetrievalCandidateRecord[] = Object.freeze([
    ...buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      includeArchived,
      mode: 'concept',
    }),
    ...buildRetrievalCandidatesFromLibrarySnapshot(snapshot, {
      includeArchived,
      mode: 'expression',
    }),
  ]);

  const conceptsById = new Map<string, Concept>();
  const conceptArchivedById = new Map<string, boolean>();
  let archivedExcludedCount = 0;

  for (const concept of snapshot.concepts) {
    conceptsById.set(concept.id, concept);
    const isArchived = concept.lifecycleStatus !== 'active';
    conceptArchivedById.set(concept.id, isArchived);
    if (!includeArchived && concept.lifecycleStatus !== 'merged' && isArchived) {
      archivedExcludedCount++;
    }
  }

  const expressionArchivedById = new Map<string, boolean>();
  for (const expr of snapshot.expressions) {
    const parent = conceptsById.get(expr.conceptId);
    const parentArchived = Boolean(conceptArchivedById.get(expr.conceptId));
    const isArchived = expr.lifecycleStatus !== 'active' || parentArchived;
    expressionArchivedById.set(expr.id, isArchived);
    if (
      !includeArchived &&
      parent &&
      parent.lifecycleStatus !== 'merged' &&
      !(expr.lifecycleStatus === 'active' && parent.lifecycleStatus === 'active')
    ) {
      archivedExcludedCount++;
    }
  }

  return Object.freeze({
    snapshot,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    conceptsRef: snapshot.concepts,
    expressionsRef: snapshot.expressions,
    assertionsRef: snapshot.assertions,
    conceptCount: snapshot.concepts.length,
    expressionCount: snapshot.expressions.length,
    assertionCount: snapshot.assertions.length,
    includeArchived,
    retrievalCandidates,
    conceptsById,
    conceptArchivedById,
    expressionArchivedById,
    archivedExcludedCount,
  });
}

export interface ExecuteGlobalSearchParams {
  readonly query: string;
  readonly sources: GlobalSearchInventorySources;
  readonly category?: GlobalSearchCategory;
  readonly includeArchived?: boolean;
  readonly limit?: number;
  readonly rrfK?: number;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey;
  readonly queryEmbedding?: ValidatedEmbeddingRecord;
  readonly semanticEnabled?: boolean;
  readonly snapshotIndex?: GlobalSearchSnapshotIndex | null;
}


/** Header search is exclusively saved Lexicon terminology. The broader typed navigation
 * union is retained for internal guarded navigation, never as a retrieval candidate source.
 * Ranking is unchanged; scope restriction happens before RRF, counts and pagination.
 */
export function executeGlobalSearch(params: ExecuteGlobalSearchParams): GlobalSearchResponse {
  const query = sanitizeGlobalSearchQuery(params.query);
  const trimmedQuery = query.trim();
  const availability = resolveCollectionAvailability(params.sources);
  const categoryCounts: Record<GlobalSearchCategory,number> = {
    all:0, lexicon:0, phrasebank:0, discover:0, documents:0, navigation:0,
  };
  const empty: GlobalSearchResponse = {query,isEmptyQuery:!trimmedQuery,mode:'exact-and-lexical-only',
    spaceIdentity:null,availability,items:[],totalMatchedCount:0,hasMore:false,
    categoryCounts,archivedExcludedCount:0,retrievalCoverage:null};
  const snapshot = params.sources.librarySnapshot;
  if (!trimmedQuery || !snapshot || availability.lexicon === 'unavailable' ||
      (params.category && params.category !== 'all' && params.category !== 'lexicon')) return empty;
  const includeArchived = params.includeArchived ?? false;
  const snapshotIndex = isGlobalSearchSnapshotIndexValid(
    params.snapshotIndex,
    snapshot,
    includeArchived,
  )
    ? params.snapshotIndex
    : buildGlobalSearchSnapshotIndex(snapshot, includeArchived);
  const {
    retrievalCandidates,
    conceptsById,
    conceptArchivedById,
    expressionArchivedById,
    archivedExcludedCount,
  } = snapshotIndex;
  const useDense = Boolean(params.semanticEnabled && params.queryEmbedding && params.embeddingIndex &&
    params.documentScope && params.documentScope.taskProfile === 'retrieval-document' &&
    params.queryEmbedding.scope.taskProfile === 'retrieval-query' &&
    areEmbeddingSpacesCompatible(params.queryEmbedding.scope.space,params.documentScope.space));
  const hybrid = retrieveHybridMatches({
    query:trimmedQuery,candidates:retrievalCandidates,includeArchived,
    includeContextLexicalFields:true,topK:Math.max(retrievalCandidates.length,1),
    rrfK:params.rrfK ?? DEFAULT_RRF_K,
    embeddingIndex:useDense?params.embeddingIndex:undefined,
    documentScope:useDense?params.documentScope:undefined,
    queryEmbedding:useDense?params.queryEmbedding:undefined,
  });
  const pageLimit = Math.max(1, params.limit ?? DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
  const pageItems: GlobalSearchResultItem[] = [];
  let totalMatchedCount = 0;

  for (const item of hybrid.results) {
    const isConcept = item.kind === 'lexicon-concept';
    const isExpression = item.kind === 'lexicon-expression' && Boolean(item.conceptId);
    if (!isConcept && !isExpression) continue;

    totalMatchedCount++;
    if (pageItems.length >= pageLimit) continue;

    if (isConcept) {
      const isArch = conceptArchivedById.get(item.itemId) ?? false;
      const snippet = item.definitionText
        ? `${item.domainContext} · ${item.definitionText.slice(0, 120)}`
        : item.domainContext;
      pageItems.push({
        id: item.resultIdentityKey,
        category: 'lexicon',
        recordKind: 'lexicon-concept',
        title: item.primarySurface,
        subtitle: snippet,
        matchedSurface: item.matchedSurface,
        matchedField: item.matchedField ?? null,
        language: item.language,
        badgeLabel: isArch ? 'Concept · Archived' : 'Concept',
        archived: isArch,
        protectedForm: item.protectedForm,
        exactMatchTier: item.exactMatchTier,
        lexicalRank: item.lexicalRank,
        lexicalScore: item.lexicalScore,
        denseRank: item.denseRank,
        denseCosine: item.denseCosine,
        denseOmissionReason: item.denseOmissionReason,
        rrfScore: item.rrfScore,
        advisoryLabel: item.advisoryStatusLabel,
        intent: {
          kind: 'lexicon-concept',
          route: '/library',
          conceptId: item.itemId,
          expectedGeneration: snapshot.libraryGeneration,
          expectedRevision: snapshot.libraryRevision,
          includeArchived: isArch || undefined,
        },
      });
    } else if (item.conceptId) {
      const isArch = expressionArchivedById.get(item.itemId) ?? false;
      const parentConcept = conceptsById.get(item.conceptId);
      const parentLabel = parentConcept?.labels[0]?.text ?? item.domainContext;
      pageItems.push({
        id: item.resultIdentityKey,
        category: 'lexicon',
        recordKind: 'lexicon-expression',
        title: item.primarySurface,
        subtitle: `${parentLabel} · ${item.domainContext}`,
        matchedSurface: item.matchedSurface,
        matchedField: item.matchedField ?? null,
        language: item.language,
        badgeLabel: isArch ? 'Expression · Archived' : 'Expression',
        archived: isArch,
        protectedForm: item.protectedForm,
        exactMatchTier: item.exactMatchTier,
        lexicalRank: item.lexicalRank,
        lexicalScore: item.lexicalScore,
        denseRank: item.denseRank,
        denseCosine: item.denseCosine,
        denseOmissionReason: item.denseOmissionReason,
        rrfScore: item.rrfScore,
        advisoryLabel: item.advisoryStatusLabel,
        intent: {
          kind: 'lexicon-expression',
          route: '/library',
          conceptId: item.conceptId,
          expressionId: item.itemId,
          expectedGeneration: snapshot.libraryGeneration,
          expectedRevision: snapshot.libraryRevision,
          includeArchived: isArch || undefined,
        },
      });
    }
  }

  categoryCounts.all = totalMatchedCount;
  categoryCounts.lexicon = totalMatchedCount;
  return {query,isEmptyQuery:false,mode:hybrid.mode,spaceIdentity:hybrid.spaceIdentity,availability,
    items:pageItems,totalMatchedCount,
    hasMore:totalMatchedCount>pageLimit,categoryCounts,archivedExcludedCount,
    retrievalCoverage:retrievalCandidates.length ? {...hybrid.coverage,archivedExcludedCount} : null};
}

/**
 * Revalidates a typed navigation intent against the current authoritative live
 * sources immediately before navigation AND at destination consumption.
 * Fails closed when the target was deleted, archived, merged, or belongs to a
 * superseded library generation, Phrasebank workspace, or Discover run.
 */
export function validateNavigationIntentTarget(
  intent: GlobalNavigationIntent,
  sources: GlobalSearchInventorySources,
): TargetValidationResult {
  if (!isAllowedWorkspaceRoute(intent.route)) {
    return {
      valid: false,
      reason: 'Navigation route is outside the allowlisted workspace routes.',
    };
  }

  switch (intent.kind) {
    case 'workspace-route':
      return intent.writingMode === undefined ||
        (intent.route === '/writing-qa' &&
          (intent.writingMode === 'single-document' || intent.writingMode === 'bilingual-pair'))
        ? { valid: true }
        : { valid: false, reason: 'Manuscript task destination is not allowlisted.' };
    case 'settings-panel':
      return intent.route === '/settings' &&
        (SETTINGS_PANEL_KEYS as readonly string[]).includes(intent.panel)
        ? { valid: true }
        : { valid: false, reason: 'Settings destination is not allowlisted.' };

    case 'lexicon-concept': {
      const snap = sources.librarySnapshot;
      if (!snap) {
        return { valid: false, reason: 'Lexicon snapshot is currently unavailable.' };
      }
      if (snap.libraryGeneration !== intent.expectedGeneration) {
        return {
          valid: false,
          reason: 'This Lexicon record belongs to a previous library generation.',
        };
      }
      const concept = snap.concepts.find((c) => c.id === intent.conceptId);
      if (!concept) {
        return {
          valid: false,
          reason: 'This Lexicon concept no longer exists in the current workspace.',
        };
      }
      if (concept.lifecycleStatus === 'merged') {
        return {
          valid: false,
          reason: 'This Lexicon concept has been merged and is no longer directly active.',
        };
      }
      if (!intent.includeArchived && concept.lifecycleStatus !== 'active') {
        return {
          valid: false,
          reason: 'This Lexicon concept is archived. Enable "Include archived" to inspect it.',
        };
      }
      return { valid: true };
    }

    case 'lexicon-expression': {
      const snap = sources.librarySnapshot;
      if (!snap) {
        return { valid: false, reason: 'Lexicon snapshot is currently unavailable.' };
      }
      if (snap.libraryGeneration !== intent.expectedGeneration) {
        return {
          valid: false,
          reason: 'This Lexicon expression belongs to a previous library generation.',
        };
      }
      const expr = snap.expressions.find(
        (e) => e.id === intent.expressionId && e.conceptId === intent.conceptId,
      );
      const concept = snap.concepts.find((c) => c.id === intent.conceptId);
      if (!expr || !concept) {
        return {
          valid: false,
          reason: 'This Lexicon expression or its parent concept no longer exists.',
        };
      }
      if (concept.lifecycleStatus === 'merged') {
        return {
          valid: false,
          reason: 'The parent concept for this expression has been merged.',
        };
      }
      if (
        !intent.includeArchived &&
        (expr.lifecycleStatus !== 'active' || concept.lifecycleStatus !== 'active')
      ) {
        return {
          valid: false,
          reason: 'This expression is archived. Enable "Include archived" to inspect it.',
        };
      }
      return { valid: true };
    }

    case 'phrasebank-entry': {
      const record = sources.phrasebankRecord;
      if (!record) {
        return {
          valid: false,
          reason: 'Verified Phrasebank workspace is currently unavailable.',
        };
      }
      if (
        record.workspaceId !== intent.expectedWorkspaceId ||
        record.workspaceGeneration !== intent.expectedWorkspaceGeneration
      ) {
        return {
          valid: false,
          reason: 'This Phrasebank entry belongs to a different workspace generation.',
        };
      }
      const phrase = record.snapshot.phrases.find((p) => p.id === intent.phraseId);
      if (!phrase) {
        return {
          valid: false,
          reason: 'This Phrasebank entry no longer exists in the verified workspace.',
        };
      }
      if (!intent.includeArchived && phrase.archived) {
        return {
          valid: false,
          reason: 'This Phrasebank entry is archived. Enable "Include archived" to inspect it.',
        };
      }
      return { valid: true };
    }

    case 'phrasebank-rule': {
      const record = sources.phrasebankRecord;
      if (!record) {
        return {
          valid: false,
          reason: 'Verified Phrasebank workspace is currently unavailable.',
        };
      }
      if (
        record.workspaceId !== intent.expectedWorkspaceId ||
        record.workspaceGeneration !== intent.expectedWorkspaceGeneration
      ) {
        return {
          valid: false,
          reason: 'This editorial rule belongs to a different workspace generation.',
        };
      }
      const rule = record.snapshot.rules.find((r) => r.id === intent.ruleId);
      if (!rule) {
        return {
          valid: false,
          reason: 'This editorial rule no longer exists in the verified workspace.',
        };
      }
      if (!intent.includeArchived && !rule.active) {
        return {
          valid: false,
          reason: 'This editorial rule is inactive. Enable "Include archived" to inspect it.',
        };
      }
      return { valid: true };
    }

    case 'discover-group': {
      if (!sources.activeRun || sources.activeRun.id !== intent.expectedRunId) {
        return {
          valid: false,
          reason:
            'This Discover candidate belongs to a cleared or superseded extraction run.',
        };
      }
      if (
        intent.expectedDocumentId !== undefined &&
        intent.expectedDocumentId !== null &&
        sources.sharedSource?.documentId !== intent.expectedDocumentId
      ) {
        return {
          valid: false,
          reason: 'The active source document has changed since this search result was computed.',
        };
      }
      const exists = sources.discoverGroups.some((g) => g.key === intent.groupKey);
      if (!exists) {
        return {
          valid: false,
          reason: 'This Discover candidate group is no longer present in the active run.',
        };
      }
      return { valid: true };
    }

    case 'session-document': {
      const doc =
        intent.role === 'source' ? sources.sharedSource : sources.sharedTarget;
      if (
        !doc ||
        doc.documentId !== intent.documentId ||
        doc.sessionId !== intent.sessionId ||
        doc.epoch !== intent.expectedEpoch
      ) {
        return {
          valid: false,
          reason: 'This temporary session document is no longer active or has been replaced.',
        };
      }
      return { valid: true };
    }

    case 'retained-document': {
      const snap = sources.librarySnapshot;
      if (!snap) {
        return {
          valid: false,
          reason: 'Retained source metadata is currently unavailable.',
        };
      }
      if (snap.libraryGeneration !== intent.expectedGeneration) {
        return {
          valid: false,
          reason: 'This retained source belongs to a previous library generation.',
        };
      }
      const exists = snap.documents.some((d) => d.id === intent.documentId);
      if (!exists) {
        return {
          valid: false,
          reason: 'This retained source record no longer exists in the workspace.',
        };
      }
      return { valid: true };
    }
  }
}

export function getAllowedRouteForIntent(
  intent: GlobalNavigationIntent,
): AllowedWorkspaceRoute {
  return intent.route;
}
