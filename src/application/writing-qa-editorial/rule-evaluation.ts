import type { Wp06LiteralRuleProjection } from '@/application/editorial-profiles';
import { turkishSurfaceLowercase } from '@/application/turkish-tokenizer';
import { overlapsProtectedSpan } from '@/application/writing-qa-terminology';
import { isSpanEligibleInDocument } from '@/domain/document-input';
import { checkScientificBoundary } from '@/domain/extraction';
import { compareCodeUnits } from '@/domain/schema';
import {
  parseQaFinding,
  WRITING_QA_LIMITS,
  type QaFindingKind,
  type QaPhraseReference,
} from '@/domain/writing-qa';
import {
  makeEditorialSpanFields,
  pushEditorialFinding,
  type EditorialAndPhraseQaInput,
  type EditorialScanState,
  type EditorialSpanBucket,
} from './contracts';
import {
  findSectionForOffset,
  mapPhraseSectionToQaScope,
  type PartitionedEditorialScope,
} from './section-scope';

const PURE_ASCII_PATTERN = /^[\x20-\x7E]+$/;

function toAsciiLower(str: string): string {
  return str.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

function buildTurkishLowerWithExactLength(str: string): string {
  return turkishSurfaceLowercase(str);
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

export function collectEditorialLiteralRuleHits(
  input: EditorialAndPhraseQaInput,
  scope: PartitionedEditorialScope,
  state: EditorialScanState,
): readonly EditorialSpanBucket[] {
  const asciiLowerText = toAsciiLower(input.text);
  const turkishLowerText =
    input.language === 'tr' ? buildTurkishLowerWithExactLength(input.text) : null;

  // Collect rule hits per span so overlapping contradictory rules are deterministically suppressed
  const hitsBySpan = new Map<string, EditorialSpanBucket>();

  for (const rule of scope.applicableRules) {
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
      state.scanOps += 1;
      if (state.scanOps > WRITING_QA_LIMITS.maxScanOpsBudget) {
        state.incomplete = true;
        state.incompleteReason =
          state.incompleteReason ??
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
      const spanSection = scope.isWholeManuscriptMarkdown
        ? findSectionForOffset(idx, scope.sectionRanges, 'unknown')
        : input.section;
      if (
        scope.isWholeManuscriptMarkdown &&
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
        section:
          scope.isWholeManuscriptMarkdown && spanSection !== 'unknown'
            ? spanSection
            : input.section,
        rules: [],
      };
      if (!bucket.rules.some((r) => r.ruleId === rule.ruleId)) {
        bucket.rules.push(rule);
      }
      hitsBySpan.set(spanKey, bucket);
    }
    if (state.incomplete) break;
  }

  return Array.from(hitsBySpan.values()).sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.end - b.end,
  );
}

export function emitEditorialSpanFindings(
  input: EditorialAndPhraseQaInput,
  sortedSpans: readonly EditorialSpanBucket[],
  state: EditorialScanState,
): void {
  const conflictedSet = new Set(input.policy.conflictedRuleIds);

  for (const hit of sortedSpans) {
    if (state.incomplete) break;
    const isProt = overlapsProtectedSpan(hit.start, hit.end, input.protectedSpans);
    const spanFields = makeEditorialSpanFields(state.side, hit.start, hit.end, hit.surface);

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
      const ok = pushEditorialFinding(
        state,
        parseQaFinding({
          key: `ed-conflict:${input.segmentId ?? 'doc'}:${state.side}:${hit.start}:${hit.end}`,
          category: 'editorial',
          kind: 'editorial-conflict-suppressed',
          severity: 'warning',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: state.side,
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
        isProt || state.suppressReplacementsForIncompleteGuard ? null : rawSuggested;
      const rationale = isProt
        ? `Editorial rule "${rule.ruleId}" (${rule.kind}) matched "${hit.surface}", which overlaps a protected user-confirmed canonical expression; replacement suggestion is suppressed.`
        : state.suppressReplacementsForIncompleteGuard
          ? `Editorial rule "${rule.ruleId}" (${rule.kind}) matched "${hit.surface}"; replacement suggestion is suppressed fail-closed because protected canonical expression coverage is ${state.protectedCoverageStatus}.`
          : suggestedForm
            ? `Editorial profile "${input.policy.profileName}" (${rule.kind}): ${rule.rationale} Advisory preference: "${suggestedForm}".`
            : `Editorial profile "${input.policy.profileName}" (${rule.kind}): ${rule.rationale}`;

      const ok = pushEditorialFinding(
        state,
        parseQaFinding({
          key: `ed:${rule.ruleId}:${input.segmentId ?? 'doc'}:${state.side}:${hit.start}:${hit.end}`,
          category: 'editorial',
          kind: findingKind,
          severity: rule.kind === 'avoid-form' ? 'warning' : 'advisory',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: state.side,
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

export function collectAndCheckPhraseReferences(
  input: EditorialAndPhraseQaInput,
  state: EditorialScanState,
): readonly QaPhraseReference[] {
  const phraseReferences: QaPhraseReference[] = [];
  if (!input.enablePhraseCheck || (input.language !== 'en' && input.language !== 'tr')) {
    return phraseReferences;
  }

  const langVariants = input.policy.preferredVariants.filter(
    (v) => v.language === input.language,
  );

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
  if (!state.incomplete && input.text.length > 0) {
    for (const v of langVariants) {
      if (input.signal?.aborted) {
        throw new DOMException('Writing QA phrasebank check aborted.', 'AbortError');
      }
      if (v.text.length < 12) continue;

      const matchStarts: number[] = [];
      let searchFrom = 0;
      while (searchFrom < input.text.length) {
        state.scanOps += 1;
        if (state.scanOps > WRITING_QA_LIMITS.maxScanOpsBudget) {
          state.incomplete = true;
          state.incompleteReason =
            state.incompleteReason ??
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
      if (state.incomplete) break;

      if (matchStarts.length >= 2) {
        const secondStart = matchStarts[1];
        const secondEnd = secondStart + v.text.length;
        const isProt = overlapsProtectedSpan(secondStart, secondEnd, input.protectedSpans);
        const spanFields = makeEditorialSpanFields(
          state.side,
          secondStart,
          secondEnd,
          v.text,
        );
        const ok = pushEditorialFinding(
          state,
          parseQaFinding({
            key: `phr-rep:${v.variantId}:${input.segmentId ?? 'doc'}:${state.side}:${secondStart}:${secondEnd}`,
            category: 'phrasebank',
            kind: 'phrase-repetition-advisory',
            severity: 'info',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: state.side,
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

  return phraseReferences;
}
