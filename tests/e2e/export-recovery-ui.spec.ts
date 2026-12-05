import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { MAX_BACKUP_FILE_BYTES } from '../../src/domain/backup';

test.describe('C4: Export and recovery workspace', () => {
  test('downloads exports, rejects invalid files, guards replacement/reset, and restores into an empty DB', async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      const originalText = File.prototype.text;
      Object.defineProperty(window, '__backupFileTextReads', { value: 0, writable: true });
      File.prototype.text = function () {
        const state = window as unknown as { __backupFileTextReads: number };
        state.__backupFileTextReads += 1;
        return originalText.call(this);
      };
    });
    const consoleLogs: string[] = [];
    const requests: string[] = [];
    page.on('console', (msg) => consoleLogs.push(msg.text()));
    page.on('request', (req) => requests.push(`${req.url()} ${req.postData() ?? ''}`));

    // Seed two concepts with formula-sensitive and comma-containing text through approved Library UI
    await page.goto('/library');
    await expect(page.getByText(/Your terminology library is empty/i)).toBeVisible();

    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('2,4-dinitrophenol');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await page.getByTestId('lexicon-detailed-view').click();
    await expect(
      page.getByTestId('expression-row').getByText('2,4-dinitrophenol', { exact: true }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('=1+1');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('concept-card')).toHaveCount(2);
    await expect(
      page.getByTestId('expression-row').getByText('=1+1', { exact: true }),
    ).toBeVisible();

    // Navigate to Data Management
    await page.getByRole('link', { name: 'Data Management', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Data Management', exact: true }),
    ).toBeVisible();
    await page.getByTestId('data-task-backup').click();
    await expect(page.getByText(/Browser storage is not a permanent backup/i)).toBeVisible();
    await expect(page.getByText(/recoverable backups are limited to 16 MiB/i)).toBeVisible();
    await page.getByTestId('data-task-restore').click();
    await expect(page.getByText(/selected backup file must be 16 MiB or smaller/i)).toBeVisible();

    // CSV download check (formula safety + comma quoting)
    const csvDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('data-task-export').click();
    await page.getByRole('button', { name: /Download CSV export/i }).click();
    const csvDownload = await csvDownloadPromise;
    const csvPath = await csvDownload.path();
    const csvContent = csvPath ? await readFile(csvPath, 'utf8') : '';
    expect(csvContent).toContain("'=1+1");
    expect(csvContent).toContain('"2,4-dinitrophenol"');

    // Markdown download check
    await page.getByLabel('Output format').selectOption('md');
    const mdDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download MD export/i }).click();
    const mdDownload = await mdDownloadPromise;
    const mdPath = await mdDownload.path();
    const mdContent = mdPath ? await readFile(mdPath, 'utf8') : '';
    expect(mdContent).toContain('2,4-dinitrophenol');

    // TXT download check
    await page.getByLabel('Output format').selectOption('txt');
    const txtDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download TXT export/i }).click();
    const txtDownload = await txtDownloadPromise;
    const txtPath = await txtDownload.path();
    const txtContent = txtPath ? await readFile(txtPath, 'utf8') : '';
    expect(txtContent).toContain('2,4-dinitrophenol');

    // JSON presentation export download check
    await page.getByLabel('Output format').selectOption('json');
    const jsonDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download JSON export/i }).click();
    const jsonDownload = await jsonDownloadPromise;
    const jsonPath = await jsonDownload.path();
    const jsonContent = jsonPath ? await readFile(jsonPath, 'utf8') : '';
    const parsedPresentation = JSON.parse(jsonContent);
    expect(parsedPresentation.format).toBe('termforge-export');
    expect(parsedPresentation.version).toBe(1);

    // Download complete portable backup
    const backupDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('data-task-backup').click();
    await page.getByRole('button', { name: /Download complete backup/i }).click();
    const backupDownload = await backupDownloadPromise;
    const backupPath = await backupDownload.path();
    const backupText = backupPath ? await readFile(backupPath, 'utf8') : '';
    const backupObj = JSON.parse(backupText);
    expect(backupObj.format).toBe('termforge-backup');
    expect(backupObj.snapshot.concepts).toHaveLength(2);

    // Invalid file (presentation export) must be rejected without mutating library
    await page.getByTestId('data-task-restore').click();
    await page.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'presentation-export.json',
      mimeType: 'application/json',
      buffer: Buffer.from(jsonContent, 'utf8'),
    });
    await expect(page.locator('main').getByRole('alert').first()).toContainText(
      /Backup validation \/ restore error/i,
    );

    const fileReadsBeforeOversized = await page.evaluate(
      () => (window as unknown as { __backupFileTextReads: number }).__backupFileTextReads,
    );
    await page.getByTestId('data-task-restore').click();
    await page.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'oversized-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.alloc(MAX_BACKUP_FILE_BYTES + 1, 0x20),
    });
    await expect(page.locator('main').getByRole('alert').first()).toContainText(
      /exceeds the 16 MiB maximum size and was rejected without reading/i,
    );
    await expect.poll(() => page.evaluate(
      () => (window as unknown as { __backupFileTextReads: number }).__backupFileTextReads,
    )).toBe(fileReadsBeforeOversized);

    // Valid backup file into a NON-EMPTY target requires a fresh exact backup and typed confirmation.
    await page.getByTestId('data-task-restore').click();
    await page.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'valid-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupText, 'utf8'),
    });
    await expect(page.getByTestId('restore-preview')).toBeVisible();
    const preReplaceDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('offer-current-recovery-backup').click();
    const preReplaceDownload = await preReplaceDownloadPromise;
    const preReplacePath = await preReplaceDownload.path();
    const preReplaceText = preReplacePath ? await readFile(preReplacePath, 'utf8') : '';
    const preReplaceBackup = JSON.parse(preReplaceText);
    expect(preReplaceBackup.format).toBe('termforge-backup');
    expect(preReplaceBackup.digest).toBe(backupObj.digest);
    await page.getByTestId('ack-current-backup-download').check();
    await page.getByTestId('typed-recovery-confirmation').fill(
      await page.getByTestId('recovery-replace-phrase').innerText(),
    );
    await page.getByTestId('confirm-nonempty-replacement').click();
    await expect(page.getByText(/Replaced non-empty library atomically/i)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Lexicon', exact: true })).toBeVisible();

    // Reset uses the same verified-current-backup gate and retains no canonical content.
    const preResetDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('offer-reset-backup').click();
    const preResetDownload = await preResetDownloadPromise;
    const preResetPath = await preResetDownload.path();
    const preResetText = preResetPath ? await readFile(preResetPath, 'utf8') : '';
    const preResetBackup = JSON.parse(preResetText);
    expect(preResetBackup.snapshot.libraryGeneration).not.toBe(backupObj.snapshot.libraryGeneration);
    await page.getByTestId('ack-reset-backup-download').check();
    await page.getByTestId('typed-reset-confirmation').fill(
      await page.getByTestId('reset-panel-confirmation-phrase').innerText(),
    );
    await page.getByTestId('confirm-empty-reset').click();
    await expect(page.getByText(/Library reset atomically to a fresh generation/i)).toBeVisible();
    await page.getByRole('link', { name: 'Lexicon', exact: true }).click();
    await expect(page.getByText(/Your terminology library is empty/i)).toBeVisible();

    // Restore into a genuinely empty isolated browser context
    const emptyContext = await context.browser()!.newContext();
    const emptyPage = await emptyContext.newPage();
    await emptyPage.goto('/exchange');
    await emptyPage.getByTestId('data-task-restore').click();
    await expect(emptyPage.getByLabel(/Select portable backup file/i)).toBeEnabled();
    await emptyPage.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'valid-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupText, 'utf8'),
    });
    await expect(emptyPage.getByTestId('restore-preview')).toBeVisible();
    await emptyPage.getByTestId('confirm-empty-restore').click();
    await expect(emptyPage.getByText(/Restored validated backup atomically/i)).toBeVisible();

    await emptyPage.getByRole('link', { name: 'Lexicon', exact: true }).click();
    await emptyPage.getByTestId('lexicon-detailed-view').click();
    await expect(emptyPage.getByTestId('concept-card')).toHaveCount(2);
    await expect(
      emptyPage.getByTestId('expression-row').getByText('2,4-dinitrophenol', { exact: true }),
    ).toBeVisible();
    await expect(
      emptyPage.getByTestId('expression-row').getByText('=1+1', { exact: true }),
    ).toBeVisible();
    await emptyContext.close();

    // No raw private content in URL or logs or external requests
    expect(page.url()).not.toContain('2,4-dinitrophenol');
    expect(consoleLogs.join('\n')).not.toContain('2,4-dinitrophenol');
    expect(
      requests.filter((r) => !r.startsWith('http://127.0.0.1:3100') && !r.startsWith('blob:')),
    ).toEqual([]);
  });
});
