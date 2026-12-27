import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createBackup, serializeBackupFile } from '../../src/domain/backup';
import { APPROVED_SYNTHETIC_IMPORT_FIXTURES } from '../../src/domain/delimited-intake';
import { createEmptySnapshot, type LibrarySnapshot } from '../../src/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

test.describe('WP04 S4: Bounded synthetic source enrichment & AI review exchange workspace', () => {
  test('executes end-to-end offline enrichment flow with disabled remote sources, arbitrary upload blocking, synthetic 3/3 comparison, H1/H2 pre-commit backup gate, canonical reload persistence, zero external requests, and empty-context restore', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const requests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => requests.push(`${req.url()} ${req.postData() ?? ''}`));

    // 1. Seed browser IndexedDB library via WP03 approved synthetic CSV fixture
    await page.goto('/exchange');
    await expect(page.getByTestId('nav-enrichment-link')).toHaveAttribute('href', '/enrichment');

    const bilingualFixture = APPROVED_SYNTHETIC_IMPORT_FIXTURES.find(
      (f) => f.id === 'synth-bilingual-dirty-csv-v1',
    )!;
    // setInputFiles does not wait for the IndexedDB-backed intake control to be enabled.
    await expect(page.getByTestId('synthetic-delimited-file-input')).toBeEnabled();
    await page.getByTestId('synthetic-delimited-file-input').setInputFiles({
      name: bilingualFixture.filename,
      mimeType: 'text/csv',
      buffer: Buffer.from(bilingualFixture.rawText, 'utf8'),
    });
    await expect(page.getByTestId('delimited-intake-notice')).toContainText(/Verified and staged uploaded synthetic file/i);
    await expect(page.getByTestId('staged-total-rows')).toHaveText('12');
    await page.getByTestId('build-import-proposal-btn').click();
    const importBackupPromise = page.waitForEvent('download');
    await page.getByTestId('offer-precommit-backup-btn').click();
    await importBackupPromise;
    await page.getByTestId('precommit-ack-checkbox').check();
    await page.getByTestId('approve-apply-import-btn').click();
    await expect(page.getByTestId('import-commit-notice')).toContainText(/library revision 1/i);

    // 2. Navigate to /enrichment workspace and verify explicit synthetic disclosures
    await page.getByTestId('nav-enrichment-link').click();
    await expect(page).toHaveURL(/\/enrichment/);
    await expect(page.getByTestId('wp04-synthetic-gate-banner')).toContainText(/G4 NOT READY/i);
    await expect(page.getByTestId('unsupported-live-provider-notice')).toContainText(
      /synthetic review simulation mode/i,
    );

    // Verify conditional remote source (MeSH) explicitly shows DISABLED metadata card
    await page.getByTestId('f3-source-select').selectOption('nlm-mesh');
    await expect(page.getByTestId('f3-source-policy-card')).toContainText(/Disabled under synthetic gate/i);
    await page.getByTestId('f3-source-select').selectOption('synth-bilingual-lexicon-v1');

    // 3. Filter for p53 (shared symbol missing TR) -> select -> look up offline synthetic evidence -> build packet with scoped sentinel
    await page.getByLabel('Search concept ID or form').fill('p53');
    const firstSelectCheckbox = page.locator('input[data-testid^="select-target-"]').first();
    await firstSelectCheckbox.check();
    await expect(page.getByTestId('selected-targets-count')).toContainText('1 selected');

    await page.getByTestId('lookup-source-btn').click();
    await expect(page.getByTestId('f3-source-results')).toContainText('tümör baskılayıcı p53');

    await page.getByLabel('Optional context mode (default none)').selectOption('explicit-scoped-note');
    await page
      .getByLabel('Explicit scoped context note')
      .fill('SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST');

    await page.getByTestId('build-packet-btn').click();
    await expect(page.getByTestId('f4-packet-preview')).toBeVisible();
    await expect(page.getByTestId('f4-packet-preview')).toContainText(
      'SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST',
    );
    await expect(page.getByTestId('download-packet-btn')).toBeDisabled();
    await page.getByTestId('packet-consent-checkbox').check();
    await expect(page.getByTestId('download-packet-btn')).toBeEnabled();

    const packetDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('download-packet-btn').click();
    const packetDownload = await packetDownloadPromise;
    expect(packetDownload.suggestedFilename()).toMatch(/termforge-review-packet-.*\.json/i);

    // 4. Reject arbitrary unallowlisted external response upload (with adversarial XSS payload) fail-closed
    await page.getByTestId('upload-response-file-input').setInputFiles({
      name: 'real-external-model.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        '{"format":"termforge-review-response","version":1,"rationale":"<script>window.__xss=1</script>"}',
        'utf8',
      ),
    });
    await expect(page.getByTestId('enrichment-error-banner')).toContainText(
      /not in the synthetic fixture allowlist/i,
    );
    await expect(page.getByTestId('f6-invalid-count')).toContainText('1');

    // 5. Simulate 3/3 deterministic synthetic responses, select suggestion, and build proposal
    await page.getByTestId('simulate-responses-btn').click();
    await expect(page.getByTestId('f6-comparison-panel')).toBeVisible();
    await expect(page.getByTestId('f6-responded-count')).toContainText('3 / 3');

    await page.getByTestId('select-comparison-group-0').check();
    await page.getByTestId('build-enrichment-proposal-btn').click();
    await expect(page.getByTestId('f7-planned-proposal-panel')).toBeVisible();

    // Verify Cancel proposal clears unapproved proposal without mutating library
    await page.getByTestId('cancel-enrichment-proposal-btn').click();
    await expect(page.getByTestId('f7-planned-proposal-panel')).toHaveCount(0);
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');

    // Rebuild proposal and verify H1 guard: ack checkbox and commit MUST remain disabled before offering pre-commit backup
    await page.getByTestId('build-enrichment-proposal-btn').click();
    await expect(page.getByTestId('f7-planned-proposal-panel')).toBeVisible();
    await expect(page.getByTestId('enrichment-backup-required-banner')).toBeVisible();
    await expect(page.getByTestId('enrichment-precommit-ack')).toBeDisabled();
    await expect(page.getByTestId('approve-commit-enrichment-btn')).toBeDisabled();

    const preBackupPromise = page.waitForEvent('download');
    await page.getByTestId('enrichment-offer-backup-btn').click();
    const preBackupDownload = await preBackupPromise;
    expect(preBackupDownload.suggestedFilename()).toMatch(/termforge-pre-enrichment-backup-rev1/i);

    await expect(page.getByTestId('enrichment-precommit-ack')).toBeEnabled();
    await page.getByTestId('enrichment-precommit-ack').check();
    await expect(page.getByTestId('approve-commit-enrichment-btn')).toBeEnabled();
    await page.getByTestId('approve-commit-enrichment-btn').click();

    await expect(page.getByTestId('enrichment-status-banner')).toContainText(/library revision 2/i);

    // 6. Reload verifies ephemeral state cleared, canonical Rev 2 persisted in IndexedDB, and zero storage/URL sentinel leakage
    await page.reload();
    await expect(page.getByTestId('header-revision')).toHaveText('Rev 2');
    await expect(page.getByTestId('f4-packet-preview')).toHaveCount(0);
    await expect(page.getByTestId('f6-comparison-panel')).toHaveCount(0);

    const browserLeakCheck = await page.evaluate(() => ({
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage),
      xssRan: Boolean((window as unknown as { __xss?: unknown }).__xss),
    }));
    expect(browserLeakCheck.xssRan).toBe(false);
    expect(browserLeakCheck.local).not.toContain('SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST');
    expect(browserLeakCheck.session).not.toContain('SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST');
    expect(page.url()).not.toContain('SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST');

    // 7. Export final portable backup on /exchange and restore cleanly into empty browser context
    await page.goto('/exchange');
    const finalBackupPromise = page.waitForEvent('download');
    await page.getByTestId('data-task-backup').click();
    await page.getByRole('button', { name: /Download complete backup/i }).click();
    const finalBackupDownload = await finalBackupPromise;
    const backupPath = await finalBackupDownload.path();
    expect(backupPath).toBeTruthy();
    const backupContent = await readFile(backupPath!, 'utf8');
    expect(backupContent).toContain('tümör baskılayıcı p53');
    expect(backupContent).not.toContain('synthetic-local-simulator');
    expect(backupContent).not.toContain('SENTINEL_WP04_E2E_SCOPED_NOTE_DO_NOT_PERSIST');

    const emptyContext = await context.browser()!.newContext();
    try {
      const emptyPage = await emptyContext.newPage();
      await emptyPage.goto('/exchange');
      await emptyPage.getByTestId('data-task-restore').click();
      await expect(emptyPage.getByLabel(/Select portable backup file/i)).toBeEnabled();
      await emptyPage.getByLabel(/Select portable backup file/i).setInputFiles({
        name: 'wp04-post-enrichment-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backupContent, 'utf8'),
      });
      await expect(emptyPage.getByTestId('restore-preview')).toContainText(/Rev 2/i);
      await emptyPage.getByTestId('confirm-empty-restore').click();
      await expect(emptyPage.getByText(/Restored validated backup atomically/i)).toBeVisible();
      await expect(emptyPage.getByTestId('header-revision')).toHaveText('Rev 3');
      await emptyPage.getByTestId('data-task-export').click();
      await expect(emptyPage.getByTestId('export-preview')).toContainText('tümör baskılayıcı p53');
    } finally {
      await emptyContext.close();
    }

    // Zero remote HTTP requests (only local app origin and local blob: download URLs) and zero console errors
    const appOrigin = new URL(page.url()).origin;
    expect(appOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(
      requests.filter((r) => !r.startsWith(appOrigin) && !r.startsWith('blob:')),
    ).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('excludes an en-US-tagged concept from the missing-en enrichment review queue', async ({
    page,
  }) => {
    const TS = '2026-12-01T12:00:00.000Z';
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-en-us-seeded', { createdAt: TS }),
        conceptFixture('c-tr-only-seeded', { createdAt: TS }),
      ],
      expressions: [
        expressionFixture('e-en-us-seeded', 'c-en-us-seeded', 'hemoglobin', {
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
        }),
        expressionFixture('e-tr-only-seeded', 'c-tr-only-seeded', 'dişeti oluğu', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
        }),
      ],
      assertions: [],
      provenance: [
        provenanceFixture('p-en-us-seeded', 'e-en-us-seeded', { createdAt: TS }),
        provenanceFixture('p-tr-only-seeded', 'e-tr-only-seeded', { createdAt: TS }),
      ],
    };
    const backupJson = serializeBackupFile(await createBackup(snapshot));

    // Seed IndexedDB via /exchange portable backup restore
    await page.goto('/exchange');
    await page.getByTestId('data-task-restore').click();
    await expect(page.getByLabel(/Select portable backup file/i)).toBeEnabled();
    await page.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'en-us-enrichment-seed.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupJson, 'utf8'),
    });
    await expect(page.getByTestId('restore-preview')).toBeVisible();
    await page.getByTestId('confirm-empty-restore').click();
    await expect(page.getByText(/Restored validated backup atomically/i)).toBeVisible();

    // Navigate to /enrichment and filter by missing-en
    await page.goto('/enrichment');
    await page.getByTestId('review-advanced-selection').locator('summary').click();
    await page.getByTestId('f2-task-filter-select').selectOption('missing-en');

    await expect(page.getByTestId('select-target-c-tr-only-seeded')).toBeVisible();
    await expect(page.getByTestId('select-target-c-en-us-seeded')).toHaveCount(0);

    // Confirm the en-US concept is still queued under missing-tr
    await page.getByTestId('f2-task-filter-select').selectOption('missing-tr');
    await expect(page.getByTestId('select-target-c-en-us-seeded')).toBeVisible();
    await expect(page.getByTestId('select-target-c-tr-only-seeded')).toHaveCount(0);
  });
});
