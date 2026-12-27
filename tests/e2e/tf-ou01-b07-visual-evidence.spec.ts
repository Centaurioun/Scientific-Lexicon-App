import { writeFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { APPROVED_SYNTHETIC_IMPORT_FIXTURES } from '../../src/domain/delimited-intake';

// Actual application routes and CSS, in disposable Playwright browser contexts.
// Evidence capture only: no golden screenshot baseline, external AI, model
// downloads, private documents or changes to the native qualification workflow.
type Locale = 'en' | 'tr';
const widths = [1440, 1280, 390] as const;
const locales: readonly Locale[] = ['en', 'tr'];
type Scene = {
  name: string;
  anchor: (locale: Locale) => Locator;
  prepare?: (locale: Locale) => Promise<void>;
  cleanup?: () => Promise<void>;
};

async function visualJourney(page: Page, info: TestInfo, body: (capture: (scene: Scene) => Promise<void>) => Promise<void>) {
  test.setTimeout(240_000);
  const manifest: object[] = [];
  const external: string[] = [];
  const prohibited: string[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const origin = new URL(String(info.project.use.baseURL)).origin;
  page.on('request', request => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin) external.push(url.origin);
    if (/^\/api\/(local-model\/(asset|manage|ort-runtime)|ai-review\/(gemini|chatgpt|claude)|embeddings\/|writing-qa\/advisory)/.test(url.pathname)) prohibited.push(url.pathname);
  });
  page.on('pageerror', error => pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  const setLocale = async (locale: Locale) => {
    await page.getByTestId('ui-locale-' + locale).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByTestId('ui-locale-' + locale)).toHaveAttribute('aria-pressed', 'true');
  };
  async function capture(scene: Scene) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const locale of locales) {
        await setLocale(locale);
        await scene.prepare?.(locale);
        const anchor = scene.anchor(locale);
        await expect(anchor).toBeVisible();
        await page.evaluate(async () => { await document.fonts.ready; window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); });
        const main = await page.locator('main').boundingBox();
        const rail = width >= 1100 ? await page.getByTestId('workspace-navigation-rail').boundingBox() : null;
        const layout = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          content: document.documentElement.scrollWidth,
          pageHeight: document.documentElement.scrollHeight,
          scrollY: window.scrollY,
        }));
        const file = 'visual-' + scene.name + '-' + locale + '-' + width + '.png';
        await page.screenshot({ path: info.outputPath(file), animations: 'disabled', caret: 'hide' });
        manifest.push({ scene: scene.name, locale, width, height: 900, file, main, rail, ...layout });
        // Keep the existing containment contract; retain evidence even when a new
        // populated/translated layout violates it. Document-wide overflow is a
        // review measurement, not an invented WCAG or screenshot pass threshold.
        expect.soft(Boolean(main && main.x >= (rail ? rail.x + rail.width - 1 : 0) && main.x + main.width <= width + 1),
          scene.name + ' ' + locale + ' main containment at ' + width).toBe(true);
        const bounds = await anchor.boundingBox();
        if (bounds && (bounds.y < 0 || bounds.y + Math.min(bounds.height, 160) > 900)) {
          await anchor.evaluate(el => el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }));
          const detail = 'visual-' + scene.name + '-' + locale + '-' + width + '-detail.png';
          await page.screenshot({ path: info.outputPath(detail), animations: 'disabled', caret: 'hide' });
          manifest.push({ scene: scene.name, locale, width, height: 900, file: detail, detail: true,
            scrollY: await page.evaluate(() => window.scrollY) });
        }
        await scene.cleanup?.();
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await setLocale('en');
    await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  }
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await body(capture);
    expect(external).toEqual([]);
    expect(prohibited).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    await writeFile(info.outputPath('visual-manifest.json'), JSON.stringify({
      synthetic: true, renderer: 'actual Next application, locked Chromium', origin,
      observations: manifest, external, prohibited, pageErrors, consoleErrors,
    }, null, 2));
  }
}

test('B07 visual evidence: all nine default workspaces in EN/TR at three widths', async ({ page }, info) => {
  await visualJourney(page, info, async capture => {
    const scenes: (Scene & { route: string })[] = [
      { route: '/', name: 'home-default', anchor: () => page.getByTestId('home-card-discover') },
      { route: '/extraction', name: 'discover-input', anchor: () => page.locator('#source-text-area') },
      { route: '/library', name: 'lexicon-empty', anchor: locale => locale === 'en'
          ? page.getByRole('heading', { name: 'Your terminology library is empty', exact: true })
          : page.getByRole('heading', { name: "Terim sözlüğünüz boş", exact: true }) },
      { route: '/enrichment', name: 'review-default', anchor: () => page.getByTestId('wp04-synthetic-gate-banner') },
      { route: '/writing-qa', name: 'manuscript-input', anchor: () => page.getByTestId('qa-single-textarea') },
      { route: '/phrasebank', name: 'phrasebank-empty', anchor: () => page.getByTestId('phrasebank-empty-state') },
      { route: '/turkish', name: 'turkish-input', anchor: () => page.getByTestId('tr-text-input') },
      { route: '/exchange', name: 'data-import-default',
        anchor: () => page.getByTestId('data-operations-panel'),
        prepare: async locale => {
          const panel = page.getByTestId('data-operations-panel');
          await expect(page.getByTestId('g4-synthetic-gate-badge')).toHaveText(
            locale === 'en' ? 'Approved test examples only' : 'Yalnızca onaylı test örnekleri');
          await expect(page.getByTestId('generated-test-data-description')).toContainText(
            locale === 'en' ? 'Uploads remain limited to approved test files.' : 'Yüklemeler yalnızca onaylı test dosyalarıyla sınırlıdır.');
          const upload = page.getByTestId('synthetic-delimited-file-input');
          await expect(upload).toHaveAccessibleName(locale === 'en'
            ? 'Upload approved test file (.csv / .tsv, max. 2 MiB)'
            : 'Onaylı test dosyasını yükle (.csv / .tsv, en fazla 2 MiB)');
          const details = page.getByTestId('generated-test-data-details');
          await expect(details).not.toHaveAttribute('open', '');
          await expect(details).toContainText('GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false');
          await expect(page.getByTestId('wp03-synthetic-only-banner')).toContainText('G4 NOT READY');
          expect(await panel.innerText()).not.toMatch(/WP03 E2|FC-B09|G4 NOT READY|GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED|&lt;=/);
        } },
      { route: '/settings', name: 'settings-general', anchor: () => page.getByTestId('global-search-settings-panel') },
    ];
    for (const scene of scenes) {
      await page.goto(scene.route);
      await expect(page.getByTestId('global-search-trigger')).toBeVisible();
      await capture(scene);
    }
  });
});

test('B07 visual evidence: populated Lexicon, search, Discover, and rejected input', async ({ page }, info) => {
  await visualJourney(page, info, async capture => {
    await page.goto('/library');
    for (const [i, term] of ['p53', 'P53', 'TNF-α', 'CD4+'].entries()) {
      await page.getByRole('button', { name: 'New concept', exact: true }).click();
      await page.getByLabel('Initial expression text').fill(term);
      await page.getByRole('button', { name: 'Preview change' }).click();
      await page.getByRole('button', { name: 'Approve and save' }).click();
      await expect(page.getByTestId('library-revision')).toContainText('Rev ' + (i + 1));
    }
    const rows = page.getByTestId('lexicon-concept-row');
    await expect(rows).toHaveCount(4);
    await rows.getByRole('button', { name: 'p53', exact: true }).click();
    await expect(page.getByTestId('lexicon-inspector-title')).toHaveText('p53');
    await capture({ name: 'lexicon-populated-inspector', anchor: () => page.getByTestId('focused-concept-banner') });
    await capture({
      name: 'term-search-exact',
      prepare: async () => {
        await page.getByTestId('global-search-trigger').click();
        await page.getByTestId('global-search-input').fill('p53');
        await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
        await expect(page.getByTestId('global-search-semantic-toggle')).toBeDisabled();
      },
      anchor: () => page.getByTestId('global-search-dialog'),
      cleanup: async () => { await page.keyboard.press('Escape'); await expect(page.getByTestId('global-search-dialog')).toBeHidden(); },
    });
    await page.getByTestId('lexicon-tab-graph').click();
    await capture({ name: 'lexicon-graph', anchor: () => page.getByTestId('lexicon-concept-graph-panel') });
    await page.goto('/extraction');
    const knownSource = 'Synthetic example: p53 and P53 are distinct forms. TNF-α and CD4+ appear in this test passage.';
    await page.locator('#source-text-area').fill(knownSource);
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('shortlist-known')).toHaveText('Already saved 4');
    await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 0');
    await expect(page.getByTestId('review-group-card')).toHaveCount(0);

    // Capture a populated list with a genuinely new target alongside the four saved terms.
    await page.reload();
    const source = knownSource + ' SYM7+.';
    await page.locator('#source-text-area').fill(source);
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await page.getByTestId('discovery-options').locator(':scope > summary').click();
    const total = page.getByTestId('occurrence-total');
    await expect(total).toBeVisible();
    const count = await total.innerText();
    await expect(page.getByTestId('shortlist-known')).toHaveText('Already saved 4');
    await expect(page.locator('.review-group-title')).toHaveText(['SYM7+']);
    await capture({ name: 'discover-populated', anchor: () => page.getByTestId('review-group-card').first() });
    await expect(total).toHaveText(count);
    await expect(page.locator('#source-text-area')).toHaveValue(source);
    await page.goto('/extraction');
    await page.locator('#source-text-area').fill(source);
    await page.locator('#txt-file-input').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Project-authored invalid test input') });
    await capture({ name: 'discover-format-error', anchor: locale => page.getByRole('alert').filter({
      hasText: locale === 'en' ? 'Unsupported source document format.' : 'Yalnızca UTF-8 TXT veya Markdown',
    }) });
    await expect(page.locator('#source-text-area')).toHaveValue(source);
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 4');
  });
});

test('B07 visual evidence: populated manuscript, alignment, Phrasebank and Turkish analysis', async ({ page }, info) => {
  await visualJourney(page, info, async capture => {
    await page.goto('/writing-qa');
    await page.getByTestId('toggle-synthetic-termbase-btn').click();
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-finding-row-protected-expression-review').first()).toContainText('pericementum');
    await capture({ name: 'manuscript-findings', anchor: () => page.getByTestId('qa-finding-row-protected-expression-review').first() });
    // Separate fresh task, no manuscript data carried across a full navigation.
    await page.goto('/writing-qa');
    await page.getByTestId('qa-mode-bilingual').click();
    await page.getByTestId('alignment-source').fill('English first.\n\nEnglish second.');
    await page.getByTestId('alignment-target').fill('Türkçe ilk.');
    await page.getByRole('button', { name: 'Propose paragraph alignment' }).click();
    await expect(page.getByTestId('alignment-alignment-0')).toContainText('heuristic');
    await capture({ name: 'translation-alignment', anchor: () => page.getByTestId('alignment-alignment-0') });
    await page.goto('/phrasebank');
    await page.getByTestId('load-synthetic-sample-btn').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
    await capture({ name: 'phrasebank-sample', anchor: () => page.getByTestId('phrase-list') });
    await page.goto('/turkish');
    await page.getByTestId('tr-enable-demo-btn').click();
    await page.getByTestId('tr-load-fixture-btn').click();
    await expect(page.getByTestId('tr-text-input')).toHaveValue(/periodontal bağ/);
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await page.getByTestId('tr-tab-morphology').click();
    await expect(page.getByTestId('tr-results-section')).toContainText('periodontal bağın');
    await capture({ name: 'turkish-morphology-hypotheses', anchor: () => page.getByTestId('tr-results-section') });
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');
  });
});

test('B07 visual evidence: staged synthetic intake, bounded review and unavailable Settings', async ({ page }, info) => {
  await visualJourney(page, info, async capture => {
    await page.goto('/exchange');
    const fixture = APPROVED_SYNTHETIC_IMPORT_FIXTURES.find(f => f.id === 'synth-bilingual-dirty-csv-v1')!;
    await expect(page.getByTestId('synthetic-delimited-file-input')).toBeEnabled();
    await page.getByTestId('synthetic-delimited-file-input').setInputFiles({
      name: fixture.filename, mimeType: 'text/csv', buffer: Buffer.from(fixture.rawText, 'utf8'),
    });
    await expect(page.getByTestId('staged-total-rows')).toHaveText('12');
    await page.getByTestId('build-import-proposal-btn').click();
    await capture({ name: 'data-import-proposal', anchor: () => page.getByTestId('planned-import-preview') });
    const download = page.waitForEvent('download');
    await page.getByTestId('offer-precommit-backup-btn').click();
    await download;
    await page.getByTestId('precommit-ack-checkbox').check();
    await page.getByTestId('approve-apply-import-btn').click();
    await expect(page.getByTestId('import-commit-notice')).toContainText(/library revision 1/i);
    await page.getByTestId('data-task-backup').click();
    await capture({ name: 'data-backup', anchor: () => page.getByTestId('backup-create-panel') });
    await page.getByTestId('nav-enrichment-link').click();
    await expect(page).toHaveURL(/\/enrichment$/);
    await page.getByLabel('Search concept ID or form').fill('p53');
    await page.locator('input[data-testid^="select-target-"]').first().check();
    await expect(page.getByTestId('selected-targets-count')).toContainText('1 selected');
    await capture({ name: 'terminology-review-selected', anchor: () => page.getByTestId('selected-targets-count') });
    await page.goto('/settings');
    await page.getByTestId('settings-section-local-model-settings').click();
    await capture({ name: 'settings-local-model', anchor: () => page.getByTestId('global-search-settings-panel') });
    await page.getByTestId('settings-section-semantic-index').click();
    await expect(page.getByTestId('semantic-index-build-btn')).toBeDisabled();
    await capture({ name: 'settings-index-unavailable', anchor: () => page.getByTestId('semantic-index-build-btn') });
    await page.getByTestId('settings-section-search-preferences').click();
    await expect(page.getByTestId('settings-semantic-toggle')).toBeDisabled();
    await capture({ name: 'settings-search-unavailable', anchor: () => page.getByTestId('settings-search-readiness') });
  });
});

test('B07 visual evidence: actual Lexicon loading UI during a blocked native IndexedDB open', async ({ page, context }, info) => {
  // Separate disposable browser context. A real IDB version upgrade blocked by
  // a held connection keeps the application's openExistingDatabase pending.
  // No production test hook, no fake DOM, no owner data and no release into the app.
  test.setTimeout(240_000);
  const blocker = await context.newPage();
  const url = new URL('/__tf_b07_idb_blocker__.html', String(info.project.use.baseURL)).href;
  await blocker.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Synthetic IDB blocker</title>' }));
  await blocker.goto(url);
  await blocker.evaluate(async () => {
    const name = 'termforge-library-v1'; // exact DEFAULT_LIBRARY_DB_NAME
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.onversionchange = () => { /* intentionally hold this test-only connection */ };
    window.addEventListener('pagehide', () => db.close(), { once: true });
    await new Promise<void>((resolve, reject) => {
      const upgrade = indexedDB.open(name, 2);
      upgrade.onblocked = () => resolve();
      upgrade.onerror = () => reject(upgrade.error);
      upgrade.onsuccess = () => { upgrade.result.close(); reject(new Error('Expected a blocked upgrade')); };
    });
  });
  try {
    await visualJourney(page, info, async capture => {
      await page.goto('/library');
      await capture({ name: 'lexicon-native-loading', anchor: locale => page.getByText(
        locale === 'en' ? 'Loading saved terminology…' : 'Kayıtlı terimler okunuyor…', { exact: true },
      ), prepare: async locale => {
        const editor = page.getByTestId('lexicon-editor-availability');
        await expect(editor).toHaveAttribute('data-editor-availability', 'loading');
        await expect(editor).toHaveAttribute('aria-busy', 'true');
        await expect(editor.getByRole('heading')).toHaveText(locale === 'en'
          ? 'Preparing terminology editor' : 'Terim düzenleyici hazırlanıyor');
        await expect(editor).not.toContainText(locale === 'en' ? 'Storage required' : 'Yerel depo gerekli');
        await expect(page.getByRole('button', { name: locale === 'en' ? 'New concept' : 'Yeni kavram', exact: true })).toBeDisabled();
      } });
      await expect(page.getByRole('button', { name: 'New concept', exact: true })).toBeDisabled();
    });
  } finally {
    // Close the app before releasing the blocked upgrade, so the deliberately
    // incomplete scratch DB never becomes an admitted canonical library.
    await page.close();
    await blocker.close();
  }
});
