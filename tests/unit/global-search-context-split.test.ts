import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import * as globalSearchEngine from '@/features/global-search/global-search-engine';
import {
  GlobalSearchProvider,
  useGlobalSearch,
  useGlobalSearchActions,
  useGlobalSearchFocusIntent,
  useGlobalSearchOpen,
  useGlobalSearchState,
} from '@/features/global-search/GlobalSearchProvider';
import type { GlobalSearchInventorySources } from '@/features/global-search/global-search-types';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

vi.mock('next/navigation', () => ({
  usePathname: () => '/library',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

function makeSourcesOverride(
  overrides?: Partial<GlobalSearchInventorySources>,
): GlobalSearchInventorySources {
  const concept = conceptFixture('c-p53', {
    labels: [{ text: 'p53', language: { kind: 'shared' } }],
  });
  const expression = expressionFixture('e-p53', concept.id, 'p53', {
    language: { kind: 'shared' },
  });
  return {
    librarySnapshot: snapshotFixture({
      concepts: [concept],
      expressions: [expression],
    }),
    libraryError: null,
    phrasebankRecord: null,
    phrasebankError: null,
    activeRun: null,
    discoverGroups: [],
    discoverEpoch: 1,
    sharedSource: null,
    sharedTarget: null,
    ...overrides,
  };
}

function renderProviderProbe(initialOpen: boolean, sources: GlobalSearchInventorySources): string {
  function Probe() {
    const actions = useGlobalSearchActions();
    const focusIntent = useGlobalSearchFocusIntent();
    const isOpen = useGlobalSearchOpen();
    const state = useGlobalSearchState();
    const full = useGlobalSearch();
    return React.createElement(
      'div',
      {
        'data-open': String(isOpen),
        'data-has-actions': String(typeof actions.registerUnsavedGuard === 'function'),
        'data-has-focus': String(focusIntent !== null),
        'data-total': String(state.response.totalMatchedCount),
        'data-full-total': String(full.response.totalMatchedCount),
        'data-lexicon-availability': state.response.availability.lexicon,
        'data-lexicon-error': state.response.availability.lexiconError ?? '',
        'data-readiness-reason': state.semanticStatus.readiness.reason,
      },
      null,
    );
  }

  return renderToStaticMarkup(
    React.createElement(
      UiLocaleProvider,
      null,
      React.createElement(
        LocalModelProvider,
        null,
        React.createElement(
          DocumentContextProvider,
          null,
          React.createElement(
            SemanticIndexProvider,
            null,
            React.createElement(
              GlobalSearchProvider,
              { initialOpen, sourcesOverride: sources },
              React.createElement(Probe),
            ),
          ),
        ),
      ),
    ),
  );
}

describe('GlobalSearchProvider closed-search gating, readiness truthfulness, and narrow hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not invoke executeGlobalSearch while isOpen is false, and invokes it immediately when open', () => {
    const spy = vi.spyOn(globalSearchEngine, 'executeGlobalSearch');
    const sources = makeSourcesOverride();

    const closedHtml = renderProviderProbe(false, sources);
    expect(closedHtml).toContain('data-open="false"');
    expect(closedHtml).toContain('data-has-actions="true"');
    expect(closedHtml).toContain('data-total="0"');
    expect(spy).toHaveBeenCalledTimes(0);

    const openHtml = renderProviderProbe(true, sources);
    expect(openHtml).toContain('data-open="true"');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('preserves truthful live collection availability and readiness while closed without calling executeGlobalSearch', () => {
    const spy = vi.spyOn(globalSearchEngine, 'executeGlobalSearch');

    const readyHtml = renderProviderProbe(false, makeSourcesOverride());
    expect(readyHtml).toContain('data-lexicon-availability="ready"');
    expect(readyHtml).toContain('data-lexicon-error=""');

    const emptyHtml = renderProviderProbe(
      false,
      makeSourcesOverride({
        librarySnapshot: snapshotFixture({ concepts: [], expressions: [] }),
      }),
    );
    expect(emptyHtml).toContain('data-lexicon-availability="empty"');

    const unavailableHtml = renderProviderProbe(
      false,
      makeSourcesOverride({
        librarySnapshot: null,
        libraryError: 'IndexedDB blocked',
      }),
    );
    expect(unavailableHtml).toContain('data-lexicon-availability="unavailable"');
    expect(unavailableHtml).toContain('data-lexicon-error="IndexedDB blocked"');

    expect(spy).toHaveBeenCalledTimes(0);
  });

  it('syncs callback-consumed refs post-commit via layout effect rather than during render', () => {
    const root = process.cwd();
    const providerPath = path.join(
      root,
      'src/features/global-search/GlobalSearchProvider.tsx',
    );
    const content = readFileSync(providerPath, 'utf8');

    expect(content).toContain('useIsomorphicLayoutEffect');
    // Verify none of the callback refs are assigned directly at component render body indentation (2 spaces).
    const renderBodyRefWrites = content.match(/^  [a-zA-Z0-9_]+Ref\.current\s*=/gm) ?? [];
    expect(renderBodyRefWrites).toEqual([]);
  });

  it('verifies all 10 non-search consumers use narrow hooks and zero workspaces depend on whole globalSearch in useEffect', () => {
    const root = process.cwd();
    const nonSearchFiles = [
      'src/app/page.tsx',
      'src/components/AppHeader.tsx',
      'src/features/exchange/StagingCollectionsWorkspace.tsx',
      'src/features/extraction/ExtractionWorkspace.tsx',
      'src/features/phrasebank/PhrasebankWorkspace.tsx',
      'src/features/library/LibraryWorkspace.tsx',
      'src/features/writing-qa/WritingQaWorkspace.tsx',
      'src/features/enrichment/EnrichmentWorkspace.tsx',
      'src/features/turkish/TurkishWorkspace.tsx',
    ];

    for (const relPath of nonSearchFiles) {
      const content = readFileSync(path.join(root, relPath), 'utf8');
      expect(content, `${relPath} must not call useGlobalSearch()`).not.toMatch(
        /\buseGlobalSearch\s*\(/,
      );
      expect(content, `${relPath} must not call useOptionalGlobalSearch()`).not.toMatch(
        /\buseOptionalGlobalSearch\s*\(/,
      );
      expect(content, `${relPath} must not pass whole globalSearch in effect deps`).not.toMatch(
        /\[\s*[^\]]*\bglobalSearch\b[^\]]*\]/,
      );
    }
  });
});
