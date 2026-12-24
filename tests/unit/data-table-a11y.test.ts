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

  it('has zero raw <table> or <th> elements outside DataTable.tsx and provides non-empty EN/TR captions', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const dataTablePath = path.join(srcDir, 'components', 'DataTable.tsx');
    const tsxFiles = collectTsxFiles(srcDir);

    const rawTableOffenders: string[] = [];
    const rawThOffenders: string[] = [];
    let dataTableUsages = 0;

    for (const file of tsxFiles) {
      if (file === dataTablePath) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/<table\b/.test(content)) {
        rawTableOffenders.push(path.relative(srcDir, file));
      }
      if (/<th\b/.test(content)) {
        rawThOffenders.push(path.relative(srcDir, file));
      }
      const matches = content.match(/<DataTable\b/g);
      if (matches) {
        dataTableUsages += matches.length;
      }
    }

    expect(rawTableOffenders).toEqual([]);
    expect(rawThOffenders).toEqual([]);
    expect(dataTableUsages).toBe(36);

    const captionKeys = (Object.keys(UI_MESSAGES.en) as Array<keyof typeof UI_MESSAGES.en>).filter((k) =>
      k.startsWith('tableCaption.'),
    );
    expect(captionKeys.length).toBe(35);
    for (const key of captionKeys) {
      expect(translate('en', key).trim().length, `en:${key}`).toBeGreaterThan(0);
      expect(translate('tr', key).trim().length, `tr:${key}`).toBeGreaterThan(0);
    }
  });
});
