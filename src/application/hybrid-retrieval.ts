import {
  isExpressionProtected,
  compareCodeUnits,
  type Concept,
  type Expression,
  type LanguageUse,
  type LibrarySnapshot,
} from '../domain/schema';
import type {
  EditorialRuleRecord,
  PhraseEditorialWorkspaceSnapshot,
  PhraseRecord,
  PhraseVariantRecord,
} from '../domain/phrasebank';
import type { PhrasebankWorkspaceRecord } from '../domain/phrasebank-persistence';
import {
  areEmbeddingSpacesCompatible,
  areStorageScopesIdentical,
  assertValidEmbeddingScope,
  assertValidLocalEmbeddingSpace,
  assertValidValidatedEmbeddingRecord,
  computeAsymmetricRetrievalCosine,
  computeEmbeddingContentDigest,
  formatEmbeddingRecordKey,
  formatEmbeddingScopeKey,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  renderStructuredEmbeddingRuntimeInput,
  SemanticEmbeddingContractError,
  validateEmbeddingComparisonCompatibility,
  type EmbeddingIndexScopeKey,
  type EmbeddingRecordKind,
  type EmbeddingSourceFreshness,
  type EmbeddingTaskProfile,
  type LocalEmbeddingSpaceIdentity,
  type StructuredEmbeddingInputItem,
  type ValidatedEmbeddingRecord,
} from '../domain/semantic-embeddings';
import type { ReviewGroup } from './review-groups';
import {
  foldTurkishSafeCase,
  turkishComparisonKey,
} from './turkish-tokenizer';

/**
 * FC-B06A (FC06 Part A) — Partitioned In-Memory Scoped Index & Hybrid Retrieval Engine
 *
 * - Partitioned strictly by canonical storage scope (`space` + exact `taskProfile`).
 * - Zero silent clearing on mismatched insert; atomic ingestion validation.
 * - Independent exact-match scientific priority (`p53` !== `P53`, `CD4+` !== `CD4++`),
 *   separate lexical & dense rank lists, and deterministic Reciprocal Rank Fusion
 *   (`RRF k = 60` default, 1-based ranks, deterministic ID tie-break).
 * - Preserves true homonyms by `conceptId` / `resultIdentityKey` and derives actual
 *   record language without hardcoding `'en'`.
 */

export const DEFAULT_RRF_K = 60 as const;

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

export function resolveLanguageUseLabel(
  lang: LanguageUse,
): 'en' | 'en-US' | 'en-GB' | 'tr' | 'shared' | 'undetermined' {
  if (lang.kind === 'language') return lang.tag;
  if (lang.kind === 'shared') return 'shared';
  return 'undetermined';
}

export function resolveCollectionLanguage(languages: readonly LanguageUse[]): string {
  const concreteTags = new Set<string>();
  let hasEn = false;
  let hasTr = false;
  let hasShared = false;

  for (const lang of languages) {
    if (lang.kind === 'language') {
      concreteTags.add(lang.tag);
      if (lang.tag === 'tr') {
        hasTr = true;
      } else {
        hasEn = true;
      }
    } else if (lang.kind === 'shared') {
      hasShared = true;
    }
  }

  if (hasEn && hasTr) return 'mixed';
  if (concreteTags.size === 1) return Array.from(concreteTags)[0]!;
  if (concreteTags.size > 1) return hasEn ? 'en' : 'mixed';
  if (hasShared) return 'shared';
  return 'undetermined';
}

/**
 * Preserves deduplicated, deterministically ordered per-surface language provenance
 * labels (e.g. `['en', 'tr']` when the same surface appears under both languages)
 * instead of collapsing multi-source surfaces solely to `'mixed'`.
 */
export function resolveSurfaceLanguageSet(
  languages: readonly LanguageUse[],
): readonly string[] {
  if (languages.length === 0) return ['undetermined'];
  const labels = new Set<string>();
  for (const lang of languages) {
    labels.add(resolveLanguageUseLabel(lang));
  }
  return Array.from(labels).sort(compareCodeUnits);
}

export type SurfaceLanguageSpec = string | readonly string[] | undefined;

interface PartitionBucket {
  readonly scope: EmbeddingIndexScopeKey;
  readonly records: Map<string, ValidatedEmbeddingRecord>;
}

/**
 * In-memory partitioned embedding index. Records are partitioned by canonical
 * storage scope (`space` + exact `taskProfile`), never silently clearing prior
 * scopes on insert and never permitting mixed partial writes.
 */
export class ScopedSemanticEmbeddingIndex {
  private readonly partitions = new Map<string, PartitionBucket>();
  private pinnedSpace: LocalEmbeddingSpaceIdentity | null = null;

  constructor(options?: {
    readonly pinnedSpace?: LocalEmbeddingSpaceIdentity | null;
  }) {
    if (options?.pinnedSpace) {
      assertValidLocalEmbeddingSpace(options.pinnedSpace);
      this.pinnedSpace = options.pinnedSpace;
    }
  }

  public getPinnedSpace(): LocalEmbeddingSpaceIdentity | null {
    return this.pinnedSpace;
  }

  public setPinnedSpace(space: LocalEmbeddingSpaceIdentity | null): void {
    if (space !== null) {
      assertValidLocalEmbeddingSpace(space);
    }
    this.pinnedSpace = space;
  }

  public getPartitionScopes(): EmbeddingIndexScopeKey[] {
    return Array.from(this.partitions.values()).map((bucket) => bucket.scope);
  }

  public getActiveScope(): EmbeddingIndexScopeKey | null {
    if (this.partitions.size !== 1) return null;
    const only = this.partitions.values().next().value;
    return only ? only.scope : null;
  }

  public findPartitionsByTaskProfile(
    taskProfile: EmbeddingTaskProfile,
  ): EmbeddingIndexScopeKey[] {
    const out: EmbeddingIndexScopeKey[] = [];
    for (const bucket of this.partitions.values()) {
      if (bucket.scope.taskProfile === taskProfile) {
        out.push(bucket.scope);
      }
    }
    return out;
  }

  public findCompatiblePartition(
    space: LocalEmbeddingSpaceIdentity,
    taskProfile: EmbeddingTaskProfile,
  ): EmbeddingIndexScopeKey | undefined {
    assertValidLocalEmbeddingSpace(space);
    for (const bucket of this.partitions.values()) {
      if (
        bucket.scope.taskProfile === taskProfile &&
        areEmbeddingSpacesCompatible(bucket.scope.space, space)
      ) {
        return bucket.scope;
      }
    }
    return undefined;
  }

  public getRecordCount(scope?: EmbeddingIndexScopeKey): number {
    if (scope) {
      const bucket = this.partitions.get(formatEmbeddingScopeKey(scope));
      return bucket ? bucket.records.size : 0;
    }
    let total = 0;
    for (const bucket of this.partitions.values()) {
      total += bucket.records.size;
    }
    return total;
  }

  public size(): number {
    return this.getRecordCount();
  }

  public clear(): void {
    this.partitions.clear();
  }

  public clearScope(scope: EmbeddingIndexScopeKey): number {
    const key = formatEmbeddingScopeKey(scope);
    const bucket = this.partitions.get(key);
    if (!bucket) return 0;
    const removed = bucket.records.size;
    this.partitions.delete(key);
    return removed;
  }

  public invalidateIncompatibleSpaces(
    expectedSpace: LocalEmbeddingSpaceIdentity,
  ): number {
    assertValidLocalEmbeddingSpace(expectedSpace);
    let removed = 0;
    for (const [scopeKey, bucket] of this.partitions.entries()) {
      if (!areEmbeddingSpacesCompatible(bucket.scope.space, expectedSpace)) {
        removed += bucket.records.size;
        this.partitions.delete(scopeKey);
      }
    }
    return removed;
  }

  public invalidateStaleRecords(
    predicate: (record: ValidatedEmbeddingRecord) => boolean,
  ): number {
    let removed = 0;
    for (const [scopeKey, bucket] of this.partitions.entries()) {
      for (const [recKey, rec] of bucket.records.entries()) {
        if (predicate(rec)) {
          bucket.records.delete(recKey);
          removed++;
        }
      }
      if (bucket.records.size === 0) {
        this.partitions.delete(scopeKey);
      }
    }
    return removed;
  }

  public upsert(
    record: ValidatedEmbeddingRecord,
    options?: { readonly expectedScope?: EmbeddingIndexScopeKey },
  ): void {
    this.ingestValidatedRecords([record], options);
  }

  /**
   * Atomically validates EVERY record in `records` before mutating any partition.
   * Rejects legacy Gemini vectors, invalid vectors, mismatched `expectedScope`,
   * or `pinnedSpace` mismatches with zero partial writes and zero silent clearing.
   */
  public ingestValidatedRecords(
    records: readonly ValidatedEmbeddingRecord[],
    options?: { readonly expectedScope?: EmbeddingIndexScopeKey },
  ): void {
    if (options?.expectedScope) {
      assertValidEmbeddingScope(options.expectedScope);
    }

    const validatedEntries: Array<{
      readonly scopeKey: string;
      readonly record: ValidatedEmbeddingRecord;
    }> = [];

    for (const rec of records) {
      assertValidValidatedEmbeddingRecord(rec);

      if (rec.kind === 'ephemeral-query') {
        throw new SemanticEmbeddingContractError(
          'INVALID_EMBEDDING_RECORD',
          'Ephemeral query vectors must remain transient and cannot be stored in ScopedSemanticEmbeddingIndex.',
        );
      }

      if (
        options?.expectedScope &&
        !areStorageScopesIdentical(rec.scope, options.expectedScope)
      ) {
        throw new SemanticEmbeddingContractError(
          'INDEX_SCOPE_MISMATCH',
          `Record ${rec.recordKey} scope does not match expected scope ${formatEmbeddingScopeKey(options.expectedScope)}.`,
        );
      }

      if (
        this.pinnedSpace &&
        !areEmbeddingSpacesCompatible(rec.scope.space, this.pinnedSpace)
      ) {
        throw new SemanticEmbeddingContractError(
          'INDEX_SPACE_MISMATCH',
          `Record ${rec.recordKey} space (${rec.scope.space.backend}) does not match pinned index space (${this.pinnedSpace.backend}).`,
        );
      }

      validatedEntries.push({
        scopeKey: formatEmbeddingScopeKey(rec.scope),
        record: rec,
      });
    }

    for (const entry of validatedEntries) {
      let bucket = this.partitions.get(entry.scopeKey);
      if (!bucket) {
        bucket = {
          scope: entry.record.scope,
          records: new Map<string, ValidatedEmbeddingRecord>(),
        };
        this.partitions.set(entry.scopeKey, bucket);
      }
      bucket.records.set(entry.record.recordKey, entry.record);
    }
  }

  public getRecord(
    scope: EmbeddingIndexScopeKey,
    kind: EmbeddingRecordKind,
    itemId: string,
  ): ValidatedEmbeddingRecord | undefined {
    const bucket = this.partitions.get(formatEmbeddingScopeKey(scope));
    if (!bucket) return undefined;
    return bucket.records.get(formatEmbeddingRecordKey(kind, itemId));
  }

  public getRecordByKey(
    scope: EmbeddingIndexScopeKey,
    recordKey: string,
  ): ValidatedEmbeddingRecord | undefined {
    const bucket = this.partitions.get(formatEmbeddingScopeKey(scope));
    return bucket?.records.get(recordKey);
  }

  public getRecordsByScope(
    scope: EmbeddingIndexScopeKey,
  ): ValidatedEmbeddingRecord[] {
    const bucket = this.partitions.get(formatEmbeddingScopeKey(scope));
    return bucket ? Array.from(bucket.records.values()) : [];
  }

  public removeRecord(
    scope: EmbeddingIndexScopeKey,
    kind: EmbeddingRecordKind,
    itemId: string,
  ): boolean {
    const scopeKey = formatEmbeddingScopeKey(scope);
    const bucket = this.partitions.get(scopeKey);
    if (!bucket) return false;
    const deleted = bucket.records.delete(formatEmbeddingRecordKey(kind, itemId));
    if (bucket.records.size === 0) {
      this.partitions.delete(scopeKey);
    }
    return deleted;
  }

  public removeByIdentity(kind: EmbeddingRecordKind, itemId: string): number {
    const recKey = formatEmbeddingRecordKey(kind, itemId);
    let removed = 0;
    for (const [scopeKey, bucket] of this.partitions.entries()) {
      if (bucket.records.delete(recKey)) {
        removed++;
        if (bucket.records.size === 0) {
          this.partitions.delete(scopeKey);
        }
      }
    }
    return removed;
  }
}

export type RetrievalCandidateKind = Exclude<EmbeddingRecordKind, 'ephemeral-query'>;

export interface RetrievalCandidateRecord {
  readonly recordKey: string;
  readonly resultIdentityKey: string;
  readonly itemId: string;
  readonly kind: RetrievalCandidateKind;
  readonly itemType?: RetrievalCandidateKind;
  readonly conceptId?: string;
  readonly expressionId?: string;
  readonly primarySurface: string;
  readonly aliases: readonly string[];
  readonly language: string;
  readonly primarySurfaceLanguage?: string;
  readonly aliasLanguages?: readonly string[];
  readonly primarySurfaceLanguages?: readonly string[];
  readonly aliasLanguageSets?: readonly (readonly string[])[];
  readonly domainContext: string;
  readonly definitionText: string;
  readonly lifecycleStatus: 'active' | 'archived' | 'deprecated' | 'merged';
  readonly archived: boolean;
  readonly protectedForm: boolean;
  readonly contentDigest?: string;
  readonly freshness?: {
    readonly libraryGeneration?: string;
    readonly libraryRevision?: number;
    readonly phrasebankWorkspaceId?: string;
    readonly phrasebankWorkspaceGeneration?: string;
    readonly phrasebankRevision?: number;
    readonly phrasebankSnapshotDigest?: string;
    readonly sessionRunId?: string;
    readonly sessionEpoch?: number;
    readonly sessionDocumentId?: string;
    readonly sessionPolicyIdentity?: string;
  };
}

export type HybridRetrievalCandidate = RetrievalCandidateRecord;

/**
 * Extracts 100% of eligible Lexicon concepts (or expressions) into the shared
 * retrieval candidate contract with zero silent first-N truncation, preserving
 * true homonyms by `conceptId`, aliases per concept, domain/definition context,
 * and actual record language.
 */
export function buildRetrievalCandidatesFromLibrarySnapshot(
  snapshot: LibrarySnapshot,
  options?: {
    readonly includeArchived?: boolean;
    readonly mode?: 'concept' | 'expression';
  },
): RetrievalCandidateRecord[] {
  const includeArchived = options?.includeArchived ?? false;
  const mode = options?.mode ?? 'concept';

  const conceptsById = new Map<string, Concept>(
    snapshot.concepts.map((c) => [c.id, c]),
  );
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    if (!includeArchived && expr.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const out: RetrievalCandidateRecord[] = [];

  if (mode === 'expression') {
    for (const expr of snapshot.expressions) {
      const parent = conceptsById.get(expr.conceptId);
      if (!parent) continue;
      const isActive =
        expr.lifecycleStatus === 'active' && parent.lifecycleStatus === 'active';
      if (!includeArchived && !isActive) continue;
      if (parent.lifecycleStatus === 'merged') continue;

      const domainContext = parent.subjectFields.join(', ') || 'General';
      const definitionText = parent.definitions.map((d) => d.text).join(' ');
      const recordKey = formatEmbeddingRecordKey('lexicon-expression', expr.id);

      const expressionLanguage = resolveLanguageUseLabel(expr.language);
      out.push({
        recordKey,
        resultIdentityKey: recordKey,
        itemId: expr.id,
        kind: 'lexicon-expression',
        conceptId: parent.id,
        primarySurface: expr.text,
        aliases: [],
        language: expressionLanguage,
        primarySurfaceLanguage: expressionLanguage,
        aliasLanguages: [],
        primarySurfaceLanguages: [expressionLanguage],
        aliasLanguageSets: [],
        domainContext,
        definitionText,
        lifecycleStatus: isActive ? 'active' : 'archived',
        archived: !isActive,
        protectedForm: isExpressionProtected(expr, snapshot.assertions),
        freshness: {
          libraryGeneration: snapshot.libraryGeneration,
          libraryRevision: snapshot.libraryRevision,
        },
      });
    }
    return out;
  }

  for (const concept of snapshot.concepts) {
    if (concept.lifecycleStatus === 'merged') continue;
    const isArchived = concept.lifecycleStatus !== 'active';
    if (!includeArchived && isArchived) continue;

    const exprs = exprsByConcept.get(concept.id) ?? [];
    const primarySurface = resolvePreferredConceptLabel(concept, exprs);
    const surfaceLangSources = new Map<string, LanguageUse[]>();
    const recordSurfaceLang = (text: string, lang: LanguageUse) => {
      const list = surfaceLangSources.get(text) ?? [];
      list.push(lang);
      surfaceLangSources.set(text, list);
    };
    const aliasSet = new Set<string>();
    for (const expr of exprs) {
      recordSurfaceLang(expr.text, expr.language);
      if (expr.text !== primarySurface) {
        aliasSet.add(expr.text);
      }
    }
    for (const label of concept.labels) {
      recordSurfaceLang(label.text, label.language);
      if (label.text !== primarySurface) {
        aliasSet.add(label.text);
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

    const langSources: LanguageUse[] = [
      ...exprs.map((e) => e.language),
      ...concept.labels.map((l) => l.language),
      ...concept.definitions.map((d) => d.language),
    ];
    const language = resolveCollectionLanguage(langSources);
    const domainContext = concept.subjectFields.join(', ') || 'General';
    const definitionText = concept.definitions.map((d) => d.text).join(' ');
    const protectedForm = exprs.some((e) =>
      isExpressionProtected(e, snapshot.assertions),
    );
    const recordKey = formatEmbeddingRecordKey('lexicon-concept', concept.id);

    out.push({
      recordKey,
      resultIdentityKey: recordKey,
      itemId: concept.id,
      kind: 'lexicon-concept',
      conceptId: concept.id,
      primarySurface,
      aliases,
      language,
      primarySurfaceLanguage,
      aliasLanguages,
      primarySurfaceLanguages,
      aliasLanguageSets,
      domainContext,
      definitionText,
      lifecycleStatus: isArchived ? 'archived' : 'active',
      archived: isArchived,
      protectedForm,
      freshness: {
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
      },
    });
  }

  return out;
}

function resolvePrimaryPhraseSurface(
  phrase: PhraseRecord,
  variants: readonly PhraseVariantRecord[],
): string {
  const preferred = variants.find((v) => v.role === 'preferred');
  if (preferred) return preferred.text;
  if (variants.length > 0) return variants[0]!.text;
  return phrase.grammaticalPattern ?? phrase.id;
}

/**
 * Extracts 100% of eligible Phrasebank entries and declarative editorial rules
 * into the shared retrieval contract, preserving actual language and IMRaD/rhetorical
 * metadata.
 */
export function buildRetrievalCandidatesFromPhrasebank(
  workspace: PhraseEditorialWorkspaceSnapshot,
  options?: {
    readonly includeArchived?: boolean;
    readonly includeRules?: boolean;
    readonly workspaceId?: string;
    readonly workspaceGeneration?: string;
    readonly snapshotDigest?: string;
  },
): RetrievalCandidateRecord[] {
  const includeArchived = options?.includeArchived ?? false;
  const includeRules = options?.includeRules ?? true;

  const variantsByPhrase = new Map<string, PhraseVariantRecord[]>();
  for (const variant of workspace.variants) {
    const list = variantsByPhrase.get(variant.phraseId) ?? [];
    list.push(variant);
    variantsByPhrase.set(variant.phraseId, list);
  }

  const out: RetrievalCandidateRecord[] = [];
  for (const phrase of workspace.phrases) {
    if (!includeArchived && phrase.archived) continue;
    const variants = variantsByPhrase.get(phrase.id) ?? [];
    const primarySurface = resolvePrimaryPhraseSurface(phrase, variants);
    const surfaceLangSources = new Map<string, LanguageUse[]>();
    const aliasSet = new Set<string>();
    for (const v of variants) {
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
    const language = resolveCollectionLanguage(variants.map((v) => v.language));
    const domainContext = `${phrase.section} · ${phrase.rhetoricalFunction} · ${phrase.register}`;
    const definitionText = [
      phrase.grammaticalPattern,
      phrase.equivalenceNote,
      phrase.usageRestrictions,
    ]
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .join(' · ');

    const recordKey = formatEmbeddingRecordKey('phrasebank-entry', phrase.id);
    out.push({
      recordKey,
      resultIdentityKey: recordKey,
      itemId: phrase.id,
      kind: 'phrasebank-entry',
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
        phrasebankWorkspaceId: options?.workspaceId,
        phrasebankWorkspaceGeneration: options?.workspaceGeneration,
        phrasebankRevision: workspace.workspaceRevision,
        phrasebankSnapshotDigest: options?.snapshotDigest,
      },
    });
  }

  if (includeRules) {
    for (const rule of workspace.rules as readonly EditorialRuleRecord[]) {
      if (!includeArchived && !rule.active) continue;
      const aliases =
        rule.preferredReplacement &&
        rule.preferredReplacement !== rule.literalTarget
          ? [rule.preferredReplacement]
          : [];
      const recordKey = formatEmbeddingRecordKey('phrasebank-rule', rule.id);
      const ruleLanguage = resolveLanguageUseLabel(rule.language);
      out.push({
        recordKey,
        resultIdentityKey: recordKey,
        itemId: rule.id,
        kind: 'phrasebank-rule',
        primarySurface: rule.literalTarget,
        aliases,
        language: ruleLanguage,
        primarySurfaceLanguage: ruleLanguage,
        aliasLanguages: aliases.map(() => ruleLanguage),
        primarySurfaceLanguages: [ruleLanguage],
        aliasLanguageSets: aliases.map(() => [ruleLanguage]),
        domainContext: `${rule.scopeSection} · ${rule.kind}`,
        definitionText: rule.rationale,
        lifecycleStatus: rule.active ? 'active' : 'archived',
        archived: !rule.active,
        protectedForm: false,
        freshness: {
          phrasebankWorkspaceId: options?.workspaceId,
          phrasebankWorkspaceGeneration: options?.workspaceGeneration,
          phrasebankRevision: workspace.workspaceRevision,
          phrasebankSnapshotDigest: options?.snapshotDigest,
        },
      });
    }
  }

  return out;
}

/**
 * Extracts eligible Phrasebank entries and rules directly from a verified
 * persistent `PhrasebankWorkspaceRecord`, binding exact `workspaceId`,
 * `workspaceGeneration`, `workspaceRevision`, and `snapshotDigest`.
 */
export function buildRetrievalCandidatesFromPhrasebankRecord(
  record: PhrasebankWorkspaceRecord,
  options?: {
    readonly includeArchived?: boolean;
    readonly includeRules?: boolean;
  },
): RetrievalCandidateRecord[] {
  return buildRetrievalCandidatesFromPhrasebank(record.snapshot, {
    includeArchived: options?.includeArchived,
    includeRules: options?.includeRules,
    workspaceId: record.workspaceId,
    workspaceGeneration: record.workspaceGeneration,
    snapshotDigest: record.snapshotDigest,
  });
}

/**
 * Extracts active session Discover review groups strictly in memory (no source retention).
 * Binds full run/document/policy/language context rather than only displayed surface.
 */
export function buildRetrievalCandidatesFromReviewGroups(
  groups: readonly ReviewGroup[],
  options?: {
    readonly language?: string;
    readonly sessionRunId?: string;
    readonly sessionEpoch?: number;
    readonly sessionDocumentId?: string;
    readonly sessionPolicyIdentity?: string;
  },
): RetrievalCandidateRecord[] {
  const language = options?.language ?? 'undetermined';
  const contextNote = options?.sessionPolicyIdentity
    ? `Discover session candidate · ${options.sessionPolicyIdentity}`
    : 'Discover session candidate';
  return groups.map((group) => {
    const aliasSet = new Set<string>();
    for (const variant of group.variants) {
      if (variant.surface !== group.displaySurface) {
        aliasSet.add(variant.surface);
      }
    }
    const recordKey = formatEmbeddingRecordKey('candidate-group', group.key);
    return {
      recordKey,
      resultIdentityKey: recordKey,
      itemId: group.key,
      kind: 'candidate-group',
      primarySurface: group.displaySurface,
      aliases: Array.from(aliasSet),
      language,
      domainContext: contextNote,
      definitionText: `States: ${group.states.join(', ')}`,
      lifecycleStatus: 'active',
      archived: false,
      protectedForm: false,
      freshness: {
        sessionRunId: options?.sessionRunId,
        sessionEpoch: options?.sessionEpoch,
        sessionDocumentId: options?.sessionDocumentId,
        sessionPolicyIdentity: options?.sessionPolicyIdentity,
      },
    };
  });
}

/**
 * Prepares structured embedding input items with deterministic v2 SHA-256 content
 * digests across the full provided candidate collection (zero silent truncation).
 * Computes digests in bounded chunks with optional yield to avoid blocking UI.
 */
export async function buildStructuredEmbeddingInputsFromCandidates(
  candidates: readonly RetrievalCandidateRecord[],
  sourceFreshness: {
    readonly sourceKind: 'local-directory' | 'browser-cache';
    readonly sourceGeneration: number;
  },
  options?: {
    readonly taskProfile?: EmbeddingTaskProfile;
    readonly chunkSize?: number;
    readonly signal?: AbortSignal;
    readonly yieldBetweenChunks?: () => Promise<void>;
  },
): Promise<StructuredEmbeddingInputItem[]> {
  const taskProfile = options?.taskProfile ?? 'retrieval-document';
  const chunkSize = Math.max(1, options?.chunkSize ?? 64);
  const out: StructuredEmbeddingInputItem[] = [];

  for (let i = 0; i < candidates.length; i++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Embedding input preparation aborted.', 'AbortError');
    }
    const cand = candidates[i]!;
    const rendered = renderStructuredEmbeddingRuntimeInput({
      kind: cand.kind,
      surface: cand.primarySurface,
      aliases: cand.aliases,
      language: cand.language,
      title: cand.domainContext || null,
      domainContext: cand.domainContext,
      definitionText: cand.definitionText,
      taskProfile,
    });
    const contentDigest = await computeEmbeddingContentDigest({
      kind: cand.kind,
      itemId: cand.itemId,
      surface: cand.primarySurface,
      aliases: rendered.aliasesUsed,
      language: cand.language,
      title: rendered.title,
      domainContext: cand.domainContext,
      definitionText: cand.definitionText,
      taskProfile,
      inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      renderedText: rendered.text,
      renderedTitle: rendered.title,
    });
    out.push({
      itemId: cand.itemId,
      kind: cand.kind,
      surface: cand.primarySurface,
      aliases: rendered.aliasesUsed,
      language: cand.language,
      conceptId: cand.conceptId,
      title: rendered.title,
      domainContext: cand.domainContext,
      definitionText: cand.definitionText,
      taskProfile,
      inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      renderedText: rendered.text,
      renderedTitle: rendered.title,
      compacted: rendered.compacted,
      oversizedReason: rendered.skippedReason,
      contentDigest,
      freshness: {
        sourceKind: sourceFreshness.sourceKind,
        sourceGeneration: sourceFreshness.sourceGeneration,
        libraryGeneration: cand.freshness?.libraryGeneration,
        libraryRevision: cand.freshness?.libraryRevision,
        phrasebankWorkspaceId: cand.freshness?.phrasebankWorkspaceId,
        phrasebankWorkspaceGeneration: cand.freshness?.phrasebankWorkspaceGeneration,
        phrasebankRevision: cand.freshness?.phrasebankRevision,
        phrasebankSnapshotDigest: cand.freshness?.phrasebankSnapshotDigest,
        sessionRunId: cand.freshness?.sessionRunId,
        sessionEpoch: cand.freshness?.sessionEpoch,
        sessionDocumentId: cand.freshness?.sessionDocumentId,
        sessionPolicyIdentity: cand.freshness?.sessionPolicyIdentity,
      },
    });

    if ((i + 1) % chunkSize === 0 && i + 1 < candidates.length) {
      if (options?.yieldBetweenChunks) {
        await options.yieldBetweenChunks();
      } else {
        await Promise.resolve();
      }
    }
  }
  return out;
}

type AdvisoryFoldingMode = 'non-tr' | 'tr';

/**
 * Resolves the exact advisory folding modes for a surface language spec.
 * - Single `'tr'` provenance -> `['tr']` only (preserves Turkish `I`/`ı`/`İ`/`i` precision).
 * - Single non-Turkish provenance (`'en'`, `'en-US'`, `'en-GB'`, `'shared'`, `'undetermined'`)
 *   -> `['non-tr']` only (never corrupts English ASCII `I` into dotless `ı`).
 * - Multi-language provenance sets (e.g. `['en', 'tr']`) or explicit `'mixed'` fallback
 *   -> `['non-tr', 'tr']`, evaluated symmetrically with the SAME mode applied to both
 *   query and surface (never inferring language independently from characters on one side).
 */
function resolveAdvisoryFoldingModes(
  spec: SurfaceLanguageSpec,
  fallbackLanguage: string = 'undetermined',
): readonly AdvisoryFoldingMode[] {
  const tags: readonly string[] =
    Array.isArray(spec) && spec.length > 0
      ? spec
      : typeof spec === 'string' && spec.length > 0
        ? [spec]
        : [fallbackLanguage];

  let hasTr = false;
  let hasNonTr = false;
  for (const tag of tags) {
    if (tag === 'tr') {
      hasTr = true;
    } else if (
      tag === 'en' ||
      tag === 'en-US' ||
      tag === 'en-GB' ||
      tag === 'shared' ||
      tag === 'undetermined'
    ) {
      hasNonTr = true;
    } else {
      // Explicit symmetric ambiguity policy for `'mixed'` or unrecognized language hints:
      // evaluate both folding modes symmetrically on (query, surface).
      hasNonTr = true;
      hasTr = true;
    }
  }

  if (hasNonTr && hasTr) return ['non-tr', 'tr'];
  if (hasTr) return ['tr'];
  return ['non-tr'];
}

// Normalize only advisory comparisons (via turkishComparisonKey / foldTurkishSafeCase).
// Literal priority and returned surfaces stay raw.
function foldByAdvisoryMode(text: string, mode: AdvisoryFoldingMode): string {
  return mode === 'tr' ? turkishComparisonKey(text) : foldTurkishSafeCase(text);
}

/**
 * Resolves a candidate's per-surface language specs in strict 1:1 alignment
 * with `[cand.primarySurface, ...cand.aliases]`, preferring preserved provenance
 * sets (`primarySurfaceLanguages` / `aliasLanguageSets`) over collapsed strings
 * (`primarySurfaceLanguage` / `aliasLanguages`) and falling back to `cand.language`.
 */
export function resolveCandidateSurfaceLanguageSpecs(
  cand: RetrievalCandidateRecord,
): readonly SurfaceLanguageSpec[] {
  const primarySpec: SurfaceLanguageSpec =
    cand.primarySurfaceLanguages && cand.primarySurfaceLanguages.length > 0
      ? cand.primarySurfaceLanguages
      : (cand.primarySurfaceLanguage ?? cand.language);

  return [
    primarySpec,
    ...cand.aliases.map((_, idx): SurfaceLanguageSpec => {
      const set = cand.aliasLanguageSets?.[idx];
      if (set && set.length > 0) return set;
      return cand.aliasLanguages?.[idx] ?? cand.language;
    }),
  ];
}

export type ExactMatchTier =
  | 'exact-case-unicode'
  | 'case-insensitive-scientific'
  | 'exact-prefix'
  | 'exact-substring'
  | 'case-insensitive-substring'
  | 'none';

const EXACT_TIER_PRIORITY: Readonly<Record<ExactMatchTier, number>> = {
  'exact-case-unicode': 5,
  'case-insensitive-scientific': 4,
  'exact-prefix': 3,
  'exact-substring': 2,
  'case-insensitive-substring': 1,
  none: 0,
};

export interface ExactMatchEvaluation {
  readonly tier: ExactMatchTier;
  readonly priority: number;
  readonly matchedSurface: string | null;
  readonly exactCaseMatched: boolean;
}

/**
 * Evaluates scientific exact-match hierarchy strictly preserving raw UTF-16 case/symbols:
 * - `'exact-case-unicode'`, `'exact-prefix'`, `'exact-substring'` compare raw trimmed UTF-16
 *   strings without NFC rewriting (`p53` !== `P53`, `CD4+` !== `CD4++`, NFD !== NFC raw).
 * - `'case-insensitive-scientific'` and `'case-insensitive-substring'` use NFC-first
 *   per-surface language-aware folding applied symmetrically to query and surface.
 * - `matchedSurface` always preserves the original unmutated `rawSurface`.
 */
export function evaluateExactMatchTier(
  query: string,
  surfaces: readonly string[],
  languageHint: SurfaceLanguageSpec = 'undetermined',
  surfaceLanguages?: readonly SurfaceLanguageSpec[],
): ExactMatchEvaluation {
  const trimmedQuery = query.trim();
  if (!trimmedQuery || surfaces.length === 0) {
    return {
      tier: 'none',
      priority: 0,
      matchedSurface: null,
      exactCaseMatched: false,
    };
  }

  let bestTier: ExactMatchTier = 'none';
  let bestPriority = 0;
  let bestSurface: string | null = null;
  const fallbackLanguage = typeof languageHint === 'string' ? languageHint : 'undetermined';

  for (let i = 0; i < surfaces.length; i++) {
    const rawSurface = surfaces[i]!;
    const candidate = rawSurface.trim();
    if (!candidate) continue;

    const surfaceSpec = surfaceLanguages?.[i] ?? languageHint;
    const modes = resolveAdvisoryFoldingModes(surfaceSpec, fallbackLanguage);

    let tier: ExactMatchTier = 'none';
    if (candidate === trimmedQuery) {
      tier = 'exact-case-unicode';
    } else {
      let foldedExactMatch = false;
      let foldedSubstringMatch = false;
      for (const mode of modes) {
        const foldedQuery = foldByAdvisoryMode(trimmedQuery, mode);
        const foldedCandidate = foldByAdvisoryMode(candidate, mode);
        if (foldedCandidate === foldedQuery) {
          foldedExactMatch = true;
          break;
        }
        if (foldedCandidate.includes(foldedQuery)) {
          foldedSubstringMatch = true;
        }
      }

      if (foldedExactMatch) {
        tier = 'case-insensitive-scientific';
      } else if (candidate.startsWith(trimmedQuery)) {
        tier = 'exact-prefix';
      } else if (candidate.includes(trimmedQuery)) {
        tier = 'exact-substring';
      } else if (foldedSubstringMatch) {
        tier = 'case-insensitive-substring';
      }
    }

    const priority = EXACT_TIER_PRIORITY[tier];
    if (priority > bestPriority) {
      bestTier = tier;
      bestPriority = priority;
      bestSurface = rawSurface;
      if (priority === 5) break;
    }
  }

  return {
    tier: bestTier,
    priority: bestPriority,
    matchedSurface: bestSurface,
    exactCaseMatched: bestTier === 'exact-case-unicode',
  };
}

function normalizeForTrigrams(surface: string, mode: AdvisoryFoldingMode): string {
  const trimmed = surface.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  return foldByAdvisoryMode(trimmed, mode);
}

function buildCharTrigramsFromNormalized(normalized: string): Set<string> {
  const padded = `  ${normalized}  `;
  const grams = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i++) {
    grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

export function computeDeterministicLexicalSimilarity(
  a: string,
  b: string,
  languageHint: SurfaceLanguageSpec = 'undetermined',
): number {
  const modes = resolveAdvisoryFoldingModes(languageHint);
  let bestScore = 0;

  for (const mode of modes) {
    const normA = normalizeForTrigrams(a, mode);
    const normB = normalizeForTrigrams(b, mode);
    if (!normA || !normB) continue;
    if (normA === normB) return 1;

    const gramsA = buildCharTrigramsFromNormalized(normA);
    const gramsB = buildCharTrigramsFromNormalized(normB);
    if (gramsA.size === 0 || gramsB.size === 0) continue;

    let intersection = 0;
    for (const g of gramsA) {
      if (gramsB.has(g)) intersection++;
    }
    const union = gramsA.size + gramsB.size - intersection;
    const score = union > 0 ? intersection / union : 0;
    if (score > bestScore) {
      bestScore = score;
    }
  }

  return bestScore;
}

export type DenseVectorOmissionReason =
  | 'no-query-vector'
  | 'no-index'
  | 'vector-missing'
  | 'stale-content-digest'
  | 'incompatible-space'
  | 'incompatible-task-profile'
  | 'below-cosine-threshold';

export type HybridMatchedField =
  | 'surface'
  | 'alias'
  | 'domain'
  | 'definition'
  | 'dense';

export interface LexicalRankedHit {
  readonly resultIdentityKey: string;
  readonly recordKey: string;
  readonly itemId: string;
  readonly primarySurface: string;
  readonly matchedSurface: string;
  readonly matchedField?: HybridMatchedField;
  readonly lexicalScore: number;
  readonly lexicalRank: number; // 1-based
  readonly exactMatchTier: ExactMatchTier;
  readonly provenance: 'exact-lexical-trigram-v1';
}

export interface DenseRankedHit {
  readonly resultIdentityKey: string;
  readonly recordKey: string;
  readonly itemId: string;
  readonly primarySurface: string;
  readonly denseCosine: number;
  readonly denseRank: number; // 1-based
  readonly provenance: {
    readonly modelId: string;
    readonly repoId: string;
    readonly artifactRevision: string;
    readonly backend: 'webgpu' | 'wasm';
    readonly taskProfile: EmbeddingTaskProfile;
    readonly dimension: 768;
    readonly normalization: 'l2-unit-v1';
  };
}

export interface OmittedDenseCandidate {
  readonly resultIdentityKey: string;
  readonly itemId: string;
  readonly reason: DenseVectorOmissionReason;
}

export interface HybridRetrievalResultItem {
  readonly resultIdentityKey: string;
  readonly recordKey: string;
  readonly itemId: string;
  readonly kind: RetrievalCandidateKind;
  readonly conceptId?: string;
  readonly primarySurface: string;
  readonly matchedSurface: string;
  readonly matchedField?: HybridMatchedField;
  readonly aliases: readonly string[];
  readonly language: string;
  readonly domainContext: string;
  readonly definitionText: string;
  readonly protectedForm: boolean;
  readonly exactMatchTier: ExactMatchTier;
  readonly exactCaseMatched: boolean;
  readonly lexicalRank: number | null;
  readonly lexicalScore: number | null;
  readonly lexicalProvenance: 'exact-lexical-trigram-v1' | null;
  readonly denseRank: number | null;
  readonly denseCosine: number | null;
  readonly denseProvenance: DenseRankedHit['provenance'] | null;
  readonly denseOmissionReason: DenseVectorOmissionReason | null;
  readonly rrfScore: number;
  readonly fusedRank: number; // 1-based
  readonly rrfK: number;
  readonly advisoryStatusLabel: string;
}

export interface HybridRetrievalCoverage {
  readonly totalEligibleCount: number;
  readonly archivedExcludedCount: number;
  readonly lexicalEvaluatedCount: number;
  readonly lexicalHitCount: number;
  readonly denseEligibleCount: number;
  readonly denseIndexedCount: number;
  readonly denseMissingCount: number;
  readonly denseStaleCount: number;
  readonly denseIncompatibleCount: number;
  readonly omittedDenseItems: readonly OmittedDenseCandidate[];
}

export interface HybridRetrievalResult {
  readonly query: string;
  readonly rrfK: number;
  readonly mode: 'hybrid-rrf' | 'exact-and-lexical-only';
  readonly spaceIdentity: LocalEmbeddingSpaceIdentity | null;
  readonly results: readonly HybridRetrievalResultItem[];
  readonly lexicalRankedList: readonly LexicalRankedHit[];
  readonly denseRankedList: readonly DenseRankedHit[];
  readonly coverage: HybridRetrievalCoverage;
}

export interface HybridRetrievalOptions {
  readonly query: string;
  readonly candidates: readonly RetrievalCandidateRecord[];
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey;
  readonly queryEmbedding?: ValidatedEmbeddingRecord;
  readonly includeArchived?: boolean;
  readonly topK?: number;
  readonly rrfK?: number;
  readonly minLexicalSimilarity?: number;
  readonly minDenseCosine?: number;
  /**
   * When true, any incompatible partition in `embeddingIndex` throws immediately
   * instead of falling back to exact/lexical retrieval with omission reasons.
   * Explicit `documentScope` mismatches and wrong query task profiles always throw.
   */
  readonly strictDenseCompatibility?: boolean;
  /**
   * When true, also evaluates `domainContext` and `definitionText` lexically
   * without ever elevating them into `exactMatchTier` (which remains strictly
   * reserved for scientific surfaces and aliases). Defaults to false.
   */
  readonly includeContextLexicalFields?: boolean;
}

function resolveAdvisoryLabel(item: {
  readonly exactMatchTier: ExactMatchTier;
  readonly denseRank: number | null;
  readonly lexicalRank: number | null;
}): string {
  switch (item.exactMatchTier) {
    case 'exact-case-unicode':
      return item.denseRank !== null
        ? 'Exact scientific match (RRF verified)'
        : 'Exact scientific match';
    case 'case-insensitive-scientific':
      return 'Case-variant match (distinct from exact case)';
    case 'exact-prefix':
      return 'Exact prefix match';
    case 'exact-substring':
    case 'case-insensitive-substring':
      return 'Substring match';
    case 'none':
      if (item.denseRank !== null && item.lexicalRank !== null) {
        return 'Hybrid retrieval (Lexical + Local EmbeddingGemma 2 RRF · advisory)';
      }
      if (item.denseRank !== null) {
        return 'Dense vector retrieval (Local EmbeddingGemma 2 · advisory)';
      }
      return 'Deterministic lexical trigram advisory';
  }
}

/**
 * Pure deterministic hybrid retrieval engine across the full eligible collection:
 * - Independent exact-match scientific priority (`exact-case-unicode` > `case-insensitive-scientific` > `exact-prefix` > `exact-substring`)
 * - Separate lexical ranked list & dense ranked list (never sorting raw cosine and lexical scores together)
 * - Reciprocal Rank Fusion (`1 / (k + rank)`, default `k = 60`, 1-based ranks, stable ID tie-break)
 * - Full coverage & missing/stale/incompatible vector disclosure without fake zeros
 */
export function retrieveHybridMatches(
  params: HybridRetrievalOptions,
): HybridRetrievalResult {
  const rrfK = params.rrfK ?? DEFAULT_RRF_K;
  if (!Number.isInteger(rrfK) || rrfK < 1) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `rrfK must be a positive integer >= 1 (received ${String(rrfK)}).`,
    );
  }

  const trimmedQuery = params.query.trim();
  const includeArchived = params.includeArchived ?? false;
  const includeContextLexicalFields = params.includeContextLexicalFields ?? false;
  const minLexicalSimilarity = params.minLexicalSimilarity ?? 0.2;
  const minDenseCosine = params.minDenseCosine ?? 1e-6;
  const topK = params.topK ?? 20;

  // Validate queryEmbedding upfront when supplied (always ephemeral, never mutated/persisted).
  if (params.queryEmbedding !== undefined) {
    assertValidValidatedEmbeddingRecord(params.queryEmbedding);
    if (params.queryEmbedding.scope.taskProfile !== 'retrieval-query') {
      throw new SemanticEmbeddingContractError(
        'INCOMPATIBLE_TASK_PURPOSE',
        `Hybrid retrieval query vector must use taskProfile "retrieval-query", received "${params.queryEmbedding.scope.taskProfile}".`,
      );
    }
  }

  if (params.documentScope !== undefined) {
    assertValidEmbeddingScope(params.documentScope);
    if (params.queryEmbedding !== undefined) {
      const compat = validateEmbeddingComparisonCompatibility(
        params.queryEmbedding.scope,
        params.documentScope,
        'asymmetric-retrieval',
      );
      if (!compat.ok) {
        throw new SemanticEmbeddingContractError(
          compat.errorCode,
          compat.errorMessage,
        );
      }
    }
  }

  // Deduplicate by intended resultIdentityKey while preserving true homonyms (distinct conceptId keys).
  const eligibleByIdentity = new Map<string, RetrievalCandidateRecord>();
  let archivedExcludedCount = 0;

  for (const cand of params.candidates) {
    if (!includeArchived && (cand.archived || cand.lifecycleStatus !== 'active')) {
      archivedExcludedCount++;
      continue;
    }
    if (!eligibleByIdentity.has(cand.resultIdentityKey)) {
      eligibleByIdentity.set(cand.resultIdentityKey, cand);
    }
  }

  const eligible = Array.from(eligibleByIdentity.values());
  if (!trimmedQuery || eligible.length === 0) {
    return {
      query: params.query,
      rrfK,
      mode: 'exact-and-lexical-only',
      spaceIdentity: params.queryEmbedding?.scope.space ?? null,
      results: [],
      lexicalRankedList: [],
      denseRankedList: [],
      coverage: {
        totalEligibleCount: eligible.length,
        archivedExcludedCount,
        lexicalEvaluatedCount: 0,
        lexicalHitCount: 0,
        denseEligibleCount: eligible.length,
        denseIndexedCount: 0,
        denseMissingCount: eligible.length,
        denseStaleCount: 0,
        denseIncompatibleCount: 0,
        omittedDenseItems: [],
      },
    };
  }

  // Determine compatible dense document partition (if available).
  let resolvedDocScope: EmbeddingIndexScopeKey | null = null;
  let globalDenseOmissionReason: DenseVectorOmissionReason | null = null;

  if (!params.queryEmbedding) {
    globalDenseOmissionReason = 'no-query-vector';
  } else if (!params.embeddingIndex) {
    globalDenseOmissionReason = 'no-index';
  } else if (params.documentScope) {
    resolvedDocScope = params.documentScope;
  } else {
    const matchScope = params.embeddingIndex.findCompatiblePartition(
      params.queryEmbedding.scope.space,
      'retrieval-document',
    );
    if (matchScope) {
      resolvedDocScope = matchScope;
    } else {
      const docPartitions =
        params.embeddingIndex.findPartitionsByTaskProfile('retrieval-document');
      if (docPartitions.length > 0) {
        if (params.strictDenseCompatibility) {
          const check = validateEmbeddingComparisonCompatibility(
            params.queryEmbedding.scope,
            docPartitions[0]!,
            'asymmetric-retrieval',
          );
          if (!check.ok) {
            throw new SemanticEmbeddingContractError(
              check.errorCode,
              check.errorMessage,
            );
          }
        }
        globalDenseOmissionReason = 'incompatible-space';
      } else if (params.embeddingIndex.getPartitionScopes().length > 0) {
        if (params.strictDenseCompatibility) {
          throw new SemanticEmbeddingContractError(
            'INCOMPATIBLE_TASK_PURPOSE',
            'Embedding index contains no compatible retrieval-document partition.',
          );
        }
        globalDenseOmissionReason = 'incompatible-task-profile';
      } else {
        globalDenseOmissionReason = 'vector-missing';
      }
    }
  }

  // 1. Evaluate exact tier + separate lexical list over 100% of eligible scope
  const exactByKey = new Map<string, ExactMatchEvaluation>();
  const lexicalCandidates: Array<{
    readonly cand: RetrievalCandidateRecord;
    readonly exact: ExactMatchEvaluation;
    readonly lexicalScore: number;
    readonly matchedSurface: string;
    readonly matchedField: HybridMatchedField;
  }> = [];

  for (const cand of eligible) {
    const surfaces = [cand.primarySurface, ...cand.aliases];
    const surfaceLanguages = resolveCandidateSurfaceLanguageSpecs(cand);
    const exact = evaluateExactMatchTier(
      trimmedQuery,
      surfaces,
      cand.language,
      surfaceLanguages,
    );
    exactByKey.set(cand.resultIdentityKey, exact);

    let bestLexScore = 0;
    let bestLexSurface = exact.matchedSurface ?? cand.primarySurface;
    let bestLexField: HybridMatchedField =
      exact.matchedSurface !== null && exact.matchedSurface !== cand.primarySurface
        ? 'alias'
        : 'surface';

    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i]!;
      const surfaceLang = surfaceLanguages[i] ?? cand.language;
      const score = computeDeterministicLexicalSimilarity(
        trimmedQuery,
        s,
        surfaceLang,
      );
      if (score > bestLexScore) {
        bestLexScore = score;
        bestLexSurface = s;
        if (exact.tier === 'none') {
          bestLexField = i === 0 ? 'surface' : 'alias';
        }
      }
    }

    if (includeContextLexicalFields) {
      const contextModes = resolveAdvisoryFoldingModes(cand.language);
      const domainTrimmed = cand.domainContext.trim();
      if (domainTrimmed.length > 0 && trimmedQuery.length > 0) {
        const domainIncludes = contextModes.some((mode) => {
          const fq = foldByAdvisoryMode(trimmedQuery, mode);
          return fq.length > 0 && foldByAdvisoryMode(domainTrimmed, mode).includes(fq);
        });
        const rawDomainScore =
          computeDeterministicLexicalSimilarity(trimmedQuery, domainTrimmed, cand.language) *
          0.85;
        const domainScore = domainIncludes
          ? Math.max(rawDomainScore, 0.62)
          : rawDomainScore;
        if (domainScore > bestLexScore) {
          bestLexScore = domainScore;
          if (exact.tier === 'none') {
            bestLexSurface = domainTrimmed;
            bestLexField = 'domain';
          }
        }
      }

      const defTrimmed = cand.definitionText.trim();
      if (defTrimmed.length > 0 && trimmedQuery.length > 0) {
        const defIncludes = contextModes.some((mode) => {
          const fq = foldByAdvisoryMode(trimmedQuery, mode);
          return fq.length > 0 && foldByAdvisoryMode(defTrimmed, mode).includes(fq);
        });
        const rawDefScore =
          computeDeterministicLexicalSimilarity(trimmedQuery, defTrimmed, cand.language) *
          0.8;
        const defScore = defIncludes
          ? Math.max(rawDefScore, 0.55)
          : rawDefScore;
        if (defScore > bestLexScore) {
          bestLexScore = defScore;
          if (exact.tier === 'none') {
            bestLexSurface = defTrimmed;
            bestLexField = 'definition';
          }
        }
      }
    }

    const matchedSurface = exact.matchedSurface ?? bestLexSurface;
    if (exact.tier !== 'none' || bestLexScore >= minLexicalSimilarity) {
      lexicalCandidates.push({
        cand,
        exact,
        lexicalScore: bestLexScore,
        matchedSurface,
        matchedField: bestLexField,
      });
    }
  }

  lexicalCandidates.sort((a, b) => {
    if (b.lexicalScore !== a.lexicalScore) return b.lexicalScore - a.lexicalScore;
    if (b.exact.priority !== a.exact.priority) return b.exact.priority - a.exact.priority;
    const bySurface = compareCodeUnits(a.cand.primarySurface, b.cand.primarySurface);
    if (bySurface !== 0) return bySurface;
    return compareCodeUnits(a.cand.resultIdentityKey, b.cand.resultIdentityKey);
  });

  const lexicalRankedList: LexicalRankedHit[] = lexicalCandidates.map((entry, idx) => ({
    resultIdentityKey: entry.cand.resultIdentityKey,
    recordKey: entry.cand.recordKey,
    itemId: entry.cand.itemId,
    primarySurface: entry.cand.primarySurface,
    matchedSurface: entry.matchedSurface,
    matchedField: entry.matchedField,
    lexicalScore: Number(entry.lexicalScore.toFixed(6)),
    lexicalRank: idx + 1,
    exactMatchTier: entry.exact.tier,
    provenance: 'exact-lexical-trigram-v1',
  }));
  const lexicalByKey = new Map<string, LexicalRankedHit>(
    lexicalRankedList.map((hit) => [hit.resultIdentityKey, hit]),
  );

  // 2. Separate dense list (only over admitted, fresh, compatible vectors)
  const denseRaw: Array<{
    readonly cand: RetrievalCandidateRecord;
    readonly cosine: number;
    readonly provenance: DenseRankedHit['provenance'];
  }> = [];
  const omittedDenseItems: OmittedDenseCandidate[] = [];
  const omissionReasonByKey = new Map<string, DenseVectorOmissionReason>();

  let denseIndexedCount = 0;
  let denseMissingCount = 0;
  let denseStaleCount = 0;
  let denseIncompatibleCount = 0;

  if (globalDenseOmissionReason !== null) {
    for (const cand of eligible) {
      omissionReasonByKey.set(cand.resultIdentityKey, globalDenseOmissionReason);
      omittedDenseItems.push({
        resultIdentityKey: cand.resultIdentityKey,
        itemId: cand.itemId,
        reason: globalDenseOmissionReason,
      });
      if (
        globalDenseOmissionReason === 'incompatible-space' ||
        globalDenseOmissionReason === 'incompatible-task-profile'
      ) {
        denseIncompatibleCount++;
      } else {
        denseMissingCount++;
      }
    }
  } else if (params.queryEmbedding && params.embeddingIndex && resolvedDocScope) {
    for (const cand of eligible) {
      const docRec = params.embeddingIndex.getRecordByKey(
        resolvedDocScope,
        cand.recordKey,
      );
      if (!docRec) {
        denseMissingCount++;
        omissionReasonByKey.set(cand.resultIdentityKey, 'vector-missing');
        omittedDenseItems.push({
          resultIdentityKey: cand.resultIdentityKey,
          itemId: cand.itemId,
          reason: 'vector-missing',
        });
        continue;
      }

      if (cand.contentDigest && docRec.contentDigest !== cand.contentDigest) {
        denseStaleCount++;
        omissionReasonByKey.set(cand.resultIdentityKey, 'stale-content-digest');
        omittedDenseItems.push({
          resultIdentityKey: cand.resultIdentityKey,
          itemId: cand.itemId,
          reason: 'stale-content-digest',
        });
        continue;
      }

      denseIndexedCount++;
      const cosine = computeAsymmetricRetrievalCosine(params.queryEmbedding, docRec);
      if (cosine < minDenseCosine) {
        omissionReasonByKey.set(cand.resultIdentityKey, 'below-cosine-threshold');
        continue;
      }

      denseRaw.push({
        cand,
        cosine,
        provenance: {
          modelId: docRec.scope.space.modelId,
          repoId: docRec.scope.space.repoId,
          artifactRevision: docRec.scope.space.artifactRevision,
          backend: docRec.scope.space.backend,
          taskProfile: docRec.scope.taskProfile,
          dimension: docRec.scope.space.dimension,
          normalization: docRec.scope.space.normalization,
        },
      });
    }
  }

  denseRaw.sort((a, b) => {
    if (b.cosine !== a.cosine) return b.cosine - a.cosine;
    return compareCodeUnits(a.cand.resultIdentityKey, b.cand.resultIdentityKey);
  });

  const denseRankedList: DenseRankedHit[] = denseRaw.map((entry, idx) => ({
    resultIdentityKey: entry.cand.resultIdentityKey,
    recordKey: entry.cand.recordKey,
    itemId: entry.cand.itemId,
    primarySurface: entry.cand.primarySurface,
    denseCosine: Number(entry.cosine.toFixed(6)),
    denseRank: idx + 1,
    provenance: entry.provenance,
  }));
  const denseByKey = new Map<string, DenseRankedHit>(
    denseRankedList.map((hit) => [hit.resultIdentityKey, hit]),
  );

  // 3. Deterministic Reciprocal Rank Fusion (RRF k=60) + Independent Exact Priority
  const unionKeys = new Set<string>([
    ...lexicalByKey.keys(),
    ...denseByKey.keys(),
  ]);

  const fusedDraft: Array<Omit<HybridRetrievalResultItem, 'fusedRank'>> = [];
  for (const key of unionKeys) {
    const cand = eligibleByIdentity.get(key)!;
    const exact = exactByKey.get(key)!;
    const lex = lexicalByKey.get(key) ?? null;
    const dense = denseByKey.get(key) ?? null;

    const lexRrf = lex ? 1 / (rrfK + lex.lexicalRank) : 0;
    const denseRrf = dense ? 1 / (rrfK + dense.denseRank) : 0;
    const rrfScore = lexRrf + denseRrf;

    const matchedSurface =
      exact.matchedSurface ?? lex?.matchedSurface ?? cand.primarySurface;
    const matchedField: HybridMatchedField | undefined =
      lex?.matchedField ?? (dense ? 'dense' : undefined);

    fusedDraft.push({
      resultIdentityKey: cand.resultIdentityKey,
      recordKey: cand.recordKey,
      itemId: cand.itemId,
      kind: cand.kind,
      conceptId: cand.conceptId,
      primarySurface: cand.primarySurface,
      matchedSurface,
      matchedField,
      aliases: cand.aliases,
      language: cand.language,
      domainContext: cand.domainContext,
      definitionText: cand.definitionText,
      protectedForm: cand.protectedForm,
      exactMatchTier: exact.tier,
      exactCaseMatched: exact.exactCaseMatched,
      lexicalRank: lex ? lex.lexicalRank : null,
      lexicalScore: lex ? lex.lexicalScore : null,
      lexicalProvenance: lex ? lex.provenance : null,
      denseRank: dense ? dense.denseRank : null,
      denseCosine: dense ? dense.denseCosine : null,
      denseProvenance: dense ? dense.provenance : null,
      denseOmissionReason: dense
        ? null
        : (omissionReasonByKey.get(cand.resultIdentityKey) ?? null),
      rrfScore: Number(rrfScore.toFixed(10)),
      rrfK,
      advisoryStatusLabel: resolveAdvisoryLabel({
        exactMatchTier: exact.tier,
        denseRank: dense ? dense.denseRank : null,
        lexicalRank: lex ? lex.lexicalRank : null,
      }),
    });
  }

  fusedDraft.sort((a, b) => {
    const pa = EXACT_TIER_PRIORITY[a.exactMatchTier];
    const pb = EXACT_TIER_PRIORITY[b.exactMatchTier];
    if (pb !== pa) return pb - pa;
    const rrfDiff = b.rrfScore - a.rrfScore;
    if (Math.abs(rrfDiff) > 1e-12) return rrfDiff;
    return compareCodeUnits(a.resultIdentityKey, b.resultIdentityKey);
  });

  const results: HybridRetrievalResultItem[] = fusedDraft
    .slice(0, Math.max(0, topK))
    .map((item, idx) => ({
      ...item,
      fusedRank: idx + 1,
    }));

  return {
    query: params.query,
    rrfK,
    mode:
      denseIndexedCount > 0 && resolvedDocScope !== null
        ? 'hybrid-rrf'
        : 'exact-and-lexical-only',
    spaceIdentity: resolvedDocScope?.space ?? params.queryEmbedding?.scope.space ?? null,
    results,
    lexicalRankedList,
    denseRankedList,
    coverage: {
      totalEligibleCount: eligible.length,
      archivedExcludedCount,
      lexicalEvaluatedCount: eligible.length,
      lexicalHitCount: lexicalRankedList.length,
      denseEligibleCount: eligible.length,
      denseIndexedCount,
      denseMissingCount,
      denseStaleCount,
      denseIncompatibleCount,
      omittedDenseItems,
    },
  };
}
