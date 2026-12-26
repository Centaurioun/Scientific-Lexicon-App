import { expect, test, type Locator, type Page } from '@playwright/test';

async function assertMinTargetSize(locator: Locator, label: string) {
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const result = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // Sample 5 points spanning a centered 22x22 box inside the >=24x24 target
    // to verify the actual hit area is unobstructed and belongs to this button.
    const halfSpan = 10;
    const samplePoints: Array<[number, number]> = [
      [cx, cy],
      [cx - halfSpan, cy - halfSpan],
      [cx + halfSpan, cy - halfSpan],
      [cx - halfSpan, cy + halfSpan],
      [cx + halfSpan, cy + halfSpan],
    ];
    const hitMatches = samplePoints.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === el || el.contains(hit));
    });
    return { width: r.width, height: r.height, hitMatches };
  });
  expect(result.width, `${label} width`).toBeGreaterThanOrEqual(24);
  expect(result.height, `${label} height`).toBeGreaterThanOrEqual(24);
  expect(result.hitMatches, `${label} unobstructed 24x24px actual hit area`).toBe(true);
}

async function getAccessibleName(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
    return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}

async function assertStableToggleClick(
  button: Locator,
  label: string,
  expectedPressedAfter: 'true' | 'false',
) {
  await assertMinTargetSize(button, label);
  const nameBefore = await getAccessibleName(button);
  expect(nameBefore.length, `${label} non-empty accessible name`).toBeGreaterThan(0);

  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', expectedPressedAfter);
  if (expectedPressedAfter === 'true') {
    await expect(button).toHaveClass(/\bbtn-primary\b/);
  } else {
    await expect(button).not.toHaveClass(/\bbtn-primary\b/);
  }

  const nameAfter = await getAccessibleName(button);
  expect(nameAfter, `${label} accessible name must remain stable across toggle`).toBe(nameBefore);
}

async function assertUniqueTargetExists(page: Page, expectedControlsId: string) {
  const count = await page.evaluate(
    (id) => document.querySelectorAll(`#${CSS.escape(id)}`).length,
    expectedControlsId,
  );
  expect(count, `unique DOM target #${expectedControlsId}`).toBe(1);
  await expect(page.locator(`#${expectedControlsId}`)).toBeVisible();
}

async function assertDisclosureToggle(
  page: Page,
  button: Locator,
  expectedControlsId: string,
  initiallyExpanded = false,
) {
  await assertMinTargetSize(button, `disclosure-${expectedControlsId}`);
  if (initiallyExpanded) {
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toHaveAttribute('aria-controls', expectedControlsId);
    await assertUniqueTargetExists(page, expectedControlsId);

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).not.toHaveAttribute('aria-controls', /.+/);
    await expect(page.locator(`#${expectedControlsId}`)).toHaveCount(0);

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toHaveAttribute('aria-controls', expectedControlsId);
    await assertUniqueTargetExists(page, expectedControlsId);
    return;
  }

  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).not.toHaveAttribute('aria-controls', /.+/);

  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(button).toHaveAttribute('aria-controls', expectedControlsId);
  await assertUniqueTargetExists(page, expectedControlsId);

  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).not.toHaveAttribute('aria-controls', /.+/);
  await expect(page.locator(`#${expectedControlsId}`)).toHaveCount(0);
}

test('WCAG 2.2 SC 4.1.2 & 2.5.8: Discover AI review disclosures, toggles, and >=24px compact buttons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/extraction');

  await page.getByRole('button', { name: /Load example text/i }).click();
  await page.getByRole('button', { name: /Analyze locally/i }).click();

  const aiReviewTab = page.getByTestId('discover-mode-ai-review-btn');
  await expect(aiReviewTab).toBeVisible({ timeout: 15000 });
  await aiReviewTab.click();

  // Disclosure 1: Connection settings in AiReviewPanel
  const manageConnectionsBtn = page.getByRole('button', {
    name: /Manage AI connections|Hide AI connections|AI bağlantılarını/i,
  });
  await assertDisclosureToggle(
    page,
    manageConnectionsBtn,
    'discover-ai-connection-settings-panel',
  );

  // Disclosure 2: Packet inspector in DiscoverAiReviewPacketControls
  const inspectPacketBtn = page.getByRole('button', {
    name: /Inspect.*packet|Hide.*packet|Paketi/i,
  });
  await assertDisclosureToggle(page, inspectPacketBtn, 'ai-review-packet-inspector');

  // Toggle group 1 & Target Size: Count presets (1, 5, 20, 100, 200, 500, all)
  const presets = ['1', '5', '20', '100', '200', '500', 'all'] as const;
  for (const preset of presets) {
    const btn = page.getByTestId(`ai-review-count-preset-${preset}`);
    await assertMinTargetSize(btn, `count-preset-${preset}`);
  }

  const preset1 = page.getByTestId('ai-review-count-preset-1');
  const preset5 = page.getByTestId('ai-review-count-preset-5');
  await assertStableToggleClick(preset5, 'count-preset-5', 'true');
  await expect(preset1).toHaveAttribute('aria-pressed', 'false');
  await expect(preset1).not.toHaveClass(/\bbtn-primary\b/);
  await assertStableToggleClick(preset1, 'count-preset-1', 'true');
  await expect(preset5).toHaveAttribute('aria-pressed', 'false');
  await assertStableToggleClick(preset5, 'count-preset-5-reselect', 'true');

  // Run local deterministic review to expose SharedReviewTargetTable and SharedReviewApplicationBar
  await page.getByTestId('run-local-ai-review-btn').click();
  const workbench = page.getByTestId('shared-terminology-review-workbench');
  await expect(workbench).toBeVisible();

  // Disclosure 3: Diff preview in SharedReviewApplicationBar
  const diffToggleBtn = page.getByTestId('shared-review-toggle-diff-btn');
  await assertDisclosureToggle(page, diffToggleBtn, 'shared-review-diff-preview');

  // Toggle group 2 & Target Size: Decision buttons (Accept, Edit, Reject, Defer) and Save/Cancel
  const firstRow = workbench.locator('[data-testid^="shared-review-target-row-"]').first();
  const acceptBtn = firstRow.locator('[data-testid^="shared-review-field-accept-"]').first();
  const editBtn = firstRow.locator('[data-testid^="shared-review-field-edit-"]').first();
  const rejectBtn = firstRow.locator('[data-testid^="shared-review-field-reject-"]').first();
  const deferBtn = firstRow.locator('[data-testid^="shared-review-field-defer-"]').first();

  await assertMinTargetSize(acceptBtn, 'field-accept');
  await assertMinTargetSize(editBtn, 'field-edit');
  await assertMinTargetSize(rejectBtn, 'field-reject');
  await assertMinTargetSize(deferBtn, 'field-defer');

  await assertStableToggleClick(rejectBtn, 'field-reject', 'true');
  await expect(acceptBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(acceptBtn).not.toHaveClass(/\bbtn-primary\b/);

  await assertStableToggleClick(deferBtn, 'field-defer', 'true');
  await expect(rejectBtn).toHaveAttribute('aria-pressed', 'false');

  await assertStableToggleClick(acceptBtn, 'field-accept', 'true');
  await expect(deferBtn).toHaveAttribute('aria-pressed', 'false');

  await editBtn.click();
  const saveBtn = firstRow.locator('[data-testid^="shared-review-field-edit-save-"]').first();
  const cancelBtn = firstRow.getByRole('button', { name: /^Cancel$|^İptal$/ }).first();
  await assertMinTargetSize(saveBtn, 'field-edit-save');
  await assertMinTargetSize(cancelBtn, 'field-edit-cancel');

  // Verify 24x24px actual hit areas hold at 1024px narrow desktop viewport (#66 parity)
  await page.setViewportSize({ width: 1024, height: 800 });
  for (const preset of ['1', '5', 'all'] as const) {
    await assertMinTargetSize(
      page.getByTestId(`ai-review-count-preset-${preset}`),
      `1024px-count-preset-${preset}`,
    );
  }
  await assertMinTargetSize(acceptBtn, '1024px-field-accept');
  await assertMinTargetSize(editBtn, '1024px-field-edit');
  await assertMinTargetSize(rejectBtn, '1024px-field-reject');
  await assertMinTargetSize(deferBtn, '1024px-field-defer');
  await assertMinTargetSize(saveBtn, '1024px-field-edit-save');
  await assertMinTargetSize(cancelBtn, '1024px-field-edit-cancel');
  await page.setViewportSize({ width: 1440, height: 900 });

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/discover-ai-review-sizing.png', fullPage: true });
  }
});

test('WCAG 2.2 SC 4.1.2: Phrasebank section toggle group and + Variant disclosure', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/phrasebank');

  await page.getByTestId('load-synthetic-sample-btn').click();
  await expect(page.getByTestId('phrase-list')).toBeVisible();

  const filterGroup = page.getByTestId('phrasebank-section-quick-filters');
  const filterButtons = filterGroup.locator('button');
  const allBtn = filterButtons.first();
  const secondSectionBtn = filterButtons.nth(1);

  await expect(allBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(allBtn).toHaveClass(/\bbtn-primary\b/);
  await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(secondSectionBtn).not.toHaveClass(/\bbtn-primary\b/);

  await assertStableToggleClick(secondSectionBtn, 'phrasebank-section-2', 'true');
  await expect(allBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(allBtn).not.toHaveClass(/\bbtn-primary\b/);

  await assertStableToggleClick(allBtn, 'phrasebank-section-all', 'true');
  await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'false');

  const firstCard = page.locator('[data-testid^="phrase-card-"]').first();
  const cardTestId = await firstCard.getAttribute('data-testid');
  expect(cardTestId).toBeTruthy();
  const phraseId = cardTestId!.replace('phrase-card-', '');
  const addVariantBtn = firstCard.getByRole('button', { name: '+ Variant' });

  await assertDisclosureToggle(
    page,
    addVariantBtn,
    `phrasebank-add-variant-form-${phraseId}`,
  );

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await addVariantBtn.click();
    await page.screenshot({ path: '/tmp/phrasebank-disclosure-toggle.png', fullPage: false });
  }
});

test('WCAG 2.2 SC 4.1.2: Library AI review toggle & SavedLexiconAiReviewPanel disclosures', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });

  // Seed one concept so SavedLexiconAiReviewPanel packet inspector is enabled
  const emptyCreateBtn = page.getByRole('button', {
    name: /Create first concept|İlk kavramı oluştur/i,
  });
  const newConceptBtn = page.getByRole('button', { name: /New concept|Yeni kavram/i });
  if (await emptyCreateBtn.isVisible().catch(() => false)) {
    await emptyCreateBtn.click();
  } else {
    await newConceptBtn.click();
  }
  await page
    .getByLabel(/Initial expression text|İlk ifade metni|Expression text|İfade metni/i)
    .fill('p53');
  await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
  await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
  await expect(
    page
      .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
      .getByText('p53', { exact: true })
      .first(),
  ).toBeVisible({ timeout: 10000 });

  const openAiBtn = page.getByTestId('lexicon-open-ai-review-btn');
  await expect(openAiBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(openAiBtn).not.toHaveClass(/\bbtn-primary\b/);

  await assertStableToggleClick(openAiBtn, 'lexicon-open-ai-review-btn', 'true');

  const manualExchangeBtn = page.getByRole('button', {
    name: /Manual Packet Exchange|Manuel Paket Dışa\/İçe Aktar/i,
  });
  await assertDisclosureToggle(page, manualExchangeBtn, 'saved-review-manual-exchange');

  const packetInspectorBtn = page.getByTestId('saved-review-toggle-packet-inspector-btn');
  await expect(packetInspectorBtn).toBeEnabled({ timeout: 10000 });
  await assertDisclosureToggle(page, packetInspectorBtn, 'saved-review-packet-inspector');
});

test('WCAG 2.2 SC 4.1.2: Academic Studio disclosures in ContextualLlmAdvisoryPanel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/writing-qa');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });

  await page.getByTestId('load-synthetic-single-btn').click();
  await page.getByTestId('run-qa-btn').click();
  await expect(page.getByTestId('qa-results-section')).toBeVisible();

  const localContextBtn = page.getByTestId('toggle-studio-local-context-btn');
  await assertDisclosureToggle(page, localContextBtn, 'studio-local-context-drawer', true);

  const advisoryBtn = page.getByTestId('toggle-studio-llm-advisory-btn');
  await assertDisclosureToggle(page, advisoryBtn, 'studio-llm-advisory-drawer');

  // Open advisory drawer to test nested connection settings disclosure
  await advisoryBtn.click();
  const studioConnectionsBtn = page.getByTestId('studio-manage-ai-connections-btn');
  await assertDisclosureToggle(
    page,
    studioConnectionsBtn,
    'studio-ai-connection-settings-panel',
  );

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await studioConnectionsBtn.click();
    await page.screenshot({ path: '/tmp/studio-disclosures.png', fullPage: false });
  }
});

test('WCAG 2.2 SC 4.1.2: Exchange staging AI & promotion disclosures', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/exchange');
  await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('import-mode-staging-collections-btn').click();
  await expect(page.getByTestId('staging-collections-workspace')).toBeVisible();

  await page.getByTestId('staging-create-collection-input').fill('A11y Staging Batch');
  await page.getByTestId('staging-create-collection-btn').click();
  await page.getByTestId('staging-load-g04-cases-btn').click();
  await page.getByTestId('staging-import-append-btn').click();
  await expect(page.getByTestId('staging-g05-workspace')).toBeVisible();

  await page.getByTestId('staging-ai-scope-select').selectOption('all-valid');

  const manualToggleBtn = page.getByTestId('staging-ai-manual-toggle-btn');
  await assertDisclosureToggle(page, manualToggleBtn, 'staging-ai-manual-exchange');

  const payloadToggleBtn = page.getByTestId('staging-ai-toggle-payload-btn');
  await assertDisclosureToggle(page, payloadToggleBtn, 'staging-ai-packet-inspector');

  const excludedToggleBtn = page.getByTestId('staging-promotion-toggle-excluded-btn');
  if (await excludedToggleBtn.isVisible().catch(() => false)) {
    await assertDisclosureToggle(page, excludedToggleBtn, 'staging-promotion-excluded-list');
  }
});
