import { expect, test } from '@playwright/test';

test('G01 Discover vertical journey: scope/count controls, objective & packet caps, selective field decisions, and diff preview', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/extraction');

  await page.getByRole('button', { name: /Load example text/i }).click();
  await page.getByRole('button', { name: /Analyze locally/i }).click();

  const aiReviewTab = page.getByTestId('discover-mode-ai-review-btn');
  await expect(aiReviewTab).toBeVisible({ timeout: 15000 });
  await aiReviewTab.click();

  await expect(page.getByTestId('ai-review-scope-and-objective-controls')).toBeVisible();
  await expect(page.getByTestId('ai-review-status-breakdown')).toBeVisible();
  await expect(page.getByTestId('ai-review-scope-mode-select')).toHaveValue('all-eligible');
  await expect(page.getByTestId('ai-review-objective-select')).toHaveValue('fill-missing');
  await expect(page.getByTestId('ai-review-packet-cap-select')).toBeVisible();

  // Select count preset 5 without re-running analysis
  await page.getByTestId('ai-review-count-preset-5').click();
  await expect(page.getByTestId('ai-review-count-input')).toHaveValue('5');

  // Run local deterministic review over the 5 scoped groups
  await page.getByTestId('run-local-ai-review-btn').click();

  const workbench = page.getByTestId('shared-terminology-review-workbench');
  await expect(workbench).toBeVisible();

  // Verify before/after diff preview reflects selective field decisions
  await page.getByTestId('shared-review-toggle-diff-btn').click();
  const diffPreview = page.getByTestId('shared-review-diff-preview');
  await expect(diffPreview).toBeVisible();

  // Reject a field proposal on the first target and verify diff preview updates
  const initialPreviewRows = await diffPreview.locator('tbody tr').count();
  expect(initialPreviewRows).toBeGreaterThan(0);

  const firstRejectBtn = workbench.locator('[data-testid^="shared-review-field-reject-"]').first();
  await firstRejectBtn.click();

  const afterRejectRows = await diffPreview.locator('tbody tr').count();
  expect(afterRejectRows).toBe(initialPreviewRows - 1);

  // Stage accepted field decisions into the Curation Cart
  await page.getByTestId('shared-review-stage-decisions-btn').click();

  // Return to Discover candidates
  await page.getByTestId('ai-review-return-to-discover-btn').click();
  await expect(page.getByTestId('discover-mode-candidates-btn')).toHaveAttribute('aria-pressed', 'true');

  expect(consoleErrors).toEqual([]);
});
