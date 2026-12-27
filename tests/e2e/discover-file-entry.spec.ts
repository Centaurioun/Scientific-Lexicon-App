import { expect, test, type Page } from '@playwright/test';

async function drop(page: Page, names: string[]) {
  const transfer = await page.evaluateHandle(files => {
    const data = new DataTransfer();
    for (const name of files) data.items.add(new File(['CD4+. TNF-α.'], name, { type: 'text/plain' }));
    return data;
  }, names);
  await page.getByTestId('discover-document-entry').dispatchEvent('drop', {dataTransfer: transfer});
  await transfer.dispose();
}

test('file drop uses the same local parser, preserves drafts and cannot trigger remote review', async ({page}) => {
  const outbound: string[] = [];
  await page.route('**/api/ai-review/**', route => {
    if (route.request().method() === 'GET') return route.continue();
    outbound.push(route.request().url());
    return route.abort();
  });
  await page.goto('/extraction');
  const source = page.locator('#source-text-area');
  await expect(page.locator('#txt-file-input')).toBeEnabled();
  await source.fill('old draft');
  await drop(page, ['first.txt','second.txt']);
  await expect(page.getByRole('alert').filter({hasText:'one file'})).toBeVisible();
  await drop(page, ['paper.pdf']);
  await expect(page.getByRole('alert').filter({hasText:'Unsupported source'})).toBeVisible();
  await expect(source).toHaveValue('old draft');
  page.once('dialog', dialog => dialog.dismiss());
  await drop(page, ['paper.md']);
  await expect(page.getByTestId('cancel-file-read')).toHaveCount(0);
  await expect(source).toHaveValue('old draft');
  page.once('dialog', dialog => dialog.accept());
  await drop(page, ['paper.md']);
  await expect(source).toHaveValue('CD4+. TNF-α.');
  await expect(page.locator('#input-format-select')).toHaveValue('markdown');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  await expect(page.getByTestId('shortlist-newTerms')).toHaveText('New terms 2');
  expect(outbound).toEqual([]);
});
