import { expect, test } from '@playwright/test';

test('Discover advanced copy and saved processing status follow locale without replacing the draft', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByTestId('toggle-advanced-settings-btn').click();
  await page.getByLabel('Scientific source text', { exact: true }).fill('SYNTHETIC_B06B_CD4+ p53');
  const occurrenceLimit = page.locator('#processing-max-occurrences');
  await occurrenceLimit.fill('1234');
  await page.getByRole('button', { name: 'Save processing limits' }).click();
  await expect(page.getByRole('status')).toContainText('Processing limits saved for this browser only.');
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByRole('heading', { name: 'İşleme sınırları' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('İşleme sınırları yalnızca bu tarayıcı için kaydedildi.');
  await expect(page.locator('#grouped-view-toggle')).toHaveAccessibleName(/Kompakt benzersiz inceleme grupları/);
  await expect(page.locator('#english-advisory-morphology-toggle')).toHaveAccessibleName(/p53\/P53.*CD4\+\/CD4\+\+/);
  await expect(occurrenceLimit).toHaveValue('1234');
  await expect(page.getByLabel('Bilimsel kaynak metin', { exact: true })).toHaveValue('SYNTHETIC_B06B_CD4+ p53');
  await page.getByTestId('ui-locale-en').click();
  await expect(page.getByRole('status')).toContainText('Processing limits saved for this browser only.');
  await expect(page.getByLabel('Scientific source text', { exact: true })).toHaveValue('SYNTHETIC_B06B_CD4+ p53');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('Lexicon graph retains distinct relation endpoints across locale switches without writing a relation', async ({ page }) => {
  await page.goto('/library');
  for (const surface of ['p53', 'TNF-α']) {
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill(surface);
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
  }
  await page.getByTestId('lexicon-tab-graph').click();
  const graph = page.getByTestId('lexicon-concept-graph-panel');
  const source = graph.getByLabel('Relation source concept');
  const target = graph.getByLabel('Relation target concept');
  const sourceId = await source.locator('option').filter({ hasText: 'p53' }).getAttribute('value');
  const targetId = await target.locator('option').filter({ hasText: 'TNF-α' }).getAttribute('value');
  expect(sourceId).toBeTruthy();
  expect(targetId).toBeTruthy();
  expect(sourceId).not.toBe(targetId);
  await source.selectOption(sourceId!);
  await target.selectOption(targetId!);
  await page.getByTestId('ui-locale-tr').click();
  await expect(graph.getByRole('heading', { name: 'Kavram ilişkilerini inceleyin' })).toBeVisible();
  const trSource = graph.getByLabel('İlişkinin kaynak kavramı');
  const trTarget = graph.getByLabel('İlişkinin hedef kavramı');
  await expect(trSource).toHaveValue(sourceId!);
  await expect(trTarget).toHaveValue(targetId!);
  const preview = graph.getByTestId('propose-graph-relation-btn');
  await expect(preview).toBeEnabled();
  await trTarget.selectOption(sourceId!);
  await expect(preview).toBeDisabled();
  await page.getByTestId('ui-locale-en').click();
  await expect(graph.getByLabel('Relation target concept')).toHaveValue(sourceId!);
  await expect(preview).toBeDisabled();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 2');
});

test('Discover session scope and shortlist follow the locale without invalidating the run', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByLabel('Scientific source text', { exact: true }).fill('Periodontal ligament cells express TNF-α and CD4+.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  const total = page.getByTestId('occurrence-total');
  await expect(total).toBeVisible();
  const occurrenceCount = await total.innerText();
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByTestId('discover-session-strip')).toContainText('Kapsam:');
  await expect(page.getByTestId('top-n-summary-tag')).toContainText('öneri listesi:');
  await expect(total).toHaveText(occurrenceCount);
  await expect(page.getByLabel('Bilimsel kaynak metin', { exact: true })).toHaveValue('Periodontal ligament cells express TNF-α and CD4+.');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
  await page.getByTestId('ui-locale-en').click();
  await expect(total).toHaveText(occurrenceCount);
});

test('manuscript QA finding labels follow locale without rerunning or modifying scientific findings', async ({ page }) => {
  await page.goto('/writing-qa');
  await page.getByTestId('toggle-synthetic-termbase-btn').click();
  await page.getByTestId('load-synthetic-single-btn').click();
  await page.getByTestId('run-qa-btn').click();
  await expect(page.getByTestId('qa-results-section')).toBeVisible();
  const finding = page.getByTestId('qa-finding-row-protected-expression-review').first();
  await expect(finding).toContainText('PROTECTED');
  await expect(finding).toContainText('pericementum');
  const draft = await page.getByTestId('qa-single-textarea').inputValue();
  await page.getByTestId('ui-locale-tr').click();
  await expect(finding).toContainText('KORUNAN');
  await expect(finding).toContainText('Korunan ifade incelemesi');
  await expect(finding).toContainText('pericementum');
  await expect(page.locator('#qa-filter-cat option[value="terminology"]')).toHaveText('Terminoloji');
  await page.getByTestId('qa-findings-table-toggle').click();
  await expect(finding).toContainText('KORUNAN');
  await page.getByTestId('ui-locale-en').click();
  await expect(finding).toContainText('PROTECTED');
  await expect(page.getByTestId('qa-single-textarea')).toHaveValue(draft);
});

test('editorial rule draft and n-gram evidence remain unchanged across interface locale switches', async ({ page }) => {
  await page.goto('/phrasebank');
  await page.getByTestId('load-synthetic-sample-btn').click();
  await page.getByTestId('tab-editorial').click();
  const kind = page.getByTestId('new-rule-kind-select');
  const scope = page.getByTestId('new-rule-scope-select');
  await kind.selectOption('avoid-form');
  await scope.selectOption('methods');
  await page.getByTestId('new-rule-target-input').fill('p53');
  await page.getByTestId('new-rule-rationale-input').fill('Synthetic literal rule');
  await page.getByTestId('ui-locale-tr').click();
  await expect(kind).toHaveValue('avoid-form');
  await expect(kind.locator('option[value="avoid-form"]')).toHaveText('Kaçınılacak biçim (öneri)');
  await expect(scope).toHaveValue('methods');
  await expect(page.getByTestId('new-rule-target-input')).toHaveValue('p53');
  await expect(page.getByTestId('new-rule-rationale-input')).toHaveValue('Synthetic literal rule');
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
  await page.getByTestId('ui-locale-en').click();
  await page.getByTestId('tab-ngram').click();
  await page.getByTestId('load-ngram-demo-text-btn').click();
  await page.getByTestId('run-ngram-demo-btn').click();
  await expect(page.getByTestId('ngram-results-section')).toContainText('Demir et al.');
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByTestId('ngram-results-section')).toContainText('Demir et al.');
  await expect(page.getByRole('columnheader', { name: 'Tam UTF-16 aralıkları' })).toBeVisible();
  await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
});

test('Turkish analysis rationales and coverage follow the locale without changing source spans', async ({ page }) => {
  await page.goto('/turkish');
  await page.getByTestId('ui-locale-en').click();
  await page.getByTestId('tr-text-input').fill('Sentetik iskele matrisi ve CD4+ yanıt profili tekrar incelendi.');
  await page.getByTestId('tr-run-btn').click();
  const result = page.getByTestId('tr-results-section');
  await expect(result).toBeVisible();
  await page.getByTestId('tr-tab-unknown').click();
  await expect(result).toContainText('Sentetik iskele matrisi');
  await expect(result).toContainText('descriptive surface heuristic only');
  await page.getByTestId('ui-locale-tr').click();
  await expect(result).toContainText('Sentetik iskele matrisi');
  await expect(result).toContainText('betimsel biçim buluşsal analizi');
  await page.getByTestId('tr-tab-coverage').click();
  await expect(result).toContainText('Belirteç ayrıştırma');
  await page.getByTestId('ui-locale-en').click();
  await expect(result).toContainText('surface tokens parsed');
  await expect(page.getByTestId('tr-text-input')).toHaveValue('Sentetik iskele matrisi ve CD4+ yanıt profili tekrar incelendi.');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('alignment review and draft remain stable across UI locale changes', async ({ page }) => {
  await page.goto('/writing-qa');
  await page.getByTestId('qa-mode-bilingual').click();
  await page.getByTestId('alignment-source').fill('Flow cytometry quantified CD4+ cells.');
  await page.getByTestId('alignment-target').fill('Akış sitometrisi CD4+ hücrelerini ölçtü.');
  await page.getByRole('button', { name: 'Propose paragraph alignment' }).click();
  await page.getByRole('button', { name: 'Review pair', exact: true }).first().click();
  const coverage = page.getByTestId('alignment-review-coverage');
  await expect(coverage).toContainText('Reviewed pairs: 1');
  await page.getByTestId('ui-locale-tr').click();
  await expect(coverage).toContainText('İncelenen çiftler: 1');
  await expect(page.getByTestId('alignment-source')).toHaveValue('Flow cytometry quantified CD4+ cells.');
  await expect(page.getByTestId('alignment-target')).toHaveValue('Akış sitometrisi CD4+ hücrelerini ölçtü.');
  await page.getByRole('button', { name: /İncelenen çiftleri iki dilli kontrolde kullan/ }).click();
  await page.getByTestId('ui-locale-en').click();
  await expect(coverage).toContainText('Reviewed pairs: 1');
});

test('Phrasebank filter labels switch without changing selected enum or literal query', async ({ page }) => {
  await page.goto('/phrasebank');
  await page.getByTestId('ui-locale-en').click();
  const section = page.locator('#filter-section');
  const register = page.locator('#filter-register');
  await section.selectOption('methods');
  await register.selectOption('technical-methods');
  await page.getByTestId('phrase-search-input').fill('p53 P53 İ');
  await expect(section.locator('option[value="methods"]')).toHaveText('Methods');
  await expect(register.locator('option[value="technical-methods"]')).toHaveText('Technical Methods');
  await page.getByTestId('ui-locale-tr').click();
  await expect(section.locator('option[value="methods"]')).toHaveText("Yöntem");
  await expect(register.locator('option[value="technical-methods"]')).toHaveText('Teknik yöntem');
  await expect(section).toHaveValue('methods');
  await expect(register).toHaveValue('technical-methods');
  await expect(page.getByTestId('phrase-search-input')).toHaveValue('p53 P53 İ');
  await page.getByTestId('ui-locale-en').click();
  await expect(register).toHaveValue('technical-methods');
  await expect(page.getByTestId('phrase-search-input')).toHaveValue('p53 P53 İ');
});

test('Backup coverage disclosure follows locale and preserves contract tags without a recovery action', async ({ page }) => {
  await page.goto('/exchange');
  await page.getByTestId('ui-locale-en').click();
  await page.locator('#data-task-backup').click();
  const coverage = page.getByTestId('backup-coverage-summary');
  await expect(coverage).toContainText('Canonical Lexicon Backup');
  await expect(coverage).toContainText('termforge-backup');
  await page.getByTestId('ui-locale-tr').click();
  await expect(coverage).toContainText('Kanonik Terim Sözlüğü yedeği');
  await expect(coverage).toContainText('termforge-backup');
  await expect(coverage).toContainText('termforge-workspace-bundle');
  await expect(coverage).toContainText('geri yüklenebilir yedek değildir');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
  await page.getByTestId('ui-locale-en').click();
  await expect(coverage).toContainText('Canonical Lexicon Backup');
});

test('Invalid backup and bundle notices follow locale without reselecting files or restoring', async ({ page }) => {
  await page.goto('/exchange');
  await page.getByTestId('ui-locale-en').click();
  await page.locator('#data-task-restore').click();
  const panel = page.getByTestId('backup-recovery-panel');
  const input = page.locator('#backup-file-input');
  await expect(input).toBeEnabled();
  await input.setInputFiles({ name: 'synthetic-invalid-backup.json', mimeType: 'application/json', buffer: Buffer.from('SYNTH_PRIVATE_INVALID_JSON') });
  await expect(panel.getByRole('alert').filter({ hasText: 'Backup file is not valid JSON' })).toBeVisible();
  await page.getByTestId('workspace-bundle-file-input').setInputFiles({ name: 'synthetic-invalid-bundle.json', mimeType: 'application/json', buffer: Buffer.from('SYNTH_PRIVATE_INVALID_JSON') });
  await expect(page.getByTestId('workspace-bundle-error')).toContainText('Workspace bundle is not valid JSON');
  await page.getByTestId('ui-locale-tr').click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Yedek dosyası geçerli JSON değil' })).toBeVisible();
  await expect(page.getByTestId('workspace-bundle-error')).toContainText('Çalışma alanı paketi geçerli JSON değil');
  await expect(panel).not.toContainText('SYNTH_PRIVATE_INVALID_JSON');
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await expect(page.getByTestId('workspace-bundle-verified-preview')).toHaveCount(0);
  await expect(page.getByTestId('confirm-empty-restore')).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
  await page.getByTestId('ui-locale-en').click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Backup file is not valid JSON' })).toBeVisible();
});

test('Dictionary pack rejection follows UI locale without activating a pack or changing the draft', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByTestId('ui-locale-en').click();
  await page.getByTestId('toggle-advanced-settings-btn').click();
  const draft = page.locator('#source-text-area');
  await draft.fill('SYNTHETIC_CD4+ p53');
  await page.locator('#dictionary-pack-input').setInputFiles({ name: 'invalid-pack.json', mimeType: 'application/json', buffer: Buffer.from('SYNTH_PRIVATE_INVALID_JSON') });
  const alert = page.locator('main').getByRole('alert').filter({ hasText: 'Dictionary pack file is not valid JSON' });
  await expect(alert).toBeVisible();
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.locator('main').getByRole('alert').filter({ hasText: 'Sözlük paketi dosyası geçerli JSON değil' })).toBeVisible();
  await expect(draft).toHaveValue('SYNTHETIC_CD4+ p53');
  await expect(page.locator('#pack-discovery-hints-toggle')).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');
  await page.getByTestId('ui-locale-en').click();
  await expect(alert).toBeVisible();
});
