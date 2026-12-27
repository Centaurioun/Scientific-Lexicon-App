import type { LibraryRepository } from '@/domain/repository';
import {
  compareCodeUnits,
  languageMatchesFilter,
  parseLibrarySnapshot,
  type Expression,
  type ExpressionRole,
  type LibrarySnapshot,
} from '@/domain/schema';
import { turkishComparisonKey } from './turkish-tokenizer';

export type LookupMode = 'substring' | 'exact' | 'prefix' | 'case-insensitive-view';
export type LibraryLanguageFilter = 'all' | 'en' | 'tr' | 'shared' | 'undetermined';

export interface LookupOptions {
  query?: string;
  mode?: LookupMode;
  language?: LibraryLanguageFilter;
  role?: 'all' | ExpressionRole;
  includeArchived?: boolean;
}

export interface HomonymSibling {
  sharedSurface: string;
  conceptId: string;
}

export async function listLibrary(repo: LibraryRepository): Promise<LibrarySnapshot> {
  const snapshot = await repo.snapshot();
  return parseLibrarySnapshot(snapshot);
}

export function findExpressions(
  snapshot: LibrarySnapshot,
  query: string,
  includeArchived = false,
): Expression[] {
  const activeConceptIds = new Set(
    snapshot.concepts.filter((concept) => concept.lifecycleStatus === 'active').map((concept) => concept.id),
  );
  const matched = snapshot.expressions.filter((expr) => {
    if (!includeArchived && (expr.lifecycleStatus !== 'active' || !activeConceptIds.has(expr.conceptId))) return false;
    return query.length === 0 ? true : expr.text.includes(query);
  });

  return matched.sort((a, b) => {
    const byText = compareCodeUnits(a.text, b.text);
    if (byText !== 0) return byText;
    return compareCodeUnits(a.id, b.id);
  });
}

function foldEnglishCaseSafe(input: string): string {
  return input.normalize('NFC').replace(/İ/g, 'i').toLowerCase();
}

/**
 * Matches an expression against a lookup query under the selected mode.
 *
 * Mode normalization boundary:
 * - `'exact'`, `'prefix'`, and `'substring'` compare raw UTF-16 code units on
 *   `expr.text` and `query` without NFC normalization or case folding.
 * - `'case-insensitive-view'` applies `.normalize('NFC')` before language-aware
 *   case folding (`turkishComparisonKey` for `'tr'`; Turkish-safe `İ -> i` English
 *   folding for `'en'`, `'shared'`, and `'undetermined'`).
 */
function matchesQueryByMode(expr: Expression, query: string, mode: LookupMode): boolean {
  if (query.length === 0) return true;
  switch (mode) {
    case 'substring':
      return expr.text.includes(query);
    case 'exact':
      return expr.text === query;
    case 'prefix':
      return expr.text.startsWith(query);
    case 'case-insensitive-view': {
      if (expr.language.kind === 'language' && expr.language.tag === 'tr') {
        return turkishComparisonKey(expr.text).includes(turkishComparisonKey(query));
      }
      return foldEnglishCaseSafe(expr.text).includes(foldEnglishCaseSafe(query));
    }
  }
}

export function lookupExpressions(
  snapshot: LibrarySnapshot,
  options: LookupOptions = {},
): Expression[] {
  const query = options.query ?? '';
  const mode: LookupMode = options.mode ?? 'substring';
  const language: LibraryLanguageFilter = options.language ?? 'all';
  const role: 'all' | ExpressionRole = options.role ?? 'all';
  const includeArchived = options.includeArchived ?? false;
  const activeConceptIds = new Set(
    snapshot.concepts.filter((concept) => concept.lifecycleStatus === 'active').map((concept) => concept.id),
  );

  const matched = snapshot.expressions.filter((expr) => {
    if (!includeArchived && (expr.lifecycleStatus !== 'active' || !activeConceptIds.has(expr.conceptId))) return false;
    if (language === 'undetermined') {
      if (expr.language.kind !== 'undetermined') return false;
    } else if (!languageMatchesFilter(expr.language, language)) {
      return false;
    }
    if (role !== 'all' && expr.role !== role) {
      return false;
    }
    return matchesQueryByMode(expr, query, mode);
  });

  return matched.sort((a, b) => {
    const byText = compareCodeUnits(a.text, b.text);
    if (byText !== 0) return byText;
    return compareCodeUnits(a.id, b.id);
  });
}

export function findHomonymSiblings(
  snapshot: LibrarySnapshot,
  conceptId: string,
): HomonymSibling[] {
  const activeConceptIds = new Set(
    snapshot.concepts.filter((concept) => concept.lifecycleStatus === 'active').map((concept) => concept.id),
  );
  const ownSurfaces = new Set(
    snapshot.expressions
      .filter((e) => e.conceptId === conceptId && e.lifecycleStatus === 'active' && activeConceptIds.has(e.conceptId))
      .map((e) => e.text),
  );
  if (ownSurfaces.size === 0) return [];

  const seen = new Set<string>();
  const siblings: HomonymSibling[] = [];
  for (const expr of snapshot.expressions) {
    if (expr.conceptId === conceptId || expr.lifecycleStatus !== 'active' || !activeConceptIds.has(expr.conceptId)) {
      continue;
    }
    if (!ownSurfaces.has(expr.text)) continue;
    const key = `${expr.text}\u0000${expr.conceptId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    siblings.push({ sharedSurface: expr.text, conceptId: expr.conceptId });
  }

  return siblings.sort((a, b) => {
    const bySurface = compareCodeUnits(a.sharedSurface, b.sharedSurface);
    if (bySurface !== 0) return bySurface;
    return compareCodeUnits(a.conceptId, b.conceptId);
  });
}
