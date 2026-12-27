import { test, expect } from '@playwright/test';

for (const entry of ['lexicon-open-ai-review-btn', 'lexicon-tab-ai-review']) {
  test(`zero matches cannot default to a whole-library review via ${entry}`, async ({page}) => {
    await page.goto('/library');
    await page.getByRole('button',{name:'New concept'}).click();
    await page.locator('#editor-text-input').fill('CD4+');
    await page.getByRole('button',{name:'Preview change'}).click();
    await page.getByRole('button',{name:'Approve and save'}).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
    await expect(page.getByTestId('lexicon-concept-row')).toHaveCount(1);
    await page.locator('#library-search').fill('no-matches');
    await expect(page.getByTestId('lexicon-concept-row')).toHaveCount(0);
    await page.getByTestId(entry).click();
    const mode = page.getByTestId('saved-review-scope-select');
    const badge = page.getByTestId('saved-review-eligible-badge');
    await expect(mode).toHaveValue('current-filter');
    await expect(badge).toHaveText('0 selected / 0 eligible');
    await expect(page.getByTestId('saved-review-run-local-btn')).toBeDisabled();
    await expect(page.getByTestId('saved-review-consent-checkbox')).toBeDisabled();
    await mode.selectOption('current-page');
    await expect(badge).toHaveText('0 selected / 0 eligible');
    await mode.selectOption('explicit-all');
    await expect(badge).toHaveText('1 selected / 1 eligible');
    await expect(page.getByTestId('saved-review-consent-checkbox')).toBeEnabled();
    await page.getByTestId('saved-review-consent-checkbox').check();
    await mode.selectOption('current-filter');
    await expect(page.getByTestId('saved-review-consent-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('saved-review-consent-checkbox')).toBeDisabled();
  });
}

test('reset restores the register and search focus without changing scientific lookup mode', async ({page}) => {
  await page.goto('/library');
  const search = page.locator('#library-search');
  const mode = page.locator('#library-lookup-mode');
  const language = page.locator('#library-lang-filter');
  const role = page.locator('#library-role-filter');
  const reset = page.getByTestId('lexicon-reset-filters');
  await expect(reset).toBeHidden();
  await mode.selectOption('exact');
  await language.selectOption('tr');
  await role.selectOption('abbreviation');
  await search.fill('PD');
  await reset.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(language).toHaveValue('all');
  await expect(role).toHaveValue('all');
  await expect(mode).toHaveValue('exact');
  await expect(reset).toBeHidden();
});

test('empty register offers direct entry and reserves the inspector for actual work', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 850});
  await page.goto('/library');
  await expect(page.getByRole('heading', {name: 'Your terminology library is empty'})).toBeVisible();
  const inspector = page.locator('.lexicon-inspector-column');
  await expect(inspector).toBeHidden();
  const tools = page.getByTestId('lexicon-record-tools');
  await expect(tools).not.toHaveAttribute('open', '');
  await tools.locator('summary').click();
  await expect(tools.getByRole('checkbox', {name: /Enable scoped advisory/})).not.toBeChecked();
  await page.getByRole('button', {name: 'Find terms in text'}).click();
  await expect(page.locator('#source-text-area')).toBeVisible();
  await page.goto('/library');
  await page.getByTestId('ui-locale-tr').click();
  await page.getByRole('button', {name: 'Örnek liste içe aktar'}).click();
  await expect(page.getByTestId('data-task-import')).toHaveAttribute('aria-selected', 'true');
  await page.goto('/library');
  await page.getByTestId('ui-locale-en').click();
  await page.getByRole('button', {name: 'Create first concept'}).click();
  await expect(inspector).toBeVisible();
  await page.locator('#editor-text-input').fill('CD4+');
  await page.getByRole('button', {name: 'Preview change'}).click();
  await page.getByRole('button', {name: 'Approve and save'}).click();
  const row = page.getByTestId('lexicon-concept-row');
  await expect(row).toHaveCount(1);
  await expect(inspector).toBeHidden();
  expect((await row.boundingBox())!.width).toBeGreaterThan(880);
  await row.getByRole('button', {name: 'CD4+', exact: true}).click();
  await expect(inspector).toBeVisible();
});
