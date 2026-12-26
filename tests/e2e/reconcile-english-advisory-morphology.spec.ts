import { expect, test } from '@playwright/test';

test('preserves and upgrades English advisory morphology matches across sequential post-commit reconciliations without manual re-scan', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page.getByTestId('toggle-advanced-settings-btn').click();

  const morphologyToggle = page.locator('#english-advisory-morphology-toggle');
  await morphologyToggle.check();
  await expect(morphologyToggle).toBeChecked();

  await page
    .getByLabel('Scientific source text')
    .fill(
      'Cytokine storm pathways and cytokine storms express TNF-α alongside cytokine storm.',
    );
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();

  // Commit 1: Create concept for lowercase 'cytokine storm' (Rev 0 -> Rev 1) without re-scanning
  const cytokineGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^cytokine storm$/ }),
  });
  await cytokineGroup.getByTestId('review-group-toggle').click();
  const lowercaseCytokineRow = cytokineGroup.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'cytokine storm', exact: true }),
  });
  await lowercaseCytokineRow.getByRole('button', { name: 'Create concept' }).click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

  // Without clicking 'Analyze locally', 'cytokine storms' and 'Cytokine storm' upgrade to possible-new-form
  await expect(morphologyToggle).toBeChecked();
  await page.getByRole('tab', { name: /Possible new/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^cytokine storms$/ }),
    }),
  ).toBeVisible();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^Cytokine storm$/ }),
    }),
  ).toBeVisible();

  // Commit 2: Create concept for unrelated 'TNF-α' (Rev 1 -> Rev 2) without re-scanning
  await page.getByRole('tab', { name: /New candidates/i }).click();
  const tnfGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await tnfGroup.getByTestId('review-group-toggle').click();
  await tnfGroup.getByRole('button', { name: 'Create concept' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 2');

  // Remaining advisory morphology matches stay intact under Possible new without re-scan
  await expect(morphologyToggle).toBeChecked();
  await page.getByRole('tab', { name: /Possible new/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^cytokine storms$/ }),
    }),
  ).toBeVisible();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^Cytokine storm$/ }),
    }),
  ).toBeVisible();
});
