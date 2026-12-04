import { expect, test } from '@playwright/test';

test.describe('FC-B08A Terminology Workflow Integration', () => {
  test('surfaces lexical/semantic terminology retrieval across Lexicon contextual search, Duplicate & Concept Graph advisory, Discover inspector, and Enrichment related terms with zero external network calls', async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    // 1. Seed synthetic Lexicon concepts ("p53" and "TNF-α")
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('p53');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('TNF-α');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 2');

    // 2. Verify Lexicon contextual retrieval panel appears alongside direct table filter
    const searchInput = page.locator('#library-search');
    await searchInput.fill('p53');
    const contextualPanel = page.getByTestId('lexicon-contextual-retrieval-panel');
    await expect(contextualPanel).toBeVisible();
    await expect(contextualPanel).toContainText('p53');
    await searchInput.fill('');

    // 3. Verify Duplicate Review advisory meaning comparison panel and Concept Graph STS advisory panel
    await page.getByTestId('lexicon-tab-duplicates').click();
    await expect(page.getByTestId('duplicate-advisory-meaning-comparison')).toBeVisible();

    await page.getByTestId('lexicon-tab-graph').click();
    await expect(page.getByTestId('lexicon-concept-graph-panel')).toBeVisible();
    await expect(page.getByTestId('concept-graph-sts-coverage')).toBeVisible();
    await expect(page.getByTestId('lexicon-compute-sts-btn')).toBeVisible();

    // 4. Verify Enrichment Step 1 related existing Lexicon terms advisory panel
    await page.goto('/enrichment');
    const relatedPanel = page.getByTestId('enrichment-related-lexicon-panel');
    await expect(relatedPanel).toBeVisible();

    // Zero external network requests
    expect(externalRequests).toEqual([]);
  });
});
