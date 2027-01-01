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
  await page.getByTestId('review-options-toggle').click();

  await expect(page.getByTestId('ai-review-scope-and-objective-controls')).toBeVisible();
  await expect(page.getByTestId('ai-review-status-breakdown')).toBeVisible();
  await expect(page.getByTestId('ai-review-scope-mode-select')).toHaveValue('active-filter');
  await page.getByTestId('ai-review-scope-mode-select').selectOption('all-eligible');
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

  const initialPreviewRows = await diffPreview.locator('tbody tr').count();
  expect(initialPreviewRows).toBeGreaterThanOrEqual(4);

  // G02-F05 / G01-F01 Case A: Reject an independent dependent field (subject-field) on the first target.
  // Its primary expression remains accepted, so diff preview drops by exactly 1 row.
  const firstRow = workbench.locator('[data-testid^="shared-review-target-row-"]').first();
  const firstSubjectRejectBtn = firstRow
    .locator('[data-testid^="shared-review-field-reject-"][data-testid$="::subject-field"]')
    .first();
  await expect(firstSubjectRejectBtn).toBeVisible();
  await firstSubjectRejectBtn.click();

  await expect(diffPreview.locator('tbody tr')).toHaveCount(initialPreviewRows - 1);

  // G02-F05 / G01-F01 Case B: Reject the primary expression on the second new candidate target.
  // Because no concept-link was accepted for that target, rejecting its primary expression must
  // also suppress its dependent subject-field (dropping 2 rows, never creating an unapproved concept)
  // and surface the explicit skipped-unattached notice in Diff Preview.
  const secondRow = workbench.locator('[data-testid^="shared-review-target-row-"]').nth(1);
  const secondPrimaryRejectBtn = secondRow
    .locator('[data-testid^="shared-review-field-reject-"]')
    .first();
  await expect(secondPrimaryRejectBtn).toBeVisible();
  await secondPrimaryRejectBtn.click();

  await expect(diffPreview.locator('tbody tr')).toHaveCount(initialPreviewRows - 3);
  await expect(page.getByTestId('shared-review-skipped-unattached-notice')).toBeVisible();

  // Stage accepted field decisions into the Curation Cart
  await page.getByTestId('shared-review-stage-decisions-btn').click();

  // Return to Discover candidates
  await page.getByTestId('ai-review-return-to-discover-btn').click();
  await expect(page.getByTestId('discover-mode-candidates-btn')).toHaveAttribute('aria-pressed', 'true');

  expect(consoleErrors).toEqual([]);
});

