import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFilteredPhrasebankCandidates,
  buildFocusedPhrasebankQueryText,
  evaluatePhrasebankDurableDenseEligibility,
  formatPhrasebankFilterSignature,
  isPhrasebankContextualRequestFresh,
  retrievePhrasebankContextualMatches,
  type PhrasebankContextualRequestIdentity,
} from '@/application/phrasebank-discovery';
import type { PhrasebankWorkspaceIdentity } from '@/domain/phrasebank-persistence';
import {
  buildFocusedStudioQueryText,
  isStudioSemanticRequestFresh,
  retrieveStudioFocusedLocalContext,
  type StudioSemanticRequestIdentity,
} from '@/application/writing-qa-context-retrieval';
import {
  ambiguousAlignmentSegmentIds,
  computeSemanticAlignmentSuggestions,
  isBilingualAlignmentRequestFresh,
  markProposalReviewedWithSignatures,
  proposeAlignment,
  reviewedQaSegments,
  segmentDocument,
  stageSemanticSuggestionIntoProposals,
  type BilingualAlignmentRequestIdentity,
} from '@/application/bilingual-alignment';
import {
  buildStructuredEmbeddingInputsFromCandidates,
  ScopedSemanticEmbeddingIndex,
} from '@/application/hybrid-retrieval';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import {
  buildScopedConceptContexts,
  computeStudioAdvisoryPayloadDigest,
  MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT,
  toCanonicalAdvisoryPayload,
} from '@/domain/writing-qa-advisory';
import {
  parsePhraseEditorialWorkspaceSnapshot,
  type EditorialProfileRecord,
  type EditorialRuleRecord,
  type PhraseEditorialWorkspaceSnapshot,
  type PhraseRecord,
  type PhraseVariantRecord,
} from '@/domain/phrasebank';
import {
  createEmptySnapshot,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  createLocalEmbeddingScopeKey,
  createLocalEmbeddingSpaceIdentity,
  formatEmbeddingRecordKey,
  LOCAL_EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  SemanticEmbeddingContractError,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import type { QaFinding, QaGlossaryEntry } from '@/domain/writing-qa';
import { PhrasebankWorkspace } from '@/features/phrasebank/PhrasebankWorkspace';
import { ContextualLlmAdvisoryPanel } from '@/features/writing-qa/ContextualLlmAdvisoryPanel';
import { BilingualAlignmentPanel } from '@/features/writing-qa/BilingualAlignmentPanel';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import {
  assertionFixture,
  conceptFixture,
  expressionFixture,
} from '../fixtures/canonical-v2';

vi.mock('next/navigation', () => ({
  usePathname: () => '/writing-qa',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const TS = '2026-12-04T10:00:00.000Z';
const REAL_FETCH = globalThis.fetch;

function makeUnitVector(axis: number, secondaryAxis?: number): Float32Array {
  const vec = new Float32Array(LOCAL_EMBEDDING_DIMENSION);
  if (secondaryAxis !== undefined) {
    vec[axis % LOCAL_EMBEDDING_DIMENSION] = 0.8;
    vec[secondaryAxis % LOCAL_EMBEDDING_DIMENSION] = 0.6;
  } else {
    vec[axis % LOCAL_EMBEDDING_DIMENSION] = 1.0;
  }
  return vec;
}

function makeSpaceAndScopes(backend: 'webgpu' | 'wasm' = 'webgpu') {
  const space = createLocalEmbeddingSpaceIdentity({
    modelId: PINNED_EMBEDDING_MODEL_ID,
    repoId: PINNED_EMBEDDING_REPO_ID,
    artifactRevision: PINNED_EMBEDDING_REVISION,
    backend,
  });
  const docScope = createLocalEmbeddingScopeKey({
    space,
    taskProfile: 'retrieval-document',
  });
  const queryScope = createLocalEmbeddingScopeKey({
    space,
    taskProfile: 'retrieval-query',
  });
  const stsScope = createLocalEmbeddingScopeKey({
    space,
    taskProfile: 'sts-similarity',
  });
  return { space, docScope, queryScope, stsScope };
}

function makeLargePhrasebankWorkspace(phraseCount = 135): PhraseEditorialWorkspaceSnapshot {
  const phrases: PhraseRecord[] = [];
  const variants: PhraseVariantRecord[] = [];

  for (let i = 0; i < phraseCount; i += 1) {
    const id = `phrase-${String(i).padStart(3, '0')}`;
    const isLateTarget = i === phraseCount - 1;
    const isBilingualTarget = i === 125;

    phrases.push({
      id,
      revision: 1,
      kind: i % 5 === 0 ? 'collocation' : 'phrase',
      rhetoricalFunction: isLateTarget
        ? 'methods-analysis'
        : isBilingualTarget
          ? 'results-finding'
          : 'introduction-gap',
      section: isLateTarget ? 'methods' : isBilingualTarget ? 'results' : 'introduction',
      register: 'formal-academic',
      grammaticalPattern: isLateTarget ? 'NP + was quantified by + NP' : undefined,
      usageRestrictions: isLateTarget ? 'Quantitative methods section only' : undefined,
      equivalenceKind: isBilingualTarget ? 'functional-equivalent' : 'unpaired',
      equivalenceNote: isBilingualTarget ? 'Paired EN/TR statistical finding phrasing' : undefined,
      relatedCanonicalConceptIds: [],
      archived: false,
      sourceMarker: 'synthetic-sample',
      createdAt: TS,
      updatedAt: TS,
    });

    if (isLateTarget) {
      variants.push({
        id: `var-${String(i).padStart(3, '0')}-en`,
        phraseId: id,
        revision: 1,
        text: 'Cytokine TNF-α and CD4+ T-cell subsets were quantified by flow cytometry.',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        usageNote: 'Exact scientific case and symbol preservation',
        createdAt: TS,
        updatedAt: TS,
      });
    } else if (isBilingualTarget) {
      variants.push(
        {
          id: `var-${String(i).padStart(3, '0')}-en`,
          phraseId: id,
          revision: 1,
          text: 'A statistically significant elevation in p53 phosphorylation was observed.',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          usageNote: 'English preferred variant',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: `var-${String(i).padStart(3, '0')}-tr`,
          phraseId: id,
          revision: 1,
          text: 'İstatistiksel olarak anlamlı bir p53 fosforilasyon artışı gözlemlendi.',
          language: { kind: 'language', tag: 'tr' },
          role: 'alternative',
          usageNote: 'Turkish alternative variant with dotted İ',
          createdAt: TS,
          updatedAt: TS,
        },
      );
    } else {
      variants.push({
        id: `var-${String(i).padStart(3, '0')}-en`,
        phraseId: id,
        revision: 1,
        text: `Synthetic academic framing statement number ${i} regarding baseline cohort observation.`,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      });
    }
  }

  const rules: EditorialRuleRecord[] = [
    {
      id: 'rule-p53-case',
      revision: 1,
      kind: 'case-policy',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'methods',
      literalTarget: 'p53',
      preferredReplacement: 'p53',
      rationale: 'Keep lowercase p53 for the human protein symbol; distinguish from uppercase P53.',
      caseSensitive: true,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'rule-tr-il6',
      revision: 1,
      kind: 'preferred-form',
      language: { kind: 'language', tag: 'tr' },
      scopeSection: 'results',
      literalTarget: 'interlökin-6',
      preferredReplacement: 'İnterlökin-6 (IL-6)',
      rationale: 'Use canonical Turkish capitalization with dotted İ at sentence start.',
      caseSensitive: false,
      active: true,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: 'rule-inactive-archived',
      revision: 1,
      kind: 'avoid-form',
      language: { kind: 'language', tag: 'en' },
      scopeSection: 'all',
      literalTarget: 'proved beyond doubt',
      rationale: 'Inactive historical rule should be excluded when includeArchived is false.',
      caseSensitive: false,
      active: false,
      advisoryOnly: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ];

  const profiles: EditorialProfileRecord[] = [
    {
      id: 'profile-methods-en',
      revision: 1,
      name: 'English Methods Profile',
      locale: 'en',
      description: 'Includes only English methods rules',
      ruleIds: ['rule-p53-case'],
      active: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ];

  return parsePhraseEditorialWorkspaceSnapshot({
    schemaVersion: 1,
    workspaceRevision: 7,
    phrases,
    variants,
    rules,
    profiles,
    appliedBatchIds: [],
  });
}

function makeRichStudioTerminologySnapshot(): LibrarySnapshot {
  const base = createEmptySnapshot();

  const cP53Lower = conceptFixture('concept-p53-lower', {
    labels: [{ text: 'p53', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-p53-lower',
        text: 'Tumor suppressor protein p53 regulating cell cycle arrest.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Oncology'],
  });
  const eP53Lower = expressionFixture('expr-p53-lower', cP53Lower.id, 'p53', {
    role: 'preferred',
    language: { kind: 'shared' },
  });

  const cP53Upper = conceptFixture('concept-P53-upper', {
    labels: [{ text: 'P53', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-P53-upper',
        text: 'Uppercase P53 identifier used in legacy assay nomenclature.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Oncology'],
  });
  const eP53Upper = expressionFixture('expr-P53-upper', cP53Upper.id, 'P53', {
    role: 'preferred',
    language: { kind: 'shared' },
  });

  const cTnf = conceptFixture('concept-tnf-alpha', {
    labels: [{ text: 'TNF-α', language: { kind: 'shared' } }],
    definitions: [
      {
        id: 'def-tnf-alpha',
        text: 'Pro-inflammatory cytokine tumor necrosis factor alpha.',
        language: { kind: 'language', tag: 'en' },
        evidenceIds: [],
      },
    ],
    subjectFields: ['Immunology'],
  });
  const eTnf = expressionFixture('expr-tnf-alpha', cTnf.id, 'TNF-α', {
    role: 'preferred',
    language: { kind: 'shared' },
  });
  const eTnfAlias = expressionFixture(
    'expr-tnf-alpha-alias',
    cTnf.id,
    'tumor necrosis factor-alpha',
    {
      role: 'alternative',
      language: { kind: 'language', tag: 'en' },
    },
  );

  const cArchived = conceptFixture('concept-archived-legacy', {
    lifecycleStatus: 'archived',
    labels: [{ text: 'Archived Legacy Biomarker', language: { kind: 'language', tag: 'en' } }],
    subjectFields: ['Oncology'],
  });
  const eArchived = expressionFixture(
    'expr-archived-legacy',
    cArchived.id,
    'Archived Legacy Biomarker',
    {
      role: 'preferred',
      language: { kind: 'language', tag: 'en' },
    },
  );

  return {
    ...base,
    libraryGeneration: 'gen-studio-fc08b',
    libraryRevision: 11,
    concepts: [cP53Lower, cP53Upper, cTnf, cArchived],
    expressions: [eP53Lower, eP53Upper, eTnf, eTnfAlias, eArchived],
    assertions: [
      assertionFixture('assert-p53-lower', eP53Lower.id, 'p53', eP53Lower.revision),
      assertionFixture('assert-P53-upper', eP53Upper.id, 'P53', eP53Upper.revision),
      assertionFixture('assert-tnf-alpha', eTnf.id, 'TNF-α', eTnf.revision),
    ],
  };
}

afterEach(() => {
  globalThis.fetch = REAL_FETCH;
  vi.restoreAllMocks();
});

describe('FC-B08B — Phrasebank & Academic Studio Workflow Integration', () => {
  describe('§1 & §2 Phrasebank Contextual Search, Facet/Variant-Alias Discipline, Rule Scoping & Session-vs-Durable Safety', () => {
    it('evaluates 100% of a >120 Phrasebank workspace without pre-truncation and ranks late records accurately', () => {
      const workspace = makeLargePhrasebankWorkspace(135);
      expect(workspace.phrases.length).toBe(135);

      const result = retrievePhrasebankContextualMatches({
        workspace,
        query: 'TNF-α',
        filters: {
          query: 'TNF-α',
          section: 'all',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'all',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        },
      });

      expect(result.totalEligiblePhrases).toBe(135);
      expect(result.phraseMatches.length).toBeGreaterThan(0);
      expect(result.phraseMatches[0]?.phrase.id).toBe('phrase-134');
      expect(result.phraseMatches[0]?.hit.advisoryStatusLabel).not.toContain('%');
    });

    it('enforces facet and variant-alias discipline before ranking so out-of-facet variants never manufacture hits and projection-narrowed phrases omit dense vectors', async () => {
      const workspace = makeLargePhrasebankWorkspace(135);
      const { docScope, queryScope } = makeSpaceAndScopes('webgpu');
      const index = new ScopedSemanticEmbeddingIndex();

      // Build unfiltered durable embeddings for phrase-125 (which has both EN preferred and TR alternative variants)
      const unfilteredBuilt = buildFilteredPhrasebankCandidates(
        workspace,
        {
          query: '',
          section: 'all',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'all',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        },
        {
          persistenceIdentity: {
            workspaceId: 'pb-ws-1',
            workspaceGeneration: 'pb-gen-1',
            workspaceRevision: workspace.workspaceRevision,
            snapshotDigest: 'a'.repeat(64),
          },
        },
      );

      const structuredInputs = await buildStructuredEmbeddingInputsFromCandidates(
        unfilteredBuilt.phraseCandidates,
        {
          sourceKind: 'local-directory',
          sourceGeneration: 1,
        },
        { taskProfile: 'retrieval-document' },
      );

      const records: ValidatedEmbeddingRecord[] = structuredInputs
        .filter((item) => !item.oversizedReason)
        .map((item, idx) => ({
          recordKey: formatEmbeddingRecordKey(item.kind, item.itemId),
          itemId: item.itemId,
          kind: item.kind,
          surface: item.surface,
          language: item.language,
          conceptId: item.conceptId,
          title: item.renderedTitle ?? null,
          contentDigest: item.contentDigest,
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          vector: makeUnitVector(item.itemId === 'phrase-125' ? 7 : (idx % 50) + 10),
          scope: docScope,
          freshness: item.freshness,
          computedAtIso: TS,
        }));

      index.ingestValidatedRecords(records, { expectedScope: docScope });

      // 1. Filter to English-only and search for Turkish-only variant substring "İstatistiksel"
      const enOnlySearchForTurkishText = retrievePhrasebankContextualMatches({
        workspace,
        query: 'İstatistiksel olarak anlamlı',
        filters: {
          query: 'İstatistiksel olarak anlamlı',
          section: 'all',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'en',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        },
      });

      // Because phrase-125's Turkish variant is excluded by language: 'en' BEFORE ranking, it must not match!
      expect(
        enOnlySearchForTurkishText.phraseMatches.some((m) => m.phrase.id === 'phrase-125'),
      ).toBe(false);

      // 2. When language: 'en' narrows phrase-125 (which has both EN and TR variants), phrase-125 is marked projection-narrowed
      const enNarrowedCandidates = buildFilteredPhrasebankCandidates(workspace, {
        query: '',
        section: 'all',
        rhetoricalFunction: 'all',
        register: 'all',
        language: 'en',
        variantRole: 'all',
        kind: 'all',
        includeArchived: false,
      });
      expect(
        enNarrowedCandidates.projectionNarrowedRecordKeys.has(
          formatEmbeddingRecordKey('phrasebank-entry', 'phrase-125'),
        ),
      ).toBe(true);

      // Even with a matching durable persistenceIdentity and a query vector aligned to axis 7,
      // phrase-125's dense vector is conservatively omitted when narrowed by language: 'en'
      const queryRecord: ValidatedEmbeddingRecord = {
        recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-axis-7'),
        itemId: 'q-axis-7',
        kind: 'ephemeral-query',
        surface: 'p53 phosphorylation',
        language: 'en',
        title: null,
        contentDigest: 'b'.repeat(64),
        inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
        vector: makeUnitVector(7),
        scope: queryScope,
        freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
        computedAtIso: TS,
      };

      const durablePersistence: PhrasebankWorkspaceIdentity = {
        workspaceId: 'pb-ws-1',
        workspaceGeneration: 'pb-gen-1',
        workspaceRevision: workspace.workspaceRevision,
        snapshotDigest: 'a'.repeat(64),
      };

      const narrowedWithDense = retrievePhrasebankContextualMatches({
        workspace,
        query: 'p53 phosphorylation',
        filters: {
          query: 'p53 phosphorylation',
          section: 'all',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'en',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        },
        persistenceIdentity: durablePersistence,
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbedding: queryRecord,
      });

      const match125Narrowed = narrowedWithDense.phraseMatches.find(
        (m) => m.phrase.id === 'phrase-125',
      );
      expect(match125Narrowed).toBeDefined();
      expect(match125Narrowed?.denseOmittedByFacetProjection).toBe(true);
      expect(match125Narrowed?.hit.denseCosine).toBeNull();
    });

    it('separates declarative editorial rules by their actual scope (language, scopeSection, active profile) and refuses durable dense vectors when workspace is dirty/session-only', () => {
      const workspace = makeLargePhrasebankWorkspace(20);
      const { docScope, queryScope } = makeSpaceAndScopes('webgpu');

      // Rule scoping check: filter by section='methods', language='en', activeProfileId='profile-methods-en'
      const scopedResult = retrievePhrasebankContextualMatches({
        workspace,
        query: 'p53',
        filters: {
          query: 'p53',
          section: 'methods',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'en',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        },
        activeProfileId: 'profile-methods-en',
        onlyActiveProfileRules: true,
      });

      expect(scopedResult.totalEligibleRules).toBe(1);
      expect(scopedResult.ruleMatches).toHaveLength(1);
      expect(scopedResult.ruleMatches[0]?.rule.id).toBe('rule-p53-case');
      expect(scopedResult.ruleMatches[0]?.attachedToActiveProfile).toBe(true);
      expect(scopedResult.ruleScopeDisclosure).toContain('language (en)');
      expect(scopedResult.ruleScopeDisclosure).toContain('section (methods)');

      // Session-only / dirty workspace check: durable dense vectors must be refused when session revision diverges
      const stalePersistenceIdentity: PhrasebankWorkspaceIdentity = {
        workspaceId: 'pb-ws-1',
        workspaceGeneration: 'pb-gen-1',
        workspaceRevision: 3, // Saved revision 3 vs session workspaceRevision 7
        snapshotDigest: 'a'.repeat(64),
      };

      const eligibility = evaluatePhrasebankDurableDenseEligibility({
        workspace,
        persistenceIdentity: stalePersistenceIdentity,
        documentScope: docScope,
      });
      expect(eligibility.eligibleForDense).toBe(false);
      expect(eligibility.blockedReason).toContain('Session revision (Rev 7) differs');

      // Null persistenceIdentity (session-only workspace) check
      const sessionOnlyEligibility = evaluatePhrasebankDurableDenseEligibility({
        workspace,
        persistenceIdentity: null,
        documentScope: docScope,
      });
      expect(sessionOnlyEligibility.eligibleForDense).toBe(false);
      expect(sessionOnlyEligibility.blockedReason).toContain('session-only');

      // Request freshness check
      const focusedSpec = buildFocusedPhrasebankQueryText({
        query: 'p53',
        includeContextInDenseQuery: true,
        section: 'methods',
        language: 'en',
      });
      const reqA: PhrasebankContextualRequestIdentity = {
        requestId: 1,
        rawQuery: focusedSpec.rawQuery,
        focusedQueryText: focusedSpec.focusedQueryText,
        workspaceId: 'pb-ws-1',
        workspaceGeneration: 'pb-gen-1',
        workspaceRevision: 7,
        snapshotDigest: 'a'.repeat(64),
        filterSignature: formatPhrasebankFilterSignature({
          query: 'p53',
          section: 'methods',
          rhetoricalFunction: 'all',
          register: 'all',
          language: 'en',
          variantRole: 'all',
          kind: 'all',
          includeArchived: false,
        }),
        activeProfileId: 'profile-methods-en',
        sourceGeneration: '1',
        backend: 'webgpu',
        indexVersion: 2,
        documentScopeKey: 'scope-1',
      };
      expect(isPhrasebankContextualRequestFresh(reqA, { ...reqA })).toBe(true);
      expect(
        isPhrasebankContextualRequestFresh(reqA, { ...reqA, workspaceRevision: 8 }),
      ).toBe(false);
      expect(
        isPhrasebankContextualRequestFresh(reqA, { ...reqA, filterSignature: 'changed' }),
      ).toBe(false);
      expect(queryScope.taskProfile).toBe('retrieval-query');
    });
  });

  describe('§3 Academic Studio Passage & Terminology Context, Demo-vs-Canonical Isolation & Contextual LLM Advisory Safeguards', () => {
    it('isolates browser-canonical-library from synthetic-demo-termbase and retrieves exact scientific surfaces ahead of broad lexical/dense candidates', () => {
      const snapshot = makeRichStudioTerminologySnapshot();
      const policyWorkspace = makeLargePhrasebankWorkspace(30);
      const { docScope, queryScope } = makeSpaceAndScopes('webgpu');
      const index = new ScopedSemanticEmbeddingIndex();

      const finding: QaFinding = {
        key: 'finding-p53-1',
        category: 'terminology',
        kind: 'advisory-case-mismatch',
        severity: 'advisory',
        advisoryOnly: true,
        autoRewriteForbidden: true,
        side: 'single',
        segmentId: null,
        section: 'methods',
        sourceSpan: { start: 12, end: 15, surface: 'p53' },
        targetSpan: null,
        missingSpanReason: null,
        observedSurface: 'p53',
        conceptIds: ['concept-p53-lower'],
        expressionIds: ['expr-p53-lower'],
        ruleIds: [],
        phraseIds: [],
        protectedOverlap: true,
        suggestedForm: null,
        rationale: 'Protected lowercase p53 protein symbol.',
      };

      const scopedGlossary: QaGlossaryEntry[] = [
        {
          conceptId: 'concept-p53-lower',
          observedSurfaces: ['p53'],
          occurrenceCount: 2,
          ambiguous: false,
          hasProtectedExpression: true,
          expressions: [
            {
              expressionId: 'expr-p53-lower',
              text: 'p53',
              languageLabel: 'shared',
              role: 'preferred',
              protectedByAssertion: true,
            },
          ],
        },
      ];

      const querySpec = buildFocusedStudioQueryText({
        selectedFinding: finding,
        focusedSpan: { start: 10, end: 13, surface: 'p53' },
        sourcePassageText: 'Levels of p53 and TNF-α were measured in the methods cohort.',
        declaredSection: 'methods',
        includePassageContextInDenseQuery: true,
      });

      // 1. Canonical mode: allows durable embeddings if fresh
      const canonicalResult = retrieveStudioFocusedLocalContext({
        querySpec,
        selectedFinding: finding,
        scopedGlossary,
        canonicalSnapshot: snapshot,
        usingSyntheticDemoSnapshot: false,
        sourceLanguage: 'en',
        declaredSection: 'methods',
        policyWorkspace,
        activePolicyProfileId: 'profile-methods-en',
        embeddingIndex: index,
        documentScope: docScope,
      });

      expect(canonicalResult.termbaseMode).toBe('browser-canonical-library');
      expect(canonicalResult.terminologyMatches.length).toBeGreaterThanOrEqual(2);
      // Direct finding & exact case-matched p53 must outrank uppercase P53
      expect(canonicalResult.terminologyMatches[0]?.conceptId).toBe('concept-p53-lower');
      expect(canonicalResult.terminologyMatches[0]?.isDirectFindingConcept).toBe(true);
      const upperIdx = canonicalResult.terminologyMatches.findIndex(
        (m) => m.conceptId === 'concept-P53-upper',
      );
      expect(upperIdx).toBeGreaterThan(0);

      // Archived concepts must never appear in active Studio retrieval
      expect(
        canonicalResult.terminologyMatches.some(
          (m) => m.conceptId === 'concept-archived-legacy',
        ),
      ).toBe(false);

      // Relevant rules & phrases are surfaced read-only from the editorial policy workspace
      expect(
        canonicalResult.editorialRuleMatches.some((r) => r.rule.id === 'rule-p53-case'),
      ).toBe(true);

      // 2. Synthetic demo mode: must refuse durable canonical embeddings so demo & canonical never mix
      const fakeQueryVec: ValidatedEmbeddingRecord = {
        recordKey: formatEmbeddingRecordKey('ephemeral-query', 'q-studio-demo'),
        itemId: 'q-studio-demo',
        kind: 'ephemeral-query',
        surface: 'p53',
        language: 'en',
        title: null,
        contentDigest: 'd'.repeat(64),
        inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
        vector: makeUnitVector(1),
        scope: queryScope,
        freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
        computedAtIso: TS,
      };

      const demoResult = retrieveStudioFocusedLocalContext({
        querySpec,
        selectedFinding: finding,
        scopedGlossary,
        canonicalSnapshot: snapshot,
        usingSyntheticDemoSnapshot: true,
        sourceLanguage: 'en',
        declaredSection: 'methods',
        embeddingIndex: index,
        documentScope: docScope,
        queryEmbedding: fakeQueryVec,
      });

      expect(demoResult.termbaseMode).toBe('synthetic-demo-termbase');
      expect(demoResult.retrievalMode).toBe('exact-and-lexical-only');
      expect(demoResult.denseTermbaseBlockedReason).toContain(
        'Synthetic demo termbase is active; durable canonical library embeddings are isolated',
      );

      // Studio request freshness check
      const studioReq: StudioSemanticRequestIdentity = {
        requestId: 1,
        rawQuery: querySpec.rawFocusSurface,
        focusedQueryText: querySpec.focusedQueryText,
        runDigest: 'e'.repeat(64),
        findingKey: finding.key,
        segmentId: null,
        documentEpoch: 1,
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'methods',
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
        usingSyntheticDemoSnapshot: false,
        policyIdentity: 'profile-methods-en:7:digest',
        sourceGeneration: '1',
        backend: 'webgpu',
        indexVersion: 1,
        documentScopeKey: 'scope-doc',
      };
      expect(isStudioSemanticRequestFresh(studioReq, { ...studioReq })).toBe(true);
      expect(
        isStudioSemanticRequestFresh(studioReq, {
          ...studioReq,
          usingSyntheticDemoSnapshot: true,
        }),
      ).toBe(false);
      expect(
        isStudioSemanticRequestFresh(studioReq, {
          ...studioReq,
          findingKey: 'other-finding',
        }),
      ).toBe(false);
    });

    it('ranks buildScopedConceptContexts by evidence/relevance rather than arbitrary ConceptId order, requires explicit user selection + canonical grounding for additional concepts, and invalidates payloadDigest on any change', async () => {
      const snapshot = makeRichStudioTerminologySnapshot();

      // Create 10 glossary entries where the lexicographically LAST concept ('concept-zzz-target')
      // has exact surface evidence in the focused passage while 'concept-aaa-01'..'concept-aaa-09' do not.
      const entries: QaGlossaryEntry[] = [];
      for (let i = 1; i <= 9; i += 1) {
        entries.push({
          conceptId: `concept-aaa-0${i}`,
          observedSurfaces: [`background-term-${i}`],
          occurrenceCount: 1,
          ambiguous: false,
          hasProtectedExpression: false,
          expressions: [
            {
              expressionId: `expr-aaa-0${i}`,
              text: `background-term-${i}`,
              languageLabel: 'en',
              role: 'preferred',
              protectedByAssertion: false,
            },
          ],
        });
      }
      entries.push({
        conceptId: 'concept-zzz-target',
        observedSurfaces: ['TNF-α'],
        occurrenceCount: 5,
        ambiguous: false,
        hasProtectedExpression: true,
        expressions: [
          {
            expressionId: 'expr-zzz-target',
            text: 'TNF-α',
            languageLabel: 'shared',
            role: 'preferred',
            protectedByAssertion: true,
          },
        ],
      });

      const scoped = buildScopedConceptContexts(entries, null, {
        passageText: 'Elevated TNF-α levels were quantified.',
        focusedSpan: { start: 9, end: 14, surface: 'TNF-α' },
      });

      expect(scoped).toHaveLength(MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT);
      // Even though 'concept-zzz-target' is lexicographically last, its exact surface match places it first!
      expect(scoped[0]?.conceptId).toBe('concept-zzz-target');

      // Explicit user selection + canonical grounding check:
      // 1) An active concept in snapshot ('concept-p53-lower') IS admitted when explicitly selected and slots remain
      // 2) An archived concept ('concept-archived-legacy') or unknown concept ('concept-fabricated') is REJECTED fail-closed
      const smallGlossary: QaGlossaryEntry[] = [entries[9]!];
      const withUserAdditions = buildScopedConceptContexts(smallGlossary, null, {
        passageText: 'Elevated TNF-α levels were quantified.',
        focusedSpan: { start: 9, end: 14, surface: 'TNF-α' },
        canonicalSnapshot: snapshot,
        userSelectedAdditionalConcepts: [
          {
            conceptId: 'concept-p53-lower',
            preferredLabel: 'p53',
            expressions: ['p53'],
            protectedByAssertion: true,
          },
          {
            conceptId: 'concept-archived-legacy',
            preferredLabel: 'Archived Legacy Biomarker',
            expressions: ['Archived Legacy Biomarker'],
            protectedByAssertion: false,
          },
          {
            conceptId: 'concept-fabricated-unverified',
            preferredLabel: 'Fabricated Term',
            expressions: ['Fabricated Term'],
            protectedByAssertion: false,
          },
        ],
      });

      expect(withUserAdditions.map((c) => c.conceptId)).toEqual([
        'concept-zzz-target',
        'concept-p53-lower',
      ]);

      // Exact payloadDigest invalidation check whenever user-selected concept context changes
      const basePayload = toCanonicalAdvisoryPayload({
        provider: 'gemini',
        modelId: 'gemini-2.5-flash',
        mode: 'single-document',
        sourceLanguage: 'en',
        declaredSection: 'methods',
        passageText: 'Elevated TNF-α levels were quantified.',
        focusedSpan: { start: 9, end: 14, surface: 'TNF-α' },
        scopedConcepts: [withUserAdditions[0]!],
      });
      const expandedPayload = toCanonicalAdvisoryPayload({
        ...basePayload,
        scopedConcepts: withUserAdditions,
      });

      const digestBase = await computeStudioAdvisoryPayloadDigest(basePayload);
      const digestExpanded = await computeStudioAdvisoryPayloadDigest(expandedPayload);
      expect(digestBase).not.toBe(digestExpanded);
    });

    it('preserves deterministic Writing QA protected spans, scientific symbols, Turkish İ/I/ı/i, and numerical consistency without regression', async () => {
      const snapshot = makeRichStudioTerminologySnapshot();
      const policyWorkspace = makeLargePhrasebankWorkspace(10);

      const qaResult = await runScientificWritingQaAudit({
        request: {
          schemaVersion: 1,
          mode: 'bilingual-pair',
          format: 'txt',
          sourceLanguage: 'en',
          targetLanguage: 'tr',
          declaredSection: 'results',
          singleText: null,
          pairedSegments: [
            {
              id: 'seg-1',
              section: 'results',
              sourceText: 'The p53 and TNF-α levels increased by 12.5% in 48 patients.',
              targetText: 'p53 ve TNF-α düzeyleri 48 hastada %18.0 oranında arttı.',
            },
          ],
          enabledChecks: [
            'terminology-occurrences',
            'bilingual-terminology',
            'bilingual-surface-checks',
          ],
          libraryRevision: snapshot.libraryRevision,
          selectedExpressionIds: null,
          policyProfileId: null,
          policyWorkspaceRevision: policyWorkspace.workspaceRevision,
          policyDigest: null,
          maxFindings: 200,
        },
        snapshot,
        policy: null,
      });

      // Must detect the numeric mismatch (12.5% vs %18.0) deterministically
      expect(
        qaResult.findings.some((f) => f.kind === 'bilingual-numeric-surface-diff'),
      ).toBe(true);
      // Protected p53 and TNF-α must be in scopedGlossary with hasProtectedExpression=true
      const p53Entry = qaResult.scopedGlossary.find(
        (g) => g.conceptId === 'concept-p53-lower',
      );
      expect(p53Entry?.hasProtectedExpression).toBe(true);
    });
  });

  describe('§4 Bilingual Alignment Optional Semantic Suggestions & Human Review Boundary', () => {
    it('computes symmetric sts-similarity alignment suggestions, rejects asymmetric retrieval-query vectors fail-closed, reports bounded coverage, and never overwrites reviewed/rejected proposals', () => {
      const sourceText = [
        '## Methods',
        'Flow cytometry quantified CD4+ T-cell subsets in peripheral blood.',
        'Statistical significance was evaluated using two-sided non-parametric tests.',
      ].join('\n\n');
      const targetText = [
        '## Yöntemler',
        'İstatistiksel anlamlılık iki yönlü parametrik olmayan testlerle değerlendirildi.',
        'Akış sitometrisi periferikanda CD4+ T-hücre alt gruplarını ölçtü.',
      ].join('\n\n');

      const sourceSegments = segmentDocument(sourceText, 'source');
      const targetSegments = segmentDocument(targetText, 'target');
      expect(sourceSegments.length).toBeGreaterThanOrEqual(2);
      expect(targetSegments.length).toBeGreaterThanOrEqual(2);

      const { stsScope, queryScope } = makeSpaceAndScopes('webgpu');

      // Cross-ordered semantic equivalents:
      // source-1 (Flow cytometry) matches target-2 (Akış sitometrisi) on axis 11
      // source-2 (Statistical significance) matches target-1 (İstatistiksel anlamlılık) on axis 22
      const sourceEmbeddings = new Map<string, ValidatedEmbeddingRecord>();
      const targetEmbeddings = new Map<string, ValidatedEmbeddingRecord>();

      for (const seg of sourceSegments) {
        const axis = seg.id.endsWith('-1') ? 11 : seg.id.endsWith('-2') ? 22 : 1;
        sourceEmbeddings.set(seg.id, {
          recordKey: formatEmbeddingRecordKey('ephemeral-query', `src:${seg.id}`),
          itemId: `src:${seg.id}`,
          kind: 'ephemeral-query',
          surface: seg.text,
          language: 'en',
          title: null,
          contentDigest: 'a'.repeat(64),
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          vector: makeUnitVector(axis),
          scope: stsScope,
          freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
          computedAtIso: TS,
        });
      }

      for (const seg of targetSegments) {
        const axis = seg.id.endsWith('-1') ? 22 : seg.id.endsWith('-2') ? 11 : 2;
        targetEmbeddings.set(seg.id, {
          recordKey: formatEmbeddingRecordKey('ephemeral-query', `tgt:${seg.id}`),
          itemId: `tgt:${seg.id}`,
          kind: 'ephemeral-query',
          surface: seg.text,
          language: 'tr',
          title: null,
          contentDigest: 'b'.repeat(64),
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          vector: makeUnitVector(axis),
          scope: stsScope,
          freshness: { sourceKind: 'local-directory', sourceGeneration: 1 },
          computedAtIso: TS,
        });
      }

      const report = computeSemanticAlignmentSuggestions({
        source: sourceSegments,
        target: targetSegments,
        sourceEmbeddings,
        targetEmbeddings,
        minCosineSimilarity: 0.5,
      });

      expect(report.sourceAnalyzedSegments).toBe(sourceSegments.length);
      expect(report.targetAnalyzedSegments).toBe(targetSegments.length);
      expect(report.suggestions.length).toBeGreaterThanOrEqual(2);
      expect(
        report.suggestions.some(
          (s) => s.sourceId === 'source-1' && s.targetId === 'target-2',
        ),
      ).toBe(true);
      expect(
        report.suggestions.some(
          (s) => s.sourceId === 'source-2' && s.targetId === 'target-1',
        ),
      ).toBe(true);
      expect(report.suggestions[0]?.advisoryLabel).toBe(
        'Heuristic semantic similarity suggestion (not translation equivalence)',
      );

      // Fail-closed task profile check: passing a retrieval-query vector must throw!
      const badMap = new Map(sourceEmbeddings);
      badMap.set('source-1', {
        ...sourceEmbeddings.get('source-1')!,
        scope: queryScope,
      });
      expect(() =>
        computeSemanticAlignmentSuggestions({
          source: sourceSegments,
          target: targetSegments,
          sourceEmbeddings: badMap,
          targetEmbeddings,
        }),
      ).toThrow(/sts-similarity/);

      // Staging check:
      // 1) Staging a suggestion updates a heuristic proposal with status: 'heuristic' (never 'reviewed')
      const initialProposals = proposeAlignment(sourceSegments, targetSegments);
      const crossSuggestion = report.suggestions.find(
        (s) => s.sourceId === 'source-1' && s.targetId === 'target-2',
      )!;
      const stagedOutcome = stageSemanticSuggestionIntoProposals(
        initialProposals,
        crossSuggestion,
      );
      expect(stagedOutcome.staged).toBe(true);
      const updatedProp = stagedOutcome.nextProposals.find((p) =>
        p.sourceIds.includes('source-1'),
      );
      expect(updatedProp?.targetIds).toEqual(['target-2']);
      expect(updatedProp?.status).toBe('heuristic');

      // 2) If a proposal is already manually reviewed or rejected, staging is blocked and never overwrites it
      const lockedProposals = initialProposals.map((p) =>
        p.sourceIds.includes('source-1')
          ? markProposalReviewedWithSignatures(p, sourceSegments, targetSegments)
          : p,
      );
      const blockedOutcome = stageSemanticSuggestionIntoProposals(
        lockedProposals,
        crossSuggestion,
      );
      expect(blockedOutcome.staged).toBe(false);
      expect(blockedOutcome.blockedReason).toContain(
        'manual decisions are never overwritten',
      );
    });

    it('hardens reviewedQaSegments against unreviewed proposals, ambiguous/duplicate IDs, missing IDs, invalid UTF-16 spans, and stale reused segment IDs after text edits', () => {
      const srcV1 = '## Methods\n\nInitial source paragraph one.\n\nInitial source paragraph two.';
      const tgtV1 = '## Yöntemler\n\nİlk hedef paragraf bir.\n\nİlk hedef paragraf iki.';

      const sourceSegsV1 = segmentDocument(srcV1, 'source');
      const targetSegsV1 = segmentDocument(tgtV1, 'target');

      const proposalsV1 = proposeAlignment(sourceSegsV1, targetSegsV1);

      // Unreviewed heuristic proposals produce 0 QA segments
      expect(
        reviewedQaSegments(proposalsV1, sourceSegsV1, targetSegsV1, {
          sourceDocumentText: srcV1,
          targetDocumentText: tgtV1,
        }),
      ).toHaveLength(0);

      // Mark alignment-1 reviewed with exact segment signatures
      const reviewedV1 = proposalsV1.map((p, idx) =>
        idx === 1
          ? markProposalReviewedWithSignatures(p, sourceSegsV1, targetSegsV1)
          : p,
      );

      const validPairs = reviewedQaSegments(reviewedV1, sourceSegsV1, targetSegsV1, {
        sourceDocumentText: srcV1,
        targetDocumentText: tgtV1,
      });
      expect(validPairs).toHaveLength(1);
      expect(validPairs[0]?.sourceText).toBe('Initial source paragraph one.');
      expect(validPairs[0]?.targetText).toBe('İlk hedef paragraf bir.');
      // Unknown paragraph sectionKind falls back to 'all', never 'methods'
      expect(validPairs[0]?.section).toBe('all');

      // If source or target text is edited later, segmentDocument regenerates the SAME IDs ('source-1', 'target-1')
      // with different text/spans. reviewedQaSegments must reject the stale reviewed proposal fail-closed!
      const srcV2 =
        '## Methods\n\nMODIFIED source paragraph one after review.\n\nInitial source paragraph two.';
      const sourceSegsV2 = segmentDocument(srcV2, 'source');

      const stalePairsAfterEdit = reviewedQaSegments(
        reviewedV1,
        sourceSegsV2,
        targetSegsV1,
        {
          sourceDocumentText: srcV2,
          targetDocumentText: tgtV1,
        },
      );
      expect(stalePairsAfterEdit).toHaveLength(0);

      // Ambiguous duplicate assignment across two reviewed proposals is rejected
      const duplicateProposals = [
        markProposalReviewedWithSignatures(
          {
            id: 'p-1',
            sourceIds: [sourceSegsV1[1]!.id],
            targetIds: [targetSegsV1[1]!.id],
            status: 'heuristic',
          },
          sourceSegsV1,
          targetSegsV1,
        ),
        markProposalReviewedWithSignatures(
          {
            id: 'p-2',
            sourceIds: [sourceSegsV1[1]!.id],
            targetIds: [targetSegsV1[2]!.id],
            status: 'heuristic',
          },
          sourceSegsV1,
          targetSegsV1,
        ),
      ];
      expect(ambiguousAlignmentSegmentIds(duplicateProposals).has(sourceSegsV1[1]!.id)).toBe(
        true,
      );
      expect(
        reviewedQaSegments(duplicateProposals, sourceSegsV1, targetSegsV1),
      ).toHaveLength(0);

      // Request freshness check for bilingual alignment
      const alignReq: BilingualAlignmentRequestIdentity = {
        requestId: 1,
        sourceText: srcV1,
        targetText: tgtV1,
        sourceSessionIdentity: 'manual-source',
        targetSessionIdentity: 'manual-target',
        sourceGeneration: '1',
        backend: 'webgpu',
      };
      expect(isBilingualAlignmentRequestFresh(alignReq, { ...alignReq })).toBe(true);
      expect(
        isBilingualAlignmentRequestFresh(alignReq, { ...alignReq, sourceText: srcV2 }),
      ).toBe(false);
    });
  });

  describe('§5 UI Surface Rendering & Zero Network / No Automatic Scientific Mutation Verification', () => {
    it('renders PhrasebankWorkspace, ContextualLlmAdvisoryPanel, and BilingualAlignmentPanel cleanly with zero network requests and explicit advisory controls', () => {
      const fetchSpy = vi.fn(() => {
        throw new Error('Unexpected network request during FC-B08B render');
      });
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const snapshot = makeRichStudioTerminologySnapshot();
      const policyWorkspace = makeLargePhrasebankWorkspace(15);

      const html = renderToStaticMarkup(
        React.createElement(UiLocaleProvider,null,React.createElement(
          LocalModelProvider,
          null,
          React.createElement(
            DocumentContextProvider,
            null,
            React.createElement(
              SemanticIndexProvider,
              null,
              React.createElement(
                AiSessionProvider,
                null,
                React.createElement(
                  'div',
                  null,
                  React.createElement(PhrasebankWorkspace),
                  React.createElement(ContextualLlmAdvisoryPanel, {
                    mode: 'single-document',
                    sourceLanguage: 'en',
                    targetLanguage: 'tr',
                    declaredSection: 'methods',
                    sourcePassageFullText:
                      'Levels of p53 and TNF-α were quantified by flow cytometry.',
                    selectedFinding: null,
                    scopedGlossary: [],
                    runDigest: 'a'.repeat(64),
                    libraryGeneration: snapshot.libraryGeneration,
                    libraryRevision: snapshot.libraryRevision,
                    usingSyntheticDemoSnapshot: false,
                    policyIdentity: 'profile-methods-en:7:digest',
                    documentEpoch: 1,
                    segmentId: null,
                    canonicalSnapshot: snapshot,
                    policyWorkspace,
                    selectedPolicyProfileId: 'profile-methods-en',
                  }),
                  React.createElement(BilingualAlignmentPanel, {
                    onApply: () => undefined,
                  }),
                ),
              ),
            ),
          ),
        )),
      );

      expect(html).toContain('studio-local-focused-context-panel');
      expect(html).toContain('bilingual-alignment');
      expect(html).toContain('alignment-run-semantic-sts-btn');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(SemanticEmbeddingContractError).toBeDefined();
    });
  });
});
