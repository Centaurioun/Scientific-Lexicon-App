import { z } from 'zod';
import { digest } from './changes';
import {
  parsePhraseEditorialWorkspaceSnapshot,
  PhraseEditorialWorkspaceSnapshotSchema,
  type PhraseEditorialWorkspaceSnapshot,
} from './phrasebank';
import { serializePhraseEditorialPortableWorkspace } from './phrasebank-portable';
import { OpaqueIdSchema, RevisionSchema, Sha256HexSchema, UtcIsoTimestampSchema } from './schema';

export const PHRASEBANK_LOCAL_WORKSPACE_ID = 'local-editorial-workspace';

export const PhrasebankWorkspaceRecordSchema = z.object({
  schemaVersion: z.literal(1),
  workspaceId: OpaqueIdSchema,
  workspaceGeneration: OpaqueIdSchema,
  workspaceRevision: RevisionSchema,
  snapshotDigest: Sha256HexSchema,
  snapshot: PhraseEditorialWorkspaceSnapshotSchema,
  updatedAt: UtcIsoTimestampSchema,
}).strict().superRefine((record, ctx) => {
  if (record.snapshot.workspaceRevision !== record.workspaceRevision) {
    ctx.addIssue({ code: 'custom', path: ['workspaceRevision'], message: 'Stored revision must match the workspace snapshot.' });
  }
});

export type PhrasebankWorkspaceRecord = z.infer<typeof PhrasebankWorkspaceRecordSchema>;
export type PhrasebankWorkspaceIdentity = Pick<PhrasebankWorkspaceRecord, 'workspaceId' | 'workspaceGeneration' | 'workspaceRevision' | 'snapshotDigest'>;

export async function createPhrasebankWorkspaceRecord(
  snapshotInput: PhraseEditorialWorkspaceSnapshot,
  now = new Date().toISOString(),
  workspaceGeneration = crypto.randomUUID(),
): Promise<PhrasebankWorkspaceRecord> {
  const snapshot = parsePhraseEditorialWorkspaceSnapshot(snapshotInput);
  return PhrasebankWorkspaceRecordSchema.parse({
    schemaVersion: 1,
    workspaceId: PHRASEBANK_LOCAL_WORKSPACE_ID,
    workspaceGeneration,
    workspaceRevision: snapshot.workspaceRevision,
    snapshotDigest: await digest(snapshot),
    snapshot,
    updatedAt: now,
  });
}

export async function verifyPhrasebankWorkspaceRecord(input: unknown): Promise<PhrasebankWorkspaceRecord> {
  const record = PhrasebankWorkspaceRecordSchema.parse(input);
  if (await digest(record.snapshot) !== record.snapshotDigest) {
    throw new Error('Saved Phrasebank workspace digest mismatch.');
  }
  await serializePhraseEditorialPortableWorkspace(record.snapshot, record.updatedAt);
  return record;
}

