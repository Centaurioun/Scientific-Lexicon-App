import { expect, test } from '@playwright/test';

function parseRgb(color: string): [number, number, number] {
  const match = color.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
  if (!match) throw new Error(`Unable to parse RGB color: ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(colorA: string, colorB: string): number {
  const l1 = relativeLuminance(parseRgb(colorA));
  const l2 = relativeLuminance(parseRgb(colorB));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test.describe('Interactive control states and inline link accessibility', () => {
  test('verifies resting, hover, and focus-visible states for controls and non-prose links on Home and Global Search', async ({ page }) => {
    await page.goto('/');

    // 1. Resting & hover states for header controls and subtle button
    const searchTrigger = page.getByTestId('global-search-trigger');
    const searchRest = await searchTrigger.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, bg: s.backgroundColor };
    });
    expect(searchRest.border).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(searchRest.border, searchRest.bg)).toBeGreaterThanOrEqual(3);

    await searchTrigger.hover();
    await expect
      .poll(() => searchTrigger.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(34, 99, 76)');

    const helpTrigger = page.getByTestId('home-document-language-help');
    expect(await helpTrigger.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(107, 127, 115)');
    await helpTrigger.hover();
    await expect
      .poll(() => helpTrigger.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(34, 99, 76)');

    const localeControl = page.locator('.ui-locale-control');
    expect(await localeControl.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(107, 127, 115)');

    // 2. Structural cards preserve softer decorative --d-border
    const cardBorder = await page.getByTestId('home-card-discover').evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(cardBorder).toBe('rgb(210, 221, 212)');

    // 3. Non-prose links (a.btn-primary, a.btn-subtle, .brand-mark, .nav-link, .skip-to-main-link)
    //    must stay non-underlined in resting, hover, and keyboard focus-visible states
    const primaryLink = page.locator('a.btn-primary').first();
    const subtleLink = page.locator('a.btn-subtle').first();
    for (const [label, loc] of [
      ['a.btn-primary', primaryLink],
      ['a.btn-subtle', subtleLink],
      ['.brand-mark', page.locator('.brand-mark').first()],
      ['.nav-link', page.locator('.nav-link').first()],
    ] as const) {
      expect(await loc.evaluate((el) => getComputedStyle(el).textDecorationLine), `${label} resting`).toBe('none');
      await loc.hover();
      expect(await loc.evaluate((el) => getComputedStyle(el).textDecorationLine), `${label} hover`).toBe('none');
    }

    // Subtle button link darkens border on hover while keeping non-underlined text
    await subtleLink.hover();
    await expect
      .poll(() => subtleLink.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(34, 99, 76)');

    // Primary button link keeps white text and non-underlined text on hover and focus-visible
    await primaryLink.hover();
    await expect
      .poll(() => primaryLink.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(25, 77, 58)');
    const primaryHover = await primaryLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, td: s.textDecorationLine };
    });
    expect(primaryHover.color).toBe('rgb(255, 255, 255)');
    expect(primaryHover.td).toBe('none');

    // Keyboard focus-visible on skip-to-main-link and dark rail nav-link
    await page.keyboard.press('Tab');
    const skipStyle = await page.locator('.skip-to-main-link').evaluate((el) => {
      const s = getComputedStyle(el);
      return { td: s.textDecorationLine, color: s.color };
    });
    expect(skipStyle.td).toBe('none');

    await page.keyboard.press('Tab'); // .brand-mark inside .unified-rail
    const railFocus = await page.locator('.unified-rail .brand-mark').evaluate((el) => {
      const s = getComputedStyle(el);
      return { outlineColor: s.outlineColor, outlineWidth: s.outlineWidth, color: s.color, td: s.textDecorationLine };
    });
    expect(railFocus.outlineWidth).toBe('2px');
    expect(railFocus.outlineColor).toBe('rgb(199, 226, 206)');
    expect(railFocus.color).toBe('rgb(255, 255, 255)');
    expect(railFocus.td).toBe('none');

    // Focus-visible on a.btn-primary via keyboard Tab from its preceding element
    await primaryLink.evaluate((el) => (el as HTMLElement).focus({ focusVisible: true } as FocusOptions));
    const primaryFocus = await primaryLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, td: s.textDecorationLine, outlineColor: s.outlineColor, outlineWidth: s.outlineWidth };
    });
    expect(primaryFocus.color).toBe('rgb(255, 255, 255)');
    expect(primaryFocus.td).toBe('none');
    expect(primaryFocus.outlineWidth).toBe('2px');
    expect(primaryFocus.outlineColor).toBe('rgb(34, 99, 76)');

    // 4. Global Search modal controls: resting, hover, and clear action
    await searchTrigger.click();
    await expect(page.locator('.global-search-panel')).toBeVisible();
    expect(
      await page.locator('.global-search-panel').evaluate((el) => getComputedStyle(el).borderTopColor),
    ).toBe('rgb(107, 127, 115)');
    await page.locator('.global-search-input').fill('term');
    const clearBtn = page.locator('.global-search-icon-btn').first();
    await expect(clearBtn).toBeVisible();
    expect(await clearBtn.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(107, 127, 115)');
    await clearBtn.hover();
    await expect
      .poll(() => clearBtn.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(34, 99, 76)');
    await clearBtn.click();
    await expect(page.locator('.global-search-input')).toHaveValue('');
    await page.keyboard.press('Escape');
  });

  test('verifies inline prose link resting, hover, and keyboard focus-visible states in Phrasebank', async ({ page }) => {
    await page.goto('/phrasebank');

    // Verify .tabs container border meets >= 3:1
    const tabsBorder = await page.locator('.tabs').first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, bg: s.backgroundColor };
    });
    expect(tabsBorder.border).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(tabsBorder.border, tabsBorder.bg)).toBeGreaterThanOrEqual(3);

    // Open Portable / Backup tab containing inline /exchange prose link
    await page.getByRole('tab', { name: /Portable|Save|Backup|Taşınabilir/i }).click();
    const inlineLink = page.locator('main a[href="/exchange"]').first();
    await expect(inlineLink).toBeVisible();

    // Resting state: underlined, 1.5px thickness, --d-primary (#22634C)
    const rest = await inlineLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        td: s.textDecorationLine,
        thickness: s.textDecorationThickness,
        offset: s.textUnderlineOffset,
        color: s.color,
      };
    });
    expect(rest.td).toContain('underline');
    expect(rest.thickness).toBe('1.5px');
    expect(rest.color).toBe('rgb(34, 99, 76)');

    // Hover state: darkens to --accent-hover (#194d3a) and thickens underline to 2px
    await inlineLink.hover();
    const hover = await inlineLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return { td: s.textDecorationLine, thickness: s.textDecorationThickness, color: s.color };
    });
    expect(hover.td).toContain('underline');
    expect(hover.thickness).toBe('2px');
    expect(hover.color).toBe('rgb(25, 77, 58)');

    // Move mouse away, then focus via keyboard (Tab) to trigger :focus-visible
    await page.mouse.move(0, 0);
    await inlineLink.evaluate((el) => (el as HTMLElement).focus({ focusVisible: true } as FocusOptions));
    const focused = await inlineLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        td: s.textDecorationLine,
        thickness: s.textDecorationThickness,
        color: s.color,
        outlineWidth: s.outlineWidth,
        outlineColor: s.outlineColor,
      };
    });
    expect(focused.td).toContain('underline');
    expect(focused.thickness).toBe('2px');
    expect(focused.color).toBe('rgb(25, 77, 58)');
    expect(focused.outlineWidth).toBe('2px');
    expect(focused.outlineColor).toBe('rgb(34, 99, 76)');
  });

  test('verifies form controls, pressed category buttons, and task-anchor links across Settings, Enrichment, and Library', async ({ page }) => {
    // Settings: pressed category button border >= 3:1
    await page.goto('/settings');
    const pressedCat = page.locator('.settings-category-nav .btn[aria-pressed="true"]').first();
    const pressedStyle = await pressedCat.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, bg: s.backgroundColor };
    });
    expect(pressedStyle.border).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(pressedStyle.border, pressedStyle.bg)).toBeGreaterThanOrEqual(3);

    // Enrichment: .task-anchor-grid a resting & hover borders, non-underlined in all states
    await page.goto('/enrichment');
    const anchorLink = page.locator('.task-anchor-grid a').first();
    const anchorRest = await anchorLink.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, td: s.textDecorationLine };
    });
    expect(anchorRest.border).toBe('rgb(107, 127, 115)');
    expect(anchorRest.td).toBe('none');

    await anchorLink.hover();
    await expect
      .poll(() => anchorLink.evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe('rgb(34, 99, 76)');
    expect(await anchorLink.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');

    // Library: .input and .select resting & hover borders
    await page.goto('/library');
    const input = page.locator('.input:not(:disabled)').first();
    const select = page.locator('.select:not(:disabled)').first();
    for (const loc of [input, select]) {
      expect(await loc.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(107, 127, 115)');
      await loc.hover();
      await expect
        .poll(() => loc.evaluate((el) => getComputedStyle(el).borderTopColor))
        .toBe('rgb(34, 99, 76)');
    }

    // Exchange: a.btn-sm link stays non-underlined in resting and hover states
    await page.goto('/exchange');
    const exchangeBtnLink = page.locator('main a.btn').first();
    if ((await exchangeBtnLink.count()) > 0 && (await exchangeBtnLink.isVisible())) {
      expect(await exchangeBtnLink.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');
      await exchangeBtnLink.hover();
      expect(await exchangeBtnLink.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');
      await expect
        .poll(() => exchangeBtnLink.evaluate((el) => getComputedStyle(el).borderTopColor))
        .toBe('rgb(34, 99, 76)');
    }
  });
});
