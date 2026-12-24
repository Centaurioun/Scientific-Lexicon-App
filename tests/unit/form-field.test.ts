import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormField } from '@/components/FormField';
import { DiscoverAiReviewPacketInspector } from '@/features/extraction/ai-review/DiscoverAiReviewPacketInspector';
import { translate } from '@/features/ui-locale/locale-catalog';

function extractAttr(html: string, tag: string, attr: string): string | null {
  const tagMatch = html.match(new RegExp(`<${tag}\\b[^>]*>`, 'i'));
  if (!tagMatch) return null;
  const attrMatch = tagMatch[0].match(new RegExp(`${attr}="([^"]*)"`, 'i'));
  return attrMatch ? attrMatch[1] ?? null : null;
}

describe('FormField', () => {
  it('generates a deterministic id via useId and binds label htmlFor to the control', () => {
    const html = renderToStaticMarkup(
      createElement(FormField, {
        label: 'Expression text',
        children: (controlProps) =>
          createElement('input', { ...controlProps, type: 'text', className: 'input' }),
      }),
    );

    const labelFor = extractAttr(html, 'label', 'for');
    const inputId = extractAttr(html, 'input', 'id');

    expect(labelFor).toBeTruthy();
    expect(inputId).toBe(labelFor);
    expect(html).toContain('<div class="field">');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('aria-describedby');
  });

  it('supports an explicit id override while still binding error and hint ids', () => {
    const html = renderToStaticMarkup(
      createElement(FormField, {
        id: 'editor-text-input',
        label: 'Expression text',
        hint: 'Use canonical form',
        error: 'Expression text cannot be empty.',
        children: (controlProps) => createElement('input', { ...controlProps, type: 'text' }),
      }),
    );

    expect(extractAttr(html, 'label', 'for')).toBe('editor-text-input');
    expect(extractAttr(html, 'input', 'id')).toBe('editor-text-input');
    expect(extractAttr(html, 'input', 'aria-invalid')).toBe('true');

    const describedBy = extractAttr(html, 'input', 'aria-describedby');
    expect(describedBy).toBeTruthy();
    const ids = describedBy!.split(' ');
    expect(ids).toHaveLength(2);
    expect(html).toContain(`id="${ids[0]}" class="field-hint"`);
    expect(html).toContain(`id="${ids[1]}" class="field-error"`);
    expect(html).toContain('Use canonical form');
    expect(html).toContain('Expression text cannot be empty.');
  });

  it('applies .sr-only to the label when hideLabel is true', () => {
    const html = renderToStaticMarkup(
      createElement(FormField, {
        label: 'Packet JSON',
        hideLabel: true,
        children: (controlProps) => createElement('textarea', { ...controlProps, readOnly: true }),
      }),
    );

    expect(extractAttr(html, 'label', 'class')).toBe('sr-only');
    expect(extractAttr(html, 'label', 'for')).toBe(extractAttr(html, 'textarea', 'id'));
  });

  it('sets aria-invalid and aria-describedby for error without adding a duplicate role="alert"', () => {
    const html = renderToStaticMarkup(
      createElement(FormField, {
        label: 'Labels JSON',
        error: 'Unexpected token in JSON',
        children: (controlProps) => createElement('textarea', { ...controlProps }),
      }),
    );

    expect(extractAttr(html, 'textarea', 'aria-invalid')).toBe('true');
    const describedBy = extractAttr(html, 'textarea', 'aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`<p id="${describedBy}" class="field-error">Unexpected token in JSON</p>`);
    expect(html).not.toContain('role="alert"');
  });

  it('omits aria-invalid and aria-describedby when error and hint are blank', () => {
    const html = renderToStaticMarkup(
      createElement(FormField, {
        label: 'Term',
        hint: '   ',
        error: '',
        children: (controlProps) => createElement('input', { ...controlProps, type: 'text' }),
      }),
    );

    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('aria-describedby');
    expect(html).not.toContain('field-hint');
    expect(html).not.toContain('field-error');
  });

  it('renders programmatically labeled textareas in DiscoverAiReviewPacketInspector for EN and TR', () => {
    for (const locale of ['en', 'tr'] as const) {
      const html = renderToStaticMarkup(
        createElement(DiscoverAiReviewPacketInspector, {
          activePacket: null,
          packetPlan: null,
          safeInspectedIdx: 0,
          importJsonText: '',
          t: (key) => translate(locale, key),
          onSelectPacket: () => {},
          onImportTextChange: () => {},
          onImportResponse: () => {},
        }),
      );

      const labelMatches = [...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"[^>]*>([^<]+)<\/label>/g)];
      const textareaMatches = [...html.matchAll(/<textarea\b[^>]*\bid="([^"]+)"[^>]*>/g)];

      expect(textareaMatches).toHaveLength(2);
      const labelByFor = new Map(labelMatches.map((m) => [m[1], m[2]]));
      for (const ta of textareaMatches) {
        const labelText = labelByFor.get(ta[1]!);
        expect(labelText?.trim().length).toBeGreaterThan(0);
      }
      const decodedHtml = html.replaceAll('&#x27;', "'");
      expect(decodedHtml).toContain(translate(locale, 'aiReview.preview'));
      expect(decodedHtml).toContain(translate(locale, 'aiReview.importResponse'));
    }
  });
});
