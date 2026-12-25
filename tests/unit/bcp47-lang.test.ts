import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createEmptySnapshot,
  type LanguageTag,
  type LanguageUse,
} from '@/domain/schema';
import { toBcp47Lang } from '@/features/ui-locale/bcp47-lang';
import type { QaLanguage } from '@/domain/writing-qa';
import type { PhraseSearchEntry } from '@/application/phrasebank-discovery';
import type {
  TurkishAnalysisResult,
  TurkishCombinedSpanItem,
} from '@/domain/turkish-analysis';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { ConceptRegister } from '@/features/library/ConceptRegister';
import { ExpressionList } from '@/features/library/ExpressionList';
import { PhrasebankRegisterView } from '@/features/phrasebank/views/PhrasebankRegisterView';
import { TurkishResultsSection } from '@/features/turkish/TurkishResultsPanels';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

describe('toBcp47Lang', () => {
  it('maps LanguageUse objects to canonical BCP-47 tags when activeLocale is omitted or differs', () => {
    const cases: Array<[LanguageUse, string | undefined, LanguageTag | undefined]> = [
      [{ kind: 'language', tag: 'en' }, undefined, 'en'],
      [{ kind: 'language', tag: 'en-US' }, undefined, 'en-US'],
      [{ kind: 'language', tag: 'en-GB' }, undefined, 'en-GB'],
      [{ kind: 'language', tag: 'tr' }, undefined, 'tr'],
      [{ kind: 'language', tag: 'tr' }, 'en', 'tr'],
      [{ kind: 'language', tag: 'en' }, 'tr', 'en'],
      [{ kind: 'language', tag: 'en-US' }, 'tr', 'en-US'],
      [{ kind: 'language', tag: 'en-GB' }, 'tr', 'en-GB'],
    ];

    for (const [input, locale, expected] of cases) {
      expect(toBcp47Lang(input, locale)).toBe(expected);
    }
  });

  it('maps LanguageTag, QaLanguage, and raw string inputs safely', () => {
    const qaEn: QaLanguage = 'en';
    const qaTr: QaLanguage = 'tr';
    const qaUndet: QaLanguage = 'undetermined';

    expect(toBcp47Lang(qaEn, 'tr')).toBe('en');
    expect(toBcp47Lang(qaTr, 'en')).toBe('tr');
    expect(toBcp47Lang(qaUndet, 'en')).toBeUndefined();

    expect(toBcp47Lang('en-us', 'tr')).toBe('en-US');
    expect(toBcp47Lang('EN-GB', 'tr')).toBe('en-GB');
    expect(toBcp47Lang(' TR ', 'en')).toBe('tr');
  });

  it('returns undefined for shared, undetermined, unknown, empty, or nullish inputs', () => {
    expect(toBcp47Lang({ kind: 'shared' }, 'en')).toBeUndefined();
    expect(toBcp47Lang({ kind: 'undetermined' }, 'en')).toBeUndefined();
    expect(toBcp47Lang({ kind: 'shared' })).toBeUndefined();
    expect(toBcp47Lang({ kind: 'undetermined' })).toBeUndefined();
    expect(toBcp47Lang('shared', 'en')).toBeUndefined();
    expect(toBcp47Lang('undetermined', 'en')).toBeUndefined();
    expect(toBcp47Lang('de', 'en')).toBeUndefined();
    expect(toBcp47Lang('en / tr', 'en')).toBeUndefined();
    expect(toBcp47Lang('', 'en')).toBeUndefined();
    expect(toBcp47Lang('   ', 'tr')).toBeUndefined();
    expect(toBcp47Lang(null, 'en')).toBeUndefined();
    expect(toBcp47Lang(undefined, 'en')).toBeUndefined();
  });

  it('returns undefined when the primary subtag matches activeLocale', () => {
    expect(toBcp47Lang('en', 'en')).toBeUndefined();
    expect(toBcp47Lang('en-US', 'en')).toBeUndefined();
    expect(toBcp47Lang('en-GB', 'en')).toBeUndefined();
    expect(toBcp47Lang({ kind: 'language', tag: 'en-GB' }, 'en')).toBeUndefined();
    expect(toBcp47Lang('tr', 'tr')).toBeUndefined();
    expect(toBcp47Lang({ kind: 'language', tag: 'tr' }, 'tr')).toBeUndefined();
    expect(toBcp47Lang('en', 'en-US')).toBeUndefined();
    expect(toBcp47Lang('en-GB', 'en-US')).toBeUndefined();
  });
});

describe('inline BCP-47 lang attribute rendering', () => {
  it('binds lang directly on ConceptRegister buttons and ExpressionList term divs without wrapper spans', () => {
    const trConcept = conceptFixture('c-tr', { createdAt: TS, updatedAt: TS });
    const enConcept = conceptFixture('c-en', { createdAt: TS, updatedAt: TS });
    const sharedConcept = conceptFixture('c-shared', { createdAt: TS, updatedAt: TS });

    const trExpr = expressionFixture('e-tr', 'c-tr', 'bağışıklık yanıtı', {
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    });
    const enExpr = expressionFixture('e-en', 'c-en', 'immune response', {
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    });
    const sharedExpr = expressionFixture('e-shared', 'c-shared', 'TNF-α', {
      language: { kind: 'shared' },
      role: 'abbreviation',
      createdAt: TS,
      updatedAt: TS,
    });

    const snapshot = {
      ...createEmptySnapshot(),
      concepts: [trConcept, enConcept, sharedConcept],
      expressions: [trExpr, enExpr, sharedExpr],
    };

    const registerHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptRegister, {
          snapshot,
          matchedExpressions: snapshot.expressions,
          selectedConceptId: null,
          onSelectConcept: () => {},
        }),
      ),
    );

    expect(registerHtml).toContain(
      '<button type="button" class="lexicon-register-select" lang="tr" aria-pressed="false">bağışıklık yanıtı</button>',
    );
    expect(registerHtml).toContain(
      '<button type="button" class="lexicon-register-select" aria-pressed="false">immune response</button>',
    );
    expect(registerHtml).toContain(
      '<button type="button" class="lexicon-register-select" aria-pressed="false">TNF-α</button>',
    );

    const exprHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ExpressionList, {
          viewMode: 'expressions',
          snapshot,
          filteredExpressions: snapshot.expressions,
          selectedConceptId: null,
          disabled: false,
          onSelectConcept: () => {},
          onAddExpression: () => {},
          onEditConceptMetadata: () => {},
          onEditExpression: () => {},
          onEditLexicalMetadata: () => {},
          onAssertExpression: () => {},
        }),
      ),
    );

    expect(exprHtml).toContain('<div style="font-weight:700" lang="tr">bağışıklık yanıtı</div>');
    expect(exprHtml).toContain('<div style="font-weight:700">immune response</div>');
    expect(exprHtml).toContain('<div style="font-weight:700">TNF-α</div>');
  });

  it('binds lang directly on PhrasebankRegisterView variant strong elements based on active locale', () => {
    const entry: PhraseSearchEntry = {
      phrase: {
        id: 'p-1',
        kind: 'phrase',
        section: 'methods',
        rhetoricalFunction: 'methods-analysis',
        register: 'formal-academic',
        equivalenceKind: 'functional-equivalent',
        sourceMarker: 'user-authored',
        relatedCanonicalConceptIds: [],
        archived: false,
        revision: 1,
        createdAt: TS,
        updatedAt: TS,
      },
      variants: [
        {
          id: 'v-tr',
          phraseId: 'p-1',
          text: 'anlamlı fark gözlenmedi',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          revision: 1,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'v-en',
          phraseId: 'p-1',
          text: 'no significant difference was observed',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          revision: 1,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'v-shared',
          phraseId: 'p-1',
          text: 'p < 0.05',
          language: { kind: 'shared' },
          role: 'preferred',
          revision: 1,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      primaryText: 'no significant difference was observed',
    };

    const baseProps = {
      t: (key: string) => key,
      hasAnyPhrases: true,
      pageItems: [entry],
      inspectedPhraseId: null,
      addVariantTargetId: null,
      extraVariantText: '',
      extraVariantLang: 'en',
      extraVariantRole: 'preferred' as const,
      safePageIndex: 0,
      totalPages: 1,
      totalMatchedItems: 1,
      pageSize: 25,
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
    };

    const enLocaleHtml = renderToStaticMarkup(
      React.createElement(PhrasebankRegisterView, { ...baseProps, locale: 'en' }),
    );
    expect(enLocaleHtml).toContain('<strong lang="tr">anlamlı fark gözlenmedi</strong>');
    expect(enLocaleHtml).toContain('<strong>no significant difference was observed</strong>');
    expect(enLocaleHtml).toContain('<strong>p &lt; 0.05</strong>');

    const trLocaleHtml = renderToStaticMarkup(
      React.createElement(PhrasebankRegisterView, { ...baseProps, locale: 'tr' }),
    );
    expect(trLocaleHtml).toContain('<strong>anlamlı fark gözlenmedi</strong>');
    expect(trLocaleHtml).toContain(
      '<strong lang="en-GB">no significant difference was observed</strong>',
    );
    expect(trLocaleHtml).toContain('<strong>p &lt; 0.05</strong>');
  });

  it('binds lang="tr" on TurkishResultsSection surfaces in English UI and omits it in Turkish UI', () => {
    const pageItems = [
      {
        spanKey: '0:9',
        surface: 'örneklerin',
        start: 0,
        end: 9,
        primaryKind: 'morphology-hypothesis' as const,
        occurrenceCountInDoc: 1,
        ambiguous: false,
        exactMatchIds: [],
        morphologyHypothesisIds: ['m-1'],
        unknownCandidateIds: [],
        conceptIds: ['c-1'],
        languageLabels: ['tr'],
      },
    ] as unknown as TurkishCombinedSpanItem[];

    const result: TurkishAnalysisResult = {
      analysisId: 'run-1',
      mode: 'tr',
      format: 'txt',
      libraryRevision: 1,
      morphologyPolicyVersion: 'tr-morph-v3',
      incomplete: false,
      uniqueSpanCount: 1,
      combinedSpans: pageItems,
      exactMatches: [
        {
          id: 'ex-1',
          surface: 'örnek',
          start: 0,
          end: 5,
          conceptIds: ['c-1'],
          expressionIds: ['e-1'],
          languageLabels: ['tr'],
          matchedNormalizedKey: 'örnek',
        },
      ],
      morphologyHypotheses: [
        {
          id: 'm-1',
          surface: 'örneklerin',
          start: 0,
          end: 9,
          exactRegisteredOverlap: false,
          analyses: [
            {
              conceptId: 'c-1',
              expressionId: 'e-1',
              baseText: 'örnek',
              lexicalClass: 'tr-plain-noun',
              suffixChain: ['ler', 'in'],
              ruleId: 'plural-gen',
              harmonyCheck: 'pass',
            },
          ],
        },
      ],
      unknownCandidates: [
        {
          id: 'u-1',
          surface: 'biyobelirteç',
          start: 10,
          end: 22,
          tokenCount: 1,
          occurrenceCountInDoc: 1,
          containsSymbolOrCodeToken: false,
          exclusionNote: null,
        },
      ],
      scopedGlossary: [],
      unsupportedNotices: [],
      coverage: {
        totalTokenCount: 2,
        coveredByExactCount: 1,
        coveredByMorphologyOnlyCount: 1,
        uncoveredTokenCount: 0,
        excludedRegionCount: 0,
        excludedUtf16Chars: 0,
      },
    } as unknown as TurkishAnalysisResult;

    const baseProps = {
      searchLabel: 'Filter',
      text: 'örneklerin biyobelirteç',
      result,
      selectedItem: null,
      onSelectTab: () => {},
      surfaceFilter: '',
      onChangeSurfaceFilter: () => {},
      safePage: 0,
      totalPages: 1,
      onChangePage: () => {},
      pageItems,
      onSelectSpanKey: () => {},
      includeExcerpts: false,
      onToggleIncludeExcerpts: () => {},
      excerptConsent: false,
      onToggleExcerptConsent: () => {},
      exportError: null,
      exportNotice: null,
      onExport: () => {},
    };

    const combinedEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'en',
        activeTab: 'combined',
      }),
    );
    expect(combinedEn).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono" lang="tr">örneklerin</button>',
    );

    const exactEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'en',
        activeTab: 'exact',
      }),
    );
    expect(exactEn).toContain('<td class="mono" lang="tr">örnek</td>');

    const morphEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'en',
        activeTab: 'morphology',
      }),
    );
    expect(morphEn).toContain('<td class="mono" lang="tr">örneklerin</td>');
    expect(morphEn).toContain('<td class="small" lang="tr">örnek (+ler-in)</td>');

    const unknownEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'en',
        activeTab: 'unknown',
      }),
    );
    expect(unknownEn).toContain('<td class="mono" lang="tr">biyobelirteç</td>');

    const combinedTr = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...baseProps,
        locale: 'tr',
        activeTab: 'combined',
      }),
    );
    expect(combinedTr).not.toContain('lang="tr"');
  });

  it('preserves mixed, unknown, multi-language, and regional English semantics in mixed-mode TurkishResultsSection', () => {
    const mixedItems = [
      {
        spanKey: '0:15',
        surface: 'immune response',
        start: 0,
        end: 15,
        primaryKind: 'exact-registered' as const,
        occurrenceCountInDoc: 1,
        ambiguous: false,
        exactMatchId: 'ex-en',
        morphologyHypothesisId: null,
        unknownCandidateId: null,
      },
      {
        spanKey: '16:21',
        surface: 'örnek',
        start: 16,
        end: 21,
        primaryKind: 'exact-registered' as const,
        occurrenceCountInDoc: 1,
        ambiguous: false,
        exactMatchId: 'ex-tr',
        morphologyHypothesisId: null,
        unknownCandidateId: null,
      },
      {
        spanKey: '22:27',
        surface: 'TNF-α',
        start: 22,
        end: 27,
        primaryKind: 'exact-registered' as const,
        occurrenceCountInDoc: 1,
        ambiguous: true,
        exactMatchId: 'ex-multi',
        morphologyHypothesisId: null,
        unknownCandidateId: null,
      },
      {
        spanKey: '28:39',
        surface: 'unclassified',
        start: 28,
        end: 39,
        primaryKind: 'unknown-candidate' as const,
        occurrenceCountInDoc: 1,
        ambiguous: false,
        exactMatchId: null,
        morphologyHypothesisId: null,
        unknownCandidateId: 'u-mixed',
      },
    ] as unknown as TurkishCombinedSpanItem[];

    const mixedResult: TurkishAnalysisResult = {
      analysisId: 'run-mixed',
      mode: 'mixed',
      format: 'txt',
      libraryRevision: 1,
      morphologyPolicyVersion: 'tr-morph-v3',
      incomplete: false,
      uniqueSpanCount: 4,
      combinedSpans: mixedItems,
      exactMatches: [
        {
          id: 'ex-en',
          surface: 'immune response',
          start: 0,
          end: 15,
          conceptIds: ['c-en'],
          expressionIds: ['e-en'],
          languageLabels: ['en-GB'],
          matchedNormalizedKey: 'immune response',
        },
        {
          id: 'ex-tr',
          surface: 'örnek',
          start: 16,
          end: 21,
          conceptIds: ['c-tr'],
          expressionIds: ['e-tr'],
          languageLabels: ['tr'],
          matchedNormalizedKey: 'örnek',
        },
        {
          id: 'ex-multi',
          surface: 'TNF-α',
          start: 22,
          end: 27,
          conceptIds: ['c-multi'],
          expressionIds: ['e-multi'],
          languageLabels: ['en', 'tr'],
          matchedNormalizedKey: 'tnf-α',
        },
      ],
      morphologyHypotheses: [],
      unknownCandidates: [
        {
          id: 'u-mixed',
          surface: 'unclassified',
          start: 28,
          end: 39,
          tokenCount: 1,
          occurrenceCountInDoc: 1,
          containsSymbolOrCodeToken: false,
          exclusionNote: null,
        },
      ],
      scopedGlossary: [],
      unsupportedNotices: [],
      coverage: {
        totalTokenCount: 4,
        coveredByExactCount: 3,
        coveredByMorphologyOnlyCount: 0,
        uncoveredTokenCount: 1,
        excludedRegionCount: 0,
        excludedUtf16Chars: 0,
      },
    } as unknown as TurkishAnalysisResult;

    const mixedProps = {
      searchLabel: 'Filter',
      text: 'immune response örnek TNF-α unclassified',
      result: mixedResult,
      selectedItem: null,
      onSelectTab: () => {},
      surfaceFilter: '',
      onChangeSurfaceFilter: () => {},
      safePage: 0,
      totalPages: 1,
      onChangePage: () => {},
      pageItems: mixedItems,
      onSelectSpanKey: () => {},
      includeExcerpts: false,
      onToggleIncludeExcerpts: () => {},
      excerptConsent: false,
      onToggleExcerptConsent: () => {},
      exportError: null,
      exportNotice: null,
      onExport: () => {},
    };

    const combinedEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...mixedProps,
        locale: 'en',
        activeTab: 'combined',
      }),
    );
    expect(combinedEn).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">immune response</button>',
    );
    expect(combinedEn).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono" lang="tr">örnek</button>',
    );
    expect(combinedEn).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">TNF-α</button>',
    );
    expect(combinedEn).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">unclassified</button>',
    );

    const combinedTr = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...mixedProps,
        locale: 'tr',
        activeTab: 'combined',
      }),
    );
    expect(combinedTr).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono" lang="en-GB">immune response</button>',
    );
    expect(combinedTr).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">örnek</button>',
    );
    expect(combinedTr).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">TNF-α</button>',
    );
    expect(combinedTr).toContain(
      '<button type="button" class="btn btn-sm btn-subtle mono">unclassified</button>',
    );

    const exactTr = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...mixedProps,
        locale: 'tr',
        activeTab: 'exact',
      }),
    );
    expect(exactTr).toContain('<td class="mono" lang="en-GB">immune response</td>');
    expect(exactTr).toContain('<td class="mono">TNF-α</td>');

    const unknownEn = renderToStaticMarkup(
      React.createElement(TurkishResultsSection, {
        ...mixedProps,
        locale: 'en',
        activeTab: 'unknown',
      }),
    );
    expect(unknownEn).toContain('<td class="mono">unclassified</td>');
    expect(unknownEn).not.toContain('lang="tr"');
  });
});
