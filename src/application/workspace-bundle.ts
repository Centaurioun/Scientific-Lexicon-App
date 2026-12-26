import { createBackup } from '@/application/exchange';
import {
  MAX_BACKUP_FILE_BYTES,
  serializeBackupFile,
  validateAnyBackup,
  type BackupEnvelope,
} from '@/domain/backup';
import { canonicalJson, deepFreeze, digest } from '@/domain/changes';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import {
  parseAndVerifyPhraseEditorialPortableText,
  serializePhraseEditorialPortableWorkspace,
  type PhraseEditorialPortableEnvelope,
} from '@/domain/phrasebank-portable';
import type { LibrarySnapshot } from '@/domain/schema';

export const WORKSPACE_BUNDLE_FORMAT = 'termforge-workspace-bundle' as const;
export const WORKSPACE_BUNDLE_VERSION = 1 as const;
export const MAX_WORKSPACE_BUNDLE_BYTES = MAX_BACKUP_FILE_BYTES + 2 * 1024 * 1024; // 18 MiB
export const MAX_WORKSPACE_BUNDLE_JSON_DEPTH = 28;
export const MAX_WORKSPACE_BUNDLE_JSON_NODES = 250_000;

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface WorkspaceBundleEnvelopeV1 {
  readonly format: typeof WORKSPACE_BUNDLE_FORMAT;
  readonly version: typeof WORKSPACE_BUNDLE_VERSION;
  readonly exportedAt: string;
  readonly coverage: {
    readonly lexiconIncluded: true;
    readonly lexiconDigest: string;
    readonly phrasebankIncluded: boolean;
    readonly phrasebankDigest: string | null;
    readonly excludedSessionOnlyData: readonly [
      'temporary-document-session',
      'ai-review-drafts',
    ];
    readonly excludedOptionalPersistentStores?: readonly [
      'termforge-staging-v1',
      'termforge-review-inbox-v1',
    ];
  };
  readonly restorePolicy: {
    readonly combinedCrossStoreDestructiveRestoreEnabled: false;
    readonly disclosure: string;
  };
  readonly lexiconBackup: BackupEnvelope;
  readonly phrasebankBackup: PhraseEditorialPortableEnvelope | null;
  readonly bundleDigest: string;
}

export interface WorkspaceBundlePhrasebankRecord {
  readonly workspaceId?: string;
  readonly workspaceGeneration?: string;
  readonly workspaceRevision?: number;
  readonly snapshotDigest?: string;
  readonly snapshot: PhraseEditorialWorkspaceSnapshot;
}

export interface WorkspaceBundleStoreReader {
  snapshot(): Promise<LibrarySnapshot>;
  readPhrasebankWorkspace(): Promise<WorkspaceBundlePhrasebankRecord | null>;
}

export interface ExtractedWorkspaceBackupFiles {
  readonly lexiconFilename: string;
  readonly lexiconBackupJson: string;
  readonly lexiconDigest: string;
  readonly phrasebankFilename: string | null;
  readonly phrasebankBackupJson: string | null;
  readonly phrasebankDigest: string | null;
  readonly combinedCrossStoreDestructiveRestoreEnabled: false;
}

function assertBoundedSafeBundleTree(root: unknown): void {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 1 }];
  let visited = 0;
  while (stack.length > 0) {
    const current = stack.pop()!;
    visited += 1;
    if (visited > MAX_WORKSPACE_BUNDLE_JSON_NODES) {
      throw new Error(
        `Workspace bundle JSON exceeds maximum safe node count (${MAX_WORKSPACE_BUNDLE_JSON_NODES}).`,
      );
    }
    if (current.depth > MAX_WORKSPACE_BUNDLE_JSON_DEPTH) {
      throw new Error(
        `Workspace bundle JSON exceeds maximum nesting depth (${MAX_WORKSPACE_BUNDLE_JSON_DEPTH}).`,
      );
    }
    if (typeof current.node === 'number' && !Number.isFinite(current.node)) {
      throw new Error('Workspace bundle JSON contains a non-finite number.');
    }
    if (Array.isArray(current.node)) {
      for (let i = 0; i < current.node.length; i += 1) {
        stack.push({ node: current.node[i], depth: current.depth + 1 });
      }
    } else if (typeof current.node === 'object' && current.node !== null) {
      for (const key of Object.getOwnPropertyNames(current.node)) {
        if (FORBIDDEN_PROTO_KEYS.has(key)) {
          throw new Error(`Workspace bundle JSON contains forbidden prototype key "${key}".`);
        }
        stack.push({
          node: (current.node as Record<string, unknown>)[key],
          depth: current.depth + 1,
        });
      }
    }
  }
}

/**
 * OP07b / F10 / H01: Build a versioned workspace archive envelope combining the
 * validated canonical Lexicon backup and (when saved locally) the independent
 * Phrasebank portable snapshot, each retaining its own independent SHA-256
 * digest. Combined cross-store destructive restore remains safely gated.
 */
export async function createWorkspaceBundleEnvelope(params: {
  lexiconSnapshot: LibrarySnapshot;
  phrasebankSnapshot: PhraseEditorialWorkspaceSnapshot | null;
  exportedAt?: string;
}): Promise<WorkspaceBundleEnvelopeV1> {
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  const lexiconBackup = await createBackup(params.lexiconSnapshot);
  const phrasebankSerialized = params.phrasebankSnapshot
    ? await serializePhraseEditorialPortableWorkspace(params.phrasebankSnapshot, exportedAt)
    : null;
  const phrasebankBackup = phrasebankSerialized ? phrasebankSerialized.envelope : null;

  const unsignedPayload = {
    format: WORKSPACE_BUNDLE_FORMAT,
    version: WORKSPACE_BUNDLE_VERSION,
    exportedAt,
    coverage: {
      lexiconIncluded: true as const,
      lexiconDigest: lexiconBackup.digest,
      phrasebankIncluded: phrasebankBackup !== null,
      phrasebankDigest: phrasebankBackup ? phrasebankBackup.digest : null,
      excludedSessionOnlyData: [
        'temporary-document-session',
        'ai-review-drafts',
      ] as const,
      excludedOptionalPersistentStores: [
        'termforge-staging-v1',
        'termforge-review-inbox-v1',
      ] as const,
    },
    restorePolicy: {
      combinedCrossStoreDestructiveRestoreEnabled: false as const,
      disclosure:
        'Each store retains its independent validated backup digest. Combined cross-store destructive restore remains safely gated until atomic cross-store rollback qualification is completed; restore Lexicon backups in Data Management and reopen Phrasebank portable JSON in Phrasebank.',
    },
    lexiconBackup,
    phrasebankBackup,
  };

  const bundleDigest = await digest(unsignedPayload);
  return deepFreeze({
    ...unsignedPayload,
    bundleDigest,
  });
}

function assertAuthoritativePhrasebankRecord(
  record: WorkspaceBundlePhrasebankRecord,
): {
  readonly workspaceId: string;
  readonly workspaceGeneration: string;
  readonly workspaceRevision: number;
  readonly snapshotDigest: string;
  readonly snapshot: PhraseEditorialWorkspaceSnapshot;
} {
  if (!record || typeof record !== 'object' || !record.snapshot || typeof record.snapshot !== 'object') {
    throw new Error(
      'Workspace bundle export aborted: local Phrasebank store returned an invalid workspace snapshot.',
    );
  }
  const gen =
    typeof record.workspaceGeneration === 'string' ? record.workspaceGeneration.trim() : '';
  const dig = typeof record.snapshotDigest === 'string' ? record.snapshotDigest.trim() : '';
  if (gen.length === 0 || dig.length === 0) {
    throw new Error(
      'Workspace bundle export aborted: local Phrasebank store record is missing authoritative identity metadata (workspaceGeneration or snapshotDigest). No partial bundle was written.',
    );
  }
  const snapRev = record.snapshot.workspaceRevision;
  if (!Number.isInteger(snapRev) || snapRev < 0) {
    throw new Error(
      'Workspace bundle export aborted: local Phrasebank snapshot revision is invalid.',
    );
  }
  if (record.workspaceRevision !== undefined && record.workspaceRevision !== snapRev) {
    throw new Error(
      `Workspace bundle export aborted: Phrasebank record revision (${record.workspaceRevision}) disagrees with snapshot revision (${snapRev}).`,
    );
  }
  const workspaceId =
    typeof record.workspaceId === 'string' && record.workspaceId.trim().length > 0
      ? record.workspaceId.trim()
      : 'default';
  return {
    workspaceId,
    workspaceGeneration: gen,
    workspaceRevision: snapRev,
    snapshotDigest: dig,
    snapshot: record.snapshot,
  };
}

function phrasebankIdentityKey(record: WorkspaceBundlePhrasebankRecord | null): string {
  if (!record) return 'absent';
  const auth = assertAuthoritativePhrasebankRecord(record);
  const s = auth.snapshot;
  return `${auth.workspaceId}:${auth.workspaceGeneration}:${auth.workspaceRevision}:${auth.snapshotDigest}:${s.phrases.length}:${s.variants.length}:${s.rules.length}:${s.profiles.length}:${s.phrases.map((p) => `${p.id}@${p.revision}`).join(',')}`;
}

/**
 * H01 / FC-B09: Consistently capture both Lexicon and Phrasebank snapshots before creating
 * a workspace bundle. Never swallows Phrasebank read errors as "absent", requires complete
 * authoritative Phrasebank identity metadata when present (never substituting placeholder
 * defaults), and re-verifies generation/revision/digest consistency across both read windows
 * (retrying boundedly before aborting if either store mutated mid-capture).
 */
export async function captureConsistentWorkspaceBundle(
  reader: WorkspaceBundleStoreReader,
  options?: { readonly exportedAt?: string; readonly maxAttempts?: number },
): Promise<{
  readonly bundle: WorkspaceBundleEnvelopeV1;
  readonly phrasebankState: 'present' | 'absent';
}> {
  const maxAttempts = Math.max(1, Math.min(3, options?.maxAttempts ?? 2));

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const lexiconBefore = await reader.snapshot();

    let phrasebankBefore: WorkspaceBundlePhrasebankRecord | null;
    try {
      phrasebankBefore = await reader.readPhrasebankWorkspace();
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown IndexedDB read failure.';
      throw new Error(
        `Workspace bundle export aborted: failed to read local Phrasebank store (${detail}). No partial bundle was written.`,
      );
    }

    const beforePhrasebankIdentity = phrasebankIdentityKey(phrasebankBefore);

    const lexiconAfter = await reader.snapshot();
    let phrasebankAfter: WorkspaceBundlePhrasebankRecord | null;
    try {
      phrasebankAfter = await reader.readPhrasebankWorkspace();
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown IndexedDB read failure.';
      throw new Error(
        `Workspace bundle export aborted: failed to verify local Phrasebank store consistency (${detail}).`,
      );
    }

    const afterPhrasebankIdentity = phrasebankIdentityKey(phrasebankAfter);

    const lexiconHeaderStable =
      lexiconBefore.libraryGeneration === lexiconAfter.libraryGeneration &&
      lexiconBefore.libraryRevision === lexiconAfter.libraryRevision;
    const phrasebankStable = beforePhrasebankIdentity === afterPhrasebankIdentity;

    if (lexiconHeaderStable && phrasebankStable) {
      const [beforeLexDigest, afterLexDigest] = await Promise.all([
        digest(lexiconBefore),
        digest(lexiconAfter),
      ]);
      if (beforeLexDigest !== afterLexDigest) {
        continue;
      }

      const bundle = await createWorkspaceBundleEnvelope({
        lexiconSnapshot: lexiconAfter,
        phrasebankSnapshot: phrasebankAfter ? phrasebankAfter.snapshot : null,
        exportedAt: options?.exportedAt,
      });
      return {
        bundle,
        phrasebankState: phrasebankAfter ? 'present' : 'absent',
      };
    }
  }

  throw new Error(
    'STALE_SNAPSHOT: Lexicon or Phrasebank changed while capturing the workspace bundle. Retry export once active edits settle.',
  );
}

/**
 * H01: Bounded, strict workspace bundle parser & validator.
 * Independently verifies the outer SHA-256 integrity digest (not an authenticated
 * cryptographic signature), Lexicon canonical backup digest/schema, optional
 * Phrasebank portable digest/schema, coverage metadata, and fail-closed
 * cross-store restore policy.
 */
export async function parseAndValidateWorkspaceBundle(
  rawText: string,
): Promise<WorkspaceBundleEnvelopeV1> {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    throw new Error('Workspace bundle file is empty.');
  }
  if (rawText.length > MAX_WORKSPACE_BUNDLE_BYTES) {
    throw new Error(
      `Workspace bundle (${rawText.length} characters) exceeds maximum allowed size (${MAX_WORKSPACE_BUNDLE_BYTES} bytes) and was rejected before parsing.`,
    );
  }
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_WORKSPACE_BUNDLE_BYTES) {
    throw new Error(
      `Workspace bundle (${byteLength} bytes) exceeds maximum allowed size (${MAX_WORKSPACE_BUNDLE_BYTES} bytes) and was rejected before parsing.`,
    );
  }
  if (rawText.trim().length === 0) {
    throw new Error('Workspace bundle file is empty.');
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawText, (key, value) => {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        throw new Error(`Workspace bundle JSON contains forbidden prototype key "${key}".`);
      }
      return value;
    });
  } catch (error) {
    if (error instanceof Error && /forbidden prototype/i.test(error.message)) {
      throw error;
    }
    throw new Error('Workspace bundle is not valid JSON.');
  }

  if (typeof parsedRaw !== 'object' || parsedRaw === null || Array.isArray(parsedRaw)) {
    throw new Error('Workspace bundle root must be a JSON object.');
  }
  assertBoundedSafeBundleTree(parsedRaw);

  const obj = parsedRaw as Record<string, unknown>;
  const allowedTopKeys = new Set([
    'format',
    'version',
    'exportedAt',
    'coverage',
    'restorePolicy',
    'lexiconBackup',
    'phrasebankBackup',
    'bundleDigest',
  ]);
  for (const key of Object.keys(obj)) {
    if (!allowedTopKeys.has(key)) {
      throw new Error(`Workspace bundle contains unexpected top-level property "${key}".`);
    }
  }

  if (obj.format !== WORKSPACE_BUNDLE_FORMAT || obj.version !== WORKSPACE_BUNDLE_VERSION) {
    throw new Error(
      `Unsupported workspace bundle format/version ("${String(obj.format)}" v${String(obj.version)}). Expected "${WORKSPACE_BUNDLE_FORMAT}" v${WORKSPACE_BUNDLE_VERSION}.`,
    );
  }
  if (typeof obj.exportedAt !== 'string' || obj.exportedAt.length === 0) {
    throw new Error('Workspace bundle exportedAt timestamp is missing or invalid.');
  }
  if (typeof obj.bundleDigest !== 'string' || !/^[a-f0-9]{64}$/.test(obj.bundleDigest)) {
    throw new Error('Workspace bundle digest is missing or malformed.');
  }

  const restorePolicy = obj.restorePolicy as Record<string, unknown> | null;
  if (
    !restorePolicy ||
    typeof restorePolicy !== 'object' ||
    restorePolicy.combinedCrossStoreDestructiveRestoreEnabled !== false ||
    typeof restorePolicy.disclosure !== 'string' ||
    restorePolicy.disclosure.trim().length === 0
  ) {
    throw new Error(
      'Workspace bundle restorePolicy is invalid or attempts to enable unsupported combined cross-store destructive restore.',
    );
  }

  const coverage = obj.coverage as Record<string, unknown> | null;
  if (
    !coverage ||
    typeof coverage !== 'object' ||
    coverage.lexiconIncluded !== true ||
    typeof coverage.lexiconDigest !== 'string' ||
    typeof coverage.phrasebankIncluded !== 'boolean' ||
    !Array.isArray(coverage.excludedSessionOnlyData) ||
    coverage.excludedSessionOnlyData.length !== 2 ||
    coverage.excludedSessionOnlyData[0] !== 'temporary-document-session' ||
    coverage.excludedSessionOnlyData[1] !== 'ai-review-drafts'
  ) {
    throw new Error('Workspace bundle coverage manifest is malformed or incomplete.');
  }

  const hasExcludedOptionalPersistentStores = Object.prototype.hasOwnProperty.call(
    coverage,
    'excludedOptionalPersistentStores',
  );
  if (hasExcludedOptionalPersistentStores) {
    const excludedPersistent = coverage.excludedOptionalPersistentStores;
    if (
      !Array.isArray(excludedPersistent) ||
      excludedPersistent.length !== 2 ||
      excludedPersistent[0] !== 'termforge-staging-v1' ||
      excludedPersistent[1] !== 'termforge-review-inbox-v1'
    ) {
      throw new Error(
        'Workspace bundle coverage.excludedOptionalPersistentStores is malformed or tampered.',
      );
    }
  }

  // 1. Verify outer bundle digest over canonical unsigned payload
  const { bundleDigest, ...unsignedPayload } = obj;
  const expectedBundleDigest = await digest(unsignedPayload);
  if (expectedBundleDigest !== bundleDigest) {
    throw new Error(
      `Workspace bundle SHA-256 digest mismatch (expected ${expectedBundleDigest.slice(0, 12)}…, received ${bundleDigest.slice(0, 12)}…).`,
    );
  }

  // 2. Independently validate nested canonical Lexicon backup
  const validatedLexicon = await validateAnyBackup(obj.lexiconBackup);
  if (validatedLexicon.version !== 2) {
    throw new Error('Workspace bundle lexiconBackup must be a validated canonical v2 backup.');
  }
  if (coverage.lexiconDigest !== validatedLexicon.digest) {
    throw new Error(
      'Workspace bundle coverage.lexiconDigest does not match nested lexiconBackup digest.',
    );
  }

  // 3. Independently validate nested Phrasebank portable envelope (if present)
  let validatedPhrasebank: PhraseEditorialPortableEnvelope | null = null;
  if (obj.phrasebankBackup === null) {
    if (coverage.phrasebankIncluded !== false || coverage.phrasebankDigest !== null) {
      throw new Error(
        'Workspace bundle coverage indicates Phrasebank is included, but phrasebankBackup is null.',
      );
    }
  } else {
    validatedPhrasebank = await parseAndVerifyPhraseEditorialPortableText(
      canonicalJson(obj.phrasebankBackup),
    );
    if (
      coverage.phrasebankIncluded !== true ||
      coverage.phrasebankDigest !== validatedPhrasebank.digest
    ) {
      throw new Error(
        'Workspace bundle coverage.phrasebankDigest does not match nested phrasebankBackup digest.',
      );
    }
  }

  return deepFreeze({
    format: WORKSPACE_BUNDLE_FORMAT,
    version: WORKSPACE_BUNDLE_VERSION,
    exportedAt: obj.exportedAt,
    coverage: {
      lexiconIncluded: true,
      lexiconDigest: validatedLexicon.digest,
      phrasebankIncluded: validatedPhrasebank !== null,
      phrasebankDigest: validatedPhrasebank ? validatedPhrasebank.digest : null,
      excludedSessionOnlyData: ['temporary-document-session', 'ai-review-drafts'],
      ...(hasExcludedOptionalPersistentStores
        ? {
            excludedOptionalPersistentStores: [
              'termforge-staging-v1',
              'termforge-review-inbox-v1',
            ] as const,
          }
        : {}),
    },
    restorePolicy: {
      combinedCrossStoreDestructiveRestoreEnabled: false,
      disclosure: restorePolicy.disclosure,
    },
    lexiconBackup: validatedLexicon,
    phrasebankBackup: validatedPhrasebank,
    bundleDigest,
  });
}

/**
 * H01: Safely extract independently restorable Lexicon and Phrasebank JSON files
 * from a validated WorkspaceBundleEnvelopeV1 without performing any cross-store
 * destructive write.
 */
export function extractIndependentlyRestorableFiles(
  bundle: WorkspaceBundleEnvelopeV1,
): ExtractedWorkspaceBackupFiles {
  const stamp = bundle.exportedAt.replace(/[:.]/g, '-');
  const lexiconFilename = `termforge-extracted-lexicon-rev${bundle.lexiconBackup.snapshot.libraryRevision}-${stamp}.json`;
  const lexiconBackupJson = serializeBackupFile(bundle.lexiconBackup);

  const phrasebankFilename = bundle.phrasebankBackup
    ? `termforge-extracted-phrasebank-rev${bundle.phrasebankBackup.snapshot.workspaceRevision}-${stamp}.json`
    : null;
  const phrasebankBackupJson = bundle.phrasebankBackup
    ? canonicalJson(bundle.phrasebankBackup)
    : null;

  return {
    lexiconFilename,
    lexiconBackupJson,
    lexiconDigest: bundle.lexiconBackup.digest,
    phrasebankFilename,
    phrasebankBackupJson,
    phrasebankDigest: bundle.phrasebankBackup?.digest ?? null,
    combinedCrossStoreDestructiveRestoreEnabled: false,
  };
}

export function serializeWorkspaceBundleEnvelope(
  bundle: WorkspaceBundleEnvelopeV1,
): string {
  return JSON.stringify(bundle, null, 2);
}
