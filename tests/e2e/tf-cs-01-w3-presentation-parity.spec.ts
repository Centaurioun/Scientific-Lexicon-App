import { expect, test } from '@playwright/test';
import { APPROVED_SYNTHETIC_IMPORT_FIXTURES } from '../../src/domain/delimited-intake';

test.describe('TF-CS-01 W3 — Mounted Presentation Boundary Parity (EN/TR, Mobile/Desktop, Zero Authority Drift)', () => {
  test('Discover & Inspector (F25/F24): single run survives scientific quality filter, layout switches, locale switch, and mobile viewport with zero extra analyze/network calls', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const unexpectedRequests: string[] = [];
    const source = 'Periodontal ligament cells express TNF-α, IL-1β, and CD4+ in gingival crevicular fluid.';
    await page.addInitScript((passage) => {
      const post = Worker.prototype.postMessage;
      let calls = 0;
      Worker.prototype.postMessage = function(message, options?: StructuredSerializeOptions | Transferable[]) {
        if (message?.text === passage) document.documentElement.dataset.analysisCalls = String(++calls);
        Reflect.apply(post, this, [message, options]);
      };
    }, source);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/extraction');
    const appOrigin = new URL(page.url()).origin;

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      const url = req.url();
      if ((new URL(url).origin !== appOrigin && !url.startsWith('blob:') && !url.startsWith('data:')) ||
          (req.method() === 'POST' && new URL(url).pathname.startsWith('/api/ai-review/'))) {
        unexpectedRequests.push(url);
      }
    });

    await page.getByLabel('Scientific source text').fill(source);
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.locator('#candidate-review-heading')).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-analysis-calls', '1');
    const selection = page.getByTestId('select-review-group-CD4+');
    await selection.check();
    const selectedCard = page.getByTestId('review-group-card').filter({ has: selection });
    const key = await selectedCard.getAttribute('data-group-key');
    // The group key includes the original extraction run identifier.
    expect(JSON.parse(key!)[1]).toBeTruthy();

    await page.getByTestId('discovery-options').locator(':scope > summary').click();
    const total = page.getByTestId('occurrence-total');
    await expect(total).toBeVisible();
    const initialOccurrences = await total.innerText();
    const workbench = page.getByTestId('discover-review-workbench');
    await expect(workbench).toHaveAttribute('data-layout', 'research');

    // F25 DiscoverScientificControlsView: display quality filter & priority toggle without re-analysis
    await expect(page.getByTestId('scientific-quality-and-embedding-bar')).toBeVisible();
    await page
      .getByTestId('scientific-quality-filter-select')
      .selectOption('scientific-and-symbols-only');
    await expect(total).toHaveText(initialOccurrences);
    await page.getByTestId('prioritize-scientific-quality-checkbox').uncheck();
    await page.getByTestId('scientific-quality-filter-select').selectOption('all');
    await expect(total).toHaveText(initialOccurrences);

    // F25 layout switches preserve single analysis run
    await page.getByTestId('discover-mode-reading-btn').click();
    await expect(workbench).toHaveAttribute('data-layout', 'reading');
    await expect(total).toHaveText(initialOccurrences);
    await page.getByTestId('discover-layout-research-btn').click();
    await expect(workbench).toHaveAttribute('data-layout', 'research');

    await page.getByTestId('term-inspector').locator(':scope > summary').click();
    // F24 DiscoverScientificQualityView & DiscoverSemanticResultsView remain coherent across TR/EN locale switch and narrow viewport
    await expect(page.getByTestId('discover-contextual-inspector')).toBeVisible();
    await expect(page.getByTestId('inspector-semantic-matches')).toBeVisible();
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(total).toHaveText(initialOccurrences);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('scientific-quality-and-embedding-bar')).toBeVisible();
    await page.getByTestId('ui-locale-en').click();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
    await expect(selectedCard).toHaveAttribute('data-group-key', key!);
    await expect(selection).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-analysis-calls', '1');

    expect(consoleErrors).toEqual([]);
    expect(unexpectedRequests).toEqual([]);
  });

  test('Staging Collections & G05 Panel (F19/F20): synthetic load, filter/inspect parity, immutable original vs isolated working edit, and approval/backup disabled gates', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/exchange');
    await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collections-workspace')).toBeVisible();

    await page.getByTestId('staging-create-collection-input').fill('W3 Parity Staging Collection');
    await page.getByTestId('staging-create-collection-btn').click();
    await expect(page.getByTestId('staging-intake-panel')).toBeVisible();

    await page.getByTestId('staging-load-g04-cases-btn').click();
    await expect(page.getByTestId('staging-column-mapper')).toBeVisible();
    await page.getByTestId('staging-import-append-btn').click();

    // F19 StagingReconciliationMetricsView & StagingCollectionReconciliationTableView
    await expect(page.getByTestId('staging-reconciliation-metrics')).toContainText('16');
    await expect(page.getByTestId('staging-reconciliation-table')).toBeVisible();

    // F19 StagingRowEvidenceView: immutable original stays isolated from working edit
    await page.getByTestId('staging-inspect-row-4').click();
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');
    await page.getByTestId('staging-work-tr-input').fill('Klinik ataşman kaybı (W3 test)');
    const workingRow = page.getByTestId('staging-row-4');
    await expect(workingRow).toContainText('Klinik bağlantı kaybı');
    await expect(workingRow).not.toContainText('Klinik ataşman kaybı (W3 test)');
    await page.getByTestId('staging-save-working-btn').click();
    await expect(workingRow).toContainText('Klinik ataşman kaybı (W3 test)');
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');
    await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

    // F20 StagingAiScopeView & StagingPromotionPreviewView: keyboard/ARIA & backup gate disabled before explicit confirmation
    await expect(page.getByTestId('staging-ai-review-panel')).toBeVisible();
    await expect(page.getByTestId('staging-ai-scope-select')).toBeVisible();
    await expect(page.getByTestId('staging-promotion-metrics')).toBeVisible();
    await expect(page.getByTestId('staging-promotion-execute-btn')).toBeDisabled();
    await expect(page.getByTestId('staging-promotion-confirm-checkbox')).toBeDisabled();

    // Locale switch EN -> TR -> EN preserves working value & row inspection state
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');
    await expect(page.getByTestId('staging-work-tr-input')).toHaveValue('Klinik ataşman kaybı (W3 test)');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('staging-reconciliation-table')).toBeVisible();
    await page.getByTestId('ui-locale-en').click();

    expect(consoleErrors).toEqual([]);
  });

  test('Enrichment & Saved Lexicon AI Review (F16/F28): target/packet/response gates and controlled scope/inbox filters without unauthorized writes', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/exchange');

    const bilingualFixture = APPROVED_SYNTHETIC_IMPORT_FIXTURES.find(
      (f) => f.id === 'synth-bilingual-dirty-csv-v1',
    )!;
    await expect(page.getByTestId('synthetic-delimited-file-input')).toBeEnabled();
    await page.getByTestId('synthetic-delimited-file-input').setInputFiles({
      name: bilingualFixture.filename,
      mimeType: 'text/csv',
      buffer: Buffer.from(bilingualFixture.rawText, 'utf8'),
    });
    await page.getByTestId('build-import-proposal-btn').click();
    const importBackupPromise = page.waitForEvent('download');
    await page.getByTestId('offer-precommit-backup-btn').click();
    await importBackupPromise;
    await page.getByTestId('precommit-ack-checkbox').check();
    await page.getByTestId('approve-apply-import-btn').click();
    await expect(page.getByTestId('import-commit-notice')).toContainText(/library revision 1/i);

    // F16 EnrichmentWorkspace views
    await page.getByTestId('nav-enrichment-link').click();
    await expect(page).toHaveURL(/\/enrichment/);
    await page.getByLabel('Search concept ID or form').fill('p53');
    await page.locator('input[data-testid^="select-target-"]').first().check();
    await expect(page.getByTestId('selected-targets-count')).toContainText('1 selected');

    // F16 EnrichmentEvidenceExchangeView: consent gates packet download
    await page.getByTestId('lookup-source-btn').click();
    await expect(page.getByTestId('f3-source-results')).toContainText('tümör baskılayıcı p53');
    await page.getByTestId('build-packet-btn').click();
    await expect(page.getByTestId('f4-packet-preview')).toBeVisible();
    await expect(page.getByTestId('download-packet-btn')).toBeDisabled();
    await page.getByTestId('packet-consent-checkbox').check();
    await expect(page.getByTestId('download-packet-btn')).toBeEnabled();

    // F16 EnrichmentComparisonView: 3/3 comparison, zero canonical mutation prior to commit
    await page.getByTestId('simulate-responses-btn').click();
    await expect(page.getByTestId('f6-comparison-panel')).toBeVisible();
    await expect(page.getByTestId('f6-responded-count')).toContainText('3 / 3');
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');

    // F28 SavedLexiconAiReviewPanel views (/library -> Review with AI)
    await page.goto('/library');
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('saved-review-scope-select').selectOption('explicit-all');
    await page.getByTestId('saved-review-preset-25').click();
    await expect(page.getByTestId('saved-review-preset-25')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('saved-review-exclude-covered-checkbox').uncheck();
    await expect(page.getByTestId('shared-review-inbox-counts')).toBeVisible();
    await page.getByTestId('inbox-source-filter').selectOption('saved-lexicon');
    await expect(page.getByTestId('saved-review-apply-canonical-btn')).toBeDisabled();

    // Locale switch EN -> TR preserves panel visibility and canonical Rev 1
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible();
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');

    expect(consoleErrors).toEqual([]);
  });

  test('Phrasebank & Academic Studio Advisory (F31/F34): section filter, folded toggle, tab/locale preservation, and local/LLM panels across viewports', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/phrasebank');
    await page.getByTestId('load-synthetic-sample-btn').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');

    // F31 PhrasebankFilterView & PhrasebankRegisterView & PhrasebankContextResultsView
    const searchInput = page.getByTestId('phrase-search-input');
    await searchInput.fill('p53');
    await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(1);
    await page.getByTestId('advisory-folded-search-toggle').check();
    await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(2);
    await expect(page.getByTestId('phrasebank-contextual-retrieval-panel')).toBeVisible();
    await page.getByTestId('advisory-folded-search-toggle').uncheck();

    // Locale & tab switches preserve Rev 1 session state
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
    await page.getByTestId('tab-editorial').click();
    await page.getByTestId('tab-phrases').click();
    await expect(page.getByTestId('phrase-search-input')).toHaveValue('p53');
    await page.getByTestId('ui-locale-en').click();

    // F34 ContextualLlmAdvisoryPanel (StudioLocalContextResultsView + outbound consent gate)
    await page.goto('/writing-qa');
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('studio-local-focused-context-panel')).toBeVisible();
    await expect(page.getByTestId('studio-local-terminology-list')).toBeVisible();
    await page.getByTestId('toggle-studio-llm-advisory-btn').click();
    await expect(page.getByTestId('studio-llm-advisory-drawer')).toBeVisible();
    await expect(page.getByTestId('request-studio-llm-advisory-btn')).toBeDisabled();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('studio-local-terminology-list')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
