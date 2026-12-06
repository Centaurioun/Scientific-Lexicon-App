'use client';

import { useEffect, useRef } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

export function DirectNavigationConfirmation({ summary, onStay, onLeave }: {
  readonly summary: string;
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const { t } = useUiLocale();
  const ref = useRef<HTMLDialogElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    stayRef.current?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  return (
    <dialog
      ref={ref}
      className="direct-navigation-dialog panel stack-md"
      data-testid="direct-navigation-confirmation"
      aria-labelledby="direct-navigation-title"
      aria-describedby="direct-navigation-summary"
      aria-modal="true"
      onCancel={(event) => { event.preventDefault(); onStay(); }}
    >
      <h2 id="direct-navigation-title">{t('navigation.leaveTitle')}</h2>
      <p id="direct-navigation-summary">{summary}</p>
      <p className="muted small">
        {t('navigation.leaveBody')}
      </p>
      <div className="row-inline">
        <button ref={stayRef} type="button" className="btn btn-primary"
          data-testid="direct-navigation-stay" onClick={onStay}>{t('navigation.stay')}</button>
        <button type="button" className="btn"
          data-testid="direct-navigation-leave" onClick={onLeave}>{t('navigation.leave')}</button>
      </div>
    </dialog>
  );
}
