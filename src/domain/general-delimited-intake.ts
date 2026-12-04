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

export interface ReviewedAdditiveImportBatchSpec {
  readonly batchIndex: number;
  readonly totalBatches: number;
  readonly rowIds: readonly string[];
  readonly actualOperationCount: number;
  readonly estimatedOperationCount: number;
  readonly groupKeys: readonly string[];
}

export type ControlledSyntheticQualificationPresetId =
  | 'synth-qual-multibatch-160groups-csv-v1'
  | 'synth-qual-multibatch-480ops-csv-v1'
  | 'synth-qual-edge-cases-tsv-v1';

export interface ControlledSyntheticQualificationPreset {
  readonly id: ControlledSyntheticQualificationPresetId;
  readonly name: string;
  readonly filename: string;
  readonly delimiter: DelimitedDelimiter;
  readonly description: string;
  readonly expectedRowCount: number;
  readonly expectedGroupCount: number;
  readonly rawText: string;
}

function buildSyntheticMultibatch160GroupsCsv(): string {
  const lines = [
    'concept_group,term_text,language_tag,expression_role,synthetic_reviewer_note',
  ];
  for (let i = 1; i <= 160; i += 1) {
    const code = String(i).padStart(3, '0');
    lines.push(
      `G${code},Synthetic receptor complex ${code} (CD4+/ATP),en,preferred,Synthetic qualification group ${code} primary EN`,
    );
    lines.push(
      `G${code},Sentetik reseptör kompleksi ${code} (İyon/Işık),tr,alternative,Sentetik doğrulama grubu ${code} TR eşanlamlı`,
    );
  }
  return lines.join('\n');
}

function buildSyntheticMultibatch480OpsCsv(): string {
  const lines = [
    'concept_group,term_text,language_tag,expression_role,synthetic_reviewer_note',
  ];
  for (let i = 1; i <= 160; i += 1) {
    const code = String(i).padStart(3, '0');
    lines.push(
      `G${code},Synthetic kinase cascade ${code},en,preferred,Synthetic 3-row group ${code} EN`,
    );
    lines.push(
      `G${code},Sentetik kinaz kaskadı ${code},tr,alternative,Sentetik 3-satır grup ${code} TR`,
    );
    lines.push(
      `G${code},SKC-${code},shared,abbreviation,Synthetic 3-row group ${code} abbreviation`,
    );
  }
  return lines.join('\n');
}

function buildSyntheticEdgeCasesTsv(): string {
  const lines = [
    'concept_group\tterm_text\tlanguage_tag\texpression_role\tsynthetic_audit_comment',
    'EG01\tCD4+ T lymphocyte\ten\tpreferred\tLegitimate internal plus sign',
    'EG01\tCD4+ T lenfosit\ttr\talternative\tTürkçe eşanlamlı terim',
    'EG02\tNa+/K+-ATPase pump\ten\tpreferred\tInternal plus and minus ion notation',
    'EG02\tTNF-α signaling pathway\ten\talternative\tGreek alpha and hyphen notation',
    'EG03\tİyon kanalı regülasyonu\ttr\tpreferred\tTurkish dotted capital İ',
    'EG03\tIşık mikroskobu ıslak yayma\ttr\talternative\tTurkish dotless I and ı',
    'EG04\t=SUM(A1:B2)+ATP hydrolysis\ten\tnonpreferred\tLeading equals formula-trigger prefix',
    'EG04\t+1.5 mM Ca2+ threshold\ten\talternative\tLeading plus formula-trigger prefix',
    'EG04\t-40 mV resting potential\ten\tpreferred\tLeading minus formula-trigger prefix',
    'EG04\t@synthetic_annotation_marker\tshared\tnonpreferred\tLeading at-sign formula-trigger prefix',
  ];
  return lines.join('\n');
}

export const CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS: readonly ControlledSyntheticQualificationPreset[] =
  deepFreeze([
    {
      id: 'synth-qual-multibatch-160groups-csv-v1',
      name: 'Generated Synthetic Multi-Batch Table (160 Groups / 320 Rows — 2 Batches)',
      filename: 'synthetic-qualification-multibatch-160groups.csv',
      delimiter: ',',
      description:
        'Application-generated 160-group (320-row) bilingual synthetic CSV table requiring 2 sequential reviewed batches (>250 operations) with an unmapped reviewer-note column.',
      expectedRowCount: 320,
      expectedGroupCount: 160,
      rawText: buildSyntheticMultibatch160GroupsCsv(),
    },
    {
      id: 'synth-qual-multibatch-480ops-csv-v1',
      name: 'Generated Synthetic Multi-Batch Table (160 Groups / 480 Rows — 3 Batches)',
      filename: 'synthetic-qualification-multibatch-480rows.csv',
      delimiter: ',',
      description:
        'Application-generated 160-group (480-row) trilingual/abbreviation synthetic CSV table requiring 3 sequential reviewed batches.',
      expectedRowCount: 480,
      expectedGroupCount: 160,
      rawText: buildSyntheticMultibatch480OpsCsv(),
    },
    {
      id: 'synth-qual-edge-cases-tsv-v1',
      name: 'Generated Synthetic Edge-Case & Formula-Guard Table (10 Rows — TSV)',
      filename: 'synthetic-qualification-edge-cases.tsv',
      delimiter: '\t',
      description:
        'Application-generated synthetic TSV table exercising spreadsheet formula prefixes (=, +, -, @), legitimate scientific +/- notation (CD4+, Na+/K+-ATPase, TNF-α), Turkish İ/I/ı/i, and unmapped columns.',
      expectedRowCount: 10,
      expectedGroupCount: 4,
      rawText: buildSyntheticEdgeCasesTsv(),
    },
  ]);

const CONTROLLED_PRESETS_BY_ID: ReadonlyMap<
  ControlledSyntheticQualificationPresetId,
  ControlledSyntheticQualificationPreset
> = new Map(CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS.map((preset) => [preset.id, preset]));

export function getControlledSyntheticQualificationPreset(
  presetId: string,
): ControlledSyntheticQualificationPreset {
  const preset = CONTROLLED_PRESETS_BY_ID.get(
    presetId as ControlledSyntheticQualificationPresetId,
  );
  if (!preset) {
    throw new SyntheticImportPolicyError(
      `Rejected unknown controlled synthetic qualification preset "${presetId}". Public or arbitrary user inputs cannot use the internal synthetic qualification generator.`,
      'unapproved-preset-id',
    );
  }
  return preset;
}

/**
 * Controlled internal entrypoint for application-owned deterministic synthetic qualification
 * presets. Public file uploads NEVER pass through this function and remain gated behind the
 * SHA-256 fixture allowlist (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`).
 */
export async function stageControlledSyntheticQualificationPreset(
  presetId: string,
  options?: { readonly blankLinePolicy?: BlankLinePolicy },
): Promise<GeneralDelimitedStageReport & { readonly preset: ControlledSyntheticQualificationPreset }> {
  const preset = getControlledSyntheticQualificationPreset(presetId);
  const report = await stageBoundedGeneralSyntheticDelimitedInput(preset.rawText, {
    delimiter: preset.delimiter,
    blankLinePolicy: options?.blankLinePolicy ?? 'skip',
    sourceName: preset.filename,
    allowGeneralSyntheticQualification: true,
  });
  return deepFreeze({
    ...report,
    preset,
  });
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

/**
 * Computes actual ChangeOp-verified batch specifications for single-batch (`<= 250` actual ops)
 * and reviewed sequential multi-batch (`> 250` actual ops) additive import workflows.
 *
 * Guarantees:
 * - Preserves single-batch parity whenever total actual ChangeOps across remaining actionable
 *   rows is `<= maxAtomicOps` (default 250), unless an indivisible group exceeds `maxAtomicOps`.
 * - Never splits `create-new-concept` from its dependent `link-staged-group` rows.
 * - Fails closed if any single indivisible group requires `> maxAtomicOps` operations.
 * - Optional `excludeCommittedRowIds` filters out rows already committed in earlier batches.
 */
export function planReviewedAdditiveImportBatches(
  review: StagedReviewEvaluation,
  options?: {
    readonly maxAtomicOps?: number;
    readonly excludeCommittedRowIds?: ReadonlySet<string>;
  },
): readonly ReviewedAdditiveImportBatchSpec[] {
  if (!review.canBuildProposal) {
    throw new SyntheticImportPolicyError(
      `Cannot plan import batches while review has blocking reasons: ${review.blockingReasons.join(' ')}`,
      review.table.sourceRawByteSha256,
    );
  }

  const safeMaxOps = Math.max(
    1,
    Math.min(
      options?.maxAtomicOps ?? DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
      DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
    ),
  );
  const committedSet = options?.excludeCommittedRowIds;

  interface GroupUnit {
    rowIds: string[];
    actualOpCount: number;
    estimatedOpCount: number;
    groupKey: string | null;
  }

  const units: GroupUnit[] = [];
  const groupedByKey = new Map<string, GroupUnit>();

  for (const item of review.rows) {
    if (committedSet?.has(item.row.rowId)) continue;
    if (!item.isActionableOperation) continue;

    const estCost = estimateRowOperationCost(item);
    if (estCost === 0) continue;
    const actualCost = 1; // 1 ChangeOp per actionable row (createConcept or addExpression)

    const gk = item.row.groupKey;
    const usesGroup =
      gk !== null &&
      (item.decision.action === 'link-staged-group' ||
        item.decision.action === 'create-new-concept');

    if (usesGroup && gk) {
      let existing = groupedByKey.get(gk);
      if (!existing) {
        existing = {
          rowIds: [],
          actualOpCount: 0,
          estimatedOpCount: 0,
          groupKey: gk,
        };
        groupedByKey.set(gk, existing);
        units.push(existing);
      }
      existing.rowIds.push(item.row.rowId);
      existing.actualOpCount += actualCost;
      existing.estimatedOpCount += estCost;
    } else {
      units.push({
        rowIds: [item.row.rowId],
        actualOpCount: actualCost,
        estimatedOpCount: estCost,
        groupKey: null,
      });
    }
  }

  if (units.length === 0) {
    return deepFreeze([]);
  }

  for (const unit of units) {
    if (unit.actualOpCount > safeMaxOps || (unit.groupKey !== null && unit.estimatedOpCount > safeMaxOps)) {
      throw new DelimitedParseError(
        `A single concept group${unit.groupKey ? ` ("${unit.groupKey}")` : ''} requires ${Math.max(unit.actualOpCount, unit.estimatedOpCount)} operations, exceeding the ${safeMaxOps}-operation atomic batch limit.`,
      );
    }
  }

  const totalActualOps = units.reduce((sum, u) => sum + u.actualOpCount, 0);
  const totalEstimatedOps = units.reduce((sum, u) => sum + u.estimatedOpCount, 0);

  // Single-batch parity: when all actionable rows require <= 250 actual ChangeOps, keep in one batch
  if (totalActualOps <= safeMaxOps) {
    const allRowIds = units.flatMap((u) => u.rowIds);
    const allGroupKeys = units
      .map((u) => u.groupKey)
      .filter((gk): gk is string => gk !== null);
    return deepFreeze([
      {
        batchIndex: 0,
        totalBatches: 1,
        rowIds: allRowIds,
        actualOperationCount: totalActualOps,
        estimatedOperationCount: totalEstimatedOps,
        groupKeys: allGroupKeys,
      },
    ]);
  }

  // Multi-batch partitioning (> 250 actual ChangeOps):
  // Partition ordered indivisible units so each batch has actualOpCount <= safeMaxOps
  // and (for grouped units) estimatedOpCount <= safeMaxOps.
  const rawBatches: Array<{
    rowIds: string[];
    actualOpCount: number;
    estimatedOpCount: number;
    groupKeys: string[];
  }> = [];
  let current = {
    rowIds: [] as string[],
    actualOpCount: 0,
    estimatedOpCount: 0,
    groupKeys: [] as string[],
  };

  for (const unit of units) {
    const exceedsActual = current.actualOpCount + unit.actualOpCount > safeMaxOps;
    const exceedsEstimatedForGroup =
      unit.groupKey !== null && current.estimatedOpCount + unit.estimatedOpCount > safeMaxOps;

    if ((exceedsActual || exceedsEstimatedForGroup) && current.rowIds.length > 0) {
      rawBatches.push(current);
      current = {
        rowIds: [],
        actualOpCount: 0,
        estimatedOpCount: 0,
        groupKeys: [],
      };
    }

    current.rowIds.push(...unit.rowIds);
    current.actualOpCount += unit.actualOpCount;
    current.estimatedOpCount += unit.estimatedOpCount;
    if (unit.groupKey !== null) {
      current.groupKeys.push(unit.groupKey);
    }
  }

  if (current.rowIds.length > 0) {
    rawBatches.push(current);
  }

  const totalBatches = rawBatches.length;
  return deepFreeze(
    rawBatches.map((b, idx) => ({
      batchIndex: idx,
      totalBatches,
      rowIds: b.rowIds,
      actualOperationCount: b.actualOpCount,
      estimatedOperationCount: b.estimatedOpCount,
      groupKeys: b.groupKeys,
    })),
  );
}

