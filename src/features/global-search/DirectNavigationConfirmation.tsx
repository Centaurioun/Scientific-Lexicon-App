'use client';

import { useEffect, useRef } from 'react';

export function DirectNavigationConfirmation({ summary, onStay, onLeave }: {
  readonly summary: string;
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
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
      <h2 id="direct-navigation-title">Leave this workspace?</h2>
      <p id="direct-navigation-summary">{summary}</p>
      <p className="muted small">
        Stay to finish your work, or leave without saving the open draft.
      </p>
      <div className="row-inline">
        <button ref={stayRef} type="button" className="btn btn-primary"
          data-testid="direct-navigation-stay" onClick={onStay}>Stay here</button>
        <button type="button" className="btn"
          data-testid="direct-navigation-leave" onClick={onLeave}>Leave without saving</button>
      </div>
    </dialog>
  );
}
