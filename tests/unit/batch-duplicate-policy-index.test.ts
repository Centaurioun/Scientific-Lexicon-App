import { describe, expect, it } from 'vitest';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import {
  areLanguagesDuplicateCompatible,
  computeConservativeDuplicateKey,
  createHomonymOverrideDecisionOp,
  HOMONYM_OVERRIDE_DOMAIN_SCOPE,
  HOMONYM_OVERRIDE_POLICY_VERSION,
  verifyBatchDuplicatePolicy,
  type BatchDuplicateVerificationOptions,
} from '@/domain/duplicate-policy';
import {
  createEmptySnapshot,
  formatLanguageUse,
  type Concept,
  type ConceptLifecycleStatus,
  type CurationDecision,
  type Expression,
  type ExpressionLifecycleStatus,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-24T12:00:00.000Z';

function makeSnapshot(concepts: Concept[], expressions: Expression[]): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    libraryRevision: 10,
    concepts,
    expressions,
    provenance: [],
  };
}

function makePayload(snapshot: LibrarySnapshot, ops: ChangeOp[], batchId = 'batch-1'): ChangePayload {
  return {
    schemaVersion: 2,
    libraryGeneration: snapshot.libraryGeneration,
    batchId,
    baseLibraryRevision: snapshot.libraryRevision,
    ops,
  };
}

function createConceptOp(
  opId: string,
  conceptId: string,
  exprId: string,
  text: string,
  language: LanguageUse = { kind: 'language', tag: 'en' },
  opts?: {
    conceptLifecycleStatus?: ConceptLifecycleStatus;
    exprLifecycleStatus?: ExpressionLifecycleStatus;
  },
): Extract<ChangeOp, { readonly kind: 'createConcept' }> {
  return {
    kind: 'createConcept',
    opId,
    concept: conceptFixture(conceptId, {
      lifecycleStatus: opts?.conceptLifecycleStatus ?? 'active',
      createdAt: TS,
    }),
    firstExpression: expressionFixture(exprId, conceptId, text, {
      language,
      lifecycleStatus: opts?.exprLifecycleStatus ?? 'active',
      createdAt: TS,
    }),
    provenance: provenanceFixture(`p-${exprId}`, exprId, { createdAt: TS }),
  };
}

function addExpressionOp(
  opId: string,
  conceptId: string,
  exprId: string,
  text: string,
  language: LanguageUse = { kind: 'language', tag: 'en' },
  lifecycleStatus: ExpressionLifecycleStatus = 'active',
): Extract<ChangeOp, { readonly kind: 'addExpression' }> {
  return {
    kind: 'addExpression',
    opId,
    expectedConceptRevision: 0,
    expression: expressionFixture(exprId, conceptId, text, {
      language,
      lifecycleStatus,
      createdAt: TS,
    }),
    provenance: provenanceFixture(`p-${exprId}`, exprId, { createdAt: TS }),
  };
}

/**
 * Reference linear implementation mirroring the pre-index verifyBatchDuplicatePolicy logic
 * for equivalence verification.
 */
function verifyBatchDuplicatePolicyLinearReference(
  snapshot: LibrarySnapshot,
  payload: ChangePayload,
  options: BatchDuplicateVerificationOptions = {},
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const overrides = new Map<string, CurationDecision>();
  for (const op of payload.ops) {
    if (
      op.kind === 'recordCurationDecision' &&
      op.decision.policyVersion === HOMONYM_OVERRIDE_POLICY_VERSION
    ) {
      if (
        op.decision.domainScope !== HOMONYM_OVERRIDE_DOMAIN_SCOPE ||
        op.decision.action !== 'accept' ||
        !op.decision.conceptId ||
        op.decision.reason.trim().length < 3
      ) {
        return { ok: false, reason: 'invalid-override' };
      }
      overrides.set(op.decision.conceptId, op.decision);
    }
  }

  const conceptStatus = new Map<string, ConceptLifecycleStatus>(
    snapshot.concepts.map((c) => [c.id, c.lifecycleStatus]),
  );
  const exprs = new Map<
    string,
    {
      id: string;
      conceptId: string;
      text: string;
      language: LanguageUse;
      lifecycleStatus: ExpressionLifecycleStatus;
    }
  >(
    snapshot.expressions.map((e) => [
      e.id,
      {
        id: e.id,
        conceptId: e.conceptId,
        text: e.text,
        language: e.language,
        lifecycleStatus: e.lifecycleStatus,
      },
    ]),
  );

  const createdInBatch: Array<{
    conceptId: string;
    text: string;
    language: LanguageUse;
    canonicalKey: string;
    keyKind: 'exact' | 'en-case-fold' | 'tr-case-fold';
  }> = [];

  const hasCollision = (text: string, language: LanguageUse, excludeConceptId?: string) => {
    const trimmed = text.trim();
    const keyInfo = computeConservativeDuplicateKey(trimmed, language);
    for (const entry of exprs.values()) {
      if (excludeConceptId && entry.conceptId === excludeConceptId) continue;
      if (entry.lifecycleStatus !== 'active') continue;
      if (conceptStatus.get(entry.conceptId) !== 'active') continue;
      if (!areLanguagesDuplicateCompatible(language, entry.language)) continue;
      if (entry.text === trimmed) return entry;
      if (keyInfo.kind !== 'exact') {
        const entryKey = computeConservativeDuplicateKey(entry.text, entry.language);
        if (entryKey.kind === keyInfo.kind && entryKey.canonicalKey === keyInfo.canonicalKey) {
          return entry;
        }
      }
    }
    return null;
  };

  const hasSameConcept = (
    conceptId: string,
    text: string,
    language: LanguageUse,
    excludeId?: string,
  ) => {
    const trimmed = text.trim();
    const lang = formatLanguageUse(language);
    for (const entry of exprs.values()) {
      if (entry.conceptId !== conceptId) continue;
      if (excludeId && entry.id === excludeId) continue;
      if (entry.lifecycleStatus !== 'active') continue;
      if (entry.text === trimmed && formatLanguageUse(entry.language) === lang) return entry;
    }
    return null;
  };

  for (const op of payload.ops) {
    if (op.kind === 'createConcept') {
      const expr = op.firstExpression;
      const trimmed = expr.text.trim();
      const keyInfo = computeConservativeDuplicateKey(trimmed, expr.language);
      const override = overrides.get(op.concept.id);
      if (override && override.observedSurface.trim() !== trimmed) {
        return { ok: false, reason: 'override-surface-mismatch' };
      }
      const intra = createdInBatch.find((prev) => {
        if (!areLanguagesDuplicateCompatible(expr.language, prev.language)) return false;
        if (prev.text === trimmed) return true;
        if (keyInfo.kind !== 'exact' && prev.keyKind === keyInfo.kind) {
          return prev.canonicalKey === keyInfo.canonicalKey;
        }
        return false;
      });
      if (intra && !override) return { ok: false, reason: 'intra-batch' };
      if (options.enforceCrossConceptCreateCollision) {
        const existing = hasCollision(trimmed, expr.language, op.concept.id);
        if (existing && !override) return { ok: false, reason: 'strict-existing' };
      }
      conceptStatus.set(op.concept.id, op.concept.lifecycleStatus);
      exprs.set(expr.id, {
        id: expr.id,
        conceptId: op.concept.id,
        text: trimmed,
        language: expr.language,
        lifecycleStatus: expr.lifecycleStatus,
      });
      createdInBatch.push({
        conceptId: op.concept.id,
        text: trimmed,
        language: expr.language,
        canonicalKey: keyInfo.canonicalKey,
        keyKind: keyInfo.kind,
      });
    } else if (op.kind === 'addExpression') {
      const expr = op.expression;
      if (hasSameConcept(expr.conceptId, expr.text, expr.language, expr.id)) {
        return { ok: false, reason: 'same-concept-add' };
      }
      exprs.set(expr.id, {
        id: expr.id,
        conceptId: expr.conceptId,
        text: expr.text.trim(),
        language: expr.language,
        lifecycleStatus: expr.lifecycleStatus,
      });
    } else if (op.kind === 'editExpression') {
      const existing = exprs.get(op.id);
      if (existing) {
        if (hasSameConcept(existing.conceptId, op.text, op.language, op.id)) {
          return { ok: false, reason: 'same-concept-edit' };
        }
        exprs.set(op.id, { ...existing, text: op.text.trim(), language: op.language });
      }
    } else if (op.kind === 'moveExpression') {
      const existing = exprs.get(op.expressionId);
      if (existing) {
        if (hasSameConcept(op.toConceptId, existing.text, existing.language, existing.id)) {
          return { ok: false, reason: 'same-concept-move' };
        }
        exprs.set(op.expressionId, { ...existing, conceptId: op.toConceptId });
      }
    } else if (op.kind === 'setExpressionLifecycle') {
      const existing = exprs.get(op.id);
      if (existing) {
        if (
          op.lifecycleStatus === 'active' &&
          hasSameConcept(existing.conceptId, existing.text, existing.language, existing.id)
        ) {
          return { ok: false, reason: 'same-concept-reactivate' };
        }
        exprs.set(op.id, { ...existing, lifecycleStatus: op.lifecycleStatus });
      }
    } else if (op.kind === 'setConceptLifecycle') {
      conceptStatus.set(op.id, op.lifecycleStatus);
    }
  }

  for (const [cid] of overrides) {
    if (!createdInBatch.some((c) => c.conceptId === cid)) {
      return { ok: false, reason: 'orphan-override' };
    }
  }

  return { ok: true };
}

describe('verifyBatchDuplicatePolicy indexed implementation', () => {
  it('detects same-concept exact active duplicates across add, edit, move, and lifecycle reactivation', () => {
    const c1 = conceptFixture('c-1', { createdAt: TS });
    const c2 = conceptFixture('c-2', { createdAt: TS });
    const e1 = expressionFixture('e-1', 'c-1', 'Periodontitis', { createdAt: TS });
    const e2 = expressionFixture('e-2', 'c-1', 'Gingivitis', { createdAt: TS });
    const e3 = expressionFixture('e-3', 'c-2', 'Periodontitis', { createdAt: TS });
    const e4 = expressionFixture('e-4', 'c-1', 'Periodontitis', {
      lifecycleStatus: 'archived',
      createdAt: TS,
    });
    const snapshot = makeSnapshot([c1, c2], [e1, e2, e3, e4]);

    // addExpression duplicate rejected
    const addDup = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [addExpressionOp('op-1', 'c-1', 'e-new', 'Periodontitis')]),
    );
    expect(addDup.ok).toBe(false);

    // addExpression with different exact language tag (en-GB vs en) is allowed
    const addDiffLang = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        addExpressionOp('op-1', 'c-1', 'e-new', 'Periodontitis', {
          kind: 'language',
          tag: 'en-GB',
        }),
      ]),
    );
    expect(addDiffLang).toEqual({ ok: true });

    // editExpression colliding with another active expression on same concept rejected
    const editDup = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        {
          kind: 'editExpression',
          opId: 'op-1',
          id: 'e-2',
          expectedRevision: 0,
          text: 'Periodontitis',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
        },
      ]),
    );
    expect(editDup.ok).toBe(false);

    // editExpression keeping its own surface (excludeExpressionId) is allowed
    const editSelf = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        {
          kind: 'editExpression',
          opId: 'op-1',
          id: 'e-1',
          expectedRevision: 0,
          text: '  Periodontitis  ',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
        },
      ]),
    );
    expect(editSelf).toEqual({ ok: true });

    // moveExpression to concept with identical active expression rejected
    const moveDup = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        {
          kind: 'moveExpression',
          opId: 'op-1',
          expressionId: 'e-3',
          fromConceptId: 'c-2',
          toConceptId: 'c-1',
          expectedExpressionRevision: 0,
          expectedFromConceptRevision: 0,
          expectedToConceptRevision: 0,
          acknowledgeProtectedImpact: false,
        },
      ]),
    );
    expect(moveDup.ok).toBe(false);

    // setExpressionLifecycle reactivation rejected when identical active expression exists
    const reactivateDup = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        {
          kind: 'setExpressionLifecycle',
          opId: 'op-1',
          id: 'e-4',
          expectedRevision: 0,
          expectedConceptRevision: 0,
          lifecycleStatus: 'active',
          acknowledgeProtectedImpact: false,
        },
      ]),
    );
    expect(reactivateDup.ok).toBe(false);
  });

  it('handles multi-entry buckets when filtering excludeExpressionId and excludeConceptId', () => {
    const c1 = conceptFixture('c-1', { createdAt: TS });
    const e1 = expressionFixture('e-1', 'c-1', 'Alveolar bone', { createdAt: TS });
    const e2 = expressionFixture('e-2', 'c-1', 'Alveolar bone', { createdAt: TS });
    const snapshot = makeSnapshot([c1], [e1, e2]);

    // Editing e-1 to keep 'Alveolar bone' must still see e-2 in the same bucket
    const res = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        {
          kind: 'editExpression',
          opId: 'op-1',
          id: 'e-1',
          expectedRevision: 0,
          text: 'Alveolar bone',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
        },
      ]),
    );
    expect(res.ok).toBe(false);
  });

  it('enforces strict cross-concept collisions with wildcard languages, Turkish/English case folding, and protected symbols', () => {
    const cEn = conceptFixture('c-en', { createdAt: TS });
    const cTr = conceptFixture('c-tr', { createdAt: TS });
    const cShared = conceptFixture('c-shared', { createdAt: TS });
    const cUndet = conceptFixture('c-undet', { createdAt: TS });
    const cSym = conceptFixture('c-sym', { createdAt: TS });

    const snapshot = makeSnapshot(
      [cEn, cTr, cShared, cUndet, cSym],
      [
        expressionFixture('e-en', 'c-en', 'Periodontitis', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
        }),
        expressionFixture('e-tr-1', 'c-tr', 'İltihap', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture('e-tr-2', 'c-tr', 'Işık', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture('e-shared', 'c-shared', 'Collagen', {
          language: { kind: 'shared' },
          createdAt: TS,
        }),
        expressionFixture('e-undet', 'c-undet', 'Biofilm', {
          language: { kind: 'undetermined' },
          createdAt: TS,
        }),
        expressionFixture('e-p53', 'c-sym', 'p53', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
      ],
    );

    // Default mode allows cross-concept creation
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [createConceptOp('op-1', 'c-new', 'e-new', 'periodontitis')]),
        { enforceCrossConceptCreateCollision: false },
      ),
    ).toEqual({ ok: true });

    // Strict mode: en-GB collides with en-US safe-case variant
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'periodontitis', {
            kind: 'language',
            tag: 'en-GB',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    // Strict mode: Turkish İ -> i case fold collides, but I -> ı does NOT collide with i
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'iltihap', {
            kind: 'language',
            tag: 'tr',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'ışık', {
            kind: 'language',
            tag: 'tr',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'işık', {
            kind: 'language',
            tag: 'tr',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ),
    ).toEqual({ ok: true });

    // Strict mode: wildcard indexed expression ('shared' / 'undetermined') matches specific query
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'collagen', {
            kind: 'language',
            tag: 'en',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'Biofilm', {
            kind: 'language',
            tag: 'tr',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    // Strict mode: wildcard query ('shared' / 'undetermined') matches specific indexed expression
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'periodontitis', { kind: 'shared' }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'İltihap', { kind: 'undetermined' }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);

    // Protected scientific symbols: p53 vs P53 do NOT collide
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'P53', {
            kind: 'language',
            tag: 'en',
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ),
    ).toEqual({ ok: true });

    // Valid homonym override permits strict collision
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          createConceptOp('op-1', 'c-new', 'e-new', 'periodontitis', {
            kind: 'language',
            tag: 'en',
          }),
          createHomonymOverrideDecisionOp({
            opId: 'op-2',
            decisionId: 'dec-1',
            conceptId: 'c-new',
            observedSurface: 'periodontitis',
            language: { kind: 'language', tag: 'en' },
            reason: 'Distinct anatomical sense reviewed',
            nowIso: TS,
          }),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ),
    ).toEqual({ ok: true });
  });

  it('keeps indexes synchronized across sequential edit, move, expression lifecycle, and concept lifecycle transitions', () => {
    const c1 = conceptFixture('c-1', { createdAt: TS });
    const c2 = conceptFixture('c-2', { createdAt: TS });
    const cArchived = conceptFixture('c-archived', { lifecycleStatus: 'archived', createdAt: TS });
    const e1 = expressionFixture('e-1', 'c-1', 'Cytokine', { createdAt: TS });
    const eArchivedConcept = expressionFixture('e-arch', 'c-archived', 'Interleukin', {
      createdAt: TS,
    });
    const snapshot = makeSnapshot([c1, c2, cArchived], [e1, eArchivedConcept]);

    // 1. Archive e-1 then add identical 'Cytokine' on c-1 -> succeeds
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'setExpressionLifecycle',
            opId: 'op-1',
            id: 'e-1',
            expectedRevision: 0,
            expectedConceptRevision: 0,
            lifecycleStatus: 'archived',
            acknowledgeProtectedImpact: false,
          },
          addExpressionOp('op-2', 'c-1', 'e-new', 'Cytokine'),
        ]),
      ),
    ).toEqual({ ok: true });

    // 2. Edit e-1 from 'Cytokine' to 'Chemokine' -> frees 'Cytokine' for c-1 AND for strict createConcept
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'editExpression',
            opId: 'op-1',
            id: 'e-1',
            expectedRevision: 0,
            text: 'Chemokine',
            language: { kind: 'language', tag: 'en' },
            role: 'preferred',
          },
          addExpressionOp('op-2', 'c-1', 'e-new', 'Cytokine'),
          createConceptOp('op-3', 'c-3', 'e-3', 'cytokine'),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false); // op-2 re-added 'Cytokine' as active on c-1, so op-3 collides in strict mode!

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'editExpression',
            opId: 'op-1',
            id: 'e-1',
            expectedRevision: 0,
            text: 'Chemokine',
            language: { kind: 'language', tag: 'en' },
            role: 'preferred',
          },
          createConceptOp('op-2', 'c-3', 'e-3', 'cytokine'),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ),
    ).toEqual({ ok: true });

    // 3. Move e-1 from c-1 to c-2 -> frees 'Cytokine' on c-1 and blocks 'Cytokine' on c-2
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'moveExpression',
            opId: 'op-1',
            expressionId: 'e-1',
            fromConceptId: 'c-1',
            toConceptId: 'c-2',
            expectedExpressionRevision: 0,
            expectedFromConceptRevision: 0,
            expectedToConceptRevision: 0,
            acknowledgeProtectedImpact: false,
          },
          addExpressionOp('op-2', 'c-1', 'e-new', 'Cytokine'),
        ]),
      ),
    ).toEqual({ ok: true });

    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'moveExpression',
            opId: 'op-1',
            expressionId: 'e-1',
            fromConceptId: 'c-1',
            toConceptId: 'c-2',
            expectedExpressionRevision: 0,
            expectedFromConceptRevision: 0,
            expectedToConceptRevision: 0,
            acknowledgeProtectedImpact: false,
          },
          addExpressionOp('op-2', 'c-2', 'e-new', 'Cytokine'),
        ]),
      ).ok,
    ).toBe(false);

    // 4. Mid-batch setConceptLifecycle: archive c-1 clears strict collision for 'Cytokine'
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'setConceptLifecycle',
            opId: 'op-1',
            id: 'c-1',
            expectedRevision: 0,
            lifecycleStatus: 'archived',
            reactivateExpressionIds: [],
            acknowledgeProtectedImpact: false,
          },
          createConceptOp('op-2', 'c-3', 'e-3', 'Cytokine'),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ),
    ).toEqual({ ok: true });

    // 5. Mid-batch setConceptLifecycle: reactivate c-archived enables strict collision for 'Interleukin'
    expect(
      verifyBatchDuplicatePolicy(
        snapshot,
        makePayload(snapshot, [
          {
            kind: 'setConceptLifecycle',
            opId: 'op-1',
            id: 'c-archived',
            expectedRevision: 0,
            lifecycleStatus: 'active',
            reactivateExpressionIds: [],
            acknowledgeProtectedImpact: false,
          },
          createConceptOp('op-2', 'c-3', 'e-3', 'interleukin'),
        ]),
        { enforceCrossConceptCreateCollision: true },
      ).ok,
    ).toBe(false);
  });

  it('detects intra-batch createConcept collisions and validates homonym overrides', () => {
    const snapshot = makeSnapshot([], []);

    // Intra-batch safe-case collision without override rejected
    const intraDup = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        createConceptOp('op-1', 'c-1', 'e-1', 'Fibroblast'),
        createConceptOp('op-2', 'c-2', 'e-2', 'fibroblast', { kind: 'language', tag: 'en-GB' }),
      ]),
    );
    expect(intraDup.ok).toBe(false);

    // Intra-batch collision with valid override allowed
    const intraOverridden = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        createConceptOp('op-1', 'c-1', 'e-1', 'Fibroblast'),
        createConceptOp('op-2', 'c-2', 'e-2', 'fibroblast', { kind: 'shared' }),
        createHomonymOverrideDecisionOp({
          opId: 'op-3',
          decisionId: 'dec-1',
          conceptId: 'c-2',
          observedSurface: 'fibroblast',
          language: { kind: 'shared' },
          reason: 'Distinct context confirmed',
          nowIso: TS,
        }),
      ]),
    );
    expect(intraOverridden).toEqual({ ok: true });

    // Orphan homonym override referencing concept not created in batch rejected
    const orphanOverride = verifyBatchDuplicatePolicy(
      snapshot,
      makePayload(snapshot, [
        createConceptOp('op-1', 'c-1', 'e-1', 'Fibroblast'),
        createHomonymOverrideDecisionOp({
          opId: 'op-2',
          decisionId: 'dec-1',
          conceptId: 'c-nonexistent',
          observedSurface: 'Fibroblast',
          language: { kind: 'language', tag: 'en' },
          reason: 'Orphan override check',
          nowIso: TS,
        }),
      ]),
    );
    expect(orphanOverride.ok).toBe(false);
  });

  it('matches linear reference implementation across diverse multi-op synthetic batches', () => {
    const languages: LanguageUse[] = [
      { kind: 'language', tag: 'en' },
      { kind: 'language', tag: 'en-US' },
      { kind: 'language', tag: 'en-GB' },
      { kind: 'language', tag: 'tr' },
      { kind: 'shared' },
      { kind: 'undetermined' },
    ];
    const surfaces = [
      'Periodontitis',
      'periodontitis',
      'İltihap',
      'iltihap',
      'Işık',
      'ışık',
      'işık',
      'p53',
      'P53',
      'Collagen',
      'collagen',
      'Biofilm',
    ];

    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(nextRand() * arr.length)];

    for (let trial = 0; trial < 40; trial += 1) {
      const concepts: Concept[] = [];
      const expressions: Expression[] = [];
      for (let i = 0; i < 6; i += 1) {
        const cid = `c-${i}`;
        concepts.push(
          conceptFixture(cid, {
            lifecycleStatus: i === 5 ? 'archived' : 'active',
            createdAt: TS,
          }),
        );
        expressions.push(
          expressionFixture(`e-${i}-0`, cid, pick(surfaces), {
            language: pick(languages),
            lifecycleStatus: i % 3 === 0 ? 'deprecated' : 'active',
            createdAt: TS,
          }),
        );
      }
      const snapshot = makeSnapshot(concepts, expressions);

      const ops: ChangeOp[] = [];
      for (let k = 0; k < 8; k += 1) {
        const r = nextRand();
        if (r < 0.35) {
          const cid = `new-c-${k}`;
          const text = pick(surfaces);
          const lang = pick(languages);
          ops.push(createConceptOp(`op-${k}`, cid, `new-e-${k}`, text, lang));
          if (nextRand() < 0.3) {
            ops.push(
              createHomonymOverrideDecisionOp({
                opId: `op-ov-${k}`,
                decisionId: `dec-${k}`,
                conceptId: cid,
                observedSurface: text,
                language: lang,
                reason: 'Reviewed homonym',
                nowIso: TS,
              }),
            );
          }
        } else if (r < 0.55) {
          ops.push(
            addExpressionOp(
              `op-${k}`,
              `c-${Math.floor(nextRand() * 6)}`,
              `add-e-${k}`,
              pick(surfaces),
              pick(languages),
              nextRand() < 0.2 ? 'archived' : 'active',
            ),
          );
        } else if (r < 0.7) {
          ops.push({
            kind: 'editExpression',
            opId: `op-${k}`,
            id: `e-${Math.floor(nextRand() * 6)}-0`,
            expectedRevision: 0,
            text: pick(surfaces),
            language: pick(languages),
            role: 'preferred',
          });
        } else if (r < 0.82) {
          const idx = Math.floor(nextRand() * 6);
          ops.push({
            kind: 'moveExpression',
            opId: `op-${k}`,
            expressionId: `e-${idx}-0`,
            fromConceptId: `c-${idx}`,
            toConceptId: `c-${Math.floor(nextRand() * 6)}`,
            expectedExpressionRevision: 0,
            expectedFromConceptRevision: 0,
            expectedToConceptRevision: 0,
            acknowledgeProtectedImpact: false,
          });
        } else if (r < 0.92) {
          ops.push({
            kind: 'setExpressionLifecycle',
            opId: `op-${k}`,
            id: `e-${Math.floor(nextRand() * 6)}-0`,
            expectedRevision: 0,
            expectedConceptRevision: 0,
            lifecycleStatus: nextRand() < 0.5 ? 'active' : 'archived',
            acknowledgeProtectedImpact: false,
          });
        } else {
          ops.push({
            kind: 'setConceptLifecycle',
            opId: `op-${k}`,
            id: `c-${Math.floor(nextRand() * 6)}`,
            expectedRevision: 0,
            lifecycleStatus: nextRand() < 0.5 ? 'active' : 'archived',
            reactivateExpressionIds: [],
            acknowledgeProtectedImpact: false,
          });
        }
      }

      const payload = makePayload(snapshot, ops, `trial-${trial}`);
      for (const strict of [false, true]) {
        const expected = verifyBatchDuplicatePolicyLinearReference(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        const actual = verifyBatchDuplicatePolicy(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        expect(actual.ok, `trial=${trial} strict=${strict} expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`).toBe(
          expected.ok,
        );
      }
    }
  });
});
