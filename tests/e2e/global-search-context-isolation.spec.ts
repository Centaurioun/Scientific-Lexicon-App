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

test('GlobalSearchProvider split isolates workspaces, gates closed search, and keeps guards stable', async ({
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

  // 1. On initial mount with isOpen === false, executeGlobalSearch must NOT have run.
  const afterMount = await page.evaluate(() => window.profilerHarness!.getMetrics());
  expect(afterMount.executeSearchCallCount).toBe(0);
  for (const name of workspaceNames) {
    expect(afterMount.guardRegistrations[name]).toBe(1);
    expect(afterMount.guardCleanups[name] ?? 0).toBe(0);
  }

  // Reset profiler render counts after initial mount.
  await page.evaluate(() => window.profilerHarness!.resetAfterMount());

  // 2. Emit download chunks and 16-item semantic indexing batches while dialog is closed.
  await page.evaluate(() => window.profilerHarness!.emitDownloadChunks(15));
  await page.evaluate(() => window.profilerHarness!.runSemanticIndexingBatch());
  await page.waitForTimeout(50);

  const afterBackground = await page.evaluate(() => window.profilerHarness!.getMetrics());
  // executeGlobalSearch still 0 because search dialog is closed!
  expect(afterBackground.executeSearchCallCount).toBe(0);
  // SettingsInformationPanel updated its readiness to ready after indexing!
  expect(afterBackground.settingsReadinessReason).toBe('ready');
  // Zero re-renders in all 9 workspace/action consumers and zero guard re-registrations!
  for (const name of allConsumerNames) {
    expect(afterBackground.renderCounts[name], `${name} should not re-render during background activity`).toBe(0);
  }
  for (const name of workspaceNames) {
    expect(afterBackground.guardRegistrations[name]).toBe(1);
    expect(afterBackground.guardCleanups[name] ?? 0).toBe(0);
  }
  expect(afterBackground.actionsIdentityChanges).toBe(0);

  // 3. Open GlobalSearchDialog and type multiple characters.
  await page.evaluate(() => window.profilerHarness!.openSearch());
  await expect(page.getByTestId('global-search-input')).toBeVisible();
  await page.getByTestId('global-search-input').fill('p');
  await page.getByTestId('global-search-input').fill('p5');
  await page.getByTestId('global-search-input').fill('p53');
  await expect(page.getByTestId('global-search-option').first()).toContainText('p53');

  const afterTyping = await page.evaluate(() => window.profilerHarness!.getMetrics());
  expect(afterTyping.executeSearchCallCount).toBeGreaterThan(0);
  // Zero re-renders across all 9 consumers while opening & typing in GlobalSearchDialog!
  for (const name of allConsumerNames) {
    expect(afterTyping.renderCounts[name], `${name} should not re-render while typing in search`).toBe(0);
  }
  for (const name of workspaceNames) {
    expect(afterTyping.guardRegistrations[name]).toBe(1);
    expect(afterTyping.guardCleanups[name] ?? 0).toBe(0);
  }
  expect(afterTyping.actionsIdentityChanges).toBe(0);

  // 4. Close search dialog and verify guard cleanups still 0 until unmount.
  await page.evaluate(() => window.profilerHarness!.closeSearch());
  await expect(page.getByTestId('global-search-input')).toBeHidden();
  await page.evaluate(() => window.profilerHarness!.unmountWorkspaces());
  await page.waitForTimeout(50);

  const afterUnmount = await page.evaluate(() => window.profilerHarness!.getMetrics());
  for (const name of workspaceNames) {
    expect(afterUnmount.guardRegistrations[name]).toBe(1);
    expect(afterUnmount.guardCleanups[name]).toBe(1);
  }
});
