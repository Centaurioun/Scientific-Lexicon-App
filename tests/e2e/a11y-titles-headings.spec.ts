import { expect, test, type Page } from '@playwright/test';
import {
  WORKSPACE_DESTINATIONS,
  translate,
} from '../../src/features/ui-locale/locale-catalog';

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

interface HeadingSnapshot {
  readonly level: number;
  readonly text: string;
}

async function getVisibleHeadings(page: Page): Promise<HeadingSnapshot[]> {
  return page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'),
    );
    const result: Array<{ level: number; text: string }> = [];
    for (const el of nodes) {
      if (el.closest('[hidden], [aria-hidden="true"]')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const level = Number.parseInt(el.tagName.slice(1), 10);
      result.push({
        level,
        text: (el.textContent ?? '').trim().replace(/\s+/g, ' '),
      });
    }
    return result;
  });
}

async function assertValidHeadingOutline(page: Page, contextLabel: string) {
  const headings = await getVisibleHeadings(page);
  const h1s = headings.filter((h) => h.level === 1);
  expect(
    h1s,
    `${contextLabel}: expected exactly one visible <h1>, found ${JSON.stringify(headings)}`,
  ).toHaveLength(1);
  expect(
    headings[0]?.level,
    `${contextLabel}: expected first visible heading to be <h1>, found ${JSON.stringify(headings)}`,
  ).toBe(1);

  for (let i = 1; i < headings.length; i += 1) {
    const prev = headings[i - 1];
    const curr = headings[i];
    expect(
      curr.level - prev.level,
      `${contextLabel}: heading skip from <h${prev.level}> ("${prev.text}") to <h${curr.level}> ("${curr.text}")`,
    ).toBeLessThanOrEqual(1);
  }
}

test.describe('Accessibility: locale-aware route titles and heading outlines', () => {
  test('all nine routes serve unique English <title> tags in SSR HTML', async ({
    request,
  }) => {
    test.setTimeout(90_000);
    const ssrTitles: string[] = [];

    for (const destination of WORKSPACE_DESTINATIONS) {
      const response = await request.get(destination.href);
      expect(response.ok(), `SSR GET ${destination.href} failed`).toBe(true);
      const html = await response.text();
      const match = html.match(/<title>([^<]+)<\/title>/i);
      expect(match, `Missing <title> on ${destination.href}`).not.toBeNull();
      const title = decodeHtmlEntities(match![1].trim());
      const expected = `${translate('en', destination.labelKey)} — TermForge`;
      expect(title, `Unexpected SSR title for ${destination.href}`).toBe(expected);
      ssrTitles.push(title);
    }

    expect(new Set(ssrTitles).size).toBe(WORKSPACE_DESTINATIONS.length);
  });

  test('all nine routes synchronize document.title across EN and TR locales with valid heading outlines', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const enTitles = new Set<string>();
    const trTitles = new Set<string>();

    for (const destination of WORKSPACE_DESTINATIONS) {
      const expectedEn = `${translate('en', destination.labelKey)} — TermForge`;
      const expectedTr = `${translate('tr', destination.labelKey)} — TermForge`;

      await page.goto(destination.href);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page).toHaveTitle(expectedEn);
      enTitles.add(await page.title());
      await assertValidHeadingOutline(page, `${destination.href} (en)`);

      await page.getByTestId('ui-locale-tr').click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
      await expect(page).toHaveTitle(expectedTr);
      trTitles.add(await page.title());
      await assertValidHeadingOutline(page, `${destination.href} (tr)`);

      // Reset to English for deterministic next-route assertion
      await page.getByTestId('ui-locale-en').click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page).toHaveTitle(expectedEn);
    }

    expect(enTitles.size).toBe(WORKSPACE_DESTINATIONS.length);
    expect(trTitles.size).toBe(WORKSPACE_DESTINATIONS.length);
  });

  test('navigating between workspaces and reloading while Turkish is active retains localized titles', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    await page.goto('/');
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page).toHaveTitle(`${translate('tr', 'nav.home')} — TermForge`);

    // Client-side navigation across all remaining 8 routes via workspace navigation rail
    const nav = page.getByTestId('workspace-navigation-rail');
    for (const destination of WORKSPACE_DESTINATIONS) {
      if (destination.href === '/') continue;
      const expectedTr = `${translate('tr', destination.labelKey)} — TermForge`;
      await nav.locator(`a[href="${destination.href}"]`).click();
      await page.waitForURL((url) => url.pathname === destination.href);
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
      await expect(page).toHaveTitle(expectedTr);
      // Allow any delayed Next.js metadata reconciliation to settle and verify title remains localized
      await page.waitForTimeout(150);
      await expect(page).toHaveTitle(expectedTr);
    }

    // Reload /settings while Turkish is active (directly guards against Next.js static metadata race)
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page).toHaveTitle(`${translate('tr', 'nav.settings')} — TermForge`);
    await page.waitForTimeout(150);
    await expect(page).toHaveTitle(`${translate('tr', 'nav.settings')} — TermForge`);

    // Navigate to /library and reload while Turkish is active
    await nav.locator('a[href="/library"]').click();
    await page.waitForURL((url) => url.pathname === '/library');
    await expect(page).toHaveTitle(`${translate('tr', 'nav.lexicon')} — TermForge`);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page).toHaveTitle(`${translate('tr', 'nav.lexicon')} — TermForge`);
  });

  test('empty states and interactive panels preserve unbroken heading order on desktop and mobile', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const viewports = [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'mobile', width: 390, height: 844 },
    ] as const;

    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      try {
        const page = await context.newPage();

        // /library empty state (h1 -> h2)
        await page.goto('/library');
        await expect(page.locator('.empty-state')).toBeVisible();
        await assertValidHeadingOutline(page, `/library empty (${vp.name})`);

        // /settings AI connection panel (h1 -> h2 -> h3)
        await page.goto('/settings');
        await page.getByTestId('settings-section-ai-connection-settings').click();
        await expect(page.getByTestId('ai-connection-settings-panel')).toBeVisible();
        await assertValidHeadingOutline(page, `/settings ai-connection (${vp.name})`);

        // /phrasebank empty state (h1 -> h2)
        await page.goto('/phrasebank');
        await expect(page.getByTestId('phrasebank-empty-state')).toBeVisible();
        await assertValidHeadingOutline(page, `/phrasebank empty (${vp.name})`);

        // /extraction initial view and inspector after running discovery (h1 -> h2)
        await page.goto('/extraction');
        await assertValidHeadingOutline(page, `/extraction initial (${vp.name})`);
        const loadExampleBtn = page.getByRole('button', { name: 'Load example text' });
        if (await loadExampleBtn.isVisible()) {
          await loadExampleBtn.click();
          const extractBtn = page.getByTestId('extract-btn');
          if (await extractBtn.isVisible()) {
            await extractBtn.click();
            await expect(page.getByTestId('discover-contextual-inspector')).toBeVisible({
              timeout: 15_000,
            });
            await assertValidHeadingOutline(page, `/extraction inspector (${vp.name})`);
          }
        }
      } finally {
        await context.close();
      }
    }
  });
});
