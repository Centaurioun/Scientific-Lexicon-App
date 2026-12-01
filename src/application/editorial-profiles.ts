import { turkishSurfaceLowercase } from '@/application/turkish-tokenizer';
import { deepFreeze } from '@/domain/changes';
import type {
  EditorialProfileLocale,
  EditorialProfileRecord,
  EditorialRuleKind,
  EditorialRuleRecord,
  EditorialRuleScope,
  PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import { compareCodeUnits, formatLanguageUse } from '@/domain/schema';

export type EditorialConflictKind =
  | 'preferred-vs-avoid-contradiction'
  | 'conflicting-preferred-replacements'
  | 'duplicate-rule-target';

export interface EditorialRuleConflict {
  readonly conflictId: string;
  readonly kind: EditorialConflictKind;
  readonly ruleIds: readonly [string, string];
  readonly language: string;
  readonly overlappingScopes: readonly [EditorialRuleScope, EditorialRuleScope];
  readonly explanation: string;
  readonly advisoryOnly: true;
  readonly autoResolved: false;
}

export interface EditorialProfileInspection {
  readonly profile: EditorialProfileRecord;
  readonly activeRules: readonly EditorialRuleRecord[];
  readonly inactiveRules: readonly EditorialRuleRecord[];
  readonly conflicts: readonly EditorialRuleConflict[];
  readonly advisoryOnly: true;
  readonly preferredIsNotVerified: true;
  readonly disclosure: string;
}

export interface Wp06LiteralRuleProjection {
  readonly ruleId: string;
  readonly kind: EditorialRuleKind;
  readonly language: string;
  readonly scopeSection: EditorialRuleScope;
  readonly literalTarget: string;
  readonly preferredReplacement: string | null;
  readonly caseSensitive: boolean;
  readonly rationale: string;
  readonly advisoryOnly: true;
}

export interface Wp06PreferredVariantProjection {
  readonly phraseId: string;
  readonly variantId: string;
  readonly text: string;
  readonly language: string;
  readonly section: string;
  readonly rhetoricalFunction: string;
}

/**
 * Typed read-only projection interface exposed by WP05 for future WP06 writing/translation QA.
 * Does NOT execute any WP06 writing audit or mutate canonical protected expressions.
 */
export interface Wp06EditorialQaPolicyProjection {
  readonly policyVersion: 1;
  readonly workspaceRevision: number;
  readonly profileId: string;
  readonly profileName: string;
  readonly locale: EditorialProfileLocale;
  readonly advisoryOnly: true;
  readonly autoApplyForbidden: true;
  readonly wp06AuditExecuted: false;
  readonly literalRules: readonly Wp06LiteralRuleProjection[];
  readonly preferredVariants: readonly Wp06PreferredVariantProjection[];
  readonly conflicts: readonly EditorialRuleConflict[];
  readonly protectedCanonicalSurfaces: readonly string[];
  readonly protectedCanonicalNotice: string;
}

function scopesOverlap(a: EditorialRuleScope, b: EditorialRuleScope): boolean {
  return a === 'all' || b === 'all' || a === b;
}

function normalizeLiteralForComparison(target: string, languageLabel: string): string {
  const nfc = target.normalize('NFC');
  if (languageLabel === 'tr') {
    return turkishSurfaceLowercase(nfc);
  }
  return nfc.toLowerCase();
}

function literalsCollide(
  targetA: string,
  caseSensitiveA: boolean,
  targetB: string,
  caseSensitiveB: boolean,
  languageLabel: string,
): boolean {
  if (caseSensitiveA && caseSensitiveB) {
    return targetA === targetB;
  }
  return (
    normalizeLiteralForComparison(targetA, languageLabel) ===
    normalizeLiteralForComparison(targetB, languageLabel)
  );
}

/**
 * Deterministic advisory conflict inspector for declarative literal editorial rules (WP05 P5).
 * Surfaces overlapping contradictions explicitly and never silently resolves or prioritizes rules.
 */
export function detectEditorialRuleConflicts(
  rules: readonly EditorialRuleRecord[],
): readonly EditorialRuleConflict[] {
  const active = [...rules]
    .filter((r) => r.active)
    .sort((a, b) => compareCodeUnits(a.id, b.id));

  const conflicts: EditorialRuleConflict[] = [];
  const seen = new Set<string>();

  const pushConflict = (
    kind: EditorialConflictKind,
    a: EditorialRuleRecord,
    b: EditorialRuleRecord,
    explanation: string,
  ) => {
    const pair: [string, string] =
      compareCodeUnits(a.id, b.id) <= 0 ? [a.id, b.id] : [b.id, a.id];
    const conflictId = `${kind}:${pair[0]}:${pair[1]}`;
    if (seen.has(conflictId)) return;
    seen.add(conflictId);
    conflicts.push({
      conflictId,
      kind,
      ruleIds: pair,
      language: formatLanguageUse(a.language),
      overlappingScopes: [a.scopeSection, b.scopeSection],
      explanation,
      advisoryOnly: true,
      autoResolved: false,
    });
  };

  for (let i = 0; i < active.length; i += 1) {
    const a = active[i];
    const langA = formatLanguageUse(a.language);
    for (let j = i + 1; j < active.length; j += 1) {
      const b = active[j];
      const langB = formatLanguageUse(b.language);
      if (langA !== langB) continue;
      if (!scopesOverlap(a.scopeSection, b.scopeSection)) continue;

      // 1. Conflicting preferred-form replacements for overlapping target
      if (
        a.kind === 'preferred-form' &&
        b.kind === 'preferred-form' &&
        literalsCollide(
          a.literalTarget,
          a.caseSensitive,
          b.literalTarget,
          b.caseSensitive,
          langA,
        )
      ) {
        if (a.preferredReplacement !== b.preferredReplacement) {
          pushConflict(
            'conflicting-preferred-replacements',
            a,
            b,
            `Active preferred-form rules "${a.id}" (→ "${a.preferredReplacement}") and "${b.id}" (→ "${b.preferredReplacement}") specify conflicting replacements for "${a.literalTarget}" in overlapping scope (${a.scopeSection} / ${b.scopeSection}).`,
          );
        } else {
          pushConflict(
            'duplicate-rule-target',
            a,
            b,
            `Duplicate active preferred-form target "${a.literalTarget}" across rules "${a.id}" and "${b.id}" in overlapping scope (${a.scopeSection} / ${b.scopeSection}).`,
          );
        }
        continue;
      }

      // 2. Contradictory preferred-form vs avoid-form
      const checkPreferredVsAvoid = (pref: EditorialRuleRecord, avoid: EditorialRuleRecord) => {
        if (
          pref.preferredReplacement &&
          literalsCollide(
            pref.preferredReplacement,
            pref.caseSensitive,
            avoid.literalTarget,
            avoid.caseSensitive,
            langA,
          )
        ) {
          pushConflict(
            'preferred-vs-avoid-contradiction',
            pref,
            avoid,
            `Rule "${pref.id}" prefers "${pref.preferredReplacement}" while rule "${avoid.id}" marks "${avoid.literalTarget}" as avoid-form in overlapping scope (${pref.scopeSection} / ${avoid.scopeSection}).`,
          );
          return true;
        }
        if (
          literalsCollide(
            pref.literalTarget,
            pref.caseSensitive,
            avoid.literalTarget,
            avoid.caseSensitive,
            langA,
          )
        ) {
          pushConflict(
            'preferred-vs-avoid-contradiction',
            pref,
            avoid,
            `Rule "${pref.id}" and avoid-form rule "${avoid.id}" both target "${pref.literalTarget}" in overlapping scope (${pref.scopeSection} / ${avoid.scopeSection}).`,
          );
          return true;
        }
        return false;
      };

      if (a.kind === 'preferred-form' && b.kind === 'avoid-form') {
        checkPreferredVsAvoid(a, b);
        continue;
      }
      if (b.kind === 'preferred-form' && a.kind === 'avoid-form') {
        checkPreferredVsAvoid(b, a);
        continue;
      }

      // 3. Same kind & colliding literal target in overlapping scope
      if (
        a.kind === b.kind &&
        literalsCollide(
          a.literalTarget,
          a.caseSensitive,
          b.literalTarget,
          b.caseSensitive,
          langA,
        )
      ) {
        pushConflict(
          'duplicate-rule-target',
          a,
          b,
          `Active ${a.kind} rules "${a.id}" and "${b.id}" target overlapping literal "${a.literalTarget}" (${a.scopeSection} / ${b.scopeSection}).`,
        );
      }
    }
  }

  conflicts.sort((a, b) => compareCodeUnits(a.conflictId, b.conflictId));
  return deepFreeze(conflicts);
}

export function inspectEditorialProfile(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  profileId: string,
): EditorialProfileInspection {
  const profile = snapshot.profiles.find((p) => p.id === profileId);
  if (!profile) {
    throw new Error(`Editorial profile "${profileId}" does not exist in workspace.`);
  }

  const ruleMap = new Map(snapshot.rules.map((r) => [r.id, r]));
  const profileRules: EditorialRuleRecord[] = [];
  for (const rid of profile.ruleIds) {
    const rule = ruleMap.get(rid);
    if (rule) profileRules.push(rule);
  }

  const activeRules = profileRules
    .filter((r) => r.active)
    .sort((a, b) => compareCodeUnits(a.id, b.id));
  const inactiveRules = profileRules
    .filter((r) => !r.active)
    .sort((a, b) => compareCodeUnits(a.id, b.id));
  const conflicts = detectEditorialRuleConflicts(profileRules);

  return deepFreeze({
    profile,
    activeRules,
    inactiveRules,
    conflicts,
    advisoryOnly: true,
    preferredIsNotVerified: true,
    disclosure:
      'Editorial rules are declarative literal house-style preferences (advisory only, zero regex, zero automatic rewriting). Preferred style does NOT establish scientific verification or alter canonical terminology.',
  });
}

/**
 * Produces a read-only frozen policy projection for future WP06 writing/translation QA.
 * Never executes a WP06 writing audit and never alters protected canonical terminology.
 */
export function buildWp06EditorialQaPolicy(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  profileId: string,
  protectedCanonicalSurfaces: readonly string[] = [],
): Wp06EditorialQaPolicyProjection {
  const inspection = inspectEditorialProfile(snapshot, profileId);

  const literalRules: Wp06LiteralRuleProjection[] = inspection.activeRules.map((r) => ({
    ruleId: r.id,
    kind: r.kind,
    language: formatLanguageUse(r.language),
    scopeSection: r.scopeSection,
    literalTarget: r.literalTarget,
    preferredReplacement: r.preferredReplacement ?? null,
    caseSensitive: r.caseSensitive,
    rationale: r.rationale,
    advisoryOnly: true,
  }));

  const phraseMap = new Map(snapshot.phrases.map((p) => [p.id, p]));
  const preferredVariants: Wp06PreferredVariantProjection[] = snapshot.variants
    .filter((v) => {
      if (v.role !== 'preferred') return false;
      const phrase = phraseMap.get(v.phraseId);
      return Boolean(phrase && !phrase.archived);
    })
    .map((v) => {
      const phrase = phraseMap.get(v.phraseId)!;
      return {
        phraseId: v.phraseId,
        variantId: v.id,
        text: v.text,
        language: formatLanguageUse(v.language),
        section: phrase.section,
        rhetoricalFunction: phrase.rhetoricalFunction,
      };
    })
    .sort((a, b) => compareCodeUnits(a.variantId, b.variantId));

  const sortedProtected = Array.from(new Set(protectedCanonicalSurfaces)).sort(compareCodeUnits);

  return deepFreeze({
    policyVersion: 1,
    workspaceRevision: snapshot.workspaceRevision,
    profileId: inspection.profile.id,
    profileName: inspection.profile.name,
    locale: inspection.profile.locale,
    advisoryOnly: true,
    autoApplyForbidden: true,
    wp06AuditExecuted: false,
    literalRules,
    preferredVariants,
    conflicts: inspection.conflicts,
    protectedCanonicalSurfaces: sortedProtected,
    protectedCanonicalNotice:
      'Protected canonical expressions (user-confirmed terminology) are passed read-only so future WP06 advisory checks never recommend overriding protected canonical terms.',
  });
}
