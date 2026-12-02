import { expect, test } from '@playwright/test';

test('extraction review discovers unknown candidates on empty library, supports reject/create/link/resolve, respects filters, and requires explicit approval (B4)', async ({
  page,
}) => {
  await page.goto('/extraction');

  await page
    .getByLabel('English scientific source text')
    .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Filter to new candidates does not erase source text
  await page.getByRole('tab', { name: /New candidates/i }).click();
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Expand first group and reject a candidate -> session-only, canonical revision remains 0
  await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
  const firstRow = page.getByTestId('candidate-row').first();
  await firstRow.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

  // Expand TNF-α group and approve creating a concept for TNF-α
  const tnfGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await tnfGroup.getByTestId('review-group-toggle').click();
  const tnfRow = tnfGroup.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  });
  await tnfRow.getByRole('button', { name: 'Create concept' }).click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

  // Re-analyze and verify TNF-α is now classified as known-form
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    }),
  ).toBeVisible();
});

test('changing source text clears previous run results and disables old candidate actions', async ({ page }) => {
  await page.goto('/extraction');
  const source = page.getByLabel('English scientific source text');
  await source.fill('Synthetic source A contains TNF-α.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  const oldGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await expect(oldGroup).toBeVisible();

  await source.fill('Synthetic source B contains IL-6.');
  await expect(page.getByTestId('review-group-card')).toHaveCount(0);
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

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();

  // Expand and stage two candidates into the session curation cart
  const tnfGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await tnfGroup.getByTestId('review-group-toggle').click();
  await tnfGroup.getByTestId('stage-concept-btn').first().click();

  const cd4Group = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^CD4\+$/ }),
  });
  await cd4Group.getByTestId('review-group-toggle').click();
  await cd4Group.getByTestId('stage-concept-btn').first().click();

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

  // Working view is automatically reconciled to Rev 1 (no stale lockout!) and TNF-α / CD4+ are immediately known-form
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    }),
  ).toBeVisible();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^CD4\+$/ }),
    }),
  ).toBeVisible();
});

test('PR01: collapses 100 identical occurrences into one compact review group with bounded detail paging, raw switch, and source-panel reveal', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page.getByLabel('English scientific source text').fill('CD4+. '.repeat(100));
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-total')).toHaveText('1');
  await expect(page.getByTestId('occurrence-total')).toHaveText('100');
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);
  // Collapsed group does not render occurrence action controls
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create concept' })).toHaveCount(0);

  // Expand to inspect bounded detail paging (25 per page -> 4 pages)
  await page.getByTestId('review-group-toggle').click();
  await expect(page.getByTestId('candidate-row')).toHaveCount(25);
  await expect(page.getByTestId('group-occurrences-pagination')).toContainText(
    'Showing 1–25 of 100 (Page 1 of 4)',
  );
  await page.getByTestId('group-occurrences-pagination').getByRole('button', { name: 'Last' }).click();
  await expect(page.getByTestId('candidate-row').last()).toContainText('[594, 598)');

  // Explicit switch to raw occurrence mode shows all 100 occurrences on page 1
  await page.getByTestId('view-mode-raw-btn').click();
  await expect(page.getByTestId('raw-candidate-list')).toBeVisible();
  await expect(page.getByTestId('candidate-row')).toHaveCount(100);

  // Switch back to compact review groups and verify source selection reveals the group
  await page.getByTestId('view-mode-groups-btn').click();
  await page.getByTestId('review-group-toggle').click(); // collapse
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await page.getByTestId('source-context').getByRole('button', { name: 'CD4+' }).first().click();
  await expect(page.getByTestId('review-group-card').first()).toHaveAttribute('data-expanded', 'true');
  await expect(page.getByTestId('candidate-row').first()).toBeVisible();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});


