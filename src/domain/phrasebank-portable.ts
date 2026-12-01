import { z } from 'zod';
import { canonicalJson, deepFreeze, digest } from './changes';
import {
  isPhraseEditorialWorkspaceEmpty,
  parsePhraseEditorialWorkspaceSnapshot,
  PHRASEBANK_LIMITS,
  PhraseEditorialWorkspaceSnapshotSchema,
  type PhraseEditorialWorkspaceSnapshot,
} from './phrasebank';
import { Sha256HexSchema, UtcIsoTimestampSchema } from './schema';

export const PHRASE_EDITORIAL_PORTABLE_FORMAT = 'termforge-phrase-editorial-workspace' as const;
export const PHRASE_EDITORIAL_PORTABLE_VERSION = 1 as const;

export const PHRASE_EDITORIAL_INTEGRITY_DISCLOSURE =
  'Separate portable Phrasebank & Editorial workspace file (SHA-256 tamper/corruption integrity check only; NOT cryptographic publisher authenticity and NOT compatible with canonical LibrarySnapshot termforge-backup v1 files).';

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PortableCoreSchema = z
  .object({
    format: z.literal(PHRASE_EDITORIAL_PORTABLE_FORMAT),
    version: z.literal(PHRASE_EDITORIAL_PORTABLE_VERSION),
    exportedAt: UtcIsoTimestampSchema,
    syntheticOnly: z.literal(true),
    integrityDisclosure: z.string().min(1).max(1024),
    snapshot: PhraseEditorialWorkspaceSnapshotSchema,
  })
  .strict();

export const PhraseEditorialPortableEnvelopeSchema = PortableCoreSchema.extend({
  digest: Sha256HexSchema,
}).strict();

export type PhraseEditorialPortableEnvelope = z.infer<
  typeof PhraseEditorialPortableEnvelopeSchema
>;

export interface SerializedPortablePhraseWorkspace {
  readonly envelope: PhraseEditorialPortableEnvelope;
  readonly jsonText: string;
  readonly byteLength: number;
  readonly filename: string;
}

function assertJsonDepthAndKeys(value: unknown, maxDepth: number): void {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 1 }];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.depth > maxDepth) {
      throw new Error(
        `Portable phrase/editorial file JSON nesting depth exceeds maximum (${maxDepth} levels).`,
      );
    }
    if (typeof cur.node === 'number' && !Number.isFinite(cur.node)) {
      throw new Error('Portable phrase/editorial file contains non-finite number.');
    }
    if (Array.isArray(cur.node)) {
      for (let i = 0; i < cur.node.length; i += 1) {
        stack.push({ node: cur.node[i], depth: cur.depth + 1 });
      }
    } else if (typeof cur.node === 'object' && cur.node !== null) {
      for (const k of Object.getOwnPropertyNames(cur.node)) {
        if (FORBIDDEN_PROTO_KEYS.has(k)) {
          throw new Error(`Portable phrase/editorial file contains forbidden prototype key "${k}".`);
        }
        stack.push({
          node: (cur.node as Record<string, unknown>)[k],
          depth: cur.depth + 1,
        });
      }
    }
  }
}

export async function serializePhraseEditorialPortableWorkspace(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  exportedAt?: string,
): Promise<SerializedPortablePhraseWorkspace> {
  const validSnapshot = parsePhraseEditorialWorkspaceSnapshot(snapshot);
  const now = exportedAt ?? new Date().toISOString();

  const core = PortableCoreSchema.parse({
    format: PHRASE_EDITORIAL_PORTABLE_FORMAT,
    version: PHRASE_EDITORIAL_PORTABLE_VERSION,
    exportedAt: now,
    syntheticOnly: true,
    integrityDisclosure: PHRASE_EDITORIAL_INTEGRITY_DISCLOSURE,
    snapshot: validSnapshot,
  });

  const envelopeDigest = await digest(core);
  const envelope = deepFreeze(
    PhraseEditorialPortableEnvelopeSchema.parse({
      ...core,
      digest: envelopeDigest,
    }),
  );

  const jsonText = canonicalJson(envelope);
  if (jsonText.length > PHRASEBANK_LIMITS.maxPortableChars) {
    throw new Error(
      `Portable phrase/editorial workspace length (${jsonText.length} UTF-16 chars) exceeds maximum ${PHRASEBANK_LIMITS.maxPortableChars} characters.`,
    );
  }
  const byteLength = new TextEncoder().encode(jsonText).byteLength;
  if (byteLength > PHRASEBANK_LIMITS.maxPortableBytes) {
    throw new Error(
      `Portable phrase/editorial workspace size (${byteLength} bytes) exceeds 2 MiB (${PHRASEBANK_LIMITS.maxPortableBytes} bytes).`,
    );
  }

  const stamp = now.replace(/[:.]/g, '-');
  const filename = `termforge-phrase-editorial-rev${validSnapshot.workspaceRevision}-${stamp}.json`;

  return deepFreeze({
    envelope,
    jsonText,
    byteLength,
    filename,
  });
}

export interface PortableWorkspaceBudget {
  readonly estimatedChars: number;
  readonly maxPortableChars: number;
  readonly estimatedBytes: number;
  readonly maxPortableBytes: number;
  readonly utilizationPercent: number;
  readonly approachingLimit: boolean;
  readonly portableSaveable: boolean;
}

const BUDGET_ESTIMATE_TIMESTAMP = '2026-01-01T00:00:00.000Z';
const BUDGET_ESTIMATE_DIGEST = '0'.repeat(64);
const SHARED_TEXT_ENCODER = new TextEncoder();

/**
 * Synchronously measures how closely a valid PhraseEditorialWorkspaceSnapshot
 * approaches the portable JSON workspace file limits (200,000 chars / 2 MiB)
 * without silently truncating or modifying entity capacity rules.
 */
export function measurePhraseEditorialPortableBudget(
  snapshot: PhraseEditorialWorkspaceSnapshot,
): PortableWorkspaceBudget {
  const skeletonJson = canonicalJson({
    format: PHRASE_EDITORIAL_PORTABLE_FORMAT,
    version: PHRASE_EDITORIAL_PORTABLE_VERSION,
    exportedAt: BUDGET_ESTIMATE_TIMESTAMP,
    syntheticOnly: true,
    integrityDisclosure: PHRASE_EDITORIAL_INTEGRITY_DISCLOSURE,
    snapshot,
    digest: BUDGET_ESTIMATE_DIGEST,
  });
  const estimatedChars = skeletonJson.length;
  const estimatedBytes = SHARED_TEXT_ENCODER.encode(skeletonJson).byteLength;
  const charRatio = estimatedChars / PHRASEBANK_LIMITS.maxPortableChars;
  const byteRatio = estimatedBytes / PHRASEBANK_LIMITS.maxPortableBytes;
  const maxRatio = Math.max(charRatio, byteRatio);

  return deepFreeze({
    estimatedChars,
    maxPortableChars: PHRASEBANK_LIMITS.maxPortableChars,
    estimatedBytes,
    maxPortableBytes: PHRASEBANK_LIMITS.maxPortableBytes,
    utilizationPercent: Math.round(maxRatio * 100),
    approachingLimit: maxRatio >= 0.8,
    portableSaveable:
      estimatedChars <= PHRASEBANK_LIMITS.maxPortableChars &&
      estimatedBytes <= PHRASEBANK_LIMITS.maxPortableBytes,
  });
}

export async function parseAndVerifyPhraseEditorialPortableBytes(
  rawBytes: Uint8Array,
): Promise<PhraseEditorialPortableEnvelope> {
  if (!(rawBytes instanceof Uint8Array)) {
    throw new Error('Portable phrase/editorial input must be raw UTF-8 bytes.');
  }
  if (rawBytes.byteLength === 0) {
    throw new Error('Portable phrase/editorial file is empty.');
  }
  if (rawBytes.byteLength > PHRASEBANK_LIMITS.maxPortableBytes) {
    throw new Error(
      `Portable phrase/editorial file (${rawBytes.byteLength} bytes) exceeds 2 MiB maximum (${PHRASEBANK_LIMITS.maxPortableBytes} bytes) and was rejected before parsing.`,
    );
  }

  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    throw new Error('Portable phrase/editorial file contains malformed UTF-8 byte sequences.');
  }

  if (decoded.length > PHRASEBANK_LIMITS.maxPortableChars) {
    throw new Error(
      `Portable phrase/editorial file (${decoded.length} UTF-16 chars) exceeds maximum ${PHRASEBANK_LIMITS.maxPortableChars} characters.`,
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(decoded, (key, value) => {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        throw new Error(
          `Portable phrase/editorial file contains forbidden prototype property "${key}".`,
        );
      }
      return value;
    });
  } catch (error) {
    if (error instanceof Error && /forbidden prototype/i.test(error.message)) {
      throw error;
    }
    throw new Error('Portable phrase/editorial file is not valid JSON.');
  }

  if (typeof parsedRaw !== 'object' || parsedRaw === null || Array.isArray(parsedRaw)) {
    throw new Error('Portable phrase/editorial JSON root must be a plain object.');
  }

  assertJsonDepthAndKeys(parsedRaw, PHRASEBANK_LIMITS.maxJsonDepth);

  const rawFormat = (parsedRaw as Record<string, unknown>).format;
  if (rawFormat === 'termforge-backup') {
    throw new Error(
      'Canonical LibrarySnapshot backup ("termforge-backup") cannot be opened in the Phrasebank & Editorial workspace. Use /exchange Backup & Recovery for canonical backups.',
    );
  }
  if (rawFormat !== PHRASE_EDITORIAL_PORTABLE_FORMAT) {
    throw new Error(
      `Unsupported portable workspace format "${String(rawFormat)}"; expected "${PHRASE_EDITORIAL_PORTABLE_FORMAT}" v1.`,
    );
  }

  const envelope = PhraseEditorialPortableEnvelopeSchema.parse(parsedRaw);
  const { digest: claimedDigest, ...core } = envelope;
  const expectedDigest = await digest(core);
  if (expectedDigest !== claimedDigest) {
    throw new Error(
      `Portable phrase/editorial SHA-256 digest mismatch (expected ${expectedDigest}, received ${claimedDigest}). File appears corrupted or tampered.`,
    );
  }

  return deepFreeze(envelope);
}

export async function parseAndVerifyPhraseEditorialPortableText(
  jsonText: string,
): Promise<PhraseEditorialPortableEnvelope> {
  return parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(jsonText));
}

export type PortableWorkspaceReopenPlan =
  | { readonly ok: true; readonly nextSnapshot: PhraseEditorialWorkspaceSnapshot; readonly replacedNonEmpty: boolean }
  | { readonly ok: false; readonly reason: string; readonly requiresDiscardConfirmation: boolean };

/**
 * Enforces explicit empty-target reopen (or explicit discard confirmation after export offer)
 * plus explicit synthetic-only consent before loading a verified portable workspace.
 */
export function planPortableWorkspaceReopen(
  currentWorkspace: PhraseEditorialWorkspaceSnapshot,
  verifiedEnvelope: PhraseEditorialPortableEnvelope,
  options: {
    readonly syntheticConsentChecked: boolean;
    readonly confirmDiscardNonEmpty: boolean;
  },
): PortableWorkspaceReopenPlan {
  if (!options.syntheticConsentChecked) {
    return {
      ok: false,
      requiresDiscardConfirmation: false,
      reason:
        'Confirm synthetic-only workspace consent (G4 NOT READY) before opening a portable phrase/editorial workspace file.',
    };
  }

  const isEmpty = isPhraseEditorialWorkspaceEmpty(currentWorkspace);
  if (!isEmpty && !options.confirmDiscardNonEmpty) {
    return {
      ok: false,
      requiresDiscardConfirmation: true,
      reason:
        'Current session phrasebank/editorial workspace is non-empty. Export the current workspace first or explicitly confirm discarding current session edits before opening another portable file.',
    };
  }

  return {
    ok: true,
    nextSnapshot: parsePhraseEditorialWorkspaceSnapshot(verifiedEnvelope.snapshot),
    replacedNonEmpty: !isEmpty,
  };
}
