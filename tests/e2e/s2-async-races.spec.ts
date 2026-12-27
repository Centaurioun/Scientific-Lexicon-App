import { expect, test } from '@playwright/test';

test('out-of-order document reads cannot replace the newest selected source', async ({ page }) => {
  await page.addInitScript(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      const delay = this.name === 'slow.md' ? 300 : 0;
      return new Promise<ArrayBuffer>((resolve, reject) => {
        window.setTimeout(() => original.call(this).then(resolve, reject), delay);
      });
    };
  });

  await page.goto('/extraction');
  const input = page.locator('#txt-file-input');
  await input.setInputFiles({
    name: 'slow.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Old source\n\nperiodontal ligament'),
  });
  await input.setInputFiles({
    name: 'newest.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Newest source\n\nGram staining'),
  });

  await expect(page.locator('#source-text-area')).toHaveValue('# Newest source\n\nGram staining');
  await expect(page.locator('main').getByRole('status')).toContainText('newest.md');
  await page.waitForTimeout(350);
  await expect(page.locator('#source-text-area')).toHaveValue('# Newest source\n\nGram staining');
});

test('clearing an active dictionary pack invalidates an overlapping delayed upload', async ({ page }) => {
  await page.addInitScript(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow-pack.json') return original.call(this);
      return new Promise<ArrayBuffer>((resolve, reject) => {
        window.setTimeout(() => original.call(this).then(resolve, reject), 300);
      });
    };
  });

  const pack = (id: string, name: string) => JSON.stringify({
    format: 'termforge-dictionary-pack',
    version: 1,
    id,
    name,
    source: {
      authority: 'Synthetic fixture',
      uri: 'https://example.invalid/synthetic-pack',
      release: 'fixture-v1',
      license: 'synthetic-only',
    },
    entries: [{ id: `${id}-entry`, text: 'Na+/K+-ATPase', language: { kind: 'shared' } }],
  });

  await page.goto('/extraction');
    await page.getByTestId('toggle-advanced-settings-btn').click();
  const input = page.locator('#dictionary-pack-input');
  await input.setInputFiles({
    name: 'first-pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(pack('synthetic-pack-one', 'First synthetic pack')),
  });
  await expect(page.locator('main')).toContainText('First synthetic pack');

  await input.setInputFiles({
    name: 'slow-pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(pack('synthetic-pack-two', 'Delayed synthetic pack')),
  });
  await page.getByRole('button', { name: 'Clear pack' }).click();
  await page.waitForTimeout(350);

  await expect(page.locator('main')).not.toContainText('Active session pack:');
  await expect(page.locator('main')).not.toContainText('Delayed synthetic pack');
});

test('rejects arbitrary schema-valid and tampered dictionary packs in UI without bypass (QC01)', async ({
  page,
}) => {
  await page.goto('/extraction');
    await page.getByTestId('toggle-advanced-settings-btn').click();
  const input = page.locator('#dictionary-pack-input');

  const arbitrary = JSON.stringify({
    format: 'termforge-dictionary-pack',
    version: 1,
    id: 'unapproved-external-pack',
    name: 'Unapproved Schema-Valid Pack',
    source: {
      authority: 'Synthetic fixture',
      uri: 'https://example.invalid/synthetic-pack',
      release: 'fixture-v1',
      license: 'synthetic-only',
    },
    entries: [{ id: 'u-1', text: 'TNF-α', language: { kind: 'shared' } }],
  });

  await input.setInputFiles({
    name: 'pack-synth-bio-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(arbitrary),
  });
  await expect(page.locator('main').getByRole('alert')).toContainText(/not in the approved WP02 synthetic fixture allowlist/i);
  await expect(page.locator('main')).not.toContainText('Active session pack:');

  const tamperedAllowlisted = JSON.stringify({
    format: 'termforge-dictionary-pack',
    version: 1,
    id: 'synthetic-pack-one',
    name: 'First synthetic pack',
    source: {
      authority: 'Synthetic fixture',
      uri: 'https://example.invalid/synthetic-pack',
      release: 'fixture-v1',
      license: 'synthetic-only',
    },
    entries: [{ id: 'synthetic-pack-one-entry', text: 'TAMPERED-TERM', language: { kind: 'shared' } }],
  });

  await input.setInputFiles({
    name: 'synthetic-pack-one.json',
    mimeType: 'application/json',
    buffer: Buffer.from(tamperedAllowlisted),
  });
  await expect(page.locator('main').getByRole('alert')).toContainText(/failed exact SHA-256 content digest verification/i);
  await expect(page.locator('main')).not.toContainText('Active session pack:');
});

test('supports keyboard-only tablist navigation, Escape modal dismissal with focus restoration, and grouped/flat review actions (QC05)', async ({
  page,
}) => {
  await page.goto('/extraction');
    await page.getByTestId('toggle-advanced-settings-btn').click();
  await page.locator('#source-text-area').fill(
    'Periodontal ligament-derived stem cells express TNF-α and Na+/K+-ATPase. Periodontal ligament-derived stem cells respond to TNF-α.',
  );
  await page.locator('#grammar-mode-select').selectOption('s2-grammar-2');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();

  await page.locator('.occurrence-filters > summary').click();
  // Keyboard navigation across candidate filter tablist
  const allTab = page.getByRole('tab', { name: /^All/ });
  await allTab.focus();
  await page.keyboard.press('ArrowRight');
  const newCandTab = page.getByRole('tab', { name: /^New candidates/ });
  await expect(newCandTab).toHaveAttribute('aria-selected', 'true');
  await expect(newCandTab).toBeFocused();
  await page.keyboard.press('Home');
  await expect(allTab).toHaveAttribute('aria-selected', 'true');

  // Toggle C-value + Grouped view, expand first group and trigger approval modal, then dismiss with Escape & verify focus restores
  await page.locator('#rank-mode-select').selectOption('c-value');
  await page.locator('#grouped-view-toggle').check();
  await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
  const createBtn = page.getByRole('button', { name: 'Create concept' }).first();
  await createBtn.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(createBtn).toBeFocused();
});

test('reconciles a concurrent IndexedDB revision commit when an open approval settles as conflict (FH01)', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(
    'Periodontal ligament-derived stem cells express TNF-α and Na+/K+-ATPase.',
  );
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('review-group-card').first()).toBeVisible();

  // Expand first review group and open approval dialog at baseLibraryRevision = 0
  await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
  await page.getByRole('button', { name: 'Create concept' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  // Simulate another local write advancing IndexedDB libraryRevision to 1 while the modal is open
  // without firing the instance-local subscribeRevision listener until commit settles
  await page.evaluate(async () => {
    const req = indexedDB.open('termforge-library-v1');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const now = new Date().toISOString();
    const generation = await new Promise<string>((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const read = tx.objectStore('meta').get('library');
      read.onsuccess = () => resolve((read.result as { libraryGeneration: string }).libraryGeneration);
      read.onerror = () => reject(read.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        ['meta', 'concepts', 'expressions', 'provenance', 'batches', 'audit'],
        'readwrite',
      );
      tx.objectStore('meta').put({ key: 'library', schemaVersion: 2, libraryGeneration: generation, libraryRevision: 1 });
      tx.objectStore('concepts').put({
        id: 'ext-c-1', revision: 0, lifecycleStatus: 'active', mergedIntoConceptId: null,
        labels: [], subjectFields: [], definitions: [], notes: '', domainProfileIds: [],
        createdAt: now, updatedAt: now,
      });
      tx.objectStore('expressions').put({
        id: 'ext-e-1',
        conceptId: 'ext-c-1',
        revision: 0,
        text: 'ExternalConcurrentTerm',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: { classKind: 'unknown', allowlistedAlternates: [], blockedForms: [], note: '', policyRevision: 0 },
        createdAt: now,
        updatedAt: now,
      });
      tx.objectStore('provenance').put({
        id: 'ext-p-1',
        expressionId: 'ext-e-1',
        kind: 'manual',
        createdAt: now,
        source: null,
        externalRef: null,
      });
      tx.objectStore('batches').put({
        batchId: 'ext-batch-1',
        digest: 'b'.repeat(64),
        appliedRevision: 1,
        generation,
        originSchemaVersion: 2,
        replayable: true,
      });
      tx.objectStore('audit').put({
        id: 'ext-a-1',
        batchId: 'ext-batch-1',
        opId: 'ext-op-1',
        kind: 'createConcept',
        recordIds: ['ext-c-1', 'ext-e-1', 'ext-p-1'],
        actor: 'local-user',
        approvedAt: now,
        appliedRevision: 1,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  // Attempting to approve the stale baseLibraryRevision=0 proposal fails closed with STALE,
  // dismisses the stale modal, reloads the authoritative Rev 1 snapshot, and warns that the run is stale!
  await dialog.getByRole('button', { name: 'Approve and save' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');
  await expect(page.locator('main')).toContainText(/STALE:/);
  await expect(page.locator('main')).toContainText(/This extraction run reflects Rev 0, while your library is now at Rev 1/);
});



test('unreadable replacement files preserve the source, review and selection', async ({ page }) => {
  await page.goto('/extraction');
  const source = page.locator('#source-text-area');
  await source.fill('SYM1+. SYM2+.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByTestId('discover-toggle-source-setup').click();
  const input = page.locator('#txt-file-input');
  for (const [buffer, error] of [[Buffer.alloc(0), /empty/i], [Buffer.from([0xff]), /UTF-8/i]] as const) {
    await input.setInputFiles({ name: 'broken.md', mimeType: 'text/markdown', buffer });
    await expect(page.getByRole('alert').filter({ hasText: error })).toBeVisible();
    await expect(source).toHaveValue('SYM1+. SYM2+.');
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('2 selected');
  }
  await input.setInputFiles({ name: 'valid.md', mimeType: 'text/markdown', buffer: Buffer.from('SYM3+.') });
  await expect(source).toHaveValue('SYM3+.');
  await expect(page.getByTestId('grouped-candidate-list')).toHaveCount(0);
});

test('Turkish analysis waits for the initial Lexicon read before accepting a run', async ({page}) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const held: IDBOpenDBRequest[] = [];
    let released = false;
    IDBFactory.prototype.open = function (...args: Parameters<IDBFactory['open']>) {
      const request = open.apply(this, args);
      request.addEventListener('success', event => {
        if (!released) {
          event.stopImmediatePropagation();
          held.push(request);
        }
      }, { capture: true, once: true });
      return request;
    };
    window.addEventListener('release-library', () => {
      released = true;
      held.forEach(request => request.dispatchEvent(new Event('success')));
    }, {once: true});
  });
  await page.goto('/turkish');
  await page.getByTestId('tr-text-input').fill('Sentetik CD4+ yanıtı incelendi.');
  const run = page.getByTestId('tr-run-btn');
  await expect(run).toBeDisabled({timeout: 1500});
  await page.evaluate(() => window.dispatchEvent(new Event('release-library')));
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByTestId('tr-results-section')).toBeVisible();
});

test('approval guards page unload only while a library write is in flight', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+.');
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByTestId('bulk-create-concepts-btn').click();
  const approve = page.getByRole('dialog').getByRole('button', {name:'Approve and save'});
  await approve.evaluate(button => {
    const observer = new MutationObserver(() => {
      if (!button.hasAttribute('disabled')) return;
      observer.disconnect();
      const probe = new Event('beforeunload', {cancelable:true});
      window.dispatchEvent(probe);
      document.body.dataset.saveGuard = String(probe.defaultPrevented);
    });
    observer.observe(button, {attributes:true, attributeFilter:['disabled']});
  });
  await approve.click();
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');
  await expect(page.locator('body')).toHaveAttribute('data-save-guard','true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload',{cancelable:true})))).toBe(true);
  await page.reload();
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');
});
