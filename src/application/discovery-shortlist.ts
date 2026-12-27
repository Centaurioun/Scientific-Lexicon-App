import { computeConservativeDuplicateKey } from '@/domain/duplicate-policy';
import type { LibrarySnapshot } from '@/domain/schema';
import type { ScientificCandidateAssessment } from './candidate-quality';
import type { ReviewGroup } from './review-groups';

type QualityMap = ReadonlyMap<string, ScientificCandidateAssessment>;

// Apply the bulk planner's exact and conservative duplicate keys once per expression.
// Discovery has no confirmed target language yet, so check both supported languages.
function indexDictionary(snapshot: LibrarySnapshot) {
  const active = new Set(snapshot.concepts.filter(c => c.lifecycleStatus === 'active').map(c => c.id));
  const expressions = new Map(snapshot.expressions.map(e => [e.id, e]));
  // null denotes an inactive collision or more than one identity.
  const identities = new Map<string, string | null>();
  function record(key: string, id: string | null) {
    const prior = identities.get(key);
    identities.set(key, prior === undefined || prior === id ? id : null);
  }
  for (const e of snapshot.expressions) {
    const id = active.has(e.conceptId) && e.lifecycleStatus === 'active' ? e.conceptId : null;
    record('exact:' + e.text, id);
    const key = computeConservativeDuplicateKey(e.text, e.language);
    if (key.kind !== 'exact') record(key.kind + ':' + key.canonicalKey, id);
  }

  return (group: ReviewGroup) => {
    if (group.hasMixedState || group.hasMixedAssociations ||
        group.states.includes('ambiguous') || group.states.includes('possible-new-form')) {
      return 'needsReview';
    }
    const matches = new Set<string | null>();
    for (const variant of group.variants) {
      const text = variant.surface.trim();
      const exact = identities.get('exact:' + text);
      if (exact !== undefined) matches.add(exact);
      for (const tag of ['en', 'tr'] as const) {
        const key = computeConservativeDuplicateKey(text, { kind: 'language', tag });
        const match = identities.get(key.kind + ':' + key.canonicalKey);
        if (match !== undefined) matches.add(match);
      }
    }
    if (matches.has(null) || matches.size > 1) return 'needsReview';
    for (const occurrence of group.occurrences) {
      if (occurrence.state === 'known-form') {
        const id = occurrence.conceptIds[0];
        if (!id || occurrence.conceptIds.length !== 1 || !matches.has(id) ||
            !occurrence.expressionIds.length || occurrence.expressionIds.some(key => {
              const expression = expressions.get(key);
              return expression?.conceptId !== id || expression.lifecycleStatus !== 'active' ||
                expression.text !== occurrence.surface;
            })) return 'needsReview';
      } else if (occurrence.conceptIds.length || occurrence.expressionIds.length) {
        return 'needsReview';
      }
      if (occurrence.resolvedConceptId && !matches.has(occurrence.resolvedConceptId)) return 'needsReview';
    }
    return matches.size ? 'known' : 'newTerms';
  };
}

function isCohortFragment(group: ReviewGroup) {
  return /^(?:patients?|participants?|subjects?|individuals?)\s+(?:with|without)\s+/i.test(group.displaySurface);
}

function isProse(quality: ScientificCandidateAssessment) {
  return !quality.isEligibleForTopNRecommendation || quality.category === 'academic-phraseology';
}

// Sweep longest-first at each offset. A single independent occurrence protects the group.
function independentKeys(groups: readonly ReviewGroup[], quality: QualityMap) {
  const spans = groups.flatMap(group => {
    const assessment = quality.get(group.key);
    if (!assessment || isProse(assessment) || isCohortFragment(group)) return [];
    return group.occurrences.map(({ start, end }) => ({ start, end, key: group.key }));
  });
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const independent = new Set<string>();
  let right = -1;
  let left = -1;
  for (const span of spans) {
    if (span.end > right || (span.start === left && span.end === right)) {
      independent.add(span.key);
      right = span.end;
      left = span.start;
    }
  }
  return independent;
}

export function projectDiscoveryShortlist(
  groups: readonly ReviewGroup[],
  qualityByGroupKey: QualityMap,
  snapshot: LibrarySnapshot | null | undefined,
  rejectedIds: ReadonlySet<string>,
) {
  const result: Record<'newTerms' | 'needsReview' | 'known' | 'excluded', ReviewGroup[]> = {
    newTerms: [], needsReview: [], known: [], excluded: [],
  };
  const classify = snapshot ? indexDictionary(snapshot) : undefined;
  const independent = independentKeys(groups, qualityByGroupKey);
  for (const group of groups) {
    if (group.occurrences.every(o => rejectedIds.has(o.id))) {
      result.excluded.push(group);
      continue;
    }
    const identity = group.occurrences.some(o => rejectedIds.has(o.id))
      ? 'needsReview'
      : classify?.(group) ?? 'needsReview';
    const quality = qualityByGroupKey.get(group.key);
    if (identity !== 'newTerms') result[identity].push(group);
    else if (!quality) result.needsReview.push(group);
    else if (isCohortFragment(group) ||
        (!quality.isProtectedScientificForm && (isProse(quality) || !independent.has(group.key)))) {
      result.excluded.push(group);
    } else if (quality.category === 'uncertain') {
      // An unmatched surface without positive evidence is not a recommendation.
      result.needsReview.push(group);
    } else result.newTerms.push(group);
  }
  return result;
}
