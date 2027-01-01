import { expect, test } from '@playwright/test';
import { PROCESSING_LIMITS_STORAGE_KEY } from '../../src/features/extraction/processing-limits-store';

test('processing preferences bound the unified run and rejected analyses expose no partial results', async ({ page }) => {
  await page.goto('/extraction');
    await page.getByTestId('toggle-advanced-settings-btn').click();
  await expect(page.getByRole('heading', { name: 'Processing limits' })).toBeVisible();
  await expect(page.getByLabel('Maximum candidate occurrences')).toHaveValue('5000');

  await page.getByLabel('Maximum candidate occurrences').fill('100');
  await page.getByRole('button', { name: 'Save processing limits' }).click();
  await expect(page.getByRole('status')).toContainText(/processing limits saved/i);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), PROCESSING_LIMITS_STORAGE_KEY);
  expect(saved.maxCandidateOccurrences).toBe(100);

  const source = page.getByLabel('Scientific source text');
  await source.fill('CD4+. '.repeat(100));
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('occurrence-total')).toHaveText('100');
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);
  await page.getByTestId('view-mode-raw-btn').click();
  await expect(page.getByTestId('candidate-row')).toHaveCount(100);

  await page.getByTestId('discover-toggle-source-setup').click();
  await source.fill('CD4+. '.repeat(101));
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText(/exceeded.*100.*distinct occurrence spans/i);
  await expect(page.getByTestId('review-group-card')).toHaveCount(0);
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByTestId('occurrence-total')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create concept' })).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('the default 5,000 occurrence ceiling renders a complete bounded synthetic run', async ({ page }) => {
  await page.goto('/extraction');
  const source = page.getByLabel('Scientific source text');
  await source.fill('CD4+. '.repeat(5_000));
  const startedAt = Date.now();
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('occurrence-total')).toHaveText('5000', { timeout: 60_000 });
  const analysisMs = Date.now() - startedAt;
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);
  await page.getByTestId('view-mode-raw-btn').click();
  const rowRenderStartedAt = Date.now();
  await expect(page.getByTestId('candidate-row')).toHaveCount(100, { timeout: 60_000 });
  const rowRenderMs = Date.now() - rowRenderStartedAt;
  await expect(page.getByTestId('candidate-pagination')).toContainText('Showing 1–100 of 5,000 (Page 1 of 50)');
  await page.getByTestId('candidate-pagination').getByRole('button', { name: 'Last' }).click();
  await expect(page.getByTestId('candidate-pagination')).toContainText('Showing 4,901–5,000 of 5,000 (Page 50 of 50)');
  await expect(page.getByTestId('candidate-pagination').getByText('Showing 4,901–5,000 of 5,000 (Page 50 of 50)')).toBeFocused();
  await expect(page.getByTestId('candidate-row').last()).toContainText('CD4+');
  console.info(`Synthetic 5,000-occurrence UI: analysis ${analysisMs} ms; first 100 paginated rows visible ${rowRenderMs} ms after count update`);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('the provisional 10,000 hard ceiling is configurable and renders without truncation', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/extraction');
    await page.getByTestId('toggle-advanced-settings-btn').click();
  await page.getByLabel('Maximum candidate occurrences').fill('10000');
  await page.getByRole('button', { name: 'Save processing limits' }).click();
  await expect(page.getByRole('status')).toContainText(/processing limits saved/i);
  await page.getByLabel('Scientific source text').fill('CD4+. '.repeat(10_000));
  const startedAt = Date.now();
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('occurrence-total')).toHaveText('10000', { timeout: 90_000 });
  const analysisMs = Date.now() - startedAt;
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);
  await page.getByTestId('view-mode-raw-btn').click();
  const rowRenderStartedAt = Date.now();
  await expect(page.getByTestId('candidate-row')).toHaveCount(100, { timeout: 90_000 });
  const rowRenderMs = Date.now() - rowRenderStartedAt;
  await expect(page.getByTestId('candidate-pagination')).toContainText('Showing 1–100 of 10,000 (Page 1 of 100)');
  await page.getByTestId('candidate-pagination').getByRole('button', { name: 'Last' }).click();
  await expect(page.getByTestId('candidate-pagination')).toContainText('Showing 9,901–10,000 of 10,000 (Page 100 of 100)');
  await expect(page.getByTestId('candidate-row').last()).toContainText('CD4+');
  console.info(`Synthetic 10,000-occurrence UI: analysis ${analysisMs} ms; first 100 paginated rows visible ${rowRenderMs} ms after count update`);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('cancellation during bounded analysis leaves no actionable partial run', async ({ page }) => {
  // Keep the real worker's result from winning the race with the browser click.
  // The cancellation must terminate that worker, even on a fast production build.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options?: StructuredSerializeOptions | Transferable[]) {
      if (message?.text?.startsWith('CD4+. CD4+.')) {
        performance.mark('bounded-analysis-started');
        this.addEventListener('message', event => event.stopImmediatePropagation(), { capture: true, once: true });
        const terminate = this.terminate.bind(this);
        this.terminate = () => {
          terminate();
          performance.mark('bounded-analysis-terminated');
        };
      }
      Reflect.apply(post, this, [message, options]);
    };
  });
  await page.goto('/extraction');
  await page.getByLabel('Scientific source text').fill('CD4+. '.repeat(30_000));
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.waitForFunction(() => performance.getEntriesByName('bounded-analysis-started').length > 0);
  await page.getByRole('button', { name: 'Cancel analysis' }).click();
  await expect(page.getByRole('status')).toContainText(/cancelled/i);
  expect(await page.evaluate(() => performance.getEntriesByName('bounded-analysis-terminated').length)).toBe(1);
  await expect(page.getByTestId('occurrence-total')).toHaveCount(0);
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create concept' })).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
  await page.getByLabel('Scientific source text').fill('CD4+.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('occurrence-total')).toHaveText('1');
});
