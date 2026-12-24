import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { TurkishResultsSection } from '@/features/turkish/TurkishResultsPanels';
import { WritingQaFindingsPanel } from '@/features/writing-qa/WritingQaFindingsPanel';
import { ReviewGroupCard } from '@/features/extraction/ReviewGroupCard';
import { ConceptGraphPanel } from '@/features/library/ConceptGraphPanel';
import { createEmptySnapshot, DEFAULT_LEXICAL_METADATA, type LibrarySnapshot } from '@/domain/schema';

import type { TurkishAnalysisResult, TurkishCombinedSpanItem } from '@/domain/turkish-analysis';
import type { QaFinding } from '@/domain/writing-qa';
import type { ReviewGroup } from '@/application/review-groups';

function makeTurkishFixture(): {
  result: TurkishAnalysisResult;
  combinedItem: TurkishCombinedSpanItem;
} {
  const combinedItem: TurkishCombinedSpanItem = {
    spanKey: '0:15',
    start: 0,
    end: 15,
    surface: 'periodontal bağ',
    sectionIndex: 0,
    sentenceId: 0,
    primaryKind: 'exact-registered',
    kindsPresent: ['exact-registered'],
    exactMatchId: 'em-1',
    morphologyHypothesisId: null,
    unknownCandidateId: null,
    occurrenceCountInDoc: 2,
    ambiguous: false,
    protectedByAssertion: false,
    rationale: 'exact match',
  };

  const result: TurkishAnalysisResult = {
    schemaVersion: 1,
    engineVersion: 'turkish-analysis-v1',
    parserVersion: 'parser-v1',
    matcherVersion: 'matcher-v1',
    morphologyPolicyVersion: 'tr-morph-v3',
    discoveryPolicyVersion: 'tr-surface-ngram-v1',
    analyzedAt: '2026-12-24T00:00:00.000Z',
    mode: 'mixed',
    format: 'txt',
    includeMorphologyHypotheses: true,
    includeUnknownDiscovery: true,
    includeEnglishExactInMixed: true,
    libraryRevision: 1,
    selectedExpressionCount: 1,
    excludedExpressionCount: 0,
    inputDigest: 'a'.repeat(64),
    occurrenceBudget: 5000,
    uniqueSpanCount: 3,
    incomplete: false,
    incompleteReason: null,
    coverage: [],
    exactMatches: [
      {
        id: 'em-1',
        start: 0,
        end: 15,
        surface: 'periodontal bağ',
        sectionIndex: 0,
        sentenceId: 0,
        conceptIds: ['c-1'],
        expressionIds: ['e-1'],
        resolvedConceptId: 'c-1',
        languageLabels: ['tr'],
        ambiguous: false,
        protectedByAssertion: false,
        rationale: 'exact',
      },
    ],
    morphologyHypotheses: [
      {
        id: 'mh-1',
        start: 16,
        end: 33,
        surface: 'periodontal bağın',
        sectionIndex: 0,
        sentenceId: 0,
        evidenceKind: 'conservative-suffix-hypothesis',
        advisoryOnly: true,
        policyVersion: 'tr-morph-v3',
        exactRegisteredOverlap: false,
        exactRegisteredExpressionIds: [],
        possibleBaseExpressionIds: ['e-1'],
        possibleBaseConceptIds: ['c-1'],
        analyses: [
          {
            baseExpressionId: 'e-1',
            baseConceptId: 'c-1',
            baseText: 'periodontal bağ',
            inflectedLastToken: 'bağın',
            baseLastToken: 'bağ',
            suffixChain: ['ın'],
            ruleId: 'genitive-in',
            harmonyCheck: 'front-back-verified',
          },
        ],
        ambiguous: false,
        protectedByAssertion: false,
        rationale: 'morph',
      },
    ],
    unknownCandidates: [
      {
        id: 'uk-1',
        start: 34,
        end: 47,
        surface: 'yeni aday terim',
        sectionIndex: 0,
        sentenceId: 0,
        tokenCount: 3,
        surfaceGroupKey: 'yeni aday terim',
        occurrenceCountInDoc: 1,
        containsSymbolOrCodeToken: false,
        heuristicKind: 'bounded-surface-ngram',
        discoveryPolicyVersion: 'tr-surface-ngram-v1',
        rationale: 'unknown',
      },
    ],
    combinedSpans: [combinedItem],
    scopedGlossary: [],
    unsupportedNotices: [],
    limitations: [],
    noAccuracyClaimDisclosure:
      'Sınırlı deterministik Türkçe ek/yüzey buluşsal analizi; tam Türkçe biçimbirim çözümleyici, kök bulucu, POS etiketleyici veya bilimsel doğruluk ölçütü değildir (G4 NOT READY, G5 NOT ESTABLISHED).',
  };

  return { result, combinedItem };
}

function makeQaFinding(): QaFinding {
  return {
    key: 'finding-1',
    kind: 'editorial-preferred-form',
    category: 'editorial',
    severity: 'advisory',
    advisoryOnly: true,
    autoRewriteForbidden: true,
    side: 'single',
    segmentId: null,
    section: 'unknown',
    observedSurface: 'utilise',
    suggestedForm: 'utilize',
    sourceSpan: { start: 0, end: 7, surface: 'utilise' },
    targetSpan: null,
    missingSpanReason: null,
    conceptIds: [],
    expressionIds: [],
    ruleIds: ['rule-1'],
    phraseIds: [],
    protectedOverlap: false,
    rationale: 'Prefer utilize in this profile.',
  };
}

function makeReviewGroup(): ReviewGroup {
  const occ = {
    id: 'occ-1',
    surface: 'TNF-α',
    start: 0,
    end: 5,
    state: 'new-candidate' as const,
    conceptIds: [],
    expressionIds: [],
    resolvedConceptId: null,
  };
  return {
    key: 'group:TNF-α',
    scopeId: 'scope-1',
    familyKind: 'exact',
    normalizedSurface: 'TNF-α',
    displaySurface: 'TNF-α',
    occurrenceCount: 1,
    firstStart: 0,
    firstEnd: 5,
    occurrences: [occ],
    states: ['new-candidate'],
    countsByState: { 'new-candidate': 1 },
    hasMixedState: false,
    hasMixedAssociations: false,
    variants: [{ surface: 'TNF-α', count: 1, firstStart: 0 }],
    subgroups: [
      {
        subgroupKey: 'sg-1',
        surface: 'TNF-α',
        state: 'new-candidate',
        conceptIds: [],
        expressionIds: [],
        occurrences: [occ],
        count: 1,
        firstStart: 0,
        firstEnd: 5,
        rankedCandidate: null,
        rankIndex: null,
      },
    ],
    primaryRankedCandidate: null,
    primaryRankIndex: null,
  };
}

function makeGraphSnapshot(): LibrarySnapshot {
  const now = '2026-12-24T00:00:00.000Z';
  const base = createEmptySnapshot('gen-a11y-1');
  return {
    ...base,
    libraryRevision: 3,
    concepts: [
      {
        id: 'c-active',
        revision: 1,
        lifecycleStatus: 'active',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'Periodontal ligament' }],
        subjectFields: ['Immunology'],
        definitions: [],
        notes: '',
        domainProfileIds: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'c-archived',
        revision: 1,
        lifecycleStatus: 'archived',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'Pericementum' }],
        subjectFields: ['Immunology'],
        definitions: [],
        notes: '',
        domainProfileIds: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    expressions: [
      {
        id: 'e-active',
        conceptId: 'c-active',
        revision: 1,
        text: 'Periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'e-archived',
        conceptId: 'c-archived',
        revision: 1,
        text: 'Pericementum',
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        lifecycleStatus: 'archived',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: now,
        updatedAt: now,
      },
    ],
    relations: [
      {
        id: 'rel-1',
        kind: 'broader',
        fromConceptId: 'c-active',
        toConceptId: 'c-archived',
        evidenceIds: [],
        status: 'archived',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

describe('Accessibility: native button triggers and keyboard SVG controls', () => {
  it('renders localized pagination aria-labels and aria-hidden arrows in TurkishResultsSection (EN & TR)', () => {
    const { result, combinedItem } = makeTurkishFixture();

    const enHtml = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        locale: 'en',
        searchLabel: 'Filter',
        text: 'periodontal bağ periodontal bağın yeni aday terim',
        result,
        selectedItem: combinedItem,
        activeTab: 'combined',
        onSelectTab: () => {},
        surfaceFilter: '',
        onChangeSurfaceFilter: () => {},
        safePage: 1,
        totalPages: 2,
        onChangePage: () => {},
        pageItems: [combinedItem],
        onSelectSpanKey: () => {},
        includeExcerpts: false,
        onToggleIncludeExcerpts: () => {},
        excerptConsent: false,
        onToggleExcerptConsent: () => {},
        exportError: null,
        exportNotice: null,
        onExport: () => {},
      }),
    );

    expect(enHtml).toContain('aria-label="Previous page"');
    expect(enHtml).toContain('aria-label="Next page"');
    expect(enHtml).toContain('<span aria-hidden="true">←</span>');
    expect(enHtml).toContain('<span aria-hidden="true">→</span>');
    expect(enHtml).toContain('aria-pressed="true"');

    const trHtml = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        locale: 'tr',
        searchLabel: 'Filtrele',
        text: 'periodontal bağ periodontal bağın yeni aday terim',
        result,
        selectedItem: null,
        activeTab: 'combined',
        onSelectTab: () => {},
        surfaceFilter: '',
        onChangeSurfaceFilter: () => {},
        safePage: 1,
        totalPages: 2,
        onChangePage: () => {},
        pageItems: [combinedItem],
        onSelectSpanKey: () => {},
        includeExcerpts: false,
        onToggleIncludeExcerpts: () => {},
        excerptConsent: false,
        onToggleExcerptConsent: () => {},
        exportError: null,
        exportNotice: null,
        onExport: () => {},
      }),
    );

    expect(trHtml).toContain('aria-label="Önceki sayfa"');
    expect(trHtml).toContain('aria-label="Sonraki sayfa"');
    expect(trHtml).toContain('aria-pressed="false"');
  });

  it('wraps primary surface text in native buttons with aria-pressed across exact, morphology, and unknown tabs', () => {
    const { result, combinedItem } = makeTurkishFixture();

    for (const [tab, surface, selected] of [
      ['exact', 'periodontal bağ', combinedItem],
      ['morphology', 'periodontal bağın', null],
      ['unknown', 'yeni aday terim', null],
    ] as const) {
      const html = renderToStaticMarkup(
        React.createElement(TurkishResultsSection, {
          locale: 'en',
          searchLabel: 'Filter',
          text: 'periodontal bağ periodontal bağın yeni aday terim',
          result,
          selectedItem: selected,
          activeTab: tab,
          onSelectTab: () => {},
          surfaceFilter: '',
          onChangeSurfaceFilter: () => {},
          safePage: 1,
          totalPages: 1,
          onChangePage: () => {},
          pageItems: [combinedItem],
          onSelectSpanKey: () => {},
          includeExcerpts: false,
          onToggleIncludeExcerpts: () => {},
          excerptConsent: false,
          onToggleExcerptConsent: () => {},
          exportError: null,
          exportNotice: null,
          onExport: () => {},
        }),
      );

      const expectedPressed = selected ? 'true' : 'false';
      expect(html).toContain(
        `<button type="button" class="btn btn-sm btn-subtle mono" aria-pressed="${expectedPressed}">${surface}</button>`,
      );
    }
  });

  it('renders native button with aria-pressed in WritingQaFindingsPanel table rows', () => {
    const finding = makeQaFinding();

    const selectedHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(WritingQaFindingsPanel, {
          categoryFilter: 'all',
          severityFilter: 'all',
          setCategoryFilter: () => {},
          setSeverityFilter: () => {},
          findingsViewMode: 'table',
          setFindingsViewMode: () => {},
          setFindingsPage: () => {},
          groupedPageFindings: [],
          pageFindings: [finding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: finding,
          onSelectFinding: () => {},
        }),
      ),
    );

    expect(selectedHtml).toContain('data-testid="qa-finding-row-editorial-preferred-form"');
    expect(selectedHtml).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono" aria-pressed="true">',
    );

    const unselectedHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(WritingQaFindingsPanel, {
          categoryFilter: 'all',
          severityFilter: 'all',
          setCategoryFilter: () => {},
          setSeverityFilter: () => {},
          findingsViewMode: 'table',
          setFindingsViewMode: () => {},
          setFindingsPage: () => {},
          groupedPageFindings: [],
          pageFindings: [finding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: null,
          onSelectFinding: () => {},
        }),
      ),
    );

    expect(unselectedHtml).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono" aria-pressed="false">',
    );
  });

  it('renders native button without role="button" div or nested controls in WritingQaFindingsPanel grouped view', () => {
    const finding = makeQaFinding();
    const groupedPageFindings = [
      {
        groupId: 'g-1',
        segmentId: finding.segmentId,
        sourceSpan: finding.sourceSpan,
        targetSpan: finding.targetSpan,
        primarySurface: finding.observedSurface,
        highestSeverity: finding.severity,
        hasProtectedOverlap: false,
        hasAmbiguousHomonym: false,
        findings: [finding],
      },
    ];

    const groupedSelectedHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(WritingQaFindingsPanel, {
          categoryFilter: 'all',
          severityFilter: 'all',
          setCategoryFilter: () => {},
          setSeverityFilter: () => {},
          findingsViewMode: 'grouped',
          setFindingsViewMode: () => {},
          setFindingsPage: () => {},
          groupedPageFindings,
          pageFindings: [finding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: finding,
          onSelectFinding: () => {},
        }),
      ),
    );

    expect(groupedSelectedHtml).toContain(
      '<button type="button" class="qa-grouped-finding-btn" aria-pressed="true" data-testid="qa-finding-row-editorial-preferred-form"',
    );
    expect(groupedSelectedHtml).not.toContain('role="button"');

    const groupedUnselectedHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(WritingQaFindingsPanel, {
          categoryFilter: 'all',
          severityFilter: 'all',
          setCategoryFilter: () => {},
          setSeverityFilter: () => {},
          findingsViewMode: 'grouped',
          setFindingsViewMode: () => {},
          setFindingsPage: () => {},
          groupedPageFindings,
          pageFindings: [finding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: null,
          onSelectFinding: () => {},
        }),
      ),
    );

    expect(groupedUnselectedHtml).toContain(
      '<button type="button" class="qa-grouped-finding-btn" aria-pressed="false" data-testid="qa-finding-row-editorial-preferred-form"',
    );
  });

  it('renders ReviewGroupCard title as native button when onSelectGroup is provided and keeps sibling controls unnested', () => {
    const group = makeReviewGroup();

    const selectableHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ReviewGroupCard, {
          group,
          isExpanded: false,
          isFocused: true,
          rankMode: 'frequency',
          rejectedIds: new Set<string>(),
          sessionResolvedMap: new Map<string, string>(),
          selectedOccurrenceId: null,
          actedOccurrenceId: null,
          revealOccurrenceSeq: 0,
          isChecked: false,
          onToggleSelect: () => {},
          onToggleExpand: () => {},
          onSelectGroup: () => {},
          onSubgroupPageAnchorChange: () => {},
          renderOccurrenceRow: () => null,
        }),
      ),
    );

    expect(selectableHtml).toContain(
      '<button type="button" class="review-group-title review-group-title-btn" aria-pressed="true">TNF-α</button>',
    );
    // Sibling checkbox precedes .review-group-main and sibling toggle button follows it (no nested interactive controls)
    const checkboxIdx = selectableHtml.indexOf('data-testid="select-review-group-TNF-α"');
    const mainIdx = selectableHtml.indexOf('class="review-group-main"');
    const titleBtnIdx = selectableHtml.indexOf('class="review-group-title review-group-title-btn"');
    const toggleIdx = selectableHtml.indexOf('data-testid="review-group-toggle"');
    expect(checkboxIdx).toBeGreaterThan(-1);
    expect(mainIdx).toBeGreaterThan(checkboxIdx);
    expect(titleBtnIdx).toBeGreaterThan(mainIdx);
    expect(toggleIdx).toBeGreaterThan(titleBtnIdx);

    const nonSelectableHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ReviewGroupCard, {
          group,
          isExpanded: false,
          isFocused: false,
          rankMode: 'frequency',
          rejectedIds: new Set<string>(),
          sessionResolvedMap: new Map<string, string>(),
          selectedOccurrenceId: null,
          actedOccurrenceId: null,
          revealOccurrenceSeq: 0,
          onToggleExpand: () => {},
          onSubgroupPageAnchorChange: () => {},
          renderOccurrenceRow: () => null,
        }),
      ),
    );

    expect(nonSelectableHtml).toContain('<strong class="review-group-title">TNF-α</strong>');
    expect(nonSelectableHtml).not.toContain('review-group-title-btn');
  });

  it('renders accessible SVG graph name, keyboard-operable nodes, and WCAG AA contrast colors in ConceptGraphPanel', () => {
    const snapshot = makeGraphSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptGraphPanel, {
          snapshot,
          selectedConceptId: 'c-active',
          onSelectConcept: () => {},
          onPropose: async () => {},
          aiProposedRelations: [
            {
              proposalId: 'prop-1',
              fromConceptId: 'c-active',
              toConceptId: 'c-archived',
              relationKind: 'broader',
              rationale: 'Synthetic relation',
            },
          ],
        }),
      ),
    );

    expect(html).toContain('data-testid="concept-graph-svg"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Scientific Concept Graph"');
    expect(html).toContain('<title>Scientific Concept Graph</title>');

    expect(html).toContain('class="concept-graph-node"');
    expect(html).toContain('data-testid="graph-node-c-active"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="Periodontal ligament"');

    // WCAG AA contrast upgrades: #b45309 replaces #d97706, #64748b replaces #94a3b8
    expect(html).toContain('#b45309');
    expect(html).not.toContain('#d97706');
    expect(html).not.toContain('#94a3b8');
  });
});
