import { z } from 'zod';
import { deepFreeze, digest } from '@/domain/changes';
import {
  AcademicRegisterSchema,
  EditorialProfileLocaleSchema,
  EditorialProfileRecordSchema,
  EditorialRuleKindSchema,
  EditorialRuleRecordSchema,
  EditorialRuleScopeSchema,
  ImradSectionSchema,
  parsePhraseEditorialWorkspaceSnapshot,
  PHRASEBANK_LIMITS,
  PHRASEBANK_SCHEMA_VERSION,
  PhraseEquivalenceKindSchema,
  PhraseKindSchema,
  PhraseRecordSchema,
  PhraseVariantRecordSchema,
  RhetoricalFunctionSchema,
  VariantRoleSchema,
  type EditorialProfileRecord,
  type EditorialRuleRecord,
  type PhraseEditorialWorkspaceSnapshot,
  type PhraseRecord,
  type PhraseVariantRecord,
} from '@/domain/phrasebank';
import {
  formatLanguageUse,
  LanguageUseSchema,
  NonBlankTextSchema,
  OpaqueIdSchema,
  RevisionSchema,
  Sha256HexSchema,
  UtcIsoTimestampSchema,
} from '@/domain/schema';

const SafeBoundedTextSchema = NonBlankTextSchema.refine(
  (value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
  'Text must not contain unsafe ASCII control characters.',
).refine(
  (value) => value.length <= PHRASEBANK_LIMITS.maxFieldChars,
  `Text exceeds maximum ${PHRASEBANK_LIMITS.maxFieldChars} UTF-16 characters.`,
);

const CreatePhraseOpSchema = z
  .object({
    kind: z.literal('createPhrase'),
    opId: OpaqueIdSchema,
    phrase: PhraseRecordSchema,
    firstVariant: PhraseVariantRecordSchema,
  })
  .strict();

const UpdatePhraseOpSchema = z
  .object({
    kind: z.literal('updatePhrase'),
    opId: OpaqueIdSchema,
    phraseId: OpaqueIdSchema,
    expectedPhraseRevision: RevisionSchema,
    patch: z
      .object({
        kind: PhraseKindSchema.optional(),
        rhetoricalFunction: RhetoricalFunctionSchema.optional(),
        section: ImradSectionSchema.optional(),
        register: AcademicRegisterSchema.optional(),
        grammaticalPattern: SafeBoundedTextSchema.nullable().optional(),
        usageRestrictions: SafeBoundedTextSchema.nullable().optional(),
        equivalenceKind: PhraseEquivalenceKindSchema.optional(),
        equivalenceNote: SafeBoundedTextSchema.nullable().optional(),
        relatedCanonicalConceptIds: z
          .array(OpaqueIdSchema)
          .max(PHRASEBANK_LIMITS.maxRelatedConceptIds)
          .optional(),
        updatedAt: UtcIsoTimestampSchema,
      })
      .strict(),
  })
  .strict();

const ArchivePhraseOpSchema = z
  .object({
    kind: z.literal('archivePhrase'),
    opId: OpaqueIdSchema,
    phraseId: OpaqueIdSchema,
    expectedPhraseRevision: RevisionSchema,
    archived: z.boolean(),
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();

const AddVariantOpSchema = z
  .object({
    kind: z.literal('addVariant'),
    opId: OpaqueIdSchema,
    expectedPhraseRevision: RevisionSchema,
    variant: PhraseVariantRecordSchema,
  })
  .strict();

const UpdateVariantOpSchema = z
  .object({
    kind: z.literal('updateVariant'),
    opId: OpaqueIdSchema,
    variantId: OpaqueIdSchema,
    expectedVariantRevision: RevisionSchema,
    patch: z
      .object({
        text: SafeBoundedTextSchema.optional(),
        language: LanguageUseSchema.optional(),
        role: VariantRoleSchema.optional(),
        usageNote: SafeBoundedTextSchema.nullable().optional(),
        updatedAt: UtcIsoTimestampSchema,
      })
      .strict(),
  })
  .strict();

const CreateRuleOpSchema = z
  .object({
    kind: z.literal('createRule'),
    opId: OpaqueIdSchema,
    rule: EditorialRuleRecordSchema,
  })
  .strict();

const UpdateRuleOpSchema = z
  .object({
    kind: z.literal('updateRule'),
    opId: OpaqueIdSchema,
    ruleId: OpaqueIdSchema,
    expectedRuleRevision: RevisionSchema,
    patch: z
      .object({
        kind: EditorialRuleKindSchema.optional(),
        language: LanguageUseSchema.optional(),
        scopeSection: EditorialRuleScopeSchema.optional(),
        literalTarget: SafeBoundedTextSchema.optional(),
        preferredReplacement: SafeBoundedTextSchema.nullable().optional(),
        rationale: SafeBoundedTextSchema.optional(),
        caseSensitive: z.boolean().optional(),
        active: z.boolean().optional(),
        updatedAt: UtcIsoTimestampSchema,
      })
      .strict(),
  })
  .strict();

const CreateProfileOpSchema = z
  .object({
    kind: z.literal('createProfile'),
    opId: OpaqueIdSchema,
    profile: EditorialProfileRecordSchema,
  })
  .strict();

const UpdateProfileOpSchema = z
  .object({
    kind: z.literal('updateProfile'),
    opId: OpaqueIdSchema,
    profileId: OpaqueIdSchema,
    expectedProfileRevision: RevisionSchema,
    patch: z
      .object({
        name: SafeBoundedTextSchema.optional(),
        locale: EditorialProfileLocaleSchema.optional(),
        description: SafeBoundedTextSchema.optional(),
        ruleIds: z.array(OpaqueIdSchema).max(PHRASEBANK_LIMITS.maxRules).optional(),
        active: z.boolean().optional(),
        updatedAt: UtcIsoTimestampSchema,
      })
      .strict(),
  })
  .strict();

export const PhraseEditorialChangeOpSchema = z.discriminatedUnion('kind', [
  CreatePhraseOpSchema,
  UpdatePhraseOpSchema,
  ArchivePhraseOpSchema,
  AddVariantOpSchema,
  UpdateVariantOpSchema,
  CreateRuleOpSchema,
  UpdateRuleOpSchema,
  CreateProfileOpSchema,
  UpdateProfileOpSchema,
]);

export type PhraseEditorialChangeOp = z.infer<typeof PhraseEditorialChangeOpSchema>;

export const PhraseEditorialChangePayloadSchema = z
  .object({
    schemaVersion: z.literal(PHRASEBANK_SCHEMA_VERSION),
    batchId: OpaqueIdSchema,
    baseWorkspaceRevision: RevisionSchema,
    ops: z
      .array(PhraseEditorialChangeOpSchema)
      .min(1, 'Proposal must contain at least one operation.')
      .max(
        PHRASEBANK_LIMITS.maxOpsPerBatch,
        `Proposal cannot exceed ${PHRASEBANK_LIMITS.maxOpsPerBatch} atomic operations.`,
      )
      .superRefine((ops, ctx) => {
        const seen = new Set<string>();
        for (const op of ops) {
          if (seen.has(op.opId)) {
            ctx.addIssue({ code: 'custom', message: `Duplicate opId "${op.opId}".` });
          }
          seen.add(op.opId);
        }
      }),
  })
  .strict();

export type PhraseEditorialChangePayload = z.infer<typeof PhraseEditorialChangePayloadSchema>;

export interface PhraseEditorialBeforeAfterPreview {
  readonly opId: string;
  readonly kind: PhraseEditorialChangeOp['kind'];
  readonly targetId: string;
  readonly beforeSummary: string;
  readonly afterSummary: string;
}

export interface ProposedPhraseEditorialChange {
  readonly payload: PhraseEditorialChangePayload;
  readonly digest: string;
  readonly previews: readonly PhraseEditorialBeforeAfterPreview[];
  readonly sessionOnlyDisclosure: string;
}

export interface PhraseEditorialApproval {
  readonly batchId: string;
  readonly proposalDigest: string;
  readonly approvedAt: string;
}

export type PhraseEditorialApplyResult =
  | {
      readonly status: 'applied';
      readonly nextSnapshot: PhraseEditorialWorkspaceSnapshot;
      readonly revision: number;
    }
  | {
      readonly status: 'replay';
      readonly nextSnapshot: PhraseEditorialWorkspaceSnapshot;
      readonly revision: number;
    }
  | { readonly status: 'stale'; readonly reason: string }
  | { readonly status: 'conflict'; readonly reason: string }
  | { readonly status: 'invalid'; readonly reason: string };

export const PHRASE_EDITORIAL_SESSION_DISCLOSURE =
  'Session-only Phrasebank & Editorial edit: commits only to the in-memory phrasebank/editorial workspace (zero canonical terminology writes and NOT included in canonical backups). Export the separate Portable Phrase/Editorial Workspace file to preserve work across reloads.';

type EvalOutcome =
  | { readonly ok: true; readonly nextSnapshot: PhraseEditorialWorkspaceSnapshot; readonly previews: PhraseEditorialBeforeAfterPreview[] }
  | { readonly ok: false; readonly status: 'stale' | 'conflict' | 'invalid'; readonly reason: string };

function stripUndefined<T extends Record<string, unknown>>(record: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

function evaluatePhraseEditorialOps(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  payload: PhraseEditorialChangePayload,
): EvalOutcome {
  if (payload.baseWorkspaceRevision !== snapshot.workspaceRevision) {
    return {
      ok: false,
      status: 'stale',
      reason: `Stale phrase/editorial workspace revision: proposal targets Rev ${payload.baseWorkspaceRevision}, current is Rev ${snapshot.workspaceRevision}.`,
    };
  }

  const phrases = new Map<string, PhraseRecord>(snapshot.phrases.map((p) => [p.id, { ...p }]));
  const variants = new Map<string, PhraseVariantRecord>(
    snapshot.variants.map((v) => [v.id, { ...v }]),
  );
  const rules = new Map<string, EditorialRuleRecord>(snapshot.rules.map((r) => [r.id, { ...r }]));
  const profiles = new Map<string, EditorialProfileRecord>(
    snapshot.profiles.map((p) => [p.id, { ...p }]),
  );

  const previews: PhraseEditorialBeforeAfterPreview[] = [];

  for (const op of payload.ops) {
    switch (op.kind) {
      case 'createPhrase': {
        if (phrases.has(op.phrase.id)) {
          return { ok: false, status: 'conflict', reason: `Phrase "${op.phrase.id}" already exists.` };
        }
        if (variants.has(op.firstVariant.id)) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Variant "${op.firstVariant.id}" already exists.`,
          };
        }
        if (op.firstVariant.phraseId !== op.phrase.id) {
          return {
            ok: false,
            status: 'invalid',
            reason: `firstVariant.phraseId "${op.firstVariant.phraseId}" does not match phrase.id "${op.phrase.id}".`,
          };
        }
        phrases.set(op.phrase.id, { ...op.phrase, revision: 0 });
        variants.set(op.firstVariant.id, { ...op.firstVariant, revision: 0 });
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: op.phrase.id,
          beforeSummary: '(new phrase)',
          afterSummary: `Create ${op.phrase.kind} [${op.phrase.section}/${op.phrase.rhetoricalFunction}] with "${op.firstVariant.text}" (${formatLanguageUse(op.firstVariant.language)})`,
        });
        break;
      }

      case 'updatePhrase': {
        const existing = phrases.get(op.phraseId);
        if (!existing) {
          return { ok: false, status: 'conflict', reason: `Phrase "${op.phraseId}" does not exist.` };
        }
        if (existing.revision !== op.expectedPhraseRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Phrase "${op.phraseId}" revision drifted (expected ${op.expectedPhraseRevision}, current ${existing.revision}).`,
          };
        }
        const next: PhraseRecord = {
          ...existing,
          kind: op.patch.kind ?? existing.kind,
          rhetoricalFunction: op.patch.rhetoricalFunction ?? existing.rhetoricalFunction,
          section: op.patch.section ?? existing.section,
          register: op.patch.register ?? existing.register,
          grammaticalPattern:
            op.patch.grammaticalPattern === null
              ? undefined
              : (op.patch.grammaticalPattern ?? existing.grammaticalPattern),
          usageRestrictions:
            op.patch.usageRestrictions === null
              ? undefined
              : (op.patch.usageRestrictions ?? existing.usageRestrictions),
          equivalenceKind: op.patch.equivalenceKind ?? existing.equivalenceKind,
          equivalenceNote:
            op.patch.equivalenceNote === null
              ? undefined
              : (op.patch.equivalenceNote ?? existing.equivalenceNote),
          relatedCanonicalConceptIds:
            op.patch.relatedCanonicalConceptIds ?? existing.relatedCanonicalConceptIds,
          revision: existing.revision + 1,
          updatedAt: op.patch.updatedAt,
        };
        phrases.set(existing.id, stripUndefined(next));
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: existing.id,
          beforeSummary: `${existing.kind} [${existing.section}/${existing.rhetoricalFunction}] (${existing.equivalenceKind})`,
          afterSummary: `${next.kind} [${next.section}/${next.rhetoricalFunction}] (${next.equivalenceKind})`,
        });
        break;
      }

      case 'archivePhrase': {
        const existing = phrases.get(op.phraseId);
        if (!existing) {
          return { ok: false, status: 'conflict', reason: `Phrase "${op.phraseId}" does not exist.` };
        }
        if (existing.revision !== op.expectedPhraseRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Phrase "${op.phraseId}" revision drifted (expected ${op.expectedPhraseRevision}, current ${existing.revision}).`,
          };
        }
        phrases.set(existing.id, {
          ...existing,
          archived: op.archived,
          revision: existing.revision + 1,
          updatedAt: op.updatedAt,
        });
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: existing.id,
          beforeSummary: existing.archived ? 'Archived' : 'Active',
          afterSummary: op.archived ? 'Archived' : 'Active',
        });
        break;
      }

      case 'addVariant': {
        const parent = phrases.get(op.variant.phraseId);
        if (!parent) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Parent phrase "${op.variant.phraseId}" does not exist.`,
          };
        }
        if (parent.revision !== op.expectedPhraseRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Parent phrase "${parent.id}" revision drifted (expected ${op.expectedPhraseRevision}, current ${parent.revision}).`,
          };
        }
        if (variants.has(op.variant.id)) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Variant "${op.variant.id}" already exists.`,
          };
        }
        variants.set(op.variant.id, { ...op.variant, revision: 0 });
        phrases.set(parent.id, {
          ...parent,
          revision: parent.revision + 1,
          updatedAt: op.variant.updatedAt,
        });
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: parent.id,
          beforeSummary: `Phrase ${parent.id} (rev ${parent.revision})`,
          afterSummary: `Add variant "${op.variant.text}" (${formatLanguageUse(op.variant.language)}, ${op.variant.role})`,
        });
        break;
      }

      case 'updateVariant': {
        const existing = variants.get(op.variantId);
        if (!existing) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Variant "${op.variantId}" does not exist.`,
          };
        }
        if (existing.revision !== op.expectedVariantRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Variant "${existing.id}" revision drifted (expected ${op.expectedVariantRevision}, current ${existing.revision}).`,
          };
        }
        const next: PhraseVariantRecord = {
          ...existing,
          text: op.patch.text ?? existing.text,
          language: op.patch.language ?? existing.language,
          role: op.patch.role ?? existing.role,
          usageNote:
            op.patch.usageNote === null ? undefined : (op.patch.usageNote ?? existing.usageNote),
          revision: existing.revision + 1,
          updatedAt: op.patch.updatedAt,
        };
        variants.set(existing.id, stripUndefined(next));
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: existing.id,
          beforeSummary: `"${existing.text}" (${formatLanguageUse(existing.language)}, ${existing.role})`,
          afterSummary: `"${next.text}" (${formatLanguageUse(next.language)}, ${next.role})`,
        });
        break;
      }

      case 'createRule': {
        if (rules.has(op.rule.id)) {
          return { ok: false, status: 'conflict', reason: `Rule "${op.rule.id}" already exists.` };
        }
        rules.set(op.rule.id, { ...op.rule, revision: 0 });
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: op.rule.id,
          beforeSummary: '(new advisory literal rule)',
          afterSummary: `[${op.rule.kind}] "${op.rule.literalTarget}"${op.rule.preferredReplacement ? ` → "${op.rule.preferredReplacement}"` : ''} (${formatLanguageUse(op.rule.language)}, scope ${op.rule.scopeSection})`,
        });
        break;
      }

      case 'updateRule': {
        const existing = rules.get(op.ruleId);
        if (!existing) {
          return { ok: false, status: 'conflict', reason: `Rule "${op.ruleId}" does not exist.` };
        }
        if (existing.revision !== op.expectedRuleRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Rule "${existing.id}" revision drifted (expected ${op.expectedRuleRevision}, current ${existing.revision}).`,
          };
        }
        const next: EditorialRuleRecord = {
          ...existing,
          kind: op.patch.kind ?? existing.kind,
          language: op.patch.language ?? existing.language,
          scopeSection: op.patch.scopeSection ?? existing.scopeSection,
          literalTarget: op.patch.literalTarget ?? existing.literalTarget,
          preferredReplacement:
            op.patch.preferredReplacement === null
              ? undefined
              : (op.patch.preferredReplacement ?? existing.preferredReplacement),
          rationale: op.patch.rationale ?? existing.rationale,
          caseSensitive: op.patch.caseSensitive ?? existing.caseSensitive,
          active: op.patch.active ?? existing.active,
          revision: existing.revision + 1,
          updatedAt: op.patch.updatedAt,
        };
        rules.set(existing.id, stripUndefined(next));
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: existing.id,
          beforeSummary: `[${existing.kind}] "${existing.literalTarget}" (${existing.active ? 'active' : 'inactive'})`,
          afterSummary: `[${next.kind}] "${next.literalTarget}" (${next.active ? 'active' : 'inactive'})`,
        });
        break;
      }

      case 'createProfile': {
        if (profiles.has(op.profile.id)) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Profile "${op.profile.id}" already exists.`,
          };
        }
        profiles.set(op.profile.id, { ...op.profile, revision: 0 });
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: op.profile.id,
          beforeSummary: '(new editorial profile)',
          afterSummary: `Create profile "${op.profile.name}" (${op.profile.locale}, ${op.profile.ruleIds.length} rule(s))`,
        });
        break;
      }

      case 'updateProfile': {
        const existing = profiles.get(op.profileId);
        if (!existing) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Profile "${op.profileId}" does not exist.`,
          };
        }
        if (existing.revision !== op.expectedProfileRevision) {
          return {
            ok: false,
            status: 'conflict',
            reason: `Profile "${existing.id}" revision drifted (expected ${op.expectedProfileRevision}, current ${existing.revision}).`,
          };
        }
        const next: EditorialProfileRecord = {
          ...existing,
          name: op.patch.name ?? existing.name,
          locale: op.patch.locale ?? existing.locale,
          description: op.patch.description ?? existing.description,
          ruleIds: op.patch.ruleIds ?? existing.ruleIds,
          active: op.patch.active ?? existing.active,
          revision: existing.revision + 1,
          updatedAt: op.patch.updatedAt,
        };
        profiles.set(existing.id, next);
        previews.push({
          opId: op.opId,
          kind: op.kind,
          targetId: existing.id,
          beforeSummary: `"${existing.name}" (${existing.ruleIds.length} rules)`,
          afterSummary: `"${next.name}" (${next.ruleIds.length} rules)`,
        });
        break;
      }
    }
  }

  try {
    const nextSnapshot = parsePhraseEditorialWorkspaceSnapshot({
      schemaVersion: PHRASEBANK_SCHEMA_VERSION,
      workspaceRevision: snapshot.workspaceRevision + 1,
      phrases: Array.from(phrases.values()),
      variants: Array.from(variants.values()),
      rules: Array.from(rules.values()),
      profiles: Array.from(profiles.values()),
      appliedBatchIds: [...snapshot.appliedBatchIds, payload.batchId],
    });
    return { ok: true, nextSnapshot, previews };
  } catch (error) {
    return {
      ok: false,
      status: 'invalid',
      reason:
        error instanceof Error
          ? error.message
          : 'Phrase/editorial workspace invariant validation failed.',
    };
  }
}

export async function proposePhraseEditorialChange(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  rawPayload: PhraseEditorialChangePayload,
): Promise<ProposedPhraseEditorialChange> {
  const validSnapshot = parsePhraseEditorialWorkspaceSnapshot(snapshot);
  const payload = PhraseEditorialChangePayloadSchema.parse(rawPayload);

  if (validSnapshot.appliedBatchIds.includes(payload.batchId)) {
    throw new Error(`Batch "${payload.batchId}" has already been applied to this workspace.`);
  }

  const dryRun = evaluatePhraseEditorialOps(validSnapshot, payload);
  if (!dryRun.ok) {
    throw new Error(dryRun.reason);
  }

  const payloadDigest = await digest(payload);
  return deepFreeze({
    payload,
    digest: payloadDigest,
    previews: dryRun.previews,
    sessionOnlyDisclosure: PHRASE_EDITORIAL_SESSION_DISCLOSURE,
  });
}

export function approvePhraseEditorialChange(
  proposal: ProposedPhraseEditorialChange,
  approvedAt?: string,
): PhraseEditorialApproval {
  const validDigest = Sha256HexSchema.parse(proposal.digest);
  const validBatchId = OpaqueIdSchema.parse(proposal.payload.batchId);
  return deepFreeze({
    batchId: validBatchId,
    proposalDigest: validDigest,
    approvedAt: UtcIsoTimestampSchema.parse(approvedAt ?? new Date().toISOString()),
  });
}

export async function applyPhraseEditorialChange(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  proposal: ProposedPhraseEditorialChange,
  approval: PhraseEditorialApproval,
): Promise<PhraseEditorialApplyResult> {
  const validSnapshot = parsePhraseEditorialWorkspaceSnapshot(snapshot);

  let parsedPayload: PhraseEditorialChangePayload;
  try {
    parsedPayload = PhraseEditorialChangePayloadSchema.parse(proposal.payload);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Invalid phrase/editorial change payload.',
    };
  }

  const recomputedDigest = await digest(parsedPayload);
  if (recomputedDigest !== proposal.digest) {
    return {
      status: 'invalid',
      reason: 'Proposal payload digest mismatch (proposal appears tampered).',
    };
  }
  if (
    approval.proposalDigest !== recomputedDigest ||
    approval.batchId !== parsedPayload.batchId
  ) {
    return {
      status: 'invalid',
      reason: 'Approval does not match exact reviewed proposal digest or batchId.',
    };
  }

  if (validSnapshot.appliedBatchIds.includes(parsedPayload.batchId)) {
    return {
      status: 'replay',
      nextSnapshot: validSnapshot,
      revision: validSnapshot.workspaceRevision,
    };
  }

  const outcome = evaluatePhraseEditorialOps(validSnapshot, parsedPayload);
  if (!outcome.ok) {
    return { status: outcome.status, reason: outcome.reason };
  }

  return {
    status: 'applied',
    nextSnapshot: outcome.nextSnapshot,
    revision: outcome.nextSnapshot.workspaceRevision,
  };
}
