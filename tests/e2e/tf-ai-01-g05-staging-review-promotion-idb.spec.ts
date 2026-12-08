import { expect, test } from '@playwright/test';

async function seedCanonicalConcept(page: import('@playwright/test').Page, term: string) {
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

async function inspectReviewInboxIdb(page: import('@playwright/test').Page): Promise<{
  exists: boolean;
  receiptsCount: number;
  pendingCount: number;
}> {
  return page.evaluate(async () => {
    const dbName = 'termforge-review-inbox-v1';
    return new Promise((resolve) => {
      const req = indexedDB.open(dbName);
      req.onerror = () => resolve({ exists: false, receiptsCount: 0, pendingCount: 0 });
      req.onsuccess = () => {
        const db = req.result;
        const stores = Array.from(db.objectStoreNames);
        if (!stores.includes('receipts') || !stores.includes('pendingEvaluations')) {
          db.close();
          resolve({ exists: false, receiptsCount: 0, pendingCount: 0 });
          return;
        }
        const tx = db.transaction(['receipts', 'pendingEvaluations'], 'readonly');
        const rReq = tx.objectStore('receipts').getAll();
        const pReq = tx.objectStore('pendingEvaluations').getAll();
        tx.oncomplete = () => {
          db.close();
          resolve({
            exists: true,
            receiptsCount: (rReq.result ?? []).length,
            pendingCount: (pReq.result ?? []).length,
          });
        };
        tx.onerror = () => {
          db.close();
          resolve({ exists: true, receiptsCount: 0, pendingCount: 0 });
        };
      };
    });
  });
}

test.describe('TF-AI-01 G05 — Staging AI Review (RAM-Only), 5-Layer Inspector & Selective Canonical Promotion', () => {
  test('verifies RAM-only Staging AI Review, pre-consent packet inspection, manual response grounding, 5-layer selective decisions, selective canonical promotion, receipts across reload, and Inbox isolation', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const outboundAiRequests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      if (
        req.url().includes('/api/ai-review/') &&
        !req.url().endsWith('/api/ai-review/status')
      ) {
        outboundAiRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    // 1. Seed canonical concept so G04 reconciliation detects overlap/conflict vs new concepts
    await seedCanonicalConcept(page, 'Clinical attachment loss');

    // 2. Navigate to /exchange -> Staging Collections, AI Review & Promotion (G04/G05)
    await page.goto('/exchange');
    await expect(page.getByTestId('data-operations-panel')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-collections-workspace')).toBeVisible();

    // Opt into local collection persistence so promotion receipts survive reload
    await page.getByTestId('staging-mode-saved-btn').click();
    await expect(page.getByTestId('staging-mode-saved-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Create collection & load G04 Scientific Cases (16 rows)
    await page.getByTestId('staging-create-collection-input').fill('G05 E2E Promotion Batch');
    await page.getByTestId('staging-create-collection-btn').click();
    await expect(page.getByTestId('staging-intake-panel')).toBeVisible();
    await page.getByTestId('staging-load-g04-cases-btn').click();
    await page.getByTestId('staging-import-append-btn').click();
    await expect(page.getByTestId('staging-reconciliation-table')).toBeVisible();
    await expect(page.getByTestId('staging-g05-workspace')).toBeVisible();
    await expect(page.getByTestId('staging-ai-ram-badge')).toBeVisible();

    // 3. Pre-consent Exact Outbound Packet Inspector & Consent Auto-Invalidation
    await page.getByTestId('staging-ai-scope-select').selectOption('all-valid');
    await page.getByTestId('staging-ai-objective-select').selectOption('comprehensive');
    await page.getByTestId('staging-ai-toggle-payload-btn').click();
    const packetPreview = page.getByTestId('staging-ai-packet-json-preview');
    await expect(packetPreview).toBeVisible({ timeout: 10000 });
    const packetJsonText = await packetPreview.inputValue();
    const parsedPacket = JSON.parse(packetJsonText) as {
      packetDigest: string;
      candidateGroups: Array<{
        groupKey: string;
        displaySurface: string;
      }>;
    };
    expect(parsedPacket.candidateGroups.length).toBeGreaterThanOrEqual(5);

    const consentCheckbox = page.getByTestId('staging-ai-consent-checkbox');
    await expect(consentCheckbox).toBeEnabled({ timeout: 10000 });
    await consentCheckbox.check();
    await expect(consentCheckbox).toBeChecked();

    // Mutate instruction -> consent MUST auto-invalidate immediately
    await page
      .getByTestId('staging-ai-instruction-input')
      .fill('Check periodontal terminology and avoid protected notation mutation.');
    await expect(consentCheckbox).not.toBeChecked();

    // Re-read packet JSON after instruction change because packetDigest tracks instruction changes
    const updatedPacketJson = JSON.parse(await packetPreview.inputValue()) as {
      packetDigest: string;
      candidateGroups: Array<{
        groupKey: string;
        displaySurface: string;
      }>;
    };

    // 4. Local Deterministic Check -> 0 outbound AI requests & ReviewInboxStore untouched
    await page.getByTestId('staging-ai-local-check-btn').click();
    await expect(page.getByTestId('staging-ai-notice')).toBeVisible({ timeout: 10000 });
    expect(outboundAiRequests).toEqual([]);

    // 5. Manual Offline Packet Import targeting Case F ('Supracrestal tissue attachment') into RAM Layer 4
    await page.getByTestId('staging-ai-manual-toggle-btn').click();
    await expect(page.getByTestId('staging-ai-manual-exchange')).toBeVisible();
    const caseFGroup = updatedPacketJson.candidateGroups.find((g) =>
      g.displaySurface.includes('Supracrestal tissue attachment'),
    );
    expect(caseFGroup).toBeDefined();

    const manualResponsePayload = {
      schemaVersion: 'discover-ai-review.v1',
      packetDigest: updatedPacketJson.packetDigest,
      providerId: 'manual-packet',
      modelId: 'manual-packet',
      generatedAtIso: '2026-12-08T15:00:00.000Z',
      groupRecommendations: [
        {
          groupKey: caseFGroup!.groupKey,
          recommendedAction: 'approve-create-concept',
          suitabilityClassification: 'suitable',
          rationale: 'Grounded new periodontology concept from manual packet.',
          suggestedTrExpression: 'Suprakrestal doku ataşmanı (AI önerisi)',
          suggestedAbbreviation: 'STA-AI',
          suggestedSubjectField: 'Periodontoloji',
          suggestedDefinition: 'AI önerilen tanım metni.',
        },
      ],
      missingTerms: [],
      relationProposals: [],
    };

    await page
      .getByTestId('staging-ai-manual-response-input')
      .fill(JSON.stringify(manualResponsePayload, null, 2));
    await page.getByTestId('staging-ai-manual-import-btn').click();
    await expect(page.getByTestId('staging-ai-notice')).toContainText('1');

    // Confirm termforge-review-inbox-v1 STILL has 0 persisted rows after RAM staging AI review
    const inboxCheck = await inspectReviewInboxIdb(page);
    expect(inboxCheck.receiptsCount).toBe(0);
    expect(inboxCheck.pendingCount).toBe(0);

    // 6. Inspect Row #6 (Case F) across all 5 Layers & exercise selective AI field decisions
    await page.getByTestId('staging-inspect-row-6').click();
    await expect(page.getByTestId('staging-original-values-box')).toBeVisible();
    await expect(page.getByTestId('staging-working-values-editor')).toBeVisible();
    await expect(page.getByTestId('staging-canonical-matches-box')).toBeVisible();
    await expect(page.getByTestId('staging-layer4-ai-proposals')).toBeVisible();
    await expect(page.getByTestId('staging-layer5-final-values')).toBeVisible();

    // Edit AI Definition proposal, Reject AI Abbreviation proposal, Accept AI TR expression, set Suitability
    await page.getByTestId('staging-ai-suitability-select').selectOption('keep-for-lexicon');
    await page.getByTestId('staging-ai-field-accept-tr-expression').click();
    await page.getByTestId('staging-ai-field-reject-abbreviation').click();
    await page.getByTestId('staging-ai-field-edit-definition').click();
    await page
      .getByTestId('staging-ai-field-edit-input-definition')
      .fill('Human-edited supracrestal definition.');
    await page.getByTestId('staging-ai-field-edit-save-definition').click();

    // Layer 5 immediately reflects selective choices (accepted TR, rejected abbreviation excluded '—', edited definition)
    await expect(page.getByTestId('staging-layer5-tr')).toContainText(
      'Suprakrestal doku ataşmanı (AI önerisi)',
    );
    await expect(page.getByTestId('staging-layer5-abbr')).toHaveText('—');
    await expect(page.getByTestId('staging-layer5-def')).toHaveText(
      'Human-edited supracrestal definition.',
    );
    // Layer 1 immutable original value 'STA' remains preserved even after rejecting the abbreviation for promotion
    await expect(page.getByTestId('staging-original-values-box')).toContainText('STA');

    // Decide Row #6 (Case F) -> prepare-new-concept
    await page.getByTestId('staging-decision-kind-select').selectOption('prepare-new-concept');
    await page.getByTestId('staging-decision-note-input').fill('Approved new term Case F');
    await page.getByTestId('staging-save-decision-btn').click();

    // Also decide Row #3 (Case C 'Gingival crevicular fluid') -> prepare-new-concept, Row #1 (Case A) -> skip-duplicate
    await page.getByTestId('staging-inspect-row-3').click();
    await page.getByTestId('staging-decision-kind-select').selectOption('prepare-new-concept');
    await page.getByTestId('staging-decision-note-input').fill('Approved new term Case C');
    await page.getByTestId('staging-save-decision-btn').click();

    await page.getByTestId('staging-inspect-row-1').click();
    await page.getByTestId('staging-decision-kind-select').selectOption('skip-duplicate');
    await page.getByTestId('staging-decision-note-input').fill('Already in canonical Lexicon');
    await page.getByTestId('staging-save-decision-btn').click();

    // 7. Selective Canonical Promotion Panel: Diff Preview, Excluded Rows, Mandatory Backup Export & Approval
    const diffTable = page.getByTestId('staging-promotion-diff-table');
    await expect(diffTable).toBeVisible();
    await expect(diffTable).toContainText('Supracrestal tissue attachment');
    await expect(diffTable).toContainText('Gingival crevicular fluid');
    await expect(diffTable).toContainText('Human-edited supracrestal definition.');

    await page.getByTestId('staging-promotion-toggle-excluded-btn').click();
    await expect(page.getByTestId('staging-promotion-excluded-list')).toBeVisible();

    // Backup acknowledgment & promotion confirmation MUST remain disabled until a real backup artifact is exported
    await expect(page.getByTestId('staging-promotion-backup-checkbox')).toBeDisabled();
    await expect(page.getByTestId('staging-promotion-confirm-checkbox')).toBeDisabled();
    await expect(page.getByTestId('staging-promotion-execute-btn')).toBeDisabled();

    // Export actual pre-commit canonical backup artifact (.json) and verify offered status
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('staging-promotion-export-backup-btn').click();
    const backupDownload = await downloadPromise;
    expect(backupDownload.suggestedFilename()).toMatch(
      /^termforge-pre-promotion-backup-.*\.json$/,
    );
    await expect(page.getByTestId('staging-promotion-backup-status')).toContainText(
      backupDownload.suggestedFilename(),
    );

    await expect(page.getByTestId('staging-promotion-backup-checkbox')).toBeEnabled();
    await page.getByTestId('staging-promotion-backup-checkbox').check();
    await expect(page.getByTestId('staging-promotion-confirm-checkbox')).toBeEnabled();
    await page.getByTestId('staging-promotion-confirm-checkbox').check();
    await expect(page.getByTestId('staging-promotion-execute-btn')).toBeEnabled();
    await page.getByTestId('staging-promotion-execute-btn').click();

    await expect(page.getByTestId('staging-promotion-notice')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('staging-promotion-receipts-list')).toBeVisible();
    await expect(page.getByTestId('staging-row-promotion-badge-6')).toBeVisible();
    await expect(page.getByTestId('staging-row-promotion-badge-3')).toBeVisible();

    // 8. Reload /exchange -> persisted promotion receipt survives reload while RAM AI proposals stay empty
    await page.reload();
    await page.getByTestId('import-mode-staging-collections-btn').click();
    await expect(page.getByTestId('staging-promotion-receipts-list')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId('staging-row-promotion-badge-6')).toBeVisible();

    // Confirm Row #6 Layer 4 RAM proposals did NOT persist to disk
    await page.getByTestId('staging-inspect-row-6').click();
    await expect(page.getByTestId('staging-layer4-ai-proposals')).toContainText(/No AI run|Henüz AI çalışmadı/i);

    // 9. Verify newly promoted concepts are live in Canonical Lexicon & Global Search (Cmd/Ctrl+K)
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
    await expect(
      page
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('Supracrestal tissue attachment', { exact: false })
        .first(),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page
        .getByRole('region', { name: /Library records|Kütüphane kayıtları/i })
        .getByText('Gingival crevicular fluid', { exact: false })
        .first(),
    ).toBeVisible({ timeout: 10000 });

    await page.keyboard.press('Control+k');
    const searchInput = page.locator('[data-testid="global-search-input"]');
    if (await searchInput.isVisible().catch(() => false)) {
      await searchInput.fill('Supracrestal');
      await expect(page.getByText('Supracrestal tissue attachment').first()).toBeVisible({
        timeout: 10000,
      });
      await page.keyboard.press('Escape');
    }

    // Confirm termforge-review-inbox-v1 remained clean throughout
    const finalInboxCheck = await inspectReviewInboxIdb(page);
    expect(finalInboxCheck.receiptsCount).toBe(0);
    expect(finalInboxCheck.pendingCount).toBe(0);
    expect(outboundAiRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);

    await context.close();
  });
});
