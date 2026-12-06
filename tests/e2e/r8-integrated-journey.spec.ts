import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { APPROVED_SYNTHETIC_IMPORT_FIXTURES } from '../../src/domain/delimited-intake';
import { expectGenerationAwareRestore } from './restore-assertions';

const EXT_SENTINEL = 'R8_SYNTH_SOURCE_ONLY_9911';
const QA_SENTINEL = 'R8_QA_RAW_CONTEXT_SENTINEL_8822';
const TR_SENTINEL = 'R8_TR_RAW_CONTEXT_SENTINEL_7733';

test.describe('R8 — Full Integrated Cross-Workspace Journey (WP01–WP07)', () => {
  test('executes end-to-end journey across all workspaces with zero unauthorized persistence, external network calls, or console errors, and restores identically into empty context', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];
    const observedRequests: string[] = [];
    const appOrigin = new URL(String(test.info().project.use.baseURL)).origin;
    const monitorRequests = (observedPage: typeof page) => {
      observedPage.on('request', (req) => {
        const url = req.url();
        const request = `${url} ${req.postData() ?? ''}`;
        observedRequests.push(request);
        if (
          (url.startsWith('http://') || url.startsWith('https://')) &&
          new URL(url).origin !== appOrigin
        ) {
          externalRequests.push(request);
        }
      });
      observedPage.on('websocket', (socket) => {
        const url = socket.url();
        const parsed = new URL(url);
        const transportOrigin = `${parsed.protocol === 'wss:' ? 'https:' : 'http:'}//${parsed.host}`;
        const request = `WebSocket ${url}`;
        observedRequests.push(request);
        if (transportOrigin !== appOrigin) externalRequests.push(request);
      });
    };

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    monitorRequests(page);
    await page.goto('/library');

    // 1. Empty library -> EN extraction + reviewed concept/form creation -> Rev 1
    await expect(page.getByText(/Your terminology library is empty/i)).toBeVisible();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

    await page.getByRole('link', { name: 'Discover', exact: true }).click();
    await page
      .getByLabel('Scientific source text')
      .fill(`Periodontal ligament stem cells express TNF-α and CD4+ markers during ${EXT_SENTINEL}.`);
    await page.getByRole('button', { name: 'Analyze locally' }).click();

    const tnfGroup = page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    });
    await expect(tnfGroup).toBeVisible();
    await tnfGroup.getByTestId('review-group-toggle').click();
    const tnfRow = tnfGroup.getByTestId('candidate-row').filter({
      has: page.getByRole('button', { name: 'TNF-α', exact: true }),
    });
    await expect(tnfRow).toBeVisible();
    await tnfRow.getByRole('button', { name: 'Create concept' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

    // Reload clears session-only source text cleanly
    await page.reload();
    await expect(page.getByLabel('Scientific source text')).toHaveValue('');

    // 2. Canonical /library lookup + add Turkish expression -> Rev 2
    await page.getByRole('link', { name: 'Lexicon', exact: true }).click();
    await page.getByTestId('lexicon-detailed-view').click();
    await expect(page.getByTestId('concept-card')).toHaveCount(1);
    await expect(
      page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Add expression' }).first().click();
    await page.getByLabel('Expression text').fill('tümör nekroz faktörü alfa');
    await page.getByLabel('Expression language').selectOption('tr');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(
      page.getByTestId('expression-row').getByText('tümör nekroz faktörü alfa', { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 2');

    // Explicit exact scientific case-sensitive search preserves TNF-α vs tnf-α
    await page.locator('#library-lookup-mode').selectOption('substring');
    const searchInput = page.locator('#library-search');
    await searchInput.fill('tnf-α');
    await expect(page.getByText(/No matching expressions/i)).toBeVisible();
    await searchInput.fill('TNF-α');
    await expect(
      page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
    ).toBeVisible();
    await searchInput.fill('');

    // 3. /exchange canonical CSV export + S3 staged additive import with fresh pre-commit backup -> Rev 3
    await page.getByRole('link', { name: 'Data Management', exact: true }).click();
    const csvPromise = page.waitForEvent('download');
    await page.getByTestId('data-task-export').click();
    await page.getByRole('button', { name: /Download CSV export/i }).click();
    const csvPath = await (await csvPromise).path();
    const csvText = csvPath ? await readFile(csvPath, 'utf8') : '';
    expect(csvText).toContain('TNF-α');
    expect(csvText).toContain('tümör nekroz faktörü alfa');

    const bilingualFixture = APPROVED_SYNTHETIC_IMPORT_FIXTURES.find(
      (f) => f.id === 'synth-bilingual-dirty-csv-v1',
    )!;
    await page.getByTestId('data-task-import').click();
    await page.getByTestId('synthetic-delimited-file-input').setInputFiles({
      name: bilingualFixture.filename,
      mimeType: 'text/csv',
      buffer: Buffer.from(bilingualFixture.rawText, 'utf8'),
    });
    await page.getByTestId('build-import-proposal-btn').click();
    const preImportBackup = page.waitForEvent('download');
    await page.getByTestId('offer-precommit-backup-btn').click();
    await preImportBackup;
    await page.getByTestId('precommit-ack-checkbox').check();
    await page.getByTestId('approve-apply-import-btn').click();
    await expect(page.getByTestId('import-commit-notice')).toContainText(/library revision 3/i);

    // 4. /enrichment bounded synthetic lookup + explicit approval -> Rev 4
    await page.getByTestId('nav-enrichment-link').click();
    await expect(page).toHaveURL(/\/enrichment$/);
    await page.getByLabel('Search concept ID or form').fill('p53');
    await page.locator('input[data-testid^="select-target-"]').first().check();
    await page.getByTestId('lookup-source-btn').click();
    await expect(page.getByTestId('f3-source-results')).toContainText('tümör baskılayıcı p53');
    await page.getByTestId('build-packet-btn').click();
    await page.getByTestId('simulate-responses-btn').click();
    await page.getByTestId('select-comparison-group-0').check();
    await page.getByTestId('build-enrichment-proposal-btn').click();
    const preEnrichBackup = page.waitForEvent('download');
    await page.getByTestId('enrichment-offer-backup-btn').click();
    await preEnrichBackup;
    await page.getByTestId('enrichment-precommit-ack').check();
    await page.getByTestId('approve-commit-enrichment-btn').click();
    await expect(page.getByTestId('enrichment-status-banner')).toContainText(/library revision 4/i);

    // 5. Capture canonical Rev 4 complete backup on /exchange before read-only modules
    await page.goto('/exchange');
    await expect(page.getByTestId('header-revision')).toContainText('Rev 4');
    const canonicalBackupPromise = page.waitForEvent('download');
    await page.getByTestId('data-task-backup').click();
    await page.getByRole('button', { name: /Download complete backup/i }).click();
    const canonicalBackupPath = await (await canonicalBackupPromise).path();
    const canonicalBackupJson = canonicalBackupPath ? await readFile(canonicalBackupPath, 'utf8') : '';
    const parsedCanonicalBackup = JSON.parse(canonicalBackupJson);
    expect(parsedCanonicalBackup.snapshot.libraryRevision).toBe(4);
    expect(canonicalBackupJson).toContain('TNF-α');
    expect(canonicalBackupJson).toContain('tümör baskılayıcı p53');
    expect(canonicalBackupJson).not.toContain(EXT_SENTINEL);

    // 6. /phrasebank create/edit & save portable file (session-only; canonical Rev stays 4)
    await page.getByTestId('nav-phrasebank-link').click();
    await expect(page).toHaveURL(/\/phrasebank$/);
    await page.getByTestId('load-synthetic-sample-btn').click();
    await page.getByTestId('new-phrase-text-input').fill('R8 validated methods phrasing pattern.');
    await page.getByTestId('propose-create-phrase-btn').click();
    await page.getByTestId('approve-phrasebank-proposal-btn').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 2');
    await page.getByTestId('tab-portable').click();
    const portablePromise = page.waitForEvent('download');
    await page.getByTestId('save-portable-workspace-btn').click();
    const portablePath = await (await portablePromise).path();
    const portableJson = portablePath ? await readFile(portablePath, 'utf8') : '';
    expect(portableJson).toContain('R8 validated methods phrasing pattern.');

    // 7. /writing-qa uses browser library + loaded WP05 policy, invalidates on edit, exports without raw sentinel
    await page.goto('/writing-qa');
    await page.getByTestId('qa-advanced-options').locator('summary').click();
    await page.getByTestId('load-wp05-sample-btn').click();
    await page
      .getByTestId('qa-single-textarea')
      .fill(`We utilize TNF-α in vitro during ${QA_SENTINEL}.`);
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await page.getByTestId('qa-single-textarea').fill(`We utilize TNF-α in vitro cleanly during ${QA_SENTINEL}.`);
    await expect(page.getByTestId('qa-results-section')).toHaveCount(0);
    await page.getByTestId('run-qa-btn').click();
    await page.getByTestId('tab-qa-export').click();
    const qaExportPromise = page.waitForEvent('download');
    await page.getByTestId('export-qa-json-btn').click();
    const qaExportPath = await (await qaExportPromise).path();
    const qaExportJson = qaExportPath ? await readFile(qaExportPath, 'utf8') : '';
    expect(qaExportJson).not.toContain(QA_SENTINEL);
    await expect(page.getByTestId('header-revision')).toContainText('Rev 4');

    // 8. /turkish analyzes mixed EN+TR against canonical Rev 4 library without mutating canonical DB
    await page.goto('/turkish');
    await page
      .getByTestId('tr-text-input')
      .fill(`Periodontal ligament ve tümör baskılayıcı p53 için TNF-α değerleri ${TR_SENTINEL}.`);
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await page.getByTestId('tr-tab-exact').click();
    await expect(page.getByTestId('tr-results-section')).toContainText('TNF-α');
    await page.getByTestId('tr-tab-export').click();
    const trExportPromise = page.waitForEvent('download');
    await page.getByTestId('tr-export-json-btn').click();
    const trExportPath = await (await trExportPromise).path();
    const trExportJson = trExportPath ? await readFile(trExportPath, 'utf8') : '';
    expect(trExportJson).not.toContain(TR_SENTINEL);
    await expect(page.getByTestId('header-revision')).toContainText('Rev 4');

    // 9. Fresh isolated context: atomic canonical restore + separate portable phrasebank reopen
    const freshContext = await browser.newContext();
    try {
      const freshPage = await freshContext.newPage();
      monitorRequests(freshPage);
      await freshPage.goto(`${appOrigin}/exchange`);
      await freshPage.getByTestId('data-task-restore').click();
      await expect(freshPage.getByLabel(/Select portable backup file/i)).toBeEnabled();
      await freshPage.getByLabel(/Select portable backup file/i).setInputFiles({
        name: 'r8-canonical-rev4.json',
        mimeType: 'application/json',
        buffer: Buffer.from(canonicalBackupJson, 'utf8'),
      });
      await freshPage.getByTestId('confirm-empty-restore').click();
      await expect(freshPage.getByText(/Restored validated backup atomically/i)).toBeVisible();
      await expect(freshPage.getByTestId('header-revision')).toContainText('Rev 5');

      const reBackupPromise = freshPage.waitForEvent('download');
      await freshPage.getByTestId('data-task-backup').click();
      await freshPage.getByRole('button', { name: /Download complete backup/i }).click();
      const reBackupPath = await (await reBackupPromise).path();
      const reBackupJson = reBackupPath ? await readFile(reBackupPath, 'utf8') : '{}';
      const parsedRestored = JSON.parse(reBackupJson);
      expect(parsedRestored.digest).not.toBe(parsedCanonicalBackup.digest);
      expectGenerationAwareRestore(parsedCanonicalBackup.snapshot, parsedRestored.snapshot, parsedCanonicalBackup.digest);

      // Portable phrasebank reopen leaves the restored canonical revision unchanged.
      await freshPage.goto(`${appOrigin}/phrasebank`);
      await freshPage.getByTestId('tab-portable').click();
      await freshPage.getByTestId('open-portable-file-input').setInputFiles({
        name: 'r8-portable.json',
        mimeType: 'application/json',
        buffer: Buffer.from(portableJson, 'utf8'),
      });
      await freshPage.getByTestId('portable-open-consent').check();
      await freshPage.getByTestId('confirm-open-portable-btn').click();
      await freshPage.getByTestId('tab-phrases').click();
      await expect(freshPage.getByTestId('phrase-list')).toContainText('R8 validated methods phrasing pattern.');
      await expect(freshPage.getByTestId('header-revision')).toContainText('Rev 5');
    } finally {
      await freshContext.close();
    }

    expect(externalRequests).toEqual([]);
    expect(observedRequests.some((request) =>
      [EXT_SENTINEL, QA_SENTINEL, TR_SENTINEL].some((marker) => request.includes(marker)),
    )).toBe(false);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
