import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';
import type {} from '../browser/tf-ou01-semantic-interaction-harness';

// This uses the same Vite in-browser test-bundle pattern as matcher-browser.spec.ts.
// The intercepted HTML is test-owned and never served by the application.
async function setup(page: Page) {
  const root = process.cwd();
  const fixtureUrl = 'http://127.0.0.1:3100/__slice29_fixture__.html';
  const unexpected: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    if (route.request().url() === fixtureUrl) {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><head><link rel="icon" href="data:,"></head><body><div id="fixture-root"></div></body></html>' });
    } else {
      unexpected.push(route.request().url());
      await route.abort();
    }
  });
  await page.goto(fixtureUrl);
  const bundle = await build({
    configFile: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: {
      '@': path.resolve(root, 'src'),
      'next/navigation': path.resolve(root, 'tests/browser/tf-ou01-semantic-navigation.ts'),
      'next/link': path.resolve(root, 'tests/browser/tf-ou01-semantic-navigation.ts'),
    } },
    plugins: [{
      name: 'slice29-forbid-real-transformers',
      enforce: 'pre',
      resolveId(id) { return id === '@huggingface/transformers' ? '\0slice29-forbidden-transformers' : null; },
      load(id) { return id === '\0slice29-forbidden-transformers' ? 'export {};' : null; },
    }],
    build: { write: false, minify: false, lib: {
      entry: path.resolve(root, 'tests/browser/tf-ou01-semantic-interaction-harness.tsx'),
      formats: ['iife'], name: 'TermForgeSemanticHarness', fileName: () => 'slice29.js',
    } },
  });
  const output = Array.isArray(bundle) ? bundle[0] : bundle;
  if (!('output' in output)) throw new Error('Expected Vite bundle');
  const chunk = output.output.find(item => item.type === 'chunk' && item.isEntry);
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing Slice 29 bundle');
  await page.addScriptTag({ content: chunk.code });
  const exported = await page.evaluate(() => typeof window.TermForgeSemanticHarness?.mount === 'function');
  expect(exported, 'Semantic fixture startup errors: ' + errors.join('\n')).toBe(true);
  expect(errors, 'Semantic fixture must initialize without page errors').toEqual([]);
  await page.evaluate(async () => { window.slice29 = await window.TermForgeSemanticHarness.mount(); });
  return { unexpected, errors };
}
const inspect = (page: Page) => page.evaluate(() => window.slice29.inspect());
const probe = (page: Page) => page.getByTestId('slice29-probe').textContent().then(text => JSON.parse(text!));
const waitQuery = async (page: Page, text: string) => {
  await expect.poll(async () => (await inspect(page)).queries.filter(q => q.text === text && !q.settled).length).toBe(1);
};
const release = (page: Page, text: string, outcome: 'ok'|'fail'|'wrong-backend'|'wrong-task' = 'ok') =>
  page.evaluate(({text, outcome}) => window.slice29.release(text, outcome), {text, outcome});
const open = (page: Page) => page.getByTestId('global-search-trigger').click();
const close = (page: Page) => page.getByTestId('global-search-close').click();
const settingsToggle = (page: Page) => page.getByTestId('settings-semantic-toggle');
const headerToggle = (page: Page) => page.getByTestId('global-search-semantic-toggle');
const input = (page: Page) => page.getByTestId('global-search-input');
const readiness = (page: Page) => page.getByTestId('settings-search-readiness');
const mode = (page: Page) => page.getByTestId('global-search-mode-bar');

test('Slice 29 mounted shared preference, partial/ready retrieval and exact scientific priority (synthetic runtime)', async ({page}) => {
  test.setTimeout(120_000);
  const evidence = await setup(page);
  await expect(readiness(page)).toHaveAttribute('data-readiness', 'partial');
  await expect(settingsToggle(page)).toBeEnabled();
  await expect(settingsToggle(page)).not.toBeChecked();
  const baseline = await inspect(page);
  expect(baseline.indexStatus).toBe('partial');
  expect(baseline.storedKeys).toHaveLength(5);
  await page.getByTestId('slice29-draft').fill('SYNTHETIC p53 CD4+');
  await open(page);
  await input(page).fill('p53');
  await expect(mode(page)).toContainText('Exact & lexical search');
  await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
  await close(page);
  expect((await inspect(page)).queryInvocations).toBe(0);
  await settingsToggle(page).check();
  await open(page);
  await expect(headerToggle(page)).toBeChecked();
  await expect(page.getByTestId('global-search-live-status')).toHaveText('Enter a scientific term, translation or abbreviation.');
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness', 'partial');
  expect((await inspect(page)).queries).toEqual([]);
  await headerToggle(page).uncheck();
  await close(page);
  await expect(settingsToggle(page)).not.toBeChecked();
  await settingsToggle(page).check();
  // Actual shell link, test-only pathname/router seam; not a Next routing test.
  await page.getByRole('navigation').getByRole('link', {name:'Home', exact:true}).click();
  await expect(page.getByTestId('slice29-route')).toHaveText('/');
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.locator('html')).toHaveAttribute('lang','tr');
  await page.getByRole('navigation').getByRole('link', {name:'Ayarlar', exact:true}).click();
  await expect(settingsToggle(page)).toBeChecked();
  await expect(page.getByTestId('slice29-draft')).toHaveValue('SYNTHETIC p53 CD4+');
  expect((await inspect(page)).queries).toEqual([]);
  await open(page);
  await input(page).fill('saline cellular dehydration response');
  await waitQuery(page, 'saline cellular dehydration response');
  await expect(mode(page)).toContainText('Tam ve sözcüksel arama');
  await expect(page.getByTestId('global-search-live-status')).toContainText('eşleşmeden');
  await expect(page.getByTestId('global-search-live-status')).toContainText('Tam ve sözcüksel arama');
  await expect(page.getByTestId('global-search-fallback-reason')).toContainText('Yerel sorgu hazırlanıyor');
  // Programmatic click on actual locale control in this unstyled fixture, not
  // a claim that the production modal permits clicking outside its boundary.
  await page.getByTestId('ui-locale-en').evaluate(el => (el as HTMLButtonElement).click());
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  expect((await inspect(page)).queries).toEqual([{text:'saline cellular dehydration response',aborted:false,settled:false}]);
  await release(page, 'saline cellular dehydration response');
  await expect(mode(page)).toContainText('Exact, lexical & semantic assistance');
  await expect.poll(async () => (await probe(page)).mode).toBe('hybrid-rrf');
  await expect(page.getByTestId('global-search-live-status')).toContainText('Exact, lexical & semantic assistance');
  expect((await probe(page)).coverage.denseIndexedCount).toBe(5);
  expect((await probe(page)).items.some((item: {title:string;denseRank:number|null}) =>
    item.title.includes('osmotic stress') && item.denseRank !== null)).toBe(true);
  await headerToggle(page).uncheck();
  await expect(mode(page)).toContainText('Exact & lexical search');
  await expect(page.getByTestId('global-search-option')).toHaveCount(0);
  await close(page);
  await expect(settingsToggle(page)).not.toBeChecked();
  expect(await inspect(page)).toMatchObject({
    docCalls:baseline.docCalls, derivedWrites:baseline.derivedWrites, queryInvocations:1,
    storedKeys:baseline.storedKeys, snapshotUnchanged:true, unexpectedModelActions:0,
  });
  await page.evaluate(() => window.slice29.retry());
  await expect(readiness(page)).toHaveAttribute('data-readiness','ready');
  await expect(settingsToggle(page)).not.toBeChecked();
  await open(page);
  await headerToggle(page).check();
  await input(page).fill('p53');
  await waitQuery(page,'p53');
  await release(page,'p53');
  await expect(mode(page)).toContainText('Exact, lexical & semantic assistance');
  await expect.poll(async () => (await probe(page)).items[0]?.surface).toBe('p53');
  expect((await probe(page)).coverage.denseIndexedCount).toBe(6);
  expect((await probe(page)).items.some((item: {title:string;denseRank:number|null}) => item.title === 'P53' && item.denseRank === 1)).toBe(true);
  await close(page);
  await expect(settingsToggle(page)).toBeChecked();
  expect(await inspect(page)).toMatchObject({snapshotUnchanged:true,unexpectedModelActions:0});
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['termforge.ui-locale.v1']);
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(evidence.unexpected).toEqual([]);
  expect(evidence.errors).toEqual([]);
  await page.evaluate(() => window.slice29.dispose());
});

test('Slice 29 mounted stale completion, incompatible query and unavailable fallback (synthetic runtime)', async ({page}) => {
  test.setTimeout(120_000);
  const evidence = await setup(page);
  await expect(readiness(page)).toHaveAttribute('data-readiness','partial');
  await settingsToggle(page).check();
  await open(page);
  await input(page).fill('obsolete saline query');
  await waitQuery(page,'obsolete saline query');
  await input(page).fill('p53');
  await waitQuery(page,'p53');
  expect((await inspect(page)).queries[0]?.aborted).toBe(true);
  await release(page,'p53');
  await expect(mode(page)).toContainText('Exact, lexical & semantic assistance');
  const current = await probe(page);
  await release(page,'obsolete saline query');
  expect(await probe(page)).toEqual(current);

  await input(page).fill('P53');
  await waitQuery(page,'P53');
  await release(page,'P53','wrong-backend');
  await expect(mode(page)).toContainText('Exact & lexical search');
  await expect(page.getByTestId('global-search-fallback-reason')).toContainText('Local semantic query failed');
  await expect(page.getByTestId('global-search-option').first()).toContainText('P53');

  await input(page).fill('saline wrong task');
  await waitQuery(page,'saline wrong task');
  await release(page,'saline wrong task','wrong-task');
  await expect(page.getByTestId('global-search-fallback-reason')).toContainText('Local semantic query failed');
  await expect(mode(page)).toContainText('Exact & lexical search');
  await input(page).fill('p53 failure');
  await waitQuery(page,'p53 failure');
  await release(page,'p53 failure','fail');
  await expect(page.getByTestId('global-search-fallback-reason')).toContainText('Local semantic query failed');
  await expect(mode(page)).toContainText('Exact & lexical search');
  await input(page).fill('CD4+');
  await waitQuery(page,'CD4+');
  await close(page);
  expect((await inspect(page)).queries.find(q => q.text === 'CD4+')?.aborted).toBe(true);
  await release(page,'CD4+','fail');
  await open(page);
  await expect(input(page)).toHaveValue('');
  await expect(headerToggle(page)).toBeChecked();

  await input(page).fill('saline revision change');
  await waitQuery(page,'saline revision change');
  await page.evaluate(() => window.slice29.advanceRevision());
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness','index-stale');
  await expect(headerToggle(page)).toBeDisabled();
  await expect(headerToggle(page)).not.toBeChecked();
  await release(page,'saline revision change');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  await close(page);
  await page.evaluate(() => window.slice29.reconcile());
  await expect(readiness(page)).toHaveAttribute('data-readiness','partial');
  await expect(settingsToggle(page)).not.toBeChecked();
  await settingsToggle(page).check();
  await open(page);
  await input(page).fill('saline backend change');
  await waitQuery(page,'saline backend change');
  await page.evaluate(() => window.slice29.switchBackend());
  await expect(headerToggle(page)).toBeDisabled();
  await expect(headerToggle(page)).not.toBeChecked();
  await release(page,'saline backend change');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  await close(page);
  await expect(readiness(page)).toHaveAttribute('data-readiness','index-required');
  await page.evaluate(() => window.slice29.retry());
  await expect(readiness(page)).toHaveAttribute('data-readiness','ready');
  await settingsToggle(page).check();
  await open(page);
  await input(page).fill('saline generation change');
  await waitQuery(page,'saline generation change');
  await page.evaluate(() => window.slice29.advanceGeneration());
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness','index-stale');
  await expect(headerToggle(page)).toBeDisabled();
  await release(page,'saline generation change');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  await close(page);
  await page.evaluate(() => window.slice29.beginBusy());
  await expect(readiness(page)).toHaveAttribute('data-readiness','index-busy');
  await expect(settingsToggle(page)).toBeDisabled();
  await page.evaluate(() => window.slice29.finishBusy());
  await expect(readiness(page)).not.toHaveAttribute('data-readiness','index-busy');
  await page.evaluate(() => window.slice29.rejectRead());
  await expect(readiness(page)).toHaveAttribute('data-readiness','index-error');
  await expect(settingsToggle(page)).toBeDisabled();
  await page.evaluate(() => window.slice29.clear());
  await expect(readiness(page)).toHaveAttribute('data-readiness','inventory-unknown');
  await page.evaluate(() => window.slice29.reconcile());
  await expect(readiness(page)).toHaveAttribute('data-readiness','index-required');
  await page.evaluate(async () => { window.slice29.empty(); await window.slice29.reconcile(); });
  await expect(readiness(page)).toHaveAttribute('data-readiness','empty');
  await expect(settingsToggle(page)).toBeDisabled();
  await page.evaluate(() => window.slice29.unload());
  await expect(readiness(page)).toHaveAttribute('data-readiness','load-required');
  expect(await inspect(page)).toMatchObject({unexpectedModelActions:0,revision:9});
  expect(evidence.unexpected).toEqual([]);
  expect(evidence.errors).toEqual([]);
  await page.evaluate(() => window.slice29.dispose());
});

test('Slice 29 integrity: source identity, digest, membership and Phrasebank-only coverage (synthetic runtime)', async ({page}) => {
  test.setTimeout(120_000);
  const evidence = await setup(page);
  await expect(readiness(page)).toHaveAttribute('data-readiness','partial');
  await page.evaluate(() => window.slice29.retry());
  await expect(readiness(page)).toHaveAttribute('data-readiness','ready');
  const baseline = await inspect(page);
  expect(baseline.storedKeys).toHaveLength(6);
  await settingsToggle(page).check();
  await open(page);
  await input(page).fill('saline source generation');
  await waitQuery(page,'saline source generation');
  await page.evaluate(() => window.slice29.changeModelSource());
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness','runtime-stale');
  await expect(headerToggle(page)).toBeDisabled();
  await expect(headerToggle(page)).not.toBeChecked();
  expect((await inspect(page)).queries.find(q => q.text === 'saline source generation')?.aborted).toBe(true);
  await release(page,'saline source generation');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  // Explicit synthetic reload: compatible document vectors may be reused across
  // source generation changes. User opt-in must not be silently restored.
  await page.evaluate(() => window.slice29.reloadModelSource());
  await expect(headerToggle(page)).toBeEnabled();
  await expect(headerToggle(page)).not.toBeChecked();
  expect((await inspect(page)).queryInvocations).toBe(1);
  await headerToggle(page).check();
  await waitQuery(page,'saline source generation');
  await release(page,'saline source generation');
  await expect(mode(page)).toContainText('Exact, lexical & semantic assistance');
  await close(page);
  expect(await inspect(page)).toMatchObject({docCalls:baseline.docCalls,derivedWrites:baseline.derivedWrites,storedKeys:baseline.storedKeys,snapshotUnchanged:true});

  // Hold a real in-flight query while reconciliation removes one corrupt member.
  // The final ready -> partial transition can be batched into a single React render.
  await open(page);
  await input(page).fill('saline digest change');
  await waitQuery(page,'saline digest change');
  await expect(headerToggle(page)).toBeChecked();
  const badKey = await page.evaluate(() => window.slice29.tamperDigest());
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness','partial');
  await expect(headerToggle(page)).toBeEnabled();
  await expect(headerToggle(page)).not.toBeChecked();
  expect((await inspect(page)).queries.find(q => q.text === 'saline digest change')?.aborted).toBe(true);
  await release(page,'saline digest change');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  await close(page);
  await expect(readiness(page)).toHaveAttribute('data-readiness','partial');
  await expect(settingsToggle(page)).not.toBeChecked();
  const afterDigest = await inspect(page);
  expect(afterDigest.storedKeys).toHaveLength(5);
  expect(afterDigest.lexiconIndexed).toBe(5);
  expect(afterDigest.storedKeys).not.toContain(badKey);
  expect(afterDigest.orphanedRowsDeleted).toBeGreaterThan(0);
  expect(afterDigest.docCalls).toBe(baseline.docCalls);
  await settingsToggle(page).check();
  await open(page);
  await input(page).fill('saline after reviewed partial coverage');
  await waitQuery(page,'saline after reviewed partial coverage');
  await release(page,'saline after reviewed partial coverage');
  await expect(mode(page)).toContainText('Exact, lexical & semantic assistance');
  expect((await probe(page)).coverage.denseIndexedCount).toBe(5);
  await input(page).fill('saline membership change');
  await waitQuery(page,'saline membership change');
  await page.evaluate(() => window.slice29.removeRamMember());
  await expect(page.getByTestId('global-search-readiness')).toHaveAttribute('data-readiness','index-stale');
  await expect(headerToggle(page)).toBeDisabled();
  await release(page,'saline membership change');
  await expect(mode(page)).toContainText('Exact & lexical search');
  expect((await probe(page)).status.activeQueryMatchedVector).toBe(false);
  await close(page);
  await page.evaluate(() => window.slice29.reconcile());
  await expect(readiness(page)).toHaveAttribute('data-readiness','partial');
  await expect(settingsToggle(page)).not.toBeChecked();

  await page.evaluate(() => window.slice29.buildPhrasebankOnly());
  await expect(readiness(page)).toHaveAttribute('data-readiness','index-required');
  const phraseOnly = await inspect(page);
  expect(phraseOnly.lexiconIndexed).toBe(0);
  expect(phraseOnly.phrasebankIndexed).toBe(1);
  expect(phraseOnly.storedKeys).toHaveLength(1);
  await expect(settingsToggle(page)).toBeDisabled();
  await open(page);
  await expect(headerToggle(page)).toBeDisabled();
  await input(page).fill('p53');
  await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
  await expect(mode(page)).toContainText('Exact & lexical search');
  await input(page).fill('Samples were equilibrated prior to spectral quantification');
  await expect(page.getByTestId('global-search-option')).toHaveCount(0);
  await close(page);
  expect((await inspect(page)).queryInvocations).toBe(phraseOnly.queryInvocations);
  await page.evaluate(() => window.slice29.makeLibraryUnavailable());
  await expect(readiness(page)).toHaveAttribute('data-readiness','library-unavailable');
  await expect(settingsToggle(page)).toBeDisabled();
  await open(page);
  await input(page).fill('p53');
  await expect(page.getByTestId('global-search-availability-notice')).toBeVisible();
  await expect(page.getByTestId('global-search-option')).toHaveCount(0);
  await close(page);
  expect(await inspect(page)).toMatchObject({snapshotUnchanged:true,unexpectedModelActions:0});
  expect(evidence.unexpected).toEqual([]);
  expect(evidence.errors).toEqual([]);
  await page.evaluate(() => window.slice29.dispose());
});
