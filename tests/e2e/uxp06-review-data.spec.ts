import { expect, test } from '@playwright/test';

test('UXP-06 review objectives and data task destinations are read-only until explicit action', async ({ page }) => {
  await page.goto('/enrichment');
  await expect(page.getByTestId('wp04-synthetic-gate-banner')).toBeVisible();
  const nav = page.getByTestId('review-workflow-navigation');
  await expect(nav.getByRole('link')).toHaveCount(4);
  await expect(nav).toContainText('Whole-library AI review is not available');
  await page.getByRole('group',{name:'Find missing information'}).getByRole('button',{name:'Missing Turkish',exact:true}).click();
  await expect(page.getByTestId('f2-task-filter-select')).toHaveValue('missing-tr');
  await expect(page.getByTestId('selected-targets-count')).toHaveText('0 selected');
  await expect(page.getByTestId('f2-active-kind-select')).toHaveValue('missing-tr');
  await page.getByRole('group',{name:'Find missing information'}).getByRole('button',{name:'Missing English',exact:true}).click();
  await expect(page.getByTestId('f2-active-kind-select')).toHaveValue('missing-en');
  await expect(page.getByTestId('review-current-objective')).toContainText('Missing English');
  await expect(page.getByTestId('selected-targets-count')).toHaveText('0 selected');
  await page.goto('/exchange');
  const tasks = page.getByTestId('data-management-task-cards');
  await expect(tasks.getByRole('link')).toHaveCount(5);
  await expect(page.getByTestId('backup-create-panel')).toBeVisible();
  await expect(page.getByTestId('backup-recovery-panel')).toBeVisible();
  await expect(page.getByTestId('backup-recovery-state')).toContainText('No file selected');
  await expect(page.getByTestId('cross-store-restore-gate-disclosure')).toBeVisible();
  await tasks.getByRole('link',{name:/Inspect data quality/}).click();
  await expect(page.getByTestId('quality-inspector-panel')).toBeVisible();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});
