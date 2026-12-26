import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  isInteractiveTarget,
  SelectableTableRow,
  SelectableTableRowButton,
} from '@/components/SelectableTableRow';
import { InteractiveCardHeader } from '@/components/InteractiveCardHeader';
import { TurkishResultsSection } from '@/features/turkish/TurkishResultsPanels';
import { WritingQaFindingsPanel } from '@/features/writing-qa/WritingQaFindingsPanel';
import { ReviewGroupCard } from '@/features/extraction/ReviewGroupCard';
import { ConceptGraphPanel } from '@/features/library/ConceptGraphPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import {
  TURKISH_ANALYSIS_ENGINE_VERSION,
  TURKISH_ANALYSIS_SCHEMA_VERSION,
  TURKISH_DISCOVERY_POLICY_VERSION,
  type TurkishAnalysisResult,
  type TurkishCombinedSpanItem,
  type TurkishExactMatch,
} from '@/domain/turkish-analysis';
import type { QaFinding } from '@/domain/writing-qa';
import type { QaPassageFindingGroup } from '@/application/writing-qa-grouping';
import type { ReviewGroup } from '@/application/review-groups';
import { createEmptySnapshot, DEFAULT_LEXICAL_METADATA, type LibrarySnapshot } from '@/domain/schema';

describe('SelectableTableRow and SelectableTableRowButton', () => {
  it('renders row-selected, forwards data-testid, and enforces native button with aria-pressed', () => {
    const onSelect = vi.fn();
    const html = renderToStaticMarkup(
      React.createElement(
        'table',
        null,
        React.createElement(
          'tbody',
          null,
          React.createElement(
            SelectableTableRow,
            {
              selected: true,
              onSelect,
              'data-testid': 'sample-row-1',
              className: 'custom-row',
            },
            React.createElement(
              'td',
              null,
              React.createElement(
                SelectableTableRowButton,
                { selected: true, onSelect },
                'Primary Trigger',
              ),
            ),
          ),
          React.createElement(
            SelectableTableRow,
            {
              selected: false,
              onSelect,
              'data-testid': 'sample-row-2',
            },
            React.createElement(
              'td',
              null,
              React.createElement(
                SelectableTableRowButton,
                { selected: false, onSelect },
                'Secondary Trigger',
              ),
            ),
          ),
        ),
      ),
    );

    expect(html).toContain('data-testid="sample-row-1"');
    expect(html).toContain('class="row-selected custom-row"');
    expect(html).toContain('style="cursor:pointer"');
    expect(html).toContain(
      '<button type="button" aria-pressed="true" class="btn btn-sm btn-subtle">Primary Trigger</button>',
    );
    expect(html).toContain('data-testid="sample-row-2"');
    expect(html).toContain(
      '<button type="button" aria-pressed="false" class="btn btn-sm btn-subtle">Secondary Trigger</button>',
    );
  });

  it('ignores pointer clicks on nested interactive elements and fires on non-interactive cells', () => {
    const onSelect = vi.fn();
    const element = SelectableTableRow({
      selected: false,
      onSelect,
      children: React.createElement('td', null, 'Cell'),
    }) as React.ReactElement<{ onClick?: (event: unknown) => void }>;

    const rowElement = {};
    const nestedButtonTarget = {
      closest: (selector: string) => (selector.includes('button') ? { tagName: 'BUTTON' } : null),
    };
    const plainCellTarget = {
      closest: () => null,
    };

    expect(
      isInteractiveTarget(nestedButtonTarget as unknown as EventTarget, rowElement as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveTarget(plainCellTarget as unknown as EventTarget, rowElement as EventTarget),
    ).toBe(false);
    expect(isInteractiveTarget(null, rowElement as EventTarget)).toBe(false);

    element.props.onClick?.({ target: nestedButtonTarget, currentTarget: rowElement });
    expect(onSelect).not.toHaveBeenCalled();

    element.props.onClick?.({ target: plainCellTarget, currentTarget: rowElement });
    expect(onSelect).toHaveBeenCalledTimes(1);

    const textNodeInsideButton = {
      parentElement: {
        closest: (selector: string) => (selector.includes('button') ? { tagName: 'BUTTON' } : null),
      },
    };
    const roleCheckboxTarget = {
      closest: (selector: string) =>
        selector.includes('[role="checkbox"]') ? { tagName: 'SPAN' } : null,
    };
    expect(
      isInteractiveTarget(textNodeInsideButton as unknown as EventTarget, rowElement as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveTarget(roleCheckboxTarget as unknown as EventTarget, rowElement as EventTarget),
    ).toBe(true);
  });

  it('calls stopPropagation and invokes onSelect once on SelectableTableRowButton without duplicate activation', () => {
    const onSelect = vi.fn();
    const stopPropagation = vi.fn();
    const buttonElement = SelectableTableRowButton({
      selected: false,
      onSelect,
      children: 'Row Trigger',
    }) as React.ReactElement<{
      onClick?: (event: { stopPropagation: () => void }) => void;
      onKeyDown?: unknown;
    }>;

    expect(buttonElement.props.onKeyDown).toBeUndefined();
    buttonElement.props.onClick?.({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('InteractiveCardHeader', () => {
  it('renders a native button with aria-pressed when onSelect is provided and a div when omitted', () => {
    const onSelect = vi.fn();
    const selectedHtml = renderToStaticMarkup(
      React.createElement(
        InteractiveCardHeader,
        {
          selected: true,
          onSelect,
          className: 'review-group-main',
          'data-testid': 'card-header-btn',
        },
        React.createElement('strong', null, 'Card Title'),
      ),
    );
    expect(selectedHtml).toContain('<button');
    expect(selectedHtml).toContain('type="button"');
    expect(selectedHtml).toContain('aria-pressed="true"');
    expect(selectedHtml).toContain('class="interactive-card-header-btn review-group-main"');
    expect(selectedHtml).toContain('data-testid="card-header-btn"');

    const staticHtml = renderToStaticMarkup(
      React.createElement(
        InteractiveCardHeader,
        {
          selected: false,
          className: 'review-group-main',
          'data-testid': 'card-header-static',
        },
        React.createElement('strong', null, 'Static Title'),
      ),
    );
    expect(staticHtml).toContain('<div');
    expect(staticHtml).not.toContain('<button');
    expect(staticHtml).not.toContain('aria-pressed');
  });

  it('invokes onSelect once on click without duplicate firing', () => {
    const onSelect = vi.fn();
    const element = InteractiveCardHeader({
      selected: false,
      onSelect,
      children: React.createElement('span', null, 'Group'),
    }) as React.ReactElement<{ onClick?: () => void }>;
    element.props.onClick?.();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('TurkishResultsPanels accessibility', () => {
  const exactMatch: TurkishExactMatch = {
    id: 'ex-1',
    surface: 'periodontitis',
    start: 0,
    end: 13,
    sectionIndex: 0,
    sentenceId: 0,
    conceptIds: ['c-1'],
    expressionIds: ['e-1'],
    resolvedConceptId: 'c-1',
    languageLabels: ['EN'],
    ambiguous: false,
    protectedByAssertion: false,
    rationale: 'exact',
  };

  const combinedItem: TurkishCombinedSpanItem = {
    spanKey: '0:13',
    start: 0,
    end: 13,
    surface: 'periodontitis',
    sectionIndex: 0,
    sentenceId: 0,
    occurrenceCountInDoc: 2,
    primaryKind: 'exact-registered',
    kindsPresent: ['exact-registered'],
    exactMatchId: 'ex-1',
    morphologyHypothesisId: null,
    unknownCandidateId: null,
    ambiguous: false,
    protectedByAssertion: false,
    rationale: 'Exact match',
  };

  const sampleResult: TurkishAnalysisResult = {
    schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
    engineVersion: TURKISH_ANALYSIS_ENGINE_VERSION,
    parserVersion: 'tr-parser-v1',
    matcherVersion: 'tr-matcher-v1',
    morphologyPolicyVersion: 'tr-morph-v3',
    discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
    analyzedAt: '2026-01-01T00:00:00.000Z',
    mode: 'tr',
    format: 'txt',
    includeMorphologyHypotheses: true,
    includeUnknownDiscovery: true,
    includeEnglishExactInMixed: false,
    libraryRevision: 1,
    selectedExpressionCount: 1,
    excludedExpressionCount: 0,
    inputDigest: '0'.repeat(64),
    occurrenceBudget: 100,
    uniqueSpanCount: 3,
    incomplete: false,
    incompleteReason: null,
    exactMatches: [exactMatch],
    morphologyHypotheses: [
      {
        id: 'm-1',
        surface: 'implantlardan',
        start: 0,
        end: 13,
        sectionIndex: 0,
        sentenceId: 0,
        evidenceKind: 'conservative-suffix-hypothesis',
        advisoryOnly: true,
        policyVersion: 'tr-morph-v3',
        exactRegisteredOverlap: false,
        exactRegisteredExpressionIds: [],
        possibleBaseExpressionIds: ['e-2'],
        possibleBaseConceptIds: ['c-2'],
        ambiguous: false,
        protectedByAssertion: false,
        analyses: [
          {
            baseExpressionId: 'e-2',
            baseConceptId: 'c-2',
            baseText: 'implant',
            inflectedLastToken: 'implantlardan',
            baseLastToken: 'implant',
            suffixChain: ['lar', 'dan'],
            ruleId: 'plural-abl',
            harmonyCheck: 'front-back-verified',
          },
        ],
        rationale: 'morph',
      },
    ],
    unknownCandidates: [
      {
        id: 'u-1',
        surface: 'periimplantit',
        start: 0,
        end: 13,
        sectionIndex: 0,
        sentenceId: 0,
        tokenCount: 1,
        surfaceGroupKey: 'periimplantit',
        occurrenceCountInDoc: 1,
        containsSymbolOrCodeToken: false,
        heuristicKind: 'bounded-surface-ngram',
        discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
        rationale: 'unknown',
      },
    ],
    combinedSpans: [combinedItem],
    scopedGlossary: [],
    coverage: [],
    unsupportedNotices: [],
    limitations: [],
    noAccuracyClaimDisclosure: 'Advisory only.',
  };

  const baseProps = {
    searchLabel: 'Filter',
    text: 'periodontitis sample',
    result: sampleResult,
    selectedItem: combinedItem,
    onSelectTab: () => {},
    surfaceFilter: '',
    onChangeSurfaceFilter: () => {},
    safePage: 2,
    totalPages: 3,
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
  };

  it('exposes localized EN and TR aria-labels on pagination buttons with aria-hidden arrows', () => {
    const enHtml = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'en',
        activeTab: 'combined',
      }),
    );
    expect(enHtml).toContain('aria-label="Previous page"');
    expect(enHtml).toContain('aria-label="Next page"');
    expect(enHtml).toContain('<span aria-hidden="true">←</span>');
    expect(enHtml).toContain('<span aria-hidden="true">→</span>');

    const trHtml = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'tr',
        activeTab: 'combined',
      }),
    );
    expect(trHtml).toContain('aria-label="Önceki sayfa"');
    expect(trHtml).toContain('aria-label="Sonraki sayfa"');
  });

  it('renders SelectableTableRow with native aria-pressed button triggers across all four result tabs', () => {
    for (const activeTab of ['combined', 'exact', 'morphology', 'unknown'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(TurkishResultsSection, {
          ...baseProps,
          locale: 'en',
          activeTab,
        }),
      );
      expect(html, `tab ${activeTab}`).toContain('class="row-selected"');
      expect(html, `tab ${activeTab}`).toContain('aria-pressed="true"');
    }
  });
});

describe('WritingQaFindingsPanel accessibility', () => {
  const sampleFinding: QaFinding = {
    key: 'f-1',
    kind: 'nonpreferred-variant-use',
    category: 'terminology',
    severity: 'advisory',
    advisoryOnly: true,
    autoRewriteForbidden: true,
    side: 'single',
    segmentId: null,
    section: 'unknown',
    sourceSpan: { start: 0, end: 12, surface: 'pericementum' },
    targetSpan: null,
    missingSpanReason: null,
    observedSurface: 'pericementum',
    conceptIds: ['c-1'],
    expressionIds: ['e-1'],
    ruleIds: [],
    phraseIds: [],
    protectedOverlap: false,
    suggestedForm: 'periodontal ligament',
    rationale: 'Use preferred form',
  };

  const sampleGroup: QaPassageFindingGroup = {
    groupId: 'g-1',
    segmentId: null,
    primarySurface: 'pericementum',
    highestSeverity: 'advisory',
    findings: [sampleFinding],
    hasProtectedOverlap: false,
    hasAmbiguousHomonym: false,
    sourceSpan: { start: 0, end: 12, surface: 'pericementum' },
    targetSpan: null,
  };

  it('uses InteractiveCardHeader in grouped view and SelectableTableRow in table view while preserving data-testid', () => {
    const groupedHtml = renderToStaticMarkup(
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
          groupedPageFindings: [sampleGroup],
          pageFindings: [sampleFinding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: sampleFinding,
          onSelectFinding: () => {},
        }),
      ),
    );
    expect(groupedHtml).toContain(
      '<button data-testid="qa-finding-row-nonpreferred-variant-use" type="button" aria-pressed="true" class="interactive-card-header-btn"',
    );
    expect(groupedHtml).not.toContain('role="button"');
    for (const [, body] of groupedHtml.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
      expect(body).not.toMatch(/<div[\s>]/);
    }

    const tableHtml = renderToStaticMarkup(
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
          groupedPageFindings: [sampleGroup],
          pageFindings: [sampleFinding],
          filteredFindingCount: 1,
          safePage: 1,
          totalPages: 1,
          selectedFinding: sampleFinding,
          onSelectFinding: () => {},
        }),
      ),
    );
    expect(tableHtml).toContain('data-testid="qa-finding-row-nonpreferred-variant-use"');
    expect(tableHtml).toContain('class="row-selected"');
    expect(tableHtml).toContain(
      '<button type="button" aria-pressed="true" class="selectable-row-trigger-plain">',
    );
    for (const [, body] of tableHtml.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
      expect(body).not.toMatch(/<div[\s>]/);
    }
  });
});

describe('ReviewGroupCard accessibility', () => {
  it('uses InteractiveCardHeader as a native button sibling to the checkbox and expand toggle', () => {
    const group: ReviewGroup = {
      key: 'grp-1',
      scopeId: 'scope-1',
      familyKind: 'exact',
      normalizedSurface: 'alveolar bone',
      displaySurface: 'alveolar bone',
      firstStart: 0,
      firstEnd: 13,
      occurrenceCount: 2,
      occurrences: [
        {
          id: 'occ-1',
          surface: 'alveolar bone',
          start: 0,
          end: 13,
          state: 'new-candidate',
          conceptIds: [],
          expressionIds: [],
          resolvedConceptId: null,
        },
      ],
      states: ['new-candidate'],
      countsByState: { 'new-candidate': 2 },
      hasMixedState: false,
      hasMixedAssociations: false,
      variants: [{ surface: 'alveolar bone', count: 2, firstStart: 0 }],
      subgroups: [],
      primaryRankedCandidate: null,
      primaryRankIndex: null,
    };

    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ReviewGroupCard, {
          group,
          isExpanded: false,
          onToggleExpand: () => {},
          isChecked: false,
          onToggleSelect: () => {},
          isFocused: true,
          onSelectGroup: () => {},
          rankMode: 'source-order',
          selectedOccurrenceId: null,
          actedOccurrenceId: null,
          revealOccurrenceSeq: 0,
          onSubgroupPageAnchorChange: () => {},
          rejectedIds: new Set<string>(),
          sessionResolvedMap: new Map<string, string>(),
          renderOccurrenceRow: () => null,
        }),
      ),
    );

    expect(html).toContain('data-testid="select-review-group-alveolar bone"');
    expect(html).toContain(
      '<button type="button" aria-pressed="true" class="interactive-card-header-btn review-group-main">',
    );
    expect(html).toContain('data-testid="review-group-toggle"');
    for (const [, body] of html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
      expect(body).not.toMatch(/<div[\s>]/);
    }
  });
});

describe('ConceptGraphPanel accessibility and contrast', () => {
  const snapshot: LibrarySnapshot = {
    ...createEmptySnapshot('gen-1'),
    libraryRevision: 1,
    concepts: [
      {
        id: 'concept-alpha',
        revision: 1,
        lifecycleStatus: 'active',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'Periodontal Ligament' }],
        definitions: [],
        domainProfileIds: [],
        subjectFields: ['Periodontology'],
        notes: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'concept-beta',
        revision: 1,
        lifecycleStatus: 'active',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'Alveolar Bone' }],
        definitions: [],
        domainProfileIds: [],
        subjectFields: ['Periodontology'],
        notes: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    expressions: [
      {
        id: 'expr-alpha',
        revision: 1,
        conceptId: 'concept-alpha',
        text: 'Periodontal Ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'expr-beta',
        revision: 1,
        conceptId: 'concept-beta',
        text: 'Alveolar Bone',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    assertions: [
      {
        id: 'assert-alpha',
        expressionId: 'expr-alpha',
        field: 'text',
        value: 'Periodontal Ligament',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: '2026-01-01T00:00:00.000Z',
        status: 'active',
        revokedAt: null,
        revocationReason: null,
      },
    ],
    relations: [
      {
        id: 'rel-1',
        kind: 'broader',
        fromConceptId: 'concept-alpha',
        toConceptId: 'concept-beta',
        evidenceIds: [],
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  };

  it('names the SVG, renders a synchronized HTML node list with lifecycle and relation counts, and uses AA contrast colors', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptGraphPanel, {
          snapshot,
          selectedConceptId: 'concept-alpha',
          onSelectConcept: () => {},
          onPropose: async () => {},
          aiProposedRelations: [
            {
              proposalId: 'ai-1',
              fromConceptId: 'concept-beta',
              toConceptId: 'concept-alpha',
              relationKind: 'related',
              rationale: 'Related anatomical structures',
            },
          ],
        }),
      ),
    );

    expect(html).toContain('data-testid="concept-graph-svg"');
    expect(html).toContain('role="img"');
    expect(html).toContain(
      'aria-label="Scientific concept graph showing 2 concepts and 2 relations"',
    );
    expect(html).toContain('<title>Scientific concept graph (2 concepts, 2 relations)</title>');

    expect(html).toContain('data-testid="concept-graph-node-list"');
    expect(html).toContain('data-testid="graph-node-list-item-concept-alpha" aria-pressed="true"');
    expect(html).toContain('data-testid="graph-node-list-item-concept-beta" aria-pressed="false"');
    expect(html).toContain('Active');
    expect(html).toContain('2 relations');
    expect(html).toContain('Protected User-Confirmed Concept');

    expect(html).toContain('#b45309');
    expect(html).not.toContain('#d97706');
    expect(html).not.toContain('#94a3b8');
  });
});
