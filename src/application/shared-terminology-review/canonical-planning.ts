import {
  canonicalJson,
  MAX_CHANGE_OPS_PER_BATCH,
  type ChangeOp,
  type ChangePayload,
} from '../../domain/changes';
import type { ExtractionRun } from '../../domain/extraction';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  isExpressionProtected,
  languageUseEquals,
  type ConceptDefinition,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
} from '../../domain/schema';
import type {
  CanonicalApplicationReceiptStatus,
  CanonicalTargetApplicationFieldAttribution,
  CanonicalTargetApplicationReceipt,
  FieldProposal,
  SharedReviewFieldPreviewRow,
  SharedReviewTargetEvaluation,
} from '../../domain/shared-terminology-review';
import { sha256Utf8Sync } from '../../domain/staging-collections';
import type { CurationCartItemDraft } from '../curation-cart';
import type {
  PlannedOpRecord,
  SharedReviewBatchGroup,
  SharedReviewCanonicalApplicationPlan,
  WorkingConceptPlanEntry,
  WorkingConceptPlanState,
} from './planning-contracts';

function toLanguageUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

function buildWorkingConceptPlanStates(
  snapshot: LibrarySnapshot,
): Map<string, WorkingConceptPlanEntry> {
  const workingConcepts = new Map<
    string,
    WorkingConceptPlanState & { readonly initialRevision: number }
  >();
  for (const concept of snapshot.concepts) {
    if (concept.lifecycleStatus !== 'active') continue;
    const conceptExprs = snapshot.expressions
      .filter((e) => e.conceptId === concept.id && e.lifecycleStatus === 'active')
      .map((e) => ({
        id: e.id,
        text: e.text,
        language: e.language,
        role: e.role,
        isProtected: isExpressionProtected(e, snapshot.assertions),
      }));
    workingConcepts.set(concept.id, {
      conceptId: concept.id,
      initialRevision: concept.revision,
      revision: concept.revision,
      labels: [...concept.labels],
      subjectFields: [...concept.subjectFields],
      definitions: [...concept.definitions],
      notes: concept.notes,
      domainProfileIds: [...concept.domainProfileIds],
      activeExpressions: conceptExprs,
    });
  }
  return workingConcepts;
}

interface CanonicalPlanningContext {
  readonly snapshot: LibrarySnapshot;
  readonly nowIso: string;
  readonly workingConcepts: Map<string, WorkingConceptPlanEntry>;
  readonly drafts: CurationCartItemDraft[];
  readonly skippedUnattachedProposals: FieldProposal[];
  readonly previewRows: SharedReviewFieldPreviewRow[];
  readonly affectedTargetIdSet: Set<string>;
  readonly pendingMetaOpIndexByConcept: Map<string, number>;
  getCurrentWindow: () => PlannedOpRecord[];
  flushCurrentWindow: () => void;
}

function planExistingConceptEnrichment(args: {
  readonly ctx: CanonicalPlanningContext;
  readonly evaluation: SharedReviewTargetEvaluation;
  readonly existingWorkingConcept: WorkingConceptPlanEntry;
  readonly acceptedProposals: readonly FieldProposal[];
  readonly linkProposal: FieldProposal | undefined;
  readonly span: { readonly start: number; readonly end: number };
  readonly occId: string;
  readonly acceptedEn: FieldProposal | undefined;
  readonly acceptedTr: FieldProposal | undefined;
  readonly acceptedAbbrev: FieldProposal | undefined;
  readonly acceptedSubject: FieldProposal | undefined;
  readonly acceptedDefinition: FieldProposal | undefined;
  readonly acceptedRelations: readonly FieldProposal[];
}): void {
  const {
    ctx,
    evaluation,
    existingWorkingConcept,
    acceptedProposals,
    linkProposal,
    span,
    occId,
    acceptedEn,
    acceptedTr,
    acceptedAbbrev,
    acceptedSubject,
    acceptedDefinition,
    acceptedRelations,
  } = args;
  const {
    snapshot,
    nowIso,
    workingConcepts,
    drafts,
    skippedUnattachedProposals,
    previewRows,
    affectedTargetIdSet,
    pendingMetaOpIndexByConcept,
    flushCurrentWindow,
  } = ctx;
  const currentWindow = ctx.getCurrentWindow();
  const params = { snapshot };
  void params;

  const pushToWindow = (rec: PlannedOpRecord) => {
    ctx.getCurrentWindow().push(rec);
  };
  void pushToWindow;
  void currentWindow;
      // Enriching / linking an existing active Lexicon concept with ONLY the explicitly accepted fields
      const hasExistingEn = existingWorkingConcept.activeExpressions.some(
        (e) =>
          e.language.kind === 'language' &&
          e.language.tag.startsWith('en') &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      );
      const hasExistingTr = existingWorkingConcept.activeExpressions.some(
        (e) =>
          e.language.kind === 'language' &&
          e.language.tag === 'tr' &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      );

      const exprCandidates: Array<{
        readonly proposal: FieldProposal;
        readonly text: string;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> = [];

      if (acceptedEn) {
        const text = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
        if (text) {
          exprCandidates.push({
            proposal: acceptedEn,
            text,
            lang: 'en',
            role:
              acceptedEn.expressionRole ??
              (hasExistingEn ? 'alternative' : 'preferred'),
          });
        }
      }
      if (acceptedTr) {
        const text = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
        if (text) {
          exprCandidates.push({
            proposal: acceptedTr,
            text,
            lang: 'tr',
            role:
              acceptedTr.expressionRole ??
              (hasExistingTr ? 'alternative' : 'preferred'),
          });
        }
      }
      if (acceptedAbbrev) {
        const text = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
        if (text && !exprCandidates.some((e) => e.text === text)) {
          exprCandidates.push({
            proposal: acceptedAbbrev,
            text,
            lang: acceptedAbbrev.languageTag ?? evaluation.languageTag,
            role: 'abbreviation',
          });
        }
      }

      // G01-F01: Only add evaluation.displaySurface if `linkProposal` itself was explicitly accepted
      // and no separate EN/TR/Abbrev expression proposal was accepted to carry that link.
      if (
        exprCandidates.length === 0 &&
        linkProposal &&
        evaluation.identity.sourceKind === 'discover-run'
      ) {
        exprCandidates.push({
          proposal: linkProposal,
          text: evaluation.displaySurface,
          lang: evaluation.languageTag,
          role: 'alternative',
        });
      }

      const newExprCandidates = exprCandidates.filter((exprItem) => {
        const langUse = toLanguageUse(exprItem.lang);
        return !existingWorkingConcept.activeExpressions.some(
          (e) => e.text === exprItem.text && languageUseEquals(e.language, langUse),
        );
      });

      const validRelations = acceptedRelations.filter(
        (relProp) =>
          Boolean(
            relProp.targetConceptId &&
              relProp.relationKind &&
              workingConcepts.has(relProp.targetConceptId),
          ),
      );

      const hasMetaUpdate = Boolean(acceptedSubject || acceptedDefinition);
      const canCoalesceMetaInCurrentWindow =
        hasMetaUpdate && pendingMetaOpIndexByConcept.has(existingWorkingConcept.conceptId);
      const opsNeededInCurrentWindow =
        newExprCandidates.length +
        (hasMetaUpdate ? (canCoalesceMetaInCurrentWindow ? 0 : 1) : 0) +
        validRelations.length;
      const opsNeededInFreshWindow =
        newExprCandidates.length + (hasMetaUpdate ? 1 : 0) + validRelations.length;

      if (opsNeededInFreshWindow > MAX_CHANGE_OPS_PER_BATCH) {
        skippedUnattachedProposals.push(...acceptedProposals);
        return;
      }

      if (
        ctx.getCurrentWindow().length > 0 &&
        ctx.getCurrentWindow().length + opsNeededInCurrentWindow > MAX_CHANGE_OPS_PER_BATCH
      ) {
        flushCurrentWindow();
      }

      if (linkProposal && exprCandidates.length > 0) {
        // Record the explicit concept-link authorization in previewRows alongside the linked expressions
        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: linkProposal.proposalId,
          fieldKind: linkProposal.fieldKind,
          fieldLabel: linkProposal.fieldLabel,
          beforeValue: linkProposal.originalValue,
          afterValue: (linkProposal.editedValue ?? linkProposal.proposedValue ?? '').trim(),
          operationSummary: `Link "${evaluation.displaySurface}" to concept ${existingWorkingConcept.conceptId.slice(0, 8)}`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }

      for (const exprItem of newExprCandidates) {
        const langUse = toLanguageUse(exprItem.lang);

        if (evaluation.identity.sourceKind === 'discover-run') {
          drafts.push({
            kind: 'addExpression',
            occurrenceId: occId,
            start: span.start,
            end: span.end,
            surface: exprItem.text,
            targetConceptId: existingWorkingConcept.conceptId,
            language: langUse,
            role: exprItem.role,
          });
        }

        const exprId = `expr-${evaluation.identity.targetId}-${exprItem.lang}-${exprItem.role}`;
        const addOp: ChangeOp = {
          kind: 'addExpression',
          opId: `op-add-expr-${exprId}`,
          expectedConceptRevision: existingWorkingConcept.revision,
          expression: createExpressionRecord({
            id: exprId,
            conceptId: existingWorkingConcept.conceptId,
            text: exprItem.text,
            language: langUse,
            role: exprItem.role,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `prov-${exprId}`,
            expressionId: exprId,
            kind:
              evaluation.identity.sourceKind === 'saved-lexicon'
                ? 'manual'
                : 'reviewed-candidate',
            createdAt: nowIso,
            source: null,
          }),
        };

        ctx.getCurrentWindow().push({
          op: addOp,
          targetId: evaluation.identity.targetId,
          proposalIds: [
            exprItem.proposal.proposalId,
            ...(linkProposal ? [linkProposal.proposalId] : []),
          ],
        });
        existingWorkingConcept.revision += 1;
        existingWorkingConcept.activeExpressions.push({
          id: exprId,
          text: exprItem.text,
          language: langUse,
          role: exprItem.role,
          isProtected: false,
        });

        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: exprItem.proposal.proposalId,
          fieldKind: exprItem.proposal.fieldKind,
          fieldLabel: exprItem.proposal.fieldLabel,
          beforeValue: exprItem.proposal.originalValue,
          afterValue: exprItem.text,
          operationSummary:
            exprItem.proposal.fieldKind === 'concept-link'
              ? `Link "${evaluation.displaySurface}" to concept ${existingWorkingConcept.conceptId.slice(0, 8)}`
              : `Apply ${exprItem.proposal.fieldLabel}: "${exprItem.text}"`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }

      if (acceptedSubject || acceptedDefinition) {
        const metaProposalIds: string[] = [];
        if (acceptedSubject) {
          const nextSubj = (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim();
          if (nextSubj && !existingWorkingConcept.subjectFields.includes(nextSubj)) {
            existingWorkingConcept.subjectFields = [
              ...existingWorkingConcept.subjectFields,
              nextSubj,
            ];
          }
          metaProposalIds.push(acceptedSubject.proposalId);
          previewRows.push({
            targetId: evaluation.identity.targetId,
            displaySurface: evaluation.displaySurface,
            proposalId: acceptedSubject.proposalId,
            fieldKind: acceptedSubject.fieldKind,
            fieldLabel: acceptedSubject.fieldLabel,
            beforeValue: acceptedSubject.originalValue,
            afterValue: nextSubj,
            operationSummary: `Apply ${acceptedSubject.fieldLabel}: "${nextSubj}"`,
          });
          affectedTargetIdSet.add(evaluation.identity.targetId);
        }

        if (acceptedDefinition) {
          const nextDefText = (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim();
          if (
            nextDefText &&
            !existingWorkingConcept.definitions.some((d) => d.text === nextDefText)
          ) {
            existingWorkingConcept.definitions = [
              ...existingWorkingConcept.definitions,
              {
                id: `def-${evaluation.identity.targetId}`,
                language: toLanguageUse(
                  acceptedDefinition.languageTag ?? evaluation.languageTag,
                ),
                text: nextDefText,
                evidenceIds: [],
              },
            ];
          }
          metaProposalIds.push(acceptedDefinition.proposalId);
          previewRows.push({
            targetId: evaluation.identity.targetId,
            displaySurface: evaluation.displaySurface,
            proposalId: acceptedDefinition.proposalId,
            fieldKind: acceptedDefinition.fieldKind,
            fieldLabel: acceptedDefinition.fieldLabel,
            beforeValue: acceptedDefinition.originalValue,
            afterValue: nextDefText,
            operationSummary: `Apply ${acceptedDefinition.fieldLabel}: "${nextDefText}"`,
          });
          affectedTargetIdSet.add(evaluation.identity.targetId);
        }

        // G01-F04: Coalesce compatible updateConceptMetadata operations affecting the same concept
        // within the current batch window without losing unselected values!
        const existingMetaIdx = pendingMetaOpIndexByConcept.get(
          existingWorkingConcept.conceptId,
        );
        if (existingMetaIdx !== undefined) {
          const prevRecord = ctx.getCurrentWindow()[existingMetaIdx]!;
          const prevMetaOp = prevRecord.op as Extract<
            ChangeOp,
            { kind: 'updateConceptMetadata' }
          >;
          ctx.getCurrentWindow()[existingMetaIdx] = {
            op: {
              ...prevMetaOp,
              labels: [...existingWorkingConcept.labels],
              subjectFields: [...existingWorkingConcept.subjectFields],
              definitions: [...existingWorkingConcept.definitions],
              notes: existingWorkingConcept.notes,
              domainProfileIds: [...existingWorkingConcept.domainProfileIds],
            },
            targetId: prevRecord.targetId,
            proposalIds: Array.from(
              new Set([...prevRecord.proposalIds, ...metaProposalIds]),
            ),
          };
        } else {
          const metaOp: ChangeOp = {
            kind: 'updateConceptMetadata',
            opId: `op-meta-${existingWorkingConcept.conceptId}-${evaluation.identity.targetId}`,
            conceptId: existingWorkingConcept.conceptId,
            expectedRevision: existingWorkingConcept.revision,
            labels: [...existingWorkingConcept.labels],
            subjectFields: [...existingWorkingConcept.subjectFields],
            definitions: [...existingWorkingConcept.definitions],
            notes: existingWorkingConcept.notes,
            domainProfileIds: [...existingWorkingConcept.domainProfileIds],
          };
          pendingMetaOpIndexByConcept.set(
            existingWorkingConcept.conceptId,
            ctx.getCurrentWindow().length,
          );
          ctx.getCurrentWindow().push({
            op: metaOp,
            targetId: evaluation.identity.targetId,
            proposalIds: metaProposalIds,
          });
          existingWorkingConcept.revision += 1;
        }
      }

      // G01-F01: Only apply accepted 'relation' proposals (never rejected or deferred relations)
      for (const relProp of validRelations) {
        const targetConceptId = relProp.targetConceptId!;
        const relationKind = relProp.relationKind!;
        const relId = `rel-${existingWorkingConcept.conceptId}-${relationKind}-${targetConceptId}`;
        ctx.getCurrentWindow().push({
          op: {
            kind: 'upsertRelation',
            opId: `op-rel-${relId}`,
            relation: {
              id: relId,
              fromConceptId: existingWorkingConcept.conceptId,
              toConceptId: targetConceptId,
              kind: relationKind,
              evidenceIds: [],
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            expectedRecord: null,
          },
          targetId: evaluation.identity.targetId,
          proposalIds: [relProp.proposalId],
        });
        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: relProp.proposalId,
          fieldKind: relProp.fieldKind,
          fieldLabel: relProp.fieldLabel,
          beforeValue: relProp.originalValue,
          afterValue: (relProp.editedValue ?? relProp.proposedValue ?? '').trim(),
          operationSummary: `Link relation (${relationKind}) to ${targetConceptId.slice(0, 8)}`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }
}

function planNewConceptCreation(args: {
  readonly ctx: CanonicalPlanningContext;
  readonly evaluation: SharedReviewTargetEvaluation;
  readonly acceptedProposals: readonly FieldProposal[];
  readonly span: { readonly start: number; readonly end: number };
  readonly occId: string;
  readonly acceptedEn: FieldProposal | undefined;
  readonly acceptedTr: FieldProposal | undefined;
  readonly acceptedAbbrev: FieldProposal | undefined;
  readonly acceptedSubject: FieldProposal | undefined;
  readonly acceptedDefinition: FieldProposal | undefined;
}): void {
  const {
    ctx,
    evaluation,
    acceptedProposals,
    span,
    occId,
    acceptedEn,
    acceptedTr,
    acceptedAbbrev,
    acceptedSubject,
    acceptedDefinition,
  } = args;
  const {
    nowIso,
    workingConcepts,
    drafts,
    skippedUnattachedProposals,
    previewRows,
    affectedTargetIdSet,
    flushCurrentWindow,
  } = ctx;
    // Creating a new Lexicon concept from the accepted field proposals on a Discover candidate.
    // G01-F01: Do NOT implicitly create a concept or add an unapproved primary expression merely
    // because a metadata field (subject-field or definition) was accepted!
    // Creating a new concept requires at least one explicitly accepted expression proposal
    // (acceptedEn, acceptedTr, or acceptedAbbrev).
    const primaryProposal =
      (evaluation.languageTag === 'tr' ? acceptedTr ?? acceptedEn : acceptedEn ?? acceptedTr) ??
      acceptedAbbrev;

    if (!primaryProposal) {
      // No target concept was linked and no primary expression proposal was accepted:
      // record accepted metadata proposals as skipped/unattached rather than fabricating an unapproved concept!
      skippedUnattachedProposals.push(...acceptedProposals);
      return;
    }

    const primarySurface = (primaryProposal.editedValue ?? primaryProposal.proposedValue ?? '').trim();
    if (!primarySurface) {
      skippedUnattachedProposals.push(...acceptedProposals);
      return;
    }
    const primaryLang: LanguageTag =
      primaryProposal.languageTag ?? evaluation.languageTag;
    const primaryRole: ExpressionRole =
      primaryProposal.expressionRole ?? 'preferred';

    const subjectFieldText = acceptedSubject
      ? (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim()
      : '';
    const definitionText = acceptedDefinition
      ? (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim()
      : '';

    const secondaryExprs: Array<{
      readonly proposal: FieldProposal;
      readonly text: string;
      readonly lang: LanguageTag;
      readonly role: ExpressionRole;
    }> = [];

    if (acceptedEn && acceptedEn.proposalId !== primaryProposal.proposalId) {
      const enText = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
      if (enText && (enText !== primarySurface || primaryLang !== 'en')) {
        secondaryExprs.push({
          proposal: acceptedEn,
          text: enText,
          lang: 'en',
          role: acceptedEn.expressionRole ?? 'preferred',
        });
      }
    }
    if (acceptedTr && acceptedTr.proposalId !== primaryProposal.proposalId) {
      const trText = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
      if (trText && (trText !== primarySurface || primaryLang !== 'tr')) {
        secondaryExprs.push({
          proposal: acceptedTr,
          text: trText,
          lang: 'tr',
          role: acceptedTr.expressionRole ?? 'preferred',
        });
      }
    }
    if (acceptedAbbrev && acceptedAbbrev.proposalId !== primaryProposal.proposalId) {
      const abbrevText = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
      if (
        abbrevText &&
        abbrevText !== primarySurface &&
        !secondaryExprs.some((s) => s.text === abbrevText)
      ) {
        secondaryExprs.push({
          proposal: acceptedAbbrev,
          text: abbrevText,
          lang: acceptedAbbrev.languageTag ?? evaluation.languageTag,
          role: 'abbreviation',
        });
      }
    }

    // Keep createConcept and its immediate secondary expressions in the same atomic batch window
    const neededNewConceptOps = 1 + secondaryExprs.length;
    if (neededNewConceptOps > MAX_CHANGE_OPS_PER_BATCH) {
      skippedUnattachedProposals.push(...acceptedProposals);
      return;
    }
    if (
      ctx.getCurrentWindow().length > 0 &&
      ctx.getCurrentWindow().length + neededNewConceptOps > MAX_CHANGE_OPS_PER_BATCH
    ) {
      flushCurrentWindow();
    }

    drafts.push({
      kind: 'createConcept',
      occurrenceId: occId,
      start: span.start,
      end: span.end,
      surface: primarySurface,
      language: toLanguageUse(primaryLang),
      role: primaryRole,
      ...(subjectFieldText ? { subjectField: subjectFieldText } : {}),
      ...(evaluation.sourceRecommendation?.homonymOverrideReason
        ? { homonymOverrideReason: evaluation.sourceRecommendation.homonymOverrideReason }
        : {}),
    });

    const conceptId = `concept-${evaluation.identity.targetId}`;
    const firstExprId = `expr-primary-${evaluation.identity.targetId}`;
    const initialDefinitions: ConceptDefinition[] = definitionText
      ? [
          {
            id: `def-${evaluation.identity.targetId}`,
            language: toLanguageUse(acceptedDefinition?.languageTag ?? primaryLang),
            text: definitionText,
            evidenceIds: [],
          },
        ]
      : [];

    const conceptRecord = createConceptRecord({
      id: conceptId,
      subjectFields: subjectFieldText ? [subjectFieldText] : [],
      definitions: initialDefinitions,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const createProposalIds = [
      primaryProposal.proposalId,
      ...(acceptedSubject ? [acceptedSubject.proposalId] : []),
      ...(acceptedDefinition ? [acceptedDefinition.proposalId] : []),
    ];

    ctx.getCurrentWindow().push({
      op: {
        kind: 'createConcept',
        opId: `op-create-${conceptId}`,
        concept: conceptRecord,
        firstExpression: createExpressionRecord({
          id: firstExprId,
          conceptId,
          text: primarySurface,
          language: toLanguageUse(primaryLang),
          role: primaryRole,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
        provenance: createProvenanceRecord({
          id: `prov-${firstExprId}`,
          expressionId: firstExprId,
          kind: 'reviewed-candidate',
          createdAt: nowIso,
          source: null,
        }),
      },
      targetId: evaluation.identity.targetId,
      proposalIds: createProposalIds,
    });

    previewRows.push({
      targetId: evaluation.identity.targetId,
      displaySurface: evaluation.displaySurface,
      proposalId: primaryProposal.proposalId,
      fieldKind: primaryProposal.fieldKind,
      fieldLabel: primaryProposal.fieldLabel,
      beforeValue: primaryProposal.originalValue,
      afterValue: primarySurface,
      operationSummary: `Apply ${primaryProposal.fieldLabel}: "${primarySurface}"`,
    });
    if (acceptedSubject && subjectFieldText) {
      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: acceptedSubject.proposalId,
        fieldKind: acceptedSubject.fieldKind,
        fieldLabel: acceptedSubject.fieldLabel,
        beforeValue: acceptedSubject.originalValue,
        afterValue: subjectFieldText,
        operationSummary: `Apply ${acceptedSubject.fieldLabel}: "${subjectFieldText}"`,
      });
    }
    if (acceptedDefinition && definitionText) {
      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: acceptedDefinition.proposalId,
        fieldKind: acceptedDefinition.fieldKind,
        fieldLabel: acceptedDefinition.fieldLabel,
        beforeValue: acceptedDefinition.originalValue,
        afterValue: definitionText,
        operationSummary: `Apply ${acceptedDefinition.fieldLabel}: "${definitionText}"`,
      });
    }
    affectedTargetIdSet.add(evaluation.identity.targetId);

    // G01-F04: In evaluateChangeOnSnapshot / applyCoreChangeOp, createConcept creates the concept
    // at revision 0 (`concept.revision === 0`), so the first subsequent addExpression must use
    // `expectedConceptRevision: 0` and increments it by 1 on each addExpression!
    let nextConceptRevision = 0;

    for (const sec of secondaryExprs) {
      const secExprId = `expr-sec-${evaluation.identity.targetId}-${sec.lang}-${sec.role}`;
      ctx.getCurrentWindow().push({
        op: {
          kind: 'addExpression',
          opId: `op-add-${secExprId}`,
          expectedConceptRevision: nextConceptRevision,
          expression: createExpressionRecord({
            id: secExprId,
            conceptId,
            text: sec.text,
            language: toLanguageUse(sec.lang),
            role: sec.role,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `prov-${secExprId}`,
            expressionId: secExprId,
            kind: 'reviewed-candidate',
            createdAt: nowIso,
            source: null,
          }),
        },
        targetId: evaluation.identity.targetId,
        proposalIds: [sec.proposal.proposalId],
      });
      nextConceptRevision += 1;

      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: sec.proposal.proposalId,
        fieldKind: sec.proposal.fieldKind,
        fieldLabel: sec.proposal.fieldLabel,
        beforeValue: sec.proposal.originalValue,
        afterValue: sec.text,
        operationSummary: `Apply ${sec.proposal.fieldLabel}: "${sec.text}"`,
      });
    }

    workingConcepts.set(conceptId, {
      conceptId,
      initialRevision: 0,
      revision: nextConceptRevision,
      labels: [],
      subjectFields: subjectFieldText ? [subjectFieldText] : [],
      definitions: initialDefinitions,
      notes: '',
      domainProfileIds: [],
      activeExpressions: [
        {
          id: firstExprId,
          text: primarySurface,
          language: toLanguageUse(primaryLang),
          role: primaryRole,
          isProtected: false,
        },
        ...secondaryExprs.map((s, idx) => ({
          id: `expr-sec-${evaluation.identity.targetId}-${s.lang}-${s.role}-${idx}`,
          text: s.text,
          language: toLanguageUse(s.lang),
          role: s.role,
          isProtected: false,
        })),
      ],
    });
}

function emitBoundedChangeBatches(
  batchWindows: readonly (readonly PlannedOpRecord[])[],
  snapshot: LibrarySnapshot,
): {
  readonly changeBatches: ChangePayload[];
  readonly batchGroups: SharedReviewBatchGroup[];
  readonly totalOperationsCount: number;
} {
  // Emit one bounded ChangePayload batch (<= 250 operations) per atomic batchWindow
  const changeBatches: ChangePayload[] = [];
  const batchGroups: SharedReviewBatchGroup[] = [];
  let totalOperationsCount = 0;

  for (let windowIdx = 0; windowIdx < batchWindows.length; windowIdx += 1) {
    const slice = batchWindows[windowIdx]!;
    totalOperationsCount += slice.length;
    const batchIdx = windowIdx + 1;
    const batchPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: `shared-review-batch-${batchIdx}-${snapshot.libraryRevision}`,
      baseLibraryRevision: snapshot.libraryRevision + (batchIdx - 1),
      ops: slice.map((r) => r.op),
    };
    changeBatches.push(batchPayload);
    const targetOpSpecs: Record<
      string,
      { opIds: string[]; proposalIds: string[] }
    > = {};
    for (const rec of slice) {
      const entry =
        targetOpSpecs[rec.targetId] ??
        (targetOpSpecs[rec.targetId] = { opIds: [], proposalIds: [] });
      if (!entry.opIds.includes(rec.op.opId)) {
        entry.opIds.push(rec.op.opId);
      }
      for (const pid of rec.proposalIds) {
        if (!entry.proposalIds.includes(pid)) {
          entry.proposalIds.push(pid);
        }
      }
    }
    batchGroups.push({
      batchPayload,
      targetIds: Array.from(new Set(slice.map((r) => r.targetId))),
      proposalIds: Array.from(new Set(slice.flatMap((r) => r.proposalIds))),
      targetOpSpecs,
    });
  }
  return { changeBatches, batchGroups, totalOperationsCount };
}

export function computeSharedReviewResponseDigest(
  evaluation: SharedReviewTargetEvaluation,
): string {
  return sha256Utf8Sync(
    canonicalJson({
      targetId: evaluation.identity.targetId,
      contentDigest: evaluation.identity.contentDigest,
      providerId: evaluation.providerId,
      modelId: evaluation.modelId,
      objective: evaluation.objective,
      deepReview: evaluation.deepReview,
      suitabilityClassification: evaluation.suitability.classification,
      fieldProposals: evaluation.fieldProposals.map((fp) => ({
        proposalId: fp.proposalId,
        fieldKind: fp.fieldKind,
        status: fp.status,
        proposedValue: fp.proposedValue,
      })),
    }),
  );
}

/**
 * Builds non-canonical session commit receipts (`CanonicalTargetApplicationReceipt[]`)
 * capturing AI review attribution (`attributionKind: 'shared-ai-review'`, `providerId`,
 * `modelId`, `responseDigest`, and per-proposal `fieldOrigins`) linked to canonical
 * `batchId` and `targetId` without modifying Canonical Schema v2 `Provenance` records
 * or storing raw prompts, raw AI responses, or PII.
 */
export function buildCanonicalTargetApplicationReceipts(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly batchGroups: readonly SharedReviewBatchGroup[];
  readonly status?: CanonicalApplicationReceiptStatus;
  readonly appliedLibraryGeneration?: string;
  readonly appliedLibraryRevision?: number;
  readonly committedOpIdsByBatchId?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly reason?: string;
  readonly responseDigestsByTargetId?: ReadonlyMap<string, string>;
}): readonly CanonicalTargetApplicationReceipt[] {
  const evalByTargetId = new Map<string, SharedReviewTargetEvaluation>();
  for (const ev of params.evaluations) {
    evalByTargetId.set(ev.identity.targetId, ev);
  }

  const status: CanonicalApplicationReceiptStatus = params.status ?? 'approved-pending-commit';
  const isCommittedStatus = status === 'committed' || status === 'partial-commit';
  const receipts: CanonicalTargetApplicationReceipt[] = [];

  for (const group of params.batchGroups) {
    const batchId = group.batchPayload.batchId;
    const committedOpSet = params.committedOpIdsByBatchId?.get(batchId);
    const batchLibraryGeneration =
      params.appliedLibraryGeneration ?? group.batchPayload.libraryGeneration;

    for (const targetId of group.targetIds) {
      const evaluation = evalByTargetId.get(targetId);
      const spec = group.targetOpSpecs?.[targetId];
      const plannedOpIds = spec?.opIds ?? [];
      const boundCommittedOpIds = isCommittedStatus
        ? committedOpSet
          ? plannedOpIds.filter((opId) => committedOpSet.has(opId))
          : [...plannedOpIds]
        : undefined;

      // Never emit a 'committed' receipt for a target with zero committed ops when op binding is enforced
      if (isCommittedStatus && committedOpSet && (!boundCommittedOpIds || boundCommittedOpIds.length === 0)) {
        continue;
      }

      const appliedProposalIds =
        isCommittedStatus || status === 'approved-pending-commit' || status === 'staged'
          ? (spec?.proposalIds ?? [])
          : [];
      const proposalById = new Map(
        (evaluation?.fieldProposals ?? []).map((fp) => [fp.proposalId, fp]),
      );

      const fieldOrigins: CanonicalTargetApplicationFieldAttribution[] = [];
      for (const proposalId of appliedProposalIds) {
        const fp = proposalById.get(proposalId);
        if (!fp) continue;
        const usedEditedValue =
          fp.humanDecision === 'edit' ||
          (fp.humanDecision === 'accept' &&
            !fp.proposedValue?.trim() &&
            Boolean(fp.editedValue?.trim()));
        fieldOrigins.push({
          proposalId,
          fieldKind: fp.fieldKind,
          fieldOrigin: usedEditedValue ? 'human-edited' : 'shared-ai-review',
        });
      }

      const responseDigest =
        params.responseDigestsByTargetId?.get(targetId) ??
        (evaluation ? computeSharedReviewResponseDigest(evaluation) : undefined);

      receipts.push({
        targetId,
        status,
        batchId,
        ...(isCommittedStatus && batchLibraryGeneration
          ? { appliedLibraryGeneration: batchLibraryGeneration }
          : {}),
        ...(isCommittedStatus && params.appliedLibraryRevision !== undefined
          ? { appliedLibraryRevision: params.appliedLibraryRevision }
          : {}),
        ...(boundCommittedOpIds && boundCommittedOpIds.length > 0
          ? { committedOpIds: boundCommittedOpIds }
          : {}),
        appliedProposalIds: [...appliedProposalIds],
        ...(params.reason ? { reason: params.reason } : {}),
        nonCanonicalSessionRecord: true,
        ...(evaluation
          ? {
              attributionKind: 'shared-ai-review' as const,
              providerId: evaluation.providerId,
              modelId: evaluation.modelId,
              ...(responseDigest ? { responseDigest } : {}),
              ...(fieldOrigins.length > 0 ? { fieldOrigins } : {}),
            }
          : {}),
      });
    }
  }

  return receipts;
}

/**
 * Binds non-canonical session `CanonicalTargetApplicationReceipt[]` for a Shared AI
 * Terminology Review batch to the actual committed canonical operations, `libraryGeneration`,
 * and `libraryRevision` returned by `applyChange`, or marks affected targets as
 * `failed-or-cancelled` / `stale-revision` without revision/op claims when commit fails.
 */
export function finalizeCanonicalTargetApplicationReceiptsForBatchCommit(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly batchGroup: SharedReviewBatchGroup;
  readonly committedPayload?: ChangePayload;
  readonly applyStatus: 'applied' | 'conflict' | 'rejected' | 'replay' | 'cancelled';
  readonly appliedLibraryRevision?: number;
  readonly reason?: string;
  readonly responseDigestsByTargetId?: ReadonlyMap<string, string>;
}): readonly CanonicalTargetApplicationReceipt[] {
  if (params.applyStatus === 'applied') {
    const payload = params.committedPayload ?? params.batchGroup.batchPayload;
    const committedOpIdsByBatchId = new Map<string, ReadonlySet<string>>([
      [params.batchGroup.batchPayload.batchId, new Set(payload.ops.map((op) => op.opId))],
    ]);
    return buildCanonicalTargetApplicationReceipts({
      evaluations: params.evaluations,
      batchGroups: [params.batchGroup],
      status: 'committed',
      appliedLibraryGeneration: payload.libraryGeneration,
      appliedLibraryRevision: params.appliedLibraryRevision,
      committedOpIdsByBatchId,
      responseDigestsByTargetId: params.responseDigestsByTargetId,
    });
  }

  const failedStatus: CanonicalApplicationReceiptStatus =
    params.applyStatus === 'conflict' ? 'stale-revision' : 'failed-or-cancelled';
  return buildCanonicalTargetApplicationReceipts({
    evaluations: params.evaluations,
    batchGroups: [params.batchGroup],
    status: failedStatus,
    reason:
      params.reason ??
      `Canonical batch ${params.batchGroup.batchPayload.batchId} did not commit (status: ${params.applyStatus}).`,
    responseDigestsByTargetId: params.responseDigestsByTargetId,
  });
}

/**
 * Translates accepted/edited field proposals on SharedReviewTargetEvaluations into:
 * 1) CurationCartItemDraft[] for Discover's staged cart
 * 2) Canonical v2 ChangePayload[] batches (<= 250 actual ops per batch) that preserve selective
 *    field-level approvals, coalesce metadata updates on the same concept without losing
 *    unselected array members, and enforce strict field decision integrity (G01-F01 & G01-F04):
 *    - Never falls back to sourceRecommendation.targetConceptId when concept-link is not accepted.
 *    - Rejecting or deferring a concept-link or relation prevents that relationship from being applied.
 *    - Never implicitly creates a concept or adds an unapproved primary expression merely because
 *      a metadata field (subject-field or definition) was accepted.
 *    - Ensures previewRows, drafts, and changeBatches represent the exact same authorized field selections.
 */
export function planSharedReviewCanonicalApplication(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly run?: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
  readonly nowIso?: string;
}): SharedReviewCanonicalApplicationPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const drafts: CurationCartItemDraft[] = [];
  const phrasebankItems: Array<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }> = [];
  const rejectedTargetIds: string[] = [];
  const skippedUnattachedProposals: FieldProposal[] = [];
  const previewRows: SharedReviewFieldPreviewRow[] = [];
  const affectedTargetIdSet = new Set<string>();

  const workingConcepts = buildWorkingConceptPlanStates(params.snapshot);

  const batchWindows: PlannedOpRecord[][] = [];
  let currentWindow: PlannedOpRecord[] = [];
  const pendingMetaOpIndexByConcept = new Map<string, number>();

  const flushCurrentWindow = () => {
    if (currentWindow.length > 0) {
      batchWindows.push(currentWindow);
      currentWindow = [];
      pendingMetaOpIndexByConcept.clear();
    }
  };

  const ctx: CanonicalPlanningContext = {
    snapshot: params.snapshot,
    nowIso,
    workingConcepts,
    drafts,
    skippedUnattachedProposals,
    previewRows,
    affectedTargetIdSet,
    pendingMetaOpIndexByConcept,
    getCurrentWindow: () => currentWindow,
    flushCurrentWindow,
  };

  for (const evaluation of params.evaluations) {
    if (evaluation.suitability.humanDecision === 'reject-session') {
      rejectedTargetIds.push(evaluation.identity.targetId);
      continue;
    }

    if (evaluation.suitability.humanDecision === 'route-phrasebank') {
      phrasebankItems.push({
        targetId: evaluation.identity.targetId,
        surface: evaluation.displaySurface,
        rationale: evaluation.suitability.rationale,
      });
    }

    const acceptedProposals = evaluation.fieldProposals.filter(
      (fp) =>
        (fp.humanDecision === 'accept' || fp.humanDecision === 'edit') &&
        Boolean((fp.editedValue ?? fp.proposedValue)?.trim()),
    );

    if (acceptedProposals.length === 0) {
      continue;
    }

    if (
      evaluation.identity.libraryGeneration &&
      evaluation.identity.libraryGeneration !== params.snapshot.libraryGeneration
    ) {
      skippedUnattachedProposals.push(...acceptedProposals);
      continue;
    }

    const span = evaluation.identity.representativeSpan ?? { start: 0, end: 0 };
    const occId = evaluation.representativeOccurrenceId || `occ-${evaluation.identity.targetId}`;

    const linkProposal = acceptedProposals.find((fp) => fp.fieldKind === 'concept-link');
    const explicitTargetConceptId =
      evaluation.identity.sourceKind === 'saved-lexicon'
        ? evaluation.identity.targetId
        : linkProposal?.targetConceptId;

    const existingWorkingConcept = explicitTargetConceptId
      ? workingConcepts.get(explicitTargetConceptId)
      : undefined;

    if (evaluation.identity.sourceKind === 'saved-lexicon') {
      if (
        !existingWorkingConcept ||
        (evaluation.identity.conceptRevision !== undefined &&
          existingWorkingConcept.initialRevision !== evaluation.identity.conceptRevision)
      ) {
        skippedUnattachedProposals.push(...acceptedProposals);
        continue;
      }
    }

    const acceptedEn = acceptedProposals.find((fp) => fp.fieldKind === 'en-expression');
    const acceptedTr = acceptedProposals.find((fp) => fp.fieldKind === 'tr-expression');
    const acceptedAbbrev = acceptedProposals.find((fp) => fp.fieldKind === 'abbreviation');
    const acceptedSubject = acceptedProposals.find((fp) => fp.fieldKind === 'subject-field');
    const acceptedDefinition = acceptedProposals.find((fp) => fp.fieldKind === 'definition');
    const acceptedRelations = acceptedProposals.filter((fp) => fp.fieldKind === 'relation');

    if (existingWorkingConcept) {
      planExistingConceptEnrichment({
        ctx,
        evaluation,
        existingWorkingConcept,
        acceptedProposals,
        linkProposal,
        span,
        occId,
        acceptedEn,
        acceptedTr,
        acceptedAbbrev,
        acceptedSubject,
        acceptedDefinition,
        acceptedRelations,
      });
      continue;
    }

    planNewConceptCreation({
      ctx,
      evaluation,
      acceptedProposals,
      span,
      occId,
      acceptedEn,
      acceptedTr,
      acceptedAbbrev,
      acceptedSubject,
      acceptedDefinition,
    });
  }

  flushCurrentWindow();

  const { changeBatches, batchGroups, totalOperationsCount } = emitBoundedChangeBatches(
    batchWindows,
    params.snapshot,
  );

  const targetApplicationReceipts = buildCanonicalTargetApplicationReceipts({
    evaluations: params.evaluations,
    batchGroups,
    status: 'approved-pending-commit',
  });

  return {
    drafts,
    changeBatches,
    batchGroups,
    phrasebankItems,
    rejectedTargetIds,
    skippedUnattachedProposals,
    previewRows,
    affectedTargetIds: Array.from(affectedTargetIdSet),
    totalOperationsCount,
    targetApplicationReceipts,
  };
}
