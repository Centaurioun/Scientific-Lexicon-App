import { expect, test } from '@playwright/test';

async function inspectReviewInboxIdb(page: import('@playwright/test').Page): Promise<{
  exists: boolean;
  receiptsCount: number;
  pendingCount: number;
  generations: string[];
}> {
  return page.evaluate(async () => {
    const dbName = 'termforge-review-inbox-v1';
    return new Promise((resolve) => {
      const req = indexedDB.open(dbName);
      req.onerror = () =>
        resolve({ exists: false, receiptsCount: 0, pendingCount: 0, generations: [] });
      req.onsuccess = () => {
        const db = req.result;
        const stores = Array.from(db.objectStoreNames);
        if (!stores.includes('receipts') || !stores.includes('pendingEvaluations')) {
          db.close();
          resolve({ exists: false, receiptsCount: 0, pendingCount: 0, generations: [] });
          return;
        }
        const tx = db.transaction(['receipts', 'pendingEvaluations'], 'readonly');
        const rReq = tx.objectStore('receipts').getAll();
        const pReq = tx.objectStore('pendingEvaluations').getAll();
        tx.oncomplete = () => {
          db.close();
          const receipts = (rReq.result ?? []) as Array<{ libraryGeneration?: string }>;
          const pending = (pReq.result ?? []) as Array<{ libraryGeneration?: string }>;
          const gens = new Set<string>();
          for (const r of receipts) if (r.libraryGeneration) gens.add(r.libraryGeneration);
          for (const p of pending) if (p.libraryGeneration) gens.add(p.libraryGeneration);
          resolve({
            exists: true,
            receiptsCount: receipts.length,
            pendingCount: pending.length,
            generations: Array.from(gens),
          });
        };
        tx.onerror = () => {
          db.close();
          resolve({ exists: true, receiptsCount: 0, pendingCount: 0, generations: [] });
        };
      };
    });
  });
}

test.describe('Cross-store Review Inbox generation hygiene on Lexicon recovery', () => {
  test('purges stale generation-A Review Inbox rows from IndexedDB after Lexicon reset in BackupPanel', async ({
    page,
  }) => {
    // 1. Seed a saved concept in Lexicon (generation A)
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
      .fill('TNF-alpha');
    await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
    await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
    await expect(
      page
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('TNF-alpha', { exact: true })
        .first(),
    ).toBeVisible({ timeout: 10000 });

    // 2. Enable opt-in Review Inbox persistence (receipts-and-pending-proposals) and run local review
    await page.getByTestId('lexicon-open-ai-review-btn').click();
    await expect(page.getByTestId('saved-lexicon-ai-review-panel')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('review-persistence-mode-receipts-and-pending-proposals').click();
    await expect(page.getByTestId('review-persistence-mode-badge')).toHaveText(
      'receipts-and-pending-proposals',
    );
    await page.getByTestId('saved-review-run-local-btn').click();
    await expect(page.getByTestId('shared-review-inbox-list')).toBeVisible({ timeout: 10000 });

    // Confirm generation-A rows exist in termforge-review-inbox-v1 IndexedDB
    await expect
      .poll(async () => (await inspectReviewInboxIdb(page)).receiptsCount)
      .toBeGreaterThan(0);
    const beforeResetIdb = await inspectReviewInboxIdb(page);
    expect(beforeResetIdb.receiptsCount).toBeGreaterThan(0);
    expect(beforeResetIdb.pendingCount).toBeGreaterThan(0);
    expect(beforeResetIdb.generations.length).toBe(1);
    const generationA = beforeResetIdb.generations[0]!;

    // 3. Navigate to Data Management -> Restore & Reset, reset Lexicon to empty (mints generation B)
    await page.goto('/exchange');
    await page.getByTestId('data-task-restore').click();
    await expect(page.getByTestId('reset-empty-preview')).toBeVisible({ timeout: 10000 });

    const preResetBackupDownload = page.waitForEvent('download');
    await page.getByTestId('offer-reset-backup').click();
    await preResetBackupDownload;

    await expect(page.getByTestId('reset-panel-confirmation-phrase')).toBeVisible();
    const resetPhrase = (
      await page.getByTestId('reset-panel-confirmation-phrase').textContent()
    )?.trim() ?? '';
    expect(resetPhrase.length).toBeGreaterThan(0);

    await page.getByTestId('ack-reset-backup-download').check();
    await page.getByTestId('typed-reset-confirmation').fill(resetPhrase);
    await page.getByTestId('confirm-empty-reset').click();

    await expect(page.getByTestId('header-revision')).toContainText('Rev 2', { timeout: 10000 });
    await expect(page.getByTestId('backup-recovery-panel').getByRole('status')).toBeVisible({
      timeout: 10000,
    });

    // 4. Assert zero generation-A rows remain in termforge-review-inbox-v1 IndexedDB
    // (poll because post-commit cleanup is non-blocking and fires after recovery status renders)
    await expect
      .poll(async () => (await inspectReviewInboxIdb(page)).receiptsCount, { timeout: 10000 })
      .toBe(0);
    await expect
      .poll(async () => (await inspectReviewInboxIdb(page)).pendingCount, { timeout: 10000 })
      .toBe(0);
    const afterResetIdb = await inspectReviewInboxIdb(page);
    expect(afterResetIdb.receiptsCount).toBe(0);
    expect(afterResetIdb.pendingCount).toBe(0);
    expect(afterResetIdb.generations).not.toContain(generationA);
  });
});
