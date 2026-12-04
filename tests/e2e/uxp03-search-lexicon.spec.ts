import { expect, test } from '@playwright/test';

test('UXP-03 compact register preserves scientific lookup and reviewed concept inspection', async ({ page }) => {
  const external: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (!url.startsWith('http://127.0.0.1:3100/') && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url);
  });
  await page.goto('/library');
  for (const [index, term] of ['p53', 'P53'].entries()) {
    await page.getByRole('button', {name:'New concept',exact:true}).click();
    await page.getByLabel('Initial expression text').fill(term);
    await page.getByRole('button', {name:'Preview change'}).click();
    await page.getByRole('button', {name:'Approve and save'}).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev '+(index+1));
  }
  const rows = page.getByTestId('lexicon-concept-row');
  await expect(rows).toHaveCount(2);
  await page.locator('#library-lookup-mode').selectOption('exact');
  await page.locator('#library-search').fill('p53');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('p53');
  await expect(page.getByTestId('lexicon-contextual-retrieval-panel')).toBeVisible();
  await rows.getByRole('button',{name:'p53',exact:true}).click();
  const inspector = page.getByTestId('focused-concept-banner');
  await expect(inspector.getByTestId('lexicon-inspector-title')).toHaveText('p53');
  await expect(inspector).toContainText('No stored definition');
  await inspector.getByRole('button',{name:'+ Add expression',exact:true}).click();
  await page.getByLabel('Expression text').fill('p53 proteini');
  await page.getByLabel('Expression language').selectOption('tr');
  await page.getByRole('button',{name:'Preview change'}).click();
  await expect(page.getByRole('dialog',{name:'Review and approve change'})).toBeVisible();
  await page.getByRole('button',{name:'Approve and save'}).click();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 3');
  await expect(inspector.getByTestId('lexicon-inspector-expression').filter({hasText:'p53 proteini'})).toContainText('Sibling context');
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId('lexicon-direct-match-count')).toContainText('1 matching expressions');
  await page.locator('#library-lookup-mode').selectOption('case-insensitive-view');
  await expect(rows).toHaveCount(2);
  await page.locator('#library-lang-filter').selectOption('tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('p53 proteini');
  await expect(page.getByTestId('library-revision')).toContainText('Rev 3');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  expect(external).toEqual([]);
});

test('UXP-03 global search opens each new Settings destination and reports actual lexical mode', async ({ page }) => {
  await page.goto('/');
  const open = async () => { await page.getByTestId('global-search-trigger').click(); };
  await open();
  await page.getByTestId('global-search-input').fill('synthetic-no-match');
  await expect(page.getByTestId('global-search-requested-method')).toContainText('Exact + lexical');
  await expect(page.getByTestId('global-search-mode-bar')).toContainText('Exact & lexical');
  await expect(page.getByTestId('global-search-semantic-toggle')).toBeDisabled();
  await page.keyboard.press('Escape');
  for (const [query, key, heading] of [
    ['General Settings','general','General'],
    ['Semantic Index','semantic-index','Semantic Index'],
    ['Search Preferences','search-preferences','Search Preferences'],
    ['Privacy & Storage Settings','privacy-storage','Privacy & Storage'],
    ['Advanced Diagnostics','advanced-diagnostics','Advanced Diagnostics'],
  ]) {
    await open();
    await page.getByTestId('global-search-input').fill(query);
    const option = page.locator('[data-testid="global-search-option"][data-result-id="nav:settings:'+key+'"]');
    await expect(option).toBeVisible();
    await option.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId('global-search-settings-panel')).toHaveAttribute('data-settings-panel-kind',key);
    await expect(page.getByRole('heading',{name:heading,exact:true})).toBeFocused();
  }
});
