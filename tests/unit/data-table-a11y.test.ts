import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { ConceptRegister } from '@/features/library/ConceptRegister';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { translate, UI_MESSAGES } from '@/features/ui-locale/locale-catalog';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Shared DataTable accessibility contract (WCAG 2.2 SC 1.3.1)', () => {
  it('renders a visually hidden <caption> as the first child of <table> and applies scope="col" by default', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DataTable,
        { caption: 'Scientific candidate occurrences', 'data-testid': 'sample-table' },
        React.createElement(
          'thead',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement(DataTableHeaderCell, null, 'Term'),
            React.createElement(DataTableHeaderCell, { scope: 'row' }, 'Row label'),
          ),
        ),
        React.createElement(
          'tbody',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement('td', null, 'p53'),
            React.createElement('td', null, 'protein'),
          ),
        ),
      ),
    );

    expect(html).toMatch(
      /^<table class="data-table" data-testid="sample-table"><caption class="sr-only">Scientific candidate occurrences<\/caption>/,
    );
    expect(html).toContain('<th scope="col">Term</th>');
    expect(html).toContain('<th scope="row">Row label</th>');
  });

  it('supports visible captions, optional .table-wrap container, custom className, and inline styles', () => {
    const visibleWrappedHtml = renderToStaticMarkup(
      React.createElement(
        DataTable,
        {
          caption: 'Visible results caption',
          captionVisible: true,
          wrapped: true,
          wrapperClassName: 'custom-wrap',
          wrapperStyle: { maxHeight: '20rem' },
          className: 'data-table lexicon-register',
        },
        React.createElement('tbody', null),
      ),
    );

    expect(visibleWrappedHtml).toMatch(
      /^<div class="table-wrap custom-wrap" style="max-height:20rem"><table class="data-table lexicon-register"><caption>Visible results caption<\/caption>/,
    );
    expect(visibleWrappedHtml).not.toContain('sr-only');

    const unstyledCustomHtml = renderToStaticMarkup(
      React.createElement(
        DataTable,
        {
          caption: 'Inline styled table',
          className: '',
          style: { width: '100%', borderCollapse: 'collapse' },
        },
        React.createElement('tbody', null),
      ),
    );

    expect(unstyledCustomHtml).not.toContain('class="data-table"');
    expect(unstyledCustomHtml).toContain('style="width:100%;border-collapse:collapse"');
    expect(unstyledCustomHtml).toContain('<caption class="sr-only">Inline styled table</caption>');
  });

  it('enforces required caption prop at TypeScript compile time', () => {
    const verifyMissingCaptionIsTypeError = () => {
      // @ts-expect-error caption is required on DataTableProps
      return React.createElement(DataTable, { children: React.createElement('tbody', null) });
    };
    expect(typeof verifyMissingCaptionIsTypeError).toBe('function');
  });

  it('preserves complex header associations (colgroup, rowgroup, colSpan/rowSpan, id/headers) and table semantics', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DataTable,
        { caption: 'Complex grouped terminology metrics' },
        React.createElement(
          'colgroup',
          null,
          React.createElement('col', { span: 1 }),
          React.createElement('col', { span: 2 }),
        ),
        React.createElement(
          'thead',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement(DataTableHeaderCell, { id: 'hdr-group', rowSpan: 2, scope: 'col' }, 'Group'),
            React.createElement(
              DataTableHeaderCell,
              { id: 'hdr-metrics', colSpan: 2, scope: 'colgroup' },
              'Metrics',
            ),
          ),
          React.createElement(
            'tr',
            null,
            React.createElement(
              DataTableHeaderCell,
              { id: 'hdr-precision', headers: 'hdr-metrics', abbr: 'Prec' },
              'Precision',
            ),
            React.createElement(
              DataTableHeaderCell,
              { id: 'hdr-recall', headers: 'hdr-metrics', scope: 'col', 'aria-sort': 'descending' },
              'Recall',
            ),
          ),
        ),
        React.createElement(
          'tbody',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement(DataTableHeaderCell, { id: 'row-bio', rowSpan: 2, scope: 'rowgroup' }, 'Biology'),
            React.createElement('td', { headers: 'row-bio hdr-metrics hdr-precision' }, '0.94'),
            React.createElement('td', { headers: 'row-bio hdr-metrics hdr-recall' }, '0.91'),
          ),
          React.createElement(
            'tr',
            null,
            React.createElement('td', { headers: 'row-bio hdr-metrics hdr-precision' }, '0.92'),
            React.createElement('td', { headers: 'row-bio hdr-metrics hdr-recall' }, '0.89'),
          ),
        ),
        React.createElement(
          'tfoot',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement(DataTableHeaderCell, { scope: 'row' }, 'Mean'),
            React.createElement('td', null, '0.93'),
            React.createElement('td', null, '0.90'),
          ),
        ),
      ),
    );

    // <caption> must remain first child before <colgroup>, <thead>, <tbody>, <tfoot>
    expect(html).toMatch(
      /^<table class="data-table"><caption class="sr-only">Complex grouped terminology metrics<\/caption><colgroup>/,
    );
    expect(html).toContain('<tfoot>');
    expect(html).toContain('<th scope="colgroup" id="hdr-metrics" colSpan="2">Metrics</th>');
    expect(html).toContain('<th scope="rowgroup" id="row-bio" rowSpan="2">Biology</th>');
    // When headers is provided without scope (WCAG H43), scope="col" is NOT forced
    expect(html).toContain('<th headers="hdr-metrics" id="hdr-precision" abbr="Prec">Precision</th>');
    // When both headers and explicit scope are provided, both are preserved
    expect(html).toContain(
      '<th scope="col" headers="hdr-metrics" id="hdr-recall" aria-sort="descending">Recall</th>',
    );
    expect(html).toContain('<th scope="row">Mean</th>');
  });

  it('renders ConceptRegister through DataTable with caption and scope="col" on all headers', () => {
    const c1 = conceptFixture('c1');
    const e1 = expressionFixture('e1', 'c1', 'p53');
    const snapshot = snapshotFixture({ concepts: [c1], expressions: [e1] });

    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ConceptRegister, {
          snapshot,
          matchedExpressions: [e1],
          selectedConceptId: null,
          onSelectConcept: () => {},
        }),
      ),
    );

    expect(html).toContain('<div class="table-wrap lexicon-register-wrap"><table class="data-table lexicon-register"><caption class="sr-only">');
    expect(html).toContain(translate('en', 'lexicon.b03.conceptsWithMatchingExpressionsUnderThe'));
    const thMatches = html.match(/<th\b[^>]*>/g) ?? [];
    expect(thMatches.length).toBeGreaterThanOrEqual(4);
    for (const th of thMatches) {
      expect(th).toContain('scope="col"');
    }
  });

  it('has zero raw <table> or <th> elements outside DataTable.tsx and covers all 36 tables / 179 headers with distinct EN/TR captions', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const dataTablePath = path.join(srcDir, 'components', 'DataTable.tsx');
    const tsxFiles = collectTsxFiles(srcDir);

    const rawTableOffenders: string[] = [];
    const rawThOffenders: string[] = [];
    const emptyCaptionOffenders: string[] = [];
    let dataTableUsages = 0;
    let headerCellUsages = 0;

    for (const file of tsxFiles) {
      if (file === dataTablePath) continue;
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(srcDir, file);
      if (/<table(?=[\s>])/.test(content)) {
        rawTableOffenders.push(rel);
      }
      if (/<th(?=[\s>])/.test(content)) {
        rawThOffenders.push(rel);
      }
      if (/<DataTable\b[^>]*\bcaption\s*=\s*(?:""|''|\{\s*['"]\s*['"]\s*\})/.test(content)) {
        emptyCaptionOffenders.push(rel);
      }
      const tableMatches = content.match(/<DataTable(?=[\s>])/g);
      if (tableMatches) {
        dataTableUsages += tableMatches.length;
      }
      const thMatches = content.match(/<DataTableHeaderCell(?=[\s>])/g);
      if (thMatches) {
        headerCellUsages += thMatches.length;
      }
    }

    expect(rawTableOffenders).toEqual([]);
    expect(rawThOffenders).toEqual([]);
    expect(emptyCaptionOffenders).toEqual([]);
    expect(dataTableUsages).toBe(36);
    expect(headerCellUsages).toBe(179);

    const captionKeys = (Object.keys(UI_MESSAGES.en) as Array<keyof typeof UI_MESSAGES.en>).filter((k) =>
      k.startsWith('tableCaption.'),
    );
    expect(captionKeys.length).toBe(35);
    const enCaptions = new Set<string>();
    const trCaptions = new Set<string>();
    for (const key of captionKeys) {
      const enVal = translate('en', key).trim();
      const trVal = translate('tr', key).trim();
      expect(enVal.length, `en:${key}`).toBeGreaterThan(0);
      expect(trVal.length, `tr:${key}`).toBeGreaterThan(0);
      enCaptions.add(enVal);
      trCaptions.add(trVal);
    }
    expect(enCaptions.size).toBe(35);
    expect(trCaptions.size).toBe(35);
  });
});
