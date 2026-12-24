import { expect, test } from '@playwright/test';

test.describe('StatusBanner live-region semantics across workspaces', () => {
  test('static banners use live="off" and persistent live regions stay mounted in /settings and /turkish', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page.getByTestId('settings-section-local-model-settings').click();

    // Static informational banner in SettingsWorkspace must not announce on initial load
    const modelPurposeBanner = page
      .getByTestId('global-search-settings-panel')
      .locator('.banner.banner-info.small')
      .first();
    await expect(modelPurposeBanner).toBeVisible();
    await expect(modelPurposeBanner).not.toHaveAttribute('role', /status|alert/);
    await expect(modelPurposeBanner).not.toHaveAttribute('aria-atomic', 'true');
    await expect(modelPurposeBanner).not.toHaveAttribute('aria-live', /.+/);

    // LocalModelInstallCard keeps empty persistent live regions mounted for async errors/repairs
    const installCard = page.getByTestId('local-model-install-card');
    await expect(installCard).toBeVisible();
    const persistentRegions = installCard.locator('[data-status-banner-empty="true"]');
    expect(await persistentRegions.count()).toBeGreaterThanOrEqual(2);
    await expect(persistentRegions.first()).toHaveAttribute('aria-atomic', 'true');

    // Semantic Index settings section also keeps persistent live regions mounted
    await page.getByTestId('settings-section-semantic-index').click();
    const indexPanel = page.getByTestId('global-search-settings-panel');
    const indexPersistent = indexPanel.locator('[data-status-banner-empty="true"]');
    expect(await indexPersistent.count()).toBeGreaterThanOrEqual(2);

    // Turkish workspace static boundary banner uses live="off" with role="note"
    await page.goto('/turkish');
    const trBoundary = page.getByTestId('tr-boundary-banner');
    await expect(trBoundary).toBeVisible();
    await expect(trBoundary).toHaveAttribute('role', 'note');
    await expect(trBoundary).not.toHaveAttribute('aria-atomic', 'true');
    await expect(trBoundary).not.toHaveAttribute('aria-live', /.+/);
  });

  test('dynamic banners in /extraction announce updates via role="status" and aria-atomic="true"', async ({
    page,
  }) => {
    await page.goto('/extraction');

    // Switching source language to Turkish dynamically mounts discover-turkish-language-notice
    const langSelect = page.getByTestId('discover-source-language-select');
    if (await langSelect.isVisible()) {
      await langSelect.selectOption('tr');
      const trNotice = page.getByTestId('discover-turkish-language-notice');
      await expect(trNotice).toBeVisible();
      await expect(trNotice).toHaveAttribute('role', 'status');
      await expect(trNotice).toHaveAttribute('aria-atomic', 'true');
      await expect(trNotice).not.toHaveAttribute('aria-live', /.+/);
      await langSelect.selectOption('en');
      await expect(trNotice).toHaveCount(0);
    }

    // Running local analysis dynamically renders discover-invalidation-warning with live semantics
    await page
      .getByLabel('Scientific source text')
      .fill('Periodontal ligament stem cells express TNF-α markers.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();

    const invalidationWarning = page.getByTestId('discover-invalidation-warning');
    await expect(invalidationWarning).toBeVisible();
    await expect(invalidationWarning).toHaveAttribute('role', 'status');
    await expect(invalidationWarning).toHaveAttribute('aria-atomic', 'true');
    await expect(invalidationWarning).not.toHaveAttribute('aria-live', /.+/);
  });

  test('static and dynamic banners in /enrichment and /exchange enforce live-region semantics', async ({
    page,
  }) => {
    await page.goto('/enrichment');

    // Static synthetic gate banner uses live="off" (role="note")
    const syntheticGate = page.getByTestId('wp04-synthetic-gate-banner');
    await expect(syntheticGate).toBeVisible();
    await expect(syntheticGate).toHaveAttribute('role', 'note');
    await expect(syntheticGate).not.toHaveAttribute('aria-atomic', 'true');

    // Dynamic source policy card uses role="status" + aria-atomic="true"
    const sourcePolicyCard = page.getByTestId('f3-source-policy-card');
    await expect(sourcePolicyCard).toBeVisible();
    await expect(sourcePolicyCard).toHaveAttribute('role', 'status');
    await expect(sourcePolicyCard).toHaveAttribute('aria-atomic', 'true');
    await expect(sourcePolicyCard).not.toHaveAttribute('aria-live', /.+/);

    // Exchange workspace: static G4 boundary banner has live="off"
    await page.goto('/exchange');
    const importTab = page.getByRole('tab', { name: /Import/i });
    if (await importTab.isVisible()) {
      await importTab.click();
    }
    const wp03Banner = page.getByTestId('wp03-synthetic-only-banner');
    await expect(wp03Banner).toBeVisible();
    await expect(wp03Banner).not.toHaveAttribute('role', /status|alert/);
    await expect(wp03Banner).not.toHaveAttribute('aria-atomic', 'true');
  });
});
