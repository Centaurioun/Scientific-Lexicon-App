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

test.describe('Semantic control tokens and high-contrast theme mode', () => {
  test('default theme meets >= 3:1 control border contrast and preserves non-underlined button/nav links', async ({ page }) => {
    await page.goto('/');

    // Header interactive controls use --d-control-border (#6b7f73 = rgb(107, 127, 115))
    const searchBorder = await page.getByTestId('global-search-trigger').evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.borderTopColor, width: style.borderTopWidth, bg: style.backgroundColor };
    });
    expect(searchBorder.color).toBe('rgb(107, 127, 115)');
    expect(searchBorder.width).toBe('1px');
    expect(contrastRatio(searchBorder.color, searchBorder.bg)).toBeGreaterThanOrEqual(3);

    const localeBorder = await page.locator('.ui-locale-control').evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.borderTopColor, bg: style.backgroundColor };
    });
    expect(localeBorder.color).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(localeBorder.color, localeBorder.bg)).toBeGreaterThanOrEqual(3);

    const helpBorder = await page.getByTestId('home-document-language-help').evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.borderTopColor, bg: style.backgroundColor };
    });
    expect(helpBorder.color).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(helpBorder.color, helpBorder.bg)).toBeGreaterThanOrEqual(3);

    // Subtle button border on #edf1eb meets >= 3:1
    const subtleBtn = await page.locator('a.btn-subtle').first().evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        borderColor: style.borderTopColor,
        bg: style.backgroundColor,
        textDecorationLine: style.textDecorationLine,
      };
    });
    expect(subtleBtn.borderColor).toBe('rgb(107, 127, 115)');
    expect(contrastRatio(subtleBtn.borderColor, subtleBtn.bg)).toBeGreaterThanOrEqual(3);
    expect(subtleBtn.textDecorationLine).toBe('none');

    // Structural cards keep decorative --d-border (#D2DDD4 = rgb(210, 221, 212))
    const cardBorder = await page.getByTestId('home-card-discover').evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(cardBorder).toBe('rgb(210, 221, 212)');

    // Non-inline links remain non-underlined
    for (const selector of ['.brand-mark', '.nav-link', '.skip-to-main-link']) {
      const decoration = await page.locator(selector).first().evaluate((el) => getComputedStyle(el).textDecorationLine);
      expect(decoration, selector).toBe('none');
    }

    // Inline prose link in Phrasebank Portable tab is underlined by default
    await page.goto('/phrasebank');
    await page.getByRole('tab', { name: /Portable|Save|Backup|Taşınabilir/i }).click();
    const inlineLink = page.locator('a[href="/exchange"]').filter({ hasText: '/exchange' });
    await expect(inlineLink).toBeVisible();
    const inlineStyle = await inlineLink.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        textDecorationLine: style.textDecorationLine,
        textDecorationThickness: style.textDecorationThickness,
      };
    });
    expect(inlineStyle.textDecorationLine).toContain('underline');
    expect(inlineStyle.textDecorationThickness).toBe('1.5px');

    // Task anchor grid links on Enrichment remain non-underlined and use --d-control-border
    await page.goto('/enrichment');
    const anchorCardStyle = await page.locator('.task-anchor-grid a').first().evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        textDecorationLine: style.textDecorationLine,
        borderColor: style.borderTopColor,
      };
    });
    expect(anchorCardStyle.textDecorationLine).toBe('none');
    expect(anchorCardStyle.borderColor).toBe('rgb(107, 127, 115)');
  });

  test('Settings contrast toggle activates high-contrast mode (>= 7:1), updates focus outline, supports system reset, and persists cleanly without hydration errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/settings');
    await expect(page.getByTestId('settings-contrast-system')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('settings-contrast-default')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('settings-contrast-high')).toHaveAttribute('aria-pressed', 'false');

    // Verify CSP-compatible external init script is present (no inline contrast script)
    const scriptCheck = await page.evaluate(() => {
      const external = document.querySelector('script[src="/ui-contrast-init.js"]') !== null;
      const inlineContrast = Array.from(document.querySelectorAll('script:not([src])')).some((s) =>
        (s.textContent ?? '').includes('termforge.ui-contrast.v1'),
      );
      return { external, inlineContrast };
    });
    expect(scriptCheck.external).toBe(true);
    expect(scriptCheck.inlineContrast).toBe(false);

    // Activate high-contrast mode
    await page.getByTestId('settings-contrast-high').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await expect(page.getByTestId('settings-contrast-high')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('settings-contrast-system')).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('termforge.ui-contrast.v1'))).toBe('high');

    // Verify control border upgrades to #3d5046 (rgb(61, 80, 70)) and 1.5px token width (>= 7:1 contrast)
    await expect
      .poll(() =>
        page.getByTestId('global-search-trigger').evaluate((el) => getComputedStyle(el).borderTopColor),
      )
      .toBe('rgb(61, 80, 70)');
    const highContrastSearch = await page.getByTestId('global-search-trigger').evaluate((el) => {
      const style = getComputedStyle(el);
      const tokenWidth = getComputedStyle(document.documentElement).getPropertyValue('--d-control-border-width').trim();
      return { color: style.borderTopColor, tokenWidth, bg: style.backgroundColor };
    });
    expect(highContrastSearch.color).toBe('rgb(61, 80, 70)');
    expect(highContrastSearch.tokenWidth).toBe('1.5px');
    expect(contrastRatio(highContrastSearch.color, highContrastSearch.bg)).toBeGreaterThanOrEqual(7);

    // Verify focus-visible outline in high-contrast mode is 3px #1E382F (rgb(30, 56, 47))
    await page.getByTestId('settings-contrast-default').focus();
    await page.keyboard.press('Tab');
    const focusStyle = await page.getByTestId('settings-contrast-high').evaluate((el) => {
      const style = getComputedStyle(el);
      return { width: style.outlineWidth, color: style.outlineColor };
    });
    expect(focusStyle.width).toBe('3px');
    expect(focusStyle.color).toBe('rgb(30, 56, 47)');
    expect(contrastRatio(focusStyle.color, 'rgb(255, 255, 255)')).toBeGreaterThanOrEqual(12);

    // Reload and confirm persistence with zero hydration errors
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await expect(page.getByTestId('settings-contrast-high')).toHaveAttribute('aria-pressed', 'true');

    // Verify Turkish localization of all three contrast buttons
    await page.getByTestId('settings-locale-tr').click();
    await expect(page.getByTestId('settings-contrast-system')).toHaveText('Sistem (otomatik)');
    await expect(page.getByTestId('settings-contrast-high')).toHaveText('Yüksek kontrast');
    await expect(page.getByTestId('settings-contrast-default')).toHaveText('Varsayılan kontrast');

    // Switch back to explicit default contrast
    await page.getByTestId('settings-contrast-default').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'default');
    expect(await page.evaluate(() => localStorage.getItem('termforge.ui-contrast.v1'))).toBe('default');

    // Reset back to System (automatic) clears localStorage and data-contrast
    await page.getByTestId('settings-contrast-system').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-contrast');
    await expect(page.getByTestId('settings-contrast-system')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('termforge.ui-contrast.v1'))).toBeNull();

    // Corrupted localStorage value falls back cleanly to system mode on reload
    await page.evaluate(() => localStorage.setItem('termforge.ui-contrast.v1', 'invalid-mode'));
    await page.reload();
    await expect(page.locator('html')).not.toHaveAttribute('data-contrast');
    await expect(page.getByTestId('settings-contrast-system')).toHaveAttribute('aria-pressed', 'true');

    expect(consoleErrors).toEqual([]);
  });

  test('OS prefers-contrast: more activates automatically, allows default override, and resets back to system', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.goto('/settings');

    // Without explicit localStorage override, OS preference activates high-contrast tokens
    await expect(page.getByTestId('settings-contrast-system')).toHaveAttribute('aria-pressed', 'true');
    const border = await page.getByTestId('global-search-trigger').evaluate((el) => {
      const style = getComputedStyle(el);
      const tokenWidth = getComputedStyle(document.documentElement).getPropertyValue('--d-control-border-width').trim();
      return { color: style.borderTopColor, tokenWidth, bg: style.backgroundColor };
    });
    expect(border.color).toBe('rgb(61, 80, 70)');
    expect(border.tokenWidth).toBe('1.5px');
    expect(contrastRatio(border.color, border.bg)).toBeGreaterThanOrEqual(7);

    // Explicit default override suppresses OS prefers-contrast: more and persists across reload
    await page.getByTestId('settings-contrast-default').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'default');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'default');
    await expect
      .poll(() =>
        page.getByTestId('global-search-trigger').evaluate((el) => getComputedStyle(el).borderTopColor),
      )
      .toBe('rgb(107, 127, 115)');

    // Clicking System (automatic) resets the override so OS prefers-contrast: more immediately re-engages
    await page.getByTestId('settings-contrast-system').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-contrast');
    await expect
      .poll(() =>
        page.getByTestId('global-search-trigger').evaluate((el) => getComputedStyle(el).borderTopColor),
      )
      .toBe('rgb(61, 80, 70)');
  });

  test('forced-colors: active preserves visible borders, active state, and focus outline without opting out', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/settings');

    const activeForcedColors = await page.evaluate(() => window.matchMedia('(forced-colors: active)').matches);
    expect(activeForcedColors).toBe(true);

    // Active navigation / primary button preserves a 2px border in forced-colors mode
    const primaryBtnBorder = await page.getByTestId('settings-contrast-system').evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        borderTopWidth: style.borderTopWidth,
        borderTopStyle: style.borderTopStyle,
        forcedColorAdjust: style.forcedColorAdjust,
      };
    });
    expect(primaryBtnBorder.borderTopWidth).toBe('2px');
    expect(primaryBtnBorder.borderTopStyle).toBe('solid');
    expect(primaryBtnBorder.forcedColorAdjust).not.toBe('none');

    // Focus outline remains visible under forced-colors
    await page.getByTestId('settings-contrast-default').focus();
    await page.keyboard.press('Tab');
    const focusOutline = await page.getByTestId('settings-contrast-high').evaluate((el) => {
      const style = getComputedStyle(el);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(Number.parseFloat(focusOutline.width)).toBeGreaterThanOrEqual(2);
    expect(focusOutline.style).toBe('solid');
  });
});
