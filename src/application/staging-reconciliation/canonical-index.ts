import { computeConservativeDuplicateKey } from '../../domain/duplicate-policy';
import {
  buildActiveTextAssertionsByExpressionId,
  compareCodeUnits,
  isExpressionProtectedByIndex,
  type Expression,
  type LanguageUse,
  type LibrarySnapshot,
} from '../../domain/schema';
import type { StagingFieldValues } from '../../domain/staging-collections';
import type {
  CanonicalConceptIndex,
  IndexedCanonicalConcept,
} from './contracts';

export function makeFieldConservativeKey(text: string, lang: LanguageUse): string {
  const info = computeConservativeDuplicateKey(text, lang);
  return `${info.kind}:${info.canonicalKey}`;
}

export function makeCaseInsensitiveAdvisoryKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/I\u0307/g, 'i')
    .replace(/\u0130/g, 'i')
    .replace(/i\u0307/g, 'i')
    .toLowerCase()
    .replace(/\u0307/g, '');
}

export function normalizeComparableSubject(text: string): string {
  return makeCaseInsensitiveAdvisoryKey(text);
}

export function makeIntraRowSignature(values: StagingFieldValues): string {
  const enKey = values.enExpression?.trim()
    ? makeFieldConservativeKey(values.enExpression.trim(), { kind: 'language', tag: 'en' })
    : '';
  const trKey = values.trExpression?.trim()
    ? makeFieldConservativeKey(values.trExpression.trim(), { kind: 'language', tag: 'tr' })
    : '';
  const abbrKey = values.abbreviation?.trim() ? `exact:${values.abbreviation.trim()}` : '';
  return `${enKey}\u0000${trKey}\u0000${abbrKey}`;
}

export function getRowMatchKeys(values: StagingFieldValues): {
  readonly enKey: string | null;
  readonly trKey: string | null;
  readonly abbrKey: string | null;
} {
  const enTrim = values.enExpression?.trim() || null;
  const trTrim = values.trExpression?.trim() || null;
  const abbrTrim = values.abbreviation?.trim() || null;
  return {
    enKey: enTrim ? makeFieldConservativeKey(enTrim, { kind: 'language', tag: 'en' }) : null,
    trKey: trTrim ? makeFieldConservativeKey(trTrim, { kind: 'language', tag: 'tr' }) : null,
    abbrKey: abbrTrim ? `exact:${abbrTrim}` : null,
  };
}

export function resolveCanonicalConceptIndex(snapshot: LibrarySnapshot): CanonicalConceptIndex {
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId);
    if (list) list.push(expr);
    else exprsByConcept.set(expr.conceptId, [expr]);
  }

  const byId = new Map<string, IndexedCanonicalConcept>();
  const byEnKey = new Map<string, string[]>();
  const byTrKey = new Map<string, string[]>();
  const byAbbrKey = new Map<string, string[]>();
  const byAdvisoryLower = new Map<string, { conceptId: string; surface: string }[]>();

  const pushUnique = (map: Map<string, string[]>, key: string, cid: string) => {
    const list = map.get(key);
    if (!list) map.set(key, [cid]);
    else if (!list.includes(cid)) list.push(cid);
  };

  const activeTextAssertions = buildActiveTextAssertionsByExpressionId(snapshot.assertions);

  for (const concept of snapshot.concepts) {
    const exprs = (exprsByConcept.get(concept.id) ?? []).sort((a, b) =>
      compareCodeUnits(a.id, b.id),
    );
    const activeExprs = exprs.filter((e) => e.lifecycleStatus === 'active');
    const sourceExprs = activeExprs.length > 0 ? activeExprs : exprs;
    const isActive = concept.lifecycleStatus === 'active' && activeExprs.length > 0;

    const enValues: string[] = [];
    const trValues: string[] = [];
    const abbrValues: string[] = [];
    const enKeys = new Set<string>();
    const trKeys = new Set<string>();
    const abbrKeys = new Set<string>();

    let hasProtected = false;

    for (const e of sourceExprs) {
      if (isExpressionProtectedByIndex(e, activeTextAssertions)) hasProtected = true;
      const trimmed = e.text.trim();
      if (!trimmed) continue;

      const advKey = makeCaseInsensitiveAdvisoryKey(trimmed);
      const advList = byAdvisoryLower.get(advKey);
      if (!advList) byAdvisoryLower.set(advKey, [{ conceptId: concept.id, surface: trimmed }]);
      else if (!advList.some((x) => x.conceptId === concept.id && x.surface === trimmed)) {
        advList.push({ conceptId: concept.id, surface: trimmed });
      }

      if (e.role === 'abbreviation' || e.role === 'acronym') {
        if (!abbrValues.includes(trimmed)) abbrValues.push(trimmed);
        // Abbreviations/symbols are ALWAYS matched strictly case- and symbol-sensitively
        const k = `exact:${trimmed}`;
        abbrKeys.add(k);
        pushUnique(byAbbrKey, k, concept.id);
      }

      if (e.language.kind === 'language' && e.language.tag === 'tr') {
        if (!trValues.includes(trimmed)) trValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, e.language);
        trKeys.add(k);
        pushUnique(byTrKey, k, concept.id);
      } else if (e.language.kind === 'language' && e.language.tag.startsWith('en')) {
        if (e.role !== 'abbreviation' && e.role !== 'acronym') {
          if (!enValues.includes(trimmed)) enValues.push(trimmed);
        }
        const k = makeFieldConservativeKey(trimmed, e.language);
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
      } else {
        // shared / undetermined
        if (e.role !== 'abbreviation' && e.role !== 'acronym') {
          if (!enValues.includes(trimmed)) enValues.push(trimmed);
        }
        const k = `exact:${trimmed}`;
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
        if (e.role === 'abbreviation' || e.role === 'acronym') {
          abbrKeys.add(k);
          pushUnique(byAbbrKey, k, concept.id);
        }
      }
    }

    // Also include concept labels if expressions are sparse
    for (const lbl of concept.labels) {
      const trimmed = lbl.text.trim();
      if (!trimmed) continue;
      const isTr = lbl.language.kind === 'language' && lbl.language.tag === 'tr';
      if (isTr && !trValues.includes(trimmed)) {
        trValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, { kind: 'language', tag: 'tr' });
        trKeys.add(k);
        pushUnique(byTrKey, k, concept.id);
      } else if (!isTr && !enValues.includes(trimmed)) {
        enValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, { kind: 'language', tag: 'en' });
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
      }
    }

    const preferredLabel =
      sourceExprs.find((e) => e.role === 'preferred')?.text ??
      enValues[0] ??
      trValues[0] ??
      abbrValues[0] ??
      concept.labels[0]?.text ??
      concept.id.slice(0, 8);

    const subjectFields = concept.subjectFields.map((s) => s.trim()).filter((s) => s.length > 0);
    const subjectKeys = new Set(subjectFields.map(normalizeComparableSubject));
    const definitions = concept.definitions.map((d) => d.text.trim()).filter((d) => d.length > 0);

    byId.set(concept.id, {
      concept,
      isActive,
      preferredLabel,
      enValues,
      trValues,
      abbrValues,
      subjectFields,
      definitions,
      hasProtectedExpression: hasProtected,
      enKeys,
      trKeys,
      abbrKeys,
      subjectKeys,
    });
  }

  return { byId, byEnKey, byTrKey, byAbbrKey, byAdvisoryLower };
}
