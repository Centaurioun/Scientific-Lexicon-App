import { expect, test } from '@playwright/test';

async function seedCanonicalConcept(page: import('@playwright/test').Page, term: string) {
  await page.goto('/library');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });

  const emptyCreateBtn = page.getByRole('button', {
    name: /Create first concept|İlk kavramı oluştur/i,
  });
  const newConceptBtn = page.getByRole('button', { name: /New concept|Yeni kavram/i });
  if (await emptyCreateBtn.isVisible().catch(() => false)) {
    await emptyCreateBtn.click();
  } else {
    await newConceptBtn.click();
  }

  await page
    .getByLabel(/Initial expression text|İlk ifade metni|Expression text|İfade metni/i)
    .fill(term);
  await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
  await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
  await expect(
    page
      .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
      .getByText(term, { exact: true })
      .first(),
  ).toBeVisible({ timeout: 10000 });
}

async function inspectStagingIdb(page: import('@playwright/test').Page): Promise<{
  exists: boolean;
  collectionsCount: number;
  rowsCount: number;
  persistenceMode: string | null;
}> {
  return page.evaluate(async () => {
    const dbName = 'termforge-staging-v1';
    return new Promise((resolve) => {
      const req = indexedDB.open(dbName);
      req.onerror = () =>
        resolve({ exists: false, collectionsCount: 0, rowsCount: 0, persistenceMode: null });
      req.onsuccess = () => {
        const db = req.result;
        const stores = Array.from(db.objectStoreNames);
        if (
          !stores.includes('meta') ||
          !stores.includes('collections') ||
          !stores.includes('rows')
        ) {
          db.close();
          resolve({ exists: false, collectionsCount: 0, rowsCount: 0, persistenceMode: null });
          return;
        }
        const tx = db.transaction(['meta', 'collections', 'rows'], 'readonly');
        const metaReq = tx.objectStore('meta').get('staging-store-meta');
        const colReq = tx.objectStore('collections').getAll();
        const rowReq = tx.objectStore('rows').getAll();
        tx.oncomplete = () => {
          db.close();
          resolve({
            exists: true,
            collectionsCount: (colReq.result ?? []).length,
            rowsCount: (rowReq.result ?? []).length,
            persistenceMode: metaReq.result?.persistenceMode ?? null,
          });
        };
        tx.onerror = () => {
          db.close();
          resolve({ exists: true, collectionsCount: 0, rowsCount: 0, persistenceMode: null });
        };
      };
    });
  });
}

test.describe('TF-AI-01 G04 — Staging Collections, Real IndexedDB, Canonical Isolation & Cross-Tab Sync', () => {
  test('verifies RAM-only default, Cases A-F reconciliation, immutable originals, opt-in termforge-staging-v1 reload, corruption purge, canonical/search isolation, and two-tab sync', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const outboundAiRequests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      if (
        req.url().includes('/api/ai-review/') &&
        !req.url().endsWith('/api/ai-review/status')
      ) {
        outboundAiRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    // Seed one real canonical concept so reconciliation produces grounded matches
    await seedCanonicalConcept(page, 'Clinical attachment loss');

    // Open Data Management (/exchange)
    await page.goto('/exchange');
    await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });

    // Switch to Staging Collections (G04)
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collections-workspace')).toBeVisible();

    // 1. Default RAM-only mode must leave zero persisted collections/rows in termforge-staging-v1
    await expect(page.getByTestId('staging-mode-ram-only-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const initialIdb = await inspectStagingIdb(page);
    expect(initialIdb.collectionsCount).toBe(0);
    expect(initialIdb.rowsCount).toBe(0);

    // 2. Create collection & append G04 Scientific Cases (16 rows)
    await page.getByTestId('staging-create-collection-input').fill('G04 Live Reconciliation Batch');
    await page.getByTestId('staging-create-collection-btn').click();
    await expect(page.getByTestId('staging-intake-panel')).toBeVisible();

    await page.getByTestId('staging-load-g04-cases-btn').click();
    await expect(page.getByTestId('staging-column-mapper')).toBeVisible();
    await page.getByTestId('staging-import-append-btn').click();

    await expect(page.getByTestId('staging-reconciliation-table')).toBeVisible();
    await expect(page.getByTestId('staging-reconciliation-metrics')).toContainText('16');

    // Still RAM-only -> zero rows in IndexedDB!
    const ramOnlyIdb = await inspectStagingIdb(page);
    expect(ramOnlyIdb.collectionsCount).toBe(0);
    expect(ramOnlyIdb.rowsCount).toBe(0);

    // 3. Inspect Row #4 (Case D), edit working TR value, verify original TR remains immutable, save preparatory decision
    await page.getByTestId('staging-inspect-row-4').click();
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');
    await page.getByTestId('staging-work-tr-input').fill('Klinik ataşman kaybı (revize)');
    await page.getByTestId('staging-save-working-btn').click();
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');

    await page
      .getByTestId('staging-decision-kind-select')
      .selectOption('resolve-conflict-keep-existing');
    await page.getByTestId('staging-decision-note-input').fill('Verified locally in G04');
    await page.getByTestId('staging-save-decision-btn').click();

    // Zero external AI requests in G04
    expect(outboundAiRequests).toHaveLength(0);

    // 4. Opt in to Saved Locally (termforge-staging-v1) & verify persistence across full reload
    await page.getByTestId('staging-mode-saved-btn').click();
    await expect(page.getByTestId('staging-mode-saved-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect
      .poll(async () => (await inspectStagingIdb(page)).rowsCount, { timeout: 10000 })
      .toBe(16);

    const savedIdb = await inspectStagingIdb(page);
    expect(savedIdb.collectionsCount).toBe(1);
    expect(savedIdb.persistenceMode).toBe('saved-local-collections');

    // Reload page and confirm collection & edited working value persisted
    await page.reload();
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collection-select')).toContainText(
      'G04 Live Reconciliation Batch',
    );
    await page.getByTestId('staging-inspect-row-4').click();
    await expect(page.getByTestId('staging-work-tr-input')).toHaveValue(
      'Klinik ataşman kaybı (revize)',
    );
    await expect(page.getByTestId('staging-orig-tr')).toHaveText('Klinik bağlantı kaybı');

    // 5. Inject a corrupted row with forbidden keys into termforge-staging-v1 & verify auto-purge on reload
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('termforge-staging-v1');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['rows'], 'readwrite');
          tx.objectStore('rows').put({
            storageRowKey: 'corrupted-col::bad-row',
            collectionId: 'corrupted-col',
            sourceId: 'bad-src',
            rowNumber: 999,
            row: { apiKey: 'LEAKED_SECRET', rawFileText: 'RAW_UPLOAD_FORBIDDEN' },
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    });

    await page.reload();
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-warning-banner')).toBeVisible({ timeout: 10000 });
    await expect
      .poll(async () => (await inspectStagingIdb(page)).rowsCount, { timeout: 10000 })
      .toBe(16);

    // 6. Canonical Lexicon & Global Search isolation: staged term must NOT appear in Lexicon or Cmd/Ctrl+K
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Supracrestal tissue attachment')).toHaveCount(0);

    await page.keyboard.press('Control+k');
    const searchInput = page.locator('[data-testid="global-search-input"]');
    if (await searchInput.isVisible().catch(() => false)) {
      await searchInput.fill('Supracrestal');
      await expect(page.getByText('Supracrestal tissue attachment')).toHaveCount(0);
      await page.keyboard.press('Escape');
    }

    // 7. Cross-Tab BroadcastChannel Sync & Clear without Resurrection
    await page.goto('/exchange');
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collection-select')).toContainText(
      'G04 Live Reconciliation Batch',
    );

    const tab2 = await context.newPage();
    await tab2.goto('/exchange');
    await tab2.getByTestId('import-mode-staging-collections-btn').click();
    await expect(tab2.getByTestId('staging-collection-select')).toContainText(
      'G04 Live Reconciliation Batch',
    );

    // Tab 1 switches back to RAM-only (clears durable store and broadcasts)
    await page.getByTestId('staging-mode-ram-only-btn').click();
    await expect
      .poll(async () => (await inspectStagingIdb(page)).collectionsCount, { timeout: 10000 })
      .toBe(0);

    // Tab 2 receives BroadcastChannel sync and clears without resurrection on reload
    await expect(tab2.getByTestId('staging-mode-ram-only-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
      { timeout: 10000 },
    );
    await tab2.reload();
    await tab2.getByTestId('import-mode-staging-collections-btn').click();
    await expect(tab2.getByTestId('staging-empty-state')).toBeVisible({ timeout: 10000 });

    expect(consoleErrors).toHaveLength(0);
    await context.close();
  });
});
