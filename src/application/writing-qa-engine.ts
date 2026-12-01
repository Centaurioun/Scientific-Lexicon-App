import { AHOCORASICK_TABLE_ADAPTER_VERSION } from '@/adapters/matching/registered-matcher';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import {
  runEditorialAndPhraseQaCheck,
  type LoadedWp06EditorialPolicy,
} from '@/application/writing-qa-editorial';
import {
  parseQaDocument,
  runTerminologyQaCheck,
  scanProtectedCanonicalCoverage,
  type ProtectedCoverageLimits,
} from '@/application/writing-qa-terminology';
import { analyzeTurkishMorphologyAndExact } from '@/application/turkish-morphology';
import { tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  compareQaFindings,
  computeAuditInputDigest,
  parseQaAuditRequest,
  parseQaAuditResult,
  parseQaFinding,
  WRITING_QA_ENGINE_VERSION,
  WRITING_QA_LIMITS,
  WRITING_QA_NO_SCORE_DISCLOSURE,
  WRITING_QA_SCHEMA_VERSION,
  type QaAuditRequest,
  type QaAuditResult,
  type QaCheckCoverage,
  type QaCheckId,
  type QaFinding,
  type QaGlossaryEntry,
  type QaPhraseReference,
  type QaProtectedCoverage,
} from '@/domain/writing-qa';

export interface RunScientificWritingQaInput {
  readonly request: QaAuditRequest;
  readonly snapshot: LibrarySnapshot | null;
  readonly policy: LoadedWp06EditorialPolicy | null;
  readonly auditedAt?: string;
  readonly signal?: AbortSignal;
  /** Optional WP07/B1-05 bridge; disabled by default to keep WP06 outputs unchanged. */
  readonly enableTurkishMorphologyAdvisories?: boolean;
  /** Optional B1-06/B1-07 English advisory morphology; disabled by default. */
  readonly enableEnglishAdvisoryMorphology?: boolean;
  /** Optional B1-09 academic Markdown exclusion (md-academic-v1); disabled by default. */
  readonly enableAcademicMarkupExclusion?: boolean;
  /** Optional B1-02 protected coverage budget override for fail-closed verification. */
  readonly protectedCoverageLimits?: Partial<ProtectedCoverageLimits>;
}

const DEFAULT_LIMITATIONS: readonly string[] = Object.freeze([
  'Session-only deterministic advisory checks; all inputs and findings clear on reload and zero canonical writes occur.',
  'No scientific accuracy, translation quality, or grammar score is produced (G4 NOT READY, G5 NOT ESTABLISHED).',
  'Turkish morphological inflection, lemmatization, and deep NLP are intentionally deferred to WP07.',
  'Markdown code fences, inline code, and link destinations are conservatively excluded from text scanning.',
  'DOCX, PDF, XML/TBX/TMX, and external network/AI lookups are out of scope.',
]);

export async function runScientificWritingQaAudit(
  input: RunScientificWritingQaInput,
): Promise<QaAuditResult> {
  if (input.signal?.aborted) {
    throw new DOMException('Scientific Writing QA audit aborted.', 'AbortError');
  }

  const req = parseQaAuditRequest(input.request);
  const inputDigest = await computeAuditInputDigest(req);
  const auditedAt = input.auditedAt ?? new Date().toISOString();
  const enabled = new Set<QaCheckId>(req.enabledChecks);

  const coverage: QaCheckCoverage[] = [];
  const allFindings: QaFinding[] = [];
  let scopedGlossary: readonly QaGlossaryEntry[] = [];
  let phraseReferences: readonly QaPhraseReference[] = [];
  let selectedExpressionCount = 0;
  let excludedExpressionCount = 0;
  let parserVersion =
    req.format === 'markdown'
      ? input.enableAcademicMarkupExclusion
        ? 'md-academic-v1'
        : 'md-conservative-v1'
      : 'txt-utf8-v1';
  let matcherVersion = AHOCORASICK_TABLE_ADAPTER_VERSION;
  let incomplete = false;
  let incompleteReason: string | null = null;
  let protectedCoverage: QaProtectedCoverage = {
    status: input.snapshot ? 'complete' : 'unavailable',
    protectedExpressionCount: 0,
    protectedSpanCount: 0,
    maxProtectedExpressions:
      input.protectedCoverageLimits?.maxProtectedExpressions ??
      WRITING_QA_LIMITS.maxProtectedExpressions,
    maxProtectedSpanOccurrences:
      input.protectedCoverageLimits?.maxProtectedSpanOccurrences ??
      WRITING_QA_LIMITS.maxProtectedSpanOccurrences,
    reason: input.snapshot
      ? null
      : 'Canonical terminology library snapshot is unavailable; protected user-confirmed expression coverage cannot be verified.',
  };

  const remainingBudget = (): number => Math.max(0, req.maxFindings - allFindings.length);

  if (req.mode === 'single-document') {
    const text = req.singleText ?? '';
    const parsedDocument = parseQaDocument(text, req.format, {
      enableAcademicMarkupExclusion: input.enableAcademicMarkupExclusion,
    });
    parserVersion = parsedDocument.parserVersion;

    const wantTermOcc = enabled.has('terminology-occurrences');
    const wantTermCons = enabled.has('terminology-consistency');
    const wantEditorial = enabled.has('editorial-policy');
    const wantPhrase = enabled.has('phrase-consistency');

    // B1-02: Always run independent protected canonical coverage scan regardless of whether
    // terminology checks are enabled or whether protected expressions fall beyond the 1,000 cap.
    const protScan = await scanProtectedCanonicalCoverage({
      snapshot: input.snapshot,
      text,
      parsedDocument,
      language: req.sourceLanguage,
      limits: input.protectedCoverageLimits,
      signal: input.signal,
    });
    protectedCoverage = {
      status: protScan.status,
      protectedExpressionCount: protScan.protectedExpressionCount,
      protectedSpanCount: protScan.protectedSpanCount,
      maxProtectedExpressions: protScan.maxProtectedExpressions,
      maxProtectedSpanOccurrences: protScan.maxProtectedSpanOccurrences,
      reason: protScan.reason,
    };
    const protectedSpans = protScan.protectedSpans;

    if (protScan.status === 'incomplete') {
      incomplete = true;
      incompleteReason = protScan.reason;
    } else if (protScan.status === 'unavailable' && wantEditorial && input.policy !== null) {
      incomplete = true;
      incompleteReason =
        protScan.reason ??
        'Protected canonical expression coverage is unavailable while editorial rules are active; replacement suggestions are suppressed fail-closed.';
    }

    // 1. Terminology & consistency check
    if (input.snapshot && (wantTermOcc || wantTermCons)) {
      const termBudget = Math.max(1, remainingBudget());
      const termOut = await runTerminologyQaCheck({
        snapshot: input.snapshot,
        text,
        format: req.format,
        language: req.sourceLanguage,
        section: req.declaredSection,
        side: 'single',
        segmentId: null,
        maxFindings: termBudget,
        selectedExpressionIds: req.selectedExpressionIds,
        parsedDocument,
        enableOccurrences: wantTermOcc,
        enableConsistency: wantTermCons,
        enableEnglishAdvisoryMorphology: input.enableEnglishAdvisoryMorphology,
        precomputedProtectedCoverage: protScan,
        protectedCoverageLimits: input.protectedCoverageLimits,
        signal: input.signal,
      });
      selectedExpressionCount = termOut.selectedExpressionCount;
      excludedExpressionCount = termOut.excludedExpressionCount;
      matcherVersion = termOut.matcherVersion;
      scopedGlossary = termOut.scopedGlossary;

      allFindings.push(...termOut.findings);
      if (termOut.incomplete) {
        incomplete = true;
        incompleteReason = incompleteReason ?? termOut.incompleteReason;
      }

      const occCount = termOut.findings.filter(
        (f) =>
          f.kind === 'protected-expression-review' ||
          f.kind === 'ambiguous-homonym' ||
          f.kind === 'nonpreferred-variant-use' ||
          f.kind === 'english-morphology-advisory',
      ).length;
      const consCount = termOut.findings.filter(
        (f) =>
          f.kind === 'inconsistent-concept-variants' ||
          f.kind === 'advisory-case-mismatch' ||
          f.kind === 'abbreviation-used-before-expansion',
      ).length;

      coverage.push({
        checkId: 'terminology-occurrences',
        status: !wantTermOcc ? 'skipped' : termOut.incomplete ? 'incomplete' : 'executed',
        findingCount: wantTermOcc ? occCount : 0,
        summary: wantTermOcc
          ? `Scanned ${selectedExpressionCount} canonical expression(s) (${excludedExpressionCount} excluded by cap); ${termOut.occurrences.length} exact occurrence(s), ${protectedSpans.length} protected span(s).`
          : 'Check disabled by user.',
      });
      coverage.push({
        checkId: 'terminology-consistency',
        status: !wantTermCons ? 'skipped' : termOut.incomplete ? 'incomplete' : 'executed',
        findingCount: wantTermCons ? consCount : 0,
        summary: wantTermCons
          ? `Checked variant consistency across ${scopedGlossary.length} observed concept(s) and conservative pure-ASCII capitalization.`
          : 'Check disabled by user.',
      });
    } else if (input.snapshot) {
      coverage.push({
        checkId: 'terminology-occurrences',
        status: 'skipped',
        findingCount: 0,
        summary: `Check disabled by user (independent protected-term guard scanned ${protScan.protectedExpressionCount} active user-confirmed expression(s), ${protectedSpans.length} protected span(s)).`,
      });
      coverage.push({
        checkId: 'terminology-consistency',
        status: 'skipped',
        findingCount: 0,
        summary: 'Check disabled by user.',
      });
    } else {
      coverage.push({
        checkId: 'terminology-occurrences',
        status: wantTermOcc ? 'skipped' : 'not-applicable',
        findingCount: 0,
        summary: 'No canonical terminology library loaded in session.',
      });
      coverage.push({
        checkId: 'terminology-consistency',
        status: wantTermCons ? 'skipped' : 'not-applicable',
        findingCount: 0,
        summary: 'No canonical terminology library loaded in session.',
      });
    }

    // 2. Editorial Policy & Phrasebank QA
    if (input.policy && (wantEditorial || wantPhrase)) {
      const budgetLeft = remainingBudget();
      if (budgetLeft <= 0) {
        incomplete = true;
        incompleteReason =
          incompleteReason ??
          `Findings budget (${req.maxFindings.toLocaleString('en-US')}) exhausted before editorial/phrasebank checks.`;
        coverage.push({
          checkId: 'editorial-policy',
          status: wantEditorial ? 'incomplete' : 'skipped',
          findingCount: 0,
          summary: 'Skipped due to findings budget exhaustion.',
        });
        coverage.push({
          checkId: 'phrase-consistency',
          status: wantPhrase ? 'incomplete' : 'skipped',
          findingCount: 0,
          summary: 'Skipped due to findings budget exhaustion.',
        });
      } else {
        const edOut = await runEditorialAndPhraseQaCheck({
          policy: input.policy,
          text,
          parsedDocument,
          language: req.sourceLanguage,
          section: req.declaredSection,
          side: 'single',
          segmentId: null,
          protectedSpans,
          protectedCoverageStatus: protScan.status,
          enableEditorial: wantEditorial,
          enablePhraseCheck: wantPhrase,
          maxFindings: budgetLeft,
          signal: input.signal,
        });
        allFindings.push(...edOut.findings);
        phraseReferences = edOut.phraseReferences;
        if (edOut.incomplete) {
          incomplete = true;
          incompleteReason = incompleteReason ?? edOut.incompleteReason;
        }

        const edCount = edOut.findings.filter((f) => f.category === 'editorial').length;
        const phrCount = edOut.findings.filter((f) => f.category === 'phrasebank').length;
        const edStatus = !wantEditorial
          ? 'skipped'
          : edOut.incomplete || protScan.status !== 'complete'
            ? 'incomplete'
            : 'executed';

        coverage.push({
          checkId: 'editorial-policy',
          status: edStatus,
          findingCount: wantEditorial ? edCount : 0,
          summary: wantEditorial
            ? `Profile "${input.policy.profileName}": applied ${edOut.appliedRuleCount} scoped literal rule(s), skipped ${edOut.skippedRuleCount} out-of-scope rule(s), ${input.policy.conflicts.length} conflict(s) surfaced (protected guard: ${protScan.status}).`
            : 'Check disabled by user.',
        });
        coverage.push({
          checkId: 'phrase-consistency',
          status: !wantPhrase ? 'skipped' : edOut.incomplete ? 'incomplete' : 'executed',
          findingCount: wantPhrase ? phrCount : 0,
          summary: wantPhrase
            ? `Loaded ${phraseReferences.length} active phrase reference(s); excluded ${input.policy.excludedArchivedPhraseCount} archived phrase(s).`
            : 'Check disabled by user.',
        });
      }
    } else {
      coverage.push({
        checkId: 'editorial-policy',
        status: wantEditorial ? 'skipped' : 'not-applicable',
        findingCount: 0,
        summary: wantEditorial
          ? 'No WP05 editorial profile loaded for this session.'
          : 'Check disabled by user.',
      });
      coverage.push({
        checkId: 'phrase-consistency',
        status: wantPhrase ? 'skipped' : 'not-applicable',
        findingCount: 0,
        summary: wantPhrase
          ? 'No WP05 phrasebank workspace loaded for this session.'
          : 'Check disabled by user.',
      });
    }

    coverage.push({
      checkId: 'bilingual-terminology',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Only applicable in Paired EN/TR Consistency mode.',
    });
    coverage.push({
      checkId: 'bilingual-surface-checks',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Only applicable in Paired EN/TR Consistency mode.',
    });

    // Optional explicitly enabled WP07 Turkish morphology advisory hints (bounded, info-only, null suggestedForm)
    if (
      input.enableTurkishMorphologyAdvisories === true &&
      input.snapshot !== null &&
      !incomplete &&
      (req.sourceLanguage === 'tr' || req.sourceLanguage === 'undetermined')
    ) {
      const budgetLeft = remainingBudget();
      if (budgetLeft > 0) {
        const trTok = tokenizeTurkishDocument(parsedDocument, {
          signal: input.signal,
        });
        const trMorph = await analyzeTurkishMorphologyAndExact({
          snapshot: input.snapshot,
          parsedDocument,
          tokens: trTok.tokens,
          mode: 'tr',
          includeMorphologyHypotheses: true,
          includeEnglishExactInMixed: false,
          selectedExpressionIds: req.selectedExpressionIds,
          maxOccurrences: budgetLeft,
          signal: input.signal,
        });
        for (const hyp of trMorph.morphologyHypotheses) {
          if (remainingBudget() <= 0) {
            incomplete = true;
            incompleteReason =
              incompleteReason ??
              `Findings budget (${req.maxFindings.toLocaleString('en-US')}) exhausted during optional Turkish morphology advisories.`;
            break;
          }
          if (hyp.exactRegisteredOverlap) continue;
          allFindings.push(
            parseQaFinding({
              key: `tr-morph:${hyp.start}:${hyp.end}`,
              category: 'terminology',
              kind: 'turkish-morphology-advisory',
              severity: 'info',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'single',
              segmentId: null,
              section: req.declaredSection,
              sourceSpan: { start: hyp.start, end: hyp.end, surface: hyp.surface },
              targetSpan: null,
              missingSpanReason: null,
              observedSurface: hyp.surface,
              conceptIds: [...hyp.possibleBaseConceptIds],
              expressionIds: [...hyp.possibleBaseExpressionIds],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: false,
              suggestedForm: null,
              rationale: hyp.rationale,
            }),
          );
        }
      }
    }
  } else {
    // Bilingual pair mode
    const wantBiTerm = enabled.has('bilingual-terminology');
    const wantBiSurface = enabled.has('bilingual-surface-checks');

    const snapshotToUse: LibrarySnapshot =
      input.snapshot ?? {
        schemaVersion: 1,
        libraryRevision: 0,
        concepts: [],
        expressions: [],
        assertions: [],
        provenance: [],
        documents: [],
        runs: [],
        batches: [],
        audit: [],
      };

    const biOut = await runBilingualConsistencyQaCheck({
      snapshot: snapshotToUse,
      format: req.format,
      sourceLanguage: req.sourceLanguage,
      targetLanguage: req.targetLanguage ?? 'undetermined',
      segments: req.pairedSegments,
      selectedExpressionIds: req.selectedExpressionIds,
      enableBilingualTerminology: wantBiTerm && input.snapshot !== null,
      enableSurfaceChecks: wantBiSurface,
      enableTurkishMorphologyAdvisories: input.enableTurkishMorphologyAdvisories,
      enableEnglishAdvisoryMorphology: input.enableEnglishAdvisoryMorphology,
      enableAcademicMarkupExclusion: input.enableAcademicMarkupExclusion,
      maxFindings: req.maxFindings,
      signal: input.signal,
    });

    parserVersion = biOut.parserVersion;
    matcherVersion = biOut.matcherVersion;
    selectedExpressionCount = biOut.selectedExpressionCount;
    excludedExpressionCount = biOut.excludedExpressionCount;
    scopedGlossary = biOut.scopedGlossary;
    allFindings.push(...biOut.findings);

    if (biOut.incomplete) {
      incomplete = true;
      incompleteReason = biOut.incompleteReason;
    }

    const biTermCount = biOut.findings.filter((f) => f.category === 'bilingual').length;
    const biSurfCount = biOut.findings.filter((f) => f.category === 'surface').length;

    coverage.push({
      checkId: 'terminology-occurrences',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Single-document occurrence pass is represented under bilingual terminology in Paired mode.',
    });
    coverage.push({
      checkId: 'terminology-consistency',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Cross-segment consistency is evaluated under bilingual terminology in Paired mode.',
    });
    coverage.push({
      checkId: 'editorial-policy',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Editorial house-style checks apply in Single Document mode.',
    });
    coverage.push({
      checkId: 'phrase-consistency',
      status: 'not-applicable',
      findingCount: 0,
      summary: 'Phrasebank reference checks apply in Single Document mode.',
    });
    coverage.push({
      checkId: 'bilingual-terminology',
      status: !wantBiTerm
        ? 'skipped'
        : input.snapshot === null
          ? 'skipped'
          : biOut.incomplete
            ? 'incomplete'
            : 'executed',
      findingCount: wantBiTerm && input.snapshot ? biTermCount : 0,
      summary:
        wantBiTerm && input.snapshot
          ? `Evaluated ${req.pairedSegments.length} manually paired segment(s) against ${selectedExpressionCount} canonical expression(s).`
          : input.snapshot === null
            ? 'No canonical terminology library loaded.'
            : 'Check disabled by user.',
    });
    coverage.push({
      checkId: 'bilingual-surface-checks',
      status: !wantBiSurface ? 'skipped' : biOut.incomplete ? 'incomplete' : 'executed',
      findingCount: wantBiSurface ? biSurfCount : 0,
      summary: wantBiSurface
        ? `Checked numeric, percentage, and placeholder surfaces across ${req.pairedSegments.length} pair(s) (${biOut.localizedNumericEquivalencesObserved} localized EN/TR decimal/percent equivalence(s) honored).`
        : 'Check disabled by user.',
    });
  }

  allFindings.sort(compareQaFindings);

  const limitations = [...DEFAULT_LIMITATIONS];
  if (excludedExpressionCount > 0) {
    limitations.push(
      `Canonical library exceeded the ${selectedExpressionCount}-expression scan cap; ${excludedExpressionCount} additional expression(s) were not scanned.`,
    );
  }
  if (input.policy && input.policy.excludedArchivedPhraseCount > 0) {
    limitations.push(
      `${input.policy.excludedArchivedPhraseCount} archived WP05 phrasebank record(s) were excluded from QA advisories.`,
    );
  }

  return parseQaAuditResult({
    schemaVersion: WRITING_QA_SCHEMA_VERSION,
    engineVersion: WRITING_QA_ENGINE_VERSION,
    parserVersion,
    matcherVersion,
    auditedAt,
    mode: req.mode,
    format: req.format,
    sourceLanguage: req.sourceLanguage,
    targetLanguage: req.targetLanguage,
    declaredSection: req.declaredSection,
    libraryRevision: req.libraryRevision,
    selectedExpressionCount,
    excludedExpressionCount,
    policyProfileId: input.policy?.profileId ?? null,
    policyWorkspaceRevision: input.policy?.workspaceRevision ?? null,
    policyDigest: input.policy?.policyDigest ?? null,
    inputDigest,
    findingBudget: req.maxFindings,
    incomplete,
    incompleteReason,
    protectedCoverage,
    coverage,
    findings: allFindings,
    scopedGlossary,
    phraseReferences,
    conflicts: input.policy ? [...input.policy.conflicts] : [],
    limitations,
    noQualityScoreDisclosure: WRITING_QA_NO_SCORE_DISCLOSURE,
  });
}
