import { describe, expect, it } from 'vitest';
import { resolveInitialApprovalDialogFocusTarget } from '@/components/ChangeApprovalDialog';

function makeControl(id: string, disabled: boolean) {
  return { id, disabled } as unknown as HTMLButtonElement & HTMLInputElement;
}

describe('ChangeApprovalDialog initial focus resolution (WCAG 2.2 SC 2.4.3)', () => {
  it('prefers the least destructive action (cancel button) when enabled', () => {
    const approveButton = makeControl('approve', false);
    const partialCoverageCheckbox = makeControl('checkbox', false);
    const cancelButton = makeControl('cancel', false);
    const dialogContainer = { id: 'dialog' } as unknown as HTMLElement;

    const target = resolveInitialApprovalDialogFocusTarget({
      approveButton,
      partialCoverageCheckbox,
      cancelButton,
      dialogContainer,
    });

    expect(target).toBe(cancelButton);
  });

  it('falls back to the partial-coverage checkbox when cancel is disabled', () => {
    const approveButton = makeControl('approve', true);
    const partialCoverageCheckbox = makeControl('checkbox', false);
    const cancelButton = makeControl('cancel', true);
    const dialogContainer = { id: 'dialog' } as unknown as HTMLElement;

    const target = resolveInitialApprovalDialogFocusTarget({
      approveButton,
      partialCoverageCheckbox,
      cancelButton,
      dialogContainer,
    });

    expect(target).toBe(partialCoverageCheckbox);
  });

  it('falls back to the approve button when cancel and checkbox are unavailable or disabled', () => {
    const approveButton = makeControl('approve', false);
    const cancelButton = makeControl('cancel', true);
    const dialogContainer = { id: 'dialog' } as unknown as HTMLElement;

    const target = resolveInitialApprovalDialogFocusTarget({
      approveButton,
      partialCoverageCheckbox: null,
      cancelButton,
      dialogContainer,
    });

    expect(target).toBe(approveButton);
  });

  it('falls back to the dialog container when all interactive controls are disabled (busy)', () => {
    const approveButton = makeControl('approve', true);
    const partialCoverageCheckbox = makeControl('checkbox', true);
    const cancelButton = makeControl('cancel', true);
    const dialogContainer = { id: 'dialog' } as unknown as HTMLElement;

    const target = resolveInitialApprovalDialogFocusTarget({
      approveButton,
      partialCoverageCheckbox,
      cancelButton,
      dialogContainer,
    });

    expect(target).toBe(dialogContainer);
  });
});
