import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_CONTRAST,
  UI_CONTRAST_INIT_SCRIPT,
  UI_CONTRAST_STORAGE_KEY,
  applyUiContrastToDocument,
  normalizeUiContrast,
  resolveEffectiveUiContrast,
} from '@/features/ui-contrast/contrast-preference';
import { translate } from '@/features/ui-locale/locale-catalog';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Semantic control tokens and high-contrast preference contracts', () => {
  it('accepts only allowlisted contrast values and respects OS preference when unset', () => {
    expect(DEFAULT_UI_CONTRAST).toBe('default');
    expect(UI_CONTRAST_STORAGE_KEY).toBe('termforge.ui-contrast.v1');
    expect(normalizeUiContrast('high')).toBe('high');
    expect(normalizeUiContrast('default')).toBe('default');
    for (const invalid of [null, undefined, '', 'HIGH', 'more', 'dark', '{"contrast":"high"}']) {
      expect(normalizeUiContrast(invalid)).toBeNull();
    }

    expect(resolveEffectiveUiContrast(null, false)).toBe('default');
    expect(resolveEffectiveUiContrast(null, true)).toBe('high');
    expect(resolveEffectiveUiContrast('default', true)).toBe('default');
    expect(resolveEffectiveUiContrast('high', false)).toBe('high');
  });

  it('applies and clears data-contrast on the document root safely', () => {
    const attrs = new Map<string, string>();
    const mockRoot = {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => {
        attrs.delete(k);
      },
    };

    applyUiContrastToDocument(mockRoot, 'high');
    expect(attrs.get('data-contrast')).toBe('high');

    applyUiContrastToDocument(mockRoot, 'default');
    expect(attrs.get('data-contrast')).toBe('default');

    applyUiContrastToDocument(mockRoot, null);
    expect(attrs.has('data-contrast')).toBe(false);

    expect(UI_CONTRAST_INIT_SCRIPT).toContain(UI_CONTRAST_STORAGE_KEY);
    expect(UI_CONTRAST_INIT_SCRIPT).toContain("setAttribute('data-contrast',v)");
  });

  it('provides bilingual EN and TR labels for the Settings contrast preference', () => {
    for (const key of [
      'settings.contrastTitle',
      'settings.contrastDefault',
      'settings.contrastHigh',
      'settings.contrastBody',
    ] as const) {
      expect(translate('en', key).trim().length).toBeGreaterThan(0);
      expect(translate('tr', key).trim().length).toBeGreaterThan(0);
      expect(translate('en', key)).not.toBe(translate('tr', key));
    }
  });

  it('meets WCAG 2.2 SC 1.4.11 (>= 3:1 default, >= 7:1 high-contrast) across all app surfaces', () => {
    const surfaces = ['#FFFFFF', '#F4F6F2', '#edf1eb', '#E4EFE7'];
    for (const surface of surfaces) {
      expect(contrastRatio('#6b7f73', surface), `default border on ${surface}`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio('#3d5046', surface), `high-contrast border on ${surface}`).toBeGreaterThanOrEqual(7);
    }
    expect(contrastRatio('#22634C', '#FFFFFF')).toBeGreaterThanOrEqual(7);
    expect(contrastRatio('#1E382F', '#FFFFFF')).toBeGreaterThanOrEqual(12);
  });

  it('defines semantic tokens, high-contrast overrides, inline link underlines, and control borders in globals.css', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toContain('--d-control-border: #6b7f73;');
    expect(css).toContain('--d-control-border-hover: #22634C;');
    expect(css).toContain('--d-control-border-width: 1px;');
    expect(css).toContain('--d-link-inline: var(--d-primary);');
    expect(css).toContain('@media (prefers-contrast: more)');
    expect(css).toContain('[data-contrast="high"]');
    expect(css).toContain('--d-control-border: #3d5046;');
    expect(css).toContain('--d-control-border-width: 1.5px;');
    expect(css).toContain('--d-focus-outline-width: 3px;');
    expect(css).toContain('--d-focus-outline-color: #1E382F;');
    expect(css).toContain('text-decoration: underline;');
    expect(css).toContain('text-underline-offset: 0.16em;');
    expect(css).toContain('a.btn');
    expect(css).toContain('.skip-to-main-link');
    expect(css).toContain('.task-anchor-grid a');
  });
});
