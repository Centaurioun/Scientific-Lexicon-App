import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  buildRetrievalCandidatesFromPhrasebankRecord,
  buildRetrievalCandidatesFromReviewGroups,
  computeDeterministicLexicalSimilarity,
  DEFAULT_RRF_K,
  evaluateExactMatchTier,
  retrieveHybridMatches,
  type ExactMatchTier,
  type HybridRetrievalCoverage,
  type RetrievalCandidateRecord,
  type ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import type { ReviewGroup } from '@/application/review-groups';
import { compareCodeUnits } from '@/domain/schema';
import type {
  EmbeddingIndexScopeKey,
  ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  isAllowedWorkspaceRoute,
  SETTINGS_PANEL_KEYS,
  type AllowedWorkspaceRoute,
  type GlobalNavigationIntent,
  type GlobalSearchCategory,
  type GlobalSearchCollectionAvailability,
  type GlobalSearchInventorySources,
  type GlobalSearchResponse,
  type GlobalSearchResultCategory,
  type GlobalSearchResultItem,
  type TargetValidationResult,
} from './global-search-types';

export const MAX_GLOBAL_SEARCH_QUERY_LENGTH = 200 as const;
export const DEFAULT_GLOBAL_SEARCH_PAGE_SIZE = 24 as const;

interface StaticNavigationAction {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly keywords: readonly string[];
  readonly badgeLabel: string;
  readonly recordKind: 'workspace-route' | 'settings-panel';
  readonly intent: GlobalNavigationIntent;
}

/**
 * Strictly static, read-only workspace navigation and settings-panel destinations.
 * No mutating, destructive, model-download, indexing, import/export, or external
 * provider actions are permitted here.
 */
export const WORKSPACE_NAVIGATION_ACTIONS: readonly StaticNavigationAction[] = Object.freeze([
  {
    id: 'nav:route:/',
    title: 'Workspace Overview',
    subtitle: 'TermForge home overview and workflow entry points',
    keywords: ['home', 'overview', 'start', 'dashboard', 'workspace'],
    badgeLabel: 'Workspace',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/', label: 'Workspace Overview' },
  },
  {
    id: 'nav:route:/extraction',
    title: 'Discover & Term Extraction',
    subtitle: 'Analyze temporary documents, review candidates, and stage terms',
    keywords: ['discover', 'extraction', 'candidates', 'document', 'c-value', 'review'],
    badgeLabel: 'Discover',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/extraction', label: 'Discover' },
  },
  {
    id: 'nav:route:/library',
    title: 'Lexicon & Concept Library',
    subtitle: 'Browse concepts, expressions, relations, and definitions',
    keywords: ['lexicon', 'library', 'concepts', 'expressions', 'terminology', 'graph'],
    badgeLabel: 'Lexicon',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/library', label: 'Lexicon' },
  },
  {
    id: 'nav:route:/writing-qa',
    title: 'Writing Studio & Writing QA',
    subtitle: 'Manuscript terminology QA, bilingual audit, and guarded advisory',
    keywords: ['writing studio', 'academic studio', 'writing qa', 'manuscript', 'bilingual', 'qa', 'audit'],
    badgeLabel: 'Writing Studio',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/writing-qa', label: 'Writing Studio' },
  },
  {
    id: 'nav:route:/phrasebank',
    title: 'Phrasebank & Editorial Rules',
    subtitle: 'Curated academic phrase templates and declarative editorial checks',
    keywords: ['phrasebank', 'phrases', 'editorial', 'rules', 'imrad', 'style'],
    badgeLabel: 'Phrasebank',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/phrasebank', label: 'Phrasebank' },
  },
  {
    id: 'nav:route:/enrichment',
    title: 'Review & Improve — Enrichment Packets',
    subtitle: 'Offline terminology enrichment packets and guarded response review',
    keywords: ['review & improve', 'enrichment', 'packets', 'suggestions', 'terminology'],
    badgeLabel: 'Enrichment',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/enrichment', label: 'Enrichment' },
  },
  {
    id: 'nav:route:/turkish',
    title: 'Turkish Tools — Morphology Review',
    subtitle: 'Turkish suffix analysis, stem verification, and protected forms',
    keywords: ['turkish', 'turkce', 'türkçe', 'morphology', 'morfoloji', 'tr'],
    badgeLabel: 'Turkish',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/turkish', label: 'Turkish Morphology' },
  },
  {
    id: 'nav:route:/exchange',
    title: 'Data Management & Backups',
    subtitle: 'Verified JSON backups, CSV/TSV/XML exchange, and recovery',
    keywords: ['data management', 'exchange', 'backup', 'export', 'import', 'recovery'],
    badgeLabel: 'Data Management',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/exchange', label: 'Data Management' },
  },
  {
    id: 'nav:route:/settings',
    title: 'Settings',
    subtitle: 'Manage local models, semantic index and optional AI connections',
    keywords: ['settings', 'preferences', 'setup'],
    badgeLabel: 'Settings',
    recordKind: 'workspace-route',
    intent: { kind: 'workspace-route', route: '/settings', label: 'Settings' },
  },
  {
    id: 'nav:settings:local-model',
    title: 'Local EmbeddingGemma 2 & Semantic Index Settings',
    subtitle: 'Open Local Models; Semantic Index is a separate Settings category',
    keywords: [
      'settings',
      'local model',
      'embeddinggemma',
      'semantic index',
      'onnx',
      'webgpu',
      'wasm',
      'embeddings',
    ],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: {
      kind: 'settings-panel',
      route: '/settings',
      panel: 'local-model-settings',
      label: 'Local Model & Semantic Index Settings',
    },
  },
  {
    id: 'nav:settings:ai-connection',
    title: 'AI Provider Connection Settings',
    subtitle: 'Inspect optional session-only generative provider configuration (read-only open)',
    keywords: [
      'settings',
      'ai provider',
      'generative',
      'connection',
      'gemini',
      'openai',
      'anthropic',
    ],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: {
      kind: 'settings-panel',
      route: '/settings',
      panel: 'ai-connection-settings',
      label: 'AI Provider Connection Settings',
    },
  },
  {
    id: 'nav:settings:general',
    title: "General Settings",
    subtitle: "Workspace behavior and supported preferences",
    keywords: ["general","workspace preferences"],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: { kind: 'settings-panel', route: '/settings', panel: 'general', label: "General Settings" },
  },
  {
    id: 'nav:settings:semantic-index',
    title: "Semantic Index",
    subtitle: "Open derived index coverage and controls",
    keywords: ["index","indexing","vectors","coverage"],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: { kind: 'settings-panel', route: '/settings', panel: 'semantic-index', label: "Semantic Index" },
  },
  {
    id: 'nav:settings:search-preferences',
    title: "Search Preferences",
    subtitle: "Inspect exact, lexical and combined search readiness",
    keywords: ["search preferences","rrf","search mode"],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: { kind: 'settings-panel', route: '/settings', panel: 'search-preferences', label: "Search Preferences" },
  },
  {
    id: 'nav:settings:privacy-storage',
    title: "Privacy & Storage Settings",
    subtitle: "Inspect local storage and transfer boundaries",
    keywords: ["privacy","storage","local data"],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: { kind: 'settings-panel', route: '/settings', panel: 'privacy-storage', label: "Privacy & Storage Settings" },
  },
  {
    id: 'nav:settings:advanced-diagnostics',
    title: "Advanced Diagnostics",
    subtitle: "Inspect sanitized operational metadata",
    keywords: ["diagnostics","backend","runtime status"],
    badgeLabel: 'Settings',
    recordKind: 'settings-panel',
    intent: { kind: 'settings-panel', route: '/settings', panel: 'advanced-diagnostics', label: "Advanced Diagnostics" },
  },
]);

const EXACT_TIER_PRIORITY: Readonly<Record<ExactMatchTier, number>> = {
  'exact-case-unicode': 5,
  'case-insensitive-scientific': 4,
  'exact-prefix': 3,
  'exact-substring': 2,
  'case-insensitive-substring': 1,
  none: 0,
};

const CATEGORY_TIEBREAK_ORDER: Readonly<Record<GlobalSearchResultCategory, number>> = {
  lexicon: 0,
  phrasebank: 1,
  discover: 2,
  documents: 3,
  navigation: 4,
};

export function sanitizeGlobalSearchQuery(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw.slice(0, MAX_GLOBAL_SEARCH_QUERY_LENGTH);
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

interface DocumentMetadataEntry {
  readonly id: string;
  readonly recordKind: 'session-document' | 'retained-document';
  readonly title: string;
  readonly subtitle: string;
  readonly searchableSurfaces: readonly string[];
  readonly language: string | null;
  readonly badgeLabel: string;
  readonly intent: GlobalNavigationIntent;
}

/**
 * Builds strictly safe document metadata records — NEVER reads or indexes
 * `parsedDocument.text` or `RetainedDocument.text`.
 */
function buildSafeDocumentMetadataEntries(
  sources: GlobalSearchInventorySources,
): DocumentMetadataEntry[] {
  const entries: DocumentMetadataEntry[] = [];

  if (sources.sharedSource) {
    const doc = sources.sharedSource;
    const title = sources.sourceTitle?.trim() || 'Active Source Document';
    const sectionCount = doc.parsedDocument.sections.length;
    const fmt = doc.parsedDocument.format.toUpperCase();
    entries.push({
      id: `doc:session:source:${doc.documentId}`,
      recordKind: 'session-document',
      title,
      subtitle: `Active source session · ${fmt} · ${sectionCount} section${sectionCount === 1 ? '' : 's'} · Discover`,
      searchableSurfaces: [title, 'source document', fmt, doc.language],
      language: doc.language,
      badgeLabel: 'Session Source',
      intent: {
        kind: 'session-document',
        route: '/extraction',
        role: 'source',
        documentId: doc.documentId,
        sessionId: doc.sessionId,
        expectedEpoch: doc.epoch,
      },
    });
  }

  if (sources.sharedTarget) {
    const doc = sources.sharedTarget;
    const title = sources.targetTitle?.trim() || 'Active Target Document';
    const sectionCount = doc.parsedDocument.sections.length;
    const fmt = doc.parsedDocument.format.toUpperCase();
    entries.push({
      id: `doc:session:target:${doc.documentId}`,
      recordKind: 'session-document',
      title,
      subtitle: `Active target session · ${fmt} · ${sectionCount} section${sectionCount === 1 ? '' : 's'} · Academic Studio`,
      searchableSurfaces: [title, 'target document', fmt, doc.language],
      language: doc.language,
      badgeLabel: 'Session Target',
      intent: {
        kind: 'session-document',
        route: '/writing-qa',
        role: 'target',
        documentId: doc.documentId,
        sessionId: doc.sessionId,
        expectedEpoch: doc.epoch,
      },
    });
  }

  if (sources.librarySnapshot) {
    const runCountByDoc = new Map<string, number>();
    for (const run of sources.librarySnapshot.runs) {
      runCountByDoc.set(run.documentId, (runCountByDoc.get(run.documentId) ?? 0) + 1);
    }

    for (const retained of sources.librarySnapshot.documents) {
      // Strictly metadata only: NEVER inspect retained.text!
      const title = retained.title.trim() || `Retained source ${retained.id.slice(0, 8)}`;
      const runCount = runCountByDoc.get(retained.id) ?? 0;
      const dateLabel = retained.createdAt.slice(0, 10);
      entries.push({
        id: `doc:retained:${retained.id}`,
        recordKind: 'retained-document',
        title,
        subtitle: `Explicitly retained source metadata · ${dateLabel} · ${runCount} run${runCount === 1 ? '' : 's'}`,
        searchableSurfaces: [title, 'retained document', 'retained source', dateLabel],
        language: null,
        badgeLabel: 'Retained Metadata',
        intent: {
          kind: 'retained-document',
          route: '/extraction',
          documentId: retained.id,
          expectedGeneration: sources.librarySnapshot.libraryGeneration,
          expectedRevision: sources.librarySnapshot.libraryRevision,
        },
      });
    }
  }

  return entries;
}

function scoreLexicalOnlyEntries<
  T extends {
    readonly id: string;
    readonly title: string;
    readonly subtitle: string;
    readonly searchableSurfaces: readonly string[];
    readonly language?: string | null;
  },
>(
  query: string,
  entries: readonly T[],
  rrfK: number,
  minLexicalSimilarity: number,
): Array<{
  readonly entry: T;
  readonly exactTier: ExactMatchTier;
  readonly matchedSurface: string;
  readonly lexicalScore: number;
  readonly lexicalRank: number;
  readonly rrfScore: number;
}> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const raw: Array<{
    readonly entry: T;
    readonly exactTier: ExactMatchTier;
    readonly exactPriority: number;
    readonly matchedSurface: string;
    readonly lexicalScore: number;
  }> = [];

  for (const entry of entries) {
    const lang = entry.language ?? 'undetermined';
    const surfaces = [entry.title, ...entry.searchableSurfaces];
    const exact = evaluateExactMatchTier(trimmed, surfaces, lang);
    let bestScore = 0;
    let bestSurface = exact.matchedSurface ?? entry.title;

    for (const s of surfaces) {
      const score = computeDeterministicLexicalSimilarity(trimmed, s, lang);
      if (score > bestScore) {
        bestScore = score;
        if (exact.tier === 'none') {
          bestSurface = s;
        }
      }
    }

    const subtitleScore =
      computeDeterministicLexicalSimilarity(trimmed, entry.subtitle, lang) * 0.75;
    const loweredSubtitle = entry.subtitle.toLowerCase();
    const loweredQuery = trimmed.toLowerCase();
    const effectiveSubtitleScore = loweredSubtitle.includes(loweredQuery)
      ? Math.max(subtitleScore, 0.52)
      : subtitleScore;
    if (effectiveSubtitleScore > bestScore) {
      bestScore = effectiveSubtitleScore;
    }

    if (exact.tier !== 'none' || bestScore >= minLexicalSimilarity) {
      raw.push({
        entry,
        exactTier: exact.tier,
        exactPriority: exact.priority,
        matchedSurface: exact.matchedSurface ?? bestSurface,
        lexicalScore: Number(bestScore.toFixed(6)),
      });
    }
  }

  raw.sort((a, b) => {
    if (b.lexicalScore !== a.lexicalScore) return b.lexicalScore - a.lexicalScore;
    if (b.exactPriority !== a.exactPriority) return b.exactPriority - a.exactPriority;
    return compareCodeUnits(a.entry.id, b.entry.id);
  });

  return raw.map((item, idx) => {
    const rank = idx + 1;
    return {
      entry: item.entry,
      exactTier: item.exactTier,
      matchedSurface: item.matchedSurface,
      lexicalScore: item.lexicalScore,
      lexicalRank: rank,
      rrfScore: Number((1 / (rrfK + rank)).toFixed(10)),
    };
  });
}

function buildEmptyQueryNavigationItems(): GlobalSearchResultItem[] {
  return WORKSPACE_NAVIGATION_ACTIONS.map((action) => ({
    id: action.id,
    category: 'navigation',
    recordKind: action.recordKind,
    title: action.title,
    subtitle: action.subtitle,
    matchedSurface: null,
    matchedField: 'action',
    language: null,
    badgeLabel: action.badgeLabel,
    archived: false,
    protectedForm: false,
    exactMatchTier: 'none',
    lexicalRank: null,
    lexicalScore: null,
    denseRank: null,
    denseCosine: null,
    denseOmissionReason: null,
    rrfScore: 0,
    advisoryLabel: 'Quick navigation (read-only)',
    intent: action.intent,
  }));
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
}

/**
 * Pure deterministic Global Search execution across all eligible collections:
 * - Reuses `retrieveHybridMatches` (`includeContextLexicalFields: true`) for
 *   Lexicon concepts/expressions, verified Phrasebank entries/rules, and active
 *   full-run Discover review groups.
 * - Uses strictly lexical matching for safe document metadata and workspace navigation.
 * - Empty query returns fixed allowlisted navigation actions ONLY (no search history).
 * - Never truncates retrieval before ranking; slices only the displayed page while
 *   reporting exact total counts and per-category counts.
 */
export function executeGlobalSearch(
  params: ExecuteGlobalSearchParams,
): GlobalSearchResponse {
  const sanitizedQuery = sanitizeGlobalSearchQuery(params.query);
  const trimmedQuery = sanitizedQuery.trim();
  const activeCategory: GlobalSearchCategory = params.category ?? 'all';
  const includeArchived = params.includeArchived ?? false;
  const pageLimit = Math.max(1, params.limit ?? DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
  const rrfK = params.rrfK ?? DEFAULT_RRF_K;

  const availability = resolveCollectionAvailability(params.sources);

  if (!trimmedQuery) {
    const defaults = buildEmptyQueryNavigationItems();
    const filteredDefaults =
      activeCategory === 'all' || activeCategory === 'navigation' ? defaults : [];
    const categoryCounts: Record<GlobalSearchCategory, number> = {
      all: defaults.length,
      lexicon: 0,
      phrasebank: 0,
      discover: 0,
      documents: 0,
      navigation: defaults.length,
    };
    return {
      query: sanitizedQuery,
      isEmptyQuery: true,
      mode: 'navigation-defaults',
      spaceIdentity: null,
      availability,
      items: filteredDefaults.slice(0, pageLimit),
      totalMatchedCount: filteredDefaults.length,
      hasMore: filteredDefaults.length > pageLimit,
      categoryCounts,
      archivedExcludedCount: 0,
      retrievalCoverage: null,
    };
  }

  // 1. Assemble 100% of eligible retrieval-backed candidates across Lexicon, Phrasebank, Discover
  const retrievalCandidates: RetrievalCandidateRecord[] = [];
  const conceptArchivedById = new Map<string, boolean>();
  const expressionArchivedById = new Map<string, boolean>();
  const phraseArchivedById = new Map<string, boolean>();
  const ruleInactiveById = new Map<string, boolean>();
  const groupByKey = new Map<string, ReviewGroup>();

  if (params.sources.librarySnapshot) {
    const snap = params.sources.librarySnapshot;
    for (const c of snap.concepts) {
      conceptArchivedById.set(c.id, c.lifecycleStatus !== 'active');
    }
    for (const e of snap.expressions) {
      const parentArchived = conceptArchivedById.get(e.conceptId) ?? false;
      expressionArchivedById.set(e.id, e.lifecycleStatus !== 'active' || parentArchived);
    }
    retrievalCandidates.push(
      ...buildRetrievalCandidatesFromLibrarySnapshot(snap, {
        includeArchived: true,
        mode: 'concept',
      }),
    );
    retrievalCandidates.push(
      ...buildRetrievalCandidatesFromLibrarySnapshot(snap, {
        includeArchived: true,
        mode: 'expression',
      }),
    );
  }

  if (params.sources.phrasebankRecord) {
    const pb = params.sources.phrasebankRecord;
    for (const p of pb.snapshot.phrases) {
      phraseArchivedById.set(p.id, p.archived);
    }
    for (const r of pb.snapshot.rules) {
      ruleInactiveById.set(r.id, !r.active);
    }
    retrievalCandidates.push(
      ...buildRetrievalCandidatesFromPhrasebankRecord(pb, {
        includeArchived: true,
        includeRules: true,
      }),
    );
  }

  if (params.sources.activeRun && params.sources.discoverGroups.length > 0) {
    for (const g of params.sources.discoverGroups) {
      groupByKey.set(g.key, g);
    }
    retrievalCandidates.push(
      ...buildRetrievalCandidatesFromReviewGroups(params.sources.discoverGroups, {
        language: params.sources.sharedSource?.language ?? 'undetermined',
        sessionRunId: params.sources.activeRun.id,
        sessionEpoch: params.sources.discoverEpoch,
        sessionDocumentId: params.sources.sharedSource?.documentId,
        sessionPolicyIdentity: params.sources.discoverPolicyIdentity,
      }),
    );
  }

  const useDense = Boolean(
    params.semanticEnabled && params.queryEmbedding && params.embeddingIndex,
  );

  const hybrid = retrieveHybridMatches({
    query: trimmedQuery,
    candidates: retrievalCandidates,
    includeArchived,
    includeContextLexicalFields: true,
    topK: Math.max(retrievalCandidates.length, 1),
    rrfK,
    embeddingIndex: useDense ? params.embeddingIndex : undefined,
    documentScope: useDense ? params.documentScope : undefined,
    queryEmbedding: useDense ? params.queryEmbedding : undefined,
  });

  // 2. Map retrieval hits into typed GlobalSearchResultItem with allowlisted navigation intents
  const allMatchedItems: GlobalSearchResultItem[] = [];

  for (const item of hybrid.results) {
    if (item.kind === 'lexicon-concept' && params.sources.librarySnapshot) {
      const snap = params.sources.librarySnapshot;
      const isArch = conceptArchivedById.get(item.itemId) ?? false;
      const snippet = item.definitionText
        ? `${item.domainContext} · ${item.definitionText.slice(0, 120)}`
        : item.domainContext;
      allMatchedItems.push({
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
          expectedGeneration: snap.libraryGeneration,
          expectedRevision: snap.libraryRevision,
          includeArchived: isArch || undefined,
        },
      });
    } else if (
      item.kind === 'lexicon-expression' &&
      item.conceptId &&
      params.sources.librarySnapshot
    ) {
      const snap = params.sources.librarySnapshot;
      const isArch = expressionArchivedById.get(item.itemId) ?? false;
      const parentConcept = snap.concepts.find((c) => c.id === item.conceptId);
      const parentLabel = parentConcept?.labels[0]?.text ?? item.domainContext;
      allMatchedItems.push({
        id: item.resultIdentityKey,
        category: 'lexicon',
        recordKind: 'lexicon-expression',
        title: item.primarySurface,
        subtitle: `Expression in ${parentLabel} · ${item.domainContext}`,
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
          expectedGeneration: snap.libraryGeneration,
          expectedRevision: snap.libraryRevision,
          includeArchived: isArch || undefined,
        },
      });
    } else if (item.kind === 'phrasebank-entry' && params.sources.phrasebankRecord) {
      const pb = params.sources.phrasebankRecord;
      const isArch = phraseArchivedById.get(item.itemId) ?? false;
      allMatchedItems.push({
        id: item.resultIdentityKey,
        category: 'phrasebank',
        recordKind: 'phrasebank-entry',
        title: item.primarySurface,
        subtitle: item.definitionText
          ? `${item.domainContext} · ${item.definitionText.slice(0, 110)}`
          : item.domainContext,
        matchedSurface: item.matchedSurface,
        matchedField: item.matchedField ?? null,
        language: item.language,
        badgeLabel: isArch ? 'Phrase · Archived' : 'Phrasebank',
        archived: isArch,
        protectedForm: false,
        exactMatchTier: item.exactMatchTier,
        lexicalRank: item.lexicalRank,
        lexicalScore: item.lexicalScore,
        denseRank: item.denseRank,
        denseCosine: item.denseCosine,
        denseOmissionReason: item.denseOmissionReason,
        rrfScore: item.rrfScore,
        advisoryLabel: item.advisoryStatusLabel,
        intent: {
          kind: 'phrasebank-entry',
          route: '/phrasebank',
          phraseId: item.itemId,
          expectedWorkspaceId: pb.workspaceId,
          expectedWorkspaceGeneration: pb.workspaceGeneration,
          expectedRevision: pb.snapshot.workspaceRevision,
          includeArchived: isArch || undefined,
        },
      });
    } else if (item.kind === 'phrasebank-rule' && params.sources.phrasebankRecord) {
      const pb = params.sources.phrasebankRecord;
      const isArch = ruleInactiveById.get(item.itemId) ?? false;
      allMatchedItems.push({
        id: item.resultIdentityKey,
        category: 'phrasebank',
        recordKind: 'phrasebank-rule',
        title: item.primarySurface,
        subtitle: item.definitionText
          ? `${item.domainContext} · ${item.definitionText.slice(0, 110)}`
          : item.domainContext,
        matchedSurface: item.matchedSurface,
        matchedField: item.matchedField ?? null,
        language: item.language,
        badgeLabel: isArch ? 'Rule · Inactive' : 'Editorial Rule',
        archived: isArch,
        protectedForm: false,
        exactMatchTier: item.exactMatchTier,
        lexicalRank: item.lexicalRank,
        lexicalScore: item.lexicalScore,
        denseRank: item.denseRank,
        denseCosine: item.denseCosine,
        denseOmissionReason: item.denseOmissionReason,
        rrfScore: item.rrfScore,
        advisoryLabel: item.advisoryStatusLabel,
        intent: {
          kind: 'phrasebank-rule',
          route: '/phrasebank',
          ruleId: item.itemId,
          expectedWorkspaceId: pb.workspaceId,
          expectedWorkspaceGeneration: pb.workspaceGeneration,
          expectedRevision: pb.snapshot.workspaceRevision,
          includeArchived: isArch || undefined,
        },
      });
    } else if (item.kind === 'candidate-group' && params.sources.activeRun) {
      const group = groupByKey.get(item.itemId);
      const countText = group ? `${group.occurrenceCount} occ.` : 'Active run';
      allMatchedItems.push({
        id: item.resultIdentityKey,
        category: 'discover',
        recordKind: 'discover-group',
        title: item.primarySurface,
        subtitle: `${countText} · ${item.definitionText}`,
        matchedSurface: item.matchedSurface,
        matchedField: item.matchedField ?? null,
        language: item.language,
        badgeLabel: 'Discover Candidate',
        archived: false,
        protectedForm: false,
        exactMatchTier: item.exactMatchTier,
        lexicalRank: item.lexicalRank,
        lexicalScore: item.lexicalScore,
        denseRank: item.denseRank,
        denseCosine: item.denseCosine,
        denseOmissionReason: item.denseOmissionReason,
        rrfScore: item.rrfScore,
        advisoryLabel: item.advisoryStatusLabel,
        intent: {
          kind: 'discover-group',
          route: '/extraction',
          groupKey: item.itemId,
          primaryOccurrenceId: group?.occurrences[0]?.id ?? null,
          expectedRunId: params.sources.activeRun.id,
          expectedEpoch: params.sources.discoverEpoch,
          expectedDocumentId: params.sources.sharedSource?.documentId ?? null,
        },
      });
    }
  }

  // 3. Strictly lexical matching for safe document metadata (NO raw text, NO dense vectors)
  const docMetadata = buildSafeDocumentMetadataEntries(params.sources);
  const docHits = scoreLexicalOnlyEntries(trimmedQuery, docMetadata, rrfK, 0.2);
  for (const hit of docHits) {
    allMatchedItems.push({
      id: hit.entry.id,
      category: 'documents',
      recordKind: hit.entry.recordKind,
      title: hit.entry.title,
      subtitle: hit.entry.subtitle,
      matchedSurface: hit.matchedSurface,
      matchedField: 'metadata',
      language: hit.entry.language,
      badgeLabel: hit.entry.badgeLabel,
      archived: false,
      protectedForm: false,
      exactMatchTier: hit.exactTier,
      lexicalRank: hit.lexicalRank,
      lexicalScore: hit.lexicalScore,
      denseRank: null,
      denseCosine: null,
      denseOmissionReason: null,
      rrfScore: hit.rrfScore,
      advisoryLabel: 'Metadata match (lexical only)',
      intent: hit.entry.intent,
    });
  }

  // 4. Strictly lexical matching for fixed allowlisted workspace navigation & settings
  const navEntries = WORKSPACE_NAVIGATION_ACTIONS.map((a) => ({
    ...a,
    searchableSurfaces: a.keywords,
    language: 'en' as const,
  }));
  const navHits = scoreLexicalOnlyEntries(trimmedQuery, navEntries, rrfK, 0.2);
  for (const hit of navHits) {
    allMatchedItems.push({
      id: hit.entry.id,
      category: 'navigation',
      recordKind: hit.entry.recordKind,
      title: hit.entry.title,
      subtitle: hit.entry.subtitle,
      matchedSurface: hit.matchedSurface,
      matchedField: 'action',
      language: null,
      badgeLabel: hit.entry.badgeLabel,
      archived: false,
      protectedForm: false,
      exactMatchTier: hit.exactTier,
      lexicalRank: hit.lexicalRank,
      lexicalScore: hit.lexicalScore,
      denseRank: null,
      denseCosine: null,
      denseOmissionReason: null,
      rrfScore: hit.rrfScore,
      advisoryLabel: 'Workspace navigation (lexical only)',
      intent: hit.entry.intent,
    });
  }

  // 5. Global deterministic ranking: exact scientific tier first, then RRF score, then category/ID tie-break
  allMatchedItems.sort((a, b) => {
    const pa = EXACT_TIER_PRIORITY[a.exactMatchTier];
    const pb = EXACT_TIER_PRIORITY[b.exactMatchTier];
    if (pb !== pa) return pb - pa;
    const rrfDiff = b.rrfScore - a.rrfScore;
    if (Math.abs(rrfDiff) > 1e-12) return rrfDiff;
    const catDiff =
      CATEGORY_TIEBREAK_ORDER[a.category] - CATEGORY_TIEBREAK_ORDER[b.category];
    if (catDiff !== 0) return catDiff;
    return compareCodeUnits(a.id, b.id);
  });

  // 6. Accurate counts across all categories before slicing the display page
  const categoryCounts: Record<GlobalSearchCategory, number> = {
    all: allMatchedItems.length,
    lexicon: 0,
    phrasebank: 0,
    discover: 0,
    documents: 0,
    navigation: 0,
  };
  for (const item of allMatchedItems) {
    categoryCounts[item.category]++;
  }

  const filtered =
    activeCategory === 'all'
      ? allMatchedItems
      : allMatchedItems.filter((item) => item.category === activeCategory);

  const retrievalCoverage: HybridRetrievalCoverage | null =
    retrievalCandidates.length > 0 ? hybrid.coverage : null;

  return {
    query: sanitizedQuery,
    isEmptyQuery: false,
    mode: hybrid.mode,
    spaceIdentity: hybrid.spaceIdentity,
    availability,
    items: filtered.slice(0, pageLimit),
    totalMatchedCount: filtered.length,
    hasMore: filtered.length > pageLimit,
    categoryCounts,
    archivedExcludedCount: hybrid.coverage.archivedExcludedCount,
    retrievalCoverage,
  };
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
