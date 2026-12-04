import type { TopNRecommendationLimit } from '@/application/candidate-quality';
import type { CurationCartState } from '@/application/curation-cart';
import type { DiscoverWorkspaceLayoutMode } from '@/application/document-session-context';
import type { ReviewGroup } from '@/application/review-groups';
import type { ExtractionRun } from '@/domain/extraction';

/**
 * Strictly RAM-only session store for the active extraction run, staged curation cart,
 * projected full-run Discover review groups, and shared Research/Reading/AI view state
 * across hub transitions.
 * Cleared automatically on browser reload or explicit user Clear action.
 * Never persists raw source text to localStorage, sessionStorage, URLs, or IndexedDB.
 */
let currentSessionRun: ExtractionRun | null = null;
let currentSessionReviewGroups: readonly ReviewGroup[] = [];
let currentSessionCurationCart: CurationCartState | null = null;
let currentSessionSelectedGroupKeys: readonly string[] = [];
let currentSessionSelectedGroupKey: string | null = null;
let currentSessionSelectedOccurrenceId: string | null = null;
let currentSessionLayoutMode: DiscoverWorkspaceLayoutMode = 'research';
let currentSessionTopN: TopNRecommendationLimit = 100;

const sessionRunListeners = new Set<() => void>();

function notifySessionRunListeners(): void {
  for (const listener of sessionRunListeners) {
    try {
      listener();
    } catch {
      // Keep store updates resilient if a subscriber throws.
    }
  }
}

export function subscribeSessionRunStore(listener: () => void): () => void {
  sessionRunListeners.add(listener);
  return () => {
    sessionRunListeners.delete(listener);
  };
}

export function getSessionExtractionRun(): ExtractionRun | null {
  return currentSessionRun;
}

export function setSessionExtractionRun(run: ExtractionRun | null): void {
  const prevId = currentSessionRun?.id ?? null;
  currentSessionRun = run;
  if (!run) {
    currentSessionReviewGroups = [];
    currentSessionCurationCart = null;
    currentSessionSelectedGroupKeys = [];
    currentSessionSelectedGroupKey = null;
    currentSessionSelectedOccurrenceId = null;
  } else if (prevId !== run.id) {
    currentSessionReviewGroups = [];
  }
  notifySessionRunListeners();
}

export function getSessionReviewGroups(): readonly ReviewGroup[] {
  return currentSessionReviewGroups;
}

export function setSessionReviewGroups(groups: readonly ReviewGroup[]): void {
  currentSessionReviewGroups = groups;
  notifySessionRunListeners();
}

export function getSessionCurationCart(): CurationCartState | null {
  return currentSessionCurationCart;
}

export function setSessionCurationCart(cart: CurationCartState | null): void {
  currentSessionCurationCart = cart;
}

export function getSessionSelectedGroupKeys(): readonly string[] {
  return currentSessionSelectedGroupKeys;
}

export function setSessionSelectedGroupKeys(keys: readonly string[]): void {
  currentSessionSelectedGroupKeys = [...keys];
}

export function getSessionSelectedGroupKey(): string | null {
  return currentSessionSelectedGroupKey;
}

export function setSessionSelectedGroupKey(key: string | null): void {
  currentSessionSelectedGroupKey = key;
}

export function getSessionSelectedOccurrenceId(): string | null {
  return currentSessionSelectedOccurrenceId;
}

export function setSessionSelectedOccurrenceId(id: string | null): void {
  currentSessionSelectedOccurrenceId = id;
}

export function getSessionDiscoverLayoutMode(): DiscoverWorkspaceLayoutMode {
  return currentSessionLayoutMode;
}

export function setSessionDiscoverLayoutMode(mode: DiscoverWorkspaceLayoutMode): void {
  currentSessionLayoutMode = mode;
}

export function getSessionTopN(): TopNRecommendationLimit {
  return currentSessionTopN;
}

export function setSessionTopN(topN: TopNRecommendationLimit): void {
  currentSessionTopN = topN;
}

export function clearSessionExtractionRun(): void {
  currentSessionRun = null;
  currentSessionReviewGroups = [];
  currentSessionCurationCart = null;
  currentSessionSelectedGroupKeys = [];
  currentSessionSelectedGroupKey = null;
  currentSessionSelectedOccurrenceId = null;
  notifySessionRunListeners();
}
