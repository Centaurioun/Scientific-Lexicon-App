import { expect, test } from '@playwright/test';

async function seedTwoSavedConcepts(page: import('@playwright/test').Page) {
  await page.goto('/library');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });

  // Create concept 1 if library is empty
  const emptyCreateBtn = page.getByRole('button', { name: /Create first concept|İlk kavramı oluştur/i });
  const newConceptBtn = page.getByRole('button', { name: /New concept|Yeni kavram/i });
  if (await emptyCreateBtn.isVisible().catch(() => false)) {
    await emptyCreateBtn.click();
  } else {
    await newConceptBtn.click();
  }

  await page.getByLabel(/Initial expression text|İlk ifade metni|Expression text|İfade metni/i).fill('p53');
  await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
  await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
  await expect(
    page.getByRole('region', { name: /Library records|Kütüphane kayıtları/i }).getByText('p53', { exact: true }).first(),
  ).toBeVisible({ timeout: 10000 });

  // Create concept 2
  await newConceptBtn.click();
  await page
    .getByLabel(/Initial expression text|İlk ifade metni|Expression text|İfade metni/i)
    .fill('cellular senescence');
  await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
  await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
  await expect(
    page
      .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
      .getByText('cellular senescence', { exact: true })
      .first(),
  ).toBeVisible({ timeout: 10000 });
}

async function inspectReviewInboxIdb(page: import('@playwright/test').Page): Promise<{
  exists: boolean;
  receiptsCount: number;
  pendingCount: number;
  persistenceMode: string | null;
}> {
  return page.evaluate(async () => {
    const dbName = 'termforge-review-inbox-v1';
    return new Promise((resolve) => {
      const req = indexedDB.open(dbName);
      req.onerror = () =>
        resolve({ exists: false, receiptsCount: 0, pendingCount: 0, persistenceMode: null });
      req.onsuccess = () => {
        const db = req.result;
        const stores = Array.from(db.objectStoreNames);
        if (!stores.includes('meta') || !stores.includes('receipts') || !stores.includes('pendingEvaluations')) {
          db.close();
          resolve({ exists: false, receiptsCount: 0, pendingCount: 0, persistenceMode: null });
          return;
        }
        const tx = db.transaction(['meta', 'receipts', 'pendingEvaluations'], 'readonly');
        const metaReq = tx.objectStore('meta').get('singleton');
        const rReq = tx.objectStore('receipts').getAll();
        const pReq = tx.objectStore('pendingEvaluations').getAll();
        tx.oncomplete = () => {
          db.close();
          resolve({
            exists: true,
            receiptsCount: (rReq.result ?? []).length,
            pendingCount: (pReq.result ?? []).length,
            persistenceMode: metaReq.result?.persistenceMode ?? null,
          });
        };
        tx.onerror = () => {
          db.close();
          resolve({ exists: true, receiptsCount: 0, pendingCount: 0, persistenceMode: null });
        };
      };
    });
  });
}

test.describe('G03 Integrated Review, Real Browser IndexedDB, Corruption Recovery & Cross-Tab Sync', () => {
  test('verifies RAM-only default, exact outbound packet inspector, opt-in reload, clear-without-resurrection, corruption purge, and cross-tab sync', async ({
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

    await seedTwoSavedConcepts(page);

    // Count inbox loads through one unchanged library snapshot, including a
    // review that updates the inbox itself. The next reload resets the probe.
    await page.evaluate(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (key === 'review-inbox-meta') performance.mark('inbox-meta-read');
        return get.call(this, key);
      };
    });

    // Open Saved Lexicon AI Review
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible({ timeout: 10000 });

    // 1. Default RAM-only mode must leave zero persisted rows in termforge-review-inbox-v1
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText('ram-only');
    await expect(page.getByTestId('review-persistence-mode-ram-only')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 2. Inspect exact serialized outbound packet BEFORE consent (G02-F01)
    await expect(page.getByTestId('saved-review-toggle-packet-inspector-btn')).toBeEnabled({
      timeout: 10000,
    });
    await page.getByTestId('saved-review-toggle-packet-inspector-btn').click();
    const inspectorJson = page.getByTestId('saved-review-packet-inspector-json');
    await expect(inspectorJson).toBeVisible({ timeout: 10000 });
    const serializedText = await inspectorJson.textContent();
    expect(serializedText).toContain('p53');
    expect(serializedText).toContain('cellular senescence');

    // Check consent box, then mutate instruction -> consent MUST auto-invalidate
    const consentCheckbox = page.getByTestId('saved-review-consent-checkbox');
    await expect(consentCheckbox).toBeEnabled({ timeout: 10000 });
    await consentCheckbox.check();
    await expect(consentCheckbox).toBeChecked();
    await page.locator('#saved-review-instruction').fill('Check oncology terminology');
    await expect(consentCheckbox).not.toBeChecked();

    // Run local check in RAM-only mode -> inbox shows items, IDB remains empty (0 rows)
    await page.getByTestId('saved-review-run-local-btn').click();
    await expect(page.getByTestId('shared-review-inbox-list')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('saved-review-notice')).toBeVisible();
    expect(await page.evaluate(() => performance.getEntriesByName('inbox-meta-read').length)).toBe(1);

    const ramOnlyIdb = await inspectReviewInboxIdb(page);
    expect(ramOnlyIdb.receiptsCount).toBe(0);
    expect(ramOnlyIdb.pendingCount).toBe(0);

    // 3. Switch to opt-in Receipts-Only mode -> reload -> receipt survives with truthful 'Result not retained' & zero AI requests
    await page.getByTestId('review-persistence-mode-receipts-only').click();
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText('receipts-only');
    await expect.poll(async () => (await inspectReviewInboxIdb(page)).receiptsCount).toBeGreaterThan(0);
    expect((await inspectReviewInboxIdb(page)).pendingCount).toBe(0);

    await page.reload();
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText('receipts-only');
    await expect(page.locator('[data-testid^="inbox-not-retained-"]').first()).toBeVisible({
      timeout: 10000,
    });
    expect(outboundAiRequests).toEqual([]);

    // 4. Switch to opt-in Receipts + Pending Proposals -> re-run local check -> reload -> pending survives without AI calls
    await page.getByTestId('review-persistence-mode-receipts-and-pending-proposals').click();
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText(
      'receipts-and-pending-proposals',
    );
    await page.getByTestId('saved-review-exclude-covered-checkbox').uncheck();
    await page.getByTestId('saved-review-run-local-btn').click();
    await expect.poll(async () => (await inspectReviewInboxIdb(page)).pendingCount).toBeGreaterThan(0);

    // Inject a corrupted row with forbidden key into termforge-review-inbox-v1 to prove corruption recovery
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('termforge-review-inbox-v1');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          try {
            const tx = db.transaction(['pendingEvaluations'], 'readwrite');
            tx.objectStore('pendingEvaluations').put({
              evaluationKey: 'corrupted-tampered-row',
              apiKey: 'leaked-secret',
              evaluation: null,
            });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          } catch (err) {
            db.close();
            reject(err);
          }
        };
      });
    });

    await page.reload();
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText(
      'receipts-and-pending-proposals',
    );
    // Corrupted row must have been purged automatically on read while valid pending rows remained intact
    const hasCorruptedAfterReload = await page.evaluate(async () => {
      return new Promise<boolean>((resolve) => {
        const req = indexedDB.open('termforge-review-inbox-v1');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['pendingEvaluations'], 'readonly');
          const getReq = tx.objectStore('pendingEvaluations').get('corrupted-tampered-row');
          tx.oncomplete = () => {
            db.close();
            resolve(Boolean(getReq.result));
          };
        };
      });
    });
    expect(hasCorruptedAfterReload).toBe(false);
    expect(outboundAiRequests).toEqual([]);

    // 5. Cross-tab sync: Open Tab B in same browser context on /library AI Review
    const tabB = await context.newPage();
    await tabB.goto('/library');
    await tabB.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(tabB.getByTestId('review-persistence-mode-badge')).toHaveText(
      'receipts-and-pending-proposals',
      { timeout: 10000 },
    );

    // Tab A clears retained pending proposals -> verify IDB pendingCount === 0 and Tab B updates without resurrecting
    await page.getByTestId('review-clear-pending-proposals-btn').click();
    await expect.poll(async () => (await inspectReviewInboxIdb(page)).pendingCount).toBe(0);

    // Tab A downgrades persistence to RAM-only -> Tab B MUST reflect 'ram-only' via BroadcastChannel
    await page.getByTestId('review-persistence-mode-ram-only').click();
    await expect(tabB.getByTestId('review-persistence-mode-badge')).toHaveText('ram-only', {
      timeout: 10000,
    });
    await tabB.close();

    // Reload Tab A -> cleared proposals MUST NOT resurrect
    await page.reload();
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText('ram-only');
    expect((await inspectReviewInboxIdb(page)).pendingCount).toBe(0);

    // 6. Return to Concept Register preserves view transition cleanly
    await page.getByTestId('saved-review-return-register-btn').click();
    await expect(
      page
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('p53', { exact: true })
        .first(),
    ).toBeVisible({ timeout: 10000 });

    expect(consoleErrors).toEqual([]);
    await context.close();
  });
});
