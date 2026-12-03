import { deepFreeze } from './changes';
import {
  DELIMITED_INTAKE_LIMITS,
  DelimitedParseError,
  SyntheticImportPolicyError,
  computeRawBytesSha256,
  parseDelimitedText,
  verifyApprovedSyntheticImportBytes,
  type BlankLinePolicy,
  type DelimitedDelimiter,
  type RawDelimitedStage,
} from './delimited-intake';
import type { ReviewedStagedRow, StagedReviewEvaluation } from './staging-review';

/**
 * H12 / F09 — Bounded General CSV/TSV Synthetic Qualification Intake & Multi-Batch Planner
 *
 * Architectural boundary:
 * - While Gate G4 (real-data readiness) and S3 (general untrusted parser qualification) remain
 *   NOT READY, default product UI intake remains fail-closed behind the SHA-256 synthetic
 *   fixture allowlist (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`).
 * - For synthetic qualification and bounded general CSV/TSV verification, this module provides:
 *   1. Strict byte/UTF-16/row/column/cell pre-flight validation before full table staging.
 *   2. Explicit formula-injection inspection (`=`, `+`, `-`, `@`, `\t`, `\r`) and cell
 *      neutralization helper (`neutralizeCsvFormulaCell`).
 *   3. Deterministic multi-batch partitioning (`planBoundedDelimitedImportChunks`) so tables up
 *      to 1,000 rows that produce >250 operations are partitioned into ordered `<=250`-op atomic
 *      batches without splitting a concept creation from its initial expression or staged group.
 */

export const GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false as const;

export const FORMULA_TRIGGER_PREFIXES = Object.freeze(['=', '+', '-', '@', '\t', '\r'] as const);

export interface FormulaPrefixedCellFinding {
  readonly rowNumber: number;
  readonly columnIndex: number;
  readonly headerName: string;
  readonly leadingChar: string;
  readonly rawPreview: string;
}

export interface GeneralDelimitedQualificationOptions {
  readonly delimiter: DelimitedDelimiter;
  readonly blankLinePolicy?: BlankLinePolicy;
  readonly sourceName?: string;
  /**
   * Must be explicitly set to `true` in synthetic qualification contexts to stage
   * non-allowlisted synthetic CSV/TSV content. Default `false` enforces the SHA-256 allowlist.
   */
  readonly allowGeneralSyntheticQualification?: boolean;
}

export interface GeneralDelimitedStageReport {
  readonly stage: RawDelimitedStage;
  readonly mode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification';
  readonly formulaFindings: readonly FormulaPrefixedCellFinding[];
}

export interface BoundedImportRowChunk {
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly rowIds: readonly string[];
  readonly estimatedOperationCount: number;
}

export function isFormulaTriggerValue(value: string): boolean {
  if (!value || value.length === 0) return false;
  const first = value[0];
  return (
    first === '=' ||
    first === '+' ||
    first === '-' ||
    first === '@' ||
    first === '\t' ||
    first === '\r'
  );
}

/**
 * Neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) by prefixing a
 * single apostrophe (`'`) for human-readable CSV/TSV export projections while leaving stored
 * canonical terminology untouched.
 */
export function neutralizeCsvFormulaCell(value: string): string {
  if (!isFormulaTriggerValue(value)) return value;
  return `'${value}`;
}

export function inspectFormulaPrefixedCells(
  stage: RawDelimitedStage,
): readonly FormulaPrefixedCellFinding[] {
  const findings: FormulaPrefixedCellFinding[] = [];
  for (const row of stage.rows) {
    for (let colIdx = 0; colIdx < row.rawCells.length; colIdx += 1) {
      const cell = row.rawCells[colIdx] ?? '';
      if (isFormulaTriggerValue(cell)) {
        findings.push({
          rowNumber: row.rowNumber,
          columnIndex: colIdx,
          headerName: stage.headers[colIdx]?.rawName ?? `col_${colIdx}`,
          leadingChar: cell[0],
          rawPreview: cell.slice(0, 64),
        });
      }
    }
  }
  return deepFreeze(findings);
}

/**
 * Fail-closed intake entrypoint supporting both default SHA-256 allowlisted fixtures
 * and explicit bounded general synthetic qualification tables (up to 2 MiB, 1,000 rows,
 * 32 columns, 8,192 chars/cell).
 */
export async function stageBoundedGeneralSyntheticDelimitedInput(
  rawBytesOrText: Uint8Array | string,
  options: GeneralDelimitedQualificationOptions,
): Promise<GeneralDelimitedStageReport> {
  const bytes =
    typeof rawBytesOrText === 'string'
      ? new TextEncoder().encode(rawBytesOrText)
      : rawBytesOrText;

  if (bytes.byteLength > DELIMITED_INTAKE_LIMITS.maxFileBytes) {
    throw new DelimitedParseError(
      `Delimited input size (${bytes.byteLength.toLocaleString('en-US')} bytes) exceeds the 2 MiB (${DELIMITED_INTAKE_LIMITS.maxFileBytes.toLocaleString('en-US')} bytes) maximum limit and was rejected before decoding.`,
    );
  }

  const allowGeneral =
    Boolean(options.allowGeneralSyntheticQualification) || GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED;

  if (!allowGeneral) {
    const verified = await verifyApprovedSyntheticImportBytes(bytes);
    if (options.delimiter !== verified.fixture.delimiter) {
      throw new DelimitedParseError(
        `Approved synthetic fixture "${verified.fixture.name}" requires explicit delimiter "${verified.fixture.delimiter}".`,
      );
    }
    const stage = await parseDelimitedText(verified.fixture.rawText, {
      delimiter: options.delimiter,
      blankLinePolicy: options.blankLinePolicy,
      sourceName: options.sourceName ?? verified.fixture.filename,
      rawByteLength: bytes.byteLength,
      rawByteSha256: verified.rawByteSha256,
      approvedFixtureId: verified.fixture.id,
    });
    return deepFreeze({
      stage,
      mode: 'sha256-allowlisted-fixture',
      formulaFindings: inspectFormulaPrefixedCells(stage),
    });
  }

  let decodedText: string;
  try {
    decodedText =
      typeof rawBytesOrText === 'string'
        ? rawBytesOrText
        : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new DelimitedParseError(
      'Delimited input is not valid UTF-8 and was rejected fail-closed.',
    );
  }

  // Reject disallowed C0 control characters other than CR, LF, and TAB
  for (let i = 0; i < decodedText.length; i += 1) {
    const code = decodedText.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      throw new DelimitedParseError(
        `Delimited input contains disallowed control character (0x${code.toString(16).padStart(2, '0')}) at UTF-16 offset ${i}.`,
        1,
        i + 1,
      );
    }
  }

  const rawByteSha256 = await computeRawBytesSha256(bytes);
  const stage = await parseDelimitedText(decodedText, {
    delimiter: options.delimiter,
    blankLinePolicy: options.blankLinePolicy,
    sourceName: options.sourceName ?? 'synthetic-general-qualification.csv',
    rawByteLength: bytes.byteLength,
    rawByteSha256,
    approvedFixtureId: null,
  });

  if (stage.hasBlockingParseIssues) {
    const firstBlockingRow = stage.rows.find((r) => r.rowIssues.length > 0);
    const firstIssue = firstBlockingRow?.rowIssues[0];
    throw new DelimitedParseError(
      firstIssue?.message ?? 'Delimited table has blocking row structure issues.',
      firstBlockingRow?.startLine ?? 1,
      1,
    );
  }

  return deepFreeze({
    stage,
    mode: 'bounded-general-synthetic-qualification',
    formulaFindings: inspectFormulaPrefixedCells(stage),
  });
}

function estimateRowOperationCost(item: ReviewedStagedRow): number {
  if (item.decision.action === 'create-new-concept') {
    return 2; // createConcept + addExpression
  }
  if (
    item.decision.action === 'link-existing-concept' ||
    item.decision.action === 'link-staged-group'
  ) {
    return 1; // addExpression
  }
  return 0;
}

/**
 * Partitions a reviewed staging evaluation into ordered atomic chunks where each chunk
 * requires at most `maxAtomicOps` (default 250) ChangeOps and never splits rows sharing
 * the same `link-staged-group` key across different chunks.
 */
export function planBoundedDelimitedImportChunks(
  review: StagedReviewEvaluation,
  maxAtomicOps: number = DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
): readonly BoundedImportRowChunk[] {
  if (!review.canBuildProposal) {
    throw new SyntheticImportPolicyError(
      `Cannot plan import chunks while review has blocking reasons: ${review.blockingReasons.join(' ')}`,
      review.table.sourceRawByteSha256,
    );
  }

  const safeMaxOps = Math.max(2, Math.min(maxAtomicOps, DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations));

  // Group rows by shared staged groupKey when action is create-new-concept or link-staged-group
  const units: Array<{ readonly rowIds: string[]; readonly opCount: number }> = [];
  const groupedByKey = new Map<string, { rowIds: string[]; opCount: number }>();

  for (const item of review.rows) {
    const opCost = estimateRowOperationCost(item);
    if (opCost === 0) continue;

    const gk = item.row.groupKey;
    const usesGroup =
      gk !== null &&
      (item.decision.action === 'link-staged-group' ||
        item.decision.action === 'create-new-concept');

    if (usesGroup && gk) {
      let existing = groupedByKey.get(gk);
      if (!existing) {
        existing = { rowIds: [], opCount: 0 };
        groupedByKey.set(gk, existing);
        units.push(existing);
      }
      existing.rowIds.push(item.row.rowId);
      existing.opCount += opCost;
    } else {
      units.push({
        rowIds: [item.row.rowId],
        opCount: opCost,
      });
    }
  }

  if (units.length === 0) {
    return deepFreeze([]);
  }

  const rawChunks: Array<{ rowIds: string[]; opCount: number }> = [];
  let current: { rowIds: string[]; opCount: number } = { rowIds: [], opCount: 0 };

  for (const unit of units) {
    if (unit.opCount > safeMaxOps) {
      throw new DelimitedParseError(
        `A single concept group requires ${unit.opCount} operations, exceeding the ${safeMaxOps}-operation atomic batch limit.`,
      );
    }
    if (current.opCount + unit.opCount > safeMaxOps && current.rowIds.length > 0) {
      rawChunks.push(current);
      current = { rowIds: [], opCount: 0 };
    }
    current.rowIds.push(...unit.rowIds);
    current.opCount += unit.opCount;
  }

  if (current.rowIds.length > 0) {
    rawChunks.push(current);
  }

  const totalChunks = rawChunks.length;
  return deepFreeze(
    rawChunks.map((chunk, idx) => ({
      chunkIndex: idx,
      totalChunks,
      rowIds: chunk.rowIds,
      estimatedOperationCount: chunk.opCount,
    })),
  );
}
