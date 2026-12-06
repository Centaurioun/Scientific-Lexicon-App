import { expect, test } from '@playwright/test';

test.describe('WP07 S7 — Turkish & Mixed Analysis Workspace E2E', () => {
  test('navigates from /exchange to /turkish, runs empty-lexicon & TR/mixed analyses, highlights exact UTF-16 spans, blocks sentinel in default export, clears on reload, and preserves Rev 0', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('http://localhost:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    // 1. Navigate /exchange -> /turkish
    await page.goto('/exchange');
    await page.getByTestId('nav-turkish-link').click();
    await page.waitForURL('**/turkish');

    await expect(page.getByTestId('tr-boundary-banner')).toBeVisible();
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');

    // Toggle EN and back to TR
    await page.getByTestId('ui-locale-en').click();
    await expect(page.getByRole('heading', { level: 1, name: /Turkish Word Analysis/i })).toBeVisible();
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.getByRole('heading', { level: 1, name: /Türkçe Sözcük Analizi/i })).toBeVisible();

    // 2. Empty-lexicon unknown discovery
    await page.getByTestId('tr-text-input').fill('Sentetik iskele matrisi ve CD4+ yanıt profili tekrar incelendi.');
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await page.getByTestId('tr-tab-unknown').click();
    await expect(page.getByTestId('tr-results-section')).toContainText('Sentetik iskele matrisi');

    // 3. Load synthetic TR/mixed termbase + fixture + sentinel, verify exact + morphology + export privacy
    await page.getByTestId('tr-enable-demo-btn').click();
    await expect(page.getByTestId('tr-expr-count-tag')).toContainText('12 ifade');
    const replaceDraft = page.waitForEvent('dialog');
    const clickExample = page.getByTestId('tr-load-fixture-btn').click();
    const confirmation = await replaceDraft;
    expect(confirmation.type()).toBe('confirm');
    expect(confirmation.message()).toContain('değiştirilsin mi');
    await confirmation.accept();
    await clickExample;

    const rawSentinel = 'GIZLI_E2E_SENTINEL_CUMLE_7788';
    const currentText = await page.getByTestId('tr-text-input').inputValue();
    expect(currentText).toContain('periodontal bağ');
    await page.getByTestId('tr-text-input').fill(`${currentText}\n${rawSentinel}.`);

    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await expect(page.getByTestId('tr-highlighted-span')).toBeVisible();

    await page.getByTestId('tr-tab-exact').click();
    await expect(page.getByTestId('tr-results-section')).toContainText('periodontal bağ');
    await expect(page.getByTestId('tr-results-section')).toContainText('CD4+');

    await page.getByTestId('tr-tab-morphology').click();
    await expect(page.getByTestId('tr-results-section')).toContainText('periodontal bağın');
    await expect(page.getByTestId('tr-results-section')).toContainText('periodontal bağlarda');

    await page.getByTestId('tr-tab-coverage').click();
    await expect(page.getByTestId('tr-results-section')).toContainText("p53'ün");

    // 4. Default JSON export excludes unrequested raw sentence sentinel
    await page.getByTestId('tr-tab-export').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('tr-export-json-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^termforge-turkish-report-.*\.json$/);

    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    if (stream) {
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
    }
    const downloadedText = Buffer.concat(chunks).toString('utf8');
    expect(downloadedText).not.toContain(rawSentinel);
    const parsedExport = JSON.parse(downloadedText) as { format: string; metadata: { morphologyPolicyVersion: string } };
    expect(parsedExport.format).toBe('termforge-turkish-analysis-report');
    expect(parsedExport.metadata.morphologyPolicyVersion).toBe('tr-morph-v3');

    // 5. Editing text invalidates stale results immediately
    await page.getByTestId('tr-text-input').fill('Değişen sentetik metin.');
    await expect(page.getByTestId('tr-empty-state')).toBeVisible();

    // 6. Reload clears session and leaves canonical library at Rev 0
    await page.reload();
    await expect(page.getByTestId('tr-empty-state')).toBeVisible();
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });
});
