import { deepFreeze } from '@/domain/changes';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { compareCodeUnits, formatLanguageUse } from '@/domain/schema';
import { searchPhrasebank, type PhraseSearchFilters } from './phrasebank-discovery';

export type PhrasebankPresentationFormat = 'csv' | 'md' | 'txt';

export interface PhrasebankExportLossReport {
  readonly notRecoverableBackup: true;
  readonly notTbxOrTmx: true;
  readonly exportedVariantRows: number;
  readonly omittedRuleCount: number;
  readonly omittedProfileCount: number;
  readonly omittedBatchAuditCount: number;
  readonly lostFields: readonly string[];
  readonly disclosure: string;
}

export interface PhrasebankPresentationExportResult {
  readonly format: PhrasebankPresentationFormat;
  readonly filename: string;
  readonly mimeType: string;
  readonly content: string;
  readonly rowCount: number;
  readonly lossReport: PhrasebankExportLossReport;
}

/**
 * Spreadsheet formula-injection protection matching WP01/WP03 exchange.ts policy:
 * neutralizes leading =, +, -, @, tab, CR without mutating stored data.
 */
function escapeCsvCellSafe(value: string | null | undefined): string {
  const raw = value ?? '';
  const formulaSafe = /^[ \t\r\n]*[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

function escapeMarkdownCellSafe(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, '<br>');
}

function escapeTxtFieldSafe(value: string | null | undefined): string {
  return (value ?? '').replace(/\t/g, ' ').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

/**
 * Deterministic CSV, Markdown, and TXT presentation exports for Phrasebank entries (WP05 P6).
 * Explicitly NOT a recoverable backup and NOT TBX/TMX interchange. Always returns an explicit
 * loss report enumerating omitted editorial rules, profiles, revision metadata, and audit history.
 */
export function exportPhrasebankPresentation(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  format: PhrasebankPresentationFormat,
  filters: PhraseSearchFilters = {},
  nowIso?: string,
): PhrasebankPresentationExportResult {
  const search = searchPhrasebank(snapshot, { ...filters, includeArchived: filters.includeArchived ?? false });

  interface FlatVariantRow {
    readonly phraseId: string;
    readonly variantId: string;
    readonly kind: string;
    readonly section: string;
    readonly rhetoricalFunction: string;
    readonly register: string;
    readonly language: string;
    readonly role: string;
    readonly equivalenceKind: string;
    readonly text: string;
    readonly grammaticalPattern: string;
    readonly usageRestrictions: string;
  }

  const rows: FlatVariantRow[] = [];
  for (const entry of search.items) {
    for (const variant of entry.variants) {
      rows.push({
        phraseId: entry.phrase.id,
        variantId: variant.id,
        kind: entry.phrase.kind,
        section: entry.phrase.section,
        rhetoricalFunction: entry.phrase.rhetoricalFunction,
        register: entry.phrase.register,
        language: formatLanguageUse(variant.language),
        role: variant.role,
        equivalenceKind: entry.phrase.equivalenceKind,
        text: variant.text,
        grammaticalPattern: entry.phrase.grammaticalPattern ?? '',
        usageRestrictions: entry.phrase.usageRestrictions ?? '',
      });
    }
  }

  rows.sort((a, b) => {
    const bySec = compareCodeUnits(a.section, b.section);
    if (bySec !== 0) return bySec;
    const byText = compareCodeUnits(a.text, b.text);
    if (byText !== 0) return byText;
    return compareCodeUnits(a.variantId, b.variantId);
  });

  let content: string;
  let mimeType: string;

  if (format === 'csv') {
    const header =
      'phraseId,variantId,kind,section,rhetoricalFunction,register,language,role,equivalenceKind,text,grammaticalPattern,usageRestrictions';
    const body = rows.map((r) =>
      [
        escapeCsvCellSafe(r.phraseId),
        escapeCsvCellSafe(r.variantId),
        escapeCsvCellSafe(r.kind),
        escapeCsvCellSafe(r.section),
        escapeCsvCellSafe(r.rhetoricalFunction),
        escapeCsvCellSafe(r.register),
        escapeCsvCellSafe(r.language),
        escapeCsvCellSafe(r.role),
        escapeCsvCellSafe(r.equivalenceKind),
        escapeCsvCellSafe(r.text),
        escapeCsvCellSafe(r.grammaticalPattern),
        escapeCsvCellSafe(r.usageRestrictions),
      ].join(','),
    );
    content = [header, ...body].join('\r\n');
    mimeType = 'text/csv;charset=utf-8';
  } else if (format === 'md') {
    const header =
      '| Phrase ID | Section | Rhetorical Function | Language | Role | Equivalence | Text | Pattern |';
    const sep = '| --- | --- | --- | --- | --- | --- | --- | --- |';
    const body = rows.map(
      (r) =>
        `| ${escapeMarkdownCellSafe(r.phraseId)} | ${escapeMarkdownCellSafe(r.section)} | ${escapeMarkdownCellSafe(r.rhetoricalFunction)} | ${escapeMarkdownCellSafe(r.language)} | ${escapeMarkdownCellSafe(r.role)} | ${escapeMarkdownCellSafe(r.equivalenceKind)} | ${escapeMarkdownCellSafe(r.text)} | ${escapeMarkdownCellSafe(r.grammaticalPattern)} |`,
    );
    content = [header, sep, ...body].join('\n');
    mimeType = 'text/markdown;charset=utf-8';
  } else {
    content = rows
      .map((r) =>
        [
          escapeTxtFieldSafe(r.section),
          escapeTxtFieldSafe(r.rhetoricalFunction),
          escapeTxtFieldSafe(r.language),
          escapeTxtFieldSafe(r.role),
          escapeTxtFieldSafe(r.text),
        ].join('\t'),
      )
      .join('\n');
    mimeType = 'text/plain;charset=utf-8';
  }

  const stamp = (nowIso ?? new Date().toISOString()).replace(/[:.]/g, '-');
  const filename = `termforge-phrasebank-presentation-rev${snapshot.workspaceRevision}-${stamp}.${format}`;

  const lostFields = [
    'editorialRules (all declarative rules omitted from flat phrase presentation export)',
    'editorialProfiles (profile definitions and rule bindings omitted)',
    'workspaceRevision / entity revisions / timestamps / appliedBatchIds',
    'equivalenceNote, relatedCanonicalConceptIds, sourceMarker, variant usageNote',
    'SHA-256 tamper integrity envelope',
  ];

  return deepFreeze({
    format,
    filename,
    mimeType,
    content,
    rowCount: rows.length,
    lossReport: {
      notRecoverableBackup: true,
      notTbxOrTmx: true,
      exportedVariantRows: rows.length,
      omittedRuleCount: snapshot.rules.length,
      omittedProfileCount: snapshot.profiles.length,
      omittedBatchAuditCount: snapshot.appliedBatchIds.length,
      lostFields,
      disclosure:
        'Presentation export ONLY (NOT a recoverable backup and NOT TBX/TMX interchange). Use "Save portable workspace JSON" to preserve full Phrasebank & Editorial state across reloads.',
    },
  });
}
