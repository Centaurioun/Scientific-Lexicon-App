import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SENTINEL = 'SENTINEL_WP05_E2E_PHRASE_482';

test('WP05 end-to-end: /exchange link, session-only /phrasebank, exact vs folded search, reviewed edit, conflict inspector, n-gram demo, portable save/reload/reopen, and zero canonical or network leakage', async ({
  page,
}) => {
  const unexpectedRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  await page.goto('/exchange');
  const appOrigin = new URL(page.url()).origin;
  expect(appOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(appOrigin) && !url.startsWith('blob:') && !url.startsWith('data:')) {
      unexpectedRequests.push(url);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  // 1. Navigate from /exchange secondary link to /phrasebank
  const navLink = page.getByTestId('nav-phrasebank-link');
  await expect(navLink).toBeVisible();
  await expect(navLink).toHaveAttribute('href', '/phrasebank');
  await navLink.click();
  await expect(page).toHaveURL(/\/phrasebank$/);

  // 2. Verify unsaved-session warning banner and empty initial state (sample NOT auto-loaded)
  await expect(page.getByTestId('phrasebank-session-warning')).toContainText(/lost on page reload/i);
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 0');
  await expect(page.getByTestId('phrasebank-empty-state')).toBeVisible();

  // 3. Explicitly load synthetic EN/TR IMRaD sample
  await page.getByTestId('load-synthetic-sample-btn').click();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
  await expect(page.getByTestId('phrase-list')).toBeVisible();

  // 4. Exact case & Turkish Unicode search vs separate advisory folded search
  const searchInput = page.getByTestId('phrase-search-input');
  await searchInput.fill('p53');
  await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(1);
  await expect(page.getByTestId('phrase-card-syn-phr-methods-p53-05')).toBeVisible();

  await searchInput.fill('P53');
  await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(1);
  await expect(page.getByTestId('phrase-card-syn-phr-results-P53-06')).toBeVisible();

  await searchInput.fill('İstatistiksel');
  await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(1);
  await searchInput.fill('Istatistiksel');
  await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(0);

  await searchInput.fill('p53');
  await page.getByTestId('advisory-folded-search-toggle').check();
  await expect(page.locator('[data-testid^="phrase-card-"]')).toHaveCount(2);
  await page.getByTestId('advisory-folded-search-toggle').uncheck();
  await searchInput.fill('');

  // 5. Reviewed session edit: propose -> cancel (no mutation) -> re-propose -> approve (Rev 2)
  await page.getByTestId('new-phrase-text-input').fill(`Synthetic framing with ${SENTINEL}.`);
  await page.getByTestId('propose-create-phrase-btn').click();
  await expect(page.getByTestId('phrasebank-proposal-preview')).toBeVisible();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');

  await page.getByTestId('cancel-phrasebank-proposal-btn').click();
  await expect(page.getByTestId('phrasebank-proposal-preview')).toBeHidden();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');

  await page.getByTestId('new-phrase-text-input').fill(`Synthetic framing with ${SENTINEL}.`);
  await page.getByTestId('propose-create-phrase-btn').click();
  await expect(page.getByTestId('phrasebank-proposal-preview')).toBeVisible();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 2');
  await expect(page.getByTestId('phrase-list')).toContainText(SENTINEL);

  // 6. Editorial profiles, literal rule conflict detection & WP06 read-only projection
  await page.getByTestId('tab-editorial').click();
  await expect(page.getByTestId('editorial-conflict-panel')).toContainText('0 conflicts detected');
  await expect(page.getByTestId('wp06-policy-projection')).toContainText('"wp06AuditExecuted": false');

  await page.getByTestId('new-rule-kind-select').selectOption('avoid-form');
  await page.getByTestId('new-rule-scope-select').selectOption('methods');
  await page.getByTestId('new-rule-target-input').fill('utilize');
  await page.getByTestId('new-rule-rationale-input').fill('Synthetic contradiction test for conflict inspector.');
  await page.getByTestId('propose-create-rule-btn').click();
  await expect(page.getByTestId('phrasebank-proposal-preview')).toBeVisible();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 3');
  await expect(page.getByTestId('editorial-conflict-panel')).toContainText(
    'preferred-vs-avoid-contradiction',
  );

  await page.getByTestId('new-rule-target-input').fill('customforbidden');
  await page.getByTestId('new-rule-rationale-input').fill('User-authored synthetic policy consumption check.');
  await page.getByTestId('propose-create-rule-btn').click();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 4');

  await page.getByLabel('Profile Name *').fill('Synthetic User Custom Style');
  await page.getByLabel('Description *').fill('User-authored synthetic profile for persistence integration.');
  await page.getByRole('button', { name: 'Preview new profile' }).click();
  await expect(page.getByTestId('phrasebank-proposal-preview')).toBeVisible();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 5');

  // 7. Bounded local 2–5 token n-gram demo
  await page.getByTestId('tab-ngram').click();
  await page.getByTestId('load-ngram-demo-text-btn').click();
  await page.getByTestId('run-ngram-demo-btn').click();
  await expect(page.getByTestId('ngram-results-section')).toContainText('Demir et al.');
  await expect(page.getByTestId('ngram-results-section')).toContainText(/strictly descriptive/i);

  // 8. Presentation export with explicit loss report + Separate Portable Workspace JSON save
  await page.getByTestId('tab-portable').click();
  const csvDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-presentation-csv-btn').click();
  const csvDownload = await csvDownloadPromise;
  expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.getByTestId('export-loss-report')).toContainText(/NOT a recoverable backup/i);

  const portableDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('save-portable-workspace-btn').click();
  const portableDownload = await portableDownloadPromise;
    expect(portableDownload.suggestedFilename()).toMatch(/^termforge-phrase-editorial-rev5-.*\.json$/);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'termforge-wp05-e2e-'));
  const savedPortablePath = path.join(tmpDir, portableDownload.suggestedFilename());
  await portableDownload.saveAs(savedPortablePath);

  try {
    const savedJsonText = await fs.readFile(savedPortablePath, 'utf-8');
    const savedParsed = JSON.parse(savedJsonText) as {
      format: string;
      version: number;
      snapshot: { workspaceRevision: number; profiles: Array<{ name: string }> };
    };
    expect(savedParsed.format).toBe('termforge-phrase-editorial-workspace');
    expect(savedParsed.version).toBe(1);
    expect(savedParsed.snapshot.workspaceRevision).toBe(5);
    expect(savedParsed.snapshot.profiles.some((profile) => profile.name === 'Synthetic User Custom Style')).toBe(true);
    expect(savedJsonText).toContain(SENTINEL);

    // 9. Durable persistence is opt-in, reload does not silently reopen it, and the explicit saved-workspace action restores it.
    await page.getByTestId('phrasebank-persistence-consent').check();
    await page.getByTestId('save-phrasebank-locally').click();
    await expect(page.getByTestId('phrasebank-persistence-revision')).toContainText('Rev 5');
    await page.reload();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 0');
    await expect(page.getByTestId('phrasebank-empty-state')).toBeVisible();
    await expect(page.getByTestId('open-saved-phrasebank')).toBeVisible();
    await page.getByTestId('open-saved-phrasebank').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 5');
    await page.getByTestId('tab-phrases').click();
    await expect(page.getByTestId('phrase-list')).toContainText(SENTINEL);

    // The saved user-authored profile is consumed by Writing QA as local read-only policy.
    await page.goto('/writing-qa');
    await page.getByTestId('qa-advanced-options').locator('summary').click();
    await page.getByTestId('load-saved-phrasebank-policy').click();
    await expect(page.getByTestId('policy-status-notice')).toContainText('Loaded saved local editorial workspace');
    await page.getByTestId('policy-profile-select').selectOption({ label: 'Synthetic User Custom Style (bilingual-en-tr)' });
    await page.getByTestId('qa-single-textarea').fill('We use customforbidden as a synthetic marker.');
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-finding-row-editorial-avoid-form').first()).toContainText('customforbidden');

    await page.goto('/phrasebank');
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 0');

    const browserLeakCheck = await page.evaluate(() => ({
      localStorageKeys: Object.keys(window.localStorage),
      sessionStorageKeys: Object.keys(window.sessionStorage),
      href: window.location.href,
    }));
    expect(browserLeakCheck.localStorageKeys).toHaveLength(0);
    expect(browserLeakCheck.sessionStorageKeys).toHaveLength(0);
    expect(browserLeakCheck.href).not.toContain(SENTINEL);

    // 10. Reopen portable v1 JSON into the empty session -> restores the same revision, phrase, and conflict
    await page.getByTestId('tab-portable').click();
    await page.getByTestId('open-portable-file-input').setInputFiles(savedPortablePath);
    await expect(page.getByTestId('staged-portable-preview')).toContainText('SHA-256 Verified');
    await page.getByTestId('portable-open-consent').check();
    await page.getByTestId('confirm-open-portable-btn').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 5');

    await page.getByTestId('tab-phrases').click();
    await expect(page.getByTestId('phrase-list')).toContainText(SENTINEL);

    await page.getByTestId('tab-editorial').click();
    await expect(page.getByTestId('editorial-conflict-panel')).toContainText(
      'preferred-vs-avoid-contradiction',
    );

    // 11. Verify canonical library on /exchange remained completely untouched (Rev 0)
    await page.goto('/exchange');
    await expect(page.locator('.header-meta')).toContainText('Rev 0');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  expect(unexpectedRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('portable file replacement and cancellation require fresh consent before discarding session edits', async ({ page }) => {
  await page.goto('/phrasebank');
  await page.getByTestId('load-synthetic-sample-btn').click();
  const revision = page.getByTestId('phrasebank-revision');
  await expect(revision).toContainText('Rev 1');

  const savePortable = async (name: string) => {
    const pending = page.waitForEvent('download');
    await page.getByTestId('save-portable-workspace-btn').click();
    const download = await pending;
    return { name, mimeType: 'application/json', buffer: await fs.readFile(await download.path()) };
  };
  const original = await savePortable('original.json');
  await page.getByTestId('new-phrase-text-input').fill('Synthetic session edit for portable consent.');
  await page.getByTestId('propose-create-phrase-btn').click();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(revision).toContainText('Rev 2');
  const edited = await savePortable('edited.json');

  await page.getByTestId('tab-portable').click();
  const file = page.getByTestId('open-portable-file-input');
  const preview = page.getByTestId('staged-portable-preview');
  const consent = page.getByTestId('portable-open-consent');
  const discard = page.getByTestId('portable-discard-confirm');
  const open = page.getByTestId('confirm-open-portable-btn');
  await file.setInputFiles(edited);
  await expect(preview).toContainText(edited.name);
  await consent.check();
  await discard.check();
  await file.setInputFiles(original);
  await expect(preview).toContainText(original.name);
  await expect(consent).not.toBeChecked();
  await expect(discard).not.toBeChecked();
  await open.click();
  await expect(revision).toContainText('Rev 2');

  await consent.check();
  await discard.check();
  await preview.getByRole('button', { name: 'Cancel file' }).click();
  await expect(preview).toBeHidden();
  await file.setInputFiles(original);
  await expect(preview).toContainText(original.name);
  await expect(consent).not.toBeChecked();
  await expect(discard).not.toBeChecked();
  await consent.check();
  await discard.check();
  await open.click();
  await expect(revision).toContainText('Rev 1');
});
