import { compareOccurrences } from '@/domain/extraction';
import type { RankedCandidate, RankMode } from '@/domain/ranking';
import { compareCodeUnits, type Occurrence } from '@/domain/schema';

/**
 * Documented conservative English ordinary-word case-family policy for PR01 Discover Review Groups.
 *
 * Rules (strictly read-only display projection; never modifies canonical storage, matcher, or C-value):
 * 1. Only pure ASCII single-space-delimited words qualify for `en-ordinary-case`.
 * 2. Every word token must either be:
 *    - An ordinary English lexical word of length >= 3 in strictly all-lowercase (`^[a-z]{3,}$`)
 *      or strictly TitleCase (`^[A-Z][a-z]{2,}$`), excluding protected short scientific unit stems; OR
 *    - A strictly interior lowercase English function word (`a`, `an`, `as`, `at`, `by`, `in`, `of`, `on`, `or`, `to`)
 *      inside a phrase of 3+ tokens (never leading or trailing, so `vitamin A` vs `vitamin a` stay separate).
 * 3. Everything else stays strictly `exact`:
 *    - Digits (`p53`, `P53`, `IL-6`, `HLA-B27`)
 *    - 1-2 character tokens (`Co`, `CO`, `pH`, `Ph`, `mg`, `Mg`, `PD`, `Na`)
 *    - ALL-CAPS tokens / acronyms (`TNF`, `DNA`, `WHO`, `LOH`, `BRUXISM`, `MRNA`)
 *    - Mixed/camelCase identifiers (`mRNA`, `qPCR`, `kDa`, `cDNA`, `eGFR`)
 *    - Protected 3-letter case-sensitive scientific unit stems (`Cal`/`cal`, `Mol`/`mol`, `Bar`/`bar`, `Rad`/`rad`, `Ohm`/`ohm`, etc.)
 *    - Hyphens, slashes, plus signs, punctuation, symbols (`TNF-α`, `CD4+`, `Na+/K+-ATPase`, hyphenated compounds)
 *    - Non-ASCII / Turkish / Greek / Unicode / emoji (`İstanbul`, `Işık`, `tümör`, `α-synuclein`, `🧬`)
 */
export const REVIEW_GROUP_CASE_POLICY_VERSION = 'en-conservative-case-v1' as const;

export type ReviewGroupFamilyKind = 'en-ordinary-case' | 'exact';

export interface ReviewGroupSurfaceClassification {
  readonly familyKind: ReviewGroupFamilyKind;
  readonly normalizedSurface: string;
  readonly familyKey: string;
  readonly ruleReason:
    | 'ordinary-en-lexical-case'
    | 'exact-protected-or-uncertain';
}

export interface ReviewGroupVariant {
  readonly surface: string;
  readonly count: number;
  readonly firstStart: number;
}

export interface ReviewGroupSubgroup {
  readonly subgroupKey: string;
  readonly surface: string;
  readonly state: Occurrence['state'];
  readonly conceptIds: readonly string[];
  readonly expressionIds: readonly string[];
  readonly occurrences: readonly Occurrence[];
  readonly count: number;
  readonly firstStart: number;
  readonly firstEnd: number;
  /** Underlying raw exact-surface RankedCandidate from ranking.ts (never recalculated from normalized groups). */
  readonly rankedCandidate: RankedCandidate | null;
  readonly rankIndex: number | null;
}

export interface ReviewGroup {
  /** Deterministic, mutation-independent key scoped to run/document identity. */
  readonly key: string;
  readonly scopeId: string;
  readonly familyKind: ReviewGroupFamilyKind;
  readonly normalizedSurface: string;
  readonly displaySurface: string;
  readonly occurrenceCount: number;
  readonly firstStart: number;
  readonly firstEnd: number;
  readonly variants: readonly ReviewGroupVariant[];
  readonly states: readonly Occurrence['state'][];
  readonly countsByState: Readonly<Partial<Record<Occurrence['state'], number>>>;
  readonly hasMixedState: boolean;
  readonly hasMixedAssociations: boolean;
  /** Distinct state/surface/association subgroups preserving ambiguity and exact evidence. */
  readonly subgroups: readonly ReviewGroupSubgroup[];
  /** All original occurrences in deterministic subgroup/source order; IDs, spans, and surfaces untouched. */
  readonly occurrences: readonly Occurrence[];
  /** Highest-ranked underlying raw RankedCandidate among subgroups (for ordering and transparent raw metrics). */
  readonly primaryRankedCandidate: RankedCandidate | null;
  readonly primaryRankIndex: number | null;
}

export interface ProjectReviewGroupsInput {
  readonly scopeId: string;
  readonly occurrences: readonly Occurrence[];
  readonly rankedGroups?: readonly RankedCandidate[];
  readonly rankMode?: RankMode;
}

export interface ReviewGroupOccurrenceLocation {
  readonly groupIndex: number;
  readonly subgroupIndex: number;
  readonly occurrenceIndexInSubgroup: number;
  readonly occurrenceIndexInGroup: number;
  readonly group: ReviewGroup;
  readonly subgroup: ReviewGroupSubgroup;
  readonly occurrence: Occurrence;
}

const ORDINARY_EN_WORD_RE = /^(?:[a-z]{3,}|[A-Z][a-z]{2,})$/;
const INTERIOR_LOWERCASE_FUNCTION_WORDS = new Set([
  'a',
  'an',
  'as',
  'at',
  'by',
  'in',
  'of',
  'on',
  'or',
  'to',
]);
const PROTECTED_SHORT_SCIENTIFIC_UNITS = new Set([
  'mol',
  'rad',
  'kat',
  'bar',
  'atm',
  'lux',
  'ohm',
  'erg',
  'tor',
  'rpm',
  'ppm',
  'ppb',
  'ppt',
  'cfu',
  'pfu',
  'psi',
  'cal',
]);

const STATE_DISPLAY_ORDER: readonly Occurrence['state'][] = [
  'ambiguous',
  'possible-new-form',
  'new-candidate',
  'known-form',
];

function isConservativeEnOrdinaryPhrase(surface: string): boolean {
  if (surface.length === 0) return false;
  if (surface !== surface.trim()) return false;
  // Require strictly single ASCII space separators (no tabs, newlines, or multiple spaces)
  if (/[^\S ]| {2,}/.test(surface)) return false;

  const tokens = surface.split(' ');
  if (tokens.length === 0) return false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (
      tokens.length >= 3 &&
      i > 0 &&
      i < tokens.length - 1 &&
      INTERIOR_LOWERCASE_FUNCTION_WORDS.has(token)
    ) {
      continue;
    }
    if (!ORDINARY_EN_WORD_RE.test(token)) {
      return false;
    }
    if (PROTECTED_SHORT_SCIENTIFIC_UNITS.has(token.toLowerCase())) {
      return false;
    }
  }

  return true;
}

export function classifyReviewGroupSurface(surface: string): ReviewGroupSurfaceClassification {
  if (isConservativeEnOrdinaryPhrase(surface)) {
    const normalizedSurface = surface.toLowerCase();
    return {
      familyKind: 'en-ordinary-case',
      normalizedSurface,
      familyKey: JSON.stringify(['en-ordinary-case', normalizedSurface]),
      ruleReason: 'ordinary-en-lexical-case',
    };
  }

  return {
    familyKind: 'exact',
    normalizedSurface: surface,
    familyKey: JSON.stringify(['exact', surface]),
    ruleReason: 'exact-protected-or-uncertain',
  };
}

/**
 * Produces a stable, deterministic group key scoped to run/document identity (`scopeId`).
 * Strictly independent of mutable review status, concept associations, and occurrence count.
 */
export function makeReviewGroupKey(scopeId: string, surface: string): string {
  const cls = classifyReviewGroupSurface(surface);
  return JSON.stringify(['rg-v1', scopeId, cls.familyKind, cls.normalizedSurface]);
}

function makeSubgroupKey(occ: Occurrence): string {
  const concepts = [...occ.conceptIds].sort(compareCodeUnits);
  const exprs = [...occ.expressionIds].sort(compareCodeUnits);
  return JSON.stringify([occ.surface, occ.state, concepts, exprs]);
}

function makeAssociationSignature(occ: Occurrence): string {
  const concepts = [...occ.conceptIds].sort(compareCodeUnits);
  const exprs = [...occ.expressionIds].sort(compareCodeUnits);
  return JSON.stringify([concepts, exprs]);
}

function pickRepresentativeDisplaySurface(
  variants: readonly ReviewGroupVariant[],
  normalizedSurface: string,
  familyKind: ReviewGroupFamilyKind,
): string {
  if (variants.length === 0) return normalizedSurface;
  if (variants.length === 1) return variants[0]!.surface;

  const sorted = [...variants].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (familyKind === 'en-ordinary-case') {
      const aLower = a.surface === normalizedSurface ? 1 : 0;
      const bLower = b.surface === normalizedSurface ? 1 : 0;
      if (bLower !== aLower) return bLower - aLower;
    }
    if (a.firstStart !== b.firstStart) return a.firstStart - b.firstStart;
    return compareCodeUnits(a.surface, b.surface);
  });

  return sorted[0]!.surface;
}

/**
 * Projects a filtered list of raw occurrences into read-only compact unique Review Groups.
 *
 * Guarantees:
 * - Never mutates input occurrences, spans, IDs, or surfaces.
 * - Never recalculates C-value from normalized groups; inherits order and raw features from `rankedGroups`.
 * - Preserves separate state/association subgroups inside each group for ambiguity and explicit per-occurrence actions.
 * - Zero writes, zero automatic resolution/merge/approval.
 */
export function projectReviewGroups(input: ProjectReviewGroupsInput): ReviewGroup[] {
  const { scopeId, occurrences, rankedGroups = [] } = input;
  if (occurrences.length === 0) return [];

  const rankEntryByOccId = new Map<string, { rankIndex: number; item: RankedCandidate }>();
  for (let idx = 0; idx < rankedGroups.length; idx += 1) {
    const item = rankedGroups[idx]!;
    for (const occId of item.group.occurrenceIds) {
      if (!rankEntryByOccId.has(occId)) {
        rankEntryByOccId.set(occId, { rankIndex: idx, item });
      }
    }
  }

  interface MutableSubgroup {
    subgroupKey: string;
    surface: string;
    state: Occurrence['state'];
    conceptIds: string[];
    expressionIds: string[];
    occurrences: Occurrence[];
    firstStart: number;
    firstEnd: number;
    rankedCandidate: RankedCandidate | null;
    rankIndex: number | null;
  }

  interface MutableGroup {
    key: string;
    scopeId: string;
    familyKind: ReviewGroupFamilyKind;
    normalizedSurface: string;
    firstStart: number;
    firstEnd: number;
    variantsBySurface: Map<string, { surface: string; count: number; firstStart: number }>;
    countsByState: Partial<Record<Occurrence['state'], number>>;
    associationSignatures: Set<string>;
    subgroupsByKey: Map<string, MutableSubgroup>;
    seenOccIds: Set<string>;
    primaryRankedCandidate: RankedCandidate | null;
    primaryRankIndex: number | null;
  }

  const groupsByKey = new Map<string, MutableGroup>();

  for (const occ of occurrences) {
    const cls = classifyReviewGroupSurface(occ.surface);
    const groupKey = JSON.stringify(['rg-v1', scopeId, cls.familyKind, cls.normalizedSurface]);

    let group = groupsByKey.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        scopeId,
        familyKind: cls.familyKind,
        normalizedSurface: cls.normalizedSurface,
        firstStart: occ.start,
        firstEnd: occ.end,
        variantsBySurface: new Map(),
        countsByState: {},
        associationSignatures: new Set(),
        subgroupsByKey: new Map(),
        seenOccIds: new Set(),
        primaryRankedCandidate: null,
        primaryRankIndex: null,
      };
      groupsByKey.set(groupKey, group);
    }

    if (group.seenOccIds.has(occ.id)) {
      continue;
    }
    group.seenOccIds.add(occ.id);

    if (
      occ.start < group.firstStart ||
      (occ.start === group.firstStart && occ.end > group.firstEnd)
    ) {
      group.firstStart = occ.start;
      group.firstEnd = occ.end;
    }

    const existingVariant = group.variantsBySurface.get(occ.surface);
    if (existingVariant) {
      existingVariant.count += 1;
      if (occ.start < existingVariant.firstStart) {
        existingVariant.firstStart = occ.start;
      }
    } else {
      group.variantsBySurface.set(occ.surface, {
        surface: occ.surface,
        count: 1,
        firstStart: occ.start,
      });
    }

    group.countsByState[occ.state] = (group.countsByState[occ.state] ?? 0) + 1;
    group.associationSignatures.add(makeAssociationSignature(occ));

    const rankEntry = rankEntryByOccId.get(occ.id) ?? null;
    if (
      rankEntry &&
      (group.primaryRankIndex === null || rankEntry.rankIndex < group.primaryRankIndex)
    ) {
      group.primaryRankIndex = rankEntry.rankIndex;
      group.primaryRankedCandidate = rankEntry.item;
    }

    const sgKey = makeSubgroupKey(occ);
    let subgroup = group.subgroupsByKey.get(sgKey);
    if (!subgroup) {
      subgroup = {
        subgroupKey: sgKey,
        surface: occ.surface,
        state: occ.state,
        conceptIds: [...occ.conceptIds].sort(compareCodeUnits),
        expressionIds: [...occ.expressionIds].sort(compareCodeUnits),
        occurrences: [],
        firstStart: occ.start,
        firstEnd: occ.end,
        rankedCandidate: rankEntry?.item ?? null,
        rankIndex: rankEntry?.rankIndex ?? null,
      };
      group.subgroupsByKey.set(sgKey, subgroup);
    } else {
      if (
        occ.start < subgroup.firstStart ||
        (occ.start === subgroup.firstStart && occ.end > subgroup.firstEnd)
      ) {
        subgroup.firstStart = occ.start;
        subgroup.firstEnd = occ.end;
      }
      if (
        rankEntry &&
        (subgroup.rankIndex === null || rankEntry.rankIndex < subgroup.rankIndex)
      ) {
        subgroup.rankIndex = rankEntry.rankIndex;
        subgroup.rankedCandidate = rankEntry.item;
      }
    }

    subgroup.occurrences.push(occ);
  }

  const result: ReviewGroup[] = [];

  for (const group of groupsByKey.values()) {
    const variants: ReviewGroupVariant[] = Array.from(group.variantsBySurface.values()).sort(
      (a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (a.firstStart !== b.firstStart) return a.firstStart - b.firstStart;
        return compareCodeUnits(a.surface, b.surface);
      },
    );

    const displaySurface = pickRepresentativeDisplaySurface(
      variants,
      group.normalizedSurface,
      group.familyKind,
    );

    const states = STATE_DISPLAY_ORDER.filter((state) => (group.countsByState[state] ?? 0) > 0);

    const subgroups: ReviewGroupSubgroup[] = Array.from(group.subgroupsByKey.values())
      .map((sg) => {
        const sortedOccs = [...sg.occurrences].sort(compareOccurrences);
        return {
          subgroupKey: sg.subgroupKey,
          surface: sg.surface,
          state: sg.state,
          conceptIds: sg.conceptIds,
          expressionIds: sg.expressionIds,
          occurrences: sortedOccs,
          count: sortedOccs.length,
          firstStart: sg.firstStart,
          firstEnd: sg.firstEnd,
          rankedCandidate: sg.rankedCandidate,
          rankIndex: sg.rankIndex,
        };
      })
      .sort((a, b) => {
        if (a.rankIndex !== null && b.rankIndex !== null && a.rankIndex !== b.rankIndex) {
          return a.rankIndex - b.rankIndex;
        }
        if (a.rankIndex !== null && b.rankIndex === null) return -1;
        if (a.rankIndex === null && b.rankIndex !== null) return 1;
        if (a.firstStart !== b.firstStart) return a.firstStart - b.firstStart;
        return compareCodeUnits(a.subgroupKey, b.subgroupKey);
      });

    const allOccurrences = subgroups.flatMap((sg) => sg.occurrences);

    result.push({
      key: group.key,
      scopeId: group.scopeId,
      familyKind: group.familyKind,
      normalizedSurface: group.normalizedSurface,
      displaySurface,
      occurrenceCount: allOccurrences.length,
      firstStart: group.firstStart,
      firstEnd: group.firstEnd,
      variants,
      states,
      countsByState: group.countsByState,
      hasMixedState: states.length > 1,
      hasMixedAssociations: group.associationSignatures.size > 1,
      subgroups,
      occurrences: allOccurrences,
      primaryRankedCandidate: group.primaryRankedCandidate,
      primaryRankIndex: group.primaryRankIndex,
    });
  }

  result.sort((a, b) => {
    if (
      a.primaryRankIndex !== null &&
      b.primaryRankIndex !== null &&
      a.primaryRankIndex !== b.primaryRankIndex
    ) {
      return a.primaryRankIndex - b.primaryRankIndex;
    }
    if (a.primaryRankIndex !== null && b.primaryRankIndex === null) return -1;
    if (a.primaryRankIndex === null && b.primaryRankIndex !== null) return 1;
    if (a.firstStart !== b.firstStart) return a.firstStart - b.firstStart;
    const lenDiff = b.firstEnd - b.firstStart - (a.firstEnd - a.firstStart);
    if (lenDiff !== 0) return lenDiff;
    return compareCodeUnits(a.key, b.key);
  });

  return result;
}

/**
 * Finds the exact review group, subgroup, and occurrence indices for a given occurrence ID
 * so source-panel selection can deterministically reveal and highlight the matching span.
 */
export function findReviewGroupForOccurrence(
  groups: readonly ReviewGroup[],
  occurrenceId: string | null,
): ReviewGroupOccurrenceLocation | null {
  if (!occurrenceId) return null;
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex]!;
    let offsetInGroup = 0;
    for (let subgroupIndex = 0; subgroupIndex < group.subgroups.length; subgroupIndex += 1) {
      const subgroup = group.subgroups[subgroupIndex]!;
      for (
        let occurrenceIndexInSubgroup = 0;
        occurrenceIndexInSubgroup < subgroup.occurrences.length;
        occurrenceIndexInSubgroup += 1
      ) {
        const occurrence = subgroup.occurrences[occurrenceIndexInSubgroup]!;
        if (occurrence.id === occurrenceId) {
          return {
            groupIndex,
            subgroupIndex,
            occurrenceIndexInSubgroup,
            occurrenceIndexInGroup: offsetInGroup + occurrenceIndexInSubgroup,
            group,
            subgroup,
            occurrence,
          };
        }
      }
      offsetInGroup += subgroup.occurrences.length;
    }
  }
  return null;
}
