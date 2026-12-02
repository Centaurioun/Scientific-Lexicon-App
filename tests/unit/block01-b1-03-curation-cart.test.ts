import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import {
  addCartItem,
  buildCurationCartProposalPayload,
  createEmptyCurationCart,
  MAX_CURATION_CART_OPS,
  reconcileCurationCartAfterOwnCommit,
  reconcileExtractionRunAfterOwnCommit,
  removeCartItem,
  updateCartItem,
} from '@/application/curation-cart';
import {
  applyChange,
  approveChange,
  listLibrary,
  proposeChange,
} from '@/application/library';
import {
  evaluateChangeOnSnapshot,
  type Approval,
  type ApplyResult,
  type ProposedChange,
} from '@/domain/changes';
import { makeOccurrenceId, type ExtractionRun } from '@/domain/extraction';
import type { LibraryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

class InMemoryTestRepo implements LibraryRepository {
  private current: LibrarySnapshot = createEmptySnapshot();

  async snapshot(): Promise<LibrarySnapshot> {
    return this.current;
  }

  async apply(proposal: ProposedChange, approval: Approval): Promise<ApplyResult> {
    const decision = evaluateChangeOnSnapshot(this.current, proposal.payload, approval);
    if (decision.kind === 'apply') {
      this.current = decision.nextSnapshot;
      return { status: 'applied', revision: decision.nextRevision, generation: decision.generation };
    }
    if (decision.kind === 'replay') {
      return { status: 'replay', revision: decision.revision, generation: this.current.libraryGeneration };
    }
    return decision.result;
  }
}

function createSyntheticRun(libraryRevision = 0): ExtractionRun {
  const text =
    'Periodontal ligament stem cells (PDLSC) express TNF-α and alveolar bone markers. Periodontal ligament stem cells regenerate tissue.';
  return {
    id: 'run-synth-b1-03',
    text,
    algorithmVersion: 's2-grammar-2+unicode-boundary-v1',
    libraryRevision,
    tokens: [],
    occurrences: [
      {
        id: makeOccurrenceId(0, 31),
        start: 0,
        end: 31,
        surface: 'Periodontal ligament stem cells',
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      },
      {
        id: makeOccurrenceId(33, 38),
        start: 33,
        end: 38,
        surface: 'PDLSC',
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      },
      {
        id: makeOccurrenceId(48, 53),
        start: 48,
        end: 53,
        surface: 'TNF-α',
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      },
      {
        id: makeOccurrenceId(58, 71),
        start: 58,
        end: 71,
        surface: 'alveolar bone',
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      },
      {
        id: makeOccurrenceId(81, 112),
        start: 81,
        end: 112,
        surface: 'Periodontal ligament stem cells',
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate',
        resolvedConceptId: null,
      },
    ],
  };
}

describe('B1-03: Staged Curation Cart and Extraction Post-Commit Working-View Lifecycle (P0)', () => {
  it('does not rematch archived expressions or expressions under inactive concepts after an own commit', async () => {
    const text = 'retired-form inactive-parent-form merged-form';
    const surfaces = ['retired-form', 'inactive-parent-form', 'merged-form'];
    const occurrences = surfaces.map((surface) => {
      const start = text.indexOf(surface);
      const end = start + surface.length;
      return {
        id: makeOccurrenceId(start, end),
        start,
        end,
        surface,
        expressionIds: [],
        conceptIds: [],
        state: 'new-candidate' as const,
        resolvedConceptId: null,
      };
    });
    const run: ExtractionRun = {
      id: 'run-inactive-reconciliation',
      text,
      algorithmVersion: 'test-v1',
      libraryRevision: 0,
      occurrences,
    };
    const nextSnapshot = createEmptySnapshot('generation-after-commit');
    nextSnapshot.libraryRevision = 1;
    nextSnapshot.concepts = [
      conceptFixture('c-active', { createdAt: '2026-12-01T00:00:00.000Z' }),
      conceptFixture('c-archived', {
        lifecycleStatus: 'archived',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      conceptFixture('c-merged', {
        lifecycleStatus: 'merged',
        mergedIntoConceptId: 'c-active',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ];
    nextSnapshot.expressions = [
      expressionFixture('e-retired', 'c-active', 'retired-form', {
        lifecycleStatus: 'archived',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      expressionFixture('e-inactive-parent', 'c-archived', 'inactive-parent-form', {
        lifecycleStatus: 'archived',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      expressionFixture('e-merged', 'c-merged', 'merged-form', {
        lifecycleStatus: 'archived',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ];

    const reconciled = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher: new RevisionCachedRegisteredMatcher(),
    });

    expect(reconciled.occurrences.map((occurrence) => occurrence.state)).toEqual([
      'new-candidate',
      'new-candidate',
      'new-candidate',
    ]);
    expect(reconciled.occurrences.every((occurrence) => occurrence.expressionIds.length === 0)).toBe(true);
  });

  it('stages multiple createConcept and addExpression items with optional retainDocument first, attaches retained provenance to all items, and commits atomically via canonical gateway', async () => {
    const repo = new InMemoryTestRepo();
    const matcher = new RevisionCachedRegisteredMatcher();
    const initialSnapshot = await listLibrary(repo);
    const run = createSyntheticRun(initialSnapshot.libraryRevision);

    // First create one seed concept so we can also test multiple addExpression ops to the same concept
    const seedPayload = {
      schemaVersion: 2 as const,
      libraryGeneration: initialSnapshot.libraryGeneration,
      batchId: 'seed-batch-1',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept' as const,
          opId: 'seed-op-1',
          concept: conceptFixture('c-pdlsc', { createdAt: '2026-12-01T00:00:00.000Z' }),
          firstExpression: expressionFixture('e-pdlsc-pref', 'c-pdlsc', 'periodontal ligament stem cell', { createdAt: '2026-12-01T00:00:00.000Z' }),
          provenance: provenanceFixture('p-pdlsc-pref', 'e-pdlsc-pref', { kind: 'manual', createdAt: '2026-12-01T00:00:00.000Z' }),
        },
      ],
    };
    const seedProp = await proposeChange(initialSnapshot, seedPayload);
    await applyChange(repo, seedProp, approveChange(seedProp));

    const snapRev1 = await listLibrary(repo);
    expect(snapRev1.libraryRevision).toBe(1);

    // Reconcile working run from Rev 0 -> Rev 1 after own commit
    const reconciledRunRev1 = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot: snapRev1,
      matcher,
    });
    expect(reconciledRunRev1.id).toBe(run.id);
    expect(reconciledRunRev1.libraryRevision).toBe(1);

    // Build a staged curation cart at Rev 1 with:
    // - 2 createConcept items (TNF-α, alveolar bone)
    // - 2 addExpression items targeting the SAME existing concept 'c-pdlsc' (Periodontal ligament stem cells, PDLSC)
    // - optional retainDocument enabled
    let cart = await createEmptyCurationCart(reconciledRunRev1);
    cart = addCartItem(cart, {
      kind: 'createConcept',
      occurrenceId: reconciledRunRev1.occurrences[2].id,
      start: 48,
      end: 53,
      surface: 'TNF-α',
      language: { kind: 'shared' },
      role: 'preferred',
    });
    cart = addCartItem(cart, {
      kind: 'createConcept',
      occurrenceId: reconciledRunRev1.occurrences[3].id,
      start: 58,
      end: 71,
      surface: 'alveolar bone',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
    });
    cart = addCartItem(cart, {
      kind: 'addExpression',
      occurrenceId: reconciledRunRev1.occurrences[0].id,
      start: 0,
      end: 31,
      surface: 'Periodontal ligament stem cells',
      targetConceptId: 'c-pdlsc',
      language: { kind: 'language', tag: 'en' },
      role: 'alternative',
    });
    cart = addCartItem(cart, {
      kind: 'addExpression',
      occurrenceId: reconciledRunRev1.occurrences[1].id,
      start: 33,
      end: 38,
      surface: 'PDLSC',
      targetConceptId: 'c-pdlsc',
      language: { kind: 'language', tag: 'en' },
      role: 'acronym',
    });

    expect(cart.items).toHaveLength(4);

    // Verify editing and removing items works cleanly
    const pdlscItem = cart.items[3];
    cart = updateCartItem(cart, pdlscItem.itemId, { role: 'abbreviation' });
    expect(cart.items[3].role).toBe('abbreviation');

    const { payload, retainMeta } = buildCurationCartProposalPayload({
      cart,
      run: reconciledRunRev1,
      snapshot: snapRev1,
      existingRetainedRunLink: null,
      includeRetainDocument: true,
      retentionTitle: 'Synthetic B1-03 Retained Source',
      retentionConsent: true,
      nowIso: '2026-12-01T01:00:00.000Z',
    });

    // 1 retainDocument + 4 item ops = 5 ops in one atomic batch
    expect(payload.ops).toHaveLength(5);
    expect(payload.ops[0].kind).toBe('retainDocument');
    expect(retainMeta).not.toBeNull();

    // Sequential expectedConceptRevision for the 2 addExpression ops targeting c-pdlsc (0, then 1)
    const addExprOps = payload.ops.filter((op) => op.kind === 'addExpression');
    expect(addExprOps).toHaveLength(2);
    expect(addExprOps[0].expectedConceptRevision).toBe(0);
    expect(addExprOps[1].expectedConceptRevision).toBe(1);

    // All 4 concept/expression ops carry provenance source links pointing to the retained document/run in the same batch
    for (const op of payload.ops.slice(1)) {
      if (op.kind === 'createConcept' || op.kind === 'addExpression') {
        expect(op.provenance.source).toEqual({
          documentId: retainMeta!.documentId,
          runId: retainMeta!.runId,
          start: expect.any(Number),
          end: expect.any(Number),
        });
      }
    }

    // Propose and apply through the canonical gateway
    const proposal = await proposeChange(snapRev1, payload);
    const applyRes = await applyChange(repo, proposal, approveChange(proposal));
    expect(applyRes.status).toBe('applied');

    const snapRev2 = await listLibrary(repo);
    expect(snapRev2.libraryRevision).toBe(2);
    expect(snapRev2.documents).toHaveLength(1);
    expect(snapRev2.concepts).toHaveLength(3);

    // Reconcile working extraction run after own commit -> occurrences are now known-form at Rev 2!
    const reconciledRunRev2 = await reconcileExtractionRunAfterOwnCommit({
      run: reconciledRunRev1,
      nextSnapshot: snapRev2,
      matcher,
    });
    expect(reconciledRunRev2.libraryRevision).toBe(2);
    const knownSurfaces = reconciledRunRev2.occurrences
      .filter((o) => o.state === 'known-form')
      .map((o) => o.surface);
    expect(knownSurfaces).toContain('TNF-α');
    expect(knownSurfaces).toContain('alveolar bone');
    expect(knownSurfaces).toContain('Periodontal ligament stem cells');
    expect(knownSurfaces).toContain('PDLSC');

    // Reconcile cart after commit -> committed items are removed, cart is at Rev 2
    const reconciledCart = reconcileCurationCartAfterOwnCommit(
      cart,
      snapRev2,
      cart.items.map((i) => i.itemId),
    );
    expect(reconciledCart.baseLibraryRevision).toBe(2);
    expect(reconciledCart.items).toHaveLength(0);
  });

  it('supports sequential retain -> create without stale lockout while preserving remaining uncommitted cart items', async () => {
    const repo = new InMemoryTestRepo();
    const matcher = new RevisionCachedRegisteredMatcher();
    const snap0 = await listLibrary(repo);
    const run0 = createSyntheticRun(snap0.libraryRevision);

    // Stage 2 items in cart before retaining source
    let cart = await createEmptyCurationCart(run0);
    cart = addCartItem(cart, {
      kind: 'createConcept',
      occurrenceId: run0.occurrences[2].id,
      start: 48,
      end: 53,
      surface: 'TNF-α',
      language: { kind: 'shared' },
      role: 'preferred',
    });
    cart = addCartItem(cart, {
      kind: 'createConcept',
      occurrenceId: run0.occurrences[3].id,
      start: 58,
      end: 71,
      surface: 'alveolar bone',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
    });

    // Step 1: Retain source locally as its own commit (Rev 0 -> Rev 1)
    const retainPayload = {
      schemaVersion: 2 as const,
      libraryGeneration: snap0.libraryGeneration,
      batchId: 'retain-batch-1',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'retainDocument' as const,
          opId: 'retain-op-1',
          document: {
            id: 'doc-1',
            title: 'Sequential Retain Doc',
            text: run0.text,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          run: {
            id: 'ret-run-1',
            documentId: 'doc-1',
            algorithmVersion: run0.algorithmVersion,
            libraryRevision: 0,
            createdAt: '2026-12-01T00:00:00.000Z',
            occurrences: run0.occurrences,
          },
        },
      ],
    };
    const retainProp = await proposeChange(snap0, retainPayload);
    const retainRes = await applyChange(repo, retainProp, approveChange(retainProp));
    expect(retainRes.status).toBe('applied');

    const snap1 = await listLibrary(repo);
    const run1 = await reconcileExtractionRunAfterOwnCommit({
      run: run0,
      nextSnapshot: snap1,
      matcher,
    });
    expect(run1.libraryRevision).toBe(1);
    expect(run1.id).toBe(run0.id);

    // Remaining cart items survive own retain commit and advance to baseLibraryRevision 1
    cart = reconcileCurationCartAfterOwnCommit(cart, snap1, []);
    expect(cart.baseLibraryRevision).toBe(1);
    expect(cart.items).toHaveLength(2);

    // Step 2: Commit the cart items at Rev 1 using the active retainedRunLink
    const { payload } = buildCurationCartProposalPayload({
      cart,
      run: run1,
      snapshot: snap1,
      existingRetainedRunLink: {
        documentId: 'doc-1',
        runId: 'ret-run-1',
        forRunId: run1.id,
      },
      includeRetainDocument: false,
      retentionTitle: '',
      retentionConsent: false,
    });
    const cartProp = await proposeChange(snap1, payload);
    const cartRes = await applyChange(repo, cartProp, approveChange(cartProp));
    expect(cartRes.status).toBe('applied');

    const snap2 = await listLibrary(repo);
    expect(snap2.libraryRevision).toBe(2);
    expect(snap2.provenance.every((p) => p.source?.documentId === 'doc-1')).toBe(true);

    // Verify removeCartItem works
    let cartWithOne = await createEmptyCurationCart(run1);
    cartWithOne = addCartItem(cartWithOne, {
      kind: 'createConcept',
      occurrenceId: run1.occurrences[1].id,
      start: 33,
      end: 38,
      surface: 'PDLSC',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
    });
    expect(cartWithOne.items).toHaveLength(1);
    cartWithOne = removeCartItem(cartWithOne, cartWithOne.items[0].itemId);
    expect(cartWithOne.items).toHaveLength(0);
  });

  it('enforces the 250-op batch cap and rejects duplicate cart items', async () => {
    const run = createSyntheticRun(0);
    let cart = await createEmptyCurationCart(run);

    cart = addCartItem(cart, {
      kind: 'createConcept',
      occurrenceId: run.occurrences[2].id,
      start: 48,
      end: 53,
      surface: 'TNF-α',
      language: { kind: 'shared' },
      role: 'preferred',
    });

    // Adding exact duplicate surface + kind + language is rejected
    expect(() =>
      addCartItem(cart, {
        kind: 'createConcept',
        occurrenceId: run.occurrences[2].id,
        start: 48,
        end: 53,
        surface: 'TNF-α',
        language: { kind: 'shared' },
        role: 'preferred',
      }),
    ).toThrow(/already staged/i);

    // Filling up to MAX_CURATION_CART_OPS succeeds, and the 251st item fails closed
    for (let i = 1; i < MAX_CURATION_CART_OPS; i += 1) {
      cart = addCartItem(cart, {
        kind: 'createConcept',
        occurrenceId: `occ-${i}`,
        start: 0,
        end: 5,
        surface: `SyntheticTerm-${i}`,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
      });
    }
    expect(cart.items).toHaveLength(MAX_CURATION_CART_OPS);

    expect(() =>
      addCartItem(cart, {
        kind: 'createConcept',
        occurrenceId: 'occ-over',
        start: 0,
        end: 5,
        surface: 'SyntheticTerm-Overflow',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
      }),
    ).toThrow(/exceeds the 250-operation batch limit/i);
  });
});
