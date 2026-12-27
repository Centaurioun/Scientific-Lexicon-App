import { expect, type Page } from '@playwright/test';

export interface RenderedTableAuditEntry {
  readonly index: number;
  readonly testId: string | null;
  readonly role: string | null;
  readonly hasFirstChildCaption: boolean;
  readonly captionText: string;
  readonly totalThCount: number;
  readonly invalidThHeaders: readonly {
    readonly text: string;
    readonly scope: string | null;
    readonly headers: string | null;
    readonly reason: 'invalid-scope' | 'missing-scope-or-headers';
  }[];
  readonly brokenHeadersRefs: readonly {
    readonly tag: string;
    readonly text: string;
    readonly missingIds: readonly string[];
  }[];
}

export interface RenderedTablesAuditSummary {
  readonly auditedCount: number;
  readonly captions: readonly string[];
  readonly entries: readonly RenderedTableAuditEntry[];
}

const VALID_SCOPES = ['col', 'row', 'colgroup', 'rowgroup'];

/**
 * Inspects every rendered `<table>` element in the current page DOM and asserts
 * WCAG 2.2 SC 1.3.1 compliance and preserved table semantics:
 *   1. Native table semantics are not suppressed (`role="presentation"` / `role="none"`).
 *   2. First child element is `<caption>` with non-empty accessible text.
 *   3. Every `<th>` either declares a valid `scope` (`col`, `row`, `colgroup`, `rowgroup`)
 *      or participates in an explicit in-table `id`/`headers` association (WCAG H43).
 *   4. Every `headers` attribute on `<th>` or `<td>` resolves to existing `<th>` IDs in the same table.
 */
export async function auditRenderedTables(
  page: Page,
  contextLabel: string,
  options?: { readonly minTables?: number },
): Promise<RenderedTablesAuditSummary> {
  const entries = await page.evaluate((validScopes) => {
    const tables = Array.from(document.querySelectorAll('table'));
    return tables.map((table, index) => {
      const role = table.getAttribute('role');
      const firstChild = table.firstElementChild;
      const hasFirstChildCaption = firstChild?.tagName === 'CAPTION';
      const captionText = hasFirstChildCaption ? (firstChild.textContent ?? '').trim() : '';

      const thElements = Array.from(table.querySelectorAll('th'));
      const thIds = new Set(
        thElements
          .map((th) => (th.getAttribute('id') ?? '').trim())
          .filter((id) => id.length > 0),
      );

      const cellsWithHeaders = Array.from(table.querySelectorAll('th[headers], td[headers]'));
      const referencedHeaderIds = new Set<string>();
      const brokenHeadersRefs: {
        tag: string;
        text: string;
        missingIds: string[];
      }[] = [];

      for (const cell of cellsWithHeaders) {
        const rawHeaders = (cell.getAttribute('headers') ?? '').trim();
        const tokens = rawHeaders.length > 0 ? rawHeaders.split(/\s+/) : [];
        const missingIds: string[] = [];
        for (const token of tokens) {
          referencedHeaderIds.add(token);
          if (!thIds.has(token)) {
            missingIds.push(token);
          }
        }
        if (tokens.length === 0 || missingIds.length > 0) {
          brokenHeadersRefs.push({
            tag: cell.tagName.toLowerCase(),
            text: (cell.textContent ?? '').trim(),
            missingIds,
          });
        }
      }

      const invalidThHeaders: {
        text: string;
        scope: string | null;
        headers: string | null;
        reason: 'invalid-scope' | 'missing-scope-or-headers';
      }[] = [];

      for (const th of thElements) {
        const scope = th.getAttribute('scope');
        const headers = th.getAttribute('headers');
        const id = (th.getAttribute('id') ?? '').trim();
        const text = (th.textContent ?? '').trim();

        if (scope !== null) {
          if (!validScopes.includes(scope)) {
            invalidThHeaders.push({ text, scope, headers, reason: 'invalid-scope' });
          }
          continue;
        }

        const hasExplicitHeaders = typeof headers === 'string' && headers.trim().length > 0;
        const isReferencedByHeaders = id.length > 0 && referencedHeaderIds.has(id);
        if (!hasExplicitHeaders && !isReferencedByHeaders) {
          invalidThHeaders.push({ text, scope, headers, reason: 'missing-scope-or-headers' });
        }
      }

      return {
        index,
        testId: table.getAttribute('data-testid'),
        role,
        hasFirstChildCaption,
        captionText,
        totalThCount: thElements.length,
        invalidThHeaders,
        brokenHeadersRefs,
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
    if (entry.role === 'presentation' || entry.role === 'none') {
      violations.push(
        `[${contextLabel}] ${tableLabel} suppresses data table semantics with role="${entry.role}"`,
      );
    }
    if (!entry.hasFirstChildCaption) {
      violations.push(`[${contextLabel}] ${tableLabel} is missing a first-child <caption>`);
    } else if (entry.captionText.length === 0) {
      violations.push(`[${contextLabel}] ${tableLabel} has an empty <caption>`);
    }
    for (const invalidTh of entry.invalidThHeaders) {
      if (invalidTh.reason === 'invalid-scope') {
        violations.push(
          `[${contextLabel}] ${tableLabel} has <th> "${invalidTh.text}" with invalid scope="${String(invalidTh.scope)}"`,
        );
      } else {
        violations.push(
          `[${contextLabel}] ${tableLabel} has <th> "${invalidTh.text}" without valid scope or id/headers association`,
        );
      }
    }
    for (const broken of entry.brokenHeadersRefs) {
      violations.push(
        `[${contextLabel}] ${tableLabel} has <${broken.tag}> "${broken.text}" with unresolved headers reference(s): ${broken.missingIds.join(', ') || '(empty)'}`,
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
