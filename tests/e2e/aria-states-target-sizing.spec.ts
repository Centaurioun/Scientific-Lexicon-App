import { expect, test, type Locator, type Page } from '@playwright/test';

const CAPTURE_SCREENSHOTS = process.env.CAPTURE_ARIA_SCREENSHOTS === '1';

interface MeasuredBox {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Measures actual rendered bounding boxes for a button group and asserts:
 * 1. Every target meets WCAG 2.5.8 minimum hit area (>= 24x24 CSS px).
 * 2. Zero bounding-box overlap between any pair of targets.
 * 3. Positive edge-to-edge spacing (>= minGapPx) between adjacent targets on the same row or stacked rows.
 */
async function measureAndAssertHitAreasAndSpacing(
  items: Array<{ label: string; locator: Locator }>,
  groupName: string,
  minGapPx = 3,
): Promise<{
  minWidth: number;
  minHeight: number;
  minHorizontalGap: number | null;
  minVerticalGap: number | null;
}> {
  const boxes: MeasuredBox[] = [];
  for (const item of items) {
    await expect(item.locator, `${groupName}: ${item.label} should be visible`).toBeVisible();
    const box = await item.locator.boundingBox();
    expect(box, `${groupName}: ${item.label} should have a bounding box`).not.toBeNull();
    expect(
      box!.width,
      `${groupName}: ${item.label} width (${box!.width.toFixed(1)}px) must be >= 24px`,
    ).toBeGreaterThanOrEqual(24);
    expect(
      box!.height,
      `${groupName}: ${item.label} height (${box!.height.toFixed(1)}px) must be >= 24px`,
    ).toBeGreaterThanOrEqual(24);
    boxes.push({
      label: item.label,
      x: box!.x,
      y: box!.y,
      width: box!.width,
      height: box!.height,
    });
  }

  let minHorizontalGap: number | null = null;
  let minVerticalGap: number | null = null;

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const horizGap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
      const vertGap = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));

      // Targets must never overlap
      expect(
        horizGap >= -0.5 || vertGap >= -0.5,
        `${groupName}: "${a.label}" and "${b.label}" must not overlap (dx=${horizGap.toFixed(1)}, dy=${vertGap.toFixed(1)})`,
      ).toBe(true);

      const sameRow = Math.abs(a.y - b.y) < Math.min(a.height, b.height) * 0.5;
      if (sameRow && horizGap >= 0) {
        if (minHorizontalGap === null || horizGap < minHorizontalGap) {
          minHorizontalGap = horizGap;
        }
      } else if (!sameRow && vertGap >= 0) {
        const horizOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0;
        if (horizOverlap && (minVerticalGap === null || vertGap < minVerticalGap)) {
          minVerticalGap = vertGap;
        }
      }
    }
  }

  if (minHorizontalGap !== null) {
    expect(
      minHorizontalGap,
      `${groupName}: horizontal spacing (${minHorizontalGap.toFixed(1)}px) must be >= ${minGapPx}px`,
    ).toBeGreaterThanOrEqual(minGapPx);
  }
  if (minVerticalGap !== null) {
    expect(
      minVerticalGap,
      `${groupName}: vertical spacing (${minVerticalGap.toFixed(1)}px) must be >= ${minGapPx}px`,
    ).toBeGreaterThanOrEqual(minGapPx);
  }

  const minWidth = Math.min(...boxes.map((b) => b.width));
  const minHeight = Math.min(...boxes.map((b) => b.height));
  if (CAPTURE_SCREENSHOTS) {
    console.log(
      `[A11Y-METRICS] ${groupName}: count=${boxes.length}, minW=${minWidth.toFixed(1)}px, minH=${minHeight.toFixed(1)}px, minHorizGap=${minHorizontalGap !== null ? `${minHorizontalGap.toFixed(1)}px` : 'n/a'}, minVertGap=${minVerticalGap !== null ? `${minVerticalGap.toFixed(1)}px` : 'n/a'}`,
    );
  }
  return { minWidth, minHeight, minHorizontalGap, minVerticalGap };
}

async function assertSingleTargetSize(locator: Locator, label: string) {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a bounding box`).not.toBeNull();
  expect(box!.width, `${label} width must be >= 24px`).toBeGreaterThanOrEqual(24);
  expect(box!.height, `${label} height must be >= 24px`).toBeGreaterThanOrEqual(24);
  if (CAPTURE_SCREENSHOTS) {
    console.log(`[A11Y-METRICS] ${label}: ${box!.width.toFixed(1)}x${box!.height.toFixed(1)}px`);
  }
  return box!;
}

async function seedCanonicalConcept(page: Page, term: string) {
  await page.goto('/library');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });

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
    .fill(term);
  await page.getByRole('button', { name: /Preview change|Değişikliği önizle/i }).click();
  await page.getByRole('button', { name: /Approve and save|Onayla ve kaydet/i }).click();
  await expect(
    page
      .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
      .getByText(term, { exact: true })
      .first(),
  ).toBeVisible({ timeout: 10000 });
}

test.describe('ARIA button states and WCAG 2.5.8 target sizing', () => {
  test('Discover AI review exposes aria-expanded, aria-pressed, and >=24x24px hit areas with spacing in EN (1280px) and TR (1024px)', async ({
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
    await assertSingleTargetSize(connBtn, 'Discover connection settings toggle');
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
    await assertSingleTargetSize(inspectBtn, 'Discover packet inspector toggle');
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(inspectBtn).not.toHaveAttribute('aria-controls');
    await inspectBtn.click();
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(inspectBtn).toHaveAttribute('aria-controls', 'discover-ai-review-packet-inspector');
    await expect(page.locator('#discover-ai-review-packet-inspector')).toBeVisible();
    await inspectBtn.click();
    await expect(inspectBtn).toHaveAttribute('aria-expanded', 'false');

    // 3. Count-preset buttons: aria-pressed, >=24x24px target size, and non-overlapping spacing
    const presetItems = ['1', '5', '20', '100', '200', '500', 'all'].map((preset) => ({
      label: `preset-${preset}`,
      locator: page.getByTestId(`ai-review-count-preset-${preset}`),
    }));
    const enPresetMetrics = await measureAndAssertHitAreasAndSpacing(
      presetItems,
      'Discover count presets (EN 1280px)',
    );
    expect(enPresetMetrics.minHorizontalGap).not.toBeNull();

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

    const decisionItems = [
      { label: 'Accept', locator: acceptBtn },
      { label: 'Edit', locator: editBtn },
      { label: 'Reject', locator: rejectBtn },
      { label: 'Defer', locator: deferBtn },
    ];
    await measureAndAssertHitAreasAndSpacing(
      decisionItems,
      'SharedReviewTargetTable decisions (EN 1280px)',
    );

    // Toggle Reject and verify aria-pressed updates
    await rejectBtn.click();
    await expect(rejectBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(acceptBtn).toHaveAttribute('aria-pressed', 'false');

    // Open inline edit and verify Save/Cancel >= 24x24px and spaced
    await editBtn.click();
    const saveBtn = firstRow.locator('[data-testid^="shared-review-field-edit-save-"]').first();
    const cancelBtn = firstRow.getByRole('button', { name: /^(Cancel|İptal)$/i }).first();
    await measureAndAssertHitAreasAndSpacing(
      [
        { label: 'Save', locator: saveBtn },
        { label: 'Cancel', locator: cancelBtn },
      ],
      'SharedReviewTargetTable inline edit (EN 1280px)',
    );

    // 5. Switch to 1024px narrow desktop + Turkish locale and re-measure target sizing & spacing
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');

    await measureAndAssertHitAreasAndSpacing(presetItems, 'Discover count presets (TR 1024px)');
    await measureAndAssertHitAreasAndSpacing(
      decisionItems,
      'SharedReviewTargetTable decisions (TR 1024px)',
    );
    await measureAndAssertHitAreasAndSpacing(
      [
        { label: 'Kaydet', locator: saveBtn },
        { label: 'İptal', locator: cancelBtn },
      ],
      'SharedReviewTargetTable inline edit (TR 1024px)',
    );

    if (CAPTURE_SCREENSHOTS) {
      await workbench.screenshot({ path: '/tmp/aria-shared-review-table-narrow-tr.png' });
    }

    await cancelBtn.click();
    await page.getByTestId('ui-locale-en').click();
    await page.setViewportSize({ width: 1280, height: 800 });

    // 6. Diff preview disclosure button in SharedReviewApplicationBar
    const diffBtn = page.getByTestId('shared-review-toggle-diff-btn');
    await assertSingleTargetSize(diffBtn, 'SharedReviewApplicationBar diff toggle');
    await expect(diffBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(diffBtn).not.toHaveAttribute('aria-controls');
    await diffBtn.click();
    await expect(diffBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(diffBtn).toHaveAttribute('aria-controls', 'shared-review-diff-preview');
    await expect(page.locator('#shared-review-diff-preview')).toBeVisible();
  });

  test('Phrasebank and Writing Studio expose ARIA states and >=24x24px spaced targets in EN (1280px) and TR (1024px)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Phrasebank: section quick-filters (EN 1280px & TR 1024px) and + Variant disclosure
    await page.goto('/phrasebank');
    const filterGroup = page.getByTestId('phrasebank-section-quick-filters');
    await expect(filterGroup).toBeVisible();
    const filterCount = await filterGroup.locator('button').count();
    expect(filterCount).toBeGreaterThanOrEqual(2);
    const filterItems = Array.from({ length: filterCount }, (_, idx) => ({
      label: `section-filter-${idx}`,
      locator: filterGroup.locator('button').nth(idx),
    }));
    await measureAndAssertHitAreasAndSpacing(
      filterItems,
      'Phrasebank section quick-filters (EN 1280px)',
    );

    const allSectionsBtn = filterGroup.locator('button').first();
    const secondSectionBtn = filterGroup.locator('button').nth(1);
    await expect(allSectionsBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'false');
    await secondSectionBtn.click();
    await expect(secondSectionBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(allSectionsBtn).toHaveAttribute('aria-pressed', 'false');
    await allSectionsBtn.click();

    // Verify Turkish wrapping and spacing at 1024px
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.getByTestId('ui-locale-tr').click();
    await measureAndAssertHitAreasAndSpacing(
      filterItems,
      'Phrasebank section quick-filters (TR 1024px)',
    );
    await page.getByTestId('ui-locale-en').click();
    await page.setViewportSize({ width: 1280, height: 800 });

    // Explicitly load synthetic EN/TR IMRaD sample so + Variant disclosure is always verified
    await page.getByTestId('load-synthetic-sample-btn').click();
    await expect(page.getByTestId('phrase-list')).toBeVisible();
    const addVariantBtn = page.getByRole('button', { name: '+ Variant' }).first();
    await assertSingleTargetSize(addVariantBtn, 'Phrasebank + Variant disclosure');
    await expect(addVariantBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(addVariantBtn).not.toHaveAttribute('aria-controls');
    await addVariantBtn.click();
    await expect(addVariantBtn).toHaveAttribute('aria-expanded', 'true');
    const controlsId = await addVariantBtn.getAttribute('aria-controls');
    expect(controlsId).toMatch(/^phrase-add-variant-form-/);
    await expect(page.locator(`#${controlsId}`)).toBeVisible();

    // 2. Writing Studio: local context, advisory drawer, and connection settings disclosures
    await page.goto('/writing-qa');
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('studio-local-focused-context-panel')).toBeVisible();

    const localCtxBtn = page.getByTestId('toggle-studio-local-context-btn');
    await assertSingleTargetSize(localCtxBtn, 'Writing Studio local context toggle');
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
    await assertSingleTargetSize(advisoryBtn, 'Writing Studio advisory drawer toggle');
    await expect(advisoryBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(advisoryBtn).not.toHaveAttribute('aria-controls');
    await advisoryBtn.click();
    await expect(advisoryBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(advisoryBtn).toHaveAttribute('aria-controls', 'studio-llm-advisory-drawer');
    await expect(page.locator('#studio-llm-advisory-drawer')).toBeVisible();

    const studioConnBtn = page.getByTestId('studio-manage-ai-connections-btn');
    await assertSingleTargetSize(studioConnBtn, 'Writing Studio AI connections toggle');
    await expect(studioConnBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(studioConnBtn).not.toHaveAttribute('aria-controls');
    await studioConnBtn.click();
    await expect(studioConnBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(studioConnBtn).toHaveAttribute('aria-controls', 'studio-ai-connection-settings');
    await expect(page.locator('#studio-ai-connection-settings')).toBeVisible();
  });

  test('Library and Staging & Exchange expose ARIA states and >=24x24px targets', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Library: seed a concept so Saved Lexicon AI Review disclosures are active
    await seedCanonicalConcept(page, 'Clinical attachment loss');
    const openAiReviewBtn = page.getByTestId('lexicon-open-ai-review-btn');
    await assertSingleTargetSize(openAiReviewBtn, 'Library Review with AI toggle');
    await expect(openAiReviewBtn).toHaveAttribute('aria-pressed', 'false');
    await openAiReviewBtn.click();
    await expect(openAiReviewBtn).toHaveAttribute('aria-pressed', 'true');

    const manualExchangeBtn = page.getByRole('button', { name: /Manual Packet Exchange/i });
    await assertSingleTargetSize(manualExchangeBtn, 'Saved Lexicon Manual Packet Exchange toggle');
    await expect(manualExchangeBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(manualExchangeBtn).not.toHaveAttribute('aria-controls');
    await manualExchangeBtn.click();
    await expect(manualExchangeBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(manualExchangeBtn).toHaveAttribute('aria-controls', 'saved-review-manual-exchange');
    await expect(page.locator('#saved-review-manual-exchange')).toBeVisible();

    const savedPacketBtn = page.getByTestId('saved-review-toggle-packet-inspector-btn');
    await expect(savedPacketBtn).toBeEnabled({ timeout: 10000 });
    await assertSingleTargetSize(savedPacketBtn, 'Saved Lexicon packet inspector toggle');
    await expect(savedPacketBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(savedPacketBtn).not.toHaveAttribute('aria-controls');
    await savedPacketBtn.click();
    await expect(savedPacketBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(savedPacketBtn).toHaveAttribute('aria-controls', 'saved-review-packet-inspector');
    await expect(page.locator('#saved-review-packet-inspector')).toBeVisible();

    // 2. Staging & Exchange: packet inspector and manual packet exchange disclosures
    await page.goto('/exchange');
    await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collections-workspace')).toBeVisible();
    await page.getByTestId('staging-create-collection-input').fill('A11Y-07 Staging Check');
    await page.getByTestId('staging-create-collection-btn').click();
    await expect(page.getByTestId('staging-intake-panel')).toBeVisible();
    await page.getByTestId('staging-load-g04-cases-btn').click();
    await page.getByTestId('staging-import-append-btn').click();
    await expect(page.getByTestId('staging-g05-workspace')).toBeVisible();

    const stagingPayloadBtn = page.getByTestId('staging-ai-toggle-payload-btn');
    await assertSingleTargetSize(stagingPayloadBtn, 'Staging packet inspector toggle');
    await expect(stagingPayloadBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(stagingPayloadBtn).not.toHaveAttribute('aria-controls');
    await stagingPayloadBtn.click();
    await expect(stagingPayloadBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(stagingPayloadBtn).toHaveAttribute('aria-controls', 'staging-ai-packet-inspector');
    await expect(page.locator('#staging-ai-packet-inspector')).toBeVisible();

    const stagingManualBtn = page.getByTestId('staging-ai-manual-toggle-btn');
    await assertSingleTargetSize(stagingManualBtn, 'Staging manual exchange toggle');
    await expect(stagingManualBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(stagingManualBtn).not.toHaveAttribute('aria-controls');
    await stagingManualBtn.click();
    await expect(stagingManualBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(stagingManualBtn).toHaveAttribute('aria-controls', 'staging-ai-manual-exchange');
    await expect(page.locator('#staging-ai-manual-exchange')).toBeVisible();
  });
});
