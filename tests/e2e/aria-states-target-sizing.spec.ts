import { expect, test } from '@playwright/test';

const CAPTURE_SCREENSHOTS = process.env.CAPTURE_ARIA_SCREENSHOTS === '1';

test.describe('ARIA button states and WCAG 2.5.8 target sizing', () => {
  test('Discover AI review exposes aria-expanded, aria-pressed, and >=24x24px button targets', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/extraction');

    await page.getByRole('button', { name: /Load example text/i }).click();
    await page.getByRole('button', { name: /Analyze locally/i }).click();

    const aiReviewTab = page.getByTestId('discover-mode-ai-review-btn');
    await expect(aiReviewTab).toBeVisible({ timeout: 15000 });
    await aiReviewTab.click();

    await expect(page.getByTestId('ai-review-scope-and-objective-controls')).toBeVisible();

    // 1. Connection settings disclosure button
    const connBtn = page.getByRole('button', { name: /Manage AI Connections|Hide AI Connections/i });
    await expect(connBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(connBtn).not.toHaveAttribute('aria-controls');
    await connBtn.click();
    await expect(connBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(connBtn).toHaveAttribute('aria-controls', 'ai-review-connection-settings');
    await expect(page.locator('#ai-review-connection-settings')).toBeVisible();
    await connBtn.click();
    await expect(connBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(connBtn).not.toHaveAttribute('aria-controls');

    // 2. Packet inspector disclosure button
    const inspectBtn = page.getByRole('button', { name: /Inspect Packet|Hide Packet/i });
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(inspectBtn).not.toHaveAttribute('aria-controls');
    await inspectBtn.click();
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(inspectBtn).toHaveAttribute('aria-controls', 'discover-ai-review-packet-inspector');
    await expect(page.locator('#discover-ai-review-packet-inspector')).toBeVisible();
    await inspectBtn.click();
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'false');

    // 3. Count-preset buttons: aria-pressed and >=24x24px target size
    for (const preset of ['1', '5', '20', '100', '200', '500', 'all']) {
      const btn = page.getByTestId(`ai-review-count-preset-${preset}`);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `preset ${preset} should have bounding box`).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(24);
      expect(box!.height).toBeGreaterThanOrEqual(24);
    }

    const preset5 = page.getByTestId('ai-review-count-preset-5');
    await preset5.click();
    await expect(preset5).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('ai-review-count-preset-1')).toHaveAttribute('aria-pressed', 'false');

    if (CAPTURE_SCREENSHOTS) {
      await page.getByTestId('ai-review-scope-and-objective-controls').screenshot({
        path: '/tmp/aria-discover-count-presets.png',
      });
    }

    // 4. Run local deterministic review and verify SharedReviewTargetTable & SharedReviewApplicationBar
    await page.getByTestId('run-local-ai-review-btn').click();
    const workbench = page.getByTestId('shared-terminology-review-workbench');
    await expect(workbench).toBeVisible();

    const firstRow = workbench.locator('[data-testid^="shared-review-target-row-"]').first();
    const acceptBtn = firstRow.locator('[data-testid^="shared-review-field-accept-"]').first();
    const editBtn = firstRow.locator('[data-testid^="shared-review-field-edit-"]').first();
    const rejectBtn = firstRow.locator('[data-testid^="shared-review-field-reject-"]').first();
    const deferBtn = firstRow.locator('[data-testid^="shared-review-field-defer-"]').first();

    for (const [name, btn] of [
      ['Accept', acceptBtn],
      ['Edit', editBtn],
      ['Reject', rejectBtn],
      ['Defer', deferBtn],
    ] as const) {
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `${name} button should have bounding box`).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(24);
      expect(box!.height).toBeGreaterThanOrEqual(24);
    }

    // Toggle Reject and verify aria-pressed updates
    await rejectBtn.click();
    await expect(rejectBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(acceptBtn).toHaveAttribute('aria-pressed', 'false');

    // Open inline edit and verify Save/Cancel >= 24x24px
    await editBtn.click();
    const saveBtn = firstRow.locator('[data-testid^="shared-review-field-edit-save-"]').first();
    const cancelBtn = firstRow.getByRole('button', { name: /^Cancel$/i }).first();
    await expect(saveBtn).toBeVisible();
    await expect(cancelBtn).toBeVisible();
    const saveBox = await saveBtn.boundingBox();
    const cancelBox = await cancelBtn.boundingBox();
    expect(saveBox!.width).toBeGreaterThanOrEqual(24);
    expect(saveBox!.height).toBeGreaterThanOrEqual(24);
    expect(cancelBox!.width).toBeGreaterThanOrEqual(24);
    expect(cancelBox!.height).toBeGreaterThanOrEqual(24);

    if (CAPTURE_SCREENSHOTS) {
      await page.setViewportSize({ width: 1024, height: 800 });
      await workbench.screenshot({ path: '/tmp/aria-shared-review-table-narrow.png' });
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    await cancelBtn.click();

    // 5. Diff preview disclosure button in SharedReviewApplicationBar
    const diffBtn = page.getByTestId('shared-review-toggle-diff-btn');
    await expect(diffBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(diffBtn).not.toHaveAttribute('aria-controls');
    await diffBtn.click();
    await expect(diffBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(diffBtn).toHaveAttribute('aria-controls', 'shared-review-diff-preview');
    await expect(page.locator('#shared-review-diff-preview')).toBeVisible();
  });

  test('Phrasebank, Library, and Writing Studio expose aria-pressed and aria-expanded states', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Phrasebank: section quick-filters (aria-pressed) and + Variant (aria-expanded/aria-controls)
    await page.goto('/phrasebank');
    const filterGroup = page.getByTestId('phrasebank-section-quick-filters');
    await expect(filterGroup).toBeVisible();
    const allSectionsBtn = filterGroup.locator('button').first();
    const secondSectionBtn = filterGroup.locator('button').nth(1);
    await expect(allSectionsBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'false');
    await secondSectionBtn.click();
    await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(allSectionsBtn).toHaveAttribute('aria-pressed', 'false');
    await allSectionsBtn.click();

    // Load demo phrases if register is empty so + Variant button is present
    const addVariantBtn = page.getByRole('button', { name: '+ Variant' }).first();
    if (!(await addVariantBtn.isVisible().catch(() => false))) {
      const demoBtn = page.getByRole('button', { name: /Load example|Load synthetic|Demo/i }).first();
      if (await demoBtn.isVisible().catch(() => false)) {
        await demoBtn.click();
      }
    }
    if (await addVariantBtn.isVisible().catch(() => false)) {
      await expect(addVariantBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(addVariantBtn).not.toHaveAttribute('aria-controls');
      await addVariantBtn.click();
      await expect(addVariantBtn).toHaveAttribute('aria-expanded', 'true');
      const controlsId = await addVariantBtn.getAttribute('aria-controls');
      expect(controlsId).toMatch(/^phrase-add-variant-form-/);
      await expect(page.locator(`#${controlsId}`)).toBeVisible();
    }

    // Library: lexicon-open-ai-review-btn (aria-pressed) and manual exchange disclosure
    await page.goto('/library');
    const openAiReviewBtn = page.getByTestId('lexicon-open-ai-review-btn');
    await expect(openAiReviewBtn).toBeVisible();
    await expect(openAiReviewBtn).toHaveAttribute('aria-pressed', 'false');
    await openAiReviewBtn.click();
    await expect(openAiReviewBtn).toHaveAttribute('aria-pressed', 'true');

    const manualExchangeBtn = page.getByRole('button', { name: /Manual Packet Exchange/i });
    await expect(manualExchangeBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(manualExchangeBtn).not.toHaveAttribute('aria-controls');
    await manualExchangeBtn.click();
    await expect(manualExchangeBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(manualExchangeBtn).toHaveAttribute('aria-controls', 'saved-review-manual-exchange');
    await expect(page.locator('#saved-review-manual-exchange')).toBeVisible();

    // Writing Studio: local context, advisory drawer, and connection settings disclosures
    await page.goto('/writing-qa');
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('studio-local-focused-context-panel')).toBeVisible();

    const localCtxBtn = page.getByTestId('toggle-studio-local-context-btn');
    await expect(localCtxBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(localCtxBtn).toHaveAttribute('aria-controls', 'studio-local-context-drawer');
    await expect(page.locator('#studio-local-context-drawer')).toBeVisible();
    await localCtxBtn.click();
    await expect(localCtxBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(localCtxBtn).not.toHaveAttribute('aria-controls');
    await localCtxBtn.click();
    await expect(localCtxBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(localCtxBtn).toHaveAttribute('aria-controls', 'studio-local-context-drawer');

    const advisoryBtn = page.getByTestId('toggle-studio-llm-advisory-btn');
    await expect(advisoryBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(advisoryBtn).not.toHaveAttribute('aria-controls');
    await advisoryBtn.click();
    await expect(advisoryBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(advisoryBtn).toHaveAttribute('aria-controls', 'studio-llm-advisory-drawer');
    await expect(page.locator('#studio-llm-advisory-drawer')).toBeVisible();

    const studioConnBtn = page.getByTestId('studio-manage-ai-connections-btn');
    await expect(studioConnBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(studioConnBtn).not.toHaveAttribute('aria-controls');
    await studioConnBtn.click();
    await expect(studioConnBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(studioConnBtn).toHaveAttribute('aria-controls', 'studio-ai-connection-settings');
    await expect(page.locator('#studio-ai-connection-settings')).toBeVisible();
  });
});
