import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';
import type {} from '../browser/global-search-selector-isolation-harness';

async function setupIsolationHarness(page: Page) {
  const root = process.cwd();
  const fixtureUrl = 'http://127.0.0.1:3100/__global_search_isolation__.html';
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.route('**/*', async (route) => {
    if (route.request().url() === fixtureUrl) {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="en"><head><link rel="icon" href="data:,"></head><body><div id="fixture-root"></div></body></html>',
      });
    } else {
      await route.abort();
    }
  });

  await page.goto(fixtureUrl);

  // Build with NODE_ENV=development so React 19 enforces useSyncExternalStore
  // cached-snapshot checks and enables React.Profiler measurements.
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
        'next/navigation': path.resolve(
          root,
          'tests/browser/tf-ou01-semantic-navigation.ts',
        ),
        'next/link': path.resolve(
          root,
          'tests/browser/tf-ou01-semantic-navigation.ts',
        ),
      },
    },
    plugins: [
      {
        name: 'isolation-forbid-real-transformers',
        enforce: 'pre',
        resolveId(id) {
          return id === '@huggingface/transformers'
            ? '\0isolation-forbidden-transformers'
            : null;
        },
        load(id) {
          return id === '\0isolation-forbidden-transformers'
            ? 'export {};'
            : null;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(
          root,
          'tests/browser/global-search-selector-isolation-harness.tsx',
        ),
        formats: ['iife'],
        name: 'GlobalSearchIsolationHarness',
        fileName: () => 'global-search-isolation.js',
      },
    },
  });

  const output = Array.isArray(bundle) ? bundle[0] : bundle;
  if (!('output' in output)) throw new Error('Expected Vite bundle output');
  const chunk = output.output.find(
    (item) => item.type === 'chunk' && item.isEntry,
  );
  if (!chunk || chunk.type !== 'chunk') {
    throw new Error('Missing isolation harness bundle chunk');
  }

  await page.addScriptTag({ content: chunk.code });
  const ready = await page.evaluate(
    () => typeof window.GlobalSearchIsolationHarness?.mount === 'function',
  );
  expect(ready, 'Harness startup errors: ' + pageErrors.join('\n')).toBe(true);
  await page.evaluate(async () => {
    window.globalSearchIsolation =
      await window.GlobalSearchIsolationHarness!.mount();
  });

  return { pageErrors };
}

test('external store selectors isolate all 7 workspaces, HomeAction, and WritingAction from search typing, model downloads, and 16-item indexing batches', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { pageErrors } = await setupIsolationHarness(page);

  const baseline = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );

  // Every component rendered exactly once on initial mount
  for (const [id, count] of Object.entries(baseline.renderCounts)) {
    expect(count, `${id} initial mount render count`).toBe(1);
  }
  // Every workspace registered its unsaved guard exactly once on mount
  const workspaceNames = [
    'StagingCollectionsWorkspace',
    'EnrichmentWorkspace',
    'TurkishWorkspace',
    'ExtractionWorkspace',
    'PhrasebankWorkspace',
    'LibraryWorkspace',
    'WritingQaWorkspace',
  ];
  for (const name of workspaceNames) {
    expect(baseline.guardRegistrations[name], `${name} mount registration`).toBe(
      1,
    );
    expect(baseline.guardCleanups[name] ?? 0, `${name} mount cleanups`).toBe(0);
  }

  // 1. Open Global Search and type multiple keystrokes
  const settingsPanelBeforeTyping = baseline.settingsRenderCount;
  await page.getByTestId('global-search-trigger').click();
  const searchInput = page.getByTestId('global-search-input');
  await expect(searchInput).toBeVisible();
  const afterOpen = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  for (const text of ['t', 'te', 'ter', 'term', 'term-', 'term-1']) {
    await searchInput.fill(text);
  }
  await expect(page.getByTestId('global-search-option').first()).toBeVisible();
  const afterKeystrokes = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  // Incremental benefit over split-context legacy useGlobalSearch consumers:
  // SettingsWorkspace (including its child AppHeader) and SettingsInformationPanel
  // have 0 re-renders across all 6 search keystrokes.
  expect(
    afterKeystrokes.settingsWorkspaceRenderCount,
    'SettingsWorkspace must have 0 re-renders across search keystrokes',
  ).toBe(afterOpen.settingsWorkspaceRenderCount);

  await page.getByTestId('global-search-close').click();
  await expect(searchInput).toBeHidden();

  const afterTyping = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  for (const [id, count] of Object.entries(afterTyping.renderCounts)) {
    expect(
      count,
      `${id} must have 0 re-renders during search open/typing/close`,
    ).toBe(1);
  }
  expect(
    afterTyping.settingsRenderCount,
    'SettingsInformationPanel must have 0 re-renders during search open/typing/close',
  ).toBe(settingsPanelBeforeTyping);

  // 2. Emit multiple model download progress updates
  await page.evaluate(() =>
    window.globalSearchIsolation!.emitModelDownloadProgress(5),
  );
  const afterDownloads = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  for (const [id, count] of Object.entries(afterDownloads.renderCounts)) {
    expect(
      count,
      `${id} must have 0 re-renders during model download progress`,
    ).toBe(1);
  }

  // 3. Run 16-item semantic indexing batches across 36 items (3 batches)
  const settingsRendersBeforeIndex = afterDownloads.settingsRenderCount;
  await page.evaluate(() =>
    window.globalSearchIsolation!.runSemanticIndexBatches(),
  );

  // SettingsInformationPanel MUST update to reflect ready semantic status
  await expect(page.getByTestId('settings-search-readiness')).toHaveAttribute(
    'data-readiness',
    'ready',
  );

  const afterIndexing = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  expect(afterIndexing.batchCounter).toBeGreaterThanOrEqual(3);
  expect(afterIndexing.settingsRenderCount).toBeGreaterThan(
    settingsRendersBeforeIndex,
  );

  for (const [id, count] of Object.entries(afterIndexing.renderCounts)) {
    expect(
      count,
      `${id} must have 0 re-renders during 16-item semantic indexing batches`,
    ).toBe(1);
  }
  for (const name of workspaceNames) {
    expect(
      afterIndexing.guardRegistrations[name],
      `${name} guard must not re-register during typing, downloads, or indexing`,
    ).toBe(1);
    expect(afterIndexing.guardCleanups[name] ?? 0).toBe(0);
  }

  // 4. Rapid same-tick setQuery and setSemanticOptIn regression tests
  const rapidQuery = await page.evaluate(() =>
    window.globalSearchIsolation!.runRapidSameTickQueryTests(),
  );
  expect(rapidQuery.afterRevertToEmpty).toBe('');
  expect(rapidQuery.afterRevertToAlpha).toBe('alpha');
  expect(rapidQuery.afterCloseReopenSetAlpha).toEqual({
    isOpen: true,
    query: 'alpha',
  });

  const rapidConsent = await page.evaluate(() =>
    window.globalSearchIsolation!.runRapidSameTickConsentTests(),
  );
  expect(rapidConsent.afterGrantThenRevoke).toBe(false);
  expect(rapidConsent.afterGrantRevokeGrant).toBe(true);
  // SettingsWorkspace contains child SettingsInformationPanel, which re-renders exactly once
  // for the net false -> true semanticStatus.enabled transition (0 renders for the canceled grant+revoke).
  expect(rapidConsent.settingsWorkspaceRenderDelta).toBe(1);
  expect(rapidConsent.settingsPanelRenderDelta).toBe(1);

  // 5. Selector equalityFn switching & dynamic subscription cleanup
  const eqSwitch = await page.evaluate(() =>
    window.globalSearchIsolation!.runEqualityFnSwitchTest(),
  );
  expect(eqSwitch.valueWhileLoose).toBe('');
  expect(eqSwitch.rendersWhileLoose).toBe(0);
  expect(eqSwitch.valueAfterStrictSwitch).toBe('equality-switch-check');
  expect(eqSwitch.rendersAfterStrictSwitch).toBeGreaterThan(0);

  // 6. Concurrent startTransition interleaved with external store publishes
  const concurrent = await page.evaluate(() =>
    window.globalSearchIsolation!.runConcurrentTransitionTest(),
  );
  expect(concurrent).toEqual({
    isOpen: false,
    query: '',
    transitionCount: 3,
  });

  // 7. Stale navigation & consent ref checks across route and runtime readiness transitions
  const refFreshness = await page.evaluate(() =>
    window.globalSearchIsolation!.runStaleNavigationAndConsentRefsTest(),
  );
  expect(refFreshness).toEqual({
    sameNavigateRef: true,
    sameConsentRef: true,
    homeToLibraryAccepted: true,
    writingModeRejectedOnLibrary: true,
    sameRouteLibraryAccepted: true,
    guardedLibraryToSettingsBlocked: true,
    directConfirmVisible: true,
    consentBlockedWhenUnavailable: true,
    consentEnabledWhenAvailable: true,
  });

  // 8. SSR renderToString + hydrateRoot parity and post-hydration reactivity
  const hydration = await page.evaluate(() =>
    window.globalSearchIsolation!.runHydrationParityTest(),
  );
  expect(hydration.ssrHtmlValid).toBe(true);
  expect(hydration.hydratedOpenAfterAction).toBe('true');
  expect(hydration.hydratedQueryAfterAction).toBe('hydrated-query');
  expect(hydration.hydrationErrors).toEqual([]);
  expect(hydration.hydrationWarnings).toEqual([]);

  // 9. Unmount workspaces and verify cleanup runs exactly once
  await page.evaluate(() =>
    window.globalSearchIsolation!.unmountWorkspaces(),
  );
  const afterUnmount = await page.evaluate(() =>
    window.globalSearchIsolation!.getMetrics(),
  );
  for (const name of workspaceNames) {
    expect(afterUnmount.guardRegistrations[name]).toBe(1);
    expect(afterUnmount.guardCleanups[name]).toBe(1);
  }

  // 10. Zero React dev-mode useSyncExternalStore warnings or page errors
  expect(afterUnmount.consoleErrors).toEqual([]);
  expect(afterUnmount.consoleWarnings).toEqual([]);
  expect(pageErrors).toEqual([]);

  await page.evaluate(() => window.globalSearchIsolation!.dispose());
});
