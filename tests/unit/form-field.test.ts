import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormField } from '@/components/FormField';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import { DiscoverAiReviewPacketInspector } from '@/features/extraction/ai-review/DiscoverAiReviewPacketInspector';
import { ConceptEditor } from '@/features/library/ConceptEditor';
import { CurationPanel } from '@/features/library/CurationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { translate } from '@/features/ui-locale/locale-catalog';

function extractAttr(html: string, tag: string, attr: string): string | null {
  const tagMatch = html.match(new RegExp(`<${tag}\\b[^>]*>`, 'i'));
  if (!tagMatch) return null;
  const attrMatch = tagMatch[0].match(new RegExp(`${attr}="([^"]*)"`, 'i'));
  return attrMatch ? attrMatch[1] ?? null : null;
}

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

function buildSampleSnapshot(): LibrarySnapshot {
  const now = '2026-12-24T00:00:00.000Z';
  const concept = createConceptRecord({
    id: 'concept-a11y-1',
    createdAt: now,
    updatedAt: now,
  });
  const expression = createExpressionRecord({
    id: 'expr-a11y-1',
    conceptId: concept.id,
    text: 'TNF-α',
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
    createdAt: now,
    updatedAt: now,
  });
  return {
    ...createEmptySnapshot(),
    libraryRevision: 1,
    concepts: [concept],
    expressions: [expression],
  };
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

  it('generates strictly unique control, hint, and error IDs across sibling FormField instances', () => {
    const html = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        createElement(FormField, {
          label: 'Field A',
          hint: 'Hint A',
          error: 'Error A',
          children: (controlProps) => createElement('input', { ...controlProps, type: 'text' }),
        }),
        createElement(FormField, {
          label: 'Field B',
          hint: 'Hint B',
          error: 'Error B',
          children: (controlProps) => createElement('input', { ...controlProps, type: 'text' }),
        }),
        createElement(FormField, {
          id: 'explicit-field-c',
          label: 'Field C',
          hint: 'Hint C',
          error: 'Error C',
          children: (controlProps) => createElement('textarea', { ...controlProps }),
        }),
      ),
    );

    const allIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!);
    expect(allIds.length).toBe(9); // 3 controls + 3 hints + 3 errors
    expect(new Set(allIds).size).toBe(allIds.length);

    const idSet = new Set(allIds);
    const labelFors = [...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]!);
    expect(labelFors).toHaveLength(3);
    expect(new Set(labelFors).size).toBe(3);
    for (const target of labelFors) {
      expect(idSet.has(target)).toBe(true);
    }

    const describedBys = [...html.matchAll(/\baria-describedby="([^"]+)"/g)].map((m) => m[1]!);
    expect(describedBys).toHaveLength(3);
    for (const tokenList of describedBys) {
      const tokens = tokenList.split(/\s+/).filter(Boolean);
      expect(tokens).toHaveLength(2);
      for (const token of tokens) {
        expect(idSet.has(token)).toBe(true);
      }
    }
  });

  it('updates aria-invalid and aria-describedby cleanly across dynamic error state transitions', () => {
    const renderWithError = (error?: string) =>
      renderToStaticMarkup(
        createElement(FormField, {
          id: 'dynamic-field',
          label: 'Dynamic field',
          hint: 'Always helpful',
          error,
          children: (controlProps) => createElement('input', { ...controlProps, type: 'text' }),
        }),
      );

    const initialHtml = renderWithError(undefined);
    expect(extractAttr(initialHtml, 'input', 'aria-invalid')).toBeNull();
    const initialDescribedBy = extractAttr(initialHtml, 'input', 'aria-describedby');
    expect(initialDescribedBy?.split(' ')).toHaveLength(1);
    expect(initialHtml).toContain(`id="${initialDescribedBy}" class="field-hint"`);
    expect(initialHtml).not.toContain('field-error');

    const erroredHtml = renderWithError('Value is required');
    expect(extractAttr(erroredHtml, 'input', 'aria-invalid')).toBe('true');
    const erroredDescribedBy = extractAttr(erroredHtml, 'input', 'aria-describedby')!.split(' ');
    expect(erroredDescribedBy).toHaveLength(2);
    expect(erroredHtml).toContain(`id="${erroredDescribedBy[0]}" class="field-hint"`);
    expect(erroredHtml).toContain(`id="${erroredDescribedBy[1]}" class="field-error"`);

    const clearedHtml = renderWithError('');
    expect(extractAttr(clearedHtml, 'input', 'aria-invalid')).toBeNull();
    const clearedDescribedBy = extractAttr(clearedHtml, 'input', 'aria-describedby');
    expect(clearedDescribedBy?.split(' ')).toHaveLength(1);
    expect(clearedHtml).not.toContain('field-error');
  });

  it('verifies every FormField render-prop consumer in src/ forwards controlProps without shadowing id or ARIA attributes', () => {
    const srcRoot = join(process.cwd(), 'src');
    const tsxFiles = collectTsxFiles(srcRoot);
    let consumerCount = 0;

    for (const filePath of tsxFiles) {
      if (filePath.endsWith('FormField.tsx')) continue;
      const source = readFileSync(filePath, 'utf8');
      if (!source.includes('<FormField')) continue;

      const blocks = [...source.matchAll(/<FormField\b[\s\S]*?<\/FormField>/g)];
      expect(blocks.length, `Expected matched <FormField> blocks in ${filePath}`).toBeGreaterThan(0);

      for (const block of blocks) {
        consumerCount += 1;
        const snippet = block[0];
        const paramMatch = snippet.match(/\{\(\s*([A-Za-z_$][\w$]*)\s*\)\s*=>/);
        expect(paramMatch, `Expected render-prop callback in ${filePath}`).toBeTruthy();
        const paramName = paramMatch![1]!;

        const controlTagMatch = snippet.match(
          new RegExp(`<(input|select|textarea)\\b[\\s\\S]*?\\{\\.\\.\\.${paramName}\\}[\\s\\S]*?>`),
        );
        expect(
          controlTagMatch,
          `Expected <input|select|textarea> spreading {...${paramName}} in ${filePath}`,
        ).toBeTruthy();

        const controlTag = controlTagMatch![0];
        expect(
          controlTag,
          `Consumer in ${filePath} must not shadow id/aria-invalid/aria-describedby on FormField control`,
        ).not.toMatch(/\b(id|aria-invalid|aria-describedby)\s*=/);
      }
    }

    expect(consumerCount).toBeGreaterThanOrEqual(11);
  });

  it('exposes programmatic labels on CurationPanel lifecycle select and ConceptEditor FormField controls', () => {
    const snapshot = buildSampleSnapshot();
    const curationHtml = renderToStaticMarkup(
      createElement(
        UiLocaleProvider,
        null,
        createElement(CurationPanel, {
          snapshot,
          disabled: false,
          onPropose: async () => {},
        }),
      ),
    );
    expect(curationHtml).toContain('aria-label="Expression lifecycle status"');

    const createEditorHtml = renderToStaticMarkup(
      createElement(
        UiLocaleProvider,
        null,
        createElement(ConceptEditor, {
          mode: { kind: 'create-concept' },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
        }),
      ),
    );
    expect(createEditorHtml).toContain('<label for="editor-text-input">');
    expect(createEditorHtml).toContain('id="editor-text-input"');

    const metadataEditorHtml = renderToStaticMarkup(
      createElement(
        UiLocaleProvider,
        null,
        createElement(ConceptEditor, {
          mode: { kind: 'edit-concept-metadata', concept: snapshot.concepts[0]! },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
        }),
      ),
    );
    const labelFors = [...metadataEditorHtml.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map(
      (m) => m[1]!,
    );
    const textareaIds = [...metadataEditorHtml.matchAll(/<textarea\b[^>]*\bid="([^"]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(textareaIds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(textareaIds).size).toBe(textareaIds.length);
    for (const id of textareaIds) {
      expect(labelFors).toContain(id);
    }
  });
});
