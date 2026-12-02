import { z } from 'zod';
import { canonicalJson, cloneAndFreezeJson, digest } from './changes';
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
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > MAX_BACKUP_JSON_DEPTH) {
      throw new Error(`Backup JSON exceeds maximum nesting depth of ${MAX_BACKUP_JSON_DEPTH}.`);
    }
    const node = current.node;
    if (node === null || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        stack.push({ node: node[i], depth: current.depth + 1 });
      }
      continue;
    }

    const keys = Object.keys(node as Record<string, unknown>);
    visitedKeys += keys.length;
    if (visitedKeys > MAX_BACKUP_JSON_KEYS) {
      throw new Error(`Backup JSON exceeds maximum object key budget (${MAX_BACKUP_JSON_KEYS}).`);
    }

    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`Backup JSON contains forbidden prototype key "${key}".`);
      }
      stack.push({ node: (node as Record<string, unknown>)[key], depth: current.depth + 1 });
    }
  }
}

export async function createBackup(snapshot: LibrarySnapshot): Promise<BackupEnvelopeV2> {
  const validatedSnapshot = parseLibrarySnapshot(snapshot);
  if (validatedSnapshot.schemaVersion !== CANONICAL_SCHEMA_VERSION) {
    throw new Error(`Expected canonical schemaVersion ${CANONICAL_SCHEMA_VERSION}.`);
  }
  const frozenSnapshot = cloneAndFreezeJson(validatedSnapshot);
  const snapshotDigest = await digest(frozenSnapshot);
  return Object.freeze({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    scope: 'canonical-library-only' as const,
    snapshot: frozenSnapshot,
    digest: snapshotDigest,
  });
}

export async function validateBackupV2(input: unknown): Promise<BackupEnvelopeV2> {
  assertBoundedSafeJsonTree(input);
  canonicalJson(input);

  const envelope = BackupEnvelopeV2Schema.parse(input);
  const validatedSnapshot = parseLibrarySnapshot(envelope.snapshot);
  const recomputedDigest = await digest(validatedSnapshot);

  if (recomputedDigest !== envelope.digest) {
    throw new Error(
      `Backup v2 SHA-256 digest mismatch: expected ${envelope.digest}, computed ${recomputedDigest}.`,
    );
  }

  return cloneAndFreezeJson({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    scope: 'canonical-library-only' as const,
    snapshot: validatedSnapshot,
    digest: recomputedDigest,
  });
}

export async function validateBackup(input: unknown): Promise<BackupEnvelopeV2> {
  return validateBackupV2(input);
}

/**
 * Strict version dispatcher: accepts ONLY explicit v1 (`validateBackupV1`, preserving
 * original v1 canonical JSON digest) or v2 (`validateBackupV2`). Rejects any unknown or
 * future backup version fail-closed.
 */
export async function validateAnyBackup(input: unknown): Promise<AnyBackupEnvelope> {
  assertBoundedSafeJsonTree(input);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Backup root must be a JSON object.');
  }
  const rec = input as Record<string, unknown>;
  if (rec.format !== BACKUP_FORMAT) {
    throw new Error(`Unsupported backup format: ${String(rec.format)}.`);
  }
  if (rec.version === BACKUP_VERSION_V1) {
    return validateBackupV1(input);
  }
  if (rec.version === BACKUP_VERSION) {
    return validateBackupV2(input);
  }
  throw new Error(`Unsupported backup version: ${String(rec.version)}. Supported versions: 1, 2.`);
}

export function serializeBackupFile(backup: AnyBackupEnvelope): string {
  const serialized = JSON.stringify(backup, null, 2);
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
