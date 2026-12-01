import {
  CANONICAL_SCHEMA_VERSION,
  parseLibrarySnapshot,
  type AppliedBatch,
  type Concept,
  type Expression,
  type LanguageUse,
  type LexicalMetadata,
  type LibrarySnapshot,
  type Provenance,
  type VerificationAssertion,
} from './schema';
import {
  parseLibrarySnapshotV1,
  type LibrarySnapshotV1,
} from './schema-v1';

export const LEGACY_V1_MIGRATED_GENERATION_PREFIX = 'legacy-v1:' as const;

export interface MigrateV1ToV2Options {
  readonly newGeneration: string;
  readonly migratedAt: string;
  readonly sourceV1Digest: string;
  readonly eventId?: string;
}

/**
 * Pure deterministic v1 -> v2 migration.
 * - Preserves exact IDs, revisions, Unicode texts, exact UTF-16 run spans, assertions,
 *   provenance pointers, batches (marked originSchemaVersion: 1, replayable: false), and audit entries.
 * - Never invents definitions, domains, morphological classes, or external evidence.
 * - Advances libraryRevision by 1 (checked for safe integer overflow) and appends a `migrated-v1`
 *   RecoveryEvent recording the exact verified v1 digest.
 */
export function migrateLibrarySnapshotV1ToV2(
  v1Input: LibrarySnapshotV1,
  options: MigrateV1ToV2Options,
): LibrarySnapshot {
  const v1 = parseLibrarySnapshotV1(v1Input);

  if (!Number.isSafeInteger(v1.libraryRevision + 1)) {
    throw new Error('Cannot migrate v1 library: advancing libraryRevision would overflow Number.MAX_SAFE_INTEGER.');
  }

  const nextRevision = v1.libraryRevision + 1;
  const legacyGenerationMarker = `${LEGACY_V1_MIGRATED_GENERATION_PREFIX}${options.sourceV1Digest.slice(0, 16)}`;

  const concepts: Concept[] = v1.concepts.map((c) => ({
    id: c.id,
    revision: c.revision,
    lifecycleStatus: 'active',
    mergedIntoConceptId: null,
    labels: [],
    subjectFields: [],
    definitions: [],
    notes: '',
    domainProfileIds: [],
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }));

  const expressions: Expression[] = v1.expressions.map((e) => ({
    id: e.id,
    conceptId: e.conceptId,
    revision: e.revision,
    text: e.text,
    language: e.language,
    role: e.role,
    lifecycleStatus: 'active',
    lexicalMetadata: {
      classKind: 'unknown',
      allowlistedAlternates: [],
      blockedForms: [],
      note: '',
      policyRevision: 0,
    },
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  }));

  const assertions: VerificationAssertion[] = v1.assertions.map((a) => ({
    ...a,
    status: 'active',
    revokedAt: null,
    revocationReason: null,
  }));

  const provenance: Provenance[] = v1.provenance.map((p) => ({
    id: p.id,
    expressionId: p.expressionId,
    kind: p.kind,
    createdAt: p.createdAt,
    source: p.source ? { ...p.source } : null,
    externalRef: null,
  }));

  const batches: AppliedBatch[] = v1.batches.map((b) => ({
    batchId: b.batchId,
    digest: b.digest,
    appliedRevision: b.appliedRevision,
    generation: legacyGenerationMarker,
    originSchemaVersion: 1,
    replayable: false,
  }));

  return parseLibrarySnapshot({
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration: options.newGeneration,
    libraryRevision: nextRevision,
    concepts,
    expressions,
    assertions,
    provenance,
    evidence: [],
    relations: [],
    domainProfiles: [],
    decisions: [],
    documents: v1.documents.map((d) => ({ ...d })),
    runs: v1.runs.map((r) => ({
      ...r,
      occurrences: r.occurrences.map((o) => ({
        ...o,
        expressionIds: [...o.expressionIds],
        conceptIds: [...o.conceptIds],
      })),
    })),
    batches,
    audit: v1.audit.map((a) => ({
      ...a,
      recordIds: [...a.recordIds],
    })),
    recoveryHistory: [
      {
        eventId: options.eventId ?? `mig-v1:${options.sourceV1Digest.slice(0, 16)}`,
        kind: 'migrated-v1',
        occurredAt: options.migratedAt,
        fromGeneration: null,
        toGeneration: options.newGeneration,
        fromRevision: v1.libraryRevision,
        toRevision: nextRevision,
        sourceBackupDigest: options.sourceV1Digest,
        sourceSchemaVersion: 1,
        priorBackupDigest: options.sourceV1Digest,
      },
    ],
  });
}

/**
 * Validates that a reviewed lexical metadata assignment is compatible with the expression's
 * language and exact surface text. Fails closed on incompatible language/class combinations
 * or contradictory allowlist/blocklist entries.
 */
export function validateLexicalMetadataForExpression(
  text: string,
  language: LanguageUse,
  metadata: LexicalMetadata,
): { ok: true } | { ok: false; reason: string } {
  const isTr = language.kind === 'language' && language.tag === 'tr';
  const isEn =
    language.kind === 'language' &&
    (language.tag === 'en' || language.tag === 'en-US' || language.tag === 'en-GB');

  if (
    (metadata.classKind === 'tr-plain-noun' ||
      metadata.classKind === 'tr-possessive-3sg-compound' ||
      metadata.classKind === 'tr-softening-stem' ||
      metadata.classKind === 'tr-nonsoftening-loan') &&
    !isTr
  ) {
    return {
      ok: false,
      reason: `Turkish lexical class "${metadata.classKind}" requires a Turkish (tr) expression.`,
    };
  }

  if (
    (metadata.classKind === 'en-regular-noun' || metadata.classKind === 'en-invariable') &&
    !isEn
  ) {
    return {
      ok: false,
      reason: `English lexical class "${metadata.classKind}" requires an English (en/en-US/en-GB) expression.`,
    };
  }

  if (metadata.classKind === 'tr-softening-stem' && metadata.allowlistedAlternates.length === 0) {
    return {
      ok: false,
      reason: `Turkish softening stem class requires at least one explicit reviewed softened stem alternate for "${text}".`,
    };
  }

  const altSet = new Set(metadata.allowlistedAlternates);
  if (altSet.size !== metadata.allowlistedAlternates.length) {
    return { ok: false, reason: 'Duplicate entries in allowlistedAlternates.' };
  }
  const blockSet = new Set(metadata.blockedForms);
  if (blockSet.size !== metadata.blockedForms.length) {
    return { ok: false, reason: 'Duplicate entries in blockedForms.' };
  }
  for (const blocked of blockSet) {
    if (altSet.has(blocked)) {
      return {
        ok: false,
        reason: `Form "${blocked}" cannot appear in both allowlistedAlternates and blockedForms.`,
      };
    }
  }

  return { ok: true };
}
