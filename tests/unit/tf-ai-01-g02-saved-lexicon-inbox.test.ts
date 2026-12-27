import { describe, expect, it } from 'vitest';
import {
  buildReviewInboxExportReceipt,
  InMemoryReviewInboxStore,
  sanitizeSavedEvaluationForOptInStorage,
} from '@/adapters/storage/review-inbox-store';
import {
  attachPlannedCanonicalBatchesToReceipt,
  buildCoverageIndexFromInbox,
  buildCoverageReceiptFromEvaluation,
  filterSharedReviewInboxItems,
  projectSharedReviewInbox,
  reconcileInboxReceiptsWithSnapshot,
  reconcilePendingSavedEvaluationsWithTargets,
} from '@/application/review-inbox';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
} from '@/domain/canonical-audit-ownership';
import {
  buildSavedLexiconAiReviewPacketPlan,
  buildSharedReviewEvaluationsFromSavedLexiconReview,
  projectSavedLexiconReviewTargets,
  resolveSavedLexiconReviewScope,
  runLocalSavedLexiconReview,
  validateAndGroundSavedLexiconResponse,
} from '@/application/saved-lexicon-review';
import {
  planSharedReviewCanonicalApplication,
  reconcileSharedReviewBatchAgainstSnapshot,
  setFieldProposalDecision,
  setSuitabilityDecision,
} from '@/application/shared-terminology-review';
import {
  digest,
  evaluateChangeOnSnapshot,
  type Approval,
  type ChangePayload,
} from '@/domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiReviewResponseV1,
} from '@/domain/discover-ai-review';
import {
  createAssertionRecord,
  createConceptRecord,
  createExpressionRecord,
  type Concept,
  type CurationDecision,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import type { SharedReviewTargetEvaluation } from '@/domain/shared-terminology-review';

const NOW = '2026-12-08T12:00:00.000Z';

async function makeApproval(payload: ChangePayload): Promise<Approval> {
  return {
    batchId: payload.batchId,
    libraryGeneration: payload.libraryGeneration,
    digest: await digest(payload),
    actor: 'local-user',
    approvedAt: NOW,
  };
}

function buildSyntheticSavedLibrary(params: {
  count: number;
  startIndex?: number;
  libraryGeneration?: string;
  libraryRevision?: number;
  withProtectedIndex?: number;
  withDecisionMemorySurface?: string;
}): LibrarySnapshot {
  const start = params.startIndex ?? 1;
  const concepts: Concept[] = [];
  const expressions: Expression[] = [];
  const assertions = [];
  const decisions: CurationDecision[] = [];

  for (let i = start; i < start + params.count; i += 1) {
    const id = `c-${String(i).padStart(4, '0')}`;
    const exprId = `e-${String(i).padStart(4, '0')}`;
    const isTurkishOnly = i % 5 === 0;
    const isScientificSymbol = i === start;
    const text = isScientificSymbol
      ? 'p53'
      : isTurkishOnly
        ? `hücresel bağışıklık ${i}`
        : `cellular signaling pathway ${i}`;

    concepts.push(
      createConceptRecord({
        id,
        createdAt: NOW,
        updatedAt: NOW,
        subjectFields: i % 4 === 0 ? ['Immunology'] : [],
        definitions:
          i % 6 === 0
            ? [
                {
                  id: `def-${i}`,
                  language: { kind: 'language', tag: 'en' },
                  text: `Existing definition for concept ${i}.`,
                  evidenceIds: [],
                },
              ]
            : [],
      }),
    );

    expressions.push(
      createExpressionRecord({
        id: exprId,
        conceptId: id,
        text,
        language: { kind: 'language', tag: isTurkishOnly ? 'tr' : 'en' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );

    if (params.withProtectedIndex === i) {
      assertions.push(
        createAssertionRecord({
          id: `assert-${i}`,
          expressionId: exprId,
          value: text,
          recordRevision: 0,
          assertedAt: NOW,
        }),
      );
    }
  }

  if (params.withDecisionMemorySurface) {
    decisions.push({
      id: 'dec-1',
      revision: 1,
      action: 'reject',
      observedSurface: params.withDecisionMemorySurface,
      normalizedKey: params.withDecisionMemorySurface.toLowerCase(),
      domainScope: 'global',
      language: { kind: 'language', tag: 'en' },
      conceptId: null,
      reason: 'Previously reviewed as non-term boilerplate',
      policyVersion: 'v1',
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  return {
    schemaVersion: 2,
    libraryGeneration: params.libraryGeneration ?? 'gen-saved-lexicon-01',
    libraryRevision: params.libraryRevision ?? 1,
    concepts,
    expressions,
    assertions,
    relations: [],
    provenance: [],
    evidence: [],
    decisions,
    domainProfiles: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
    recoveryHistory: [],
  };
}

function appendNewConceptsToSnapshot(
  base: LibrarySnapshot,
  extraCount: number,
): LibrarySnapshot {
  const nextStart = base.concepts.length + 1;
  const extra = buildSyntheticSavedLibrary({
    count: extraCount,
    startIndex: nextStart,
    libraryGeneration: base.libraryGeneration,
    libraryRevision: base.libraryRevision + 1,
  });
  return {
    ...base,
    libraryRevision: base.libraryRevision + 1,
    concepts: [...base.concepts, ...extra.concepts],
    expressions: [...base.expressions, ...extra.expressions],
  };
}

function makeProviderRecommendation(params: {
  conceptId: string;
  surface: string;
  en?: string | null;
  tr?: string | null;
  abbreviation?: string | null;
  subjectField?: string | null;
  definition?: string | null;
  suitability?: DiscoverAiGroupRecommendation['suitabilityClassification'];
}): DiscoverAiGroupRecommendation {
  const fieldProposals: NonNullable<DiscoverAiGroupRecommendation['fieldProposals']> = [
    {
      fieldKind: 'en-expression',
      proposedValue: params.en ?? null,
      abstentionReason: params.en ? undefined : 'unknown',
      rationale: params.en ? 'English equivalent proposed' : 'Already present or unknown',
    },
    {
      fieldKind: 'tr-expression',
      proposedValue: params.tr ?? null,
      abstentionReason: params.tr ? undefined : 'unknown',
      rationale: params.tr ? 'Turkish equivalent proposed' : 'Unknown',
    },
    {
      fieldKind: 'abbreviation',
      proposedValue: params.abbreviation ?? null,
      abstentionReason: params.abbreviation ? undefined : 'not-applicable',
      rationale: params.abbreviation ? 'Standard abbreviation' : 'Not applicable',
    },
    {
      fieldKind: 'subject-field',
      proposedValue: params.subjectField ?? null,
      abstentionReason: params.subjectField ? undefined : 'unknown',
      rationale: params.subjectField ? 'Domain classification' : 'Unknown',
    },
    {
      fieldKind: 'definition',
      proposedValue: params.definition ?? null,
      abstentionReason: params.definition ? undefined : 'insufficient-evidence',
      rationale: params.definition ? 'Concise academic definition' : 'Insufficient evidence',
    },
  ];

  return {
    groupKey: params.conceptId,
    recommendedAction: 'approve-link-existing',
    suggestedSurface: params.surface,
    targetConceptId: params.conceptId,
    rationale: 'Saved lexicon enrichment review',
    suitabilityClassification: params.suitability ?? 'suitable',
    suitabilityRationale:
      params.suitability && params.suitability !== 'suitable'
        ? 'Flagged for human terminology check'
        : 'Valid scientific term',
    fieldProposals,
  };
}

describe('TF-AI-01 G02 — Saved Lexicon AI Review, Shared Inbox & Bounded Opt-In Persistence', () => {
  it('never substitutes the whole Lexicon for a missing or empty filter', async () => {
    const snapshot = buildSyntheticSavedLibrary({ count: 2 });
    const allTargets = await projectSavedLexiconReviewTargets(snapshot);
    expect(allTargets).toHaveLength(2);
    for (const filteredConceptIds of [undefined, new Set<string>()]) {
      const scope = resolveSavedLexiconReviewScope({
        allTargets, filteredConceptIds, selectionMode: 'current-filter',
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
        reviewObjective: 'fill-missing', excludeAlreadyCovered: true,
      });
      expect(scope.selectedTargets).toEqual([]);
      expect(scope.totalEligibleCount).toBe(0);
    }
  });

  it('selects 100 from 300 saved concepts deterministically with no Discover document and builds bounded packets <= 256 KiB', async () => {
    const snapshot = buildSyntheticSavedLibrary({ count: 300 });
    const allTargets = await projectSavedLexiconReviewTargets(snapshot);
    expect(allTargets).toHaveLength(300);

    // Deterministic selection of first 100 eligible concepts without any Discover manuscript
    const scope = resolveSavedLexiconReviewScope({
      allTargets,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      selectionMode: 'explicit-all',
      reviewObjective: 'fill-missing',
      excludeAlreadyCovered: true,
      countLimit: 100,
    });

    expect(scope.totalActiveConcepts).toBe(300);
    expect(scope.totalEligibleCount).toBe(300);
    expect(scope.selectedTargets).toHaveLength(100);
    // Deterministic ordering matches repeated scope resolution identically
    const scopeRepeat = resolveSavedLexiconReviewScope({
      allTargets,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      selectionMode: 'explicit-all',
      reviewObjective: 'fill-missing',
      excludeAlreadyCovered: true,
      countLimit: 100,
    });
    expect(scope.orderedTargetIds).toEqual(scopeRepeat.orderedTargetIds);
    expect(scope.orderedTargetIds).toHaveLength(300);
    expect(new Set(scope.selectedTargets.map((t) => t.conceptId)).size).toBe(100);

    // Cross-page selected-ids mode preserves exact manual picks across pages
    const crossPagePicks = new Set(['c-0001', 'c-0050', 'c-0275']);
    const selectedScope = resolveSavedLexiconReviewScope({
      allTargets,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      selectionMode: 'selected-ids',
      selectedConceptIds: crossPagePicks,
      reviewObjective: 'fill-missing',
      excludeAlreadyCovered: false,
    });
    expect(
      selectedScope.selectedTargets.map((t) => t.conceptId).sort(),
    ).toEqual(['c-0001', 'c-0050', 'c-0275']);

    // Bounded packet plan reuses DiscoverAiReviewPacketV1 with zero Discover document text/spans
    const builtPlan = await buildSavedLexiconAiReviewPacketPlan({
      targets: scope.selectedTargets,
      snapshot,
      providerId: 'chatgpt-siwc',
      connectionMode: 'chatgpt-plan',
      modelId: 'gpt-5.4-mini',
      reviewObjective: 'fill-missing',
    });

    expect(builtPlan.plan.packets.length).toBeGreaterThan(1);
    let totalPacketGroups = 0;
    for (const pkt of builtPlan.plan.packets) {
      expect(pkt.packet.schemaVersion).toBe(DISCOVER_AI_REVIEW_SCHEMA_VERSION);
      expect(pkt.packet.runId.startsWith('saved-lexicon:')).toBe(true);
      const packetBytes = new TextEncoder().encode(JSON.stringify(pkt.packet)).byteLength;
      expect(packetBytes).toBeLessThanOrEqual(
        MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
      );
      totalPacketGroups += pkt.packet.candidateGroups.length;
    }
    expect(totalPacketGroups).toBe(100);
  });

  it('supports next-day incremental exclusion: 300 covered today + 200 added tomorrow selects only the 200 new concepts', async () => {
    const store = new InMemoryReviewInboxStore(NOW);
    const modeRes = await store.setPersistenceMode({
      mode: 'receipts-only',
      nowIso: NOW,
    });
    expect(modeRes.ok).toBe(true);
    if (!modeRes.ok) return;

    // Day 1: 300 concepts saved and reviewed completely
    const day1Snapshot = buildSyntheticSavedLibrary({ count: 300 });
    const day1Targets = await projectSavedLexiconReviewTargets(day1Snapshot);

    const day1Evals = await runLocalSavedLexiconReview({
      targets: day1Targets,
      snapshot: day1Snapshot,
      objective: 'fill-missing',
    });
    expect(day1Evals).toHaveLength(300);
    expect(day1Evals.every((e) => e.isFullyFieldCovered)).toBe(true);

    const day1Receipts = day1Evals.map((ev) =>
      buildCoverageReceiptFromEvaluation({
        evaluation: ev,
        queueStatus: 'completed',
        hasRetainedPendingProposals: false,
        nowIso: NOW,
      }),
    );

    const writeRes = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: day1Receipts,
      nowIso: NOW,
    });
    expect(writeRes.ok).toBe(true);
    // Receipts-only stores 300 receipts and 0 pending proposals
    expect(store.getRawRowCounts()).toEqual({ receipts: 300, pending: 0 });

    // Day 2 (after browser reload): 200 new concepts added (total 500)
    const day2Now = '2026-12-09T09:00:00.000Z';
    const day2Snapshot = appendNewConceptsToSnapshot(day1Snapshot, 200);
    const day2Targets = await projectSavedLexiconReviewTargets(day2Snapshot);
    expect(day2Targets).toHaveLength(500);

    const readRes = await store.read({
      activeLibraryGeneration: day2Snapshot.libraryGeneration,
      nowIso: day2Now,
    });
    expect(readRes.ok).toBe(true);
    if (!readRes.ok) return;
    expect(readRes.data.receipts).toHaveLength(300);
    expect(readRes.data.pendingEvaluations).toHaveLength(0);

    // Coverage index from persisted receipts excludes all 300 Day-1 concepts
    const coveredKeys = buildCoverageIndexFromInbox({
      evaluations: [],
      receipts: readRes.data.receipts,
      currentSavedTargets: day2Targets,
      activeLibraryGeneration: day2Snapshot.libraryGeneration,
    });
    expect(coveredKeys.size).toBe(300);

    const day2Scope = resolveSavedLexiconReviewScope({
      allTargets: day2Targets,
      libraryGeneration: day2Snapshot.libraryGeneration,
      libraryRevision: day2Snapshot.libraryRevision,
      selectionMode: 'explicit-all',
      reviewObjective: 'fill-missing',
      excludeAlreadyCovered: true,
      coveredSignatureKeys: coveredKeys,
      countLimit: 200,
    });

    expect(day2Scope.skippedCoveredCount).toBe(300);
    expect(day2Scope.selectedTargets).toHaveLength(200);
    // Strictly only c-0301 .. c-0500 are selected; zero Day-1 concepts re-sent
    const selectedDay2Ids = day2Scope.selectedTargets.map((t) => t.conceptId).sort();
    expect(selectedDay2Ids[0]).toBe('c-0301');
    expect(selectedDay2Ids[199]).toBe('c-0500');
    expect(selectedDay2Ids.some((id) => id <= 'c-0300')).toBe(false);

    // Inbox projection truthfully flags Day-1 items as 'result-not-retained' on reload (never pretending proposals survived)
    const inbox = projectSharedReviewInbox({
      savedTargets: day2Targets,
      evaluations: [],
      receipts: readRes.data.receipts,
      activeLibraryGeneration: day2Snapshot.libraryGeneration,
      activeObjective: 'fill-missing',
    });
    expect(inbox.counts.resultNotRetained).toBe(300);
    expect(inbox.counts.ready).toBe(200);
    const notRetained = filterSharedReviewInboxItems(inbox.items, {
      queueBucket: 'result-not-retained',
    });
    expect(notRetained).toHaveLength(300);
    expect(notRetained[0]!.resultNotRetainedOnReload).toBe(true);
  });

  it('invalidates prior coverage and blocks stale canonical application when a concept field is edited', async () => {
    const snapshot = buildSyntheticSavedLibrary({ count: 3 });
    const targets = await projectSavedLexiconReviewTargets(snapshot);
    const c1 = targets[0]!;

    const evals = await buildSharedReviewEvaluationsFromSavedLexiconReview({
      recommendations: [
        makeProviderRecommendation({
          conceptId: c1.conceptId,
          surface: c1.displaySurface,
          tr: 'p53 tümör baskılayıcı protein',
          subjectField: 'Oncology',
        }),
      ],
      targets: [c1],
      snapshot,
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'chatgpt-siwc',
      modelId: 'gpt-5.4-mini',
    });

    const receipt = buildCoverageReceiptFromEvaluation({
      evaluation: evals[0]!,
      queueStatus: 'completed',
      nowIso: NOW,
    });

    // Mutate concept c-0001 directly (new subjectField + conceptRevision bumped to 2)
    const mutatedSnapshot: LibrarySnapshot = {
      ...snapshot,
      libraryRevision: 2,
      concepts: snapshot.concepts.map((c) =>
        c.id === c1.conceptId
          ? { ...c, revision: 2, subjectFields: ['Molecular Biology'] }
          : c,
      ),
    };
    const mutatedTargets = await projectSavedLexiconReviewTargets(mutatedSnapshot);
    const mutatedC1 = mutatedTargets.find((t) => t.conceptId === c1.conceptId)!;
    expect(mutatedC1.relevantContentDigest).not.toBe(c1.relevantContentDigest);

    // 1. Coverage index no longer considers c-0001 covered -> re-admitted to eligible pool
    const coveredAfterEdit = buildCoverageIndexFromInbox({
      evaluations: evals,
      receipts: [receipt],
      currentSavedTargets: mutatedTargets,
      activeLibraryGeneration: mutatedSnapshot.libraryGeneration,
    });
    expect(coveredAfterEdit.size).toBe(0);

    // 2. Inbox marks c-0001 review as outdated
    const inbox = projectSharedReviewInbox({
      savedTargets: mutatedTargets,
      evaluations: evals,
      receipts: [receipt],
      activeLibraryGeneration: mutatedSnapshot.libraryGeneration,
      activeObjective: 'fill-missing',
    });
    const item = inbox.items.find((i) => i.targetId === c1.conceptId)!;
    expect(item.isOutdated).toBe(true);
    expect(item.queueStatus).toBe('outdated');

    // 3. Accepting a stale proposal and attempting canonical planning rejects it safely
    const trProp = evals[0]!.fieldProposals.find((fp) => fp.fieldKind === 'tr-expression')!;
    const decidedEval = setFieldProposalDecision(evals[0]!, trProp.proposalId, 'accept');
    const plan = planSharedReviewCanonicalApplication({
      evaluations: [decidedEval],
      snapshot: mutatedSnapshot,
    });
    expect(plan.totalOperationsCount).toBe(0);
    expect(plan.batchGroups).toHaveLength(0);
    expect(plan.skippedUnattachedProposals.length).toBeGreaterThan(0);
  });

  it('enforces fill-missing non-overwrite, protected assertions, scientific notation, unknown ID rejection, and independent suitability handling', async () => {
    // Concept 1 has 'p53' (protected assertion) and existing EN; Concept 4 has existing subjectField 'Immunology'
    const snapshot = buildSyntheticSavedLibrary({
      count: 5,
      withProtectedIndex: 1,
      withDecisionMemorySurface: 'p53',
    });
    const targets = await projectSavedLexiconReviewTargets(snapshot);
    const c1 = targets.find((t) => t.conceptId === 'c-0001')!;
    const c4 = targets.find((t) => t.conceptId === 'c-0004')!;

    expect(c1.hasProtectedExpression).toBe(true);
    expect(c1.advisoryDecisionMemory?.decisionKind).toBe('reject');

    // Provider packet & grounding rejects unknown external concept IDs
    const planBuilt = await buildSavedLexiconAiReviewPacketPlan({
      targets: [c1, c4],
      snapshot,
      providerId: 'gemini',
      connectionMode: 'api-key',
      modelId: 'gemini-2.5-flash',
      reviewObjective: 'fill-missing',
    });
    const pkt = planBuilt.plan.packets[0]!.packet;
    const rawResp: DiscoverAiReviewResponseV1 = {
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: pkt.packetDigest,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      generatedAtIso: NOW,
      groupRecommendations: [
        makeProviderRecommendation({
          conceptId: 'c-0001',
          surface: 'p53',
          en: 'P53', // case violation & overwrite attempt on protected expression!
          tr: 'p53 proteini',
          abbreviation: 'TP53',
          subjectField: 'Molecular Oncology',
          definition: 'Tumor suppressor protein p53 regulating cell cycle arrest.',
          suitability: 'possibly-non-term',
        }),
        makeProviderRecommendation({
          conceptId: 'c-0004',
          surface: c4.displaySurface,
          subjectField: 'Cell Biology', // existing subjectField is 'Immunology' -> conflict-flagged in fill-missing!
          tr: 'hücresel sinyal yolu 4',
        }),
        makeProviderRecommendation({
          conceptId: 'c-UNKNOWN-9999', // MUST BE REJECTED
          surface: 'Hallucinated Concept',
          en: 'Hallucinated Concept',
        }),
      ],
      missingTerms: [],
      relationProposals: [],
    };

    const grounded = validateAndGroundSavedLexiconResponse({
      rawJsonText: JSON.stringify(rawResp),
      expectedPacket: pkt,
      targetsByConceptId: planBuilt.targetsByConceptId,
      snapshot,
    });
    expect(grounded.ok).toBe(true);
    if (!grounded.ok) return;
    expect(grounded.recommendations).toHaveLength(2);
    expect(grounded.rejectedUnknownTargetIds).toEqual(['c-UNKNOWN-9999']);

    const evals = await buildSharedReviewEvaluationsFromSavedLexiconReview({
      recommendations: grounded.recommendations,
      targets: [c1, c4],
      snapshot,
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });

    const ev1 = evals.find((e) => e.identity.targetId === 'c-0001')!;
    const ev4 = evals.find((e) => e.identity.targetId === 'c-0004')!;

    // 1. Advisory Decision Memory attached to field proposals without auto-deciding any field
    expect(ev1.fieldProposals.some((fp) => fp.decisionMemoryAdvisory?.decisionKind === 'reject')).toBe(true);
    expect(ev1.fieldProposals.every((fp) => fp.humanDecision === 'pending')).toBe(true);

    // 2. Protected expression & scientific case 'p53' vs 'P53' flagged as conflict + protected
    const enProp1 = ev1.fieldProposals.find((fp) => fp.fieldKind === 'en-expression')!;
    expect(enProp1.status).toBe('conflict-flagged');
    expect(enProp1.hasConflict).toBe(true);
    expect(enProp1.isProtectedNotation).toBe(true);

    // 3. Fill-missing mode flags overwrite of existing subject-field on c-0004 as conflict
    const sfProp4 = ev4.fieldProposals.find((fp) => fp.fieldKind === 'subject-field')!;
    expect(sfProp4.status).toBe('conflict-flagged');
    expect(sfProp4.hasConflict).toBe(true);

    // 4. Independent suitability warning: human can enrich c-0001 while resolving or retaining suitability warning
    expect(ev1.suitability.classification).toBe('possibly-non-term');
    expect(ev1.suitability.independentOfEnrichment).toBe(true);
    let updatedEv1 = setSuitabilityDecision(ev1, 'retain-warning');
    expect(updatedEv1.suitability.humanDecision).toBe('retain-warning');

    // Accept ONLY 3 of 5 proposals on c-0001 (tr-expression, subject-field, definition) — leave abbreviation & en-expression untouched!
    const trProp1 = updatedEv1.fieldProposals.find((fp) => fp.fieldKind === 'tr-expression')!;
    const sfProp1 = updatedEv1.fieldProposals.find((fp) => fp.fieldKind === 'subject-field')!;
    const defProp1 = updatedEv1.fieldProposals.find((fp) => fp.fieldKind === 'definition')!;
    const abbrProp1 = updatedEv1.fieldProposals.find((fp) => fp.fieldKind === 'abbreviation')!;

    updatedEv1 = setFieldProposalDecision(updatedEv1, trProp1.proposalId, 'accept');
    updatedEv1 = setFieldProposalDecision(updatedEv1, sfProp1.proposalId, 'accept');
    updatedEv1 = setFieldProposalDecision(updatedEv1, defProp1.proposalId, 'accept');
    updatedEv1 = setFieldProposalDecision(updatedEv1, abbrProp1.proposalId, 'reject');

    const canonicalPlan = planSharedReviewCanonicalApplication({
      evaluations: [updatedEv1],
      snapshot,
    });
    expect(canonicalPlan.batchGroups).toHaveLength(1);
    // Coalesced: 1 addExpression (TR) + 1 updateConceptMetadata (subjectField + definition) = 2 ops!
    expect(canonicalPlan.totalOperationsCount).toBe(2);

    const payload = canonicalPlan.batchGroups[0]!.batchPayload;
    const approval = await makeApproval(payload);
    const applied = await evaluateChangeOnSnapshot(snapshot, payload, approval);
    if (applied.kind === 'error') {
      throw new Error(`Unexpected evaluateChangeOnSnapshot error: ${applied.result.status} — ${applied.result.reason}`);
    }
    expect(applied.kind).toBe('apply');
    if (applied.kind !== 'apply') return;

    const nextSnap = applied.nextSnapshot;
    const nextC1 = nextSnap.concepts.find((c) => c.id === 'c-0001')!;
    const nextC1Exprs = nextSnap.expressions.filter((e) => e.conceptId === 'c-0001');
    // Original protected 'p53' preserved verbatim
    expect(nextC1Exprs.some((e) => e.text === 'p53')).toBe(true);
    // Accepted TR expression added
    expect(nextC1Exprs.some((e) => e.text === 'p53 proteini' && e.language.kind === 'language' && e.language.tag === 'tr')).toBe(true);
    // Rejected abbreviation NOT added
    expect(nextC1Exprs.some((e) => e.text === 'TP53')).toBe(false);
    // Accepted subject field and definition applied cleanly
    expect(nextC1.subjectFields).toEqual(['Molecular Oncology']);
    expect(nextC1.definitions.some((d) => d.text.includes('Tumor suppressor protein p53'))).toBe(true);
  });

  it('splits large saved-lexicon canonical commits into sequential batches <= 250 ops and reconciles batch 2 against post-batch-1 snapshot', async () => {
    // 160 concepts -> > 280 ops (addExpression + updateConceptMetadata) -> must split into 2 batches (<= 250 each)
    const snapshot = buildSyntheticSavedLibrary({ count: 160 });
    const targets = await projectSavedLexiconReviewTargets(snapshot);

    const recs = targets.map((t, idx) =>
      makeProviderRecommendation({
        conceptId: t.conceptId,
        surface: t.displaySurface,
        en: t.existingEn ? null : `English equivalent ${idx + 1}`,
        tr: t.existingTr ? null : `Türkçe karşılık ${idx + 1}`,
        subjectField: t.existingSubjectFields.length === 0 ? 'Biochemistry' : null,
      }),
    );

    const evals = await buildSharedReviewEvaluationsFromSavedLexiconReview({
      recommendations: recs,
      targets,
      snapshot,
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'chatgpt-siwc',
      modelId: 'gpt-5.4-mini',
    });

    const acceptedEvals = evals.map((ev) => {
      let current = ev;
      for (const fp of ev.fieldProposals) {
        if (fp.status === 'proposed' && !fp.hasConflict) {
          current = setFieldProposalDecision(current, fp.proposalId, 'accept');
        }
      }
      return current;
    });

    const plan = planSharedReviewCanonicalApplication({
      evaluations: acceptedEvals,
      snapshot,
    });

    expect(plan.batchGroups.length).toBeGreaterThanOrEqual(2);
    for (const bg of plan.batchGroups) {
      expect(bg.batchPayload.ops.length).toBeLessThanOrEqual(250);
    }

    // Apply Batch 1
    const batch1Payload = plan.batchGroups[0]!.batchPayload;
    const res1 = await evaluateChangeOnSnapshot(
      snapshot,
      batch1Payload,
      await makeApproval(batch1Payload),
    );
    expect(res1.kind).toBe('apply');
    if (res1.kind !== 'apply') return;
    const snapAfterBatch1 = res1.nextSnapshot;

    // Reconcile Batch 2 against post-Batch-1 snapshot and apply
    const batch2Rec = reconcileSharedReviewBatchAgainstSnapshot(
      plan.batchGroups[1]!.batchPayload,
      snapAfterBatch1,
    );
    expect(batch2Rec.ok).toBe(true);
    if (!batch2Rec.ok) return;

    const res2 = await evaluateChangeOnSnapshot(
      snapAfterBatch1,
      batch2Rec.payload,
      await makeApproval(batch2Rec.payload),
    );
    expect(res2.kind).toBe('apply');
  });

  it('enforces default RAM-only zero writes, opt-in pending-proposals reload, TTL/CAS/generation isolation, separate clear actions, and crash reconciliation', async () => {
    const store = new InMemoryReviewInboxStore(NOW);
    const snapshot = buildSyntheticSavedLibrary({ count: 4 });
    const targets = await projectSavedLexiconReviewTargets(snapshot);

    const evals = await buildSharedReviewEvaluationsFromSavedLexiconReview({
      recommendations: [
        makeProviderRecommendation({
          conceptId: 'c-0001',
          surface: targets[0]!.displaySurface,
          tr: 'p53 protein karşılığı',
          subjectField: 'Genetics',
        }),
      ],
      targets: [targets[0]!],
      snapshot,
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'chatgpt-siwc',
      modelId: 'gpt-5.4-mini',
    });

    const crashBatchPayload = {
      schemaVersion: 2 as const,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: 'batch-crash-001',
      baseLibraryRevision: 1,
      ops: [
        {
          kind: 'updateConceptMetadata' as const,
          opId: 'op-crash-001',
          conceptId: 'c-0001',
          expectedRevision: 0,
          labels: [],
          subjectFields: ['Genetics'],
          definitions: [],
          notes: '',
          domainProfileIds: [],
        },
      ],
    };
    const crashBatchDigest = computeCanonicalProposalDigestSync(crashBatchPayload);
    const crashExpectedOps = buildExpectedCanonicalOpSpecs(crashBatchPayload, snapshot);

    const baseReceipt = buildCoverageReceiptFromEvaluation({
      evaluation: evals[0]!,
      queueStatus: 'completed',
      hasRetainedPendingProposals: true,
      nowIso: NOW,
      ttlDays: 7,
    });
    const receipt = attachPlannedCanonicalBatchesToReceipt({
      receipt: baseReceipt,
      targetBatchSpecs: [
        {
          batchId: 'batch-crash-001',
          canonicalProposalDigest: crashBatchDigest,
          expectedAppliedRevision: 2,
          batchTotalOpCount: 1,
          opIds: ['op-crash-001'],
          expectedOps: crashExpectedOps,
          proposalIds: [evals[0]!.fieldProposals[0]!.proposalId],
        },
      ],
      nowIso: NOW,
    });

    // 1. Default RAM-only mode refuses durable writes
    const ramAttempt = await store.writeReceiptsAndProposals({
      expectedEpoch: 0,
      receipts: [receipt],
      pendingSavedEvaluations: evals,
      nowIso: NOW,
    });
    expect(ramAttempt.ok).toBe(false);
    expect(store.getRawRowCounts()).toEqual({ receipts: 0, pending: 0 });

    // 2. Opt-in 'receipts-and-pending-proposals' persists sanitized Saved Lexicon proposals only
    const optInRes = await store.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      ttlDays: 7,
      nowIso: NOW,
    });
    expect(optInRes.ok).toBe(true);
    if (!optInRes.ok) return;

    // Discover evaluations are strictly rejected by sanitizer
    const fakeDiscoverEval: SharedReviewTargetEvaluation = {
      ...evals[0]!,
      identity: { ...evals[0]!.identity, sourceKind: 'discover-run' },
    };
    expect(sanitizeSavedEvaluationForOptInStorage(fakeDiscoverEval)).toBeNull();

    // Wrong CAS epoch is rejected
    const staleEpochRes = await store.writeReceiptsAndProposals({
      expectedEpoch: optInRes.data.storeEpoch + 99,
      receipts: [receipt],
      pendingSavedEvaluations: evals,
      nowIso: NOW,
    });
    expect(staleEpochRes.ok).toBe(false);
    if (!staleEpochRes.ok) {
      expect(staleEpochRes.errorCode).toBe('EPOCH_CONFLICT');
    }

    // Valid write succeeds (Discover eval filtered out, only saved-lexicon persisted)
    const okWrite = await store.writeReceiptsAndProposals({
      expectedEpoch: optInRes.data.storeEpoch,
      receipts: [receipt],
      pendingSavedEvaluations: [evals[0]!, fakeDiscoverEval],
      nowIso: NOW,
    });
    expect(okWrite.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });

    // 3. Reload + crash reconciliation against snapshot.batches + audit promotes 'batch-crash-001' to committed without duplicate write
    const postCrashSnapshot: LibrarySnapshot = {
      ...snapshot,
      libraryRevision: 2,
      batches: [
        {
          batchId: 'batch-crash-001',
          generation: snapshot.libraryGeneration,
          appliedRevision: 2,
          digest: crashBatchDigest,
          originSchemaVersion: 2,
          replayable: true,
        },
      ],
      audit: [
        {
          id: 'audit-crash-001',
          batchId: 'batch-crash-001',
          opId: 'op-crash-001',
          kind: 'updateConceptMetadata',
          recordIds: ['c-0001'],
          actor: 'local-user',
          approvedAt: NOW,
          appliedRevision: 2,
        },
      ],
    };

    // Negative Task A guard: legacy receipt without canonicalProposalDigest/expectedOps MUST fail closed
    const legacyReceipt = buildCoverageReceiptFromEvaluation({
      evaluation: evals[0]!,
      queueStatus: 'completed',
      committedBatchIds: ['batch-crash-001'],
      hasRetainedPendingProposals: true,
      nowIso: NOW,
      ttlDays: 7,
    });
    const reconciledLegacy = reconcileInboxReceiptsWithSnapshot({
      receipts: [legacyReceipt],
      snapshot: postCrashSnapshot,
    });
    expect(reconciledLegacy[0]!.canonicalApplicationStatus).not.toBe('committed');

    const reloadRead = await store.read({
      activeLibraryGeneration: postCrashSnapshot.libraryGeneration,
      nowIso: '2026-12-09T12:00:00.000Z',
    });
    expect(reloadRead.ok).toBe(true);
    if (!reloadRead.ok) return;
    expect(reloadRead.data.pendingEvaluations).toHaveLength(1);

    const reconciledReceipts = reconcileInboxReceiptsWithSnapshot({
      receipts: reloadRead.data.receipts,
      snapshot: postCrashSnapshot,
    });
    expect(reconciledReceipts[0]!.canonicalApplicationStatus).toBe('committed');
    expect(reconciledReceipts[0]!.appliedLibraryRevision).toBe(2);

    const reconciledPending = reconcilePendingSavedEvaluationsWithTargets({
      pendingRows: reloadRead.data.pendingEvaluations,
      currentTargets: targets,
      activeLibraryGeneration: postCrashSnapshot.libraryGeneration,
    });
    expect(reconciledPending.freshEvaluations).toHaveLength(1);

    // 4. Generation isolation (e.g. after backup restore) hides old-generation rows
    const restoredRead = await store.read({
      activeLibraryGeneration: 'gen-restored-new-99',
      nowIso: '2026-12-09T12:00:00.000Z',
    });
    expect(restoredRead.ok).toBe(true);
    if (!restoredRead.ok) return;
    expect(restoredRead.data.receipts).toHaveLength(0);
    expect(restoredRead.data.pendingEvaluations).toHaveLength(0);
    expect(restoredRead.data.discardedWrongGenerationCount).toBe(2);

    // 5. Independent deletion: clear pending proposals leaves coverage receipts intact
    const clearPropsRes = await store.clearPendingProposals(NOW);
    expect(clearPropsRes.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 0 });

    // 6. Exportable portable coverage receipt contains zero pending proposal text
    const exported = buildReviewInboxExportReceipt({
      libraryGeneration: snapshot.libraryGeneration,
      persistenceMode: 'receipts-only',
      receipts: reconciledReceipts,
      exportedAtIso: NOW,
    });
    expect(exported.receipts).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain('p53 protein karşılığı');

    // 7. TTL expiration purges old rows automatically on read
    const afterTtlRead = await store.read({
      activeLibraryGeneration: snapshot.libraryGeneration,
      nowIso: '2026-12-20T12:00:00.000Z',
    });
    expect(afterTtlRead.ok).toBe(true);
    if (!afterTtlRead.ok) return;
    expect(afterTtlRead.data.receipts).toHaveLength(0);
    expect(afterTtlRead.data.discardedExpiredCount).toBe(1);
  });
});
