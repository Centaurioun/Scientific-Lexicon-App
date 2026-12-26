import {
  formatLanguageUse,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import type {
  FieldProposal,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import {
  computeStagedRowReviewTargetDigestSync,
  getPrimaryDisplaySurface,
  isProtectedScientificSymbolSurface,
  type StagedCollectionRow,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';
import { deepFreeze } from '@/domain/changes';
import type {
  CanonicalCandidateMatchEvidence,
  CrossCollectionMatchEvidence,
  IntraCollectionMatchEvidence,
  OptionalLocalSemanticSuggestion,
  ReconciliationFieldDiff,
  StagedRowReconciliationResult,
  StagingCollectionReconciliationReport,
  StagingReconciliationClassification,
  StagingReconciliationCounts,
} from './staging-reconciliation/contracts';
import { reconcileStagingCollectionCore } from './staging-reconciliation/matching';

/**
 * TF-AI-01 G04 — Local Reconciliation Engine & G05 Shared Review Adapter Boundary
 *
 * Pure O(N + M) indexed local comparison engine across:
 * 1. Within the active Staging Collection (intra-collection duplicates, conflicting groups, homonyms).
 * 2. Against the current Canonical Lexicon (`LibrarySnapshot`) using conservative
 *    language/case/symbol-aware matching (preserving p53/P53, Co/CO, CD4+/CD4++, TNF-α, İ/I/ı/i).
 * 3. Against explicitly selected other Staging Collections (`compareCollections`).
 * 4. Optional compatible local semantic advisory suggestions (strictly advisory, no model
 *    auto-download, no external AI, no canonical semantic index pollution).
 *
 * Matching text NEVER proves identical scientific meaning.
 * Never merges, overwrites, links, rejects, deletes, or writes canonical data automatically.
 */

export type {
  CanonicalCandidateMatchEvidence,
  CrossCollectionMatchEvidence,
  IntraCollectionMatchEvidence,
  OptionalLocalSemanticSuggestion,
  ReconciliationFieldDiff,
  StagedRowReconciliationResult,
  StagingCollectionReconciliationReport,
  StagingReconciliationClassification,
  StagingReconciliationCounts,
};

/**
 * Pure O(N + M) local reconciliation engine for G04.
 * Runs completely offline without external AI, model auto-downloads, or canonical mutations.
 */
export function reconcileStagingCollection(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly compareCollections?: readonly StagingCollectionRecord[];
  readonly optionalSemanticSuggestions?: readonly OptionalLocalSemanticSuggestion[];
}): StagingCollectionReconciliationReport {
  return reconcileStagingCollectionCore(params);
}

/**
 * Clean G05 Adapter Boundary: projects a reconciled G04 `StagedCollectionRow` into the
 * established `SharedReviewTargetEvaluation` contract (`sourceKind: 'staging-collection'`).
 *
 * Strictly read-only projection in G04: performs ZERO AI execution and ZERO canonical writes.
 */
export function projectStagedRowToSharedReviewTarget(params: {
  readonly collection: StagingCollectionRecord;
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly snapshot: LibrarySnapshot;
}): SharedReviewTargetEvaluation {
  const { collection, row, reconciliation, snapshot } = params;
  const targetId = `${collection.collectionId}::${row.rowId}`;

  const suitabilityMap: Record<StagingReconciliationClassification, SuitabilityClassification> = {
    'exact-potential-overlap': 'possible-duplicate',
    'imported-less-complete': 'possible-duplicate',
    'imported-more-complete': 'suitable',
    'conflicting-field-values': 'context-dependent',
    'ambiguous-multi-concept-match': 'context-dependent',
    'possible-homonym': 'context-dependent',
    'potentially-new': 'suitable',
    'invalid-or-incomplete': 'possibly-non-term',
  };

  const fieldProposals: FieldProposal[] = reconciliation.fieldDiffs
    .filter((d) => d.status !== 'both-empty')
    .map((d) => ({
      proposalId: `${targetId}::${d.fieldKind}`,
      targetId,
      fieldKind: d.fieldKind,
      fieldLabel: d.fieldLabel,
      originalValue: d.existingValue,
      proposedValue: d.stagedValue,
      status:
        d.status === 'conflict'
          ? 'conflict-flagged'
          : d.status === 'matched' || d.status === 'missing-in-staged'
            ? 'kept-existing'
            : 'proposed',
      coveredByReview: false,
      rationale: reconciliation.rationale,
      hasConflict: d.status === 'conflict' || reconciliation.inactiveCanonicalTarget,
      isProtectedNotation:
        isProtectedScientificSymbolSurface(d.stagedValue) ||
        isProtectedScientificSymbolSurface(d.existingValue),
      ...(d.status === 'conflict'
        ? {
            conflictReason: `Staged "${d.stagedValue}" conflicts with existing "${d.existingValue}".`,
          }
        : {}),
      ...(reconciliation.primaryTargetConceptId
        ? { targetConceptId: reconciliation.primaryTargetConceptId }
        : {}),
      humanDecision: 'pending',
    }));

  const displaySurface = getPrimaryDisplaySurface(row.workingValues);
  const languageTag =
    row.workingValues.languageTag === 'tr'
      ? 'tr'
      : row.workingValues.languageTag === 'en-GB'
        ? 'en-GB'
        : row.workingValues.languageTag === 'en-US'
          ? 'en-US'
          : 'en';

  const recommendedAction =
    reconciliation.classification === 'invalid-or-incomplete'
      ? 'dismiss-noise'
      : reconciliation.primaryTargetConceptId
        ? 'approve-link-existing'
        : 'approve-create-concept';

  const sourceReceipt = collection.sources.find((s) => s.sourceId === row.sourceId);
  const perRowDigest = computeStagedRowReviewTargetDigestSync({
    collectionId: collection.collectionId,
    collectionGeneration: collection.collectionGeneration,
    sourceId: row.sourceId,
    mappingDigest: sourceReceipt?.mappingDigest ?? '',
    row,
  });

  return {
    identity: {
      sourceKind: 'staging-collection',
      targetId,
      libraryGeneration: snapshot.libraryGeneration,
      baseLibraryRevision: snapshot.libraryRevision,
      contentDigest: perRowDigest,
      sourceRunId: collection.collectionId,
      sourceTextDigest: `${collection.collectionGeneration}:${sourceReceipt?.mappingDigest ?? 'none'}`,
    },
    displaySurface,
    normalizedSurface: displaySurface.trim().toLowerCase(),
    languageTag,
    occurrenceCount: 1,
    representativeOccurrenceId: row.rowId,
    contextSnippet: row.workingValues.definition ?? row.workingValues.notes ?? row.sourceName,
    recommendedAction,
    objective: 'fill-missing',
    deepReview: false,
    providerId: 'manual-packet',
    modelId: 'g04-local-reconciler-v1',
    suitability: {
      targetId,
      classification: suitabilityMap[reconciliation.classification],
      rationale: reconciliation.rationale,
      independentOfEnrichment: true,
      humanDecision: 'pending',
      ...(reconciliation.primaryTargetConceptId
        ? { duplicateTargetConceptId: reconciliation.primaryTargetConceptId }
        : {}),
    },
    fieldProposals,
    requestedFields: ['en-expression', 'tr-expression', 'abbreviation', 'subject-field', 'definition'],
    coveredFields: [],
    isFullyFieldCovered: false,
    hasAnyConflict:
      reconciliation.conflictingFields.length > 0 ||
      reconciliation.hasConflictingGroup ||
      reconciliation.inactiveCanonicalTarget,
    isProtected: reconciliation.protectedNotation,
    humanTargetStatus: 'awaiting-review',
    canonicalApplicationStatus: 'staged',
  };
}

// --- Controlled G04 Synthetic Fixtures & Multi-File 2,000-Row Scale Generator ---

export const G04_SCIENTIFIC_CASES_FIXTURE_ID = 'g04-synth-scientific-reconciliation-cases-v1' as const;

export const G04_SCIENTIFIC_CASES_CSV_TEXT = [
  'concept_group,en_expression,tr_expression,abbreviation,subject_field,definition,notes',
  // Case A: Exact potential overlap (EN + TR + abbr + subject match canonical)
  'G04-A,Clinical attachment loss,Klinik ataşman kaybı,CAL,Periodontology,Loss of periodontal connective tissue attachment,Case A exact overlap',
  // Case B: Less complete imported record (EN only where canonical has EN + TR + CAL + Periodontology)
  'G04-B,Clinical attachment loss,,,,,Case B less complete imported record',
  // Case C: More complete imported record (canonical has EN + TR; imported adds GCF + Periodontology)
  'G04-C,Gingival crevicular fluid,Dişeti oluğu sıvısı,GCF,Periodontology,Inflammatory exudate collected from the gingival sulcus,Case C complementary fields',
  // Case D: Conflicting Turkish translation
  'G04-D,Clinical attachment loss,Klinik bağlantı kaybı,CAL,Periodontology,,Case D conflicting Turkish translation',
  // Case E: Ambiguous abbreviation (CAL matches both Clinical attachment loss and Clinical attachment level)
  'G04-E,,,CAL,Periodontology,,Case E ambiguous abbreviation CAL',
  // Case F: Potentially new concept (no canonical match)
  'G04-F,Supracrestal tissue attachment,Suprakrestal doku ataşmanı,STA,Periodontology,Combined dimension of junctional epithelium and supracrestal connective tissue attachment,Case F potentially new',
  // Turkish-only record
  'G04-TR-ONLY,,Dişeti çekilmesi,,Periodontoloji,Dişeti kenarının mine-sement sınırının apikaline yer değiştirmesi,Turkish-only scientific record',
  // Protected scientific notation pairs (distinct from p53 / Co / CD4+ in canonical)
  'G04-P53-PROT,P53,,,Molecular oncology,Tumor protein P53 (distinct case from p53 gene symbol),Protected case P53',
  'G04-CO-GAS,CO,Karbon monoksit,CO,Toxicology,Carbon monoxide (distinct from Co cobalt symbol),Protected symbol CO',
  'G04-CD4PP,CD4++,,,Immunology,High-density CD4++ T cell subset (distinct from CD4+),Protected CD4++',
  'G04-TNF,TNF-α,Tümör nekroz faktörü alfa,TNF-α,Immunology,,Protected Greek TNF-α',
  'G04-TR-DOT,İnflamasyon belirteci,Işık mikroskobu / ıslak yayma,,Histoloji,,Turkish İ/I/ı/i preservation',
  // Formula-like inert cell
  'G04-FORM,=SUM(A1:B2)+TNF-α,,,Biochemistry,,Inert formula-leading literal string',
  // Intra-collection duplicate (exact repeat of Case F)
  'G04-F-DUP,Supracrestal tissue attachment,Suprakrestal doku ataşmanı,STA,Periodontology,,Intra-collection duplicate of Case F',
  // Conflicting group (two rows sharing G04-CONFLICT-GRP with different translations)
  'G04-CONFLICT-GRP,Alveolar bone resorption,Alveoler kemik rezorpsiyonu,,Periodontology,,Group conflict row 1',
  'G04-CONFLICT-GRP,Alveolar bone resorption,Alveoler kemik erimesi,,Periodontology,,Group conflict row 2',
].join('\n');

export interface G04SyntheticScaleFile {
  readonly fileIndex: number;
  readonly filename: string;
  readonly delimiter: ',';
  readonly rowCount: number;
  readonly rawText: string;
}

/**
 * Generates a deterministic 2,000-row synthetic reconciliation workload partitioned across
 * 3 individually bounded files (700 + 700 + 600 = 2,000 rows; each <= 1,000 rows & < 2 MiB)
 * with exact verifiable distribution against a matching synthetic baseline Lexicon:
 * - 300 exact potential overlaps
 * - 100 more-complete (complementary) records
 * - 70 conflicting-translation records
 * - 30 ambiguous multi-concept abbreviation records
 * - 1,500 potentially new records
 */
export function buildG04Synthetic2000RowWorkload(): {
  readonly files: readonly G04SyntheticScaleFile[];
  readonly expectedCounts: {
    readonly totalRows: 2000;
    readonly exactOverlap: 300;
    readonly moreComplete: 100;
    readonly conflicting: 70;
    readonly ambiguous: 30;
    readonly potentiallyNew: 1500;
  };
} {
  const header = 'concept_group,en_expression,tr_expression,abbreviation,subject_field,definition';
  const allDataLines: string[] = [];

  // 1..300: Exact potential overlaps
  for (let i = 1; i <= 300; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `OV-${code},Synthetic exact term ${code},Sentetik tam terim ${code},SET${code},Biomedical Engineering,Synthetic overlap definition ${code}`,
    );
  }

  // 301..400 (100): More complete / complementary records (Lexicon has EN + TR only; staged adds Abbr + Subject)
  for (let i = 1; i <= 100; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `CP-${code},Synthetic complementary term ${code},Sentetik tamamlayıcı terim ${code},SCT${code},Clinical Immunology,`,
    );
  }

  // 401..470 (70): Conflicting Turkish translation
  for (let i = 1; i <= 70; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `CF-${code},Synthetic conflict term ${code},Alternatif çakışan çeviri ${code},,,`,
    );
  }

  // 471..500 (30): Ambiguous abbreviations (each AMBxxxx exists on TWO distinct canonical concepts)
  for (let i = 1; i <= 30; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(`AM-${code},,,AMB${code},Periodontology,`);
  }

  // 501..2000 (1,500): Potentially new records
  for (let i = 1; i <= 1500; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `NW-${code},Synthetic novel scientific term ${code},Sentetik yeni bilimsel terim ${code},SNT${code},Translational Medicine,`,
    );
  }

  const slices: Array<{ filename: string; rows: string[] }> = [
    { filename: 'g04-synth-scale-part1-700.csv', rows: allDataLines.slice(0, 700) },
    { filename: 'g04-synth-scale-part2-700.csv', rows: allDataLines.slice(700, 1400) },
    { filename: 'g04-synth-scale-part3-600.csv', rows: allDataLines.slice(1400, 2000) },
  ];

  const files: G04SyntheticScaleFile[] = slices.map((s, idx) => ({
    fileIndex: idx + 1,
    filename: s.filename,
    delimiter: ',',
    rowCount: s.rows.length,
    rawText: [header, ...s.rows].join('\n'),
  }));

  return deepFreeze({
    files,
    expectedCounts: {
      totalRows: 2000,
      exactOverlap: 300,
      moreComplete: 100,
      conflicting: 70,
      ambiguous: 30,
      potentiallyNew: 1500,
    },
  });
}

/**
 * Helper summarizing which canonical expressions belong to a matched concept for clean UI display.
 */
export function formatCanonicalSummaryLabel(match: CanonicalCandidateMatchEvidence): string {
  const parts: string[] = [match.preferredLabel];
  if (match.canonicalTrExpressions.length > 0) {
    parts.push(`TR: ${match.canonicalTrExpressions[0]}`);
  }
  if (match.canonicalAbbreviations.length > 0) {
    parts.push(`[${match.canonicalAbbreviations.join(', ')}]`);
  }
  if (match.isInactiveTarget) {
    parts.push(`(${match.conceptLifecycleStatus})`);
  }
  return parts.join(' · ');
}

export function formatLanguageUseCompact(lang: LanguageUse | null): string {
  if (!lang) return '—';
  return formatLanguageUse(lang);
}
