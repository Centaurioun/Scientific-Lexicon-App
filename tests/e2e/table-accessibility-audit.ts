import { expect, type Page } from '@playwright/test';

export interface RenderedTableAuditEntry {
  readonly index: number;
  readonly testId: string | null;
  readonly hasFirstChildCaption: boolean;
  readonly captionText: string;
  readonly totalThCount: number;
  readonly invalidThHeaders: readonly { readonly text: string; readonly scope: string | null }[];
}

export interface RenderedTablesAuditSummary {
  readonly auditedCount: number;
  readonly captions: readonly string[];
  readonly entries: readonly RenderedTableAuditEntry[];
}

const VALID_SCOPES = ['col', 'row', 'colgroup', 'rowgroup'];

/**
 * Inspects every rendered `<table>` element in the current page DOM and asserts
 * WCAG 2.2 SC 1.3.1 compliance:
 *   1. First child element is `<caption>` with non-empty accessible text.
 *   2. Every `<th>` declares a valid `scope` attribute (`col`, `row`, `colgroup`, `rowgroup`).
 */
export async function auditRenderedTables(
  page: Page,
  contextLabel: string,
  options?: { readonly minTables?: number },
): Promise<RenderedTablesAuditSummary> {
  const entries = await page.evaluate((validScopes) => {
    const tables = Array.from(document.querySelectorAll('table'));
    return tables.map((table, index) => {
      const firstChild = table.firstElementChild;
      const hasFirstChildCaption = firstChild?.tagName === 'CAPTION';
      const captionText = hasFirstChildCaption ? (firstChild.textContent ?? '').trim() : '';
      const thElements = Array.from(table.querySelectorAll('th'));
      const invalidThHeaders = thElements
        .map((th) => ({
          text: (th.textContent ?? '').trim(),
          scope: th.getAttribute('scope'),
        }))
        .filter((header) => !header.scope || !validScopes.includes(header.scope));

      return {
        index,
        testId: table.getAttribute('data-testid'),
        hasFirstChildCaption,
        captionText,
        totalThCount: thElements.length,
        invalidThHeaders,
      };
    });
  }, VALID_SCOPES);

  const minTables = options?.minTables ?? 1;
  expect(
    entries.length,
    `[${contextLabel}] Expected at least ${minTables} rendered <table> element(s) to audit`,
  ).toBeGreaterThanOrEqual(minTables);

  const violations: string[] = [];
  for (const entry of entries) {
    const tableLabel = entry.testId
      ? `table[data-testid="${entry.testId}"]`
      : `table#${entry.index}`;
    if (!entry.hasFirstChildCaption) {
      violations.push(`[${contextLabel}] ${tableLabel} is missing a first-child <caption>`);
    } else if (entry.captionText.length === 0) {
      violations.push(`[${contextLabel}] ${tableLabel} has an empty <caption>`);
    }
    for (const invalidTh of entry.invalidThHeaders) {
      violations.push(
        `[${contextLabel}] ${tableLabel} has <th> "${invalidTh.text}" with invalid/missing scope (${String(invalidTh.scope)})`,
      );
    }
  }

  expect(
    violations,
    `[${contextLabel}] Table accessibility audit violations found`,
  ).toEqual([]);

  return {
    auditedCount: entries.length,
    captions: entries.map((e) => e.captionText),
    entries,
  };
}
