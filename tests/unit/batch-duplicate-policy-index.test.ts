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
      mergedIntoConceptId: opts?.conceptLifecycleStatus === 'merged' ? 'c-merge-target' : null,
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
 * Pinned baseline linear implementation copied directly from commit
 * 58a57195977c989a78fe4e169513c4ac6ae88771 (`src/domain/duplicate-policy.ts`)
 * for exact `{ ok, reason }` differential verification.
 */
function verifyBatchDuplicatePolicyPinnedBaseline(
  snapshot: LibrarySnapshot,
  payload: ChangePayload,
  options: BatchDuplicateVerificationOptions = {},
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const batchHomonymOverridesByConceptId = new Map<string, CurationDecision>();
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
        return {
          ok: false,
          reason: `Invalid homonym override decision "${op.decision.id}": must specify target conceptId, domainScope "${HOMONYM_OVERRIDE_DOMAIN_SCOPE}", action "accept", and a non-empty reason.`,
        };
      }
      batchHomonymOverridesByConceptId.set(op.decision.conceptId, op.decision);
    }
  }

  interface ActiveExprEntry {
    readonly id: string;
    readonly conceptId: string;
    readonly text: string;
    readonly language: LanguageUse;
    readonly lifecycleStatus: ExpressionLifecycleStatus;
  }

  const conceptStatusById = new Map<string, ConceptLifecycleStatus>(
    snapshot.concepts.map((c) => [c.id, c.lifecycleStatus]),
  );

  const exprsById = new Map<string, ActiveExprEntry>(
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

  const hasExistingActiveCollision = (
    text: string,
    language: LanguageUse,
    excludeConceptId?: string,
  ): ActiveExprEntry | null => {
    const trimmed = text.trim();
    const keyInfo = computeConservativeDuplicateKey(trimmed, language);
    for (const entry of exprsById.values()) {
      if (excludeConceptId && entry.conceptId === excludeConceptId) continue;
      if (entry.lifecycleStatus !== 'active') continue;
      if (conceptStatusById.get(entry.conceptId) !== 'active') continue;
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

  const hasSameConceptExactActiveDuplicate = (
    conceptId: string,
    text: string,
    language: LanguageUse,
    excludeExpressionId?: string,
  ): ActiveExprEntry | null => {
    const trimmed = text.trim();
    const langFormatted = formatLanguageUse(language);
    for (const entry of exprsById.values()) {
      if (entry.conceptId !== conceptId) continue;
      if (excludeExpressionId && entry.id === excludeExpressionId) continue;
      if (entry.lifecycleStatus !== 'active') continue;
      if (entry.text === trimmed && formatLanguageUse(entry.language) === langFormatted) {
        return entry;
      }
    }
    return null;
  };

  for (const op of payload.ops) {
    if (op.kind === 'createConcept') {
      const expr = op.firstExpression;
      const trimmed = expr.text.trim();
      const keyInfo = computeConservativeDuplicateKey(trimmed, expr.language);
      const overrideDecision = batchHomonymOverridesByConceptId.get(op.concept.id);

      if (overrideDecision) {
        if (overrideDecision.observedSurface.trim() !== trimmed) {
          return {
            ok: false,
            reason: `Homonym override decision surface "${overrideDecision.observedSurface}" does not match created concept expression "${trimmed}".`,
          };
        }
      }

      const intraBatchMatch = createdInBatch.find((prev) => {
        if (!areLanguagesDuplicateCompatible(expr.language, prev.language)) return false;
        if (prev.text === trimmed) return true;
        if (keyInfo.kind !== 'exact' && prev.keyKind === keyInfo.kind) {
          return prev.canonicalKey === keyInfo.canonicalKey;
        }
        return false;
      });

      if (intraBatchMatch && !overrideDecision) {
        return {
          ok: false,
          reason: `Intra-batch duplicate concept prevention: "${trimmed}" collides with earlier concept "${intraBatchMatch.text}" (${intraBatchMatch.conceptId.slice(0, 8)}) in the same batch without an explicit homonym override decision.`,
        };
      }

      if (options.enforceCrossConceptCreateCollision) {
        const existingMatch = hasExistingActiveCollision(trimmed, expr.language, op.concept.id);
        if (existingMatch && !overrideDecision) {
          return {
            ok: false,
            reason: `Duplicate concept prevention: "${trimmed}" matches existing active expression "${existingMatch.text}" on concept ${existingMatch.conceptId.slice(0, 8)}. Link to the existing concept or include a reviewed homonym override decision.`,
          };
        }
      }

      conceptStatusById.set(op.concept.id, op.concept.lifecycleStatus);
      exprsById.set(expr.id, {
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
      const sameConceptDup = hasSameConceptExactActiveDuplicate(
        expr.conceptId,
        expr.text,
        expr.language,
        expr.id,
      );
      if (sameConceptDup) {
        return {
          ok: false,
          reason: `Same-concept exact duplicate rejected: concept ${expr.conceptId.slice(0, 8)} already has active expression "${expr.text}" (${formatLanguageUse(expr.language)}).`,
        };
      }
      exprsById.set(expr.id, {
        id: expr.id,
        conceptId: expr.conceptId,
        text: expr.text.trim(),
        language: expr.language,
        lifecycleStatus: expr.lifecycleStatus,
      });
    } else if (op.kind === 'editExpression') {
      const existing = exprsById.get(op.id);
      if (existing) {
        const sameConceptDup = hasSameConceptExactActiveDuplicate(
          existing.conceptId,
          op.text,
          op.language,
          op.id,
        );
        if (sameConceptDup) {
          return {
            ok: false,
            reason: `Same-concept exact duplicate rejected: concept ${existing.conceptId.slice(0, 8)} already has another active expression "${op.text}" (${formatLanguageUse(op.language)}).`,
          };
        }
        exprsById.set(op.id, {
          ...existing,
          text: op.text.trim(),
          language: op.language,
        });
      }
    } else if (op.kind === 'moveExpression') {
      const existing = exprsById.get(op.expressionId);
      if (existing) {
        const sameConceptDup = hasSameConceptExactActiveDuplicate(
          op.toConceptId,
          existing.text,
          existing.language,
          existing.id,
        );
        if (sameConceptDup) {
          return {
            ok: false,
            reason: `Cannot move expression "${existing.text}" to concept ${op.toConceptId.slice(0, 8)} because that concept already has an active expression with identical text and language.`,
          };
        }
        exprsById.set(op.expressionId, {
          ...existing,
          conceptId: op.toConceptId,
        });
      }
    } else if (op.kind === 'setExpressionLifecycle') {
      const existing = exprsById.get(op.id);
      if (existing) {
        if (op.lifecycleStatus === 'active') {
          const sameConceptDup = hasSameConceptExactActiveDuplicate(
            existing.conceptId,
            existing.text,
            existing.language,
            existing.id,
          );
          if (sameConceptDup) {
            return {
              ok: false,
              reason: `Cannot reactivate expression "${existing.text}" on concept ${existing.conceptId.slice(0, 8)} because an identical active expression already exists on that concept.`,
            };
          }
        }
        exprsById.set(op.id, {
          ...existing,
          lifecycleStatus: op.lifecycleStatus,
        });
      }
    } else if (op.kind === 'setConceptLifecycle') {
      conceptStatusById.set(op.id, op.lifecycleStatus);
    }
  }

  for (const [overrideConceptId] of batchHomonymOverridesByConceptId) {
    if (!createdInBatch.some((c) => c.conceptId === overrideConceptId)) {
      return {
        ok: false,
        reason: `Homonym override decision references concept "${overrideConceptId}" which is not created in this batch.`,
      };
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

  it('preserves exact insertion-order collision selection and rejection reason across competing matches', () => {
    // 1. Conservative match inserted before exact match -> must select the earlier conservative match
    const cCons = conceptFixture('c-cons-1111', { createdAt: TS });
    const cWild = conceptFixture('c-wild-2222', { createdAt: TS });
    const cExact = conceptFixture('c-exct-3333', { createdAt: TS });
    const snapshot = makeSnapshot(
      [cCons, cWild, cExact],
      [
        expressionFixture('e-cons', 'c-cons-1111', 'periodontitis', {
          language: { kind: 'language', tag: 'en-US' },
          createdAt: TS,
        }),
        expressionFixture('e-wild', 'c-wild-2222', 'Periodontitis', {
          language: { kind: 'shared' },
          createdAt: TS,
        }),
        expressionFixture('e-exact', 'c-exct-3333', 'Periodontitis', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
      ],
    );

    const payload1 = makePayload(snapshot, [
      createConceptOp('op-1', 'c-new', 'e-new', 'Periodontitis', { kind: 'language', tag: 'en' }),
    ]);
    const expected1 = verifyBatchDuplicatePolicyPinnedBaseline(snapshot, payload1, {
      enforceCrossConceptCreateCollision: true,
    });
    const actual1 = verifyBatchDuplicatePolicy(snapshot, payload1, {
      enforceCrossConceptCreateCollision: true,
    });
    expect(actual1).toEqual(expected1);
    expect(actual1.ok).toBe(false);
    if (!actual1.ok) {
      expect(actual1.reason).toContain('"periodontitis" on concept c-cons-1');
    }

    // 2. Wildcard match inserted before same-family exact match -> must select wildcard match
    const snapshot2 = makeSnapshot(
      [cWild, cExact],
      [
        expressionFixture('e-wild', 'c-wild-2222', 'Periodontitis', {
          language: { kind: 'undetermined' },
          createdAt: TS,
        }),
        expressionFixture('e-exact', 'c-exct-3333', 'Periodontitis', {
          language: { kind: 'language', tag: 'en-GB' },
          createdAt: TS,
        }),
      ],
    );
    const payload2 = makePayload(snapshot2, [
      createConceptOp('op-1', 'c-new', 'e-new', 'Periodontitis', { kind: 'language', tag: 'en-GB' }),
    ]);
    expect(
      verifyBatchDuplicatePolicy(snapshot2, payload2, { enforceCrossConceptCreateCollision: true }),
    ).toEqual(
      verifyBatchDuplicatePolicyPinnedBaseline(snapshot2, payload2, {
        enforceCrossConceptCreateCollision: true,
      }),
    );

    // 3. In-place editExpression preserves original Map insertion position (earlier than later entries)
    const cEarly = conceptFixture('c-early-00', { createdAt: TS });
    const cLate = conceptFixture('c-late-999', { createdAt: TS });
    const snapshot3 = makeSnapshot(
      [cEarly, cLate],
      [
        expressionFixture('e-early', 'c-early-00', 'Unrelated', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
        expressionFixture('e-late', 'c-late-999', 'Collagen', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
      ],
    );
    const payload3 = makePayload(snapshot3, [
      {
        kind: 'editExpression',
        opId: 'op-1',
        id: 'e-early',
        expectedRevision: 0,
        text: 'collagen',
        language: { kind: 'language', tag: 'en-US' },
        role: 'preferred',
      },
      createConceptOp('op-2', 'c-new', 'e-new', 'Collagen', { kind: 'language', tag: 'en' }),
    ]);
    const expected3 = verifyBatchDuplicatePolicyPinnedBaseline(snapshot3, payload3, {
      enforceCrossConceptCreateCollision: true,
    });
    const actual3 = verifyBatchDuplicatePolicy(snapshot3, payload3, {
      enforceCrossConceptCreateCollision: true,
    });
    expect(actual3).toEqual(expected3);
    if (!actual3.ok) {
      expect(actual3.reason).toContain('"collagen" on concept c-early-');
    }

    // 4. Reactivating an earlier archived concept restores its earlier insertion-order priority
    const cArch = conceptFixture('c-arch-000', { lifecycleStatus: 'archived', createdAt: TS });
    const snapshot4 = makeSnapshot(
      [cArch, cLate],
      [
        expressionFixture('e-arch', 'c-arch-000', 'collagen', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
        expressionFixture('e-late', 'c-late-999', 'Collagen', {
          language: { kind: 'language', tag: 'en' },
          createdAt: TS,
        }),
      ],
    );
    const payload4 = makePayload(snapshot4, [
      {
        kind: 'setConceptLifecycle',
        opId: 'op-1',
        id: 'c-arch-000',
        expectedRevision: 0,
        lifecycleStatus: 'active',
        reactivateExpressionIds: [],
        acknowledgeProtectedImpact: false,
      },
      createConceptOp('op-2', 'c-new', 'e-new', 'Collagen', { kind: 'language', tag: 'en' }),
    ]);
    expect(
      verifyBatchDuplicatePolicy(snapshot4, payload4, { enforceCrossConceptCreateCollision: true }),
    ).toEqual(
      verifyBatchDuplicatePolicyPinnedBaseline(snapshot4, payload4, {
        enforceCrossConceptCreateCollision: true,
      }),
    );
  });

  it('handles NFC/NFD Unicode forms and full language matrix with exact baseline parity', () => {
    const concepts = [
      conceptFixture('c-tr-nfc', { createdAt: TS }),
      conceptFixture('c-tr-nfd', { createdAt: TS }),
      conceptFixture('c-en-nfc', { createdAt: TS }),
      conceptFixture('c-en-nfd', { createdAt: TS }),
      conceptFixture('c-shared', { createdAt: TS }),
      conceptFixture('c-undet', { createdAt: TS }),
    ];
    const expressions = [
      expressionFixture('e-1', 'c-tr-nfc', '\u0130ltihap', {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
      }),
      expressionFixture('e-2', 'c-tr-nfd', 'I\u0307skelet', {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
      }),
      expressionFixture('e-3', 'c-en-nfc', 'Caf\u00e9', {
        language: { kind: 'language', tag: 'en-US' },
        createdAt: TS,
      }),
      expressionFixture('e-4', 'c-en-nfd', 'Cafe\u0301', {
        language: { kind: 'language', tag: 'en-GB' },
        createdAt: TS,
      }),
      expressionFixture('e-5', 'c-shared', 'i\u0307nflamasyon', {
        language: { kind: 'shared' },
        createdAt: TS,
      }),
      expressionFixture('e-6', 'c-undet', 'I\u0307ltihap', {
        language: { kind: 'undetermined' },
        createdAt: TS,
      }),
    ];
    const snapshot = makeSnapshot(concepts, expressions);

    const probes: Array<{ text: string; language: LanguageUse }> = [
      { text: 'I\u0307ltihap', language: { kind: 'language', tag: 'tr' } },
      { text: 'iltihap', language: { kind: 'language', tag: 'tr' } },
      { text: '\u0130skelet', language: { kind: 'language', tag: 'tr' } },
      { text: 'iskelet', language: { kind: 'language', tag: 'tr' } },
      { text: 'I\u0307skelet', language: { kind: 'language', tag: 'en' } },
      { text: 'Caf\u00e9', language: { kind: 'language', tag: 'en' } },
      { text: 'Cafe\u0301', language: { kind: 'language', tag: 'en-US' } },
      { text: 'caf\u00e9', language: { kind: 'language', tag: 'en-GB' } },
      { text: 'i\u0307nflamasyon', language: { kind: 'language', tag: 'tr' } },
      { text: 'inflamasyon', language: { kind: 'language', tag: 'tr' } },
      { text: '\u0130ltihap', language: { kind: 'shared' } },
      { text: 'I\u0307ltihap', language: { kind: 'undetermined' } },
    ];

    for (let i = 0; i < probes.length; i += 1) {
      const probe = probes[i];
      const payload = makePayload(
        snapshot,
        [createConceptOp(`op-${i}`, `c-probe-${i}`, `e-probe-${i}`, probe.text, probe.language)],
        `nfc-${i}`,
      );
      for (const strict of [false, true]) {
        const expected = verifyBatchDuplicatePolicyPinnedBaseline(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        const actual = verifyBatchDuplicatePolicy(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        expect(actual, `probe=${i} strict=${strict}`).toEqual(expected);
      }
    }
  });

  it('maintains O(1) strict bucket semantics with many inactive concepts and excluded-concept entries', () => {
    const concepts: Concept[] = [];
    const expressions: Expression[] = [];

    // 200 archived/merged concepts with active expressions matching 'Biofilm'
    for (let i = 0; i < 200; i += 1) {
      const cid = `c-inactive-${i}`;
      const status: ConceptLifecycleStatus = i % 2 === 0 ? 'archived' : 'merged';
      concepts.push(
        conceptFixture(cid, {
          lifecycleStatus: status,
          mergedIntoConceptId: status === 'merged' ? 'c-self' : null,
          createdAt: TS,
        }),
      );
      expressions.push(
        expressionFixture(`e-inactive-${i}`, cid, i % 2 === 0 ? 'Biofilm' : 'biofilm', {
          language: { kind: 'language', tag: 'en' },
          lifecycleStatus: 'active',
          createdAt: TS,
        }),
      );
    }

    // Active concept 'c-self' owns 50 active expressions in the same conservative bucket
    concepts.push(conceptFixture('c-self', { createdAt: TS }));
    for (let i = 0; i < 50; i += 1) {
      expressions.push(
        expressionFixture(`e-self-${i}`, 'c-self', i % 2 === 0 ? 'Biofilm' : 'biofilm', {
          language: { kind: 'language', tag: i % 2 === 0 ? 'en-US' : 'en-GB' },
          lifecycleStatus: 'active',
          createdAt: TS,
        }),
      );
    }

    // One active expression on a different concept 'c-other-1' after all the above
    concepts.push(conceptFixture('c-other-1', { createdAt: TS }));
    expressions.push(
      expressionFixture('e-other-1', 'c-other-1', 'biofilm', {
        language: { kind: 'language', tag: 'en' },
        lifecycleStatus: 'active',
        createdAt: TS,
      }),
    );

    const snapshot = makeSnapshot(concepts, expressions);

    // 1. Creating with excludeConceptId = 'c-self' must skip all 50 'c-self' entries and hit 'c-other-1'
    const payloadHitOther = makePayload(snapshot, [
      createConceptOp('op-1', 'c-self', 'e-new', 'Biofilm', { kind: 'language', tag: 'en' }),
    ]);
    expect(
      verifyBatchDuplicatePolicy(snapshot, payloadHitOther, {
        enforceCrossConceptCreateCollision: true,
      }),
    ).toEqual(
      verifyBatchDuplicatePolicyPinnedBaseline(snapshot, payloadHitOther, {
        enforceCrossConceptCreateCollision: true,
      }),
    );

    // 2. Archiving 'c-other-1' first leaves only inactive concepts and 'c-self' -> must succeed!
    const payloadClear = makePayload(snapshot, [
      {
        kind: 'setConceptLifecycle',
        opId: 'op-0',
        id: 'c-other-1',
        expectedRevision: 0,
        lifecycleStatus: 'archived',
        reactivateExpressionIds: [],
        acknowledgeProtectedImpact: false,
      },
      createConceptOp('op-1', 'c-self', 'e-new', 'Biofilm', { kind: 'language', tag: 'en' }),
    ]);
    expect(
      verifyBatchDuplicatePolicy(snapshot, payloadClear, {
        enforceCrossConceptCreateCollision: true,
      }),
    ).toEqual(
      verifyBatchDuplicatePolicyPinnedBaseline(snapshot, payloadClear, {
        enforceCrossConceptCreateCollision: true,
      }),
    );
  });

  it('matches pinned 58a5719 baseline (exact ok and reason) across 250 randomized mixed-op differential trials', () => {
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
      '\u0130ltihap',
      'I\u0307ltihap',
      'iltihap',
      'i\u0307ltihap',
      'I\u015f\u0131k',
      '\u0131\u015f\u0131k',
      'i\u015f\u0131k',
      'Caf\u00e9',
      'Cafe\u0301',
      'p53',
      'P53',
      'Collagen',
      'collagen',
      'Biofilm',
    ];
    const conceptLifecycles: ConceptLifecycleStatus[] = ['active', 'archived', 'merged'];
    const exprLifecycles: ExpressionLifecycleStatus[] = ['active', 'deprecated', 'archived'];

    let seed = 20261225;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(nextRand() * arr.length)];

    for (let trial = 0; trial < 250; trial += 1) {
      const concepts: Concept[] = [];
      const expressions: Expression[] = [];
      for (let i = 0; i < 6; i += 1) {
        const cid = `c-${i}-00000`;
        const cStatus: ConceptLifecycleStatus = i < 4 ? 'active' : pick(conceptLifecycles);
        concepts.push(
          conceptFixture(cid, {
            lifecycleStatus: cStatus,
            mergedIntoConceptId: cStatus === 'merged' ? 'c-0-00000' : null,
            createdAt: TS,
          }),
        );
        const exprCount = 1 + Math.floor(nextRand() * 2);
        for (let j = 0; j < exprCount; j += 1) {
          expressions.push(
            expressionFixture(`e-${i}-${j}`, cid, pick(surfaces), {
              language: pick(languages),
              lifecycleStatus: nextRand() < 0.7 ? 'active' : pick(exprLifecycles),
              createdAt: TS,
            }),
          );
        }
      }
      const snapshot = makeSnapshot(concepts, expressions);

      const ops: ChangeOp[] = [];
      for (let k = 0; k < 10; k += 1) {
        const r = nextRand();
        if (r < 0.35) {
          const cid = nextRand() < 0.1 ? `c-${Math.floor(nextRand() * 6)}-00000` : `new-c-${k}-x`;
          const text = pick(surfaces);
          const lang = pick(languages);
          ops.push(
            createConceptOp(`op-${k}`, cid, `new-e-${k}`, text, lang, {
              conceptLifecycleStatus: nextRand() < 0.85 ? 'active' : pick(conceptLifecycles),
              exprLifecycleStatus: nextRand() < 0.85 ? 'active' : pick(exprLifecycles),
            }),
          );
          if (nextRand() < 0.3) {
            ops.push(
              createHomonymOverrideDecisionOp({
                opId: `op-ov-${k}`,
                decisionId: `dec-${k}`,
                conceptId: nextRand() < 0.9 ? cid : 'c-orphan-999',
                observedSurface: nextRand() < 0.9 ? text : 'MismatchSurface',
                language: lang,
                reason: 'Reviewed homonym',
                nowIso: TS,
              }),
            );
          }
        } else if (r < 0.52) {
          ops.push(
            addExpressionOp(
              `op-${k}`,
              `c-${Math.floor(nextRand() * 6)}-00000`,
              `add-e-${k}`,
              pick(surfaces),
              pick(languages),
              nextRand() < 0.75 ? 'active' : pick(exprLifecycles),
            ),
          );
        } else if (r < 0.68) {
          const targetExpr = pick(expressions);
          ops.push({
            kind: 'editExpression',
            opId: `op-${k}`,
            id: targetExpr.id,
            expectedRevision: 0,
            text: pick(surfaces),
            language: pick(languages),
            role: 'preferred',
          });
        } else if (r < 0.8) {
          const targetExpr = pick(expressions);
          ops.push({
            kind: 'moveExpression',
            opId: `op-${k}`,
            expressionId: targetExpr.id,
            fromConceptId: targetExpr.conceptId,
            toConceptId: `c-${Math.floor(nextRand() * 6)}-00000`,
            expectedExpressionRevision: 0,
            expectedFromConceptRevision: 0,
            expectedToConceptRevision: 0,
            acknowledgeProtectedImpact: false,
          });
        } else if (r < 0.9) {
          const targetExpr = pick(expressions);
          ops.push({
            kind: 'setExpressionLifecycle',
            opId: `op-${k}`,
            id: targetExpr.id,
            expectedRevision: 0,
            expectedConceptRevision: 0,
            lifecycleStatus: pick(exprLifecycles),
            acknowledgeProtectedImpact: false,
          });
        } else {
          ops.push({
            kind: 'setConceptLifecycle',
            opId: `op-${k}`,
            id: `c-${Math.floor(nextRand() * 6)}-00000`,
            expectedRevision: 0,
            lifecycleStatus: nextRand() < 0.5 ? 'active' : 'archived',
            reactivateExpressionIds: [],
            acknowledgeProtectedImpact: false,
          });
        }
      }

      const payload = makePayload(snapshot, ops, `trial-${trial}`);
      for (const strict of [false, true]) {
        const expected = verifyBatchDuplicatePolicyPinnedBaseline(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        const actual = verifyBatchDuplicatePolicy(snapshot, payload, {
          enforceCrossConceptCreateCollision: strict,
        });
        expect(actual, `trial=${trial} strict=${strict}`).toEqual(expected);
      }
    }
  });
});
