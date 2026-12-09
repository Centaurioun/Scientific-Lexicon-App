import type { ReviewFieldKind } from '../../domain/shared-terminology-review';
import type { StagingFieldValues } from '../../domain/staging-collections';
import {
  makeFieldConservativeKey,
  normalizeComparableSubject,
} from './canonical-index';
import type {
  IndexedCanonicalConcept,
  ReconciliationFieldDiff,
} from './contracts';

export function buildFieldDiffsForConcept(
  values: StagingFieldValues,
  canonical: IndexedCanonicalConcept,
): {
  readonly diffs: readonly ReconciliationFieldDiff[];
  readonly complementary: readonly ReviewFieldKind[];
  readonly missingInStaged: readonly ReviewFieldKind[];
  readonly conflicts: readonly ReconciliationFieldDiff[];
} {
  const diffs: ReconciliationFieldDiff[] = [];
  const complementary: ReviewFieldKind[] = [];
  const missingInStaged: ReviewFieldKind[] = [];
  const conflicts: ReconciliationFieldDiff[] = [];

  const enStaged = values.enExpression?.trim() || null;
  const trStaged = values.trExpression?.trim() || null;
  const abbrStaged = values.abbreviation?.trim() || null;
  const subjStaged = values.subjectField?.trim() || null;
  const defStaged = values.definition?.trim() || null;

  const enExisting = canonical.enValues.length > 0 ? canonical.enValues.join(' / ') : null;
  const trExisting = canonical.trValues.length > 0 ? canonical.trValues.join(' / ') : null;
  const abbrExisting = canonical.abbrValues.length > 0 ? canonical.abbrValues.join(' / ') : null;
  const subjExisting = canonical.subjectFields.length > 0 ? canonical.subjectFields.join('; ') : null;
  const defExisting = canonical.definitions.length > 0 ? canonical.definitions[0] : null;

  // 1. EN expression
  if (enStaged && enExisting) {
    const enKey = makeFieldConservativeKey(enStaged, { kind: 'language', tag: 'en' });
    const exactOrSafe =
      canonical.enValues.includes(enStaged) || canonical.enKeys.has(enKey);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: enExisting,
      stagedValue: enStaged,
      status: exactOrSafe ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactOrSafe) conflicts.push(diff);
  } else if (enStaged && !enExisting) {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: null,
      stagedValue: enStaged,
      status: 'complementary',
    });
    complementary.push('en-expression');
  } else if (!enStaged && enExisting) {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: enExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('en-expression');
  } else {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 2. TR expression
  if (trStaged && trExisting) {
    const trKey = makeFieldConservativeKey(trStaged, { kind: 'language', tag: 'tr' });
    const exactOrSafe =
      canonical.trValues.includes(trStaged) || canonical.trKeys.has(trKey);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: trExisting,
      stagedValue: trStaged,
      status: exactOrSafe ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactOrSafe) conflicts.push(diff);
  } else if (trStaged && !trExisting) {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: null,
      stagedValue: trStaged,
      status: 'complementary',
    });
    complementary.push('tr-expression');
  } else if (!trStaged && trExisting) {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: trExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('tr-expression');
  } else {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 3. Abbreviation (always strict case-sensitive match!)
  if (abbrStaged && abbrExisting) {
    const exactMatch = canonical.abbrValues.includes(abbrStaged);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: abbrExisting,
      stagedValue: abbrStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (abbrStaged && !abbrExisting) {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: null,
      stagedValue: abbrStaged,
      status: 'complementary',
    });
    complementary.push('abbreviation');
  } else if (!abbrStaged && abbrExisting) {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: abbrExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('abbreviation');
  } else {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 4. Subject Field
  if (subjStaged && subjExisting) {
    const normalized = normalizeComparableSubject(subjStaged);
    const exactMatch = canonical.subjectKeys.has(normalized);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: subjExisting,
      stagedValue: subjStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (subjStaged && !subjExisting) {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: null,
      stagedValue: subjStaged,
      status: 'complementary',
    });
    complementary.push('subject-field');
  } else if (!subjStaged && subjExisting) {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: subjExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('subject-field');
  } else {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 5. Definition
  if (defStaged && defExisting) {
    const exactMatch = canonical.definitions.some(
      (d) => d.trim().toLowerCase() === defStaged.toLowerCase(),
    );
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: defExisting,
      stagedValue: defStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (defStaged && !defExisting) {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: null,
      stagedValue: defStaged,
      status: 'complementary',
    });
    complementary.push('definition');
  } else if (!defStaged && defExisting) {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: defExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('definition');
  } else {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  return { diffs, complementary, missingInStaged, conflicts };
}
