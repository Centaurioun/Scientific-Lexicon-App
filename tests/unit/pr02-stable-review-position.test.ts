import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { analyzeText } from '@/application/extraction';
import type { NlpEngine } from '@/domain/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  OccurrenceLimitExceededError,
} from '@/domain/processing-limits';
import { createEmptySnapshot } from '@/domain/schema';
import {
  DEFAULT_CANDIDATE_PAGE_SIZE,
  DEFAULT_GROUP_PAGE_SIZE,
  DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
  reconcileSubgroupOccurrencePages,
  resolveAnchoredPage,
} from '@/features/extraction/pagination';
import {
  readProcessingLimits,
  writeProcessingLimits,
} from '@/features/extraction/processing-limits-store';

const noTokenNlp: NlpEngine = {
  async analyze() {
    return [];
  },
};

describe('PR02: stable review anchor across pagination, subgroup state changes, and effective limits', () => {
  it('retains page >= 2 when an acted-on candidate stays visible or is removed under an active state filter', () => {
    // 30 review groups across 2 pages (25 on page 1, 5 on page 2: indices 25..29)
    const prevGroups = Array.from({ length: 30 }, (_, i) => `rg-${String(i + 1).padStart(3, '0')}`);

    // Case 1: Acted-on item on Page 2 (rg-027, index 26) remains visible (e.g. under All filter, stage, or reject)
    const retained = resolveAnchoredPage({
      prevOrder: prevGroups,
      nextOrder: prevGroups,
      currentPage: 2,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: 'rg-027',
    });
    expect(retained.page).toBe(2);
    expect(retained.totalPages).toBe(2);
    expect(retained.anchorKey).toBe('rg-027');

    // Case 2: Acted-on item on Page 2 (rg-027) is approved and removed under 'new-candidate' filter
    const afterRemoveMidPage2 = prevGroups.filter((k) => k !== 'rg-027');
    const resolvedAfterRemove = resolveAnchoredPage({
      prevOrder: prevGroups,
      nextOrder: afterRemoveMidPage2,
      currentPage: 2,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: 'rg-027',
    });
    expect(resolvedAfterRemove.page).toBe(2);
    expect(resolvedAfterRemove.totalPages).toBe(2);
    // Nearest surviving successor in previous order is rg-028 (now at index 26 on Page 2)
    expect(resolvedAfterRemove.anchorKey).toBe('rg-028');

    // Case 3: First item on Page 2 (rg-026, index 25) is removed when no preferredAnchorKey was set
    const afterRemoveFirstOnPage2 = prevGroups.filter((k) => k !== 'rg-026');
    const resolvedFirstOnPage2 = resolveAnchoredPage({
      prevOrder: prevGroups,
      nextOrder: afterRemoveFirstOnPage2,
      currentPage: 2,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: null,
    });
    expect(resolvedFirstOnPage2.page).toBe(2);
    expect(resolvedFirstOnPage2.anchorKey).toBe('rg-027');
  });

  it('ignores a stale selected item from Page 1 when resolving an update on Page >= 2', () => {
    const prevOccs = Array.from({ length: 120 }, (_, i) => `occ:${i * 10}:${i * 10 + 4}`);
    const nextOccs = prevOccs.filter((id) => id !== 'occ:1050:1054');

    // Suppose selectedOccurrenceId in SourceContext is still 'occ:0:4' on Page 1,
    // while the researcher is viewing Page 2 (indices 100..119).
    const resolved = resolveAnchoredPage({
      prevOrder: prevOccs,
      nextOrder: nextOccs,
      currentPage: 2,
      pageSize: DEFAULT_CANDIDATE_PAGE_SIZE,
      preferredAnchorKey: 'occ:0:4',
    });

    expect(resolved.page).toBe(2);
    expect(resolved.anchorKey).toBe('occ:1000:1004');
  });

  it('retains the final page when the last item is removed but predecessors remain, and clamps when the sole last-page item is removed', () => {
    // 27 items: 25 on Page 1, 2 on Page 2 (rg-026, rg-027)
    const twoOnPage2 = Array.from({ length: 27 }, (_, i) => `rg-${String(i + 1).padStart(3, '0')}`);
    const afterRemoveLastOfTwo = twoOnPage2.filter((k) => k !== 'rg-027');

    const keepPage2 = resolveAnchoredPage({
      prevOrder: twoOnPage2,
      nextOrder: afterRemoveLastOfTwo,
      currentPage: 2,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: 'rg-027',
    });
    expect(keepPage2.page).toBe(2);
    expect(keepPage2.totalPages).toBe(2);
    expect(keepPage2.anchorKey).toBe('rg-026');

    // Now remove rg-026 (the sole remaining item on Page 2) -> must clamp to Page 1 with predecessor rg-025
    const afterRemoveSolePage2 = afterRemoveLastOfTwo.filter((k) => k !== 'rg-026');
    const clampToPage1 = resolveAnchoredPage({
      prevOrder: afterRemoveLastOfTwo,
      nextOrder: afterRemoveSolePage2,
      currentPage: 2,
      pageSize: DEFAULT_GROUP_PAGE_SIZE,
      preferredAnchorKey: 'rg-026',
    });
    expect(clampToPage1.page).toBe(1);
    expect(clampToPage1.totalPages).toBe(1);
    expect(clampToPage1.anchorKey).toBe('rg-025');
  });

  it('preserves subgroup occurrence pagination across state and concept association changes by locating surviving occurrences', () => {
    const occIds = Array.from({ length: 100 }, (_, i) => `occ:${i * 6}:${i * 6 + 4}`);
    // Previously on Subgroup Page 3 (indices 50..74) under subgroupKey for 'new-candidate'
    const prevSubgroups = [
      {
        subgroupKey: JSON.stringify(['CD4+', 'new-candidate', [], []]),
        surface: 'CD4+',
        occurrenceIds: occIds,
        page: 3,
        preferredAnchorOccurrenceId: occIds[54]!,
      },
    ];

    // After Create concept + own-commit rematch, subgroupKey changes to 'known-form' with concept/expression IDs
    const newSubgroupKey = JSON.stringify(['CD4+', 'known-form', ['concept-1'], ['expr-1']]);
    const nextSubgroups = [
      {
        subgroupKey: newSubgroupKey,
        surface: 'CD4+',
        occurrences: occIds.map((id) => ({ id })),
      },
    ];

    const reconciled = reconcileSubgroupOccurrencePages({
      prevSubgroups,
      nextSubgroups,
      pageSize: DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
      preferredAnchorOccurrenceId: occIds[54]!,
    });

    const resolved = reconciled.get(newSubgroupKey);
    expect(resolved).toBeDefined();
    expect(resolved?.page).toBe(3);
    expect(resolved?.totalPages).toBe(4);
    expect(resolved?.anchorOccurrenceId).toBe(occIds[54]);

    // Explicit source reveal overrides passive subgroup page to reveal the clicked occurrence
    const revealed = reconcileSubgroupOccurrencePages({
      prevSubgroups,
      nextSubgroups,
      pageSize: DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE,
      preferredAnchorOccurrenceId: occIds[54]!,
      explicitRevealOccurrenceId: occIds[88]!, // index 88 is on Page 4
    });
    expect(revealed.get(newSubgroupKey)?.page).toBe(4);
    expect(revealed.get(newSubgroupKey)?.anchorOccurrenceId).toBe(occIds[88]);
  });

  it('persists saved 10,000 occurrence limit, allows 5,001 distinct spans under 10,000, rejects 10,001 closed, and reports storage write failures truthfully', async () => {
    const emptySnapshot = createEmptySnapshot();
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    // Default is 5,000
    const initial = readProcessingLimits(memoryStorage);
    expect(initial.status).toBe('defaults');
    expect(initial.limits.maxCandidateOccurrences).toBe(5_000);

    const matcher = new RevisionCachedRegisteredMatcher();

    // 5,001 distinct spans fails closed under default 5,000 limit
    await expect(
      analyzeText('CD4+. '.repeat(5_001), emptySnapshot, noTokenNlp, matcher, {
        limits: initial.limits,
      }),
    ).rejects.toThrowError(OccurrenceLimitExceededError);

    // Save 10,000 and verify reload reads 10,000
    const saved = writeProcessingLimits(
      { ...DEFAULT_PROCESSING_LIMITS, maxCandidateOccurrences: 10_000 },
      memoryStorage,
    );
    expect(saved.maxCandidateOccurrences).toBe(10_000);
    const reloaded = readProcessingLimits(memoryStorage);
    expect(reloaded.status).toBe('saved');
    expect(reloaded.limits.maxCandidateOccurrences).toBe(10_000);

    // 5,001 distinct spans now succeeds under saved 10,000 limit
    const run5001 = await analyzeText(
      'CD4+. '.repeat(5_001),
      emptySnapshot,
      noTokenNlp,
      matcher,
      { limits: reloaded.limits },
    );
    expect(run5001.occurrences).toHaveLength(5_001);

    // 10,001 distinct spans fails closed with the configured 10,000 cap
    await expect(
      analyzeText('CD4+. '.repeat(10_001), emptySnapshot, noTokenNlp, matcher, {
        limits: reloaded.limits,
      }),
    ).rejects.toThrow(/exceeded the configured limit of 10,000 distinct occurrence spans/);

    // Failing storage.setItem throws truthful error and does not silently claim success
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() =>
      writeProcessingLimits(
        { ...DEFAULT_PROCESSING_LIMITS, maxCandidateOccurrences: 10_000 },
        throwingStorage,
      ),
    ).toThrow(/Browser storage is unavailable; processing limits were not saved/);
  });
});
