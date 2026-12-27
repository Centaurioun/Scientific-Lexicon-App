import { deepFreeze } from '@/domain/changes';
import type {
  AcademicRegister,
  EditorialRuleRecord,
  ImradSection,
  PhraseEditorialWorkspaceSnapshot,
  PhraseKind,
  PhraseRecord,
  PhraseVariantRecord,
  RhetoricalFunction,
  VariantRole,
} from '@/domain/phrasebank';
import type { PhrasebankWorkspaceIdentity } from '@/domain/phrasebank-persistence';
import { compareCodeUnits, languageMatchesFilter, type LanguageUse } from '@/domain/schema';
import {
  areEmbeddingSpacesCompatible,
  assertValidEmbeddingScope,
  formatEmbeddingRecordKey,
  SemanticEmbeddingContractError,
  type EmbeddingIndexScopeKey,
  type LocalEmbeddingBackend,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  resolveCollectionLanguage,
  resolveLanguageUseLabel,
  resolveSurfaceLanguageSet,
  retrieveHybridMatches,
  ScopedSemanticEmbeddingIndex,
  type HybridRetrievalCandidate,
  type HybridRetrievalCoverage,
  type HybridRetrievalResultItem,
} from './hybrid-retrieval';

export type PhraseSearchLanguageFilter = 'all' | 'en' | 'tr' | 'shared';
export type PhraseSearchSortMode = 'alphabetical' | 'section' | 'function';

export interface PhraseSearchFilters {
  readonly query?: string;
  readonly advisoryFoldedSearch?: boolean;
  readonly language?: PhraseSearchLanguageFilter;
  readonly kind?: 'all' | PhraseKind;
  readonly rhetoricalFunction?: 'all' | RhetoricalFunction;
  readonly section?: 'all' | ImradSection;
  readonly register?: 'all' | AcademicRegister;
  readonly variantRole?: 'all' | VariantRole;
  readonly includeArchived?: boolean;
  readonly sort?: PhraseSearchSortMode;
}

export interface PhraseSearchEntry {
  readonly phrase: PhraseRecord;
  readonly variants: readonly PhraseVariantRecord[];
  readonly primaryText: string;
}

export interface PhraseSearchResult {
  readonly matchMode: 'exact' | 'advisory-case-folded';
  readonly totalMatches: number;
  readonly items: readonly PhraseSearchEntry[];
}

function compareVariantOrder(a: PhraseVariantRecord, b: PhraseVariantRecord): number {
  const roleWeight = (r: VariantRole) => (r === 'preferred' ? 0 : r === 'alternative' ? 1 : 2);
  const byRole = roleWeight(a.role) - roleWeight(b.role);
  if (byRole !== 0) return byRole;
  const byText = compareCodeUnits(a.text, b.text);
  if (byText !== 0) return byText;
  return compareCodeUnits(a.id, b.id);
}

/**
 * Local exact indexed search and multi-facet filtering over Phrasebank entries (WP05 P4).
 * Default search is exact UTF-16 case/Unicode-sensitive (`p53` != `P53`, `İ` != `I` != `ı`).
 * Optional `advisoryFoldedSearch` uses lowercase ASCII/Unicode comparison for display lookup ONLY
 * without ever mutating or merging stored variants.
 */
function foldStandardDottedI(text: string): string {
  return text
    .replace(/I\u0307/g, 'i')
    .replace(/\u0130/g, 'i')
    .replace(/i\u0307/g, 'i')
    .toLowerCase()
    .replace(/\u0307/g, '');
}

function foldTurkishAwareCase(text: string): string {
  return text
    .replace(/I\u0307/g, 'i')
    .replace(/\u0130/g, 'i')
    .replace(/i\u0307/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr')
    .replace(/\u0307/g, '');
}

export function searchPhrasebank(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  filters: PhraseSearchFilters = {},
): PhraseSearchResult {
  const query = filters.query ?? '';
  const matchMode: 'exact' | 'advisory-case-folded' = filters.advisoryFoldedSearch
    ? 'advisory-case-folded'
    : 'exact';
  const foldedQueryStd = matchMode === 'advisory-case-folded' ? foldStandardDottedI(query) : query;
  const foldedQueryTr = matchMode === 'advisory-case-folded' ? foldTurkishAwareCase(query) : query;

  const variantsByPhrase = new Map<string, PhraseVariantRecord[]>();
  for (const variant of snapshot.variants) {
    const list = variantsByPhrase.get(variant.phraseId) ?? [];
    list.push(variant);
    variantsByPhrase.set(variant.phraseId, list);
  }

  const languageFilter = filters.language ?? 'all';
  const kindFilter = filters.kind ?? 'all';
  const functionFilter = filters.rhetoricalFunction ?? 'all';
  const sectionFilter = filters.section ?? 'all';
  const registerFilter = filters.register ?? 'all';
  const roleFilter = filters.variantRole ?? 'all';
  const includeArchived = filters.includeArchived ?? false;
  const sortMode = filters.sort ?? 'alphabetical';

  const matchesText = (haystack: string): boolean => {
    if (query.length === 0) return true;
    if (matchMode === 'exact') {
      return haystack.includes(query);
    }
    return (
      foldStandardDottedI(haystack).includes(foldedQueryStd) ||
      foldTurkishAwareCase(haystack).includes(foldedQueryTr)
    );
  };

  const entries: PhraseSearchEntry[] = [];

  for (const phrase of snapshot.phrases) {
    if (!includeArchived && phrase.archived) continue;
    if (kindFilter !== 'all' && phrase.kind !== kindFilter) continue;
    if (functionFilter !== 'all' && phrase.rhetoricalFunction !== functionFilter) continue;
    if (sectionFilter !== 'all' && phrase.section !== sectionFilter) continue;
    if (registerFilter !== 'all' && phrase.register !== registerFilter) continue;

    const allPhraseVariants = [...(variantsByPhrase.get(phrase.id) ?? [])].sort(
      compareVariantOrder,
    );
    if (allPhraseVariants.length === 0) continue;

    const matchingFacetVariants = allPhraseVariants.filter((v) => {
      if (languageFilter !== 'all' && !languageMatchesFilter(v.language, languageFilter)) {
        return false;
      }
      if (roleFilter !== 'all' && v.role !== roleFilter) {
        return false;
      }
      return true;
    });

    if (matchingFacetVariants.length === 0) continue;

    if (query.length > 0) {
      const hitInVariant = matchingFacetVariants.some(
        (v) => matchesText(v.text) || (v.usageNote ? matchesText(v.usageNote) : false),
      );
      const hitInPhraseMeta =
        matchesText(phrase.id) ||
        (phrase.grammaticalPattern ? matchesText(phrase.grammaticalPattern) : false) ||
        (phrase.usageRestrictions ? matchesText(phrase.usageRestrictions) : false) ||
        (phrase.equivalenceNote ? matchesText(phrase.equivalenceNote) : false);

      if (!hitInVariant && !hitInPhraseMeta) continue;
    }

    entries.push({
      phrase,
      variants: allPhraseVariants,
      primaryText: allPhraseVariants[0].text,
    });
  }

  entries.sort((a, b) => {
    if (sortMode === 'section') {
      const bySec = compareCodeUnits(a.phrase.section, b.phrase.section);
      if (bySec !== 0) return bySec;
    } else if (sortMode === 'function') {
      const byFn = compareCodeUnits(a.phrase.rhetoricalFunction, b.phrase.rhetoricalFunction);
      if (byFn !== 0) return byFn;
    }
    const byText = compareCodeUnits(a.primaryText, b.primaryText);
    if (byText !== 0) return byText;
    return compareCodeUnits(a.phrase.id, b.phrase.id);
  });

  return deepFreeze({
    matchMode,
    totalMatches: entries.length,
    items: entries,
  });
}

// --- FC-B08B: Phrasebank Contextual Search, Facet/Alias Discipline & Editorial Rule Scope ---

export interface PhrasebankContextualRequestIdentity {
  readonly requestId: number;
  readonly rawQuery: string;
  readonly focusedQueryText: string;
  readonly workspaceId: string | null;
  readonly workspaceGeneration: string | null;
  readonly workspaceRevision: number;
  readonly snapshotDigest: string | null;
  readonly filterSignature: string;
  readonly activeProfileId: string | null;
  readonly sourceGeneration: string;
  readonly backend: LocalEmbeddingBackend | null;
  readonly indexVersion: number;
  readonly documentScopeKey: string;
}

export function isPhrasebankContextualRequestFresh(
  captured: PhrasebankContextualRequestIdentity,
  current: PhrasebankContextualRequestIdentity,
): boolean {
  return (
    captured.requestId === current.requestId &&
    captured.rawQuery === current.rawQuery &&
    captured.focusedQueryText === current.focusedQueryText &&
    captured.workspaceId === current.workspaceId &&
    captured.workspaceGeneration === current.workspaceGeneration &&
    captured.workspaceRevision === current.workspaceRevision &&
    captured.snapshotDigest === current.snapshotDigest &&
    captured.filterSignature === current.filterSignature &&
    captured.activeProfileId === current.activeProfileId &&
    captured.sourceGeneration === current.sourceGeneration &&
    captured.backend === current.backend &&
    captured.indexVersion === current.indexVersion &&
    captured.documentScopeKey === current.documentScopeKey
  );
}

export interface FocusedPhrasebankQuerySpec {
  readonly rawQuery: string;
  readonly focusedQueryText: string;
  readonly includesContext: boolean;
}

/**
 * Builds a bounded contextual query string for explicit local `retrieval-query`
 * embedding while keeping `rawQuery` strictly separate for exact/lexical tier matching.
 */
export function buildFocusedPhrasebankQueryText(params: {
  readonly query: string;
  readonly includeContextInDenseQuery?: boolean;
  readonly section?: 'all' | ImradSection;
  readonly rhetoricalFunction?: 'all' | RhetoricalFunction;
  readonly register?: 'all' | AcademicRegister;
  readonly language?: PhraseSearchLanguageFilter;
}): FocusedPhrasebankQuerySpec {
  const rawQuery = params.query.trim();
  if (!rawQuery || !params.includeContextInDenseQuery) {
    return {
      rawQuery,
      focusedQueryText: rawQuery,
      includesContext: false,
    };
  }

  const parts: string[] = [];
  if (params.section && params.section !== 'all') {
    parts.push(`Section: ${params.section}`);
  }
  if (params.rhetoricalFunction && params.rhetoricalFunction !== 'all') {
    parts.push(`Function: ${params.rhetoricalFunction}`);
  }
  if (params.register && params.register !== 'all') {
    parts.push(`Register: ${params.register}`);
  }
  if (params.language && params.language !== 'all') {
    parts.push(`Language: ${params.language}`);
  }

  if (parts.length === 0) {
    return {
      rawQuery,
      focusedQueryText: rawQuery,
      includesContext: false,
    };
  }

  return {
    rawQuery,
    focusedQueryText: `${rawQuery} | ${parts.join(' | ')}`.slice(0, 320),
    includesContext: true,
  };
}

export interface FilteredPhrasebankCandidateBundle {
  readonly phraseCandidates: readonly HybridRetrievalCandidate[];
  readonly ruleCandidates: readonly HybridRetrievalCandidate[];
  /**
   * Phrase recordKeys whose active `language` or `variantRole` filter stripped
   * one or more variants so the filtered projection differs from the full indexed record.
   * Dense vectors for these records must be conservatively omitted so an indexed
   * ineligible variant never manufactures a dense hit under narrow facet filters.
   */
  readonly projectionNarrowedRecordKeys: ReadonlySet<string>;
  readonly ruleScopeDisclosure: string;
}

export function formatPhrasebankFilterSignature(
  filters: PhraseSearchFilters,
  activeProfileId?: string | null,
): string {
  return [
    filters.language ?? 'all',
    filters.section ?? 'all',
    filters.rhetoricalFunction ?? 'all',
    filters.register ?? 'all',
    filters.kind ?? 'all',
    filters.variantRole ?? 'all',
    filters.includeArchived ? 'incl-arch' : 'active-only',
    activeProfileId ?? 'all-profiles',
  ].join('|');
}

/**
 * Builds filtered Phrasebank phrase and declarative rule candidates over 100% of
 * the workspace without first-N truncation:
 * - Enforces active `language`, `section`, `rhetoricalFunction`, `register`, `kind`,
 *   `variantRole`, and `includeArchived` filters BEFORE ranking.
 * - Restricts each phrase's `primarySurface` and `aliases` strictly to variants
 *   satisfying active `language` and `variantRole` filters.
 * - Separates declarative editorial rules and scopes them strictly by `language`,
 *   `scopeSection`, `includeArchived`, and optional `activeProfileId`.
 */
export function buildFilteredPhrasebankCandidates(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  filters: PhraseSearchFilters = {},
  options?: {
    readonly activeProfileId?: string | null;
    readonly onlyActiveProfileRules?: boolean;
    readonly persistenceIdentity?: PhrasebankWorkspaceIdentity | null;
  },
): FilteredPhrasebankCandidateBundle {
  const languageFilter = filters.language ?? 'all';
  const kindFilter = filters.kind ?? 'all';
  const functionFilter = filters.rhetoricalFunction ?? 'all';
  const sectionFilter = filters.section ?? 'all';
  const registerFilter = filters.register ?? 'all';
  const roleFilter = filters.variantRole ?? 'all';
  const includeArchived = filters.includeArchived ?? false;

  const variantsByPhrase = new Map<string, PhraseVariantRecord[]>();
  for (const variant of snapshot.variants) {
    const list = variantsByPhrase.get(variant.phraseId) ?? [];
    list.push(variant);
    variantsByPhrase.set(variant.phraseId, list);
  }

  const phraseCandidates: HybridRetrievalCandidate[] = [];
  const projectionNarrowedRecordKeys = new Set<string>();

  for (const phrase of snapshot.phrases) {
    if (!includeArchived && phrase.archived) continue;
    if (kindFilter !== 'all' && phrase.kind !== kindFilter) continue;
    if (functionFilter !== 'all' && phrase.rhetoricalFunction !== functionFilter) continue;
    if (sectionFilter !== 'all' && phrase.section !== sectionFilter) continue;
    if (registerFilter !== 'all' && phrase.register !== registerFilter) continue;

    const allVariants = [...(variantsByPhrase.get(phrase.id) ?? [])].sort(
      compareVariantOrder,
    );
    if (allVariants.length === 0) continue;

    const eligibleVariants = allVariants.filter((v) => {
      if (languageFilter !== 'all' && !languageMatchesFilter(v.language, languageFilter)) {
        return false;
      }
      if (roleFilter !== 'all' && v.role !== roleFilter) {
        return false;
      }
      return true;
    });

    if (eligibleVariants.length === 0) continue;

    const preferredEligible = eligibleVariants.find((v) => v.role === 'preferred');
    const primarySurface = preferredEligible
      ? preferredEligible.text
      : eligibleVariants[0]!.text;
    const surfaceLangSources = new Map<string, LanguageUse[]>();
    const aliasSet = new Set<string>();
    for (const v of eligibleVariants) {
      const list = surfaceLangSources.get(v.text) ?? [];
      list.push(v.language);
      surfaceLangSources.set(v.text, list);
      if (v.text !== primarySurface) {
        aliasSet.add(v.text);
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

    const recordKey = formatEmbeddingRecordKey('phrasebank-entry', phrase.id);
    if (eligibleVariants.length !== allVariants.length) {
      projectionNarrowedRecordKeys.add(recordKey);
    }

    const language = resolveCollectionLanguage(eligibleVariants.map((v) => v.language));
    const domainContext = `${phrase.section} · ${phrase.rhetoricalFunction} · ${phrase.register}`;
    const definitionText = [
      phrase.grammaticalPattern,
      phrase.equivalenceNote,
      phrase.usageRestrictions,
      ...eligibleVariants.map((v) => v.usageNote),
    ]
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .join(' · ');

    phraseCandidates.push({
      recordKey,
      resultIdentityKey: recordKey,
      itemId: phrase.id,
      kind: 'phrasebank-entry',
      itemType: 'phrasebank-entry',
      primarySurface,
      aliases,
      language,
      primarySurfaceLanguage,
      aliasLanguages,
      primarySurfaceLanguages,
      aliasLanguageSets,
      domainContext,
      definitionText,
      lifecycleStatus: phrase.archived ? 'archived' : 'active',
      archived: phrase.archived,
      protectedForm: false,
      freshness: {
        phrasebankWorkspaceId: options?.persistenceIdentity?.workspaceId,
        phrasebankWorkspaceGeneration: options?.persistenceIdentity?.workspaceGeneration,
        phrasebankRevision: snapshot.workspaceRevision,
        phrasebankSnapshotDigest: options?.persistenceIdentity?.snapshotDigest,
      },
    });
  }

  const activeProfile =
    options?.activeProfileId
      ? snapshot.profiles.find((p) => p.id === options.activeProfileId) ?? null
      : null;
  const profileRuleIds = activeProfile ? new Set(activeProfile.ruleIds) : null;

  const ruleCandidates: HybridRetrievalCandidate[] = [];
  for (const rule of snapshot.rules) {
    if (!includeArchived && !rule.active) continue;
    if (
      languageFilter !== 'all' &&
      !languageMatchesFilter(rule.language, languageFilter)
    ) {
      continue;
    }
    if (
      sectionFilter !== 'all' &&
      rule.scopeSection !== 'all' &&
      rule.scopeSection !== sectionFilter
    ) {
      continue;
    }
    if (options?.onlyActiveProfileRules && profileRuleIds && !profileRuleIds.has(rule.id)) {
      continue;
    }

    const aliases =
      rule.preferredReplacement && rule.preferredReplacement !== rule.literalTarget
        ? [rule.preferredReplacement]
        : [];
    const recordKey = formatEmbeddingRecordKey('phrasebank-rule', rule.id);
    const inActiveProfile = profileRuleIds ? profileRuleIds.has(rule.id) : false;
    const ruleLanguage = resolveLanguageUseLabel(rule.language);

    ruleCandidates.push({
      recordKey,
      resultIdentityKey: recordKey,
      itemId: rule.id,
      kind: 'phrasebank-rule',
      itemType: 'phrasebank-rule',
      primarySurface: rule.literalTarget,
      aliases,
      language: ruleLanguage,
      primarySurfaceLanguage: ruleLanguage,
      aliasLanguages: aliases.map(() => ruleLanguage),
      primarySurfaceLanguages: [ruleLanguage],
      aliasLanguageSets: aliases.map(() => [ruleLanguage]),
      domainContext: `${rule.scopeSection} · ${rule.kind}${
        activeProfile
          ? inActiveProfile
            ? ` · in profile "${activeProfile.name}"`
            : ` · outside profile "${activeProfile.name}"`
          : ''
      }`,
      definitionText: rule.rationale,
      lifecycleStatus: rule.active ? 'active' : 'archived',
      archived: !rule.active,
      protectedForm: false,
      freshness: {
        phrasebankWorkspaceId: options?.persistenceIdentity?.workspaceId,
        phrasebankWorkspaceGeneration: options?.persistenceIdentity?.workspaceGeneration,
        phrasebankRevision: snapshot.workspaceRevision,
        phrasebankSnapshotDigest: options?.persistenceIdentity?.snapshotDigest,
      },
    });
  }

  const ignoredPhraseFacets: string[] = [];
  if (functionFilter !== 'all') ignoredPhraseFacets.push(`function=${functionFilter}`);
  if (registerFilter !== 'all') ignoredPhraseFacets.push(`register=${registerFilter}`);
  if (roleFilter !== 'all') ignoredPhraseFacets.push(`variantRole=${roleFilter}`);
  if (kindFilter !== 'all') ignoredPhraseFacets.push(`kind=${kindFilter}`);

  const ruleScopeDisclosure =
    ignoredPhraseFacets.length > 0
      ? `Declarative editorial rules are scoped by language (${languageFilter}) and section (${sectionFilter}); phrase-only facets (${ignoredPhraseFacets.join(', ')}) apply only to Phrases & Collocations.`
      : `Declarative editorial rules are scoped by language (${languageFilter}) and section (${sectionFilter}).`;

  return {
    phraseCandidates,
    ruleCandidates,
    projectionNarrowedRecordKeys,
    ruleScopeDisclosure,
  };
}

export interface PhrasebankContextualPhraseMatch {
  readonly phrase: PhraseRecord;
  readonly eligibleVariants: readonly PhraseVariantRecord[];
  readonly allVariants: readonly PhraseVariantRecord[];
  readonly hit: HybridRetrievalResultItem;
  readonly denseOmittedByFacetProjection: boolean;
}

export interface PhrasebankContextualRuleMatch {
  readonly rule: EditorialRuleRecord;
  readonly attachedToActiveProfile: boolean;
  readonly hit: HybridRetrievalResultItem;
}

export interface PhrasebankDurableDenseEligibility {
  readonly eligibleForDense: boolean;
  readonly blockedReason: string | null;
}

/**
 * Checks whether the current Phrasebank session is backed by a verified durable
 * workspace identity that matches the active session revision and the shared
 * semantic index scope. Unsaved session drafts never use stale durable vectors.
 */
export function evaluatePhrasebankDurableDenseEligibility(params: {
  readonly workspace: PhraseEditorialWorkspaceSnapshot;
  readonly persistenceIdentity: PhrasebankWorkspaceIdentity | null;
  readonly hasPendingProposal?: boolean;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
}): PhrasebankDurableDenseEligibility {
  if (params.hasPendingProposal) {
    return {
      eligibleForDense: false,
      blockedReason:
        'A reviewed Phrasebank proposal is pending approval. Approve or cancel it before running durable semantic RRF; exact and lexical search remain active over the live session.',
    };
  }
  if (!params.persistenceIdentity) {
    return {
      eligibleForDense: false,
      blockedReason:
        'Current Phrasebank workspace is session-only (not backed by a verified saved local workspace). Local semantic RRF uses only verified durable workspace embeddings; exact and lexical search remain active over all live session entries.',
    };
  }
  if (
    params.persistenceIdentity.workspaceRevision !==
    params.workspace.workspaceRevision
  ) {
    return {
      eligibleForDense: false,
      blockedReason: `Session revision (Rev ${params.workspace.workspaceRevision}) differs from verified durable workspace revision (Rev ${params.persistenceIdentity.workspaceRevision}). Using exact and lexical search over live session state.`,
    };
  }
  if (params.documentScope) {
    const scopeExt = params.documentScope as EmbeddingIndexScopeKey & {
      readonly phrasebankWorkspaceId?: string;
      readonly phrasebankWorkspaceGeneration?: string;
      readonly phrasebankRevision?: number;
      readonly phrasebankSnapshotDigest?: string;
    };
    if (
      scopeExt.phrasebankWorkspaceId &&
      scopeExt.phrasebankWorkspaceId !== params.persistenceIdentity.workspaceId
    ) {
      return {
        eligibleForDense: false,
        blockedReason:
          'Semantic index Phrasebank workspace ID does not match the active durable workspace.',
      };
    }
    if (
      scopeExt.phrasebankWorkspaceGeneration &&
      scopeExt.phrasebankWorkspaceGeneration !==
        params.persistenceIdentity.workspaceGeneration
    ) {
      return {
        eligibleForDense: false,
        blockedReason:
          'Semantic index Phrasebank workspace generation is stale relative to the active durable workspace.',
      };
    }
    if (
      scopeExt.phrasebankRevision !== undefined &&
      scopeExt.phrasebankRevision !== params.persistenceIdentity.workspaceRevision
    ) {
      return {
        eligibleForDense: false,
        blockedReason:
          'Semantic index Phrasebank revision is stale relative to the active durable workspace.',
      };
    }
    if (
      scopeExt.phrasebankSnapshotDigest &&
      scopeExt.phrasebankSnapshotDigest !==
        params.persistenceIdentity.snapshotDigest
    ) {
      return {
        eligibleForDense: false,
        blockedReason:
          'Semantic index Phrasebank snapshot digest does not match the active durable workspace.',
      };
    }
  }
  return {
    eligibleForDense: true,
    blockedReason: null,
  };
}

export interface PhrasebankContextualRetrievalReport {
  readonly query: string;
  readonly mode: 'hybrid-rrf' | 'exact-and-lexical-only';
  readonly phraseMatches: readonly PhrasebankContextualPhraseMatch[];
  readonly ruleMatches: readonly PhrasebankContextualRuleMatch[];
  readonly totalEligiblePhrases: number;
  readonly totalEligibleRules: number;
  readonly projectionNarrowedPhraseCount: number;
  readonly coverage: HybridRetrievalCoverage;
  readonly ruleScopeDisclosure: string;
  readonly denseBlockedReason: string | null;
}

/**
 * Retrieves contextual Phrasebank phrases and separately scoped editorial rules
 * over 100% of the current workspace (>120 records supported without pre-truncation).
 *
 * - Exact/lexical search always runs against the live session workspace.
 * - Optional dense RRF runs ONLY when the session matches the verified durable
 *   workspace identity (`persistenceIdentity`) and omits dense vectors for individual
 *   records whose filtered variant projection differs from the full indexed record
 *   or whose stored freshness metadata differs from `persistenceIdentity`.
 */
export function retrievePhrasebankContextualMatches(params: {
  readonly query: string;
  readonly workspace: PhraseEditorialWorkspaceSnapshot;
  readonly filters?: PhraseSearchFilters;
  readonly activeProfileId?: string | null;
  readonly onlyActiveProfileRules?: boolean;
  readonly includeRules?: boolean;
  readonly includeContextLexicalFields?: boolean;
  readonly persistenceIdentity?: PhrasebankWorkspaceIdentity | null;
  readonly hasPendingProposal?: boolean;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
  readonly queryEmbedding?: ValidatedEmbeddingRecord | null;
  readonly topK?: number;
  readonly minLexicalSimilarity?: number;
  readonly minDenseCosine?: number;
  readonly rrfK?: number;
}): PhrasebankContextualRetrievalReport {
  const filters = params.filters ?? {};
  const includeRules = params.includeRules ?? true;
  const topK = params.topK ?? 50;
  const minLexicalSimilarity = params.minLexicalSimilarity ?? 0.22;
  const minDenseCosine = params.minDenseCosine ?? 0.35;

  const bundle = buildFilteredPhrasebankCandidates(params.workspace, filters, {
    activeProfileId: params.activeProfileId,
    onlyActiveProfileRules: params.onlyActiveProfileRules,
    persistenceIdentity: params.persistenceIdentity,
  });

  const allCandidates: HybridRetrievalCandidate[] = includeRules
    ? [...bundle.phraseCandidates, ...bundle.ruleCandidates]
    : [...bundle.phraseCandidates];

  const durableEligibility = evaluatePhrasebankDurableDenseEligibility({
    workspace: params.workspace,
    persistenceIdentity: params.persistenceIdentity ?? null,
    hasPendingProposal: params.hasPendingProposal,
    documentScope: params.documentScope,
  });

  let effectiveDocScope: EmbeddingIndexScopeKey | undefined =
    durableEligibility.eligibleForDense
      ? (params.documentScope ?? undefined)
      : undefined;
  let effectiveQueryEmbedding: ValidatedEmbeddingRecord | undefined =
    durableEligibility.eligibleForDense
      ? (params.queryEmbedding ?? undefined)
      : undefined;
  let denseBlockedReason: string | null = durableEligibility.blockedReason;

  if (effectiveDocScope) {
    try {
      assertValidEmbeddingScope(effectiveDocScope);
      if (effectiveDocScope.taskProfile !== 'retrieval-document') {
        throw new SemanticEmbeddingContractError(
          'INCOMPATIBLE_TASK_PURPOSE',
          `Phrasebank document scope requires taskProfile "retrieval-document", received "${effectiveDocScope.taskProfile}".`,
        );
      }
    } catch (err) {
      denseBlockedReason =
        err instanceof Error
          ? err.message
          : 'Phrasebank document embedding scope is incompatible.';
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
          `Phrasebank query embedding requires taskProfile "retrieval-query", received "${effectiveQueryEmbedding.scope.taskProfile}".`,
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
          `Query embedding space "${effectiveQueryEmbedding.scope.space.backend}" does not match Phrasebank document scope "${effectiveDocScope.space.backend}".`,
        );
      }
    } catch (err) {
      denseBlockedReason =
        err instanceof Error
          ? err.message
          : 'Phrasebank query embedding is incompatible with the active document scope.';
      effectiveQueryEmbedding = undefined;
    }
  }

  // Build a filtered index view if dense retrieval is active so that:
  // 1) Any record whose filtered variant projection narrowed (`projectionNarrowedRecordKeys`)
  //    is omitted from dense comparison (preventing an indexed ineligible variant from
  //    producing a dense hit).
  // 2) Any stored record whose freshness metadata does not match `persistenceIdentity`
  //    is excluded fail-closed.
  let effectiveIndex: ScopedSemanticEmbeddingIndex | undefined = undefined;
  if (
    durableEligibility.eligibleForDense &&
    params.embeddingIndex &&
    effectiveQueryEmbedding &&
    params.persistenceIdentity
  ) {
    const resolvedScope =
      effectiveDocScope ??
      params.embeddingIndex.findCompatiblePartition(
        effectiveQueryEmbedding.scope.space,
        'retrieval-document',
      );
    if (resolvedScope) {
      const filteredIndex = new ScopedSemanticEmbeddingIndex({
        pinnedSpace: resolvedScope.space,
      });
      const rawRecords = params.embeddingIndex.getRecordsByScope(resolvedScope);
      const validRecords: ValidatedEmbeddingRecord[] = [];
      for (const rec of rawRecords) {
        if (rec.kind !== 'phrasebank-entry' && rec.kind !== 'phrasebank-rule') {
          continue;
        }
        if (bundle.projectionNarrowedRecordKeys.has(rec.recordKey)) {
          continue;
        }
        const f = rec.freshness;
        if (
          f.phrasebankWorkspaceId &&
          f.phrasebankWorkspaceId !== params.persistenceIdentity.workspaceId
        ) {
          continue;
        }
        if (
          f.phrasebankWorkspaceGeneration &&
          f.phrasebankWorkspaceGeneration !==
            params.persistenceIdentity.workspaceGeneration
        ) {
          continue;
        }
        if (
          f.phrasebankRevision !== undefined &&
          f.phrasebankRevision !== params.persistenceIdentity.workspaceRevision
        ) {
          continue;
        }
        if (
          f.phrasebankSnapshotDigest &&
          f.phrasebankSnapshotDigest !==
            params.persistenceIdentity.snapshotDigest
        ) {
          continue;
        }
        validRecords.push(rec);
      }
      if (validRecords.length > 0) {
        filteredIndex.ingestValidatedRecords(validRecords, {
          expectedScope: resolvedScope,
        });
      }
      effectiveIndex = filteredIndex;
      effectiveDocScope = resolvedScope;
    } else {
      effectiveIndex = params.embeddingIndex;
    }
  }

  const retrieval = retrieveHybridMatches({
    query: params.query,
    candidates: allCandidates,
    embeddingIndex: effectiveIndex,
    documentScope: effectiveDocScope,
    queryEmbedding: effectiveQueryEmbedding,
    includeArchived: filters.includeArchived ?? false,
    includeContextLexicalFields: params.includeContextLexicalFields ?? true,
    topK: Math.max(topK, allCandidates.length),
    rrfK: params.rrfK,
    minLexicalSimilarity,
    minDenseCosine,
  });

  const phrasesById = new Map<string, PhraseRecord>(
    params.workspace.phrases.map((p) => [p.id, p]),
  );
  const rulesById = new Map<string, EditorialRuleRecord>(
    params.workspace.rules.map((r) => [r.id, r]),
  );
  const variantsByPhrase = new Map<string, PhraseVariantRecord[]>();
  for (const variant of params.workspace.variants) {
    const list = variantsByPhrase.get(variant.phraseId) ?? [];
    list.push(variant);
    variantsByPhrase.set(variant.phraseId, list);
  }

  const activeProfile =
    params.activeProfileId
      ? params.workspace.profiles.find((p) => p.id === params.activeProfileId) ?? null
      : null;
  const activeProfileRuleIds = activeProfile ? new Set(activeProfile.ruleIds) : null;

  const languageFilter = filters.language ?? 'all';
  const roleFilter = filters.variantRole ?? 'all';

  const phraseMatches: PhrasebankContextualPhraseMatch[] = [];
  const ruleMatches: PhrasebankContextualRuleMatch[] = [];

  for (const hit of retrieval.results) {
    if (hit.kind === 'phrasebank-entry') {
      const phrase = phrasesById.get(hit.itemId);
      if (!phrase) continue;
      const allVariants = [...(variantsByPhrase.get(phrase.id) ?? [])].sort(
        compareVariantOrder,
      );
      const eligibleVariants = allVariants.filter((v) => {
        if (
          languageFilter !== 'all' &&
          !languageMatchesFilter(v.language, languageFilter)
        ) {
          return false;
        }
        if (roleFilter !== 'all' && v.role !== roleFilter) {
          return false;
        }
        return true;
      });
      phraseMatches.push({
        phrase,
        eligibleVariants,
        allVariants,
        hit,
        denseOmittedByFacetProjection: bundle.projectionNarrowedRecordKeys.has(
          hit.recordKey,
        ),
      });
    } else if (hit.kind === 'phrasebank-rule' && includeRules) {
      const rule = rulesById.get(hit.itemId);
      if (!rule) continue;
      ruleMatches.push({
        rule,
        attachedToActiveProfile: activeProfileRuleIds
          ? activeProfileRuleIds.has(rule.id)
          : false,
        hit,
      });
    }
  }

  return {
    query: params.query.trim(),
    mode: retrieval.mode,
    phraseMatches: phraseMatches.slice(0, topK),
    ruleMatches: ruleMatches.slice(0, topK),
    totalEligiblePhrases: bundle.phraseCandidates.length,
    totalEligibleRules: bundle.ruleCandidates.length,
    projectionNarrowedPhraseCount: bundle.projectionNarrowedRecordKeys.size,
    coverage: retrieval.coverage,
    ruleScopeDisclosure: bundle.ruleScopeDisclosure,
    denseBlockedReason,
  };
}


// --- Bounded Local 2–5 Token N-Gram Phrase Candidate Demo (WP05 P4) ---

export const NGRAM_DEMO_LIMITS = Object.freeze({
  maxInputChars: 50_000,
  minN: 2,
  maxN: 5,
  maxCandidates: 200,
});

export interface NgramSpanOccurrence {
  readonly start: number;
  readonly end: number;
  readonly section: ImradSection;
}

export interface LocalNgramCandidate {
  readonly surface: string;
  readonly tokenCount: number;
  readonly frequency: number;
  readonly sections: readonly ImradSection[];
  readonly spans: readonly NgramSpanOccurrence[];
  readonly nestedInsideLonger: boolean;
  readonly descriptiveFrequencyOnly: true;
}

export interface LocalNgramExtractionResult {
  readonly inputCharCount: number;
  readonly sentenceCount: number;
  readonly candidates: readonly LocalNgramCandidate[];
  readonly truncated: boolean;
  readonly descriptiveFrequencyOnly: true;
  readonly disclosure: string;
}

const PRESERVED_ABBREVIATIONS = new Set([
  'et al.',
  'al.',
  'e.g.',
  'i.e.',
  'vs.',
  'fig.',
  'Fig.',
  'dr.',
  'Dr.',
  'ark.',
]);

const SECTION_HEADING_MAP: Readonly<Record<string, ImradSection>> = {
  abstract: 'abstract',
  introduction: 'introduction',
  methods: 'methods',
  materials: 'methods',
  results: 'results',
  discussion: 'discussion',
  conclusion: 'conclusion',
  conclusions: 'conclusion',
};

function detectSectionHeading(line: string): ImradSection | null {
  const cleaned = line
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/:$/, '')
    .toLowerCase();
  return SECTION_HEADING_MAP[cleaned] ?? null;
}

interface PositionedToken {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly endsSentence: boolean;
}

function tokenizeLineWithExactSpans(line: string, lineOffset: number): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  const tokenRegex = /\S+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    let raw = match[0];
    let start = lineOffset + match.index;
    let end = start + raw.length;

    // Trim leading non-word wrappers (quotes/parens) while preserving exact span
    while (raw.length > 0 && /^[("'[\u201c\u2018]/.test(raw)) {
      raw = raw.slice(1);
      start += 1;
    }

    let endsSentence = false;
    // Preserve trailing punctuation for known scientific abbreviations like "al." / "ark."
    if (raw.length > 0 && !PRESERVED_ABBREVIATIONS.has(raw)) {
      while (raw.length > 0 && /[)"'\u201d\u2019,;:!?]$/.test(raw)) {
        const last = raw[raw.length - 1];
        if (last === '!' || last === '?') endsSentence = true;
        raw = raw.slice(0, -1);
        end -= 1;
      }
      if (raw.endsWith('.') && !PRESERVED_ABBREVIATIONS.has(raw)) {
        endsSentence = true;
        raw = raw.slice(0, -1);
        end -= 1;
      }
    }

    if (raw.length > 0) {
      tokens.push({ text: raw, start, end, endsSentence });
    }
  }
  return tokens;
}

/**
 * Bounded local 2–5 token n-gram phrase candidate demonstration over project-authored
 * synthetic text. Respects section/sentence boundaries, preserves exact UTF-16 spans
 * and exact Unicode/case distinctions (`p53` vs `P53`, `İ` vs `I` vs `ı`), keeps
 * nested spans intact, and reports descriptive frequency ONLY (no statistical claim,
 * no automatic canonical promotion).
 */
export function extractBoundedLocalNgramCandidates(
  sourceText: string,
  options: {
    readonly minN?: number;
    readonly maxN?: number;
    readonly maxCandidates?: number;
  } = {},
): LocalNgramExtractionResult {
  if (typeof sourceText !== 'string') {
    throw new Error('Source text must be a string.');
  }
  if (sourceText.length > NGRAM_DEMO_LIMITS.maxInputChars) {
    throw new Error(
      `Bounded n-gram demo input (${sourceText.length} UTF-16 chars) exceeds maximum ${NGRAM_DEMO_LIMITS.maxInputChars} characters.`,
    );
  }

  const minN = Math.max(NGRAM_DEMO_LIMITS.minN, Math.min(NGRAM_DEMO_LIMITS.maxN, options.minN ?? 2));
  const maxN = Math.max(minN, Math.min(NGRAM_DEMO_LIMITS.maxN, options.maxN ?? 5));
  const maxCandidates = Math.max(
    1,
    Math.min(NGRAM_DEMO_LIMITS.maxCandidates, options.maxCandidates ?? NGRAM_DEMO_LIMITS.maxCandidates),
  );

  // Split lines while tracking exact UTF-16 offsets
  const sentences: Array<{ section: ImradSection; tokens: PositionedToken[] }> = [];
  let currentSection: ImradSection = 'general';
  let cursor = 0;

  while (cursor < sourceText.length) {
    const nlIndex = sourceText.indexOf('\n', cursor);
    const lineEnd = nlIndex === -1 ? sourceText.length : nlIndex;
    const rawLine = sourceText.slice(cursor, lineEnd);
    const trimmedLine = rawLine.trim();

    const headingSection = detectSectionHeading(trimmedLine);
    if (headingSection) {
      currentSection = headingSection;
    } else if (trimmedLine.length > 0) {
      const lineTokens = tokenizeLineWithExactSpans(rawLine, cursor);
      let currentSentence: PositionedToken[] = [];
      for (const tok of lineTokens) {
        currentSentence.push(tok);
        if (tok.endsSentence) {
          sentences.push({ section: currentSection, tokens: currentSentence });
          currentSentence = [];
        }
      }
      if (currentSentence.length > 0) {
        sentences.push({ section: currentSection, tokens: currentSentence });
      }
    }

    cursor = nlIndex === -1 ? sourceText.length : nlIndex + 1;
  }

  const candidateMap = new Map<
    string,
    {
      surface: string;
      tokenCount: number;
      spans: NgramSpanOccurrence[];
      sections: Set<ImradSection>;
    }
  >();

  for (const sentence of sentences) {
    const toks = sentence.tokens;
    for (let i = 0; i < toks.length; i += 1) {
      for (let n = minN; n <= maxN && i + n <= toks.length; n += 1) {
        const start = toks[i].start;
        const end = toks[i + n - 1].end;
        const surface = sourceText.slice(start, end);
        if (surface.trim().length === 0) continue;

        let entry = candidateMap.get(surface);
        if (!entry) {
          entry = {
            surface,
            tokenCount: n,
            spans: [],
            sections: new Set(),
          };
          candidateMap.set(surface, entry);
        }
        entry.spans.push({ start, end, section: sentence.section });
        entry.sections.add(sentence.section);
      }
    }
  }

  const allEntries = Array.from(candidateMap.values());
  const allTokenArrays = allEntries.map((e) => ({
    surface: e.surface,
    tokens: e.surface.split(/\s+/).filter(Boolean),
  }));

  const isStrictTokenSubsequence = (
    shortTokens: readonly string[],
    longTokens: readonly string[],
  ): boolean => {
    if (shortTokens.length === 0 || longTokens.length <= shortTokens.length) return false;
    const maxStart = longTokens.length - shortTokens.length;
    for (let i = 0; i <= maxStart; i += 1) {
      let match = true;
      for (let j = 0; j < shortTokens.length; j += 1) {
        if (longTokens[i + j] !== shortTokens[j]) {
          match = false;
          break;
        }
      }
      if (match) return true;
    }
    return false;
  };

  const sorted: LocalNgramCandidate[] = allEntries
    .map((entry): LocalNgramCandidate => {
      const entryTokens = entry.surface.split(/\s+/).filter(Boolean);
      const nestedInsideLonger = allTokenArrays.some(
        (other) =>
          other.tokens.length > entryTokens.length &&
          isStrictTokenSubsequence(entryTokens, other.tokens),
      );
      return {
        surface: entry.surface,
        tokenCount: entry.tokenCount,
        frequency: entry.spans.length,
        sections: Array.from(entry.sections).sort(compareCodeUnits),
        spans: entry.spans,
        nestedInsideLonger,
        descriptiveFrequencyOnly: true,
      };
    })
    .sort((a, b) => {
      if (b.frequency !== a.frequency) return b.frequency - a.frequency;
      if (b.tokenCount !== a.tokenCount) return b.tokenCount - a.tokenCount;
      return compareCodeUnits(a.surface, b.surface);
    });

  const truncated = sorted.length > maxCandidates;
  const candidates = truncated ? sorted.slice(0, maxCandidates) : sorted;

  return deepFreeze({
    inputCharCount: sourceText.length,
    sentenceCount: sentences.length,
    candidates,
    truncated,
    descriptiveFrequencyOnly: true,
    disclosure:
      'Bounded local 2–5 token n-gram demonstration over synthetic text. Frequencies are strictly descriptive counts within this local input (NOT statistical significance, NOT canonical terminology, and never auto-promoted).',
  });
}
