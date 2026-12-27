import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Shared interactive border tokens and inline link accessibility contracts', () => {
  it('meets WCAG 2.2 SC 1.4.11 (>= 3:1) for resting and hover control borders across all light surfaces', () => {
    const surfaces = ['#FFFFFF', '#F4F6F2', '#edf1eb', '#E4EFE7'];
    for (const surface of surfaces) {
      expect(contrastRatio('#6b7f73', surface), `resting border on ${surface}`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio('#22634C', surface), `hover border on ${surface}`).toBeGreaterThanOrEqual(6);
    }
  });

  it('meets WCAG 2.2 AA (>= 4.5:1) for inline link text and >= 3:1 for focus outlines on light and rail surfaces', () => {
    expect(contrastRatio('#22634C', '#FFFFFF')).toBeGreaterThanOrEqual(7);
    expect(contrastRatio('#194d3a', '#FFFFFF')).toBeGreaterThanOrEqual(9);
    expect(contrastRatio('#22634C', '#F4F6F2')).toBeGreaterThanOrEqual(6.5);
    expect(contrastRatio('#194d3a', '#F4F6F2')).toBeGreaterThanOrEqual(8.5);
    // Dark sidebar rail focus outline (#C7E2CE on #17392F)
    expect(contrastRatio('#C7E2CE', '#17392F')).toBeGreaterThanOrEqual(9);
  });

  it('reconciles semantic control, link, and focus tokens and control state rules in globals.css', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    // Shared semantic token contract aligned with #53
    expect(css).toContain('--d-control-border: #6b7f73;');
    expect(css).toContain('--d-control-border-hover: #22634C;');
    expect(css).toContain('--d-control-border-width: 1px;');
    expect(css).toContain('--d-link-inline: var(--d-primary);');
    expect(css).toContain('--d-link-underline-thickness: 1.5px;');
    expect(css).toContain('--d-focus-outline-width: 2px;');
    expect(css).toContain('--d-focus-outline-color: var(--accent);');
    expect(css).toContain('--line-strong: var(--d-control-border);');

    // Structural divider token stays soft
    expect(css).toContain('--d-border: #D2DDD4;');
    expect(css).toContain('--line: var(--d-border);');

    // Base inline link underline + zero-specificity hover/focus-visible strengthening
    expect(css).toContain('color: var(--d-link-inline);');
    expect(css).toContain('text-decoration: underline;');
    expect(css).toContain('text-underline-offset: 0.16em;');
    expect(css).toContain('text-decoration-thickness: var(--d-link-underline-thickness);');
    expect(css).toContain('a:where(:hover, :focus-visible)');

    // Interactive control hover border rules
    expect(css).toContain('.input:hover:not(:disabled)');
    expect(css).toContain('.btn:hover:not(:disabled)');
    expect(css).toContain('.global-search-icon-btn:hover');
    expect(css).toContain('.global-search-tab:hover');
    expect(css).toContain('.task-anchor-grid a:hover');
    expect(css).toContain('.contextual-help-trigger:hover');
  });
});
