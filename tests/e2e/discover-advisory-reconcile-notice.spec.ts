import { expect, test } from '@playwright/test';

test.describe('Discover post-commit advisory morphology preservation and re-scan notice', () => {
  test('preserves existing possible-new-form links and shows inline re-scan notice when morphology is enabled', async ({
    page,
  }) => {
    // 1. Seed a base term ("periodontal ligament") via Discover so its plural becomes an advisory match.
    await page.goto('/extraction');
    await page.getByLabel('Scientific source text').fill('The periodontal ligament connects tooth to bone.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();

    const baseGroup = page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^periodontal ligament$/ }),
    });
    await expect(baseGroup).toBeVisible();
    await baseGroup.getByTestId('review-group-toggle').click();
    const baseRow = baseGroup.getByTestId('candidate-row').filter({
      has: page.getByRole('button', { name: 'periodontal ligament', exact: true }),
    });
    await baseRow.getByRole('button', { name: 'Create concept' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

    // When morphology is disabled, the advisory re-scan notice must NOT appear.
    await expect(page.getByTestId('discover-advisory-rescan-notice')).toHaveCount(0);

    // 2. Enable English advisory morphology and analyze text containing plural "periodontal ligaments" + new term "TNF-α".
    await page.getByTestId('toggle-advanced-settings-btn').click();
    const morphToggle = page.getByTestId('english-advisory-morphology-toggle');
    await morphToggle.check();
    await expect(morphToggle).toBeChecked();

    await page
      .getByLabel('Scientific source text')
      .fill('The periodontal ligaments express TNF-α during remodeling.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();

    // Confirm "periodontal ligaments" is classified as possible-new-form before commit.
    const ligGroup = page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^periodontal ligaments$/ }),
    });
    await expect(ligGroup).toBeVisible();
    await expect(ligGroup).toContainText('possible-new-form');
    await expect(page.getByTestId('discover-advisory-rescan-notice')).toHaveCount(0);

    // 3. Commit "TNF-α" as a new concept and verify post-commit reconciliation.
    const tnfGroup = page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    });
    await expect(tnfGroup).toBeVisible();
    await tnfGroup.getByTestId('review-group-toggle').click();
    const tnfRow = tnfGroup.getByTestId('candidate-row').filter({
      has: page.getByRole('button', { name: 'TNF-α', exact: true }),
    });
    await tnfRow.getByRole('button', { name: 'Create concept' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('header-revision')).toContainText('Rev 2');

    // Existing advisory link ("periodontal ligaments") must remain possible-new-form (not reverted to new-candidate).
    await expect(ligGroup).toContainText('possible-new-form');

    // Inline re-scan notice must appear explaining existing links were kept and manual re-scan is needed.
    const rescanNotice = page.getByTestId('discover-advisory-rescan-notice');
    await expect(rescanNotice).toBeVisible();
    await expect(rescanNotice).toContainText(/Existing English advisory morphology links were kept/i);
    await expect(rescanNotice).toContainText(/Re-analyze manually/i);

    // 4. Manually re-analyze and confirm the inline notice clears while advisory link remains.
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('discover-advisory-rescan-notice')).toHaveCount(0);
    await expect(ligGroup).toContainText('possible-new-form');
  });
});
