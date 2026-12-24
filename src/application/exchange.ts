import type { ExtractionRun } from '@/domain/extraction';
import {
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  languageMatchesFilter,
  languageUseEquals,
  type Expression,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';

export {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  createBackup,
  MAX_BACKUP_FILE_BYTES,
  parseBackupFileText,
  serializeBackupFile,
  parseRestoreApproval,
  validateBackup,
  type BackupEnvelope,
  type AnyBackupEnvelope,
  type RestoreApproval,
} from '@/domain/backup';

export type ExportScope = 'library-concepts' | 'library-expressions' | 'current-run';
export type ExportSort = 'alphabetical' | 'frequency';
export type ExportLanguageFilter = 'all' | 'en' | 'tr' | 'shared';
export type ExportFormat = 'txt' | 'md' | 'csv' | 'json';

export interface ExportSelection {
  scope: ExportScope;
  sort: ExportSort;
  language: ExportLanguageFilter;
  includeKnown: boolean;
}

export interface ExportRow {
  id: string;
  conceptId: string | null;
  text: string;
  language: string;
  frequency: number | null;
  state: string;
}

function compareDisplayExpression(a: Expression, b: Expression): number {
  const aPref = a.role === 'preferred' ? 0 : 1;
  const bPref = b.role === 'preferred' ? 0 : 1;
  if (aPref !== bPref) return aPref - bPref;
  const byText = compareCodeUnits(a.text, b.text);
  if (byText !== 0) return byText;
  return compareCodeUnits(a.id, b.id);
}

function compareExportRows(a: ExportRow, b: ExportRow, sort: ExportSort): number {
  if (sort === 'frequency') {
    const aNull = a.frequency === null;
    const bNull = b.frequency === null;
    if (aNull !== bNull) return aNull ? 1 : -1;
    if (!aNull && !bNull && a.frequency !== b.frequency) {
      return (b.frequency as number) - (a.frequency as number);
    }
  }
  const byText = compareCodeUnits(a.text, b.text);
  if (byText !== 0) return byText;
  return compareCodeUnits(a.id, b.id);
}

function retainedConceptFrequency(snapshot: LibrarySnapshot, conceptId: string): number | null {
  let count = 0;
  for (const run of snapshot.runs) {
    for (const occ of run.occurrences) {
      if (occ.resolvedConceptId === conceptId) {
        count += 1;
      }
    }
  }
  return count > 0 ? count : null;
}

function retainedExpressionFrequency(
  snapshot: LibrarySnapshot,
  expr: Expression,
): number | null {
  let count = 0;
  for (const run of snapshot.runs) {
    for (const occ of run.occurrences) {
      if (occ.resolvedConceptId === expr.conceptId && occ.expressionIds.includes(expr.id)) {
        count += 1;
      }
    }
  }
  return count > 0 ? count : null;
}

function resolveOccurrenceLanguage(
  expressionIds: readonly string[],
  expressionsById: ReadonlyMap<string, Expression>,
): LanguageUse {
  if (expressionIds.length === 0) {
    return { kind: 'undetermined' };
  }

  let resolvedLanguage: LanguageUse | null = null;
  for (const exprId of expressionIds) {
    const matchedExpr = expressionsById.get(exprId);
    if (!matchedExpr) {
      return { kind: 'undetermined' };
    }
    if (resolvedLanguage === null) {
      resolvedLanguage = matchedExpr.language;
    } else if (!languageUseEquals(resolvedLanguage, matchedExpr.language)) {
      return { kind: 'undetermined' };
    }
  }

  return resolvedLanguage ?? { kind: 'undetermined' };
}

export interface InactiveExportPreviewSummary {
  inactiveRowCount: number;
  inactiveConceptCount: number;
  inactiveExpressionCount: number;
}

export interface ExportProjection {
  rows: ExportRow[];
  inactiveSummary: InactiveExportPreviewSummary;
}

interface ProjectedExportEntry {
  row: ExportRow;
  inactiveConceptIds: readonly string[];
  inactiveExpressionIds: readonly string[];
}

export function selectExportProjection(
  snapshot: LibrarySnapshot,
  run: ExtractionRun | null,
  selection: ExportSelection,
): ExportProjection {
  const entries: ProjectedExportEntry[] = [];
  const conceptsById = new Map(snapshot.concepts.map((c) => [c.id, c]));
  const expressionsById = new Map(snapshot.expressions.map((e) => [e.id, e]));

  if (selection.scope === 'library-concepts') {
    for (const concept of snapshot.concepts) {
      const matchingForms = snapshot.expressions
        .filter(
          (expr) =>
            expr.conceptId === concept.id &&
            languageMatchesFilter(expr.language, selection.language),
        )
        .sort(compareDisplayExpression);

      if (matchingForms.length === 0) {
        // Never invent missing EN/TR translations
        continue;
      }

      const display = matchingForms[0];
      entries.push({
        row: {
          id: concept.id,
          conceptId: concept.id,
          text: display.text,
          language: formatLanguageUse(display.language),
          frequency: retainedConceptFrequency(snapshot, concept.id),
          state: isExpressionProtected(display, snapshot.assertions) ? 'user-confirmed' : 'unasserted',
        },
        inactiveConceptIds: concept.lifecycleStatus !== 'active' ? [concept.id] : [],
        inactiveExpressionIds: display.lifecycleStatus !== 'active' ? [display.id] : [],
      });
    }
  } else if (selection.scope === 'library-expressions') {
    for (const expr of snapshot.expressions) {
      if (!languageMatchesFilter(expr.language, selection.language)) {
        continue;
      }
      const parentConcept = conceptsById.get(expr.conceptId);
      entries.push({
        row: {
          id: expr.id,
          conceptId: expr.conceptId,
          text: expr.text,
          language: formatLanguageUse(expr.language),
          frequency: retainedExpressionFrequency(snapshot, expr),
          state: isExpressionProtected(expr, snapshot.assertions) ? 'user-confirmed' : 'unasserted',
        },
        inactiveConceptIds:
          parentConcept && parentConcept.lifecycleStatus !== 'active' ? [parentConcept.id] : [],
        inactiveExpressionIds: expr.lifecycleStatus !== 'active' ? [expr.id] : [],
      });
    }
  } else if (selection.scope === 'current-run') {
    if (!run) {
      return {
        rows: [],
        inactiveSummary: {
          inactiveRowCount: 0,
          inactiveConceptCount: 0,
          inactiveExpressionCount: 0,
        },
      };
    }

    const groups = new Map<
      string,
      {
        id: string;
        conceptId: string | null;
        text: string;
        languageUse: LanguageUse;
        frequency: number;
        state: string;
        inactiveConceptIds: Set<string>;
        inactiveExpressionIds: Set<string>;
      }
    >();

    for (const occ of run.occurrences) {
      if (!selection.includeKnown && occ.state === 'known-form') {
        continue;
      }

      const sortedConceptIds = [...occ.conceptIds].sort(compareCodeUnits).join(',');
      const sortedExprIds = [...occ.expressionIds].sort(compareCodeUnits).join(',');
      const groupKey = `${occ.surface}\u0000${occ.state}\u0000${occ.resolvedConceptId ?? 'null'}\u0000${sortedConceptIds}\u0000${sortedExprIds}`;

      const languageUse = resolveOccurrenceLanguage(occ.expressionIds, expressionsById);

      if (!languageMatchesFilter(languageUse, selection.language)) {
        continue;
      }

      let group = groups.get(groupKey);
      if (group) {
        group.frequency += 1;
      } else {
        group = {
          id: `run:${occ.surface}:${occ.state}:${occ.resolvedConceptId ?? 'null'}:${sortedConceptIds || 'none'}`,
          conceptId: occ.resolvedConceptId,
          text: occ.surface,
          languageUse,
          frequency: 1,
          state: occ.state,
          inactiveConceptIds: new Set<string>(),
          inactiveExpressionIds: new Set<string>(),
        };
        groups.set(groupKey, group);
      }

      const candidateConceptIds = occ.resolvedConceptId
        ? [occ.resolvedConceptId, ...occ.conceptIds]
        : occ.conceptIds;
      for (const cid of candidateConceptIds) {
        const concept = conceptsById.get(cid);
        if (concept && concept.lifecycleStatus !== 'active') {
          group.inactiveConceptIds.add(concept.id);
        }
      }
      for (const eid of occ.expressionIds) {
        const expr = expressionsById.get(eid);
        if (expr && expr.lifecycleStatus !== 'active') {
          group.inactiveExpressionIds.add(expr.id);
        }
      }
    }

    for (const g of groups.values()) {
      entries.push({
        row: {
          id: g.id,
          conceptId: g.conceptId,
          text: g.text,
          language: formatLanguageUse(g.languageUse),
          frequency: g.frequency,
          state: g.state,
        },
        inactiveConceptIds: [...g.inactiveConceptIds],
        inactiveExpressionIds: [...g.inactiveExpressionIds],
      });
    }
  }

  entries.sort((a, b) => compareExportRows(a.row, b.row, selection.sort));

  const inactiveConceptIds = new Set<string>();
  const inactiveExpressionIds = new Set<string>();
  let inactiveRowCount = 0;

  for (const entry of entries) {
    if (entry.inactiveConceptIds.length > 0 || entry.inactiveExpressionIds.length > 0) {
      inactiveRowCount += 1;
    }
    for (const cid of entry.inactiveConceptIds) {
      inactiveConceptIds.add(cid);
    }
    for (const eid of entry.inactiveExpressionIds) {
      inactiveExpressionIds.add(eid);
    }
  }

  return {
    rows: entries.map((entry) => entry.row),
    inactiveSummary: {
      inactiveRowCount,
      inactiveConceptCount: inactiveConceptIds.size,
      inactiveExpressionCount: inactiveExpressionIds.size,
    },
  };
}

export function selectExportRows(
  snapshot: LibrarySnapshot,
  run: ExtractionRun | null,
  selection: ExportSelection,
): ExportRow[] {
  return selectExportProjection(snapshot, run, selection).rows;
}

export function summarizeInactiveExportRecords(
  snapshot: LibrarySnapshot,
  run: ExtractionRun | null,
  selection: ExportSelection,
): InactiveExportPreviewSummary {
  return selectExportProjection(snapshot, run, selection).inactiveSummary;
}

const CSV_FORMULA_TRIGGER_RE = /^[ \t\r\n]*[=+\-@\t\r\n]/;

export function escapeCsvCell(value: string | number | null): string {
  if (value === null) return '';
  let str = String(value);
  if (CSV_FORMULA_TRIGGER_RE.test(str)) {
    str = `'${str}`;
  }
  const needsQuotes =
    str.includes(',') ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r') ||
    str.startsWith(' ') ||
    str.endsWith(' ');
  if (needsQuotes) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeTxtLine(value: string): string {
  return value.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

function escapeMarkdownCell(value: string | number | null): string {
  if (value === null) return '';
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, '<br>');
}

export function formatExport(rows: readonly ExportRow[], format: ExportFormat): string {
  switch (format) {
    case 'txt':
      return rows
        .map((row) => {
          const freq = row.frequency === null ? '-' : String(row.frequency);
          const concept = row.conceptId ?? 'unresolved';
          return `${escapeTxtLine(row.text)}\t${escapeTxtLine(row.language)}\t${escapeTxtLine(row.state)}\t${freq}\t${escapeTxtLine(concept)}`;
        })
        .join('\n');

    case 'md': {
      const header = '| ID | Concept ID | Text | Language | Frequency | State |';
      const separator = '| --- | --- | --- | --- | --- | --- |';
      const body = rows.map(
        (row) =>
          `| ${escapeMarkdownCell(row.id)} | ${escapeMarkdownCell(row.conceptId)} | ${escapeMarkdownCell(row.text)} | ${escapeMarkdownCell(row.language)} | ${escapeMarkdownCell(row.frequency)} | ${escapeMarkdownCell(row.state)} |`,
      );
      return [header, separator, ...body].join('\n');
    }

    case 'csv': {
      const header = 'id,conceptId,text,language,frequency,state';
      const lines = rows.map((row) =>
        [
          escapeCsvCell(row.id),
          escapeCsvCell(row.conceptId),
          escapeCsvCell(row.text),
          escapeCsvCell(row.language),
          escapeCsvCell(row.frequency),
          escapeCsvCell(row.state),
        ].join(','),
      );
      return [header, ...lines].join('\r\n');
    }

    case 'json':
      return JSON.stringify(
        {
          format: 'termforge-export',
          version: 1,
          rows,
        },
        null,
        2,
      );
  }
}
