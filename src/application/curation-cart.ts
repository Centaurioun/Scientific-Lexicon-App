import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import {
  digest,
  type ChangeOp,
  type ChangePayload,
} from '@/domain/changes';
import {
  areLanguagesDuplicateCompatible,
  computeConservativeDuplicateKey,
  createHomonymOverrideDecisionOp,
  evaluateCandidateDuplicatePreflight,
  type DuplicateConceptMatch,
} from '@/domain/duplicate-policy';
import {
  compareOccurrences,
  makeOccurrenceId,
  type ExtractionRun,
  type RegisteredMatcher,
} from '@/domain/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES,
  OccurrenceLimitTracker,
  parseProcessingLimits,
  resolveChunkedDocumentCapacityBounds,
  WholeRunOccurrenceLimitTracker,
  type OccurrenceSpanTracker,
  type ProcessingLimits,
} from '@/domain/processing-limits';
import {
  activeCanonicalExpressions,
  formatLanguageUse,
  type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
  type Occurrence,
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
} from '@/domain/schema';
import { ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION } from './english-advisory-morphology';
import type { ReviewGroup } from './review-groups';
import type { RetainedRunMeta } from '@/features/extraction/concurrency-controller';

export const MAX_CURATION_CART_OPS = 250;

export interface CreateConceptCartItem {
  readonly itemId: string;
  readonly kind: 'createConcept';
  readonly occurrenceId: string;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly language: LanguageUse;
  readonly role: ExpressionRole;
  readonly homonymOverrideReason?: string | null;
}

export interface AddExpressionCartItem {
  readonly itemId: string;
  readonly kind: 'addExpression';
  readonly occurrenceId: string;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly targetConceptId: string;
  readonly language: LanguageUse;
  readonly role: ExpressionRole;
}

export type CurationCartItem = CreateConceptCartItem | AddExpressionCartItem;

export type CurationCartItemDraft =
  | Omit<CreateConceptCartItem, 'itemId'>
  | Omit<AddExpressionCartItem, 'itemId'>;

export interface CurationCartState {
  readonly forRunId: string;
  readonly sourceTextDigest: string;
  readonly baseLibraryRevision: number;
  readonly items: readonly CurationCartItem[];
}

export interface CurationCartItemPatch {
  readonly language?: LanguageUse;
  readonly role?: ExpressionRole;
  readonly targetConceptId?: string;
  readonly homonymOverrideReason?: string | null;
}

function makeCartItemDuplicateKey(draft: CurationCartItemDraft | CurationCartItem): string {
  const langKey = formatLanguageUse(draft.language);
  if (draft.kind === 'createConcept') {
    return `createConcept::${langKey}::${draft.surface}`;
  }
  return `addExpression::${draft.targetConceptId}::${langKey}::${draft.surface}`;
}

export function countRequiredOpsForCartItems(
  items: readonly (CurationCartItem | CurationCartItemDraft)[],
  includeRetainDocument = false,
): number {
  let count = includeRetainDocument ? 1 : 0;
  for (const item of items) {
    count += 1;
    if (
      item.kind === 'createConcept' &&
      item.homonymOverrideReason &&
      item.homonymOverrideReason.trim().length >= 3
    ) {
      count += 1;
    }
  }
  return count;
}

export async function createEmptyCurationCart(run: ExtractionRun): Promise<CurationCartState> {
  const sourceTextDigest = await digest(run.text);
  return {
    forRunId: run.id,
    sourceTextDigest,
    baseLibraryRevision: run.libraryRevision,
    items: [],
  };
}

export function createEmptyCurationCartSync(
  run: ExtractionRun,
  sourceTextDigest = '',
): CurationCartState {
  return {
    forRunId: run.id,
    sourceTextDigest,
    baseLibraryRevision: run.libraryRevision,
    items: [],
  };
}

export function addCartItem(
  cart: CurationCartState,
  draft: CurationCartItemDraft,
  includeRetainDocumentReserved = false,
): CurationCartState {
  const projectedOps = countRequiredOpsForCartItems(
    [...cart.items, draft],
    includeRetainDocumentReserved,
  );
  if (projectedOps > MAX_CURATION_CART_OPS) {
    throw new RangeError(
      `Staged curation cart exceeds the ${MAX_CURATION_CART_OPS}-operation batch limit. Propose and commit the current batch before staging additional items.`,
    );
  }
  if (!draft.surface || draft.surface.trim().length === 0) {
    throw new RangeError('Staged curation item surface must not be empty.');
  }
  if (draft.start < 0 || draft.end <= draft.start) {
    throw new RangeError(`Invalid span [${draft.start}, ${draft.end}) for staged curation item.`);
  }
  if (
    draft.kind === 'addExpression' &&
    (!draft.targetConceptId || draft.targetConceptId.trim().length === 0)
  ) {
    throw new RangeError('Target concept ID is required when staging a linked form.');
  }

  const dupKey = makeCartItemDuplicateKey(draft);
  const existing = cart.items.find((item) => makeCartItemDuplicateKey(item) === dupKey);
  if (existing) {
    throw new Error(
      `Candidate "${draft.surface}" (${formatLanguageUse(draft.language)}) is already staged in the curation cart with the same action.`,
    );
  }

  // Conservative safe-case intra-cart collision prevention for createConcept
  if (draft.kind === 'createConcept') {
    const draftKey = computeConservativeDuplicateKey(draft.surface, draft.language);
    const hasOverride =
      draft.homonymOverrideReason && draft.homonymOverrideReason.trim().length >= 3;
    if (!hasOverride) {
      const safeCaseCollision = cart.items.find((item) => {
        if (item.kind !== 'createConcept') return false;
        if (!areLanguagesDuplicateCompatible(draft.language, item.language)) return false;
        const itemKey = computeConservativeDuplicateKey(item.surface, item.language);
        return itemKey.kind === draftKey.kind && itemKey.canonicalKey === draftKey.canonicalKey;
      });
      if (safeCaseCollision) {
        throw new Error(
          `Candidate "${draft.surface}" collides with already-staged concept "${safeCaseCollision.surface}" under conservative case policy (${draftKey.canonicalKey}). Remove the duplicate or specify an explicit homonym override reason.`,
        );
      }
    }
  }

  const itemId = crypto.randomUUID();
  const nextItem: CurationCartItem =
    draft.kind === 'createConcept'
      ? {
          itemId,
          kind: 'createConcept',
          occurrenceId: draft.occurrenceId,
          start: draft.start,
          end: draft.end,
          surface: draft.surface,
          language: draft.language,
          role: draft.role,
          ...(draft.homonymOverrideReason
            ? { homonymOverrideReason: draft.homonymOverrideReason.trim() }
            : {}),
        }
      : {
          itemId,
          kind: 'addExpression',
          occurrenceId: draft.occurrenceId,
          start: draft.start,
          end: draft.end,
          surface: draft.surface,
          targetConceptId: draft.targetConceptId,
          language: draft.language,
          role: draft.role,
        };

  return {
    ...cart,
    items: [...cart.items, nextItem],
  };
}

export function updateCartItem(
  cart: CurationCartState,
  itemId: string,
  patch: CurationCartItemPatch,
): CurationCartState {
  const nextItems = cart.items.map((item): CurationCartItem => {
    if (item.itemId !== itemId) return item;
    if (item.kind === 'createConcept') {
      const nextReason =
        patch.homonymOverrideReason !== undefined
          ? patch.homonymOverrideReason
          : item.homonymOverrideReason;
      return {
        ...item,
        language: patch.language ?? item.language,
        role: patch.role ?? item.role,
        ...(nextReason ? { homonymOverrideReason: nextReason } : { homonymOverrideReason: null }),
      };
    }
    return {
      ...item,
      language: patch.language ?? item.language,
      role: patch.role ?? item.role,
      targetConceptId: patch.targetConceptId ?? item.targetConceptId,
    };
  });

  // Check that patch did not create a duplicate key
  const seenKeys = new Set<string>();
  for (const item of nextItems) {
    const key = makeCartItemDuplicateKey(item);
    if (seenKeys.has(key)) {
      throw new Error(
        `Updating staged item "${item.surface}" would duplicate another item already in the curation cart.`,
      );
    }
    seenKeys.add(key);
  }

  return {
    ...cart,
    items: nextItems,
  };
}

export function removeCartItem(cart: CurationCartState, itemId: string): CurationCartState {
  return {
    ...cart,
    items: cart.items.filter((item) => item.itemId !== itemId),
  };
}

export interface BuildCurationCartProposalInput {
  readonly cart: CurationCartState;
  readonly run: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
  readonly existingRetainedRunLink: RetainedRunMeta | null;
  readonly includeRetainDocument: boolean;
  readonly retentionTitle: string;
  readonly retentionConsent: boolean;
  readonly nowIso?: string;
}

export interface BuiltCurationCartProposal {
  readonly payload: ChangePayload;
  readonly retainMeta: RetainedRunMeta | null;
  readonly stagedItemIds: readonly string[];
}

export function buildCurationCartProposalPayload(
  input: BuildCurationCartProposalInput,
): BuiltCurationCartProposal {
  const { cart, run, snapshot } = input;
  if (cart.forRunId !== run.id) {
    throw new Error(
      'Staged curation cart does not belong to the active extraction run. Clear or re-stage items for the current run.',
    );
  }
  if (cart.baseLibraryRevision !== snapshot.libraryRevision) {
    throw new Error(
      `Staged curation cart reflects library revision ${cart.baseLibraryRevision}, but library is at revision ${snapshot.libraryRevision}.`,
    );
  }
  if (cart.items.length === 0 && !input.includeRetainDocument) {
    throw new Error('Staged curation cart is empty.');
  }

  const totalOps = countRequiredOpsForCartItems(cart.items, input.includeRetainDocument);
  if (totalOps > MAX_CURATION_CART_OPS) {
    throw new RangeError(
      `Staged batch requires ${totalOps} operations, which exceeds the ${MAX_CURATION_CART_OPS}-operation batch limit. Remove at least ${totalOps - MAX_CURATION_CART_OPS} item(s) before proposing.`,
    );
  }

  const now = input.nowIso ?? new Date().toISOString();
  const ops: ChangeOp[] = [];
  let retainMeta: RetainedRunMeta | null = null;
  let effectiveRetainedDocId: string | null = null;
  let effectiveRetainedRunId: string | null = null;

  if (input.includeRetainDocument) {
    if (!input.retentionConsent) {
      throw new Error(
        'Explicit local retention consent is required when including source retention in a staged curation batch.',
      );
    }
    const title = input.retentionTitle.trim();
    if (title.length === 0) {
      throw new Error(
        'Provide a non-empty source title when including local source retention in a staged curation batch.',
      );
    }
    const documentId = crypto.randomUUID();
    const retainedRunId = crypto.randomUUID();
    ops.push({
      kind: 'retainDocument',
      opId: crypto.randomUUID(),
      document: {
        id: documentId,
        title,
        text: run.text,
        createdAt: now,
      },
      run: {
        id: retainedRunId,
        documentId,
        algorithmVersion: run.algorithmVersion,
        libraryRevision: run.libraryRevision,
        createdAt: now,
        occurrences: [...run.occurrences],
      },
    });
    retainMeta = {
      documentId,
      runId: retainedRunId,
      forRunId: run.id,
    };
    effectiveRetainedDocId = documentId;
    effectiveRetainedRunId = retainedRunId;
  } else if (input.existingRetainedRunLink) {
    const existingLink = input.existingRetainedRunLink;
    if (
      existingLink.forRunId === run.id &&
      snapshot.documents.some((d) => d.id === existingLink.documentId) &&
      snapshot.runs.some((r) => r.id === existingLink.runId)
    ) {
      effectiveRetainedDocId = existingLink.documentId;
      effectiveRetainedRunId = existingLink.runId;
    }
  }

  // Track sequential expectedConceptRevision per conceptId across multiple addExpression ops in the same batch
  const nextExpectedConceptRev = new Map<string, number>();
  for (const concept of snapshot.concepts) {
    nextExpectedConceptRev.set(concept.id, concept.revision);
  }

  for (const item of cart.items) {
    const provenanceSource =
      effectiveRetainedDocId && effectiveRetainedRunId
        ? {
            documentId: effectiveRetainedDocId,
            runId: effectiveRetainedRunId,
            start: item.start,
            end: item.end,
          }
        : null;

    if (item.kind === 'createConcept') {
      const preflight = evaluateCandidateDuplicatePreflight({
        snapshot,
        mode: { kind: 'create-concept' },
        text: item.surface,
        language: item.language,
        homonymOverride:
          item.homonymOverrideReason && item.homonymOverrideReason.trim().length >= 3
            ? {
                confirmed: true,
                reason: item.homonymOverrideReason.trim(),
                libraryGeneration: snapshot.libraryGeneration,
                baseLibraryRevision: snapshot.libraryRevision,
                observedSurface: item.surface,
                language: item.language,
              }
            : null,
      });
      if (preflight.blocking) {
        throw new Error(preflight.message);
      }

      const conceptId = crypto.randomUUID();
      const expressionId = crypto.randomUUID();
      ops.push({
        kind: 'createConcept',
        opId: crypto.randomUUID(),
        concept: createConceptRecord({
          id: conceptId,
          createdAt: now,
          updatedAt: now,
        }),
        firstExpression: createExpressionRecord({
          id: expressionId,
          conceptId,
          text: item.surface,
          language: item.language,
          role: item.role,
          createdAt: now,
          updatedAt: now,
        }),
        provenance: createProvenanceRecord({
          id: crypto.randomUUID(),
          expressionId,
          kind: 'reviewed-candidate',
          createdAt: now,
          source: provenanceSource,
        }),
      });

      if (item.homonymOverrideReason && item.homonymOverrideReason.trim().length >= 3) {
        ops.push(
          createHomonymOverrideDecisionOp({
            opId: crypto.randomUUID(),
            decisionId: crypto.randomUUID(),
            conceptId,
            observedSurface: item.surface,
            language: item.language,
            reason: item.homonymOverrideReason.trim(),
            nowIso: now,
          }),
        );
      }
    } else {
      const preflight = evaluateCandidateDuplicatePreflight({
        snapshot,
        mode: { kind: 'add-expression', targetConceptId: item.targetConceptId },
        text: item.surface,
        language: item.language,
      });
      if (preflight.blocking) {
        throw new Error(preflight.message);
      }

      const expectedRev = nextExpectedConceptRev.get(item.targetConceptId);
      if (expectedRev === undefined) {
        throw new Error(
          `Target concept "${item.targetConceptId}" for staged form "${item.surface}" no longer exists in the library snapshot.`,
        );
      }
      nextExpectedConceptRev.set(item.targetConceptId, expectedRev + 1);
      const expressionId = crypto.randomUUID();
      ops.push({
        kind: 'addExpression',
        opId: crypto.randomUUID(),
        expectedConceptRevision: expectedRev,
        expression: createExpressionRecord({
          id: expressionId,
          conceptId: item.targetConceptId,
          text: item.surface,
          language: item.language,
          role: item.role,
          createdAt: now,
          updatedAt: now,
        }),
        provenance: createProvenanceRecord({
          id: crypto.randomUUID(),
          expressionId,
          kind: 'reviewed-candidate',
          createdAt: now,
          source: provenanceSource,
        }),
      });
    }
  }

  return {
    payload: {
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops,
    },
    retainMeta,
    stagedItemIds: cart.items.map((item) => item.itemId),
  };
}

// --- PR04: Multi-Selection & Unique-Level Bulk Curation Planner ---

export type BulkGroupActionOverride =
  | { readonly kind: 'auto' }
  | {
      readonly kind: 'create-concept';
      readonly surface?: string;
      readonly language?: LanguageUse;
      readonly role?: ExpressionRole;
      readonly homonymOverrideReason?: string;
    }
  | {
      readonly kind: 'link-existing';
      readonly targetConceptId: string;
      readonly surface?: string;
      readonly language?: LanguageUse;
      readonly role?: ExpressionRole;
    }
  | { readonly kind: 'split-subgroups' }
  | { readonly kind: 'exclude' };

export interface BulkPlannedItem {
  readonly groupKey: string;
  readonly subgroupKey: string | null;
  readonly displaySurface: string;
  readonly occurrenceCount: number;
  readonly draft: CurationCartItemDraft;
  readonly matchedConcepts: readonly DuplicateConceptMatch[];
  readonly explanation: string;
}

export interface BulkExcludedItem {
  readonly groupKey: string;
  readonly displaySurface: string;
  readonly reasonKind:
    | 'excluded-by-user'
    | 'already-registered'
    | 'ambiguous-existing-match'
    | 'mixed-group-requires-split-or-target'
    | 'duplicate-conflict'
    | 'intra-batch-duplicate';
  readonly message: string;
  readonly matchingConcepts: readonly DuplicateConceptMatch[];
}

export interface BulkCurationBatchSlice {
  readonly batchIndex: number;
  readonly totalBatches: number;
  readonly items: readonly BulkPlannedItem[];
  readonly operationCount: number;
}

export interface BulkCurationPlan {
  readonly baseLibraryRevision: number;
  readonly libraryGeneration: string;
  readonly eligibleItems: readonly BulkPlannedItem[];
  readonly excludedItems: readonly BulkExcludedItem[];
  readonly batches: readonly BulkCurationBatchSlice[];
  readonly totalOperations: number;
  readonly requiresMultipleBatches: boolean;
}

/**
 * Evaluates a set of selected ReviewGroups at the unique expression/meaning level
 * (never generating redundant per-occurrence operations) and partitions eligible
 * operations into explicit <= 250-op atomic batches.
 */
export function planBulkCurationForGroups(params: {
  readonly selectedGroups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
  readonly defaultLanguage?: LanguageUse;
  readonly defaultCreateRole?: ExpressionRole;
  readonly defaultLinkRole?: ExpressionRole;
  readonly overridesByGroupKey?: Readonly<Record<string, BulkGroupActionOverride>>;
  readonly includeRetainInFirstBatch?: boolean;
}): BulkCurationPlan {
  const {
    selectedGroups,
    snapshot,
    defaultLanguage = { kind: 'language', tag: 'en' },
    defaultCreateRole = 'preferred',
    defaultLinkRole = 'alternative',
    overridesByGroupKey = {},
    includeRetainInFirstBatch = false,
  } = params;

  const eligibleItems: BulkPlannedItem[] = [];
  const excludedItems: BulkExcludedItem[] = [];
  const seenKeysInPlan = new Set<string>();

  const tryQueueSurface = (input: {
    groupKey: string;
    subgroupKey: string | null;
    surface: string;
    repOcc: Occurrence;
    occurrenceCount: number;
    override: BulkGroupActionOverride;
  }) => {
    const { groupKey, subgroupKey, surface, repOcc, occurrenceCount, override } = input;
    if (override.kind === 'exclude') {
      excludedItems.push({
        groupKey,
        displaySurface: surface,
        reasonKind: 'excluded-by-user',
        message: 'Explicitly excluded from bulk selection by researcher.',
        matchingConcepts: [],
      });
      return;
    }

    const lang =
      (override.kind === 'create-concept' || override.kind === 'link-existing') &&
      override.language
        ? override.language
        : defaultLanguage;

    if (override.kind === 'link-existing') {
      const role = override.role ?? defaultLinkRole;
      const preflight = evaluateCandidateDuplicatePreflight({
        snapshot,
        mode: { kind: 'add-expression', targetConceptId: override.targetConceptId },
        text: surface,
        language: lang,
      });
      if (preflight.blocking) {
        excludedItems.push({
          groupKey,
          displaySurface: surface,
          reasonKind:
            preflight.status === 'same-concept-exact-duplicate'
              ? 'already-registered'
              : 'duplicate-conflict',
          message: preflight.message,
          matchingConcepts: preflight.matchingConcepts,
        });
        return;
      }
      const planKey = `link::${override.targetConceptId}::${formatLanguageUse(lang)}::${surface}`;
      if (seenKeysInPlan.has(planKey)) {
        excludedItems.push({
          groupKey,
          displaySurface: surface,
          reasonKind: 'intra-batch-duplicate',
          message: `Duplicate link operation for "${surface}" → ${override.targetConceptId.slice(0, 8)} already queued in this selection.`,
          matchingConcepts: preflight.matchingConcepts,
        });
        return;
      }
      seenKeysInPlan.add(planKey);
      eligibleItems.push({
        groupKey,
        subgroupKey,
        displaySurface: surface,
        occurrenceCount,
        draft: {
          kind: 'addExpression',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface,
          targetConceptId: override.targetConceptId,
          language: lang,
          role,
        },
        matchedConcepts: preflight.matchingConcepts,
        explanation: `Link "${surface}" (${occurrenceCount} occ.) as ${role} to existing concept ${override.targetConceptId.slice(0, 8)}.`,
      });
      return;
    }

    // Check create-concept preflight
    const homonymReason =
      override.kind === 'create-concept' ? override.homonymOverrideReason : undefined;
    const createPreflight = evaluateCandidateDuplicatePreflight({
      snapshot,
      mode: { kind: 'create-concept' },
      text: surface,
      language: lang,
      homonymOverride:
        homonymReason && homonymReason.trim().length >= 3
          ? {
              confirmed: true,
              reason: homonymReason.trim(),
              libraryGeneration: snapshot.libraryGeneration,
              baseLibraryRevision: snapshot.libraryRevision,
              observedSurface: surface,
              language: lang,
            }
          : null,
    });

    const activeMatches = createPreflight.matchingConcepts.filter(
      (c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch,
    );

    // In 'auto' mode, if a single existing active concept matches:
    // - If exact form + language is already registered on that concept -> skip as already-registered
    // - If it is a new case/surface variant not yet on that concept -> default to linking to that concept!
    // - If > 1 existing active concepts match -> exclude as ambiguous until researcher selects a target concept
    if (override.kind === 'auto' && activeMatches.length > 0) {
      if (activeMatches.length > 1) {
        excludedItems.push({
          groupKey,
          displaySurface: surface,
          reasonKind: 'ambiguous-existing-match',
          message: `"${surface}" matches ${activeMatches.length} distinct active concepts (${activeMatches.map((c) => `${c.preferredLabel} [${c.conceptId.slice(0, 8)}]`).join(', ')}). Disambiguate target concept or specify a homonym override.`,
          matchingConcepts: activeMatches,
        });
        return;
      }

      const singleMatch = activeMatches[0];
      const alreadyHasExact = singleMatch.matchingExpressions.some(
        (m) =>
          m.text === surface &&
          formatLanguageUse(m.language) === formatLanguageUse(lang) &&
          m.lifecycleStatus === 'active',
      );
      if (alreadyHasExact) {
        excludedItems.push({
          groupKey,
          displaySurface: surface,
          reasonKind: 'already-registered',
          message: `"${surface}" (${formatLanguageUse(lang)}) is already registered on concept ${singleMatch.preferredLabel} (${singleMatch.conceptId.slice(0, 8)}).`,
          matchingConcepts: [singleMatch],
        });
        return;
      }

      // Safe-case or new variant of single existing concept -> link as alternative expression instead of creating a duplicate concept
      const planKey = `link::${singleMatch.conceptId}::${formatLanguageUse(lang)}::${surface}`;
      if (seenKeysInPlan.has(planKey)) {
        return;
      }
      seenKeysInPlan.add(planKey);
      eligibleItems.push({
        groupKey,
        subgroupKey,
        displaySurface: surface,
        occurrenceCount,
        draft: {
          kind: 'addExpression',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface,
          targetConceptId: singleMatch.conceptId,
          language: lang,
          role: defaultLinkRole,
        },
        matchedConcepts: [singleMatch],
        explanation: `Auto-linked variant "${surface}" (${occurrenceCount} occ.) to existing concept "${singleMatch.preferredLabel}" (${singleMatch.conceptId.slice(0, 8)}) instead of creating a duplicate concept.`,
      });
      return;
    }

    if (createPreflight.blocking) {
      excludedItems.push({
        groupKey,
        displaySurface: surface,
        reasonKind: 'duplicate-conflict',
        message: createPreflight.message,
        matchingConcepts: createPreflight.matchingConcepts,
      });
      return;
    }

    const dupKey = computeConservativeDuplicateKey(surface, lang);
    const planKey =
      homonymReason && homonymReason.trim().length >= 3
        ? `create-homonym::${formatLanguageUse(lang)}::${surface}::${homonymReason.trim()}`
        : `create::${dupKey.kind}::${dupKey.canonicalKey}`;

    if (seenKeysInPlan.has(planKey)) {
      excludedItems.push({
        groupKey,
        displaySurface: surface,
        reasonKind: 'intra-batch-duplicate',
        message: `"${surface}" collides with another selected candidate under conservative case policy (${dupKey.canonicalKey}).`,
        matchingConcepts: createPreflight.matchingConcepts,
      });
      return;
    }
    seenKeysInPlan.add(planKey);

    const role =
      override.kind === 'create-concept' && override.role ? override.role : defaultCreateRole;
    eligibleItems.push({
      groupKey,
      subgroupKey,
      displaySurface: surface,
      occurrenceCount,
      draft: {
        kind: 'createConcept',
        occurrenceId: repOcc.id,
        start: repOcc.start,
        end: repOcc.end,
        surface,
        language: lang,
        role,
        ...(homonymReason && homonymReason.trim().length >= 3
          ? { homonymOverrideReason: homonymReason.trim() }
          : {}),
      },
      matchedConcepts: createPreflight.matchingConcepts,
      explanation:
        homonymReason && homonymReason.trim().length >= 3
          ? `Create distinct homonym concept "${surface}" (${occurrenceCount} occ., reason: "${homonymReason.trim()}").`
          : `Create new concept "${surface}" (${occurrenceCount} occ., ${formatLanguageUse(lang)} · ${role}).`,
    });
  };

  for (const group of selectedGroups) {
    const override = overridesByGroupKey[group.key] ?? { kind: 'auto' };
    if (override.kind === 'exclude') {
      excludedItems.push({
        groupKey: group.key,
        displaySurface: group.displaySurface,
        reasonKind: 'excluded-by-user',
        message: 'Explicitly excluded from bulk selection by researcher.',
        matchingConcepts: [],
      });
      continue;
    }

    if (override.kind === 'split-subgroups') {
      for (const sg of group.subgroups) {
        const repOcc = sg.occurrences[0];
        if (!repOcc) continue;
        const sgOverride: BulkGroupActionOverride =
          sg.conceptIds.length === 1
            ? { kind: 'link-existing', targetConceptId: sg.conceptIds[0] }
            : { kind: 'auto' };
        tryQueueSurface({
          groupKey: group.key,
          subgroupKey: sg.subgroupKey,
          surface: sg.surface,
          repOcc,
          occurrenceCount: sg.count,
          override: sgOverride,
        });
      }
      continue;
    }

    // Never silently collapse mixed-association or ambiguous multi-concept groups in auto mode
    if (
      override.kind === 'auto' &&
      (group.hasMixedAssociations ||
        group.occurrences.some((o) => o.state === 'ambiguous' && o.conceptIds.length > 1))
    ) {
      excludedItems.push({
        groupKey: group.key,
        displaySurface: group.displaySurface,
        reasonKind: 'mixed-group-requires-split-or-target',
        message: `Review group "${group.displaySurface}" has mixed concept associations or ambiguous occurrences (${group.subgroups.length} subgroups). Split subgroups or choose an explicit target concept before bulk commit.`,
        matchingConcepts: [],
      });
      continue;
    }

    const repOcc = group.occurrences[0];
    if (!repOcc) continue;
    const chosenSurface =
      (override.kind === 'create-concept' || override.kind === 'link-existing') && override.surface
        ? override.surface
        : group.displaySurface;

    tryQueueSurface({
      groupKey: group.key,
      subgroupKey: null,
      surface: chosenSurface,
      repOcc,
      occurrenceCount: group.occurrenceCount,
      override,
    });
  }

  // Partition eligibleItems into bounded atomic batches where each batch requires <= MAX_CURATION_CART_OPS operations
  const rawSlices: Array<{ items: BulkPlannedItem[]; opCount: number }> = [];
  let currentItems: BulkPlannedItem[] = [];
  let currentOpCount = includeRetainInFirstBatch ? 1 : 0;

  for (const item of eligibleItems) {
    const itemOps =
      item.draft.kind === 'createConcept' &&
      item.draft.homonymOverrideReason &&
      item.draft.homonymOverrideReason.trim().length >= 3
        ? 2
        : 1;
    if (currentItems.length > 0 && currentOpCount + itemOps > MAX_CURATION_CART_OPS) {
      rawSlices.push({ items: currentItems, opCount: currentOpCount });
      currentItems = [];
      currentOpCount = 0;
    }
    currentItems.push(item);
    currentOpCount += itemOps;
  }
  if (currentItems.length > 0) {
    rawSlices.push({ items: currentItems, opCount: currentOpCount });
  }

  const totalBatches = rawSlices.length;
  const batches: BulkCurationBatchSlice[] = rawSlices.map((slice, idx) => ({
    batchIndex: idx + 1,
    totalBatches,
    items: slice.items,
    operationCount: slice.opCount,
  }));

  const totalOperations = batches.reduce((sum, b) => sum + b.operationCount, 0);

  return {
    baseLibraryRevision: snapshot.libraryRevision,
    libraryGeneration: snapshot.libraryGeneration,
    eligibleItems,
    excludedItems,
    batches,
    totalOperations,
    requiresMultipleBatches: batches.length > 1,
  };
}

export interface ReconcileExtractionRunInput {
  readonly run: ExtractionRun;
  readonly nextSnapshot: LibrarySnapshot;
  readonly matcher: RegisteredMatcher;
  readonly limits?: ProcessingLimits;
  readonly wholeRunOccurrenceLimit?: number;
  readonly signal?: AbortSignal;
  readonly sessionResolvedMap?: ReadonlyMap<string, string>;
  readonly enableEnglishAdvisoryMorphology?: boolean;
}

/**
 * Reconciles an active session ExtractionRun against a newly committed LibrarySnapshot
 * after an own commit (`applied` / `replay`) on the same unchanged source text.
 *
 * - Preserves `run.id` so `retainedRunLink.forRunId` and staged cart association remain intact.
 * - Re-runs bounded registered matching against the authoritative active expression projection.
 * - Upgrades any previously unknown candidate span whose exact `[start, end)` now matches a registered
 *   expression to `known-form` or `ambiguous`, while keeping remaining unknown candidates intact.
 * - Advances `run.libraryRevision` to `nextSnapshot.libraryRevision` so sequential curation or
 *   `retain -> create` workflows proceed without stale lockout.
 */
export async function reconcileExtractionRunAfterOwnCommit(
  input: ReconcileExtractionRunInput,
): Promise<ExtractionRun> {
  const limits = parseProcessingLimits(input.limits ?? DEFAULT_PROCESSING_LIMITS);
  const isChunkedRun =
    input.run.text.length > limits.maxTextUtf16CodeUnits ||
    input.run.occurrences.length > limits.maxCandidateOccurrences;

  let occurrenceTracker: OccurrenceSpanTracker;
  if (isChunkedRun) {
    if (
      input.wholeRunOccurrenceLimit !== undefined &&
      (!Number.isSafeInteger(input.wholeRunOccurrenceLimit) ||
        input.wholeRunOccurrenceLimit < 1 ||
        input.wholeRunOccurrenceLimit > MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES)
    ) {
      throw new RangeError(
        `wholeRunOccurrenceLimit must be a safe integer between 1 and ${MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES}.`,
      );
    }
    const bounds = resolveChunkedDocumentCapacityBounds(limits);
    const effectiveLimit = Math.min(
      MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES,
      input.wholeRunOccurrenceLimit ??
        Math.max(bounds.maxWholeRunCandidateOccurrences, input.run.occurrences.length),
    );
    occurrenceTracker = new WholeRunOccurrenceLimitTracker(effectiveLimit);
  } else {
    occurrenceTracker = new OccurrenceLimitTracker(limits.maxCandidateOccurrences);
  }
  const activeExpressions = activeCanonicalExpressions(input.nextSnapshot);
  const activeExpressionById = new Map(activeExpressions.map((expr) => [expr.id, expr]));
  const activeConceptIds = new Set(activeExpressions.map((expr) => expr.conceptId));
  const advisoryMorphologyEnabled =
    input.enableEnglishAdvisoryMorphology ??
    input.run.algorithmVersion.includes(`+${ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION}`);

  const knownOccurrences =
    input.matcher instanceof RevisionCachedRegisteredMatcher
      ? await input.matcher.matchForRevision(
          input.nextSnapshot.libraryGeneration,
          input.nextSnapshot.libraryRevision,
          input.run.text,
          activeExpressions,
          {
            occurrenceTracker,
            signal: input.signal,
            parsedDocument: input.run.parsedDocument,
          },
        )
      : await input.matcher.match(input.run.text, activeExpressions, {
          occurrenceTracker,
          signal: input.signal,
          parsedDocument: input.run.parsedDocument,
        });

  const bySpan = new Map<string, Occurrence>();
  for (const occ of knownOccurrences) {
    const sessionResolved = input.sessionResolvedMap?.get(occ.id) ?? null;
    if (
      occ.state === 'ambiguous' &&
      sessionResolved &&
      occ.conceptIds.includes(sessionResolved)
    ) {
      bySpan.set(`${occ.start}:${occ.end}`, {
        ...occ,
        resolvedConceptId: sessionResolved,
      });
    } else {
      bySpan.set(`${occ.start}:${occ.end}`, occ);
    }
  }

  // Retain existing candidate spans that are still not matched by registered expressions
  for (const prevOcc of input.run.occurrences) {
    const key = `${prevOcc.start}:${prevOcc.end}`;
    if (!bySpan.has(key)) {
      occurrenceTracker.add(prevOcc.start, prevOcc.end);
      const occId = makeOccurrenceId(prevOcc.start, prevOcc.end);

      if (
        advisoryMorphologyEnabled &&
        (prevOcc.state === 'possible-new-form' || prevOcc.state === 'ambiguous')
      ) {
        const seenExprIds = new Set<string>();
        const filteredExpressionIds: string[] = [];
        const backedConceptIds = new Set<string>();
        for (const exprId of prevOcc.expressionIds) {
          const activeExpr = activeExpressionById.get(exprId);
          if (activeExpr && !seenExprIds.has(exprId)) {
            seenExprIds.add(exprId);
            filteredExpressionIds.push(exprId);
            backedConceptIds.add(activeExpr.conceptId);
          }
        }

        const seenConceptIds = new Set<string>();
        const filteredConceptIds: string[] = [];
        for (const conceptId of prevOcc.conceptIds) {
          if (
            activeConceptIds.has(conceptId) &&
            backedConceptIds.has(conceptId) &&
            !seenConceptIds.has(conceptId)
          ) {
            seenConceptIds.add(conceptId);
            filteredConceptIds.push(conceptId);
          }
        }

        if (filteredExpressionIds.length > 0 && filteredConceptIds.length > 0) {
          const isSingleConcept = filteredConceptIds.length === 1;
          const sessionResolved =
            input.sessionResolvedMap?.get(occId) ??
            input.sessionResolvedMap?.get(prevOcc.id) ??
            null;
          const resolvedConceptId = isSingleConcept
            ? filteredConceptIds[0]!
            : sessionResolved && filteredConceptIds.includes(sessionResolved)
              ? sessionResolved
              : prevOcc.resolvedConceptId && filteredConceptIds.includes(prevOcc.resolvedConceptId)
                ? prevOcc.resolvedConceptId
                : null;

          bySpan.set(key, {
            id: occId,
            start: prevOcc.start,
            end: prevOcc.end,
            surface: prevOcc.surface,
            expressionIds: filteredExpressionIds,
            conceptIds: filteredConceptIds,
            state: isSingleConcept ? 'possible-new-form' : 'ambiguous',
            resolvedConceptId,
          });
          continue;
        }
      }

      bySpan.set(key, {
        id: occId,
        start: prevOcc.start,
        end: prevOcc.end,
        surface: prevOcc.surface,
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      });
    }
  }

  const occurrences = Array.from(bySpan.values()).sort(compareOccurrences);

  return {
    ...input.run,
    libraryGeneration: input.nextSnapshot.libraryGeneration,
    libraryRevision: input.nextSnapshot.libraryRevision,
    occurrences,
  };
}

/**
 * Reconciles the session staged curation cart after an own commit (`applied` / `replay`):
 * - Removes any cart items that were included in the committed batch (`committedItemIds`).
 * - Also removes any cart item whose target expression is now already registered in `nextSnapshot`.
 * - Advances `baseLibraryRevision` to `nextSnapshot.libraryRevision`.
 */
export function reconcileCurationCartAfterOwnCommit(
  cart: CurationCartState,
  nextSnapshot: LibrarySnapshot,
  committedItemIds: readonly string[],
): CurationCartState {
  const committedSet = new Set(committedItemIds);
  const conceptIds = new Set(nextSnapshot.concepts.map((c) => c.id));

  const remaining = cart.items.filter((item) => {
    if (committedSet.has(item.itemId)) return false;
    if (item.kind === 'addExpression') {
      if (!conceptIds.has(item.targetConceptId)) return false;
      const alreadyOnConcept = nextSnapshot.expressions.some(
        (e) =>
          e.conceptId === item.targetConceptId &&
          e.text === item.surface &&
          formatLanguageUse(e.language) === formatLanguageUse(item.language),
      );
      if (alreadyOnConcept) return false;
    }
    return true;
  });

  return {
    ...cart,
    baseLibraryRevision: nextSnapshot.libraryRevision,
    items: remaining,
  };
}
