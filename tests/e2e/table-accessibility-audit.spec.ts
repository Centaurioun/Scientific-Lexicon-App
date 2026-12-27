import { expect, test } from '@playwright/test';
import { auditRenderedTables } from './table-accessibility-audit';

test.describe('WCAG 2.2 SC 1.3.1 — Rendered table captions, header scope, and semantics DOM audit', () => {
  test('audits rendered tables across /library, /extraction, /enrichment, and /exchange', async ({ page }) => {
    test.setTimeout(60_000);

    // 1. /library — create a concept so ConceptRegister and ExpressionList tables render
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('TNF-α');
    await page.getByLabel('Language', { exact: true }).selectOption('en');
    await page.getByLabel('Role', { exact: true }).selectOption('preferred');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    await auditRenderedTables(page, '/library (register EN)');
    await page.getByTestId('lexicon-detailed-view').click();
    await expect(page.getByTestId('concept-card')).toHaveCount(1);
    await auditRenderedTables(page, '/library (detailed concept table EN)');

    // 2. /extraction — analyze sample text and expand a review group to render ReviewGroupCard table
    await page.goto('/extraction');
    await page
      .getByLabel('Scientific source text')
      .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();
    await expect(page.getByTestId('review-group-card').first()).toBeVisible();
    await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
    await expect(page.locator('table').first()).toBeVisible();
    await auditRenderedTables(page, '/extraction (candidates EN)');

    // 3. /enrichment — target selection table renders with the saved concept
    await page.goto('/enrichment');
    await expect(page.locator('table').first()).toBeVisible();
    await auditRenderedTables(page, '/enrichment (targets EN)');

    // 4. /exchange — Quality Inspector coverage table (no .table-wrap wrapper)
    await page.goto('/exchange');
    await page.getByTestId('data-task-quality').click();
    await page.getByTestId('quality-tab-coverage').click();
    await expect(page.getByTestId('quality-table-coverage')).toBeVisible();
    await auditRenderedTables(page, '/exchange (quality coverage EN)');
  });

  test('audits rendered tables across /phrasebank, /turkish, and /writing-qa in EN and TR', async ({ page }) => {
    test.setTimeout(60_000);

    // 5. /phrasebank — load synthetic sample & open editorial rules tab
    await page.goto('/phrasebank');
    await page.getByTestId('load-synthetic-sample-btn').click();
    await expect(page.getByTestId('phrasebank-revision')).toContainText('Rev 1');
    await page.getByTestId('tab-editorial').click();
    await expect(page.locator('table').first()).toBeVisible();
    await auditRenderedTables(page, '/phrasebank (editorial rules EN)');

    // 6. /turkish — run analysis and audit multiple tabs with distinct captions in EN and TR
    await page.goto('/turkish');
    await page.getByTestId('tr-text-input').fill('Sentetik iskele matrisi ve CD4+ yanıt profili tekrar incelendi.');
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();
    const trAllEn = await auditRenderedTables(page, '/turkish (all EN)');
    await page.getByTestId('tr-tab-unknown').click();
    const trUnknownEn = await auditRenderedTables(page, '/turkish (unknown EN)');
    expect(trUnknownEn.captions[0]).not.toBe(trAllEn.captions[0]);
    await page.getByTestId('tr-tab-coverage').click();
    const trCoverageEn = await auditRenderedTables(page, '/turkish (coverage EN)');
    expect(trCoverageEn.captions[0]).not.toBe(trUnknownEn.captions[0]);

    // Switch UI locale to TR and verify Turkish localized caption
    await page.getByTestId('ui-locale-tr').click();
    const trCoverageTr = await auditRenderedTables(page, '/turkish (coverage TR)');
    expect(trCoverageTr.captions[0]).not.toBe(trCoverageEn.captions[0]);

    // Switch back to EN for /writing-qa
    await page.getByTestId('ui-locale-en').click();

    // 7. /writing-qa — run synthetic QA audit and inspect findings table, glossary, and coverage
    await page.goto('/writing-qa');
    await page.getByTestId('toggle-synthetic-termbase-btn').click();
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await page.getByTestId('qa-findings-table-toggle').click();
    await auditRenderedTables(page, '/writing-qa (findings EN)');
    await page.getByTestId('tab-qa-glossary').click();
    await auditRenderedTables(page, '/writing-qa (glossary EN)');
    await page.getByTestId('tab-qa-coverage').click();
    await auditRenderedTables(page, '/writing-qa (coverage EN)');
  });

  test('validates complex header associations (colgroup, rowgroup, id/headers) and flags broken semantics', async ({ page }) => {
    await page.setContent(`
      <table class="data-table" data-testid="complex-valid">
        <caption class="sr-only">Complex grouped terminology metrics</caption>
        <colgroup><col /><col span="2" /></colgroup>
        <thead>
          <tr>
            <th id="h-group" rowspan="2" scope="col">Group</th>
            <th id="h-metrics" colspan="2" scope="colgroup">Metrics</th>
          </tr>
          <tr>
            <th id="h-prec" headers="h-metrics">Precision</th>
            <th id="h-rec" headers="h-metrics">Recall</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th id="r-bio" rowspan="2" scope="rowgroup">Biology</th>
            <td headers="r-bio h-metrics h-prec">0.94</td>
            <td headers="r-bio h-metrics h-rec">0.91</td>
          </tr>
        </tbody>
      </table>
    `);

    const summary = await auditRenderedTables(page, 'synthetic complex valid');
    expect(summary.auditedCount).toBe(1);
    expect(summary.entries[0].invalidThHeaders).toEqual([]);
    expect(summary.entries[0].brokenHeadersRefs).toEqual([]);

    await page.setContent(`
      <table role="presentation" data-testid="complex-broken">
        <thead>
          <tr>
            <th id="h-only">Unscoped</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td headers="missing-id">Value</td>
          </tr>
        </tbody>
      </table>
    `);

    await expect(auditRenderedTables(page, 'synthetic complex broken')).rejects.toThrow(
      /Table accessibility audit violations found/,
    );
  });
});
