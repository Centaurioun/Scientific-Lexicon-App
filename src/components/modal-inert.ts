const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
const inertLockCounts = new WeakMap<HTMLElement, number>();

function isActiveModalOverlay(element: HTMLElement): boolean {
  return (
    element.getAttribute('role') === 'dialog' ||
    element.getAttribute('aria-modal') === 'true' ||
    element.matches('.modal-backdrop, .global-search-backdrop') ||
    Boolean(element.querySelector('[role="dialog"][aria-modal="true"]'))
  );
}

/**
 * Marks background DOM siblings outside `activeContainer` as `inert` while a modal
 * dialog is open, using reference counting so nested or overlapping modals and
 * pre-existing `[inert]` subtrees are never clobbered.
 *
 * Returns a cleanup callback that MUST be called before restoring focus to any
 * element that was inside the inert background.
 */
export function makeBackgroundInert(
  activeContainer: HTMLElement | null,
  options?: { readonly exclude?: ReadonlyArray<HTMLElement | null> },
): () => void {
  if (!activeContainer || typeof document === 'undefined' || !document.body) {
    return () => {};
  }

  const excluded = (options?.exclude ?? []).filter(
    (el): el is HTMLElement => Boolean(el && el.isConnected),
  );
  const locked: HTMLElement[] = [];

  const lockSubtreeExceptExcluded = (element: HTMLElement) => {
    if (SKIP_TAGS.has(element.tagName)) return;
    if (excluded.some((ex) => ex === element)) return;
    if (isActiveModalOverlay(element)) return;

    const containsExcluded = excluded.some((ex) => element.contains(ex));
    if (containsExcluded) {
      for (const child of Array.from(element.children)) {
        if (child instanceof HTMLElement) {
          lockSubtreeExceptExcluded(child);
        }
      }
      return;
    }

    const currentCount = inertLockCounts.get(element) ?? 0;
    if (currentCount === 0 && (element.inert || element.hasAttribute('inert'))) {
      return;
    }
    if (currentCount === 0) {
      element.inert = true;
      element.setAttribute('inert', '');
    }
    inertLockCounts.set(element, currentCount + 1);
    locked.push(element);
  };

  let current: HTMLElement | null = activeContainer;
  while (current && current !== document.body && current.parentElement) {
    const parent: HTMLElement = current.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === current || !(sibling instanceof HTMLElement)) continue;
      lockSubtreeExceptExcluded(sibling);
    }
    current = parent;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const element of locked) {
      const currentCount = inertLockCounts.get(element) ?? 0;
      if (currentCount <= 1) {
        inertLockCounts.delete(element);
        element.inert = false;
        element.removeAttribute('inert');
      } else {
        inertLockCounts.set(element, currentCount - 1);
      }
    }
  };
}
