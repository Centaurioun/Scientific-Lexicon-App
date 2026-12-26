import { expect, test, type Locator, type Page } from '@playwright/test';

async function verifyTablistAccessibility(
  page: Page,
  tablist: Locator,
  options: {
    activationMode?: 'automatic' | 'manual';
    sharedPanel?: boolean;
  } = {},
) {
  const { activationMode = 'automatic', sharedPanel = false } = options;
  await expect(tablist).toBeVisible();
  await expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
  const tabs = tablist.getByRole('tab');
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(2);

  if (sharedPanel) {
    const firstControls = await tabs.nth(0).getAttribute('aria-controls');
    expect(firstControls).toBeTruthy();
    for (let i = 0; i < count; i += 1) {
      await expect(tabs.nth(i)).toHaveAttribute('aria-controls', firstControls!);
    }
    await expect(page.locator(`[role="tabpanel"][id="${firstControls}"]`)).toBeVisible();
  }

  const assertActiveState = async (expectedIndex: number) => {
    for (let i = 0; i < count; i += 1) {
      const tab = tabs.nth(i);
      const isSelected = i === expectedIndex;
      await expect(tab).toHaveAttribute('aria-selected', String(isSelected));
      await expect(tab).toHaveAttribute('tabindex', isSelected ? '0' : '-1');
    }

    const activeTab = tabs.nth(expectedIndex);
    const activeTabId = await activeTab.getAttribute('id');
    const controlsId = await activeTab.getAttribute('aria-controls');
    expect(activeTabId).toBeTruthy();
    expect(controlsId).toBeTruthy();

    const panel = page.locator(`[role="tabpanel"][id="${controlsId}"]`);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-labelledby', activeTabId!);
  };

  let initialIndex = 0;
  for (let i = 0; i < count; i += 1) {
    if ((await tabs.nth(i).getAttribute('aria-selected')) === 'true') {
      initialIndex = i;
      break;
    }
  }
  await assertActiveState(initialIndex);

  await tabs.nth(initialIndex).focus();
  await expect(tabs.nth(initialIndex)).toBeFocused();

  const nextIndex = (initialIndex + 1) % count;

  if (activationMode === 'manual') {
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(nextIndex)).toBeFocused();
    await assertActiveState(initialIndex);

    await page.keyboard.press('End');
    await expect(tabs.nth(count - 1)).toBeFocused();
    await assertActiveState(initialIndex);

    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(0)).toBeFocused();
    await assertActiveState(initialIndex);

    await page.keyboard.press('ArrowLeft');
    await expect(tabs.nth(count - 1)).toBeFocused();
    await assertActiveState(initialIndex);

    await page.keyboard.press('Home');
    await expect(tabs.nth(0)).toBeFocused();
    await assertActiveState(initialIndex);

    // Explicit Enter activates the focused tab
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await assertActiveState(1);

    // Explicit Space activates another focused tab
    await page.keyboard.press('Home');
    await expect(tabs.nth(0)).toBeFocused();
    await assertActiveState(1);
    await page.keyboard.press('Space');
    await assertActiveState(0);
    return;
  }

  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(nextIndex)).toBeFocused();
  await assertActiveState(nextIndex);

  await page.keyboard.press('End');
  await expect(tabs.nth(count - 1)).toBeFocused();
  await assertActiveState(count - 1);

  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(0)).toBeFocused();
  await assertActiveState(0);

  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(count - 1)).toBeFocused();
  await assertActiveState(count - 1);

  await page.keyboard.press('Home');
  await expect(tabs.nth(0)).toBeFocused();
  await assertActiveState(0);
}

async function assertAllVisibleTabButtonsAtLeast24px(page: Page) {
  const buttons = page.locator('.tab-btn');
  const count = await buttons.count();
  expect(count).toBeGreaterThan(0);

  for (let i = 0; i < count; i += 1) {
    const btn = buttons.nth(i);
    if (!(await btn.isVisible())) continue;
    const box = await btn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(24);
    expect(box!.width).toBeGreaterThanOrEqual(24);
  }
}

test.describe('WorkspaceTabs WAI-ARIA contract and WCAG 2.2 24px target size', () => {
  test('verifies /library tablist and 24px targets at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/library');
    await verifyTablistAccessibility(page, page.getByRole('tablist').first(), {
      activationMode: 'manual',
      sharedPanel: true,
    });
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies /exchange task and quality inspector tablists and 24px targets at 1280x800', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/exchange');
    await verifyTablistAccessibility(page, page.getByTestId('data-management-task-cards'));
    await assertAllVisibleTabButtonsAtLeast24px(page);
    await page.getByTestId('data-task-quality').click();
    await expect(page.getByTestId('quality-inspector-panel')).toBeVisible();
    await verifyTablistAccessibility(
      page,
      page.getByTestId('quality-inspector-panel').getByRole('tablist'),
    );
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies /phrasebank tablist and 24px targets at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/phrasebank');
    await verifyTablistAccessibility(page, page.getByRole('tablist').first());
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies /writing-qa mode, result, and findings tablists and 24px targets at 1280x800', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/writing-qa');
    await verifyTablistAccessibility(page, page.getByRole('tablist').first(), {
      activationMode: 'manual',
    });
    await assertAllVisibleTabButtonsAtLeast24px(page);
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    // Verify manual activation on mode tablist does not invalidate QA results on ArrowRight
    await page.getByTestId('qa-mode-single').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('qa-mode-bilingual')).toBeFocused();
    await expect(page.getByTestId('qa-mode-single')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    const qaTablists = page.getByRole('tablist');
    expect(await qaTablists.count()).toBe(3);
    await verifyTablistAccessibility(page, qaTablists.nth(1));
    await verifyTablistAccessibility(page, qaTablists.nth(2), { sharedPanel: true });
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies /extraction shared-panel tablist and 24px targets at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/extraction');
    await page.locator('#source-text-area').fill(
      'Periodontal ligament-derived stem cells express TNF-α and Na+/K+-ATPase.',
    );
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('review-group-card').first()).toBeVisible();
    await verifyTablistAccessibility(page, page.getByRole('tablist').first(), {
      sharedPanel: true,
    });
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies /turkish results tablist and 24px targets at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/turkish');
    await page
      .getByTestId('tr-text-input')
      .fill('Periodontal ligament ve tümör baskılayıcı p53 için TNF-α değerleri incelendi.');
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await verifyTablistAccessibility(
      page,
      page.getByTestId('tr-results-section').getByRole('tablist'),
    );
    await assertAllVisibleTabButtonsAtLeast24px(page);
  });

  test('verifies 24px mobile targets at 390x844 across workspace routes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ['/library', '/exchange', '/phrasebank', '/writing-qa']) {
      await page.goto(route);
      await assertAllVisibleTabButtonsAtLeast24px(page);
    }
  });
});
