import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/library',
}));

import {
  LangText,
  normalizeBcp47Tag,
  resolveContentLang,
} from '@/components/LangText';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { GlobalSearchProvider } from '@/features/global-search/GlobalSearchProvider';
import { ConceptRegister } from '@/features/library/ConceptRegister';
import { ExpressionList } from '@/features/library/ExpressionList';
import { PhrasebankRegisterView } from '@/features/phrasebank/views/PhrasebankRegisterView';
import { TurkishResultsSection } from '@/features/turkish/TurkishResultsPanels';
import { TurkishWorkspace } from '@/features/turkish/TurkishWorkspace';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import {
  buildSyntheticTurkishCanonicalSnapshot,
  SYNTHETIC_TURKISH_MARKDOWN_FIXTURE,
} from '@/domain/synthetic-turkish-fixtures';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';
import type { PhraseSearchEntry } from '@/application/phrasebank-discovery';
import {
  conceptFixture,
  expressionFixture,
  snapshotFixture,
} from '../fixtures/canonical-v2';

function renderWithLocale(locale: UiLocale, node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(UiLocaleProvider, { initialLocale: locale, children: node }),
  );
}

describe('BCP-47 normalizer and resolveContentLang', () => {
  it('normalizes LanguageTag, LanguageUse, QaLanguage, and raw strings', () => {
    expect(normalizeBcp47Tag('en')).toBe('en');
    expect(normalizeBcp47Tag('en-US')).toBe('en-US');
    expect(normalizeBcp47Tag('en-GB')).toBe('en-GB');
    expect(normalizeBcp47Tag('tr')).toBe('tr');
    expect(normalizeBcp47Tag('  EN-us  ')).toBe('en-US');
    expect(normalizeBcp47Tag('EN-gb')).toBe('en-GB');
    expect(normalizeBcp47Tag('TR')).toBe('tr');
    expect(normalizeBcp47Tag({ kind: 'language', tag: 'en' })).toBe('en');
    expect(normalizeBcp47Tag({ kind: 'language', tag: 'en-US' })).toBe('en-US');
    expect(normalizeBcp47Tag({ kind: 'language', tag: 'en-GB' })).toBe('en-GB');
    expect(normalizeBcp47Tag({ kind: 'language', tag: 'tr' })).toBe('tr');

    expect(normalizeBcp47Tag({ kind: 'shared' })).toBeUndefined();
    expect(normalizeBcp47Tag({ kind: 'undetermined' })).toBeUndefined();
    expect(normalizeBcp47Tag('shared')).toBeUndefined();
    expect(normalizeBcp47Tag('undetermined')).toBeUndefined();
    expect(normalizeBcp47Tag('')).toBeUndefined();
    expect(normalizeBcp47Tag('   ')).toBeUndefined();
    expect(normalizeBcp47Tag('mixed')).toBeUndefined();
    expect(normalizeBcp47Tag(null)).toBeUndefined();
    expect(normalizeBcp47Tag(undefined)).toBeUndefined();
  });

  it('omits matching primary subtag and preserves regional English tags under Turkish UI locale', () => {
    // Active UI locale: en
    expect(resolveContentLang('en', 'en')).toBeUndefined();
    expect(resolveContentLang('en-US', 'en')).toBeUndefined();
    expect(resolveContentLang('en-GB', 'en')).toBeUndefined();
    expect(resolveContentLang({ kind: 'language', tag: 'en-US' }, 'en')).toBeUndefined();
    expect(resolveContentLang('tr', 'en')).toBe('tr');
    expect(resolveContentLang({ kind: 'language', tag: 'tr' }, 'en')).toBe('tr');
    expect(resolveContentLang('shared', 'en')).toBeUndefined();
    expect(resolveContentLang({ kind: 'shared' }, 'en')).toBeUndefined();
    expect(resolveContentLang('undetermined', 'en')).toBeUndefined();
    expect(resolveContentLang({ kind: 'undetermined' }, 'en')).toBeUndefined();

    // Active UI locale: tr
    expect(resolveContentLang('en', 'tr')).toBe('en');
    expect(resolveContentLang('en-US', 'tr')).toBe('en-US');
    expect(resolveContentLang('en-GB', 'tr')).toBe('en-GB');
    expect(resolveContentLang({ kind: 'language', tag: 'en-GB' }, 'tr')).toBe('en-GB');
    expect(resolveContentLang('tr', 'tr')).toBeUndefined();
    expect(resolveContentLang({ kind: 'language', tag: 'tr' }, 'tr')).toBeUndefined();
    expect(resolveContentLang('shared', 'tr')).toBeUndefined();
    expect(resolveContentLang({ kind: 'shared' }, 'tr')).toBeUndefined();
    expect(resolveContentLang('undetermined', 'tr')).toBeUndefined();
    expect(resolveContentLang({ kind: 'undetermined' }, 'tr')).toBeUndefined();
    expect(resolveContentLang('mixed', 'en')).toBeUndefined();
    expect(resolveContentLang('mixed', 'tr')).toBeUndefined();

    // Decoupled activeLocale handling (regional strings, null/undefined/blank)
    expect(resolveContentLang('en-GB', 'en-US')).toBeUndefined();
    expect(resolveContentLang('tr', 'en-US')).toBe('tr');
    expect(resolveContentLang('tr', null)).toBe('tr');
    expect(resolveContentLang('en-GB', undefined)).toBe('en-GB');
    expect(resolveContentLang('tr', '   ')).toBe('tr');
  });
});

describe('LangText polymorphic component', () => {
  it('defaults to span and forwards standard HTML attributes', () => {
    const htmlEn = renderWithLocale(
      'en',
      React.createElement(
        LangText,
        {
          language: 'tr',
          className: 'term-chip',
          style: { fontWeight: 700 },
          'data-testid': 'lang-span',
        },
        'ozmotik basınç',
      ),
    );
    expect(htmlEn).toBe(
      '<span class="term-chip" style="font-weight:700" data-testid="lang-span" lang="tr">ozmotik basınç</span>',
    );

    const htmlTr = renderWithLocale(
      'tr',
      React.createElement(
        LangText,
        {
          language: 'tr',
          className: 'term-chip',
          'data-testid': 'lang-span',
        },
        'ozmotik basınç',
      ),
    );
    expect(htmlTr).toBe('<span class="term-chip" data-testid="lang-span">ozmotik basınç</span>');
  });

  it('supports semantic elements strong, div, p, and button', () => {
    const strongHtml = renderWithLocale(
      'tr',
      React.createElement(LangText, { as: 'strong', language: 'en-GB' }, 'haemoglobin'),
    );
    expect(strongHtml).toBe('<strong lang="en-GB">haemoglobin</strong>');

    const divHtml = renderWithLocale(
      'tr',
      React.createElement(LangText, { as: 'div', language: 'en-US', className: 'box' }, 'hemoglobin'),
    );
    expect(divHtml).toBe('<div class="box" lang="en-US">hemoglobin</div>');

    const pHtml = renderWithLocale(
      'en',
      React.createElement(LangText, { as: 'p', language: { kind: 'shared' } }, 'p53'),
    );
    expect(pHtml).toBe('<p>p53</p>');

    const btnHtml = renderWithLocale(
      'en',
      React.createElement(
        LangText<'button'>,
        { as: 'button', type: 'button', language: { kind: 'language', tag: 'tr' }, 'aria-pressed': true },
        'hücre zarı',
      ),
    );
    expect(btnHtml).toBe('<button type="button" aria-pressed="true" lang="tr">hücre zarı</button>');
  });
});

describe('Bilingual workspaces emit WCAG 3.1.2 lang attributes via LangText', () => {
  it('ConceptRegister and ExpressionList tag representative and expression terms under en and tr UI locales', () => {
    const cTr = conceptFixture('c-tr');
    const cEnGb = conceptFixture('c-engb');
    const cShared = conceptFixture('c-shared');
    const cUnd = conceptFixture('c-und');

    const eTr = expressionFixture('e-tr', 'c-tr', 'hücre duvarı', {
      language: { kind: 'language', tag: 'tr' },
    });
    const eEnGb = expressionFixture('e-engb', 'c-engb', 'haemolysis', {
      language: { kind: 'language', tag: 'en-GB' },
    });
    const eShared = expressionFixture('e-shared', 'c-shared', 'ATP', {
      language: { kind: 'shared' },
    });
    const eUnd = expressionFixture('e-und', 'c-und', 'X-42', {
      language: { kind: 'undetermined' },
    });
    const expressions = [eTr, eEnGb, eShared, eUnd];
    const snapshot = snapshotFixture({
      concepts: [cTr, cEnGb, cShared, cUnd],
      expressions,
    });

    const regEn = renderWithLocale(
      'en',
      React.createElement(ConceptRegister, {
        snapshot,
        matchedExpressions: expressions,
        selectedConceptId: null,
        onSelectConcept: () => {},
      }),
    );
    expect(regEn).toContain('lang="tr">hücre duvarı</button>');
    expect(regEn).toContain('>haemolysis</button>');
    expect(regEn).not.toContain('lang="en-GB">haemolysis</button>');
    expect(regEn).toContain('>ATP</button>');
    expect(regEn).not.toContain('lang="shared"');
    expect(regEn).not.toContain('lang="undetermined"');

    const regTr = renderWithLocale(
      'tr',
      React.createElement(ConceptRegister, {
        snapshot,
        matchedExpressions: expressions,
        selectedConceptId: null,
        onSelectConcept: () => {},
      }),
    );
    expect(regTr).not.toContain('lang="tr">hücre duvarı</button>');
    expect(regTr).toContain('lang="en-GB">haemolysis</button>');
    expect(regTr).not.toContain('lang="shared"');
    expect(regTr).not.toContain('lang="undetermined"');

    for (const viewMode of ['expressions', 'concepts'] as const) {
      const listEn = renderWithLocale(
        'en',
        React.createElement(ExpressionList, {
          viewMode,
          snapshot,
          filteredExpressions: expressions,
          selectedConceptId: null,
          disabled: false,
          onSelectConcept: () => {},
          onAddExpression: () => {},
          onEditConceptMetadata: () => {},
          onEditExpression: () => {},
          onEditLexicalMetadata: () => {},
          onAssertExpression: () => {},
        }),
      );
      expect(listEn).toContain('lang="tr">hücre duvarı</div>');
      expect(listEn).not.toContain('lang="en-GB">haemolysis</div>');
      expect(listEn).not.toContain('lang="shared"');

      const listTr = renderWithLocale(
        'tr',
        React.createElement(ExpressionList, {
          viewMode,
          snapshot,
          filteredExpressions: expressions,
          selectedConceptId: null,
          disabled: false,
          onSelectConcept: () => {},
          onAddExpression: () => {},
          onEditConceptMetadata: () => {},
          onEditExpression: () => {},
          onEditLexicalMetadata: () => {},
          onAssertExpression: () => {},
        }),
      );
      expect(listTr).toContain('lang="en-GB">haemolysis</div>');
      expect(listTr).not.toContain('lang="tr">hücre duvarı</div>');
      expect(listTr).not.toContain('lang="shared"');
    }
  });

  it('PhrasebankRegisterView tags variant text with LangText under en and tr UI locales', () => {
    const entry: PhraseSearchEntry = {
      phrase: {
        id: 'pb-1',
        revision: 1,
        kind: 'phrase',
        rhetoricalFunction: 'results-finding',
        section: 'results',
        register: 'formal-academic',
        grammaticalPattern: '',
        usageRestrictions: '',
        equivalenceKind: 'functional-equivalent',
        equivalenceNote: '',
        relatedCanonicalConceptIds: [],
        archived: false,
        sourceMarker: 'synthetic-sample',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      variants: [
        {
          id: 'v-tr',
          phraseId: 'pb-1',
          revision: 1,
          text: 'Bulgular anlamlı bir artış göstermiştir.',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'v-en',
          phraseId: 'pb-1',
          revision: 1,
          text: 'The findings demonstrated a significant increase.',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'v-shared',
          phraseId: 'pb-1',
          revision: 1,
          text: 'p < 0.05',
          language: { kind: 'shared' },
          role: 'alternative',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      primaryText: 'Bulgular anlamlı bir artış göstermiştir.',
    };

    const makeProps = (locale: UiLocale) => ({
      t: (key: Parameters<typeof translate>[1]) => translate(locale, key),
      hasAnyPhrases: true,
      pageItems: [entry],
      inspectedPhraseId: null,
      addVariantTargetId: null,
      extraVariantText: '',
      extraVariantLang: 'en',
      extraVariantRole: 'alternative' as const,
      safePageIndex: 0,
      totalPages: 1,
      totalMatchedItems: 1,
      pageSize: 20,
      onInspectPhrase: () => {},
      onToggleAddVariantTarget: () => {},
      onProposeArchivePhrase: () => {},
      onExtraVariantTextChange: () => {},
      onExtraVariantLangChange: () => {},
      onExtraVariantRoleChange: () => {},
      onAddVariantSubmit: () => {},
      onCloseAddVariant: () => {},
      onPrevPage: () => {},
      onNextPage: () => {},
    });

    const htmlEn = renderWithLocale(
      'en',
      React.createElement(PhrasebankRegisterView, makeProps('en')),
    );
    expect(htmlEn).toContain('<strong lang="tr">Bulgular anlamlı bir artış göstermiştir.</strong>');
    expect(htmlEn).toContain('<strong>The findings demonstrated a significant increase.</strong>');
    expect(htmlEn).toContain('<strong>p &lt; 0.05</strong>');

    const htmlTr = renderWithLocale(
      'tr',
      React.createElement(PhrasebankRegisterView, makeProps('tr')),
    );
    expect(htmlTr).toContain('<strong>Bulgular anlamlı bir artış göstermiştir.</strong>');
    expect(htmlTr).toContain(
      '<strong lang="en-US">The findings demonstrated a significant increase.</strong>',
    );
    expect(htmlTr).toContain('<strong>p &lt; 0.05</strong>');
  });

  it('GlobalSearchDialog tags item.title with LangText for bilingual lexicon results and omits lang on mixed/shared concepts', () => {
    const c1 = conceptFixture('c-gs-tr');
    const c2 = conceptFixture('c-gs-en');
    const c3 = conceptFixture('c-gs-shared');
    const c4 = conceptFixture('c-gs-mixed');
    const e1 = expressionFixture('e-gs-tr', 'c-gs-tr', 'beta ozmotik stres', {
      language: { kind: 'language', tag: 'tr' },
    });
    const e2 = expressionFixture('e-gs-en', 'c-gs-en', 'beta osmotic stress', {
      language: { kind: 'language', tag: 'en-US' },
    });
    const e3 = expressionFixture('e-gs-shared', 'c-gs-shared', 'beta-NaCl', {
      language: { kind: 'shared' },
    });
    const e4En = expressionFixture('e-gs-mix-en', 'c-gs-mixed', 'beta-cytokine', {
      language: { kind: 'language', tag: 'en' },
    });
    const e4Tr = expressionFixture('e-gs-mix-tr', 'c-gs-mixed', 'beta-sitokin', {
      language: { kind: 'language', tag: 'tr' },
    });
    const snapshot = snapshotFixture({
      concepts: [c1, c2, c3, c4],
      expressions: [e1, e2, e3, e4En, e4Tr],
    });
    const sources = {
      librarySnapshot: snapshot,
      phrasebankRecord: null,
      activeRun: null,
      discoverGroups: [],
      discoverEpoch: 0,
      sharedSource: null,
      sharedTarget: null,
    };

    const renderSearch = (locale: UiLocale) =>
      renderWithLocale(
        locale,
        React.createElement(LocalModelProvider, {
          loopbackHostEnabled: false,
          children: React.createElement(
            DocumentContextProvider,
            null,
            React.createElement(GlobalSearchProvider, {
              initialOpen: true,
              initialQuery: 'beta',
              sourcesOverride: sources,
            }),
          ),
        }),
      );

    const htmlEn = renderSearch('en');
    expect(htmlEn).toContain('<span class="global-search-option-title" lang="tr">beta ozmotik stres</span>');
    expect(htmlEn).toContain('<span class="global-search-option-title">beta osmotic stress</span>');
    expect(htmlEn).toContain('<span class="global-search-option-title">beta-NaCl</span>');
    expect(htmlEn).toContain('<span class="global-search-option-title">beta-cytokine</span>');

    const htmlTr = renderSearch('tr');
    expect(htmlTr).toContain('<span class="global-search-option-title">beta ozmotik stres</span>');
    expect(htmlTr).toContain('<span class="global-search-option-title" lang="en-US">beta osmotic stress</span>');
    expect(htmlTr).toContain('<span class="global-search-option-title">beta-NaCl</span>');
    // Bilingual concept result (language: 'mixed') must omit lang rather than inventing one
    expect(htmlTr).toContain('<span class="global-search-option-title">beta-cytokine</span>');
  });

  it('TurkishResultsSection tags Turkish surfaces and candidate bases in en UI and omits lang in tr UI', async () => {
    const snapshot = buildSyntheticTurkishCanonicalSnapshot();
    const fixtureText = SYNTHETIC_TURKISH_MARKDOWN_FIXTURE.text;
    const result = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'markdown',
        text: fixtureText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
    });

    expect(result.combinedSpans.length).toBeGreaterThan(0);
    expect(result.exactMatches.length).toBeGreaterThan(0);
    expect(result.morphologyHypotheses.length).toBeGreaterThan(0);
    expect(result.unknownCandidates.length).toBeGreaterThan(0);

    const baseProps = {
      searchLabel: 'Filter',
      text: fixtureText,
      result,
      selectedItem: null,
      onSelectTab: () => {},
      surfaceFilter: '',
      onChangeSurfaceFilter: () => {},
      safePage: 1,
      totalPages: 1,
      onChangePage: () => {},
      pageItems: result.combinedSpans.slice(0, 10),
      onSelectSpanKey: () => {},
      includeExcerpts: false,
      onToggleIncludeExcerpts: () => {},
      excerptConsent: false,
      onToggleExcerptConsent: () => {},
      exportError: null,
      exportNotice: null,
      onExport: () => {},
    };

    const firstTrCombined = result.combinedSpans.find(
      (item) =>
        (item.exactMatchId &&
          result.exactMatches.find((m) => m.id === item.exactMatchId)?.languageLabels.join(',') ===
            'tr') ||
        (!item.exactMatchId && item.morphologyHypothesisId !== null),
    )!;
    const firstTrExact = result.exactMatches.find((m) => m.languageLabels.join(',') === 'tr')!;
    const firstMorph = result.morphologyHypotheses[0]!;
    const firstMorphBase = firstMorph.analyses[0]!.baseText;
    const firstUnknown = result.unknownCandidates[0]!;

    // Combined tab
    const combinedEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        pageItems: [firstTrCombined],
        locale: 'en',
        activeTab: 'combined',
      }),
    );
    expect(combinedEn).toContain(`lang="tr">${firstTrCombined.surface}</button>`);

    const combinedTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        pageItems: [firstTrCombined],
        locale: 'tr',
        activeTab: 'combined',
      }),
    );
    expect(combinedTr).not.toContain('lang="tr"');
    expect(combinedTr).toContain(`>${firstTrCombined.surface}</button>`);

    // Exact tab
    const exactEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'exact' }),
    );
    expect(exactEn).toContain(`<span lang="tr">${firstTrExact.surface}</span>`);

    const exactTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'exact' }),
    );
    expect(exactTr).not.toContain('lang="tr"');

    // Morphology tab (observed surface + candidate base text)
    const morphEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'morphology' }),
    );
    expect(morphEn).toContain(`<span lang="tr">${firstMorph.surface}</span>`);
    expect(morphEn).toContain(`<span lang="tr">${firstMorphBase}</span>`);

    const morphTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'morphology' }),
    );
    expect(morphTr).not.toContain('lang="tr"');

    // Unknown tab: unregistered surfaces must never invent lang="tr"
    const unknownEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'unknown' }),
    );
    expect(unknownEn).toContain(`<td class="mono">${firstUnknown.surface}</td>`);
    expect(unknownEn).not.toContain('lang="tr"');

    const unknownTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'unknown' }),
    );
    expect(unknownTr).not.toContain('lang="tr"');
  });

  it('TurkishResultsSection preserves unknown, shared, and mixed language semantics in mixed mode', async () => {
    const cTr = conceptFixture('c-mix-tr');
    const cEn = conceptFixture('c-mix-en');
    const cShared = conceptFixture('c-mix-shared');
    const cHomonymEn = conceptFixture('c-mix-hom-en');
    const cHomonymTr = conceptFixture('c-mix-hom-tr');
    const snapshot = snapshotFixture({
      concepts: [cTr, cEn, cShared, cHomonymEn, cHomonymTr],
      expressions: [
        expressionFixture('e-mix-tr', 'c-mix-tr', 'hücre', {
          language: { kind: 'language', tag: 'tr' },
        }),
        expressionFixture('e-mix-en', 'c-mix-en', 'haemolysis', {
          language: { kind: 'language', tag: 'en-GB' },
        }),
        expressionFixture('e-mix-shared', 'c-mix-shared', 'ATP', {
          language: { kind: 'shared' },
        }),
        expressionFixture('e-mix-hom-en', 'c-mix-hom-en', 'plasma', {
          language: { kind: 'language', tag: 'en' },
        }),
        expressionFixture('e-mix-hom-tr', 'c-mix-hom-tr', 'plasma', {
          language: { kind: 'language', tag: 'tr' },
        }),
      ],
    });

    const mixedText = 'hücre haemolysis ATP plasma bilinmeyenkelime';
    const result = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: mixedText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
    });

    const baseProps = {
      searchLabel: 'Filter',
      text: mixedText,
      result,
      selectedItem: null,
      onSelectTab: () => {},
      surfaceFilter: '',
      onChangeSurfaceFilter: () => {},
      safePage: 1,
      totalPages: 1,
      onChangePage: () => {},
      pageItems: result.combinedSpans,
      onSelectSpanKey: () => {},
      includeExcerpts: false,
      onToggleIncludeExcerpts: () => {},
      excerptConsent: false,
      onToggleExcerptConsent: () => {},
      exportError: null,
      exportNotice: null,
      onExport: () => {},
    };

    // Exact tab under en UI: only unambiguous tr gets lang="tr"; en-GB, shared, and multi-language (en, tr) omit lang
    const exactEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'exact' }),
    );
    expect(exactEn).toContain('<span lang="tr">hücre</span>');
    expect(exactEn).toContain('<span>haemolysis</span>');
    expect(exactEn).toContain('<span>ATP</span>');
    expect(exactEn).toContain('<span>plasma</span>');
    expect(exactEn).not.toContain('lang="tr">haemolysis</span>');
    expect(exactEn).not.toContain('lang="tr">ATP</span>');
    expect(exactEn).not.toContain('lang="tr">plasma</span>');

    // Exact tab under tr UI: only unambiguous en-GB gets lang="en-GB"; tr, shared, and multi-language omit lang
    const exactTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'exact' }),
    );
    expect(exactTr).toContain('<span>hücre</span>');
    expect(exactTr).toContain('<span lang="en-GB">haemolysis</span>');
    expect(exactTr).toContain('<span>ATP</span>');
    expect(exactTr).toContain('<span>plasma</span>');

    // Combined tab: preserves exact language labels and omits lang on unknown candidates
    const combinedEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'combined' }),
    );
    expect(combinedEn).toContain('lang="tr">hücre</button>');
    expect(combinedEn).not.toContain('lang="tr">haemolysis</button>');
    expect(combinedEn).not.toContain('lang="tr">ATP</button>');
    expect(combinedEn).not.toContain('lang="tr">plasma</button>');
    expect(combinedEn).not.toContain('lang="tr">bilinmeyenkelime</button>');

    const combinedTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'combined' }),
    );
    expect(combinedTr).toContain('lang="en-GB">haemolysis</button>');
    expect(combinedTr).not.toContain('lang="tr">hücre</button>');
    expect(combinedTr).not.toContain('lang="tr">bilinmeyenkelime</button>');

    // Unknown tab: omits lang completely
    const unknownEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'unknown' }),
    );
    expect(unknownEn).toContain('<td class="mono">bilinmeyenkelime</td>');
    expect(unknownEn).not.toContain('lang="tr"');

    // Glossary tab: tags tr in en UI and en-GB in tr UI, omits shared
    const glossaryEn = renderWithLocale(
      'en',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'en', activeTab: 'glossary' }),
    );
    expect(glossaryEn).toContain('<strong lang="tr">hücre</strong>');
    expect(glossaryEn).toContain('<strong>haemolysis</strong>');
    expect(glossaryEn).toContain('<strong>ATP</strong>');

    const glossaryTr = renderWithLocale(
      'tr',
      React.createElement(TurkishResultsSection, { ...baseProps, locale: 'tr', activeTab: 'glossary' }),
    );
    expect(glossaryTr).toContain('<strong>hücre</strong>');
    expect(glossaryTr).toContain('<strong lang="en-GB">haemolysis</strong>');
    expect(glossaryTr).toContain('<strong>ATP</strong>');
  });

  it('TurkishWorkspace removes redundant lang on main and omits lang on textarea in default mixed mode', () => {
    const renderWorkspace = (locale: UiLocale) =>
      renderWithLocale(
        locale,
        React.createElement(LocalModelProvider, {
          loopbackHostEnabled: false,
          children: React.createElement(
            DocumentContextProvider,
            null,
            React.createElement(TurkishWorkspace),
          ),
        }),
      );

    const htmlEn = renderWorkspace('en');
    const mainTagEn = htmlEn.match(/<main[^>]*>/)?.[0] ?? '';
    expect(mainTagEn).not.toContain('lang=');
    const textareaEn = htmlEn.match(/<textarea[^>]*data-testid="tr-text-input"[^>]*>/)?.[0] ?? '';
    expect(textareaEn).not.toContain('lang=');

    const htmlTr = renderWorkspace('tr');
    const mainTagTr = htmlTr.match(/<main[^>]*>/)?.[0] ?? '';
    expect(mainTagTr).not.toContain('lang=');
    const textareaTr = htmlTr.match(/<textarea[^>]*data-testid="tr-text-input"[^>]*>/)?.[0] ?? '';
    expect(textareaTr).not.toContain('lang=');
  });
});
