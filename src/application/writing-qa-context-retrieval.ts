import type {
  ImradSection,
  PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import {
  buildActiveTextAssertionsByExpressionId,
  compareCodeUnits,
  isExpressionProtectedByIndex,
  type LibrarySnapshot,
} from '@/domain/schema';
import type {
  EmbeddingIndexScopeKey,
  LocalEmbeddingBackend,
  ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import type {
  QaFinding,
  QaGlossaryEntry,
  QaLanguage,
  QaSectionScope,
} from '@/domain/writing-qa';
import type {
  StudioFocusedSpan,
  StudioScopedConceptContext,
} from '@/domain/writing-qa-advisory';
import type {
  ExactMatchTier,
  HybridRetrievalCoverage,
  ScopedSemanticEmbeddingIndex,
} from './hybrid-retrieval';
import {
  retrievePhrasebankContextualMatches,
  type PhrasebankContextualPhraseMatch,
  type PhrasebankContextualRuleMatch,
  type PhraseSearchLanguageFilter,
} from './phrasebank-discovery';
import {
  retrieveTerminologyMatchesWithCoverage,
  type SemanticConceptSuggestion,
  type TerminologyLanguageFilter,
} from './semantic-similarity';

/**
 * FC-B08B — Academic Studio Focused Passage, Terminology & Phrasebank Context Retrieval
 *
 * - Retrieves read-only local relevant-term and phrasebank/editorial rule context
 *   from the selected finding or focused bounded passage window.
 * - Prioritizes direct finding concept IDs, scoped glossary occurrences, and exact
 *   scientific surface evidence (`p53` vs `P53`, `CD4+` vs `CD4++`, `TNF-α`, `pH` vs `Ph`,
 *   Turkish `İ/I/ı/i`) ahead of lexical or local EmbeddingGemma 2 dense RRF advice.
 * - Strictly isolates canonical browser snapshots from synthetic demo termbase mode
 *   so durable canonical embeddings never mix into synthetic demo sessions.
 * - Remains 100% read-only and local (zero provider calls, zero canonical or
 *   Phrasebank writes, zero automatic manuscript rewrites).
 */

export interface StudioSemanticRequestIdentity {
  readonly requestId: number;
  readonly rawQuery: string;
  readonly focusedQueryText: string;
  readonly runDigest: string | null;
  readonly findingKey: string | null;
  readonly segmentId: string | null;
  readonly documentEpoch: number;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly declaredSection: QaSectionScope;
  readonly libraryGeneration: string | null;
  readonly libraryRevision: number | null;
  readonly usingSyntheticDemoSnapshot: boolean;
  readonly policyIdentity: string | null;
  readonly sourceGeneration: string;
  readonly backend: LocalEmbeddingBackend | null;
  readonly indexVersion: number;
  readonly documentScopeKey: string;
}

export function isStudioSemanticRequestFresh(
  captured: StudioSemanticRequestIdentity,
  current: StudioSemanticRequestIdentity,
): boolean {
  return (
    captured.requestId === current.requestId &&
    captured.rawQuery === current.rawQuery &&
    captured.focusedQueryText === current.focusedQueryText &&
    captured.runDigest === current.runDigest &&
    captured.findingKey === current.findingKey &&
    captured.segmentId === current.segmentId &&
    captured.documentEpoch === current.documentEpoch &&
    captured.sourceLanguage === current.sourceLanguage &&
    captured.targetLanguage === current.targetLanguage &&
    captured.declaredSection === current.declaredSection &&
    captured.libraryGeneration === current.libraryGeneration &&
    captured.libraryRevision === current.libraryRevision &&
    captured.usingSyntheticDemoSnapshot === current.usingSyntheticDemoSnapshot &&
    captured.policyIdentity === current.policyIdentity &&
    captured.sourceGeneration === current.sourceGeneration &&
    captured.backend === current.backend &&
    captured.indexVersion === current.indexVersion &&
    captured.documentScopeKey === current.documentScopeKey
  );
}

export interface FocusedStudioQuerySpec {
  readonly rawFocusSurface: string;
  readonly focusedQueryText: string;
  readonly includesPassageContext: boolean;
}

export function buildFocusedStudioQueryText(params: {
  readonly customQuery?: string;
  readonly selectedFinding: QaFinding | null;
  readonly focusedSpan: StudioFocusedSpan | null;
  readonly sourcePassageText: string;
  readonly targetPassageText?: string;
  readonly declaredSection: QaSectionScope;
  readonly includePassageContextInDenseQuery?: boolean;
}): FocusedStudioQuerySpec {
  const custom = params.customQuery?.trim() ?? '';
  const findingSurface = params.selectedFinding?.observedSurface?.trim() ?? '';
  const spanSurface = params.focusedSpan?.surface?.trim() ?? '';
  const fallbackExcerpt = params.sourcePassageText
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 120);

  const rawFocusSurface =
    custom || findingSurface || spanSurface || fallbackExcerpt;

  if (!rawFocusSurface || !params.includePassageContextInDenseQuery) {
    return {
      rawFocusSurface,
      focusedQueryText: rawFocusSurface,
      includesPassageContext: false,
    };
  }

  const contextParts: string[] = [];
  if (params.declaredSection && params.declaredSection !== 'all') {
    contextParts.push(`Section: ${params.declaredSection}`);
  }
  const passageSnippet = params.sourcePassageText
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 140);
  if (passageSnippet && passageSnippet !== rawFocusSurface) {
    contextParts.push(`Passage: ${passageSnippet}`);
  }
  if (params.targetPassageText?.trim()) {
    const targetSnippet = params.targetPassageText
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 100);
    if (targetSnippet) {
      contextParts.push(`Target: ${targetSnippet}`);
    }
  }

  if (contextParts.length === 0) {
    return {
      rawFocusSurface,
      focusedQueryText: rawFocusSurface,
      includesPassageContext: false,
    };
  }

  return {
    rawFocusSurface,
    focusedQueryText: `${rawFocusSurface} | ${contextParts.join(' | ')}`.slice(
      0,
      320,
    ),
    includesPassageContext: true,
  };
}

const IMRAD_SECTION_SET = new Set<ImradSection>([
  'abstract',
  'introduction',
  'methods',
  'results',
  'discussion',
  'conclusion',
  'general',
]);

function mapQaSectionToPhrasebankFilter(
  declaredSection: QaSectionScope,
): 'all' | ImradSection {
  if (IMRAD_SECTION_SET.has(declaredSection as ImradSection)) {
    return declaredSection as ImradSection;
  }
  return 'all';
}

function mapQaLanguageToTerminologyFilter(
  sourceLanguage: QaLanguage,
  targetLanguage?: QaLanguage,
): TerminologyLanguageFilter {
  if (targetLanguage && targetLanguage !== sourceLanguage) {
    return 'all';
  }
  if (sourceLanguage === 'en' || sourceLanguage === 'tr') {
    return sourceLanguage;
  }
  return 'all';
}

function mapQaLanguageToPhrasebankFilter(
  sourceLanguage: QaLanguage,
  targetLanguage?: QaLanguage,
): PhraseSearchLanguageFilter {
  if (targetLanguage && targetLanguage !== sourceLanguage) {
    return 'all';
  }
  if (sourceLanguage === 'en' || sourceLanguage === 'tr') {
    return sourceLanguage;
  }
  return 'all';
}

export interface StudioLocalTerminologyContextItem {
  readonly conceptId: string;
  readonly preferredLabel: string;
  readonly expressions: readonly string[];
  readonly domain: string;
  readonly definitionText: string;
  readonly protectedByAssertion: boolean;
  readonly isDirectFindingConcept: boolean;
  readonly inScopedGlossary: boolean;
  readonly exactMatchTier: ExactMatchTier;
  readonly exactCaseMatched: boolean;
  readonly matchedSurface: string;
  readonly lexicalScore: number | null;
  readonly denseCosine: number | null;
  readonly rrfScore: number;
  readonly fusedRank: number;
  readonly advisoryStatusLabel: string;
  readonly eligibleForOutboundSelection: boolean;
  readonly scopedContextPayload: StudioScopedConceptContext;
}

export interface StudioFocusedLocalContextReport {
  readonly query: string;
  readonly termbaseMode: 'browser-canonical-library' | 'synthetic-demo-termbase';
  readonly retrievalMode: 'hybrid-rrf' | 'exact-and-lexical-only';
  readonly terminologyMatches: readonly StudioLocalTerminologyContextItem[];
  readonly phrasebankMatches: readonly PhrasebankContextualPhraseMatch[];
  readonly editorialRuleMatches: readonly PhrasebankContextualRuleMatch[];
  readonly relevanceScoresByConceptId: ReadonlyMap<string, number>;
  readonly terminologyCoverage: HybridRetrievalCoverage | null;
  readonly denseTermbaseBlockedReason: string | null;
  readonly ruleScopeDisclosure: string | null;
}

/**
 * Retrieves read-only local relevant terminology and Phrasebank/editorial context
 * for the selected finding or focused passage in Academic Studio.
 */
export function retrieveStudioFocusedLocalContext(params: {
  readonly querySpec: FocusedStudioQuerySpec;
  readonly selectedFinding: QaFinding | null;
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly canonicalSnapshot: LibrarySnapshot | null;
  readonly usingSyntheticDemoSnapshot: boolean;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage?: QaLanguage;
  readonly declaredSection: QaSectionScope;
  readonly policyWorkspace?: PhraseEditorialWorkspaceSnapshot | null;
  readonly activePolicyProfileId?: string | null;
  readonly embeddingIndex?: ScopedSemanticEmbeddingIndex;
  readonly documentScope?: EmbeddingIndexScopeKey | null;
  readonly queryEmbedding?: ValidatedEmbeddingRecord | null;
  readonly topKTerms?: number;
  readonly topKPhrases?: number;
}): StudioFocusedLocalContextReport {
  const rawQuery = params.querySpec.rawFocusSurface.trim();
  const topKTerms = params.topKTerms ?? 10;
  const topKPhrases = params.topKPhrases ?? 6;
  const termbaseMode: StudioFocusedLocalContextReport['termbaseMode'] =
    params.usingSyntheticDemoSnapshot
      ? 'synthetic-demo-termbase'
      : 'browser-canonical-library';

  let denseTermbaseBlockedReason: string | null = null;
  if (params.usingSyntheticDemoSnapshot) {
    denseTermbaseBlockedReason =
      'Synthetic demo termbase is active; durable canonical library embeddings are isolated so synthetic demo and canonical data never mix. Deterministic exact and lexical matching remain active.';
  } else if (!params.canonicalSnapshot) {
    denseTermbaseBlockedReason =
      'No active canonical library snapshot is loaded.';
  }

  const directFindingConceptIds = new Set<string>(
    params.selectedFinding?.conceptIds ?? [],
  );
  const scopedGlossaryById = new Map<string, QaGlossaryEntry>(
    params.scopedGlossary.map((g) => [g.conceptId, g]),
  );

  const relevanceScoresByConceptId = new Map<string, number>();
  let terminologyCoverage: HybridRetrievalCoverage | null = null;
  let retrievalMode: 'hybrid-rrf' | 'exact-and-lexical-only' =
    'exact-and-lexical-only';

  const suggestionByConceptId = new Map<string, SemanticConceptSuggestion>();

  if (params.canonicalSnapshot && rawQuery.length > 0) {
    const effectiveIndex = params.usingSyntheticDemoSnapshot
      ? undefined
      : params.embeddingIndex;
    const effectiveDocScope = params.usingSyntheticDemoSnapshot
      ? null
      : params.documentScope;
    const effectiveQueryEmbedding = params.usingSyntheticDemoSnapshot
      ? null
      : params.queryEmbedding;

    const termReport = retrieveTerminologyMatchesWithCoverage({
      surface: rawQuery,
      snapshot: params.canonicalSnapshot,
      includeContextLexicalFields: true,
      languageFilter: mapQaLanguageToTerminologyFilter(
        params.sourceLanguage,
        params.targetLanguage,
      ),
      embeddingIndex: effectiveIndex,
      documentScope: effectiveDocScope,
      queryEmbedding: effectiveQueryEmbedding,
      topK: Math.max(topKTerms * 2, 16),
      minSimilarity: 0.22,
      minDenseCosine: 0.35,
    });

    terminologyCoverage = termReport.coverage;
    retrievalMode = termReport.mode;
    if (!denseTermbaseBlockedReason && termReport.denseRejectionReason) {
      denseTermbaseBlockedReason = termReport.denseRejectionReason;
    }

    for (const s of termReport.suggestions) {
      suggestionByConceptId.set(s.conceptId, s);
      const score =
        s.rrfScore > 0
          ? s.rrfScore * 10 + s.similarity
          : s.similarity;
      relevanceScoresByConceptId.set(s.conceptId, score);
    }
  }

  // Merge direct finding/scoped glossary concepts with retrieved canonical concepts,
  // prioritizing direct finding concept IDs and exact scientific surface evidence first.
  const candidateConceptIds = new Set<string>();
  for (const id of directFindingConceptIds) {
    candidateConceptIds.add(id);
  }
  for (const g of params.scopedGlossary) {
    candidateConceptIds.add(g.conceptId);
  }
  for (const s of suggestionByConceptId.values()) {
    candidateConceptIds.add(s.conceptId);
  }

  const snapshotConceptMap = new Map(
    (params.canonicalSnapshot?.concepts ?? [])
      .filter((c) => c.lifecycleStatus === 'active')
      .map((c) => [c.id, c]),
  );
  const snapshotExprsByConcept = new Map<string, string[]>();
  const snapshotPreferredByConcept = new Map<string, string>();
  const snapshotProtectedByConcept = new Map<string, boolean>();

  if (params.canonicalSnapshot) {
    const activeTextAssertions = buildActiveTextAssertionsByExpressionId(
      params.canonicalSnapshot.assertions,
    );
    for (const expr of params.canonicalSnapshot.expressions) {
      if (expr.lifecycleStatus !== 'active') continue;
      const list = snapshotExprsByConcept.get(expr.conceptId) ?? [];
      const trimmed = expr.text.trim().slice(0, 256);
      if (trimmed.length > 0 && !list.includes(trimmed)) {
        list.push(trimmed);
      }
      snapshotExprsByConcept.set(expr.conceptId, list);
      if (
        expr.role === 'preferred' &&
        !snapshotPreferredByConcept.has(expr.conceptId)
      ) {
        snapshotPreferredByConcept.set(expr.conceptId, trimmed);
      }
      if (isExpressionProtectedByIndex(expr, activeTextAssertions)) {
        snapshotProtectedByConcept.set(expr.conceptId, true);
      }
    }
  }

  const rawItems: StudioLocalTerminologyContextItem[] = [];
  for (const conceptId of candidateConceptIds) {
    const glossaryEntry = scopedGlossaryById.get(conceptId) ?? null;
    const suggestion = suggestionByConceptId.get(conceptId) ?? null;
    const snapConcept = snapshotConceptMap.get(conceptId) ?? null;

    if (!glossaryEntry && !snapConcept) continue;

    const expressions = (
      glossaryEntry
        ? glossaryEntry.expressions.map((e) => e.text.trim().slice(0, 256))
        : snapshotExprsByConcept.get(conceptId) ?? []
    )
      .filter((e) => e.length > 0)
      .slice(0, 12);

    if (expressions.length === 0 && !suggestion?.preferredLabel) continue;

    const preferredLabel = (
      glossaryEntry?.expressions.find((e) => e.role === 'preferred')?.text ??
      snapshotPreferredByConcept.get(conceptId) ??
      suggestion?.preferredLabel ??
      expressions[0] ??
      conceptId
    )
      .trim()
      .slice(0, 256);

    const safeExpressions =
      expressions.length > 0 ? expressions : [preferredLabel];
    const protectedByAssertion = Boolean(
      glossaryEntry?.hasProtectedExpression ||
        snapshotProtectedByConcept.get(conceptId) ||
        suggestion?.protectedForm,
    );
    const domain =
      snapConcept?.subjectFields.join(', ') ||
      suggestion?.domain ||
      'General';
    const definitionText =
      snapConcept?.definitions.map((d) => d.text).join(' ') ||
      suggestion?.definitionText ||
      '';

    const isDirectFindingConcept = directFindingConceptIds.has(conceptId);
    const inScopedGlossary = glossaryEntry !== null;

    const exactCaseMatched = Boolean(
      suggestion?.exactCaseMatched ||
        (rawQuery.length > 0 &&
          (safeExpressions.some((e) => e === rawQuery) ||
            glossaryEntry?.observedSurfaces.some((s) => s === rawQuery))),
    );
    const exactMatchTier: ExactMatchTier = exactCaseMatched
      ? 'exact-case-unicode'
      : (suggestion?.exactMatchTier ??
        (inScopedGlossary ? 'exact-substring' : 'none'));

    const matchedSurface =
      suggestion?.matchedSurface ??
      glossaryEntry?.observedSurfaces[0] ??
      preferredLabel;

    const advisoryStatusLabel = isDirectFindingConcept
      ? 'Direct finding concept (prioritized)'
      : inScopedGlossary && exactCaseMatched
        ? 'Exact observed glossary concept'
        : inScopedGlossary
          ? 'Observed in passage scoped glossary'
          : (suggestion?.advisoryStatusLabel ?? 'Local terminology match');

    rawItems.push({
      conceptId,
      preferredLabel,
      expressions: safeExpressions,
      domain,
      definitionText,
      protectedByAssertion,
      isDirectFindingConcept,
      inScopedGlossary,
      exactMatchTier,
      exactCaseMatched,
      matchedSurface,
      lexicalScore: suggestion?.lexicalScore ?? null,
      denseCosine: suggestion?.denseCosine ?? null,
      rrfScore: suggestion?.rrfScore ?? 0,
      fusedRank: suggestion?.fusedRank ?? 999,
      advisoryStatusLabel,
      eligibleForOutboundSelection: !inScopedGlossary && snapConcept !== null,
      scopedContextPayload: {
        conceptId,
        preferredLabel,
        expressions: safeExpressions,
        protectedByAssertion,
      },
    });
  }

  rawItems.sort((a, b) => {
    if (a.isDirectFindingConcept !== b.isDirectFindingConcept) {
      return a.isDirectFindingConcept ? -1 : 1;
    }
    if (a.exactCaseMatched !== b.exactCaseMatched) {
      return a.exactCaseMatched ? -1 : 1;
    }
    if (a.inScopedGlossary !== b.inScopedGlossary) {
      return a.inScopedGlossary ? -1 : 1;
    }
    if (a.fusedRank !== b.fusedRank) {
      return a.fusedRank - b.fusedRank;
    }
    return compareCodeUnits(a.conceptId, b.conceptId);
  });

  let phrasebankMatches: readonly PhrasebankContextualPhraseMatch[] = [];
  let editorialRuleMatches: readonly PhrasebankContextualRuleMatch[] = [];
  let ruleScopeDisclosure: string | null = null;

  if (params.policyWorkspace && rawQuery.length > 0) {
    const pbReport = retrievePhrasebankContextualMatches({
      query: rawQuery,
      workspace: params.policyWorkspace,
      filters: {
        section: mapQaSectionToPhrasebankFilter(params.declaredSection),
        language: mapQaLanguageToPhrasebankFilter(
          params.sourceLanguage,
          params.targetLanguage,
        ),
        includeArchived: false,
      },
      activeProfileId: params.activePolicyProfileId ?? null,
      includeRules: true,
      includeContextLexicalFields: true,
      topK: topKPhrases,
    });
    phrasebankMatches = pbReport.phraseMatches;
    editorialRuleMatches = pbReport.ruleMatches;
    ruleScopeDisclosure = pbReport.ruleScopeDisclosure;
  }

  return {
    query: rawQuery,
    termbaseMode,
    retrievalMode,
    terminologyMatches: rawItems.slice(0, topKTerms),
    phrasebankMatches,
    editorialRuleMatches,
    relevanceScoresByConceptId,
    terminologyCoverage,
    denseTermbaseBlockedReason,
    ruleScopeDisclosure,
  };
}
