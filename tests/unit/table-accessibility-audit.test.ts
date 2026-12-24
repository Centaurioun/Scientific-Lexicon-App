import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

export interface TableA11yViolation {
  readonly filePath: string;
  readonly line: number;
  readonly code: 'missing-caption' | 'empty-caption' | 'missing-th-scope' | 'invalid-th-scope';
  readonly message: string;
}

export interface TableA11yAuditResult {
  readonly tablesAudited: number;
  readonly thAudited: number;
  readonly violations: TableA11yViolation[];
}

const VALID_SCOPES = new Set(['col', 'row', 'colgroup', 'rowgroup']);

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Finds the index of the closing `>` of a JSX opening tag starting at `startIndex` (pointing at `<`),
 * properly skipping quoted strings and `{...}` JSX expression containers (including nested braces).
 */
function findJsxOpeningTagEnd(source: string, startIndex: number): number {
  let i = startIndex + 1;
  let braceDepth = 0;
  let quote: string | null = null;

  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }

    if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      i += 1;
      continue;
    }

    if (ch === '>' && braceDepth === 0) {
      return i;
    }

    i += 1;
  }

  return -1;
}

function skipWhitespaceAndJsxComments(source: string, startIndex: number): number {
  let i = startIndex;
  while (i < source.length) {
    while (i < source.length && /\s/.test(source[i])) {
      i += 1;
    }
    if (source.startsWith('{/*', i)) {
      const endComment = source.indexOf('*/}', i + 3);
      if (endComment === -1) break;
      i = endComment + 3;
      continue;
    }
    break;
  }
  return i;
}

export function auditTableAccessibilitySource(source: string, filePath: string): TableA11yAuditResult {
  const violations: TableA11yViolation[] = [];
  let tablesAudited = 0;
  let thAudited = 0;

  const tableRegex = /<table(?=[\s>])/g;
  let tableMatch: RegExpExecArray | null;
  while ((tableMatch = tableRegex.exec(source)) !== null) {
    tablesAudited += 1;
    const tagEnd = findJsxOpeningTagEnd(source, tableMatch.index);
    if (tagEnd === -1) continue;

    const line = lineNumberAt(source, tableMatch.index);
    const firstChildIndex = skipWhitespaceAndJsxComments(source, tagEnd + 1);

    if (!/^<caption(?=[\s>])/.test(source.slice(firstChildIndex))) {
      violations.push({
        filePath,
        line,
        code: 'missing-caption',
        message: `${filePath}:${line} <table> is missing a <caption> as its first child element`,
      });
      continue;
    }

    const captionOpenEnd = findJsxOpeningTagEnd(source, firstChildIndex);
    if (captionOpenEnd === -1) continue;
    const captionClose = source.indexOf('</caption>', captionOpenEnd + 1);
    if (captionClose === -1) {
      violations.push({
        filePath,
        line,
        code: 'empty-caption',
        message: `${filePath}:${line} <caption> is missing a closing </caption> tag`,
      });
      continue;
    }

    const captionBody = source.slice(captionOpenEnd + 1, captionClose).trim();
    if (captionBody.length === 0) {
      violations.push({
        filePath,
        line,
        code: 'empty-caption',
        message: `${filePath}:${line} <table> has an empty <caption>`,
      });
    }
  }

  const thRegex = /<th(?=[\s>])/g;
  let thMatch: RegExpExecArray | null;
  while ((thMatch = thRegex.exec(source)) !== null) {
    thAudited += 1;
    const tagEnd = findJsxOpeningTagEnd(source, thMatch.index);
    if (tagEnd === -1) continue;

    const line = lineNumberAt(source, thMatch.index);
    const tagSource = source.slice(thMatch.index, tagEnd + 1);
    const scopeMatch = tagSource.match(/\bscope\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/);

    if (!scopeMatch) {
      violations.push({
        filePath,
        line,
        code: 'missing-th-scope',
        message: `${filePath}:${line} <th> is missing a scope attribute (expected scope="col" or scope="row")`,
      });
      continue;
    }

    const scopeValue = scopeMatch[1] ?? scopeMatch[2] ?? scopeMatch[3] ?? '';
    if (!VALID_SCOPES.has(scopeValue)) {
      violations.push({
        filePath,
        line,
        code: 'invalid-th-scope',
        message: `${filePath}:${line} <th> has invalid scope="${scopeValue}"`,
      });
    }
  }

  return { tablesAudited, thAudited, violations };
}

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('WCAG 2.2 SC 1.3.1 table accessibility static audit', () => {
  it('ensures every <table> in src/features/**/*.tsx has a non-empty first-child <caption> and scoped <th> headers', () => {
    const featuresDir = path.join(repoRoot, 'src', 'features');
    const files = collectTsxFiles(featuresDir);
    let totalTables = 0;
    let totalTh = 0;
    const allViolations: TableA11yViolation[] = [];

    for (const file of files) {
      const relPath = path.relative(repoRoot, file).replace(/\\/g, '/');
      const source = fs.readFileSync(file, 'utf8');
      const result = auditTableAccessibilitySource(source, relPath);
      totalTables += result.tablesAudited;
      totalTh += result.thAudited;
      allViolations.push(...result.violations);
    }

    expect(totalTables).toBeGreaterThanOrEqual(36);
    expect(totalTh).toBeGreaterThanOrEqual(179);
    expect(
      allViolations.map((v) => v.message),
      'All data tables in src/features/**/*.tsx must include a first-child <caption> and explicit scope on every <th>',
    ).toEqual([]);
  });

  it('flags missing caption, empty caption, non-first-child caption, and unscoped or invalid <th> in fixtures', () => {
    const missingCaptionFixture = `
      export function BadTable() {
        return (
          <table className="data-table">
            <thead>
              <tr>
                <th>Term</th>
                <th scope="col">Language</th>
              </tr>
            </thead>
          </table>
        );
      }
    `;
    const missingResult = auditTableAccessibilitySource(missingCaptionFixture, 'fixture/MissingCaption.tsx');
    expect(missingResult.tablesAudited).toBe(1);
    expect(missingResult.thAudited).toBe(2);
    expect(missingResult.violations.map((v) => v.code)).toEqual(['missing-caption', 'missing-th-scope']);
    expect(missingResult.violations[0].message).toContain('fixture/MissingCaption.tsx');
    expect(missingResult.violations[1].message).toContain('fixture/MissingCaption.tsx');

    const emptyAndInvalidFixture = `
      export function EmptyCaptionTable() {
        return (
          <table>
            <caption className="sr-only">   </caption>
            <thead>
              <tr>
                <th scope="invalid">Term</th>
              </tr>
            </thead>
          </table>
        );
      }
    `;
    const emptyResult = auditTableAccessibilitySource(emptyAndInvalidFixture, 'fixture/EmptyCaption.tsx');
    expect(emptyResult.violations.map((v) => v.code)).toEqual(['empty-caption', 'invalid-th-scope']);

    const nonFirstChildFixture = `
      export function LateCaptionTable() {
        return (
          <table>
            <thead><tr><th scope="col">Term</th></tr></thead>
            <caption className="sr-only">Late caption</caption>
          </table>
        );
      }
    `;
    const lateResult = auditTableAccessibilitySource(nonFirstChildFixture, 'fixture/LateCaption.tsx');
    expect(lateResult.violations.map((v) => v.code)).toEqual(['missing-caption']);
  });

  it('passes compliant tables with localized caption and scoped headers', () => {
    const compliantFixture = `
      export function GoodTable({ t }: { t: (k: string) => string }) {
        return (
          <table className="data-table" style={{ width: '100%' }}>
            <caption className="sr-only">{t('table.caption.example')}</caption>
            <thead>
              <tr>
                <th scope="col" style={{ width: '50%' }}>{t('col.term')}</th>
                <th scope="col">{t('col.role')}</th>
              </tr>
            </thead>
          </table>
        );
      }
    `;
    const result = auditTableAccessibilitySource(compliantFixture, 'fixture/GoodTable.tsx');
    expect(result.tablesAudited).toBe(1);
    expect(result.thAudited).toBe(2);
    expect(result.violations).toEqual([]);
  });
});
