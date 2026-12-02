import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import {
  digest,
  type ChangeOp,
  type ChangePayload,
} from '@/domain/changes';
import {
  compareOccurrences,
  makeOccurrenceId,
  type ExtractionRun,
  type RegisteredMatcher,
} from '@/domain/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  OccurrenceLimitTracker,
  parseProcessingLimits,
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
}

function makeCartItemDuplicateKey(draft: CurationCartItemDraft | CurationCartItem): string {
  const langKey = formatLanguageUse(draft.language);
  if (draft.kind === 'createConcept') {
    return `createConcept::${langKey}::${draft.surface}`;
  }
  return `addExpression::${draft.targetConceptId}::${langKey}::${draft.surface}`;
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
  const maxItems = includeRetainDocumentReserved
    ? MAX_CURATION_CART_OPS - 1
    : MAX_CURATION_CART_OPS;
  if (cart.items.length >= maxItems) {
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
  if (draft.kind === 'addExpression' && (!draft.targetConceptId || draft.targetConceptId.trim().length === 0)) {
    throw new RangeError('Target concept ID is required when staging a linked form.');
  }

  const dupKey = makeCartItemDuplicateKey(draft);
  const existing = cart.items.find((item) => makeCartItemDuplicateKey(item) === dupKey);
  if (existing) {
    throw new Error(
      `Candidate "${draft.surface}" (${formatLanguageUse(draft.language)}) is already staged in the curation cart with the same action.`,
    );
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
      return {
        ...item,
        language: patch.language ?? item.language,
        role: patch.role ?? item.role,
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

  const totalOps = cart.items.length + (input.includeRetainDocument ? 1 : 0);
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
    } else {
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

export interface ReconcileExtractionRunInput {
  readonly run: ExtractionRun;
  readonly nextSnapshot: LibrarySnapshot;
  readonly matcher: RegisteredMatcher;
  readonly limits?: ProcessingLimits;
  readonly signal?: AbortSignal;
  readonly sessionResolvedMap?: ReadonlyMap<string, string>;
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
  const occurrenceTracker = new OccurrenceLimitTracker(limits.maxCandidateOccurrences);
  const activeExpressions = activeCanonicalExpressions(input.nextSnapshot);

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
      bySpan.set(key, {
        id: makeOccurrenceId(prevOcc.start, prevOcc.end),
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
