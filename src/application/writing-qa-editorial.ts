import {
  buildWp06EditorialQaPolicy,
  type Wp06LiteralRuleProjection,
  type Wp06PreferredVariantProjection,
} from '@/application/editorial-profiles';
import { turkishSurfaceLowercase } from '@/application/turkish-tokenizer';
import {
  overlapsProtectedSpan,
  type ProtectedSpanRange,
} from '@/application/writing-qa-terminology';
import { deepFreeze, digest } from '@/domain/changes';
import { isSpanEligibleInDocument, type ParsedDocument } from '@/domain/document-input';
import { checkScientificBoundary } from '@/domain/extraction';
import {
  parsePhraseEditorialWorkspaceSnapshot,
  type EditorialProfileLocale,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import { parseAndVerifyPhraseEditorialPortableBytes } from '@/domain/phrasebank-portable';
import { compareCodeUnits } from '@/domain/schema';
import {
  compareQaFindings,
  parseQaFinding,
  WRITING_QA_LIMITS,
  type QaFinding,
  type QaFindingKind,
  type QaLanguage,
  type QaPhraseReference,
  type QaProtectedCoverageStatus,
  type QaRuleConflict,
  type QaSectionScope,
  type QaSide,
} from '@/domain/writing-qa';

export interface LoadedWp06VariantProjection extends Wp06PreferredVariantProjection {
  readonly cautionNote: string | null;
}

export interface LoadedWp06EditorialPolicy {
  readonly workspaceRevision: number;
  readonly profileId: string;
  readonly profileName: string;
  readonly locale: EditorialProfileLocale;
  readonly policyDigest: string;
  readonly literalRules: readonly Wp06LiteralRuleProjection[];
  readonly excludedLiteralRuleCount: number;
  readonly preferredVariants: readonly LoadedWp06VariantProjection[];
  readonly excludedPreferredVariantCount: number;
  readonly excludedArchivedPhraseCount: number;
  readonly conflicts: readonly QaRuleConflict[];
  readonly conflictedRuleIds: readonly string[];
}

const PURE_ASCII_PATTERN = /^[\x20-\x7E]+$/;

function toAsciiLower(str: string): string {
  return str.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

function buildTurkishLowerWithExactLength(str: string): string {
  return turkishSurfaceLowercase(str);
}

interface DetectedSectionRange {
  readonly start: number;
  readonly end: number;
  readonly section: QaSectionScope;
}

function mapHeadingTextToSectionScope(headingText: string): QaSectionScope {
  const cleaned = turkishSurfaceLowercase(
    headingText
      .trim()
      .replace(/^#+\s*/, '')
      .replace(/^\d+(?:[.)]\d+)*[.)]?\s*/, '')
      .replace(/[:.]+$/, '')
      .trim(),
  );

  if (
    cleaned === 'abstract' ||
    cleaned === 'summary' ||
    cleaned === 'özet' ||
    cleaned === 'ozet'
  ) {
    return 'abstract';
  }
  if (
    cleaned === 'introduction' ||
    cleaned === 'background' ||
    cleaned === 'giriş' ||
    cleaned === 'giris' ||
    cleaned.startsWith('introduction ') ||
    cleaned.startsWith('giriş ')
  ) {
    return 'introduction';
  }
  if (
    cleaned === 'methods' ||
    cleaned === 'method' ||
    cleaned === 'materials and methods' ||
    cleaned === 'methodology' ||
    cleaned === 'statistical methods' ||
    cleaned === 'yöntem' ||
    cleaned === 'yontem' ||
    cleaned === 'yöntemler' ||
    cleaned === 'gereç ve yöntem' ||
    cleaned === 'materyal ve metot' ||
    cleaned.startsWith('methods ') ||
    cleaned.startsWith('yöntem ')
  ) {
    return 'methods';
  }
  if (
    cleaned === 'results' ||
    cleaned === 'findings' ||
    cleaned === 'bulgular' ||
    cleaned === 'sonuçlar ve bulgular' ||
    cleaned.startsWith('results ') ||
    cleaned.startsWith('bulgular ')
  ) {
    return 'results';
  }
  if (
    cleaned === 'discussion' ||
    cleaned === 'tartışma' ||
    cleaned === 'tartisma' ||
    cleaned.startsWith('discussion ') ||
    cleaned.startsWith('tartışma ')
  ) {
    return 'discussion';
  }
  if (
    cleaned === 'conclusion' ||
    cleaned === 'conclusions' ||
    cleaned === 'sonuç' ||
    cleaned === 'sonuc' ||
    cleaned === 'sonuçlar' ||
    cleaned.startsWith('conclusion ') ||
    cleaned.startsWith('sonuç ')
  ) {
    return 'conclusion';
  }
  if (
    cleaned === 'acknowledgments' ||
    cleaned === 'acknowledgements' ||
    cleaned === 'teşekkür' ||
    cleaned === 'tesekkur'
  ) {
    return 'acknowledgments';
  }
  if (
    cleaned === 'references' ||
    cleaned === 'bibliography' ||
    cleaned === 'kaynaklar' ||
    cleaned === 'kaynakça'
  ) {
    return 'references';
  }
  if (cleaned === 'title' || cleaned === 'başlık') {
    return 'title';
  }
  return 'unknown';
}

function segmentMarkdownByHeadings(
  text: string,
  parsedDocument: ParsedDocument,
): readonly DetectedSectionRange[] {
  if (parsedDocument.format !== 'markdown') {
    return [{ start: 0, end: text.length, section: 'unknown' }];
  }
  const headingSections = parsedDocument.sections.filter((s) => s.kind === 'heading');
  if (headingSections.length === 0) {
    return [{ start: 0, end: text.length, section: 'unknown' }];
  }

  const ranges: DetectedSectionRange[] = [];
  if (headingSections[0].start > 0) {
    ranges.push({
      start: 0,
      end: headingSections[0].start,
      section: 'unknown',
    });
  }

  for (let i = 0; i < headingSections.length; i += 1) {
    const h = headingSections[i];
    const nextStart =
      i + 1 < headingSections.length ? headingSections[i + 1].start : text.length;
    const rawHeading = text.slice(h.start, h.end);
    const sectionScope = mapHeadingTextToSectionScope(rawHeading);
    ranges.push({
      start: h.start,
      end: nextStart,
      section: sectionScope,
    });
  }

  return ranges;
}

function findSectionForOffset(
  offset: number,
  ranges: readonly DetectedSectionRange[],
  fallback: QaSectionScope,
): QaSectionScope {
  for (const r of ranges) {
    if (offset >= r.start && offset < r.end) {
      return r.section;
    }
  }
  return fallback;
}

function mapPhraseSectionToQaScope(section: string): QaSectionScope {
  if (section === 'general') return 'all';
  const allowed: ReadonlySet<string> = new Set([
    'all',
    'title',
    'abstract',
    'introduction',
    'methods',
    'results',
    'discussion',
    'conclusion',
    'acknowledgments',
    'references',
    'unknown',
  ]);
  return allowed.has(section) ? (section as QaSectionScope) : 'all';
}

export async function loadWp06PolicyFromWorkspace(
  workspace: PhraseEditorialWorkspaceSnapshot,
  profileId: string,
  protectedCanonicalSurfaces: readonly string[] = [],
): Promise<LoadedWp06EditorialPolicy> {
  const validWorkspace = parsePhraseEditorialWorkspaceSnapshot(workspace);
  const projection = buildWp06EditorialQaPolicy(
    validWorkspace,
    profileId,
    protectedCanonicalSurfaces,
  );

  // Exclude archived phrases explicitly (WP05 projection does not filter archived phrase variants)
  const phraseById = new Map(validWorkspace.phrases.map((p) => [p.id, p]));
  const archivedPhraseIds = new Set(
    validWorkspace.phrases.filter((p) => p.archived).map((p) => p.id),
  );

  const activeVariants: LoadedWp06VariantProjection[] = projection.preferredVariants
    .filter((v) => !archivedPhraseIds.has(v.phraseId))
    .map((v) => {
      const phrase = phraseById.get(v.phraseId);
      return {
        ...v,
        cautionNote: phrase?.usageRestrictions ?? null,
      };
    });

  const boundedRules = projection.literalRules.slice(0, WRITING_QA_LIMITS.maxLiteralRules);
  const excludedLiteralRuleCount = Math.max(
    0,
    projection.literalRules.length - boundedRules.length,
  );

  const boundedVariants = activeVariants.slice(0, WRITING_QA_LIMITS.maxPreferredVariants);
  const excludedPreferredVariantCount = Math.max(
    0,
    activeVariants.length - boundedVariants.length,
  );

  const ruleMap = new Map(projection.literalRules.map((r) => [r.ruleId, r]));
  const conflicts: QaRuleConflict[] = projection.conflicts.map((c) => {
    const rA = ruleMap.get(c.ruleIds[0]);
    const rB = ruleMap.get(c.ruleIds[1]);
    return {
      ruleIdA: c.ruleIds[0],
      ruleIdB: c.ruleIds[1],
      pattern: rA?.literalTarget ?? rB?.literalTarget ?? c.conflictId,
      reason: c.explanation,
    };
  });

  const conflictedRuleSet = new Set<string>();
  for (const c of projection.conflicts) {
    if (
      c.kind === 'preferred-vs-avoid-contradiction' ||
      c.kind === 'conflicting-preferred-replacements'
    ) {
      conflictedRuleSet.add(c.ruleIds[0]);
      conflictedRuleSet.add(c.ruleIds[1]);
    }
  }
  const conflictedRuleIds = Array.from(conflictedRuleSet).sort(compareCodeUnits);

  const policyDigest = await digest({
    policyVersion: projection.policyVersion,
    workspaceRevision: projection.workspaceRevision,
    profileId: projection.profileId,
    locale: projection.locale,
    literalRules: boundedRules,
    preferredVariants: boundedVariants,
    conflicts,
  });

  return deepFreeze({
    workspaceRevision: projection.workspaceRevision,
    profileId: projection.profileId,
    profileName: projection.profileName,
    locale: projection.locale,
    policyDigest,
    literalRules: boundedRules,
    excludedLiteralRuleCount,
    preferredVariants: boundedVariants,
    excludedPreferredVariantCount,
    excludedArchivedPhraseCount: archivedPhraseIds.size,
    conflicts,
    conflictedRuleIds,
  });
}

export async function loadWp06PolicyFromPortableBytes(
  bytes: Uint8Array,
  profileId: string,
  protectedCanonicalSurfaces: readonly string[] = [],
): Promise<LoadedWp06EditorialPolicy> {
  if (bytes.byteLength > WRITING_QA_LIMITS.maxPortablePolicyBytes) {
    throw new RangeError(
      `WP05 portable policy file (${bytes.byteLength.toLocaleString('en-US')} bytes) exceeds 2 MiB limit.`,
    );
  }
  const verified = await parseAndVerifyPhraseEditorialPortableBytes(bytes);
  return loadWp06PolicyFromWorkspace(
    verified.snapshot,
    profileId,
    protectedCanonicalSurfaces,
  );
}

function ruleMatchesLanguage(ruleLang: string, declaredLanguage: QaLanguage): boolean {
  if (ruleLang === 'shared') return true;
  if (declaredLanguage === 'undetermined') return false;
  return ruleLang === declaredLanguage;
}

function ruleMatchesSection(ruleScope: string, declaredSection: QaSectionScope): boolean {
  if (ruleScope === 'all') return true;
  if (declaredSection === 'unknown' || declaredSection === 'all') return false;
  return ruleScope === declaredSection;
}

function mapRuleKindToFindingKind(ruleKind: Wp06LiteralRuleProjection['kind']): QaFindingKind {
  switch (ruleKind) {
    case 'preferred-form':
      return 'editorial-preferred-form';
    case 'avoid-form':
      return 'editorial-avoid-form';
    case 'case-policy':
      return 'editorial-case-policy';
    case 'abbreviation-policy':
      return 'editorial-abbreviation-policy';
  }
}

export interface EditorialAndPhraseQaInput {
  readonly policy: LoadedWp06EditorialPolicy;
  readonly text: string;
  readonly parsedDocument: ParsedDocument;
  readonly language: QaLanguage;
  readonly section: QaSectionScope;
  readonly side: QaSide;
  readonly segmentId: string | null;
  readonly protectedSpans: readonly ProtectedSpanRange[];
  readonly protectedCoverageStatus?: QaProtectedCoverageStatus;
  readonly enableEditorial: boolean;
  readonly enablePhraseCheck: boolean;
  readonly maxFindings: number;
  readonly signal?: AbortSignal;
}

export interface EditorialAndPhraseQaOutput {
  readonly findings: readonly QaFinding[];
  readonly phraseReferences: readonly QaPhraseReference[];
  readonly appliedRuleCount: number;
  readonly skippedRuleCount: number;
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export async function runEditorialAndPhraseQaCheck(
  input: EditorialAndPhraseQaInput,
): Promise<EditorialAndPhraseQaOutput> {
  if (input.signal?.aborted) {
    throw new DOMException('Writing QA editorial check aborted.', 'AbortError');
  }

  const protectedCoverageStatus: QaProtectedCoverageStatus =
    input.protectedCoverageStatus ?? 'complete';
  const suppressReplacementsForIncompleteGuard = protectedCoverageStatus !== 'complete';

  const findings: QaFinding[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;
  let scanOps = 0;

  const pushFinding = (candidate: QaFinding): boolean => {
    if (findings.length >= input.maxFindings) {
      incomplete = true;
      incompleteReason =
        incompleteReason ??
        `Findings budget (${input.maxFindings.toLocaleString('en-US')}) reached during editorial/phrasebank QA.`;
      return false;
    }
    findings.push(candidate);
    return true;
  };

  const makeSpanFields = (start: number, end: number, surface: string) => {
    const span = { start, end, surface };
    return input.side === 'target'
      ? { sourceSpan: null, targetSpan: span }
      : { sourceSpan: span, targetSpan: null };
  };

  let appliedRuleCount = 0;
  let skippedRuleCount = 0;

  if (input.enableEditorial && input.text.length > 0) {
    const isWholeManuscriptMarkdown =
      input.section === 'all' && input.parsedDocument.format === 'markdown';
    const sectionRanges = isWholeManuscriptMarkdown
      ? segmentMarkdownByHeadings(input.text, input.parsedDocument)
      : [{ start: 0, end: input.text.length, section: input.section }];
    const detectedSectionsInDoc = new Set<QaSectionScope>(
      sectionRanges.map((r) => r.section).filter((s) => s !== 'unknown' && s !== 'all'),
    );

    const applicableRules: Wp06LiteralRuleProjection[] = [];
    for (const rule of input.policy.literalRules) {
      if (!ruleMatchesLanguage(rule.language, input.language)) {
        skippedRuleCount += 1;
        continue;
      }
      if (isWholeManuscriptMarkdown) {
        if (rule.scopeSection === 'all') {
          applicableRules.push(rule);
        } else if (detectedSectionsInDoc.has(rule.scopeSection as QaSectionScope)) {
          applicableRules.push(rule);
        } else {
          skippedRuleCount += 1;
        }
      } else if (ruleMatchesSection(rule.scopeSection, input.section)) {
        applicableRules.push(rule);
      } else {
        skippedRuleCount += 1;
      }
    }
    appliedRuleCount = applicableRules.length;

    const conflictedSet = new Set(input.policy.conflictedRuleIds);
    const asciiLowerText = toAsciiLower(input.text);
    const turkishLowerText =
      input.language === 'tr' ? buildTurkishLowerWithExactLength(input.text) : null;

    // Collect rule hits per span so overlapping contradictory rules are deterministically suppressed
    const hitsBySpan = new Map<
      string,
      {
        start: number;
        end: number;
        surface: string;
        section: QaSectionScope;
        rules: Wp06LiteralRuleProjection[];
      }
    >();

    for (const rule of applicableRules) {
      if (input.signal?.aborted) {
        throw new DOMException('Writing QA editorial check aborted.', 'AbortError');
      }
      if (rule.literalTarget.length === 0) continue;

      const isTurkishCaseInsensitive =
        !rule.caseSensitive &&
        (rule.language === 'tr' || input.language === 'tr') &&
        turkishLowerText !== null &&
        turkishLowerText.length === input.text.length;

      const useAsciiInsensitive =
        !rule.caseSensitive &&
        !isTurkishCaseInsensitive &&
        input.language !== 'tr' &&
        PURE_ASCII_PATTERN.test(rule.literalTarget);

      let haystack = input.text;
      let needle = rule.literalTarget;

      if (isTurkishCaseInsensitive && turkishLowerText !== null) {
        const loweredNeedle = buildTurkishLowerWithExactLength(rule.literalTarget);
        if (loweredNeedle.length === rule.literalTarget.length) {
          haystack = turkishLowerText;
          needle = loweredNeedle;
        }
      } else if (useAsciiInsensitive) {
        haystack = asciiLowerText;
        needle = toAsciiLower(rule.literalTarget);
      }

      let searchFrom = 0;
      while (searchFrom < haystack.length) {
        scanOps += 1;
        if (scanOps > WRITING_QA_LIMITS.maxScanOpsBudget) {
          incomplete = true;
          incompleteReason =
            incompleteReason ??
            `Editorial literal scan exceeded operation budget (${WRITING_QA_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
          break;
        }
        const idx = haystack.indexOf(needle, searchFrom);
        if (idx === -1) break;
        const end = idx + rule.literalTarget.length;
        searchFrom = idx + 1;

        if (!isSpanEligibleInDocument(idx, end, input.parsedDocument)) continue;
        const rawSlice = input.text.slice(idx, end);
        const leadWs = rawSlice.length - rawSlice.trimStart().length;
        const trailWs = rawSlice.length - rawSlice.trimEnd().length;
        const boundStart = leadWs + trailWs < rawSlice.length ? idx + leadWs : idx;
        const boundEnd = leadWs + trailWs < rawSlice.length ? end - trailWs : end;
        const boundary = checkScientificBoundary(input.text, boundStart, boundEnd);
        if (!boundary.allowed || boundary.provisionalHyphen) continue;

        // Enforce section range when running Whole Manuscript Markdown segmentation
        const spanSection = isWholeManuscriptMarkdown
          ? findSectionForOffset(idx, sectionRanges, 'unknown')
          : input.section;
        if (
          isWholeManuscriptMarkdown &&
          rule.scopeSection !== 'all' &&
          rule.scopeSection !== spanSection
        ) {
          continue;
        }

        const observed = input.text.slice(idx, end);
        // For preferred-form / case-policy / abbreviation-policy, skip if text already equals or starts with preferredReplacement (e.g. "et al." vs "et al")
        if (rule.preferredReplacement !== null && rule.kind !== 'avoid-form') {
          if (observed === rule.preferredReplacement) continue;
          if (
            rule.preferredReplacement.length > observed.length &&
            input.text.slice(idx, idx + rule.preferredReplacement.length) ===
              rule.preferredReplacement
          ) {
            continue;
          }
        }

        const spanKey = `${idx}:${end}`;
        const bucket = hitsBySpan.get(spanKey) ?? {
          start: idx,
          end,
          surface: observed,
          section: isWholeManuscriptMarkdown && spanSection !== 'unknown' ? spanSection : input.section,
          rules: [],
        };
        if (!bucket.rules.some((r) => r.ruleId === rule.ruleId)) {
          bucket.rules.push(rule);
        }
        hitsBySpan.set(spanKey, bucket);
      }
      if (incomplete) break;
    }

    const sortedSpans = Array.from(hitsBySpan.values()).sort((a, b) =>
      a.start !== b.start ? a.start - b.start : a.end - b.end,
    );

    for (const hit of sortedSpans) {
      if (incomplete) break;
      const isProt = overlapsProtectedSpan(hit.start, hit.end, input.protectedSpans);
      const spanFields = makeSpanFields(hit.start, hit.end, hit.surface);

      const hasConflictedRule = hit.rules.some((r) => conflictedSet.has(r.ruleId));
      const distinctReplacements = new Set(
        hit.rules
          .map((r) => r.preferredReplacement)
          .filter((val): val is string => val !== null),
      );
      const hasAvoidAndPreferred =
        hit.rules.some((r) => r.kind === 'avoid-form') &&
        hit.rules.some((r) => r.kind === 'preferred-form');

      if (hasConflictedRule || distinctReplacements.size > 1 || hasAvoidAndPreferred) {
        const ruleIds = hit.rules.map((r) => r.ruleId).sort(compareCodeUnits);
        const ok = pushFinding(
          parseQaFinding({
            key: `ed-conflict:${input.segmentId ?? 'doc'}:${input.side}:${hit.start}:${hit.end}`,
            category: 'editorial',
            kind: 'editorial-conflict-suppressed',
            severity: 'warning',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: input.side,
            segmentId: input.segmentId,
            section: hit.section,
            ...spanFields,
            missingSpanReason: null,
            observedSurface: hit.surface,
            conceptIds: [],
            expressionIds: [],
            ruleIds,
            phraseIds: [],
            protectedOverlap: isProt,
            suggestedForm: null,
            rationale: `Conflicting active editorial rules (${ruleIds.join(', ')}) match "${hit.surface}"; replacement suggestion is suppressed until the profile conflict is resolved.`,
          }),
        );
        if (!ok) break;
        continue;
      }

      for (const rule of hit.rules) {
        const findingKind = mapRuleKindToFindingKind(rule.kind);
        const rawSuggested = rule.kind === 'avoid-form' ? null : rule.preferredReplacement;
        const suggestedForm =
          isProt || suppressReplacementsForIncompleteGuard ? null : rawSuggested;
        const rationale = isProt
          ? `Editorial rule "${rule.ruleId}" (${rule.kind}) matched "${hit.surface}", which overlaps a protected user-confirmed canonical expression; replacement suggestion is suppressed.`
          : suppressReplacementsForIncompleteGuard
            ? `Editorial rule "${rule.ruleId}" (${rule.kind}) matched "${hit.surface}"; replacement suggestion is suppressed fail-closed because protected canonical expression coverage is ${protectedCoverageStatus}.`
            : suggestedForm
              ? `Editorial profile "${input.policy.profileName}" (${rule.kind}): ${rule.rationale} Advisory preference: "${suggestedForm}".`
              : `Editorial profile "${input.policy.profileName}" (${rule.kind}): ${rule.rationale}`;

        const ok = pushFinding(
          parseQaFinding({
            key: `ed:${rule.ruleId}:${input.segmentId ?? 'doc'}:${input.side}:${hit.start}:${hit.end}`,
            category: 'editorial',
            kind: findingKind,
            severity: rule.kind === 'avoid-form' ? 'warning' : 'advisory',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: input.side,
            segmentId: input.segmentId,
            section: hit.section,
            ...spanFields,
            missingSpanReason: null,
            observedSurface: hit.surface,
            conceptIds: [],
            expressionIds: [],
            ruleIds: [rule.ruleId],
            phraseIds: [],
            protectedOverlap: isProt,
            suggestedForm,
            rationale,
          }),
        );
        if (!ok) break;
      }
    }
  }

  // Context-aware read-only phrasebank references & bounded exact repetition advisory
  const phraseReferences: QaPhraseReference[] = [];
  if (input.enablePhraseCheck && (input.language === 'en' || input.language === 'tr')) {
    const langVariants = input.policy.preferredVariants.filter((v) => v.language === input.language);

    for (const v of langVariants) {
      const qaSection = mapPhraseSectionToQaScope(v.section);
      const sectionMatches =
        input.section === 'all' ||
        input.section === 'unknown' ||
        qaSection === 'all' ||
        qaSection === input.section;
      if (sectionMatches) {
        phraseReferences.push({
          phraseId: v.phraseId,
          variantId: v.variantId,
          section: qaSection,
          language: input.language,
          text: v.text,
          cautionNote: v.cautionNote,
        });
      }
    }

    // Exact repetition check for non-archived preferred phrasebank variants (never claims missing/obligatory phrases)
    if (!incomplete && input.text.length > 0) {
      for (const v of langVariants) {
        if (input.signal?.aborted) {
          throw new DOMException('Writing QA phrasebank check aborted.', 'AbortError');
        }
        if (v.text.length < 12) continue;

        const matchStarts: number[] = [];
        let searchFrom = 0;
        while (searchFrom < input.text.length) {
          scanOps += 1;
          if (scanOps > WRITING_QA_LIMITS.maxScanOpsBudget) {
            incomplete = true;
            incompleteReason =
              incompleteReason ??
              `Phrase repetition scan exceeded operation budget (${WRITING_QA_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
            break;
          }
          const idx = input.text.indexOf(v.text, searchFrom);
          if (idx === -1) break;
          const end = idx + v.text.length;
          searchFrom = idx + v.text.length;
          if (!isSpanEligibleInDocument(idx, end, input.parsedDocument)) continue;
          matchStarts.push(idx);
        }
        if (incomplete) break;

        if (matchStarts.length >= 2) {
          const secondStart = matchStarts[1];
          const secondEnd = secondStart + v.text.length;
          const isProt = overlapsProtectedSpan(secondStart, secondEnd, input.protectedSpans);
          const spanFields = makeSpanFields(secondStart, secondEnd, v.text);
          const ok = pushFinding(
            parseQaFinding({
              key: `phr-rep:${v.variantId}:${input.segmentId ?? 'doc'}:${input.side}:${secondStart}:${secondEnd}`,
              category: 'phrasebank',
              kind: 'phrase-repetition-advisory',
              severity: 'info',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: input.side,
              segmentId: input.segmentId,
              section: input.section,
              ...spanFields,
              missingSpanReason: null,
              observedSurface: v.text,
              conceptIds: [],
              expressionIds: [],
              ruleIds: [],
              phraseIds: [v.phraseId],
              protectedOverlap: isProt,
              suggestedForm: null,
              rationale: `Exact phrasebank variant "${v.text}" repeats ${matchStarts.length} times in the analyzed text; consider stylistic variation if appropriate (advisory only).`,
            }),
          );
          if (!ok) break;
        }
      }
    }
  }

  findings.sort(compareQaFindings);

  return {
    findings,
    phraseReferences,
    appliedRuleCount,
    skippedRuleCount,
    incomplete,
    incompleteReason,
  };
}
