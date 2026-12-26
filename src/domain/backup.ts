import { z } from 'zod';
import { canonicalJson, deepFreeze, digestCanonicalJson } from './changes';
import {
  CANONICAL_SCHEMA_VERSION,
  LibrarySnapshotBaseSchema,
  OpaqueIdSchema,
  parseLibrarySnapshot,
  RevisionSchema,
  Sha256HexSchema,
  UtcIsoTimestampSchema,
  type LibrarySnapshot,
} from './schema';
import {
  BACKUP_VERSION_V1,
  validateBackupV1,
  type BackupEnvelopeV1,
} from './schema-v1';
import { MAX_BACKUP_FILE_BYTES } from './processing-limits';

export const BACKUP_FORMAT = 'termforge-backup' as const;
export const BACKUP_VERSION = 2 as const;
export const MAX_BACKUP_JSON_DEPTH = 32 as const;
export const MAX_BACKUP_JSON_KEYS = 2_000_000 as const;
export { MAX_BACKUP_FILE_BYTES } from './processing-limits';
export type { BackupEnvelopeV1 } from './schema-v1';

export const BackupEnvelopeV2Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    scope: z.literal('canonical-library-only'),
    snapshot: LibrarySnapshotBaseSchema,
    digest: Sha256HexSchema,
  })
  .strict();

export type BackupEnvelopeV2 = z.infer<typeof BackupEnvelopeV2Schema>;
export type BackupEnvelope = BackupEnvelopeV2;
export type AnyBackupEnvelope = BackupEnvelopeV1 | BackupEnvelopeV2;

declare const VERIFIED_BACKUP_ENVELOPE_BRAND: unique symbol;

export type VerifiedBackupEnvelope<T extends AnyBackupEnvelope = AnyBackupEnvelope> = Readonly<T> & {
  readonly [VERIFIED_BACKUP_ENVELOPE_BRAND]: true;
};

const BackupEnvelopeV2OuterSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    scope: z.literal('canonical-library-only'),
    snapshot: z.unknown(),
    digest: Sha256HexSchema,
  })
  .strict();

const VERIFIED_BACKUP_ENVELOPES = new WeakSet<AnyBackupEnvelope>();

function registerVerifiedBackup<T extends AnyBackupEnvelope>(
  envelope: T,
): VerifiedBackupEnvelope<T> {
  VERIFIED_BACKUP_ENVELOPES.add(envelope);
  return envelope as VerifiedBackupEnvelope<T>;
}

export function isVerifiedBackupEnvelope(
  value: unknown,
): value is VerifiedBackupEnvelope<AnyBackupEnvelope> {
  return (
    typeof value === 'object' &&
    value !== null &&
    VERIFIED_BACKUP_ENVELOPES.has(value as AnyBackupEnvelope)
  );
}

export const RestoreApprovalSchema = z
  .object({
    digest: Sha256HexSchema,
    actor: z.literal('local-user'),
    approvedAt: UtcIsoTimestampSchema,
  })
  .strict();

export type RestoreApproval = z.infer<typeof RestoreApprovalSchema>;

export const ReplaceLibraryApprovalSchema = z
  .object({
    targetBackupDigest: Sha256HexSchema.nullable(), // null only for explicit reset-to-empty
    targetKind: z.enum(['restore-backup', 'reset-empty']),
    currentLibraryGeneration: OpaqueIdSchema,
    currentLibraryRevision: RevisionSchema,
    currentBackupDigest: Sha256HexSchema,
    acknowledgedCurrentBackupDownload: z.literal(true),
    typedConfirmation: z.string().min(1).max(160),
    actor: z.literal('local-user'),
    approvedAt: UtcIsoTimestampSchema,
  })
  .strict();

export type ReplaceLibraryApproval = z.infer<typeof ReplaceLibraryApprovalSchema>;

export function recoveryLossCounts(
  snapshot: LibrarySnapshot | BackupEnvelopeV1['snapshot'],
) {
  const isV2 = snapshot.schemaVersion === 2;
  return {
    concepts: snapshot.concepts.length,
    expressions: snapshot.expressions.length,
    assertions: snapshot.assertions.length,
    sources: snapshot.documents.length,
    runs: snapshot.runs.length,
    provenance: snapshot.provenance.length,
    evidence: isV2 ? snapshot.evidence.length : 0,
    relations: isV2 ? snapshot.relations.length : 0,
    domainProfiles: isV2 ? snapshot.domainProfiles.length : 0,
    decisions: isV2 ? snapshot.decisions.length : 0,
    batches: snapshot.batches.length,
    audit: snapshot.audit.length,
    recoveryHistory: isV2 ? snapshot.recoveryHistory.length : 0,
  };
}

export function recoveryConfirmationPhrase(
  targetKind: ReplaceLibraryApproval['targetKind'],
  snapshot: LibrarySnapshot,
): string {
  const counts = recoveryLossCounts(snapshot);
  const action = targetKind === 'reset-empty' ? 'RESET' : 'REPLACE';
  return `${action} ${counts.concepts} CONCEPTS ${counts.expressions} EXPRESSIONS ${counts.sources} SOURCES`;
}

export function parseRestoreApproval(input: unknown): RestoreApproval {
  canonicalJson(input);
  return RestoreApprovalSchema.parse(input);
}

export function parseReplaceLibraryApproval(input: unknown): ReplaceLibraryApproval {
  canonicalJson(input);
  return ReplaceLibraryApprovalSchema.parse(input);
}

function assertBoundedSafeJsonTree(value: unknown): void {
  let visitedKeys = 0;
  const ancestors = new Set<object>();
  const stack: Array<{ node: unknown; depth: number; exiting?: boolean }> = [
    { node: value, depth: 0 },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.exiting) {
      ancestors.delete(current.node as object);
      continue;
    }
    if (current.depth > MAX_BACKUP_JSON_DEPTH) {
      throw new Error(`Backup JSON exceeds maximum nesting depth of ${MAX_BACKUP_JSON_DEPTH}.`);
    }
    const node = current.node;
    if (node === null) continue;
    const kind = typeof node;
    if (kind === 'boolean' || kind === 'string') continue;
    if (kind === 'number') {
      if (!Number.isFinite(node)) {
        throw new Error('Non-finite numbers (NaN/Infinity) are not valid canonical JSON');
      }
      continue;
    }
    if (kind !== 'object') {
      throw new Error(`Value of type "${kind}" is not valid canonical JSON`);
    }

    const obj = node as object;
    if (ancestors.has(obj)) {
      throw new Error('Circular structure is not valid canonical JSON');
    }

    if (Array.isArray(node)) {
      ancestors.add(obj);
      stack.push({ node: obj, depth: current.depth, exiting: true });
      for (let i = 0; i < node.length; i += 1) {
        stack.push({ node: node[i], depth: current.depth + 1 });
      }
      continue;
    }

    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(
        'Non-plain object instances (such as Date/Map/Set) are not valid canonical JSON',
      );
    }

    const keys = Object.keys(node as Record<string, unknown>);
    visitedKeys += keys.length;
    if (visitedKeys > MAX_BACKUP_JSON_KEYS) {
      throw new Error(`Backup JSON exceeds maximum object key budget (${MAX_BACKUP_JSON_KEYS}).`);
    }

    ancestors.add(obj);
    stack.push({ node: obj, depth: current.depth, exiting: true });

    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`Backup JSON contains forbidden prototype key "${key}".`);
      }
      const propVal = (node as Record<string, unknown>)[key];
      if (propVal === undefined) {
        throw new Error(`Property "${key}" has undefined value, which is not valid canonical JSON`);
      }
      stack.push({ node: propVal, depth: current.depth + 1 });
    }
  }
}

export async function createBackup(
  snapshot: LibrarySnapshot,
): Promise<VerifiedBackupEnvelope<BackupEnvelopeV2>> {
  const validatedSnapshot = parseLibrarySnapshot(snapshot);
  if (validatedSnapshot.schemaVersion !== CANONICAL_SCHEMA_VERSION) {
    throw new Error(`Expected canonical schemaVersion ${CANONICAL_SCHEMA_VERSION}.`);
  }
  const canonical = canonicalJson(validatedSnapshot);
  const snapshotDigest = await digestCanonicalJson(canonical);
  const frozenSnapshot = deepFreeze(JSON.parse(canonical) as LibrarySnapshot);
  const envelope: BackupEnvelopeV2 = Object.freeze({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    scope: 'canonical-library-only' as const,
    snapshot: frozenSnapshot,
    digest: snapshotDigest,
  });
  return registerVerifiedBackup(envelope);
}

/**
 * Computes the canonical v2 backup SHA-256 digest for a live snapshot in a single
 * canonicalization pass without cloning or deep-freezing the snapshot.
 */
export async function computeBackupSnapshotDigest(snapshot: LibrarySnapshot): Promise<string> {
  const validatedSnapshot = parseLibrarySnapshot(snapshot);
  if (validatedSnapshot.schemaVersion !== CANONICAL_SCHEMA_VERSION) {
    throw new Error(`Expected canonical schemaVersion ${CANONICAL_SCHEMA_VERSION}.`);
  }
  return digestCanonicalJson(canonicalJson(validatedSnapshot));
}

async function validateBackupV2Internal(
  input: unknown,
  skipTreeCheck: boolean,
): Promise<VerifiedBackupEnvelope<BackupEnvelopeV2>> {
  if (isVerifiedBackupEnvelope(input) && input.version === BACKUP_VERSION) {
    return input as VerifiedBackupEnvelope<BackupEnvelopeV2>;
  }
  if (!skipTreeCheck) {
    assertBoundedSafeJsonTree(input);
  }

  const envelope = BackupEnvelopeV2OuterSchema.parse(input);
  const validatedSnapshot = parseLibrarySnapshot(envelope.snapshot);
  const canonicalSnapshot = canonicalJson(validatedSnapshot);
  const recomputedDigest = await digestCanonicalJson(canonicalSnapshot);

  if (recomputedDigest !== envelope.digest) {
    throw new Error(
      `Backup v2 SHA-256 digest mismatch: expected ${envelope.digest}, computed ${recomputedDigest}.`,
    );
  }

  const frozenSnapshot = deepFreeze(JSON.parse(canonicalSnapshot) as LibrarySnapshot);
  const frozenEnvelope: BackupEnvelopeV2 = Object.freeze({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    scope: 'canonical-library-only' as const,
    snapshot: frozenSnapshot,
    digest: recomputedDigest,
  });

  return registerVerifiedBackup(frozenEnvelope);
}

export async function validateBackupV2(
  input: unknown,
): Promise<VerifiedBackupEnvelope<BackupEnvelopeV2>> {
  return validateBackupV2Internal(input, false);
}

export async function validateBackup(
  input: unknown,
): Promise<VerifiedBackupEnvelope<BackupEnvelopeV2>> {
  return validateBackupV2(input);
}

/**
 * Strict version dispatcher: accepts ONLY explicit v1 (`validateBackupV1`, preserving
 * original v1 canonical JSON digest) or v2 (`validateBackupV2`). Rejects any unknown or
 * future backup version fail-closed.
 */
export async function validateAnyBackup(
  input: unknown,
): Promise<VerifiedBackupEnvelope<AnyBackupEnvelope>> {
  if (isVerifiedBackupEnvelope(input)) {
    return input;
  }
  assertBoundedSafeJsonTree(input);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Backup root must be a JSON object.');
  }
  const rec = input as Record<string, unknown>;
  if (rec.format !== BACKUP_FORMAT) {
    throw new Error(`Unsupported backup format: ${String(rec.format)}.`);
  }
  if (rec.version === BACKUP_VERSION_V1) {
    const validatedV1 = await validateBackupV1(input);
    return registerVerifiedBackup(validatedV1);
  }
  if (rec.version === BACKUP_VERSION) {
    return validateBackupV2Internal(input, true);
  }
  throw new Error(`Unsupported backup version: ${String(rec.version)}. Supported versions: 1, 2.`);
}

export function serializeBackupFile(backup: AnyBackupEnvelope): string {
  const serialized = JSON.stringify(backup);
  if (serialized.length > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum restore size and cannot be offered as a recoverable backup.`,
    );
  }
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup is ${(bytes / (1024 * 1024)).toFixed(2)} MiB; the maximum recoverable backup size is ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB.`,
    );
  }
  return serialized;
}

export function decodeStrictUtf8Bytes(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup file exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum parse limit.`,
    );
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return decoder.decode(bytes);
}

export async function parseBackupFileText(rawText: string): Promise<AnyBackupEnvelope> {
  if (rawText.length > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup file exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum parse limit.`,
    );
  }
  const bytes = new TextEncoder().encode(rawText).byteLength;
  if (bytes > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup file exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum parse limit.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `Backup file is not valid JSON: ${error instanceof Error ? error.message : 'parse error'}.`,
    );
  }

  return validateAnyBackup(parsed);
}
