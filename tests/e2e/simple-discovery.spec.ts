import { test, expect } from '@playwright/test';

test('saved and generic terms stay out of the initial shortlist and local review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library');
  await page.getByRole('button', {name: 'New concept'}).click();
  await page.locator('#editor-text-input').fill('periodontal disease');
  await page.getByRole('button', {name: 'Preview change'}).click();
  await page.getByRole('button', {name: 'Approve and save'}).click();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('The study investigated periodontal disease and gingival inflammation. Patients with periodontal disease exhibited gingival inflammation. Clinical attachment loss was associated with periodontal disease. Clinical attachment loss and gingival inflammation were measured in the study.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  const list = page.getByTestId('grouped-candidate-list');
  const titles = list.locator('.review-group-title');
  await expect(titles.filter({hasText: /^gingival inflammation$/})).toHaveCount(1);
  await expect(titles.filter({hasText: /^clinical attachment loss$/i})).toHaveCount(1);
  await expect(titles.filter({hasText: /^(periodontal disease|study)$/i})).toHaveCount(0);
  await expect(titles.first()).toBeInViewport();
  expect((await list.boundingBox())!.width).toBeGreaterThan(1000);
  const expectedTargets = await titles.allTextContents();
  await page.getByTestId('discover-mode-ai-review-btn').click();
  await expect(page.getByTestId('ai-review-scope-mode-select')).toBeHidden();
  await expect(page.getByTestId('run-local-ai-review-btn')).toBeInViewport();
  await page.getByTestId('review-options-toggle').click();
  await page.getByRole('button', {name: /Inspect Packet \/ Import Response JSON/i}).click();
  const preview = page.getByTestId('ai-review-packet-inspector').locator('textarea[readonly]');
  await expect(preview).not.toHaveValue('');
  const packet = JSON.parse(await preview.inputValue());
  expect(packet.candidateGroups.map((group: {displaySurface: string}) => group.displaySurface).sort())
    .toEqual(expectedTargets.sort());
  await page.getByTestId('run-local-ai-review-btn').click();
  const review = page.getByTestId('shared-terminology-review-workbench');
  await expect(review).toContainText('gingival inflammation (×3)');
  await expect(review).not.toContainText('periodontal disease (×3)');
  await expect(review).not.toContainText('study (×2)');
});

for (const number of [1, 2, 3]) {
  test(`local review matches every term on page ${number} and an empty filter never widens`, async ({page}) => {
    await page.goto('/extraction');
    await page.locator('#source-text-area').fill(Array.from({length: 53}, (_, i) => `SYM${i+1}+.`).join(' '));
    await page.getByRole('button', {name:'Analyze locally'}).click();
    for (let i = 1; i < number; i++) {
      await page.getByTestId('group-pagination').getByRole('button',{name:'Next'}).click();
    }
    const expected = Array.from({ length: number === 3 ? 3 : 25 }, (_, i) => `SYM${25 * (number - 1) + i + 1}+`);
    await expect(page.locator('.review-group-title')).toHaveText(expected);
    await page.getByTestId('discover-mode-ai-review-btn').click();
    await page.getByTestId('review-options-toggle').click();
    await page.getByTestId('ai-review-scope-mode-select').selectOption('current-page');
    await page.getByTestId('run-local-ai-review-btn').click();
    const review = page.getByTestId('shared-terminology-review-workbench');
    const surfaces = review.locator('[data-testid^="shared-review-target-row-"] td:first-child > div:first-child strong');
    await expect(surfaces).toHaveText(expected);
    await page.getByTestId('discovery-options').locator('summary').first().click();
    await page.getByTestId('scientific-quality-filter-select').selectOption('academic-phrases-only');
    await page.getByTestId('ai-review-scope-mode-select').selectOption('active-filter');
    await expect(page.getByTestId('run-local-ai-review-btn')).toBeDisabled();
  });
}

test('Turkish shortlist labels and rejection persist through a fresh selection', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByTestId('ui-locale-tr').click();
  await page.locator('#source-text-area').fill('SYM1+. SYM2+. SYM3+.');
  await page.getByRole('button', { name: /yerel.*analiz/i }).click();
  const list = page.getByTestId('grouped-candidate-list');
  await expect(page.getByTestId('visible-review-group-count')).toHaveText('3 terim');
  await expect(list).toContainText('yeni aday');
  await expect(list.getByTestId('review-group-occurrence-count').first()).toHaveText('1 kullanım');
  await list.getByRole('checkbox').first().check();
  await page.getByTestId('bulk-reject-session-btn').click();
  await expect(list).not.toContainText('SYM1+');
  await page.getByTestId('bulk-select-all-btn').click();
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('2 seçildi');
});

test('review only new terms, approve once and find no new terms after reload', async ({page}) => {
  const passage = 'SYM1+. SYM2+. SYM3+.';
  await page.goto('/extraction');
  const analyze = async () => {
    await page.locator('#source-text-area').fill(passage);
    await page.getByRole('button', {name: 'Analyze locally'}).click();
  };
  await analyze();
  await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 3');
  await expect(page.getByTestId('staged-curation-cart-panel')).toBeHidden();
  await expect(page.getByLabel('Source title for local retention')).toBeHidden();
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByTestId('bulk-create-concepts-btn').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('3 new concept(s)');
  await expect(dialog).toContainText('Source document not retained');
  await dialog.getByRole('button', {name: 'Approve and save'}).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');
  await page.reload();
  await analyze();
  await expect(page.getByTestId('shortlist-known')).toHaveText('Already saved 3');
  await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 0');
  await expect(page.getByTestId('bulk-create-concepts-btn')).toHaveCount(0);
});

test('Home prioritizes discovery and offers controlled import before drafting', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto('/');
  const start = page.getByTestId('home-card-discover');
  await expect(start).toBeVisible();
  expect((await start.boundingBox())!.width).toBeGreaterThan((await page.getByTestId('home-card-lexicon').boundingBox())!.width);
  await start.getByRole('link').click();
  const status = page.getByTestId('discovery-dictionary');
  await expect(status).toContainText('Your Lexicon is empty');
  await expect(status).toContainText('test lists only');
  await page.locator('#source-text-area').fill('draft');
  await expect(status.getByRole('button')).toHaveCount(0);
  await page.locator('#source-text-area').fill('');
  await status.getByRole('button').click();
  await expect(page.getByTestId('data-task-import')).toHaveAttribute('aria-selected', 'true');
});

test('selection counts exclude rejections and hidden terms can be removed before preview', async ({ page }) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+. SYM3+.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  await page.getByTestId('select-review-group-SYM1+').check();
  await page.getByTestId('bulk-reject-session-btn').click();
  await page.getByTestId('shortlist-all').click();
  await expect(page.getByTestId('select-review-group-SYM1+')).toBeDisabled();
  await expect(page.getByTestId('bulk-select-visible-btn')).toContainText('(2)');
  await expect(page.getByTestId('bulk-select-all-btn')).toContainText('(2)');
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByRole('searchbox', {name: 'Search this list'}).fill('SYM3');
  await expect(page.getByTestId('outside-filter')).toContainText('1 outside this list');
  await page.getByTestId('keep-visible-selection').click();
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 selected');
  await page.getByTestId('bulk-create-concepts-btn').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('SYM3+');
  await expect(dialog).not.toContainText('SYM2+');
});

test('external review has one consent path, clears it on close and sends nothing during setup', async ({page}) => {
  const outbound: string[] = [];
  await page.route('**/api/ai-review/**', route => {
    if (route.request().method() === 'GET') return route.continue();
    outbound.push(route.request().url());
    return route.abort();
  });
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  const drawer = page.getByTestId('discover-mode-ai-review-btn');
  await drawer.click();
  const toggle = page.getByTestId('review-options-toggle');
  await toggle.click();
  await page.getByTestId('ai-review-provider-select').selectOption('gemini');
  const consent = page.getByTestId('ai-review-consent-checkbox');
  await expect(consent).toBeEnabled();
  await expect(page.getByTestId('quick-invoke-external-ai-provider-btn')).toHaveCount(0);
  await consent.check();
  await expect(consent).toBeChecked();
  await toggle.click();
  await toggle.click();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await page.getByTestId('ai-review-return-to-discover-btn').click();
  await drawer.click();
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await toggle.click();
  await expect(consent).not.toBeChecked();
  expect(outbound).toEqual([]);
});

test('shortlist search follows document language when the interface changes', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('IL6+. CD4+.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  await page.getByRole('searchbox', {name: 'Search this list'}).fill('il6');
  const titles = page.locator('.review-group-title');
  await expect(titles).toHaveText(['IL6+']);
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByRole('searchbox', {name: 'Listede ara'})).toHaveValue('il6');
  await expect(titles).toHaveText(['IL6+']);
});

test('undo restores only the latest batch of rejected terms without selecting them', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+. SYM3+.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  await page.getByTestId('select-review-group-SYM1+').check();
  await page.getByTestId('bulk-reject-session-btn').click();
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByTestId('bulk-reject-session-btn').click();
  await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 0');
  await page.getByTestId('undo-bulk-rejection').click({timeout: 3000});
  await expect(page.locator('.review-group-title')).toHaveText(['SYM2+', 'SYM3+']);
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('0 selected');
  await expect(page.getByTestId('undo-bulk-rejection')).toHaveCount(0);
});

test('Shift selects and clears a visible range and never crosses a search change', async ({ page }) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+. SYM3+. SYM4+. SYM5+.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  const box = (n: number) => page.getByTestId(`select-review-group-SYM${n}+`);
  const count = page.getByTestId('bulk-selected-count');
  await box(1).click();
  await box(4).click({modifiers:['Shift']});
  await expect(count).toHaveText('4 selected');
  await box(3).click();
  await box(1).click({modifiers:['Shift']});
  await expect(count).toHaveText('1 selected');
  await expect(box(4)).toBeChecked();
  await page.getByRole('searchbox', {name:'Search this list'}).fill('SYM5');
  await box(5).click({modifiers:['Shift']});
  await expect(count).toHaveText('2 selected');
});

test('clear filters recovers an empty list and keyboard users can inspect a term in place', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+.');
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('select-review-group-SYM1+').check();
  const search = page.getByRole('searchbox',{name:'Search this list'});
  await search.fill('not found');
  await expect(page.locator('.review-group-title')).toHaveCount(0);
  await page.getByTestId('clear-shortlist-filters').click({timeout:3000});
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('select-review-group-SYM1+')).toBeChecked();
  const title = page.getByRole('button', {name:'SYM2+ details',exact:true});
  await title.focus();
  await title.press('Enter');
  await expect(page.getByTestId('review-group-detail')).toBeVisible();
  await title.press('Space');
  await expect(page.getByTestId('review-group-detail')).toHaveCount(0);
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 selected');
});

test('expanded term details change language without translating scientific forms', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('CD4+.');
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByRole('button', {name:'CD4+ details',exact:true}).click();
  const row = page.getByTestId('candidate-row').first();
  await expect(row).toContainText('new-candidate');
  await page.getByTestId('ui-locale-tr').click();
  await expect(row).toContainText('yeni aday');
  await expect(row).toContainText('Kavramlar');
  await expect(row).toContainText('Biçimler');
  await expect(row).toContainText('CD4+');
  await expect(row).not.toContainText(/new-candidate|Unresolved|Scientific symbol/);
});

test('staged work survives cancelled reanalysis, file replacement, policy changes and clearing', async ({page}) => {
  await page.goto('/extraction');
  const source = page.locator('#source-text-area');
  await source.fill('SYM1+.');
  const analyze = page.getByRole('button', {name:'Analyze locally'});
  await analyze.click();
  await page.getByTestId('review-group-toggle').click();
  await page.getByTestId('stage-concept-btn').click();
  const row = page.getByTestId('curation-cart-row');
  await expect(row).toHaveCount(1);
  await page.getByTestId('discover-toggle-source-setup').click();
  const messages: string[] = [];
  page.on('dialog', async dialog => {
    messages.push(dialog.message());
    if (messages.length === 6) await dialog.accept();
    else await dialog.dismiss();
  });
  await analyze.click();
  await expect(row).toHaveCount(1);
  await page.locator('#input-format-select').selectOption('markdown');
  await expect(page.locator('#input-format-select')).toHaveValue('txt');
  await page.locator('#txt-file-input').setInputFiles({name:'replacement.txt', mimeType:'text/plain', buffer:Buffer.from('SYM2+.')});
  await expect.poll(() => messages.length).toBe(3);
  await expect(source).toHaveValue('SYM1+.');
  await page.getByRole('button', {name:'Clear session',exact:true}).click();
  await page.getByTestId('clear-staged-cart-btn').click();
  await expect(row).toHaveCount(1);
  await page.getByTestId('clear-staged-cart-btn').click();
  await expect(row).toHaveCount(0);
  expect(messages).toHaveLength(6);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('selected list brings terms from different pages together without widening an empty selection', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length:27}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('select-review-group-SYM1+').check();
  await page.getByTestId('group-pagination').getByRole('button',{name:'Next'}).click();
  await page.getByTestId('select-review-group-SYM27+').check();
  await page.getByRole('searchbox',{name:'Search this list'}).fill('SYM27');
  const selected = page.getByTestId('shortlist-selected');
  await selected.click({timeout:3000});
  await expect(page.locator('.review-group-title')).toHaveText(['SYM1+', 'SYM27+']);
  await expect(page.getByTestId('select-review-group-SYM1+')).toBeChecked();
  await page.getByTestId('select-review-group-SYM1+').click();
  await expect(page.getByTestId('select-review-group-SYM1+')).toHaveCount(0);
  await expect(page.locator('.review-group-title')).toHaveText(['SYM27+']);
  await page.getByTestId('bulk-deselect-all-btn').click();
  await expect(selected).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.review-group-title')).toHaveCount(0);
  await page.getByTestId('shortlist-newTerms').click();
  await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 27');
});

test('sticky selection shortcut restores focus and clearing resets the Shift anchor', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length:25}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('select-review-group-SYM1+').check();
  await page.getByTestId('bulk-deselect-all-btn').click();
  await page.getByTestId('select-review-group-SYM24+').click({modifiers:['Shift']});
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 selected');
  const shortcut = page.getByTestId('sticky-show-selected');
  await expect(shortcut).toBeInViewport();
  await shortcut.click();
  await expect(page.locator('#candidate-review-heading')).toBeFocused();
  await expect(page.locator('.review-group-title')).toHaveText(['SYM24+']);
});

test('mobile selection bar leaves space for results in both languages', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('SYM1+. SYM2+. SYM3+.');
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('bulk-select-all-btn').click();
  const bar = page.getByTestId('discover-sticky-approval-bar');
  for (const locale of ['en','tr']) {
    await page.getByTestId('ui-locale-' + locale).click();
    await expect(bar).toBeVisible();
    expect((await bar.boundingBox())!.height).toBeLessThan(115);
    expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(bar.getByRole('button')).toHaveCount(3);
  }
});

test('a pending file cannot analyze the old draft and cancellation ignores late bytes', async ({page}) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'held.txt') {
        const data = await read.call(this);
        await new Promise<void>(resolve => window.addEventListener('release-file', () => resolve(), {once:true}));
        return data;
      }
      return read.call(this);
    };
  });
  await page.goto('/extraction');
  const source = page.locator('#source-text-area');
  await source.fill('SYM1+.');
  await page.locator('#txt-file-input').setInputFiles({name:'held.txt', mimeType:'text/plain', buffer:Buffer.from('SYM2+.')});
  const analyze = page.getByRole('button', {name:'Analyze locally'});
  await expect(analyze).toBeDisabled({timeout:2000});
  await page.getByTestId('cancel-file-read').click();
  await expect(analyze).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('release-file')));
  await analyze.click();
  await expect(page.locator('.review-group-title')).toHaveText(['SYM1+']);
  await expect(source).toHaveValue('SYM1+.');
});

test('multi-block analysis reports completed work and cancel never publishes a partial list', async ({page}) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    let blocks = 0;
    Worker.prototype.postMessage = function (message, options?: StructuredSerializeOptions | Transferable[]) {
      if (typeof message?.text === 'string' && message.text.includes('SYM1+') && ++blocks === 2) return;
      Reflect.apply(post, this, [message, options]);
    };
  });
  await page.goto('/extraction');
  const source = page.locator('#source-text-area');
  const passage = ('SYM1+. ' + 'the and '.repeat(120) + '\n').repeat(42);
  await source.fill(passage);
  const analyze = page.getByRole('button', {name:'Analyze locally'});
  await analyze.click();
  const progress = page.locator('[data-testid="discover-document-entry"] progress');
  await expect(progress).toHaveAttribute('value', '1');
  await page.getByRole('button', {name:/cancel analysis/i}).click();
  await expect(progress).toHaveCount(0);
  await expect(source).toHaveValue(passage);
  await expect(page.getByTestId('grouped-candidate-list')).toHaveCount(0);
  await analyze.click();
  await expect(page.getByTestId('shortlist-newTerms')).toBeVisible();
});

test('uncertain sample fragments require review before any ordinary recommendation', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByTestId('discover-example-text').click();
  await page.getByRole('button', {name:'Analyze locally'}).click();
  const titles = page.locator('.review-group-title');
  await expect(page.getByTestId('shortlist-needsReview')).toHaveText('Needs review 2');
  await expect(titles).toHaveCount(4);
  await expect(titles.filter({hasText:/^(tooth|tissues)$/})).toHaveCount(0);
  await page.getByTestId('bulk-select-top-n-recommended-btn').click();
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('4 selected');
  await page.getByTestId('shortlist-needsReview').click();
  await expect(titles).toHaveText(['tooth','tissues']);
  await expect(page.getByTestId('bulk-select-top-n-recommended-btn')).toHaveCount(0);
  await expect(page.getByTestId('select-review-group-tooth')).not.toBeChecked();
});

test('large approval opens on the review title and exposes exact terms before technical IDs', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length:30}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('bulk-select-all-btn').click();
  await page.getByTestId('bulk-create-concepts-btn').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('h2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h2')).toBeInViewport();
  const rows = dialog.getByTestId('approval-term');
  await expect(rows).toHaveCount(30);
  await expect(rows.first()).toContainText('SYM1+');
  await expect(rows.last()).toContainText('SYM30+');
  await expect(rows.first()).toContainText('preferred');
  await expect(dialog.getByText(/Create concept .*with initial expression/).first()).toBeHidden();
  await dialog.locator('summary').click();
  await expect(dialog.getByText(/Create concept .*with initial expression/)).toHaveCount(30);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('30 selected');
  await expect(page.getByTestId('bulk-create-concepts-btn')).toBeFocused();
  await page.getByTestId('group-pagination').getByRole('button', {name: 'Next'}).click();
  await expect(page.getByTestId('select-review-group-SYM30+')).toBeChecked();
});

test('each batch requires approval and cancelling keeps just the uncommitted selection', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length: 251}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByTestId('bulk-select-all-btn').click();
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('251 selected');
  const review = page.getByTestId('bulk-create-concepts-btn');
  await review.click();
  const dialog = page.getByRole('dialog');
  const terms = dialog.getByTestId('approval-term');
  await expect(terms).toHaveCount(250);
  await dialog.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 1');
  await expect(terms).toHaveCount(1);
  await expect(terms).toContainText('SYM251+');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 selected');
  await expect(page.getByTestId('select-review-group-SYM251+')).toBeChecked();
  await expect(review).toBeFocused();
  await expect(page.getByTestId('shortlist-known')).toContainText('250');
  await review.click();
  await expect(terms).toHaveCount(1);
  await expect(terms).toContainText('SYM251+');
  await dialog.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 2');
  await expect(page.getByTestId('shortlist-known')).toContainText('251');
  await expect(review).toHaveCount(0);
});

test('bottom pagination returns keyboard users to the new range in both languages', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length: 53}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', {name:'Analyze locally'}).click();
  const top = page.getByTestId('group-pagination');
  const bottom = page.getByTestId('group-pagination-bottom');
  await bottom.getByRole('button', {name:'Next'}).press('Enter');
  const range = top.getByText('Showing 26–50 of 53 (Page 2 of 3)');
  await expect(range).toBeFocused();
  await expect(range).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(top.getByRole('button', {name:'First'})).toBeFocused();
  await top.getByRole('button', {name:'Next'}).press('Space');
  await expect(top.getByText('Showing 51–53 of 53 (Page 3 of 3)')).toBeFocused();
  await page.getByTestId('ui-locale-tr').click();
  await expect(top).toHaveAccessibleName('Terim sayfaları');
  await expect(bottom).toHaveAccessibleName('Terim sayfaları (alt)');
  await bottom.getByRole('button').first().press('Enter');
  await expect(top.getByText('53 terimden 1–25 gösteriliyor (Sayfa 1 / 3)')).toBeFocused();
});
