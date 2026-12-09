import { buildWp06EditorialQaPolicy } from '@/application/editorial-profiles';
import { deepFreeze, digest } from '@/domain/changes';
import {
  parsePhraseEditorialWorkspaceSnapshot,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import { parseAndVerifyPhraseEditorialPortableBytes } from '@/domain/phrasebank-portable';
import { compareCodeUnits } from '@/domain/schema';
import {
  compareQaFindings,
  WRITING_QA_LIMITS,
  type QaPhraseReference,
  type QaRuleConflict,
} from '@/domain/writing-qa';
import {
  createEditorialScanState,
  type EditorialAndPhraseQaInput,
  type EditorialAndPhraseQaOutput,
  type LoadedWp06EditorialPolicy,
  type LoadedWp06VariantProjection,
} from './writing-qa-editorial/contracts';
import { partitionEditorialRulesForScope } from './writing-qa-editorial/section-scope';
import {
  collectAndCheckPhraseReferences,
  collectEditorialLiteralRuleHits,
  emitEditorialSpanFindings,
} from './writing-qa-editorial/rule-evaluation';

export type {
  LoadedWp06VariantProjection,
  LoadedWp06EditorialPolicy,
  EditorialAndPhraseQaInput,
  EditorialAndPhraseQaOutput,
} from './writing-qa-editorial/contracts';


export async function loadWp06PolicyFromWorkspace(
  workspace: PhraseEditorialWorkspaceSnapshot,
  profileId: string,
  protectedCanonicalSurfaces: readonly string[] = [],
): Promise<LoadedWp06EditorialPolicy> {
  const validWorkspace = parsePhraseEditorialWorkspaceSnapshot(workspace);
  const projection = buildWp06EditorialQaPolicy(
    validWorkspace,
    profileId,
    protectedCanonicalSurfaces,
  );

  // Exclude archived phrases explicitly (WP05 projection does not filter archived phrase variants)
  const phraseById = new Map(validWorkspace.phrases.map((p) => [p.id, p]));
  const archivedPhraseIds = new Set(
    validWorkspace.phrases.filter((p) => p.archived).map((p) => p.id),
  );

  const activeVariants: LoadedWp06VariantProjection[] = projection.preferredVariants
    .filter((v) => !archivedPhraseIds.has(v.phraseId))
    .map((v) => {
      const phrase = phraseById.get(v.phraseId);
      return {
        ...v,
        cautionNote: phrase?.usageRestrictions ?? null,
      };
    });

  const boundedRules = projection.literalRules.slice(0, WRITING_QA_LIMITS.maxLiteralRules);
  const excludedLiteralRuleCount = Math.max(
    0,
    projection.literalRules.length - boundedRules.length,
  );

  const boundedVariants = activeVariants.slice(0, WRITING_QA_LIMITS.maxPreferredVariants);
  const excludedPreferredVariantCount = Math.max(
    0,
    activeVariants.length - boundedVariants.length,
  );

  const ruleMap = new Map(projection.literalRules.map((r) => [r.ruleId, r]));
  const conflicts: QaRuleConflict[] = projection.conflicts.map((c) => {
    const rA = ruleMap.get(c.ruleIds[0]);
    const rB = ruleMap.get(c.ruleIds[1]);
    return {
      ruleIdA: c.ruleIds[0],
      ruleIdB: c.ruleIds[1],
      pattern: rA?.literalTarget ?? rB?.literalTarget ?? c.conflictId,
      reason: c.explanation,
    };
  });

  const conflictedRuleSet = new Set<string>();
  for (const c of projection.conflicts) {
    if (
      c.kind === 'preferred-vs-avoid-contradiction' ||
      c.kind === 'conflicting-preferred-replacements'
    ) {
      conflictedRuleSet.add(c.ruleIds[0]);
      conflictedRuleSet.add(c.ruleIds[1]);
    }
  }
  const conflictedRuleIds = Array.from(conflictedRuleSet).sort(compareCodeUnits);

  const policyDigest = await digest({
    policyVersion: projection.policyVersion,
    workspaceRevision: projection.workspaceRevision,
    profileId: projection.profileId,
    locale: projection.locale,
    literalRules: boundedRules,
    preferredVariants: boundedVariants,
    conflicts,
  });

  return deepFreeze({
    workspaceRevision: projection.workspaceRevision,
    profileId: projection.profileId,
    profileName: projection.profileName,
    locale: projection.locale,
    policyDigest,
    literalRules: boundedRules,
    excludedLiteralRuleCount,
    preferredVariants: boundedVariants,
    excludedPreferredVariantCount,
    excludedArchivedPhraseCount: archivedPhraseIds.size,
    conflicts,
    conflictedRuleIds,
  });
}

export async function loadWp06PolicyFromPortableBytes(
  bytes: Uint8Array,
  profileId: string,
  protectedCanonicalSurfaces: readonly string[] = [],
): Promise<LoadedWp06EditorialPolicy> {
  if (bytes.byteLength > WRITING_QA_LIMITS.maxPortablePolicyBytes) {
    throw new RangeError(
      `WP05 portable policy file (${bytes.byteLength.toLocaleString('en-US')} bytes) exceeds 2 MiB limit.`,
    );
  }
  const verified = await parseAndVerifyPhraseEditorialPortableBytes(bytes);
  return loadWp06PolicyFromWorkspace(
    verified.snapshot,
    profileId,
    protectedCanonicalSurfaces,
  );
}

export async function runEditorialAndPhraseQaCheck(
  input: EditorialAndPhraseQaInput,
): Promise<EditorialAndPhraseQaOutput> {
  if (input.signal?.aborted) {
    throw new DOMException('Writing QA editorial check aborted.', 'AbortError');
  }

  const state = createEditorialScanState(input);
  let appliedRuleCount = 0;
  let skippedRuleCount = 0;

  if (input.enableEditorial && input.text.length > 0) {
    const scope = partitionEditorialRulesForScope(
      input.policy.literalRules,
      input.text,
      input.parsedDocument,
      input.language,
      input.section,
    );
    appliedRuleCount = scope.appliedRuleCount;
    skippedRuleCount = scope.skippedRuleCount;

    const sortedSpans = collectEditorialLiteralRuleHits(input, scope, state);
    emitEditorialSpanFindings(input, sortedSpans, state);
  }

  const phraseReferences: readonly QaPhraseReference[] = collectAndCheckPhraseReferences(
    input,
    state,
  );

  state.findings.sort(compareQaFindings);

  return {
    findings: state.findings,
    phraseReferences,
    appliedRuleCount,
    skippedRuleCount,
    incomplete: state.incomplete,
    incompleteReason: state.incompleteReason,
  };
}
