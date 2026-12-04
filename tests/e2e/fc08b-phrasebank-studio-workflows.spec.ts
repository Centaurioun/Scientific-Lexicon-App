import { expect, test } from '@playwright/test';

test.describe('FC-B08B Phrasebank & Academic Studio Workflow Integration', () => {
  test('surfaces Phrasebank contextual retrieval with separated editorial rule scope, Academic Studio focused local terminology/phrasebank context, and bilingual alignment human review boundary with zero external network calls', async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    // 1. Phrasebank contextual search and rule scope disclosure
    await page.goto('/phrasebank');
    const seedSampleBtn = page.getByTestId('load-synthetic-sample-btn');
    await expect(seedSampleBtn).toBeVisible();
    await seedSampleBtn.click();
    const queryInput = page.getByTestId('phrase-search-input');
    await queryInput.fill('methods');
    const pbContextualPanel = page.getByTestId('phrasebank-contextual-retrieval-panel');
    await expect(pbContextualPanel).toBeVisible();
    await expect(page.getByTestId('phrasebank-contextual-coverage-note')).toContainText(
      /Declarative editorial rules are scoped by language/i,
    );

    // 2. Academic Studio focused local context & bilingual alignment review boundary
    await page.goto('/writing-qa');
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();
    await expect(page.getByTestId('studio-local-focused-context-panel')).toBeVisible();

    // Switch to Bilingual Pair mode and verify alignment human review boundary & STS controls
    await page.getByTestId('qa-mode-bilingual').click();
    const alignmentPanel = page.getByTestId('bilingual-alignment');
    await expect(alignmentPanel).toBeVisible();
    await expect(page.getByTestId('alignment-run-semantic-sts-btn')).toBeVisible();

    await page.getByTestId('alignment-source').fill('## Methods\n\nFlow cytometry quantified CD4+ T-cell subsets.');
    await page.getByTestId('alignment-target').fill('## Yöntemler\n\nAkış sitometrisi CD4+ T-hücre alt gruplarını ölçtü.');
    await alignmentPanel.getByRole('button', { name: 'Propose paragraph alignment' }).click();

    // Unreviewed heuristic proposals cannot be applied until explicitly reviewed
    const applyBtn = alignmentPanel.getByRole('button', {
      name: /Use reviewed pairs in bilingual QA/i,
    });
    await expect(applyBtn).toBeDisabled();

    // Confirm first pair and verify apply button enables
    await alignmentPanel.getByRole('button', { name: 'Review pair' }).first().click();
    await expect(applyBtn).toBeEnabled();

    expect(externalRequests).toEqual([]);
  });
});
