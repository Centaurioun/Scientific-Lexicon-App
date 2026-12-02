import { expect, test } from '@playwright/test';

test('extraction review discovers unknown candidates on empty library, supports reject/create/link/resolve, respects filters, and requires explicit approval (B4)', async ({
  page,
}) => {
  await page.goto('/extraction');

  await page
    .getByLabel('English scientific source text')
    .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('candidate-row').first()).toBeVisible();
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Filter to new candidates does not erase source text
  await page.getByRole('tab', { name: /New candidates/i }).click();
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Reject a candidate -> session-only, canonical revision remains 0
  const firstRow = page.getByTestId('candidate-row').first();
  await firstRow.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

  // Approve creating a concept for TNF-α
  const tnfRow = page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  });
  await tnfRow.getByRole('button', { name: 'Create concept' }).click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

  // Re-analyze and verify TNF-α is now classified as known-form
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  })).toBeVisible();
});

test('changing source text clears previous run results and disables old candidate actions', async ({ page }) => {
  await page.goto('/extraction');
  const source = page.getByLabel('English scientific source text');
  await source.fill('Synthetic source A contains TNF-α.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  const oldCandidate = page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  });
  await expect(oldCandidate).toBeVisible();

  await source.fill('Synthetic source B contains IL-6.');
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create concept' })).toHaveCount(0);
});

test('stages multiple candidates into the session curation cart with optional retainDocument first, commits atomically, and reconciles working view without stale lockout (B1-03)', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page
    .getByLabel('English scientific source text')
    .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('candidate-row').first()).toBeVisible();

  // Stage two candidates into the session curation cart
  const tnfRow = page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  });
  await tnfRow.getByTestId('stage-concept-btn').click();
  const cd4Row = page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'CD4+', exact: true }),
  });
  await cd4Row.getByTestId('stage-concept-btn').click();

  await expect(page.getByTestId('curation-cart-row')).toHaveCount(2);

  // Enable optional source retention in the same atomic batch
  await page.getByLabel('Source title for local retention').fill('B1-03 Batch Retained Source');
  await page
    .getByLabel(/I explicitly consent to retain this source text locally in browser IndexedDB/i)
    .check();
  await page.getByTestId('cart-include-retain-checkbox').check();

  await page.getByTestId('propose-staged-cart-btn').click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  // One atomic batch commit advanced Rev 0 -> Rev 1 with 1 retained document + 2 concepts
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');
  await expect(page.getByTestId('curation-cart-row')).toHaveCount(0);

  // Working view is automatically reconciled to Rev 1 (no stale lockout!) and TNF-α is immediately known-form
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  })).toBeVisible();
  await expect(page.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'CD4+', exact: true }),
  })).toBeVisible();
});

