import { expect, test } from '@playwright/test';

test.describe('WCAG 2.2 SC 4.1.3: Root live-region announcer and direct banner ARIA roles', () => {
  test('mounts persistent sr-only polite and assertive live regions across workspaces', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    for (const route of ['/extraction', '/library', '/exchange', '/enrichment', '/settings']) {
      await page.goto(route);

      const polite = page.getByTestId('live-announcer-polite');
      const assertive = page.getByTestId('live-announcer-assertive');

      await expect(polite).toHaveCount(1);
      await expect(polite).toHaveAttribute('role', 'status');
      await expect(polite).toHaveAttribute('aria-atomic', 'true');
      await expect(polite).toHaveClass(/sr-only/);

      await expect(assertive).toHaveCount(1);
      await expect(assertive).toHaveAttribute('role', 'alert');
      await expect(assertive).toHaveAttribute('aria-atomic', 'true');
      await expect(assertive).toHaveClass(/sr-only/);

      // Ensure .sr-only live regions remain exposed in the accessibility tree (not display:none / visibility:hidden / aria-hidden)
      const a11yExposure = await page.evaluate(() => {
        const check = (testId: string) => {
          const el = document.querySelector(`[data-testid="${testId}"]`);
          if (!el) return null;
          const style = window.getComputedStyle(el);
          return {
            display: style.display,
            visibility: style.visibility,
            ariaHidden: el.getAttribute('aria-hidden'),
          };
        };
        return {
          polite: check('live-announcer-polite'),
          assertive: check('live-announcer-assertive'),
        };
      });
      expect(a11yExposure.polite).not.toBeNull();
      expect(a11yExposure.polite?.display).not.toBe('none');
      expect(a11yExposure.polite?.visibility).not.toBe('hidden');
      expect(a11yExposure.polite?.ariaHidden).toBeNull();
      expect(a11yExposure.assertive).not.toBeNull();
      expect(a11yExposure.assertive?.display).not.toBe('none');
      expect(a11yExposure.assertive?.visibility).not.toBe('hidden');
      expect(a11yExposure.assertive?.ariaHidden).toBeNull();
    }
  });

  test('announces AiReviewPanel Local Rule Review status via root polite announcer without duplicate inline role or focus shift', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/extraction');
    await page.locator('#source-text-area').fill('Gram staining confirmed Na+/K+-ATPase and osseointegration.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('occurrence-total')).toBeVisible();

    await page.getByTestId('discover-layout-ai-btn').click();
    const runBtn = page.getByTestId('run-local-ai-review-btn');
    await expect(runBtn).toBeVisible();
    await runBtn.click();

    const statusBanner = page.getByTestId('ai-review-status-banner');
    await expect(statusBanner).toBeVisible();
    // Single announcement source: visible status banner must omit inline role and aria-live
    expect(await statusBanner.getAttribute('role')).toBeNull();
    expect(await statusBanner.getAttribute('aria-live')).toBeNull();

    const expectedText = (await statusBanner.textContent())?.trim() ?? '';
    expect(expectedText.length).toBeGreaterThan(0);

    const polite = page.getByTestId('live-announcer-polite');
    await expect(polite).toHaveText(expectedText);

    // Focus must never move into the visually hidden live regions
    const activeTestId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-testid') ?? null,
    );
    expect(activeTestId).not.toBe('live-announcer-polite');
    expect(activeTestId).not.toBe('live-announcer-assertive');
  });

  test('exposes programmatic status/alert roles on visible banners across settings, exchange, and enrichment', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // Settings: navigate to Local model section where model purpose banner carries role="status"
    await page.goto('/settings');
    await page.getByRole('button', { name: /Local model/i }).click();
    await expect(page.locator('.banner-info').first()).toHaveAttribute('role', 'status');
    await page.screenshot({ path: '/tmp/live-announcer-settings.png', fullPage: true });

    // Exchange: synthetic-only gate banner and restore gate disclosure carry role="status"
    await page.goto('/exchange');
    await expect(page.getByTestId('wp03-synthetic-only-banner')).toHaveAttribute('role', 'status');
    await page.getByTestId('data-task-restore').click();
    await expect(page.getByTestId('cross-store-restore-gate-disclosure')).toHaveAttribute(
      'role',
      'status',
    );
    await page.screenshot({ path: '/tmp/live-announcer-exchange.png', fullPage: true });

    // Enrichment: source policy card carries role="status"
    await page.goto('/enrichment');
    await expect(page.getByTestId('f3-source-policy-card')).toHaveAttribute('role', 'status');

    // Extraction: source context selected occurrence banner carries role="status"
    await page.goto('/extraction');
    await page.locator('#source-text-area').fill('Gram staining confirmed Na+/K+-ATPase.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('occurrence-total')).toBeVisible();
    await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
    await page.getByTestId('candidate-row').first().getByRole('button', { name: 'Create concept' }).click();

    // ChangeApprovalDialog: modal subtree keeps dialog-scoped role="status" inside role="dialog"
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await dialog.locator('details summary').click();
    await expect(dialog.locator('.banner-info')).toHaveAttribute('role', 'status');
  });
});
