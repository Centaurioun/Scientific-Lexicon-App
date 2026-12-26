import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  CONCEPT_EDITOR_FORM_ERROR_ID,
  CONCEPT_EDITOR_METADATA_ERROR_ID,
  ConceptEditor,
  getConceptEditorFieldAriaProps,
  parseConceptMetadataJsonFields,
} from '@/features/library/ConceptEditor';
import { CurationPanel } from '@/features/library/CurationPanel';
import { DiscoverAiReviewPacketInspector } from '@/features/extraction/ai-review/DiscoverAiReviewPacketInspector';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { translate } from '@/features/ui-locale/locale-catalog';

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

describe('ConceptEditor validation ARIA bindings', () => {
  it('identifies the exact failing metadata JSON field', () => {
    const valid = parseConceptMetadataJsonFields('[]', '[]');
    expect(valid.ok).toBe(true);

    const badLabels = parseConceptMetadataJsonFields('{not-json', '[]');
    expect(badLabels.ok).toBe(false);
    if (!badLabels.ok) {
      expect(badLabels.invalidField).toBe('labelsJson');
      expect(badLabels.message).toMatch(/labels JSON/i);
    }

    const badDefinitions = parseConceptMetadataJsonFields('[]', '[invalid');
    expect(badDefinitions.ok).toBe(false);
    if (!badDefinitions.ok) {
      expect(badDefinitions.invalidField).toBe('definitionsJson');
      expect(badDefinitions.message).toMatch(/definitions JSON/i);
    }
  });

  it('returns aria-invalid and aria-describedby only for the failing field', () => {
    expect(
      getConceptEditorFieldAriaProps({
        hasError: false,
        invalidField: 'text',
        field: 'text',
        errorId: CONCEPT_EDITOR_FORM_ERROR_ID,
      }),
    ).toEqual({});

    expect(
      getConceptEditorFieldAriaProps({
        hasError: true,
        invalidField: 'text',
        field: 'homonymReason',
        errorId: CONCEPT_EDITOR_FORM_ERROR_ID,
      }),
    ).toEqual({});

    expect(
      getConceptEditorFieldAriaProps({
        hasError: true,
        invalidField: 'text',
        field: 'text',
        errorId: CONCEPT_EDITOR_FORM_ERROR_ID,
      }),
    ).toEqual({
      'aria-invalid': true,
      'aria-describedby': CONCEPT_EDITOR_FORM_ERROR_ID,
    });
  });

  it('binds aria-invalid and aria-describedby on editor-text-input when text validation fails', () => {
    const snapshot = buildSampleSnapshot();
    const validHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptEditor, {
          mode: { kind: 'create-concept' },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
        }),
      ),
    );
    expect(validHtml).not.toContain('aria-invalid="true"');
    expect(validHtml).not.toContain(`id="${CONCEPT_EDITOR_FORM_ERROR_ID}"`);

    const invalidHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptEditor, {
          mode: { kind: 'create-concept' },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
          initialValidationState: {
            message: 'Expression text cannot be empty or whitespace-only.',
            invalidField: 'text',
          },
        }),
      ),
    );

    expect(invalidHtml).toContain(`id="${CONCEPT_EDITOR_FORM_ERROR_ID}"`);
    expect(invalidHtml).toContain('role="alert"');
    const textInputTag = invalidHtml.match(/<input[^>]*id="editor-text-input"[^>]*>/)?.[0] ?? '';
    expect(textInputTag).toContain('aria-invalid="true"');
    expect(textInputTag).toContain(`aria-describedby="${CONCEPT_EDITOR_FORM_ERROR_ID}"`);
  });

  it('binds aria-invalid and aria-describedby on the failing metadata textarea', () => {
    const snapshot = buildSampleSnapshot();
    const concept = snapshot.concepts[0]!;

    const badLabelsHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptEditor, {
          mode: { kind: 'edit-concept-metadata', concept },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
          initialValidationState: {
            message: 'Invalid labels JSON: Unexpected token',
            invalidField: 'labelsJson',
          },
        }),
      ),
    );

    expect(badLabelsHtml).toContain(`id="${CONCEPT_EDITOR_METADATA_ERROR_ID}"`);
    expect(badLabelsHtml).toContain('role="alert"');
    const labelsTextareas = badLabelsHtml.match(/<textarea[^>]*>/g) ?? [];
    expect(labelsTextareas.length).toBeGreaterThanOrEqual(2);
    expect(labelsTextareas[0]).toContain('aria-invalid="true"');
    expect(labelsTextareas[0]).toContain(`aria-describedby="${CONCEPT_EDITOR_METADATA_ERROR_ID}"`);
    expect(labelsTextareas[1]).not.toContain('aria-invalid="true"');

    const badDefinitionsHtml = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptEditor, {
          mode: { kind: 'edit-concept-metadata', concept },
          snapshot,
          disabled: false,
          onCancel: () => {},
          onPropose: async () => {},
          onValidationError: () => {},
          initialValidationState: {
            message: 'Invalid definitions JSON: Unexpected token',
            invalidField: 'definitionsJson',
          },
        }),
      ),
    );

    const defTextareas = badDefinitionsHtml.match(/<textarea[^>]*>/g) ?? [];
    expect(defTextareas[0]).not.toContain('aria-invalid="true"');
    expect(defTextareas[1]).toContain('aria-invalid="true"');
    expect(defTextareas[1]).toContain(`aria-describedby="${CONCEPT_EDITOR_METADATA_ERROR_ID}"`);
  });
});

describe('Remediated form control labels (EN and TR)', () => {
  it('associates explicit labels with both textareas in DiscoverAiReviewPacketInspector', () => {
    for (const locale of ['en', 'tr'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(DiscoverAiReviewPacketInspector, {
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

      const labelForIds = [...html.matchAll(/<label[^>]*\sfor="([^"]+)"[^>]*>/g)].map((m) => m[1]);
      const textareaIds = [...html.matchAll(/<textarea[^>]*\sid="([^"]+)"[^>]*>/g)].map((m) => m[1]);
      expect(textareaIds).toHaveLength(2);
      for (const id of textareaIds) {
        expect(labelForIds).toContain(id);
      }
      expect(html).toContain(translate(locale, 'aiReview.preview'));
      expect(html).toContain(translate(locale, 'aiReview.importResponseLabel'));
    }
  });

  it('adds a localized aria-label to the expression lifecycle select in CurationPanel', () => {
    const snapshot = buildSampleSnapshot();
    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(CurationPanel, {
          snapshot,
          disabled: false,
          onPropose: async () => {},
        }),
      ),
    );
    expect(html).toContain(`aria-label="${translate('en', 'curation.expressionLifecycle')}"`);
    expect(translate('tr', 'curation.expressionLifecycle').trim().length).toBeGreaterThan(0);
  });
});
