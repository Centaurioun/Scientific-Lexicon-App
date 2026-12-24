export type UiContrastMode = 'default' | 'high';

export const DEFAULT_UI_CONTRAST: UiContrastMode = 'default';
export const UI_CONTRAST_STORAGE_KEY = 'termforge.ui-contrast.v1';

/**
 * Only the allowlisted UI contrast preference values are accepted.
 * Returns null when unset or invalid so OS `prefers-contrast: more` can apply automatically.
 */
export function normalizeUiContrast(value: unknown): UiContrastMode | null {
  if (value === 'high' || value === 'default') return value;
  return null;
}

export function resolveEffectiveUiContrast(
  preference: UiContrastMode | null,
  osPrefersMore: boolean,
): UiContrastMode {
  if (preference !== null) return preference;
  return osPrefersMore ? 'high' : DEFAULT_UI_CONTRAST;
}

export function applyUiContrastToDocument(
  root: Pick<HTMLElement, 'setAttribute' | 'removeAttribute'>,
  preference: UiContrastMode | null,
): void {
  if (preference === 'high' || preference === 'default') {
    root.setAttribute('data-contrast', preference);
  } else {
    root.removeAttribute('data-contrast');
  }
}

export const UI_CONTRAST_INIT_SCRIPT = `(function(){try{var v=window.localStorage.getItem('${UI_CONTRAST_STORAGE_KEY}');if(v==='high'||v==='default'){document.documentElement.setAttribute('data-contrast',v);}}catch(e){}})();`;
