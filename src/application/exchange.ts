import type { ExtractionRun } from '@/domain/extraction';
import {
  compareCodeUnits,
  formatLanguageUse,
  isConceptActive,
  isExpressionActive,
  languageMatchesFilter,
  languageUseEquals,
  type Concept,
  type ConceptLifecycleStatus,
  type Expression,
  type ExpressionLifecycleStatus,
  type ExpressionRole,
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

/**
 * Presentation export format/version policy:
 * - Presentation exports are output-only human/editorial projections (never imported by restore).
 * - JSON keeps `version: 1` with additive optional `role` and `lifecycleStatus` fields on each row
 *   so existing v1 consumers and baseline contracts remain backward-compatible.
 * - CSV, Markdown, and TXT append `role` and `lifecycleStatus` as trailing columns/fields while
 *   preserving positions 1..6 (CSV/MD) and 1..5 (TXT) and all escaping/neutralization guarantees.
 */
export const PRESENTATION_EXPORT_FORMAT = 'termforge-export' as const;
export const PRESENTATION_EXPORT_VERSION = 1 as const;

export type ExportScope = 'library-concepts' | 'library-expressions' | 'current-run';
export type ExportSort = 'alphabetical' | 'frequency';
export type ExportLanguageFilter = 'all' | 'en' | 'tr' | 'shared';
export type ExportFormat = 'txt' | 'md' | 'csv' | 'json';

export type ExportLifecycleStatus = ConceptLifecycleStatus | ExpressionLifecycleStatus;

export interface ExportSelection {
  scope: ExportScope;
  sort: ExportSort;
  language: ExportLanguageFilter;
  includeKnown: boolean;
  includeInactive?: boolean;
}

export interface ExportRow {
  id: string;
  conceptId: string | null;
  text: string;
  language: string;
  frequency: number | null;
  state: string;
  lifecycleStatus?: ExportLifecycleStatus | null;
  role?: ExpressionRole | null;
}

export interface ExportProjectionSummary {
  totalRows: number;
  inactiveRowCount: number;
  archivedCount: number;
  mergedCount: number;
  deprecatedCount: number;
}

export function summarizeExportProjection(rows: readonly ExportRow[]): ExportProjectionSummary {
  let archivedCount = 0;
  let mergedCount = 0;
  let deprecatedCount = 0;
  for (const row of rows) {
    if (row.lifecycleStatus === 'archived') {
      archivedCount += 1;
    } else if (row.lifecycleStatus === 'merged') {
      mergedCount += 1;
    } else if (row.lifecycleStatus === 'deprecated') {
      deprecatedCount += 1;
    }
  }
  return {
    totalRows: rows.length,
    inactiveRowCount: archivedCount + mergedCount + deprecatedCount,
    archivedCount,
    mergedCount,
    deprecatedCount,
  };
}

/**
 * Pre-indexes active text verification assertions by expression ID in O(A) time,
 * matching the exact 4-predicate semantics of `isExpressionProtected` (and PR #20's
 * `buildActiveTextAssertionsByExpressionId` / `isExpressionProtectedByIndex`).
 */
function buildActiveTextAssertionIndex(
  assertions: LibrarySnapshot['assertions'],
): ReadonlyMap<string, ReadonlySet<string>> {
  const index = new Map<string, Set<string>>();
  for (const assertion of assertions) {
    if (assertion.status !== 'active' || assertion.field !== 'text') {
      continue;
    }
    let values = index.get(assertion.expressionId);
    if (!values) {
      values = new Set<string>();
      index.set(assertion.expressionId, values);
    }
    values.add(assertion.value);
  }
  return index;
}

function isExpressionProtectedInIndex(
  expression: Pick<Expression, 'id' | 'text'>,
  activeTextAssertions: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  return activeTextAssertions.get(expression.id)?.has(expression.text) ?? false;
}

function effectiveExpressionLifecycleStatus(
  expr: Expression,
  conceptsById: ReadonlyMap<string, Concept>,
): ExportLifecycleStatus {
  const parentConcept = conceptsById.get(expr.conceptId);
  if (isExpressionActive(expr) && parentConcept !== undefined && !isConceptActive(parentConcept)) {
    return parentConcept.lifecycleStatus;
  }
  return expr.lifecycleStatus;
}

function compareDisplayExpression(a: Expression, b: Expression): number {
  const aActive = isExpressionActive(a) ? 0 : 1;
  const bActive = isExpressionActive(b) ? 0 : 1;
  if (aActive !== bActive) return aActive - bActive;
  const aPref = a.role === 'preferred' ? 0 : 1;
  const bPref = b.role === 'preferred' ? 0 : 1;
  if (aPref !== bPref) return aPref - bPref;
  const byText = compareCodeUnits(a.text, b.text);
  if (byText !== 0) return byText;
  return compareCodeUnits(a.id, b.id);
}

function resolveOccurrenceLanguage(
  expressionIds: readonly string[],
  expressionsById: ReadonlyMap<string, Expression>,
): LanguageUse {
  if (expressionIds.length === 0) {
    return { kind: 'undetermined' };
  }
  let commonLanguage: LanguageUse | null = null;
  let allExactEqual = true;
  let allEnglish = true;
  for (const exprId of expressionIds) {
    const matchedExpr = expressionsById.get(exprId);
    if (!matchedExpr) {
      return { kind: 'undetermined' };
    }
    if (!languageMatchesFilter(matchedExpr.language, 'en')) {
      allEnglish = false;
    }
    if (commonLanguage === null) {
      commonLanguage = matchedExpr.language;
    } else if (!languageUseEquals(commonLanguage, matchedExpr.language)) {
      allExactEqual = false;
    }
  }
  if (commonLanguage !== null && allExactEqual) {
    return commonLanguage;
  }
  if (allEnglish) {
    return { kind: 'language', tag: 'en' };
  }
  return { kind: 'undetermined' };
}

function resolveOccurrenceLifecycleStatus(
  expressionIds: readonly string[],
  expressionsById: ReadonlyMap<string, Expression>,
  conceptsById: ReadonlyMap<string, Concept>,
): ExportLifecycleStatus | null {
  if (expressionIds.length === 0) {
    return null;
  }
  let commonStatus: ExportLifecycleStatus | null = null;
  for (const exprId of expressionIds) {
    const matchedExpr = expressionsById.get(exprId);
    if (!matchedExpr) {
      return null;
    }
    const status = effectiveExpressionLifecycleStatus(matchedExpr, conceptsById);
    if (commonStatus === null) {
      commonStatus = status;
    } else if (commonStatus !== status) {
      return null;
    }
  }
  return commonStatus;
}

function resolveOccurrenceRole(
  expressionIds: readonly string[],
  expressionsById: ReadonlyMap<string, Expression>,
): ExpressionRole | null {
  if (expressionIds.length === 0) {
    return null;
  }
  let commonRole: ExpressionRole | null = null;
  for (const exprId of expressionIds) {
    const matchedExpr = expressionsById.get(exprId);
    if (!matchedExpr) {
      return null;
    }
    if (commonRole === null) {
      commonRole = matchedExpr.role;
    } else if (commonRole !== matchedExpr.role) {
      return null;
    }
  }
  return commonRole;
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

export function selectExportRows(
  snapshot: LibrarySnapshot,
  run: ExtractionRun | null,
  selection: ExportSelection,
): ExportRow[] {
  const rows: ExportRow[] = [];
  const includeInactive = selection.includeInactive ?? false;
  const conceptsById = new Map(snapshot.concepts.map((c) => [c.id, c]));

  if (selection.scope === 'library-concepts') {
    const activeTextAssertions = buildActiveTextAssertionIndex(snapshot.assertions);
    for (const concept of snapshot.concepts) {
      if (!includeInactive && !isConceptActive(concept)) {
        continue;
      }
      const matchingForms = snapshot.expressions
        .filter(
          (expr) =>
            expr.conceptId === concept.id &&
            (includeInactive || isExpressionActive(expr)) &&
            languageMatchesFilter(expr.language, selection.language),
        )
        .sort(compareDisplayExpression);

      if (matchingForms.length === 0) {
        // Inactive concepts (especially merged concepts whose expressions were moved to target.id)
        // may have zero direct expressions left. Project them via matching labels or, under
        // language='all', via a deterministic undetermined-language identifier without ever
        // inventing missing EN/TR translations.
        if (includeInactive && !isConceptActive(concept)) {
          const matchingLabels = concept.labels
            .filter((label) => languageMatchesFilter(label.language, selection.language))
            .sort((a, b) => compareCodeUnits(a.text, b.text));
          if (matchingLabels.length > 0) {
            const label = matchingLabels[0];
            rows.push({
              id: concept.id,
              conceptId: concept.id,
              text: label.text,
              language: formatLanguageUse(label.language),
              frequency: retainedConceptFrequency(snapshot, concept.id),
              state: 'unasserted',
              lifecycleStatus: concept.lifecycleStatus,
              role: null,
            });
          } else if (selection.language === 'all') {
            rows.push({
              id: concept.id,
              conceptId: concept.id,
              text: concept.mergedIntoConceptId
                ? `${concept.id} -> ${concept.mergedIntoConceptId}`
                : concept.id,
              language: 'undetermined',
              frequency: retainedConceptFrequency(snapshot, concept.id),
              state: 'unasserted',
              lifecycleStatus: concept.lifecycleStatus,
              role: null,
            });
          }
        }
        // Never invent missing EN/TR translations
        continue;
      }

      const display = matchingForms[0];
      const lifecycleStatus: ExportLifecycleStatus = isConceptActive(concept)
        ? display.lifecycleStatus
        : concept.lifecycleStatus;
      rows.push({
        id: concept.id,
        conceptId: concept.id,
        text: display.text,
        language: formatLanguageUse(display.language),
        frequency: retainedConceptFrequency(snapshot, concept.id),
        state: isExpressionProtectedInIndex(display, activeTextAssertions)
          ? 'user-confirmed'
          : 'unasserted',
        lifecycleStatus,
        role: display.role,
      });
    }
  } else if (selection.scope === 'library-expressions') {
    const activeTextAssertions = buildActiveTextAssertionIndex(snapshot.assertions);
    for (const expr of snapshot.expressions) {
      const parentConcept = conceptsById.get(expr.conceptId);
      const parentInactive = parentConcept !== undefined && !isConceptActive(parentConcept);
      if (!includeInactive && (!isExpressionActive(expr) || parentInactive)) {
        continue;
      }
      if (!languageMatchesFilter(expr.language, selection.language)) {
        continue;
      }
      const lifecycleStatus = effectiveExpressionLifecycleStatus(expr, conceptsById);
      rows.push({
        id: expr.id,
        conceptId: expr.conceptId,
        text: expr.text,
        language: formatLanguageUse(expr.language),
        frequency: retainedExpressionFrequency(snapshot, expr),
        state: isExpressionProtectedInIndex(expr, activeTextAssertions)
          ? 'user-confirmed'
          : 'unasserted',
        lifecycleStatus,
        role: expr.role,
      });
    }
  } else if (selection.scope === 'current-run') {
    if (!run) return [];

    const expressionsById = new Map(snapshot.expressions.map((e) => [e.id, e]));
    const groups = new Map<
      string,
      {
        id: string;
        conceptId: string | null;
        text: string;
        languageUse: LanguageUse;
        frequency: number;
        state: string;
        lifecycleStatus: ExportLifecycleStatus | null;
        role: ExpressionRole | null;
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

      const existing = groups.get(groupKey);
      if (existing) {
        existing.frequency += 1;
      } else {
        groups.set(groupKey, {
          id: `run:${occ.surface}:${occ.state}:${occ.resolvedConceptId ?? 'null'}:${sortedConceptIds || 'none'}`,
          conceptId: occ.resolvedConceptId,
          text: occ.surface,
          languageUse,
          frequency: 1,
          state: occ.state,
          lifecycleStatus: resolveOccurrenceLifecycleStatus(
            occ.expressionIds,
            expressionsById,
            conceptsById,
          ),
          role: resolveOccurrenceRole(occ.expressionIds, expressionsById),
        });
      }
    }

    for (const g of groups.values()) {
      rows.push({
        id: g.id,
        conceptId: g.conceptId,
        text: g.text,
        language: formatLanguageUse(g.languageUse),
        frequency: g.frequency,
        state: g.state,
        lifecycleStatus: g.lifecycleStatus,
        role: g.role,
      });
    }
  }

  return rows.sort((a, b) => compareExportRows(a, b, selection.sort));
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
          const role = row.role ?? '-';
          const lifecycle = row.lifecycleStatus ?? '-';
          return `${escapeTxtLine(row.text)}\t${escapeTxtLine(row.language)}\t${escapeTxtLine(row.state)}\t${freq}\t${escapeTxtLine(concept)}\t${escapeTxtLine(role)}\t${escapeTxtLine(lifecycle)}`;
        })
        .join('\n');

    case 'md': {
      const header = '| ID | Concept ID | Text | Language | Frequency | State | Role | Lifecycle Status |';
      const separator = '| --- | --- | --- | --- | --- | --- | --- | --- |';
      const body = rows.map(
        (row) =>
          `| ${escapeMarkdownCell(row.id)} | ${escapeMarkdownCell(row.conceptId)} | ${escapeMarkdownCell(row.text)} | ${escapeMarkdownCell(row.language)} | ${escapeMarkdownCell(row.frequency)} | ${escapeMarkdownCell(row.state)} | ${escapeMarkdownCell(row.role ?? null)} | ${escapeMarkdownCell(row.lifecycleStatus ?? null)} |`,
      );
      return [header, separator, ...body].join('\n');
    }

    case 'csv': {
      const header = 'id,conceptId,text,language,frequency,state,role,lifecycleStatus';
      const lines = rows.map((row) =>
        [
          escapeCsvCell(row.id),
          escapeCsvCell(row.conceptId),
          escapeCsvCell(row.text),
          escapeCsvCell(row.language),
          escapeCsvCell(row.frequency),
          escapeCsvCell(row.state),
          escapeCsvCell(row.role ?? null),
          escapeCsvCell(row.lifecycleStatus ?? null),
        ].join(','),
      );
      return [header, ...lines].join('\r\n');
    }

    case 'json':
      return JSON.stringify(
        {
          format: PRESENTATION_EXPORT_FORMAT,
          version: PRESENTATION_EXPORT_VERSION,
          rows,
        },
        null,
        2,
      );
  }
}
