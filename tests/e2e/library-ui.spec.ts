import { expect, test } from '@playwright/test';

test.describe('bilingual terminology library workspace (A5)', () => {
  test('starts genuinely empty, supports EN/TR concept creation, duplicate PD concepts, preview cancel, search, reload persistence, and keyboard error focus', async ({
    page,
  }) => {
    await page.goto('/library');

    // Genuine empty database state
    await expect(page.getByText('Your terminology library is empty')).toBeVisible();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 0');

    // Invalid whitespace submission moves focus to text input and shows error
    await page.getByRole('button', { name: 'New concept' }).click();
    const initialTextInput = page.getByLabel('Initial expression text');
    await initialTextInput.fill('   ');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await expect(page.locator('main').getByRole('alert').first()).toContainText(/empty|whitespace/i);
    await expect(initialTextInput).toBeFocused();

    // Cancel preview leaves snapshot unchanged
    await initialTextInput.fill('TempCancelled');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 0');
    await expect(page.getByText('Your terminology library is empty')).toBeVisible();

    // Create English-only TNF-α
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('TNF-α');
    await page.getByLabel('Language', { exact: true }).selectOption('en');
    await page.getByLabel('Role', { exact: true }).selectOption('preferred');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();

    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
    await page.getByTestId('lexicon-detailed-view').click();
    await expect(page.getByTestId('concept-card')).toHaveCount(1);
    await expect(
      page.getByTestId('concept-card').getByRole('heading', { name: 'TNF-α', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
    ).toBeVisible();

    // Add Turkish expression to TNF-α concept
    await page.getByRole('button', { name: /Add expression/i }).click();
    await page.getByLabel('Expression text').fill('tümör nekroz faktörü alfa');
    await page.getByLabel('Expression language').selectOption('tr');
    await page.getByLabel('Expression role').selectOption('preferred');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();

    await expect(page.getByTestId('library-revision')).toContainText('Rev 2');

    // Reload and verify persistence + search
    await page.reload();
    await page.getByTestId('lexicon-detailed-view').click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 2');
    await expect(page.getByTestId('concept-card')).toHaveCount(1);
    await expect(page.getByTestId('expression-row')).toHaveCount(2);
    await expect(
      page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByTestId('expression-row').getByText('tümör nekroz faktörü alfa', { exact: true }),
    ).toBeVisible();

    // Create two distinct concepts both having "PD"
    for (let i = 0; i < 2; i += 1) {
      await page.getByRole('button', { name: 'New concept' }).click();
      await page.getByLabel('Initial expression text').fill('PD');
      await page.getByLabel('Language', { exact: true }).selectOption('en');
      await page.getByLabel('Role', { exact: true }).selectOption('abbreviation');
      await page.getByRole('button', { name: 'Preview change' }).click();
      await page.getByRole('button', { name: 'Approve and save' }).click();
    }

    await page.locator('#library-lookup-mode').selectOption('substring');
    await page.locator('#library-search').fill('PD');
    await expect(page.getByTestId('concept-card')).toHaveCount(2);
    await expect(page.getByTestId('expression-row')).toHaveCount(2);
  });

  test('detects stale edit from a second view and surfaces denied storage errors cleanly', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page1 = await context.newPage();
    const page2 = await context.newPage();

    await page1.goto('/library');
    await page2.goto('/library');

    // Both pages loaded at revision 0; page1 commits a concept -> revision 1
    await page1.getByRole('button', { name: 'New concept' }).click();
    await page1.getByLabel('Initial expression text').fill('IL-1');
    await page1.getByRole('button', { name: 'Preview change' }).click();
    await page1.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page1.getByTestId('library-revision')).toContainText('Rev 1');

    // page2 still holds revision 0 and attempts to save -> fails with stale error
    await page2.getByRole('button', { name: 'New concept' }).click();
    await page2.getByLabel('Initial expression text').fill('IL-11');
    await page2.getByRole('button', { name: 'Preview change' }).click();
    await page2.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page2.locator('main').getByRole('alert').first()).toContainText(/stale/i);

    // Denied IndexedDB shows explicit error and cannot save
    const deniedContext = await browser.newContext();
    const deniedPage = await deniedContext.newPage();
    await deniedPage.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('Storage denied by policy', 'SecurityError');
        },
      });
    });
    await deniedPage.goto('/library');
    await expect(deniedPage.locator('main').getByRole('alert').first()).toContainText(
      /storage|indexeddb|unavailable|denied/i,
    );
    await expect(deniedPage.getByRole('button', { name: 'New concept' })).toBeDisabled();

    await context.close();
    await deniedContext.close();
  });

  test('counts only active assertions in userConfirmed metric and renders externalRef provenance labels across inspector and expression list views', async ({
    page,
  }) => {
    await page.goto('/library');
    await expect(page.getByTestId('user-confirmed-count')).toHaveText('0');

    // Create a concept with an expression, confirm it, then revoke the assertion in CurationPanel
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('IL-6');
    await page.getByLabel('Language', { exact: true }).selectOption('en');
    await page.getByLabel('Role', { exact: true }).selectOption('preferred');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    await page.getByTestId('lexicon-concept-row').getByRole('button', { name: 'IL-6', exact: true }).click();
    const inspector = page.getByTestId('focused-concept-banner');
    await expect(inspector).toBeVisible();
    await inspector.getByRole('button', { name: 'Confirm expression IL-6', exact: true }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('user-confirmed-count')).toHaveText('1');

    // Revoke the user assertion in CurationPanel
    await page.getByRole('button', { name: /Revoke user assertion/i }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('user-confirmed-count')).toHaveText('0');

    // Verify revoked assertion remains preserved in IndexedDB
    const storedAssertions = await page.evaluate(async () => {
      const req = indexedDB.open('termforge-library-v1');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const records = await new Promise<Array<{ status: string }>>((resolve, reject) => {
        const tx = db.transaction('assertions', 'readonly');
        const read = tx.objectStore('assertions').getAll();
        read.onsuccess = () => resolve(read.result as Array<{ status: string }>);
        read.onerror = () => reject(read.error);
      });
      db.close();
      return records;
    });
    expect(storedAssertions).toHaveLength(1);
    expect(storedAssertions[0]?.status).toBe('revoked');

    // Seed staged-import and reviewed-enrichment provenance records (with source: null and externalRef populated)
    await page.evaluate(async () => {
      const req = indexedDB.open('termforge-library-v1');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const now = new Date().toISOString();
      const conceptId = await new Promise<string>((resolve, reject) => {
        const tx = db.transaction('concepts', 'readonly');
        const read = tx.objectStore('concepts').getAll();
        read.onsuccess = () => resolve((read.result as Array<{ id: string }>)[0].id);
        read.onerror = () => reject(read.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['expressions', 'provenance'], 'readwrite');
        tx.objectStore('expressions').put({
          id: 'expr-staged-1',
          conceptId,
          revision: 0,
          text: 'interleukin-6',
          language: { kind: 'language', tag: 'en' },
          role: 'alternative',
          lifecycleStatus: 'active',
          lexicalMetadata: {
            classKind: 'unknown',
            allowlistedAlternates: [],
            blockedForms: [],
            note: '',
            policyRevision: 0,
          },
          createdAt: now,
          updatedAt: now,
        });
        tx.objectStore('expressions').put({
          id: 'expr-enriched-1',
          conceptId,
          revision: 0,
          text: 'interlökin-6',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          lifecycleStatus: 'active',
          lexicalMetadata: {
            classKind: 'unknown',
            allowlistedAlternates: [],
            blockedForms: [],
            note: '',
            policyRevision: 0,
          },
          createdAt: now,
          updatedAt: now,
        });
        tx.objectStore('provenance').put({
          id: 'prov-staged-1',
          expressionId: 'expr-staged-1',
          kind: 'staged-import',
          createdAt: now,
          source: null,
          externalRef: {
            origin: 'staged-import',
            importFormat: 'csv',
            fileDigest: 'a'.repeat(64),
            mappingDigest: 'b'.repeat(64),
            rowIndex: 3,
            sourceLabel: 'synthetic-import.csv',
          },
        });
        tx.objectStore('provenance').put({
          id: 'prov-enriched-1',
          expressionId: 'expr-enriched-1',
          kind: 'reviewed-enrichment',
          createdAt: now,
          source: null,
          externalRef: {
            origin: 'reviewed-enrichment',
            packetId: 'pkt-abcd1234-9999',
            taskId: 'tsk-efgh5678-0000',
            slotId: 'slot-1',
            responseDigest: 'c'.repeat(64),
            suggestionId: 'sug-1',
            sourceLabel: 'Enrichment batch A',
          },
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });

    await page.reload();
    await expect(page.getByTestId('user-confirmed-count')).toHaveText('0');

    // 1. FocusedConceptInspectionBanner distinguishes External attribution from Retained source / No retained source
    await page.getByTestId('lexicon-concept-row').getByRole('button', { name: 'IL-6', exact: true }).click();
    await expect(inspector).toContainText('External attribution: synthetic-import.csv (CSV, row 4)');
    await expect(inspector).toContainText('External attribution: Enrichment batch A (packet pkt-abcd, task tsk-efgh)');
    await expect(inspector).toContainText('No retained source');

    // 2. ExpressionList concept-grouped view (Detailed view -> Concepts tab)
    await page.getByTestId('lexicon-detailed-view').click();
    const stagedGroupedRow = page.getByTestId('expression-row').filter({ hasText: 'interleukin-6' });
    const enrichedGroupedRow = page.getByTestId('expression-row').filter({ hasText: 'interlökin-6' });
    const manualGroupedRow = page.getByTestId('expression-row').filter({ hasText: 'IL-6' });

    await expect(stagedGroupedRow).toContainText('External attribution: synthetic-import.csv (CSV, row 4)');
    await expect(stagedGroupedRow).not.toContainText(/no retained source/i);
    await expect(enrichedGroupedRow).toContainText('External attribution: Enrichment batch A (packet pkt-abcd, task tsk-efgh)');
    await expect(enrichedGroupedRow).not.toContainText(/no retained source/i);
    await expect(manualGroupedRow).toContainText('No retained source');

    // 3. ExpressionList flat expressions view (Expressions tab)
    await page.getByRole('tab', { name: 'Expressions', exact: true }).click();
    const stagedFlatRow = page.getByTestId('expression-row').filter({ hasText: 'interleukin-6' });
    const enrichedFlatRow = page.getByTestId('expression-row').filter({ hasText: 'interlökin-6' });
    const manualFlatRow = page.getByTestId('expression-row').filter({ hasText: 'IL-6' });

    await expect(stagedFlatRow).toContainText('External attribution: synthetic-import.csv (CSV, row 4)');
    await expect(stagedFlatRow).not.toContainText(/no retained source/i);
    await expect(enrichedFlatRow).toContainText('External attribution: Enrichment batch A (packet pkt-abcd, task tsk-efgh)');
    await expect(enrichedFlatRow).not.toContainText(/no retained source/i);
    await expect(manualFlatRow).toContainText('No retained source');

    // 4. Verify Turkish locale renders localized provenance labels
    await page.evaluate(() => {
      window.localStorage.setItem('termforge.ui-locale.v1', 'tr');
    });
    await page.reload();
    await page.getByTestId('lexicon-concept-row').getByRole('button', { name: 'IL-6', exact: true }).click();
    await expect(inspector).toContainText('Dış kaynak atfı: synthetic-import.csv (CSV, satır 4)');
    await expect(inspector).toContainText('Dış kaynak atfı: Enrichment batch A (paket pkt-abcd, görev tsk-efgh)');
    await expect(inspector).toContainText('Saklanan kaynak yok');
  });
});
