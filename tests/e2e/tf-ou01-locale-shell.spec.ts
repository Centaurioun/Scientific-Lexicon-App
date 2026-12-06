import { expect, test } from '@playwright/test';

test.describe('TF-OU-01-B01 shared locale and task entry', () => {
  test('default EN, translated shell and Home, explicit preference persistence and invalid-value fallback', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('ui-locale-en')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: 'Manage terminology', exact: true })).toBeVisible();
    await expect(page.getByTestId('home-card-discover').getByRole('link')).toHaveCount(1);
    await page.getByTestId('ui-locale-tr').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    const nav = page.getByTestId('workspace-navigation-rail');
    await expect(nav.getByRole('link', { name: 'Terim Sözlüğü', exact: true })).toHaveAttribute('href', '/library');
    await expect(page.getByRole('heading', { name: 'Bilimsel terimleri bulun', exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('termforge.ui-locale.v1'))).toBe('tr');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await page.evaluate(() => localStorage.setItem('termforge.ui-locale.v1', 'unsupported'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('context help opens on hover, focus and click and dismisses with Escape', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByTestId('home-document-language-help');
    await trigger.hover();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(trigger).toHaveAccessibleDescription(/English, Turkish or mixed/);
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('heading', { level: 1 }).hover();
    await trigger.focus();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    // Hover-only help must not swallow the existing search dialog Escape handling.
    await page.getByRole('heading', { level: 1 }).hover();
    await trigger.hover();
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('global-search-dialog')).toBeVisible();
    await expect(page.getByTestId('global-search-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('global-search-dialog')).toBeHidden();
  });

  test('Home opens the requested manuscript or translation task without URL payload', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Compare translations', exact: true }).click();
    await expect(page).toHaveURL(/\/writing-qa$/);
    await expect(page.getByTestId('qa-mode-bilingual')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('alignment-source')).toBeVisible();
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('button', { name: 'Check manuscript', exact: true }).click();
    await expect(page).toHaveURL(/\/writing-qa$/);
    await expect(page.getByTestId('qa-mode-single')).toHaveAttribute('aria-selected', 'true');
    const draft = page.getByTestId('qa-single-textarea');
    await expect(draft).toBeVisible();
    await draft.fill('SYNTHETIC_B01_MANUSCRIPT_CD4+');
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.getByTestId('direct-navigation-confirmation')).toBeVisible();
    await page.getByTestId('direct-navigation-stay').click();
    await expect(page).toHaveURL(/\/writing-qa$/);
    await expect(draft).toHaveValue('SYNTHETIC_B01_MANUSCRIPT_CD4+');
  });

  test('locale change retains dirty Lexicon draft and the direct navigation guard', async ({ page }) => {
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    const draft = page.locator('#editor-text-input');
    await expect(draft).toHaveAccessibleName('Initial expression text');
    await draft.fill('SYNTHETIC_B01_CD4+');
    await page.getByTestId('ui-locale-tr').click();
    await expect(draft).toHaveAccessibleName('İlk ifade metni');
    await expect(draft).toHaveValue('SYNTHETIC_B01_CD4+');
    await page.getByTestId('workspace-navigation-rail').getByRole('link', { name: 'Terim Keşfi', exact: true }).click();
    await expect(page.getByTestId('direct-navigation-confirmation')).toBeVisible();
    await page.getByTestId('direct-navigation-stay').click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(draft).toHaveValue('SYNTHETIC_B01_CD4+');
    await page.getByTestId('ui-locale-en').click();
    await expect(draft).toHaveValue('SYNTHETIC_B01_CD4+');
  });

  test('locale change preserves a live Turkish analysis and does not initiate model or AI work', async ({ page }) => {
    const prohibited: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (/\/api\/(local-model\/(asset|manage|ort-runtime)|ai-review\/(gemini|chatgpt|claude)|embeddings\/|writing-qa\/advisory)/.test(url.pathname) ||
          (url.protocol === 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname))) prohibited.push(url.pathname);
    });
    await page.goto('/turkish');
    const text = page.getByTestId('tr-text-input');
    const synthetic = 'Sentetik iskele matrisi ve CD4+ yanıt profili tekrar incelendi.';
    await text.fill(synthetic);
    const mode = await page.locator('#tr-mode-select').inputValue();
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await page.getByTestId('ui-locale-tr').click();
    await expect(text).toHaveValue(synthetic);
    await expect(page.locator('#tr-mode-select')).toHaveValue(mode);
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    await page.getByTestId('ui-locale-en').click();
    await expect(text).toHaveValue(synthetic);
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    expect(prohibited).toEqual([]);
    expect(await page.evaluate(() => Object.values(localStorage).some(v => v.includes('Sentetik iskele matrisi')))).toBe(false);
  });

  test('narrow shell keeps language and task help accessible', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await page.getByTestId('ui-locale-tr').tap();
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
      const help = page.getByTestId('home-document-language-help');
      await help.tap();
      await expect(help).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    } finally { await context.close(); }
  });
});
