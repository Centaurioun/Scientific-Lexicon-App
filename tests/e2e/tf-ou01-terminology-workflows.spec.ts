import {expect,test} from '@playwright/test';

test('Discover prioritizes input and keeps example loading separate and non-destructive', async ({page})=>{
  await page.goto('/extraction');
  const source=page.getByLabel('Scientific source text',{exact:true});
  const sample=page.getByTestId('discover-example-text');
  await expect(source).toBeVisible();
  await expect(page.getByTestId('discover-test-boundary')).toBeVisible();
  await expect(page.locator('#input-format-select')).toBeVisible();
  await expect(page.getByTestId('discover-document-options')).not.toHaveAttribute('open','');
  await expect(page.getByTestId('discover-top-n-select')).toBeHidden();
  await page.locator('#discover-language-select').selectOption('tr');
  await sample.click();
  await expect(source).toHaveValue(/Periodontitis.*diş/);
  await expect(sample).toBeDisabled();
  await source.fill('SYNTHETIC_B03_DRAFT_CD4+');
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByLabel('Bilimsel kaynak metin',{exact:true})).toHaveValue('SYNTHETIC_B03_DRAFT_CD4+');
  await expect(page.locator('#discover-language-select')).toHaveValue('tr');
  await page.getByTestId('ui-locale-en').click();
  await expect(source).toHaveValue('SYNTHETIC_B03_DRAFT_CD4+');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('empty Lexicon graph explains missing concepts without enabling relation operations',async({page})=>{
  await page.goto('/library');
  await expect(page.getByRole('heading',{name:'Your terminology library is empty'})).toBeVisible();
  await expect(page.getByTestId('nav-import-terms-link')).toHaveCount(0);
  await expect(page.locator('main').getByTestId('nav-enrichment-link')).toHaveCount(0);
  await expect(page.getByTestId('workspace-navigation-rail').getByTestId('nav-enrichment-link')).toBeVisible();
  await expect(page.getByTestId('nav-enrichment-link')).toHaveCount(1);
  await page.getByTestId('lexicon-tab-graph').click();
  await expect(page.getByTestId('lexicon-empty-graph')).toBeVisible();
  await expect(page.getByTestId('lexicon-compute-sts-btn')).toHaveCount(0);
  await expect(page.getByTestId('lexicon-concept-graph-panel')).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('relation preview remains disabled until distinct valid active endpoints exist',async({page})=>{
  await page.goto('/library');
  for (const term of ['SYNTHETIC_B03_A','SYNTHETIC_B03_B']){
    await page.getByRole('button',{name:'New concept'}).click();
    await page.getByLabel('Initial expression text').fill(term);
    await page.getByRole('button',{name:'Preview change'}).click();
    await page.getByRole('button',{name:'Approve and save'}).click();
  }
  await page.getByTestId('lexicon-tab-graph').click();
  const from=page.getByLabel('Relation source concept');
  const to=page.getByLabel('Relation target concept');
  const submit=page.getByTestId('propose-graph-relation-btn');
  await expect(submit).toBeDisabled();
  const options=await from.locator('option').evaluateAll(nodes=>nodes.map(n=>(n as HTMLOptionElement).value).filter(Boolean));
  expect(options).toHaveLength(2);
  await from.selectOption(options[0]);
  await to.selectOption(options[0]);
  await expect(submit).toBeDisabled();
  await to.selectOption(options[1]);
  await expect(submit).toBeEnabled();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 2');
});
