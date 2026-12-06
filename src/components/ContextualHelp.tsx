'use client';

import { useEffect, useId, useRef, useState } from 'react';

/** Non-interactive help text, available through mouse, keyboard and touch. Not a consent surface. */
export function ContextualHelp({ label, description, example, testId }: {
  readonly label: string;
  readonly description: string;
  readonly example?: string;
  readonly testId?: string;
}) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = !dismissed && (hovered || focused || pinned);

  useEffect(() => {
    if (!visible) return;
    function dismiss() {
      setPinned(false);
      setDismissed(true);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      // Hover-only help must not intercept Escape from a different dialog or control.
      if (event.target instanceof Node && root.current?.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      dismiss();
    }
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) dismiss();
    }
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [visible]);

  return (
    <span ref={root} className="contextual-help"
      onPointerEnter={event => {
        if (event.pointerType !== 'touch') { setHovered(true); setDismissed(false); }
      }}
      onPointerLeave={() => setHovered(false)}>
      <button type="button" className="contextual-help-trigger"
        aria-label={label} aria-expanded={visible} aria-controls={id} aria-describedby={id}
        data-testid={testId}
        onFocus={() => { setFocused(true); setDismissed(false); }}
        onBlur={() => { setFocused(false); setPinned(false); }}
        onClick={() => {
          if (pinned) { setPinned(false); setDismissed(true); }
          else { setPinned(true); setDismissed(false); }
        }}>
        <span aria-hidden="true">?</span>
      </button>
      <span id={id} className="contextual-help-panel" hidden={!visible}>
        <span>{description}</span>
        {example && <span className="contextual-help-example">{example}</span>}
      </span>
    </span>
  );
}
