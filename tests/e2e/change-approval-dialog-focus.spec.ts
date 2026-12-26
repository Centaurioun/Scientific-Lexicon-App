import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

let bundledHarness: string | null = null;

async function getDialogHarnessBundle(): Promise<string> {
  if (bundledHarness) return bundledHarness;
  const root = process.cwd();
  const entry = `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
    import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';

    const SAMPLE_PROPOSAL = {
      digest: 'sha256-test-digest-0001',
      preview: ['Create concept "myocardial infarction"'],
      payload: {
        batchId: 'batch-focus-test-001',
        baseLibraryRevision: 0,
        ops: [{ kind: 'createConcept', conceptId: 'c1', canonicalLabel: 'myocardial infarction' }],
      },
    };

    function Harness() {
      const [mode, setMode] = useState('closed');
      const [showDetachingTrigger, setShowDetachingTrigger] = useState(true);
      const isOpen = mode !== 'closed';
      return (
        <UiLocaleProvider>
          <main id="main-workspace" data-testid="background-main">
            <button type="button" data-testid="open-normal" onClick={() => setMode('normal')}>
              Open normal
            </button>
            <button type="button" data-testid="open-partial" onClick={() => setMode('partial')}>
              Open partial coverage
            </button>
            <button type="button" data-testid="open-busy" onClick={() => setMode('busy')}>
              Open busy
            </button>
            {showDetachingTrigger && (
              <button
                type="button"
                data-testid="open-detaching"
                onClick={() => {
                  setMode('detaching');
                  setShowDetachingTrigger(false);
                }}
              >
                Open detaching
              </button>
            )}
          </main>
          <ChangeApprovalDialog
            proposal={isOpen ? SAMPLE_PROPOSAL : null}
            busy={mode === 'busy'}
            partialCoverageWarning={
              mode === 'partial' ? 'Only 1 of 2 packets were reviewed.' : null
            }
            onApprove={() => setMode('closed')}
            onCancel={() => setMode('closed')}
          />
        </UiLocaleProvider>
      );
    }

    const container = document.getElementById('root');
    if (container) {
      createRoot(container).render(<Harness />);
    }
  `;

  const result = await build({
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
      },
    },
    plugins: [
      {
        name: 'virtual-dialog-harness',
        resolveId(id) {
          if (id === 'virtual:dialog-harness') return '\0virtual:dialog-harness.tsx';
          return null;
        },
        load(id) {
          if (id === '\0virtual:dialog-harness.tsx') return entry;
          return null;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: 'virtual:dialog-harness',
        output: {
          format: 'iife',
          inlineDynamicImports: true,
        },
      },
    },
  });

  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) {
    throw new Error('Expected RollupOutput from Vite build');
  }
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') {
    throw new Error('Expected bundled JS chunk');
  }
  bundledHarness = chunk.code;
  return bundledHarness;
}

test.describe('ChangeApprovalDialog initial focus, inert background, and focus restoration (WCAG 2.2 SC 2.4.3)', () => {
  test('prefers least-destructive initial focus (Cancel), marks background inert, falls back to dialog when busy, and restores focus', async ({ page }) => {
    const code = await getDialogHarnessBundle();
    await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
    await page.addScriptTag({ content: code });

    const backgroundMain = page.getByTestId('background-main');
    const dialog = page.getByRole('dialog');

    // 1. Partial-coverage warning disables Approve -> initial focus moves to least-destructive Cancel button, background is inert.
    const openPartial = page.getByTestId('open-partial');
    await openPartial.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('tabindex', '-1');
    await expect(backgroundMain).toHaveAttribute('inert', '');
    const approveBtn = dialog.getByRole('button', { name: /Approve/i });
    const cancelBtn = dialog.getByRole('button', { name: /Cancel/i });
    await expect(approveBtn).toBeDisabled();
    await expect(cancelBtn).toBeEnabled();
    await expect(cancelBtn).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(backgroundMain).not.toHaveAttribute('inert', '');
    await expect(openPartial).toBeFocused();

    // 2. Normal open (Approve and Cancel enabled) -> initial focus still prefers least-destructive Cancel button.
    const openNormal = page.getByTestId('open-normal');
    await openNormal.click();
    await expect(dialog).toBeVisible();
    await expect(backgroundMain).toHaveAttribute('inert', '');
    await expect(approveBtn).toBeEnabled();
    await expect(cancelBtn).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(backgroundMain).not.toHaveAttribute('inert', '');
    await expect(openNormal).toBeFocused();

    // 3. Detached trigger fallback -> releasing inert restores focus safely to main workspace landmark.
    const openDetaching = page.getByTestId('open-detaching');
    await openDetaching.click();
    await expect(dialog).toBeVisible();
    await expect(backgroundMain).toHaveAttribute('inert', '');
    await expect(cancelBtn).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(backgroundMain).not.toHaveAttribute('inert', '');
    await expect(backgroundMain).toBeFocused();

    // 4. Busy open (Approve and Cancel disabled) -> initial focus falls back to dialog container, background stays inert.
    const openBusy = page.getByTestId('open-busy');
    await openBusy.click();
    await expect(dialog).toBeVisible();
    await expect(backgroundMain).toHaveAttribute('inert', '');
    await expect(dialog).toBeFocused();
  });
});
