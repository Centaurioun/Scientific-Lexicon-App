import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

async function bundleQ01bHarness(): Promise<string> {
  const root = process.cwd();
  const result = await build({
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    oxc: {
      jsx: {
        runtime: 'automatic',
        development: false,
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/tf-research-03-q01b-harness.tsx'),
        formats: ['iife'],
        name: 'TermForgeQ01bHarness',
        fileName: () => 'q01b-harness.js',
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected RollupOutput from Vite bundle');
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing Q01B harness chunk');
  return chunk.code;
}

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

interface StagingIdbDump {
  readonly meta: {
    readonly persistenceMode?: string;
    readonly storeEpoch?: number;
  } | null;
  readonly headers: unknown[];
  readonly rows: unknown[];
}

async function readStagingIdbDump(page: import('@playwright/test').Page): Promise<StagingIdbDump> {
  return page.evaluate(async () => {
    return new Promise<StagingIdbDump>((resolve, reject) => {
      const req = indexedDB.open('termforge-staging-v1');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['meta', 'collections', 'rows'], 'readonly');
        const mReq = tx.objectStore('meta').get('staging-store-meta');
        const hReq = tx.objectStore('collections').getAll();
        const rReq = tx.objectStore('rows').getAll();
        tx.oncomplete = () => {
          db.close();
          resolve({
            meta: (mReq.result as StagingIdbDump['meta']) ?? null,
            headers: hReq.result ?? [],
            rows: rReq.result ?? [],
          });
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
}

async function writePreReceiptCrashManifestToIdb(
  page: import('@playwright/test').Page,
  params: {
    readonly prePromotionHeader: Record<string, unknown>;
    readonly prePromotionRows: Array<Record<string, unknown>>;
    readonly pendingPromotionManifest: Record<string, unknown>;
  },
): Promise<void> {
  await page.evaluate(
    async ({ prePromotionHeader, prePromotionRows, pendingPromotionManifest }) => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('termforge-staging-v1');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['collections', 'rows'], 'readwrite');
          const colStore = tx.objectStore('collections');
          const rowStore = tx.objectStore('rows');
          colStore.clear();
          rowStore.clear();
          colStore.put({
            ...prePromotionHeader,
            pendingPromotionManifest,
          });
          for (const rowRec of prePromotionRows) {
            rowStore.put(rowRec);
          }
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
    },
    params,
  );
}

test.describe('TF-HARDEN-01 Independent Review Closure — Real Chromium IndexedDB & Web Locks E2E', () => {
  test('IC-01 durable close/reopen crash recovery recovers valid row attribution with 0 duplicate writes and rejects tampered manifest attribution cleanly', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page1 = await context.newPage();

    const consoleErrors: string[] = [];
    page1.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await seedCanonicalConcept(page1, 'Clinical attachment loss');

    await page1.goto('/exchange');
    await expect(page1.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    await page1.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page1.getByTestId('staging-collections-workspace')).toBeVisible();

    await page1.getByTestId('staging-mode-saved-btn').click();
    await expect(page1.getByTestId('staging-mode-saved-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page1.getByTestId('staging-create-collection-input').fill('IC01 Crash Recovery Batch');
    await page1.getByTestId('staging-create-collection-btn').click();
    await expect(page1.getByTestId('staging-intake-panel')).toBeVisible();
    await page1.getByTestId('staging-load-g04-cases-btn').click();
    await page1.getByTestId('staging-import-append-btn').click();
    await expect(page1.getByTestId('staging-reconciliation-table')).toBeVisible();

    // Approve Row #6 ('Supracrestal tissue attachment') and Row #3 ('Gingival crevicular fluid')
    await page1.getByTestId('staging-inspect-row-6').click();
    await page1.getByTestId('staging-decision-kind-select').selectOption('prepare-new-concept');
    await page1.getByTestId('staging-decision-note-input').fill('IC01 Row 6');
    await page1.getByTestId('staging-save-decision-btn').click();

    await page1.getByTestId('staging-inspect-row-3').click();
    await page1.getByTestId('staging-decision-kind-select').selectOption('prepare-new-concept');
    await page1.getByTestId('staging-decision-note-input').fill('IC01 Row 3');
    await page1.getByTestId('staging-save-decision-btn').click();

    await expect
      .poll(async () => (await readStagingIdbDump(page1)).rows.length, { timeout: 10000 })
      .toBe(16);

    // Snapshot valid pre-promotion IndexedDB state (contentDigest excludes pendingPromotionManifest)
    const preDump = await readStagingIdbDump(page1);
    const preHeader = preDump.headers[0] as Record<string, unknown>;
    const preRows = preDump.rows as Array<Record<string, unknown>>;

    // Export required pre-commit backup & execute real canonical promotion
    const downloadPromise = page1.waitForEvent('download');
    await page1.getByTestId('staging-promotion-export-backup-btn').click();
    await downloadPromise;
    await page1.getByTestId('staging-promotion-backup-checkbox').check();
    await page1.getByTestId('staging-promotion-confirm-checkbox').check();
    await page1.getByTestId('staging-promotion-execute-btn').click();

    await expect(page1.getByTestId('staging-promotion-receipts-list')).toBeVisible({
      timeout: 15000,
    });
    await expect(page1.getByTestId('staging-row-promotion-badge-6')).toBeVisible();

    const postDump = await readStagingIdbDump(page1);
    const postHeader = postDump.headers[0] as {
      readonly collectionGeneration: string;
      readonly promotionReceipts?: Array<{
        readonly promotionRunId: string;
        readonly batchId: string;
        readonly batchIndex: number;
        readonly batchPayloadDigest: string;
        readonly opIds: readonly string[];
        readonly expectedOps?: Array<{
          readonly opId: string;
          readonly kind: string;
          readonly recordIds: readonly string[];
          readonly rowId?: string;
        }>;
        readonly promotedRowIds: readonly string[];
        readonly createdConceptIds: readonly string[];
        readonly updatedConceptIds: readonly string[];
        readonly committedLibraryGeneration: string;
        readonly committedLibraryRevision: number;
      }>;
    };
    const committedReceipt = postHeader.promotionReceipts![0]!;
    const postRows = postDump.rows as Array<{
      readonly row: {
        readonly rowId: string;
        readonly rowNumber: number;
        readonly reconciliationDecision: {
          readonly promotionStatus?: string;
          readonly promotedConceptId?: string | null;
        };
      };
    }>;

    const promotedRowOutcomes = committedReceipt.promotedRowIds.map((rid) => {
      const r = postRows.find((rec) => rec.row.rowId === rid)!.row;
      return {
        rowId: rid,
        status: r.reconciliationDecision.promotionStatus!,
        conceptId: r.reconciliationDecision.promotedConceptId!,
      };
    });

    // Simulate post-commit / pre-receipt crash before closing tab:
    // canonical Lexicon has committed concepts, staging still holds pre-receipt rows + v2 pendingPromotionManifest
    await writePreReceiptCrashManifestToIdb(page1, {
      prePromotionHeader: preHeader,
      prePromotionRows: preRows,
      pendingPromotionManifest: {
        schemaVersion: 2,
        promotionRunId: committedReceipt.promotionRunId,
        planDigest: committedReceipt.batchPayloadDigest,
        collectionGeneration: postHeader.collectionGeneration,
        libraryGeneration: committedReceipt.committedLibraryGeneration,
        createdAtIso: '2026-12-08T12:00:00.000Z',
        batches: [
          {
            batchId: committedReceipt.batchId,
            batchIndex: committedReceipt.batchIndex,
            batchPayloadDigest: committedReceipt.batchPayloadDigest,
            expectedAppliedRevision: committedReceipt.committedLibraryRevision,
            opIds: committedReceipt.opIds,
            expectedOps: committedReceipt.expectedOps ?? [],
            promotedRowIds: committedReceipt.promotedRowIds,
            createdConceptIds: committedReceipt.createdConceptIds,
            updatedConceptIds: committedReceipt.updatedConceptIds,
            rowOutcomes: promotedRowOutcomes,
          },
        ],
      },
    });

    // Close page1 completely and reopen in a fresh page (durable close/reopen test)
    await page1.close();

    const page2 = await context.newPage();
    page2.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page2.goto('/exchange');
    await page2.getByTestId('import-mode-staging-collections-btn').click();

    // Auto-recovery on load recovers exact receipts & clears pendingPromotionManifest with zero duplicates
    await expect(page2.getByTestId('staging-promotion-receipts-list')).toBeVisible({
      timeout: 15000,
    });
    await expect(page2.getByTestId('staging-row-promotion-badge-6')).toBeVisible();
    await expect(page2.getByTestId('staging-row-promotion-badge-3')).toBeVisible();
    await expect
      .poll(
        async () => {
          const d = await readStagingIdbDump(page2);
          return (d.headers[0] as { pendingPromotionManifest?: unknown } | undefined)
            ?.pendingPromotionManifest;
        },
        { timeout: 10000 },
      )
      .toBeUndefined();

    // Part B: Now inject a TAMPERED pendingPromotionManifest (swap Row #6 attribution to innocent Row #2)
    // and verify close/reopen rejects false attribution, shows warning, and keeps canonical library intact!
    const innocentRow2 = postRows.find((r) => r.row.rowNumber === 2)!;
    const row6Outcome = promotedRowOutcomes.find(
      (o) => o.rowId === postRows.find((r) => r.row.rowNumber === 6)!.row.rowId,
    )!;
    const row3Outcome = promotedRowOutcomes.find(
      (o) => o.rowId !== row6Outcome.rowId,
    )!;

    await writePreReceiptCrashManifestToIdb(page2, {
      prePromotionHeader: preHeader,
      prePromotionRows: preRows,
      pendingPromotionManifest: {
        schemaVersion: 2,
        promotionRunId: committedReceipt.promotionRunId,
        planDigest: committedReceipt.batchPayloadDigest,
        collectionGeneration: postHeader.collectionGeneration,
        libraryGeneration: committedReceipt.committedLibraryGeneration,
        createdAtIso: '2026-12-08T12:05:00.000Z',
        batches: [
          {
            batchId: committedReceipt.batchId,
            batchIndex: committedReceipt.batchIndex,
            batchPayloadDigest: committedReceipt.batchPayloadDigest,
            expectedAppliedRevision: committedReceipt.committedLibraryRevision,
            opIds: committedReceipt.opIds,
            expectedOps: committedReceipt.expectedOps ?? [],
            promotedRowIds: [innocentRow2.row.rowId, row3Outcome.rowId],
            createdConceptIds: committedReceipt.createdConceptIds,
            updatedConceptIds: committedReceipt.updatedConceptIds,
            rowOutcomes: [
              {
                rowId: innocentRow2.row.rowId,
                status: 'promoted-new',
                conceptId: row6Outcome.conceptId,
              },
              row3Outcome,
            ],
          },
        ],
      },
    });

    await page2.close();
    const page3 = await context.newPage();
    page3.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page3.goto('/exchange');
    await page3.getByTestId('import-mode-staging-collections-btn').click();

    await expect(page3.getByTestId('staging-warning-banner')).toBeVisible({ timeout: 15000 });
    await expect(page3.getByTestId('staging-row-promotion-badge-2')).toHaveCount(0);

    // Canonical Library concepts remain completely intact with zero duplicates
    await page3.goto('/library');
    await expect(page3.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
    await expect(
      page3
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('Supracrestal tissue attachment', { exact: true }),
    ).toHaveCount(1);
    await expect(
      page3
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('Gingival crevicular fluid', { exact: true }),
    ).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
    await context.close();
  });

  test('IC-03 2-tab real Web Locks + IndexedDB coordination serializes restoreCollections vs concurrent saveCollection cleanly without silent overwrite', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();

    const consoleErrors: string[] = [];
    tab1.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    tab2.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await tab1.goto('/exchange');
    await expect(tab1.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    await tab1.getByTestId('import-mode-staging-collections-btn').click();
    await tab1.getByTestId('staging-mode-saved-btn').click();
    await expect(tab1.getByTestId('staging-mode-saved-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await tab1.getByTestId('staging-create-collection-input').fill('IC03 TwoTab Collection');
    await tab1.getByTestId('staging-create-collection-btn').click();
    await tab1.getByTestId('staging-load-g04-cases-btn').click();
    await tab1.getByTestId('staging-import-append-btn').click();
    await expect(tab1.getByTestId('staging-reconciliation-table')).toBeVisible();

    // Wait for IndexedDB write in Tab 1
    await expect
      .poll(async () => (await readStagingIdbDump(tab1)).rows.length, { timeout: 10000 })
      .toBe(16);

    // Export Staging JSON backup in Tab 1 for UI restore contention test in Tab 2
    const exportDownloadPromise = tab1.waitForEvent('download');
    await tab1.getByTestId('staging-export-json-btn').click();
    const exportDownload = await exportDownloadPromise;
    const backupFilePath = await exportDownload.path();
    expect(backupFilePath).toBeTruthy();

    // Open Tab 2 on the same origin -> loads saved collection at the same storeEpoch
    await tab2.goto('/exchange');
    await tab2.getByTestId('import-mode-staging-collections-btn').click();
    await expect(tab2.getByTestId('staging-reconciliation-table')).toBeVisible({
      timeout: 15000,
    });

    // Stage restore backup in Tab 2 and check overwrite confirmation
    await tab2.getByTestId('staging-restore-file-input').setInputFiles(backupFilePath!);
    await expect(tab2.getByTestId('staging-recovery-confirm')).toBeVisible({ timeout: 10000 });
    await tab2.getByTestId('staging-recovery-overwrite-checkbox').check();
    await expect(tab2.getByTestId('staging-recovery-replace-btn')).toBeEnabled();

    // Prepare Tab 1's row 4 edit BEFORE the concurrent lock/restore race so its storeEpoch stays at epoch E
    await tab1.getByTestId('staging-inspect-row-4').click();
    await tab1.getByTestId('staging-work-tr-input').fill('Stale tab1 overwrite attempt');

    // Hold real browser Web Lock in Tab 1 for 800ms, then queue Tab 2 restoreCollections FIRST
    // and Tab 1 saveCollection SECOND while the lock is still held.
    const lockTimingPromise = tab1.evaluate(async () => {
      const start = performance.now();
      return await new Promise<{ heldAtMs: number; releasedAtMs: number }>((resolve) => {
        void navigator.locks.request(
          'termforge-staging-lock-v1:termforge-staging-v1:global',
          { mode: 'exclusive' },
          async () => {
            const heldAtMs = performance.now() - start;
            await new Promise((r) => setTimeout(r, 800));
            const releasedAtMs = performance.now() - start;
            resolve({ heldAtMs, releasedAtMs });
          },
        );
      });
    });

    // Ensure Tab 1 has acquired the Web Lock before Tab 2 enters the queue
    await tab1.waitForTimeout(100);

    // While Tab 1 holds the browser Web Lock, Tab 2 clicks Restore (replace-all) first
    const tab2StartMs = Date.now();
    await tab2.getByTestId('staging-recovery-replace-btn').click();
    await tab1.waitForTimeout(200);

    // While Tab 1 STILL holds the Web Lock (~500ms left), Tab 1 triggers saveWorking (captures old storeEpoch!)
    await tab1.getByTestId('staging-save-working-btn').click();

    // Tab 2 MUST wait for Tab 1's Web Lock release before finishing restore
    const lockTiming = await lockTimingPromise;
    expect(lockTiming.releasedAtMs).toBeGreaterThanOrEqual(750);

    await expect(tab2.getByTestId('staging-status-banner')).toBeVisible({ timeout: 10000 });
    const tab2ElapsedMs = Date.now() - tab2StartMs;
    expect(tab2ElapsedMs).toBeGreaterThanOrEqual(600);

    // Tab 2's restoreCollections bumped storeEpoch in IndexedDB!
    const epochAfterRestore = (await readStagingIdbDump(tab2)).meta?.storeEpoch ?? 0;
    expect(epochAfterRestore).toBeGreaterThanOrEqual(2);

    // Tab 1's queued saveCollection ran AFTER Tab 2's restoreCollections with its stale storeEpoch -> MUST fail closed!
    await expect(tab1.getByTestId('staging-error-banner')).toBeVisible({ timeout: 10000 });

    // Confirm Tab 1's stale edit did NOT overwrite IndexedDB
    const finalDump = await readStagingIdbDump(tab1);
    const savedRow4 = (
      finalDump.rows as Array<{
        readonly row: {
          readonly rowNumber: number;
          readonly workingValues: { readonly trExpression: string | null };
        };
      }>
    ).find((r) => r.row.rowNumber === 4)!;
    expect(savedRow4.row.workingValues.trExpression).not.toBe('Stale tab1 overwrite attempt');

    expect(consoleErrors).toEqual([]);
    await context.close();
  });

  test('Q01-B (1): real executeStagingPromotionPlan persists pre-commit manifest on fault-injected receipt failure before close/reopen auto-recovery with 0 replay', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page1 = await context.newPage();

    const consoleErrors: string[] = [];
    page1.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page1.goto('/exchange');
    await expect(page1.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    const bundleCode = await bundleQ01bHarness();
    await page1.addScriptTag({ content: bundleCode });

    // Execute REAL executeStagingPromotionPlan against REAL Chromium IndexedDB with test-owned
    // fault injection ONLY inside persistCollectionUpdate (after canonical applyChange commits).
    const setupRes = await page1.evaluate(async () => {
      const h = (
        window as unknown as {
          __q01bHarness: {
            runExecutorInterruptionSetup: () => Promise<Record<string, unknown>>;
          };
        }
      ).__q01bHarness;
      return h.runExecutorInterruptionSetup();
    });

    expect(setupRes).toMatchObject({
      execStatus: 'partial-failed',
      manifestPersistCalls: 1,
      receiptPersistAttempted: 1,
      hasPendingManifestInIdb: true,
      manifestBatchCount: 1,
      stagingReceiptsCountInIdb: 0,
      promotedRowStatusesInIdb: ['not-promoted', 'not-promoted'],
      canonicalBatchPresentInIdb: true,
      canonicalBatchDigest: setupRes.expectedBatchDigest,
      canonicalAuditOpsForBatch: 6,
      createdExpressionsCount: 2,
    });
    expect(setupRes.manifestBatchId).toBeTruthy();

    const revAfterCommit = setupRes.canonicalLibraryRevisionAfterFault as number;

    // Close page1 completely WITHOUT any post-commit manifest reconstruction
    await page1.close();

    // Open fresh page2 on /exchange -> real app mount loads IndexedDB and runs real auto-recovery
    const page2 = await context.newPage();
    page2.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page2.goto('/exchange');
    await page2.getByTestId('import-mode-staging-collections-btn').click();

    await expect(page2.getByTestId('staging-promotion-receipts-list')).toBeVisible({
      timeout: 15000,
    });
    await expect(page2.getByTestId('staging-promotion-receipt-status-1')).toHaveClass(/tag-accent/);
    await expect(page2.getByTestId('staging-row-promotion-badge-1')).toBeVisible();
    await expect(page2.getByTestId('staging-row-promotion-badge-2')).toBeVisible();

    // pendingPromotionManifest cleared automatically after receipt persisted cleanly
    await expect
      .poll(
        async () => {
          const d = await readStagingIdbDump(page2);
          return (d.headers[0] as { pendingPromotionManifest?: unknown } | undefined)
            ?.pendingPromotionManifest;
        },
        { timeout: 10000 },
      )
      .toBeUndefined();

    // Verify zero second canonical apply by reading real termforge-library-v1 metadata/concepts
    await page2.goto('/library');
    await expect(page2.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
    const libState = await page2.evaluate(async () => {
      return new Promise<{ revision: number; batchCount: number; pocketCount: number }>(
        (resolve, reject) => {
          const req = indexedDB.open('termforge-library-v1');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['meta', 'batches', 'expressions'], 'readonly');
            const mReq = tx.objectStore('meta').get('library');
            const bReq = tx.objectStore('batches').getAll();
            const eReq = tx.objectStore('expressions').getAll();
            tx.onerror = () => {
              db.close();
              reject(tx.error ?? new Error('IDB transaction error'));
            };
            tx.oncomplete = () => {
              db.close();
              const meta = mReq.result as { libraryRevision?: number } | undefined;
              if (!meta || typeof meta.libraryRevision !== 'number') {
                reject(new Error('Missing library meta record in termforge-library-v1'));
                return;
              }
              resolve({
                revision: meta.libraryRevision,
                batchCount: (bReq.result ?? []).length,
                pocketCount: (eReq.result as Array<{ text: string }>).filter(
                  (e) => e.text === 'Periodontal pocket',
                ).length,
              });
            };
          };
        },
      );
    });
    expect(libState.revision).toBe(revAfterCommit);
    expect(libState.batchCount).toBe(1);
    expect(libState.pocketCount).toBe(1);
    expect(consoleErrors).toEqual([]);

    await context.close();
  });

  test('Q01-B (2): deterministic same-origin restoreCollections vs promotion critical section using real Web Locks and authoritative storeEpoch CAS', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/exchange');
    await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    const bundleCode = await bundleQ01bHarness();
    await page.addScriptTag({ content: bundleCode });

    const res = await page.evaluate(async () => {
      const h = (
        window as unknown as {
          __q01bHarness: {
            runRestoreVsPromotionCriticalSection: () => Promise<{
              readonly scenarioA: Record<string, unknown>;
              readonly scenarioB: Record<string, unknown>;
              readonly scenarioC: Record<string, unknown>;
            }>;
          };
        }
      ).__q01bHarness;
      return h.runRestoreVsPromotionCriticalSection();
    });

    // Scenario A (replace-all): replacement removed target collection before Batch 1 -> deleted/cleared block, 0 writes
    expect(res.scenarioA).toMatchObject({
      restoreOk: true,
      execStatus: 'stale-blocked',
      canonicalRevisionAfter: 0,
      replacementCollectionIntact: true,
    });
    expect(res.scenarioA.execErrorMessage as string).toMatch(/deleted or cleared/i);

    // Scenario B: Batch 1 committed, stale-epoch restore rejected EPOCH_CONFLICT, valid-epoch restore won before Batch 2 -> Batch 2 aborted cleanly
    expect(res.scenarioB).toMatchObject({
      execStatus: 'partial-failed',
      committedReceiptsCount: 1,
      failedBatchId: res.scenarioB.batch2Id,
      canonicalBatchesAfter: [res.scenarioB.batch1Id],
      canonicalRevisionAfter: 1,
      replacementCollectionIntact: true,
      staleRestoreOutcome: { ok: false, errorCode: 'EPOCH_CONFLICT' },
      validRestoreOutcome: { ok: true },
    });

    // Scenario C (merge-by-id keeping collection present): bumped storeEpoch CAS blocks Batch 1 cleanly with 0 writes
    expect(res.scenarioC).toMatchObject({
      restoreOk: true,
      execStatus: 'stale-blocked',
      canonicalRevisionAfter: res.scenarioC.canonicalRevisionBefore,
    });
    expect(res.scenarioC.execErrorMessage as string).toMatch(/storeEpoch changed/i);
    expect(consoleErrors).toEqual([]);

    await context.close();
  });

  test('Q01-B (3): mounted StagingPromotionAndAiPanel stops on changed Batch-2 digest, preserves Batch 1, clears stale approval, and commits rebuilt remaining plan', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.route('**/__q01b_panel__.html', async (route) => {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="en"><head><link rel="icon" href="data:,"></head><body><div id="q01b-root"></div></body></html>',
      });
    });

    await page.goto('/__q01b_panel__.html');
    const bundleCode = await bundleQ01bHarness();
    await page.addScriptTag({ content: bundleCode });
    await page.evaluate(async () => {
      await (
        window as unknown as {
          __q01bHarness: { mountChangedDigestPanel: () => Promise<void> };
        }
      ).__q01bHarness.mountChangedDigestPanel();
    });

    await expect(page.getByTestId('staging-promotion-diff-table')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('staging-promotion-execute-btn')).toContainText('2 Batch');

    // Step 1: Export pre-commit backup, check backup + approval checkboxes, execute 2-batch plan
    const dl1Promise = page.waitForEvent('download');
    await page.getByTestId('staging-promotion-export-backup-btn').click();
    await dl1Promise;
    await page.getByTestId('staging-promotion-backup-checkbox').check();
    await page.getByTestId('staging-promotion-confirm-checkbox').check();
    await page.getByTestId('staging-promotion-execute-btn').click();

    // Batch 1 commits cleanly; Batch 2 hits genuine reconciled digest divergence -> safe partial stop
    await expect(page.getByTestId('staging-promotion-error')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('staging-promotion-error')).toContainText(/diverged/i);
    await expect(page.getByTestId('staging-promotion-error')).toContainText(/re-approve/i);
    await expect(page.getByTestId('staging-promotion-receipts-list')).toContainText('Batch #1');
    await expect(page.getByTestId('staging-promotion-receipts-list')).not.toContainText('Batch #2');

    // Stale approval & backup readiness must be cleared cleanly
    await expect(page.getByTestId('staging-promotion-confirm-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('staging-promotion-backup-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('staging-promotion-execute-btn')).toBeDisabled();

    // User adjusts row #84 complementary fields to rebuild a valid remaining 1-batch plan
    await page.evaluate(async () => {
      await (
        window as unknown as {
          __q01bPanel: { narrowLastRowToEnExpressionOnly: () => Promise<void> };
        }
      ).__q01bPanel.narrowLastRowToEnExpressionOnly();
    });

    await expect(page.getByTestId('staging-promotion-execute-btn')).toContainText('1 Batch');
    const dl2Promise = page.waitForEvent('download');
    await page.getByTestId('staging-promotion-export-backup-btn').click();
    await dl2Promise;
    await page.getByTestId('staging-promotion-backup-checkbox').check();
    await page.getByTestId('staging-promotion-confirm-checkbox').check();
    await expect(page.getByTestId('staging-promotion-execute-btn')).toBeEnabled();
    await page.getByTestId('staging-promotion-execute-btn').click();

    await expect(page.getByTestId('staging-promotion-notice')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('staging-promotion-receipts-list')).toContainText('(2)');
    await expect(page.getByTestId('staging-promotion-unverified-receipts-banner')).toHaveCount(0);

    const finalState = await page.evaluate(() => {
      return (
        window as unknown as {
          __q01bPanel: {
            getState: () => {
              receiptCount: number;
              canonicalConceptCount: number;
              hasAltExprOnSeededConcept: boolean;
            };
          };
        }
      ).__q01bPanel.getState();
    });
    expect(finalState.receiptCount).toBe(2);
    expect(finalState.canonicalConceptCount).toBe(84); // 1 seeded + 83 newly created
    expect(finalState.hasAltExprOnSeededConcept).toBe(true);
    expect(errors).toEqual([]);

    await context.close();
  });
});
