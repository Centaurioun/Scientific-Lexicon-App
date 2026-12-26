import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { createBackup, serializeBackupFile } from '../../src/domain/backup';
import { createEmptySnapshot, type LibrarySnapshot } from '../../src/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const SENTINEL = 'SENTINEL_WP06_E2E_904';

test.describe('WP06 Scientific Writing QA — End-to-End Session & Privacy Verification', () => {
  test('navigates from /exchange, audits single-document & paired EN/TR fixtures, invalidates on edit, exports privacy-safe JSON report, clears on reload, and preserves zero canonical writes & zero external network', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });

    await page.goto('/exchange');
    const appOrigin = new URL(page.url()).origin;

    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        if (!url.startsWith(appOrigin)) {
          externalRequests.push(url);
        }
      }
    });

    // 1. Secondary nav link on /exchange (preserving AppHeader.tsx & WP01 / shell)
    const navLink = page.getByTestId('nav-writing-qa-link');
    await expect(navLink).toBeVisible();
    await expect(navLink).toHaveAttribute('href', '/writing-qa');
    await navLink.click();
    await page.waitForURL('**/writing-qa');

    // 2. Prominent session-only warning & empty initial state
    await expect(page.getByTestId('writing-qa-session-warning')).toBeVisible();
    await expect(page.getByTestId('writing-qa-session-warning')).toContainText('G4 NOT READY');
    await expect(page.getByTestId('writing-qa-session-warning')).toContainText('G5 NOT ESTABLISHED');
    await expect(page.getByTestId('qa-empty-results')).toBeVisible();

    // 3. Single-document QA with read-only synthetic demo termbase + Markdown fixture + WP05 sample
    await page.getByTestId('toggle-synthetic-termbase-btn').click();
    await expect(page.getByTestId('qa-termbase-badge')).toContainText('Example terminology (session only)');
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('qa-advanced-options').locator('summary').click();
    await page.getByTestId('load-wp05-sample-btn').click();
    await expect(page.getByTestId('policy-status-notice')).toBeVisible();

    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    // Verify expected findings & protected/homonym suggestion prohibition
    const homonymRow = page.getByTestId('qa-finding-row-ambiguous-homonym').first();
    await expect(homonymRow).toBeVisible();
    await expect(homonymRow).toContainText('plaque');
    await expect(homonymRow).toContainText('None');

    const protRow = page.getByTestId('qa-finding-row-protected-expression-review').first();
    await expect(protRow).toBeVisible();
    await expect(protRow).toContainText('pericementum');
    await expect(protRow).toContainText('PROTECTED');
    await expect(protRow).toContainText('None');

    const edPrefRow = page.getByTestId('qa-finding-row-editorial-preferred-form').first();
    await expect(edPrefRow).toBeVisible();
    await expect(edPrefRow).toContainText('utilise');
    await expect(edPrefRow).toContainText('utilize');

    const altRow = page.getByTestId('qa-finding-row-nonpreferred-variant-use').first();
    await expect(altRow).toBeVisible();

    // Clicking homonym row highlights exact UTF-16 span "plaque" in read-only context box
    await homonymRow.click();
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');

    // Characterize the same protected/homonym findings across both render modes.
    await page.getByTestId('qa-findings-table-toggle').click();
    await expect(page.getByTestId('qa-finding-row-protected-expression-review').first()).toContainText('PROTECTED');
    await expect(page.getByTestId('qa-finding-row-protected-expression-review').first()).toContainText('None');
    await expect(page.getByTestId('qa-finding-row-ambiguous-homonym').first()).toContainText('None');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');
    await page.getByTestId('qa-findings-grouped-toggle').click();
    await expect(page.getByTestId('qa-passage-grouped-list')).toBeVisible();
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');

    // Inspect Scoped Glossary, Phrase References, and Coverage tabs
    await page.getByTestId('tab-qa-glossary').click();
    await expect(page.getByTestId('qa-glossary-panel')).toContainText('syn-c-perio');

    await page.getByTestId('tab-qa-phrases').click();
    await expect(page.getByTestId('qa-phrase-panel')).toBeVisible();

    await page.getByTestId('tab-qa-coverage').click();
    await expect(page.getByTestId('qa-coverage-panel')).toContainText('terminology-occurrences');
    await expect(page.getByTestId('qa-coverage-panel')).toContainText('editorial-policy');

    // 4. Stale invalidation on source text edit + privacy sentinel injection
    const textarea = page.getByTestId('qa-single-textarea');
    const existingText = await textarea.inputValue();
    await textarea.fill(`${existingText}\nSynthetic unpublished sentinel note: ${SENTINEL}.`);
    await expect(page.getByTestId('qa-results-section')).toHaveCount(0);
    await expect(page.getByTestId('qa-empty-results')).toBeVisible();

    // 5. Re-run and export default metadata-only JSON report (must NOT dump SENTINEL!)
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await page.getByTestId('tab-qa-export').click();
    await expect(page.getByTestId('export-include-excerpts-checkbox')).not.toBeChecked();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-qa-json-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^termforge-writing-qa-report-.*\.json$/);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exportedRaw = await readFile(downloadPath!, 'utf8');
    expect(exportedRaw).not.toContain(SENTINEL);
    const exportedJson = JSON.parse(exportedRaw);
    expect(exportedJson.format).toBe('termforge-writing-qa-report');
    expect(exportedJson.version).toBe(1);
    expect(exportedJson.includeExcerpts).toBe(false);

    // 6. Paired EN/TR consistency flow
    await page.getByTestId('qa-mode-bilingual').click();
    await page.getByTestId('load-synthetic-bilingual-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await page.getByTestId('tab-qa-findings').click();

    await expect(page.getByTestId('qa-finding-row-bilingual-missing-target-term').first()).toBeVisible();
    await expect(page.getByTestId('qa-finding-row-bilingual-cannot-assess').first()).toBeVisible();
    await expect(page.getByTestId('qa-finding-row-bilingual-numeric-surface-diff').first()).toBeVisible();
    await expect(page.getByTestId('qa-finding-row-bilingual-placeholder-diff').first()).toBeVisible();

    await page.getByTestId('qa-finding-row-bilingual-missing-target-term').first().click();
    await expect(page.getByTestId('qa-pair-source-context-box')).toContainText('periodontal ligament');
    await expect(page.getByTestId('qa-highlighted-span').first()).toHaveText('periodontal ligament');

    // 7. Session-only reload check & canonical isolation check
    await page.reload();
    await expect(page.getByTestId('qa-empty-results')).toBeVisible();
    const storageCheck = await page.evaluate(() => ({
      localLen: window.localStorage.length,
      sessionLen: window.sessionStorage.length,
      search: window.location.search,
      hash: window.location.hash,
    }));
    expect(storageCheck.localLen).toBe(0);
    expect(storageCheck.sessionLen).toBe(0);
    expect(storageCheck.search).toBe('');
    expect(storageCheck.hash).toBe('');

    // Verify canonical IndexedDB library was NEVER written (still Rev 0)
    await page.goto('/exchange');
    await expect(page.locator('header')).toContainText('Rev 0');

    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('suppresses editorial replacement over a protected en-GB term and displays the bilingual regional-English coverage warning', async ({
    page,
  }) => {
    const TS = '2026-12-01T00:00:00.000Z';
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-gb-utilise', { createdAt: TS, updatedAt: TS }),
        conceptFixture('c-gb-haem', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        expressionFixture('e-gb-utilise', 'c-gb-utilise', 'utilise', {
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-haem-tr', 'c-gb-haem', 'hemoglobin düzeyi', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-haem-gb', 'c-gb-haem', 'haemoglobin level', {
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
      assertions: [
        assertionFixture('a-gb-utilise', 'e-gb-utilise', 'utilise', 0, TS),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-gb-utilise', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-2', 'e-haem-tr', { kind: 'manual', createdAt: TS }),
        provenanceFixture('p-3', 'e-haem-gb', { kind: 'manual', createdAt: TS }),
      ],
    };

    const backupJson = serializeBackupFile(await createBackup(snapshot));

    // Seed canonical IndexedDB library via portable backup restore on /exchange
    await page.goto('/exchange');
    await page.getByTestId('data-task-restore').click();
    await expect(page.getByLabel(/Select portable backup file/i)).toBeEnabled();
    await page.getByLabel(/Select portable backup file/i).setInputFiles({
      name: 'regional-en-qa-seed.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupJson, 'utf8'),
    });
    await page.getByTestId('confirm-empty-restore').click();
    await expect(page.getByText(/Restored validated backup atomically/i)).toBeVisible();

    // 1. Single-document Writing QA with WP05 editorial sample: protected en-GB "utilise" suppresses "utilize"
    await page.goto('/writing-qa');
    await page.getByTestId('qa-single-textarea').fill('We utilise standard controls in this cohort.');
    await page.getByTestId('qa-advanced-options').locator('summary').click();
    await page.getByTestId('load-wp05-sample-btn').click();
    await expect(page.getByTestId('policy-status-notice')).toBeVisible();

    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    const edPrefRow = page.getByTestId('qa-finding-row-editorial-preferred-form').first();
    await expect(edPrefRow).toBeVisible();
    await expect(edPrefRow).toContainText('utilise');
    await expect(edPrefRow).toContainText('PROTECTED');
    await expect(edPrefRow).toContainText('None');
    await expect(edPrefRow).not.toContainText('Advisory preference: "utilize"');

    // 2. Bilingual QA (TR -> EN): concept with en-GB form emits bilingual-cannot-assess with regional English coverage warning
    await page.getByTestId('qa-mode-bilingual').click();
    await page.locator('#qa-source-lang').selectOption('tr');
    await page.locator('#qa-target-lang').selectOption('en');
    await page.getByRole('button', { name: /\+ Add Segment Pair/i }).click();
    await page.locator('textarea[id^="src-"]').first().fill('Çalışmada hemoglobin düzeyi ölçüldü.');
    await page.locator('textarea[id^="tgt-"]').first().fill('We measured blood metrics.');

    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await page.getByTestId('tab-qa-findings').click();

    const cannotAssessRow = page.getByTestId('qa-finding-row-bilingual-cannot-assess').first();
    await expect(cannotAssessRow).toBeVisible();
    await expect(cannotAssessRow).toContainText('hemoglobin düzeyi');
    await expect(cannotAssessRow).toContainText('en-GB');
    await expect(cannotAssessRow).toContainText(/regional English/i);
  });
});
