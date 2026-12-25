import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';
import type {} from '../browser/global-search-profiler-harness';

async function setupProfilerHarness(page: Page) {
  const root = process.cwd();
  const fixtureUrl = 'http://127.0.0.1:3100/__global_search_profiler__.html';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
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

  const enginePath = path.resolve(root, 'src/features/global-search/global-search-engine.ts');
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
        'next/navigation': path.resolve(root, 'tests/browser/tf-ou01-semantic-navigation.ts'),
        'next/link': path.resolve(root, 'tests/browser/tf-ou01-semantic-navigation.ts'),
      },
    },
    plugins: [
      {
        name: 'spy-execute-global-search',
        enforce: 'pre',
        transform(code, id) {
          if (path.resolve(id) === enginePath) {
            return code.replace(
              'export function executeGlobalSearch(params: ExecuteGlobalSearchParams): GlobalSearchResponse {',
              'export function executeGlobalSearch(params: ExecuteGlobalSearchParams): GlobalSearchResponse { if (typeof window !== "undefined") { (window as unknown as { __executeGlobalSearchSpyCount?: number }).__executeGlobalSearchSpyCount = ((window as unknown as { __executeGlobalSearchSpyCount?: number }).__executeGlobalSearchSpyCount ?? 0) + 1; }',
            );
          }
          return null;
        },
      },
      {
        name: 'forbid-real-transformers',
        enforce: 'pre',
        resolveId(id) {
          return id === '@huggingface/transformers' ? '\0forbidden-transformers' : null;
        },
        load(id) {
          return id === '\0forbidden-transformers' ? 'export {};' : null;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/global-search-profiler-harness.tsx'),
        formats: ['iife'],
        name: 'GlobalSearchProfilerHarness',
        fileName: () => 'profiler.js',
      },
    },
  });

  const output = Array.isArray(bundle) ? bundle[0] : bundle;
  if (!('output' in output)) throw new Error('Expected Vite bundle');
  const chunk = output.output.find((item) => item.type === 'chunk' && item.isEntry);
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing profiler bundle');

  await page.addScriptTag({ content: chunk.code });
  expect(errors).toEqual([]);
  await page.evaluate(async () => {
    window.profilerHarness = await window.GlobalSearchProfilerHarness!.mount();
  });
}

test('GlobalSearchProvider split isolates workspaces, gates closed search truthfully, and qualifies guards, rapid open/close, and focus intent under StrictMode', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await setupProfilerHarness(page);

  const workspaceNames = [
    'LibraryWorkspace',
    'StagingCollectionsWorkspace',
    'ExtractionWorkspace',
    'PhrasebankWorkspace',
    'WritingQaWorkspace',
    'EnrichmentWorkspace',
    'TurkishWorkspace',
  ];
  const allConsumerNames = [...workspaceNames, 'HomeAction', 'WritingAction'];

  // 1. On initial mount with isOpen === false, executeGlobalSearch must NOT have run,
  //    yet closed response availability must accurately report 'ready' (not fabricated 'empty').
  const afterMount = await page.evaluate(() => window.profilerHarness!.getMetrics());
  expect(afterMount.executeSearchCallCount).toBe(0);
  expect(afterMount.closedLexiconAvailability).toBe('ready');
  expect(afterMount.settingsReadinessReason).toBe('index-required');

  const baselineRegs = { ...afterMount.guardRegistrations };
  const baselineCleanups = { ...afterMount.guardCleanups };

  // Reset profiler render counts after initial StrictMode mount.
  await page.evaluate(() => window.profilerHarness!.resetAfterMount());

  // 2. Emit download chunks and 16-item semantic indexing batches while dialog is closed.
  await page.evaluate(() => window.profilerHarness!.emitDownloadChunks(15));
  await page.evaluate(() => window.profilerHarness!.runSemanticIndexingBatch());
  await page.waitForTimeout(50);

  const afterBackground = await page.evaluate(() => window.profilerHarness!.getMetrics());
  // executeGlobalSearch still 0 because search dialog is closed!
  expect(afterBackground.executeSearchCallCount).toBe(0);
  // SettingsInformationPanel updated its readiness to ready after indexing while dialog stayed closed!
  expect(afterBackground.settingsReadinessReason).toBe('ready');
  expect(afterBackground.closedLexiconAvailability).toBe('ready');
  // Zero re-renders in all 9 workspace/action consumers and zero guard re-registrations!
  for (const name of allConsumerNames) {
    expect(afterBackground.renderCounts[name], `${name} should not re-render during background activity`).toBe(0);
  }
  for (const name of workspaceNames) {
    expect(afterBackground.guardRegistrations[name]).toBe(baselineRegs[name]);
    expect(afterBackground.guardCleanups[name] ?? 0).toBe(baselineCleanups[name] ?? 0);
  }
  expect(afterBackground.actionsIdentityChanges).toBe(0);

  // 3. Rapid open/close qualification: same-tick double open blocks concurrent navigateFromShell,
  //    and rapid open -> close -> open leaves dialog open and responsive.
  const sameTick = await page.evaluate(() =>
    window.profilerHarness!.rapidOpenAndNavigateSameTick('harness-invoker-btn'),
  );
  expect(sameTick.blockedWhileOpening).toBe(true);
  await expect(page.getByTestId('global-search-input')).toBeVisible();

  await page.evaluate(() => window.profilerHarness!.closeSearch(true));
  await expect(page.getByTestId('global-search-input')).toBeHidden();
  await page.waitForTimeout(30);
  const focusedAfterClose = await page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid') ?? '',
  );
  expect(focusedAfterClose).toBe('harness-invoker-btn');

  await page.evaluate(() => window.profilerHarness!.rapidOpenCloseOpenCycle('harness-invoker-btn'));
  await expect(page.getByTestId('global-search-input')).toBeVisible();

  // Type multiple characters while open and verify zero unrelated re-renders.
  await page.getByTestId('global-search-input').fill('p');
  await page.getByTestId('global-search-input').fill('p5');
  await page.getByTestId('global-search-input').fill('p53');
  await expect(page.getByTestId('global-search-option').first()).toContainText('p53');

  const afterTyping = await page.evaluate(() => window.profilerHarness!.getMetrics());
  expect(afterTyping.executeSearchCallCount).toBeGreaterThan(0);
  for (const name of allConsumerNames) {
    expect(afterTyping.renderCounts[name], `${name} should not re-render while typing in search`).toBe(0);
  }
  for (const name of workspaceNames) {
    expect(afterTyping.guardRegistrations[name]).toBe(baselineRegs[name]);
    expect(afterTyping.guardCleanups[name] ?? 0).toBe(baselineCleanups[name] ?? 0);
  }
  expect(afterTyping.actionsIdentityChanges).toBe(0);

  await page.evaluate(() => window.profilerHarness!.closeSearch(false));
  await expect(page.getByTestId('global-search-input')).toBeHidden();

  // 4. Unsaved navigation guard qualification (post-commit pathnameRef & unsavedGuardsRef):
  await page.evaluate(() => {
    window.profilerHarness!.setRoute('/library');
    window.profilerHarness!.setLibraryDirty(true);
  });
  await page.waitForTimeout(30);
  const blockedByGuard = await page.evaluate(() =>
    window.profilerHarness!.navigateFromShell(
      { kind: 'workspace-route', route: '/settings', label: 'Settings' },
      'harness-invoker-btn',
    ),
  );
  expect(blockedByGuard).toBe(false);
  await expect(page.getByTestId('direct-navigation-confirmation')).toBeVisible();
  await page.getByTestId('direct-navigation-stay').click();
  await expect(page.getByTestId('direct-navigation-confirmation')).toBeHidden();
  expect((await page.evaluate(() => window.profilerHarness!.getMetrics())).pathname).toBe('/library');

  // Confirm leave completes navigation to /settings.
  await page.evaluate(() =>
    window.profilerHarness!.navigateFromShell(
      { kind: 'workspace-route', route: '/settings', label: 'Settings' },
      'harness-invoker-btn',
    ),
  );
  await expect(page.getByTestId('direct-navigation-confirmation')).toBeVisible();
  await page.getByTestId('direct-navigation-leave').click();
  await expect(page.getByTestId('direct-navigation-confirmation')).toBeHidden();
  await page.waitForTimeout(30);
  expect((await page.evaluate(() => window.profilerHarness!.getMetrics())).pathname).toBe('/settings');

  // 5. Focus intent qualification: writingMode from non-'/' rejected; from '/' delivered & consumed once.
  const rejectedFromSettings = await page.evaluate(() =>
    window.profilerHarness!.navigateFromShell(
      {
        kind: 'workspace-route',
        route: '/writing-qa',
        label: 'Writing QA',
        writingMode: 'bilingual-pair',
      },
      'harness-invoker-btn',
    ),
  );
  expect(rejectedFromSettings).toBe(false);

  await page.evaluate(() => window.profilerHarness!.setRoute('/'));
  await page.waitForTimeout(30);
  const followedFromHome = await page.evaluate(() =>
    window.profilerHarness!.navigateFromShell(
      {
        kind: 'workspace-route',
        route: '/writing-qa',
        label: 'Writing QA',
        writingMode: 'bilingual-pair',
      },
      'harness-invoker-btn',
    ),
  );
  expect(followedFromHome).toBe(true);
  await page.waitForTimeout(50);

  const afterFocusIntent = await page.evaluate(() => window.profilerHarness!.getMetrics());
  expect(afterFocusIntent.pathname).toBe('/writing-qa');
  expect(afterFocusIntent.consumedWritingModes).toEqual(['bilingual-pair']);
  expect(afterFocusIntent.secondConsumeReturnedNull).toBe(true);

  // 6. Unmount workspaces and verify each guard cleans up exactly once more.
  await page.evaluate(() => window.profilerHarness!.unmountWorkspaces());
  await page.waitForTimeout(50);
  const afterUnmount = await page.evaluate(() => window.profilerHarness!.getMetrics());
  for (const name of workspaceNames) {
    expect(afterUnmount.guardRegistrations[name]).toBe(baselineRegs[name]);
    expect(afterUnmount.guardCleanups[name]).toBe((baselineCleanups[name] ?? 0) + 1);
  }
});
