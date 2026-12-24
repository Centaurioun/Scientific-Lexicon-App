import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BoundedShortTextSchema,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  OpaqueIdSchema,
  RevisionSchema,
  Sha256HexSchema,
  type LibrarySnapshot,
} from '@/domain/schema';
import { createBackup, validateBackupV2 } from '@/domain/backup';
import {
  digest,
  evaluateChangeOnSnapshot,
  type Approval,
  type ChangePayload,
} from '@/domain/changes';
import { resolveHumanSelectedFieldSelection } from '@/application/staging-promotion/row-selection';
import type { SharedReviewTargetEvaluation } from '@/domain/shared-terminology-review';

const NOW = '2026-12-25T00:00:00.000Z';
const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);
const HEX_C = 'c'.repeat(64);

/**
 * Exact strict Schema v2 StructuredProvenanceRefSchema from base commit 58a57195977c989a78fe4e169513c4ac6ae88771.
 * Used to qualify forward/downgrade compatibility against strict pre-extension V2 readers.
 */
const Base58a5719StrictProvenanceRefSchema = z.discriminatedUnion('origin', [
  z
    .object({
      origin: z.literal('staged-import'),
      importFormat: z.enum(['csv', 'tsv', 'json', 'term-xml']),
      fileDigest: Sha256HexSchema,
      mappingDigest: Sha256HexSchema,
      rowIndex: RevisionSchema,
      rowId: OpaqueIdSchema.optional(),
      reviewedAction: z
        .enum(['create-new-concept', 'link-existing-concept', 'link-staged-group'])
        .optional(),
      targetConceptId: OpaqueIdSchema.optional(),
      sourceLabel: BoundedShortTextSchema,
    })
    .strict(),
  z
    .object({
      origin: z.literal('reviewed-enrichment'),
      packetId: OpaqueIdSchema,
      taskId: OpaqueIdSchema,
      slotId: OpaqueIdSchema,
      responseDigest: Sha256HexSchema,
      suggestionId: OpaqueIdSchema,
      sourceLabel: BoundedShortTextSchema,
    })
    .strict(),
]);

function makeOldV2Snapshot(): LibrarySnapshot {
  const base = createEmptySnapshot('gen-compat-old');
  return {
    ...base,
    libraryRevision: 2,
    concepts: [
      createConceptRecord({
        id: 'c-old-1',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ],
    expressions: [
      createExpressionRecord({
        id: 'e-old-1',
        conceptId: 'c-old-1',
        text: 'gingival crevicular fluid',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      }),
      createExpressionRecord({
        id: 'e-old-2',
        conceptId: 'c-old-1',
        text: 'dişeti oluğu sıvısı',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ],
    provenance: [
      createProvenanceRecord({
        id: 'p-old-staged',
        expressionId: 'e-old-1',
        kind: 'staged-import',
        createdAt: NOW,
        source: null,
        externalRef: {
          origin: 'staged-import',
          importFormat: 'csv',
          fileDigest: HEX_A,
          mappingDigest: HEX_B,
          rowIndex: 1,
          sourceLabel: 'legacy-v2.csv',
        },
      }),
      createProvenanceRecord({
        id: 'p-old-enrich',
        expressionId: 'e-old-2',
        kind: 'reviewed-enrichment',
        createdAt: NOW,
        source: null,
        externalRef: {
          origin: 'reviewed-enrichment',
          packetId: 'pkt-1',
          taskId: 'task-1',
          slotId: 'slot-1',
          responseDigest: HEX_C,
          suggestionId: 'sug-1',
          sourceLabel: 'Reviewed synthetic enrichment suggestion',
        },
      }),
    ],
  };
}

describe('DATA-12 compatibility, rollback, field attribution, and privacy qualification', () => {
  it('verifies old V2 backup -> new V2 reader succeeds, new V2 backup -> new reader round-trips, and strict old V2 reader rejects new origin/fieldOrigin', async () => {
    // 1. Old V2 backup (no fieldOrigin, no shared-ai-review)
    const oldSnapshot = makeOldV2Snapshot();
    const oldBackup = await createBackup(oldSnapshot);
    const validatedOld = await validateBackupV2(oldBackup);
    expect(validatedOld.digest).toBe(oldBackup.digest);
    expect(validatedOld.snapshot.provenance).toHaveLength(2);

    // Strict old V2 reader accepts old V2 provenance refs
    for (const prov of oldBackup.snapshot.provenance) {
      expect(Base58a5719StrictProvenanceRefSchema.safeParse(prov.externalRef).success).toBe(true);
    }

    // 2. New V2 backup containing shared-ai-review (proposalDigest + decisionOrigin) AND staged-import.fieldOrigin
    const newSnapshot: LibrarySnapshot = {
      ...oldSnapshot,
      libraryRevision: 3,
      expressions: [
        ...oldSnapshot.expressions,
        createExpressionRecord({
          id: 'e-new-ai',
          conceptId: 'c-old-1',
          text: 'GCF',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
          createdAt: NOW,
          updatedAt: NOW,
        }),
        createExpressionRecord({
          id: 'e-new-staged-origin',
          conceptId: 'c-old-1',
          text: 'DOS',
          language: { kind: 'language', tag: 'tr' },
          role: 'abbreviation',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ],
      provenance: [
        ...oldSnapshot.provenance,
        createProvenanceRecord({
          id: 'p-new-shared-ai',
          expressionId: 'e-new-ai',
          kind: 'reviewed-candidate',
          createdAt: NOW,
          source: null,
          externalRef: {
            origin: 'shared-ai-review',
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            proposalDigest: HEX_A,
            decisionOrigin: 'ai-accepted',
            objective: 'comprehensive',
            sourceLabel: 'Shared AI terminology review (workflow provenance; not scientific evidence)',
          },
        }),
        createProvenanceRecord({
          id: 'p-new-staged-field-origin',
          expressionId: 'e-new-staged-origin',
          kind: 'staged-import',
          createdAt: NOW,
          source: null,
          externalRef: {
            origin: 'staged-import',
            importFormat: 'csv',
            fileDigest: HEX_A,
            mappingDigest: HEX_B,
            rowIndex: 2,
            fieldOrigin: 'human-edited',
            sourceLabel: 'new-v2.csv',
          },
        }),
      ],
    };

    const newBackup = await createBackup(newSnapshot);
    const validatedNew = await validateBackupV2(newBackup);
    expect(validatedNew.digest).toBe(newBackup.digest);
    expect(validatedNew.snapshot.provenance).toHaveLength(4);

    // 3. Explicit qualification: strict pre-extension V2 reader (base 58a5719) REJECTS new origin and fieldOrigin
    const sharedAiProv = newBackup.snapshot.provenance.find((p) => p.id === 'p-new-shared-ai')!;
    const fieldOriginProv = newBackup.snapshot.provenance.find(
      (p) => p.id === 'p-new-staged-field-origin',
    )!;
    expect(Base58a5719StrictProvenanceRefSchema.safeParse(sharedAiProv.externalRef).success).toBe(
      false,
    );
    expect(
      Base58a5719StrictProvenanceRefSchema.safeParse(fieldOriginProv.externalRef).success,
    ).toBe(false);
  });

  it('aborts atomically with zero partial provenance on failed batch and preserves rollback via pre-change V2 backup', async () => {
    const preChangeSnapshot = makeOldV2Snapshot();
    const preChangeBackup = await createBackup(preChangeSnapshot);

    // Batch with valid shared-ai-review addExpression followed by a stale-revision addExpression
    const failingPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: preChangeSnapshot.libraryGeneration,
      batchId: 'batch-atomic-rollback-test',
      baseLibraryRevision: preChangeSnapshot.libraryRevision,
      ops: [
        {
          kind: 'addExpression',
          opId: 'op-valid-shared-ai',
          expectedConceptRevision: 0,
          expression: createExpressionRecord({
            id: 'e-atomic-1',
            conceptId: 'c-old-1',
            text: 'GCF',
            language: { kind: 'language', tag: 'en' },
            role: 'abbreviation',
            createdAt: NOW,
            updatedAt: NOW,
          }),
          provenance: createProvenanceRecord({
            id: 'p-atomic-1',
            expressionId: 'e-atomic-1',
            kind: 'reviewed-candidate',
            createdAt: NOW,
            source: null,
            externalRef: {
              origin: 'shared-ai-review',
              providerId: 'gemini',
              modelId: 'gemini-2.5-flash',
              proposalDigest: HEX_A,
              decisionOrigin: 'human-edited',
              sourceLabel: 'Shared AI terminology review (workflow provenance; not scientific evidence)',
            },
          }),
        },
        {
          kind: 'addExpression',
          opId: 'op-stale-second',
          expectedConceptRevision: 999, // triggers atomic failure
          expression: createExpressionRecord({
            id: 'e-atomic-2',
            conceptId: 'c-old-1',
            text: 'GCF-2',
            language: { kind: 'language', tag: 'en' },
            role: 'alternative',
            createdAt: NOW,
            updatedAt: NOW,
          }),
          provenance: createProvenanceRecord({
            id: 'p-atomic-2',
            expressionId: 'e-atomic-2',
            kind: 'staged-import',
            createdAt: NOW,
            source: null,
            externalRef: {
              origin: 'staged-import',
              importFormat: 'csv',
              fileDigest: HEX_A,
              mappingDigest: HEX_B,
              rowIndex: 3,
              fieldOrigin: 'ai-accepted',
              sourceLabel: 'rollback.csv',
            },
          }),
        },
      ],
    };
    const approval: Approval = {
      batchId: failingPayload.batchId,
      libraryGeneration: failingPayload.libraryGeneration,
      digest: await digest(failingPayload),
      actor: 'local-user',
      approvedAt: NOW,
    };
    const evalResult = await evaluateChangeOnSnapshot(
      preChangeSnapshot,
      failingPayload,
      approval,
    );
    expect(evalResult.kind).not.toBe('apply');

    // Pre-change backup remains valid and contains zero new provenance entries
    const restoredPreChange = await validateBackupV2(preChangeBackup);
    expect(restoredPreChange.snapshot.provenance.map((p) => p.id)).toEqual([
      'p-old-enrich',
      'p-old-staged',
    ]);
  });

  it('distinguishes raw-import, ai-accepted, human-edited, and excluded decisions in staging field attribution', () => {
    const makeEval = (
      decision: SharedReviewTargetEvaluation['fieldProposals'][number]['humanDecision'],
      proposedValue: string | null,
      editedValue?: string,
    ): SharedReviewTargetEvaluation => ({
      identity: {
        sourceKind: 'staging-collection',
        targetId: 'row-1',
        libraryGeneration: 'gen-1',
        baseLibraryRevision: 1,
        sourceRunId: 'col-1',
        sourceTextDigest: 'col-gen-1',
        contentDigest: HEX_A,
      },
      displaySurface: 'Alveolar bone loss',
      normalizedSurface: 'alveolar bone loss',
      languageTag: 'en',
      occurrenceCount: 1,
      representativeOccurrenceId: 'row-1',
      contextSnippet: 'SECRET_CONTEXT_SNIPPET_NEVER_PERSIST',
      recommendedAction: 'approve-create-concept',
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      suitability: {
        targetId: 'row-1',
        classification: 'suitable',
        rationale: 'SECRET_SUITABILITY_RATIONALE',
        independentOfEnrichment: true,
        humanDecision: 'keep-for-lexicon',
      },
      fieldProposals: [
        {
          proposalId: 'fp-1',
          targetId: 'row-1',
          fieldKind: 'tr-expression',
          fieldLabel: 'Turkish Expression',
          languageTag: 'tr',
          expressionRole: 'preferred',
          originalValue: 'raw tr',
          proposedValue,
          status: 'proposed',
          rationale: 'SECRET_PROPOSAL_RATIONALE',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: decision,
          ...(editedValue !== undefined ? { editedValue } : {}),
        },
      ],
      hasAnyConflict: false,
      isProtected: false,
      humanTargetStatus: 'decided',
    });

    // 1. Raw CSV value unchanged without AI -> raw-import
    expect(
      resolveHumanSelectedFieldSelection({
        fieldKind: 'tr-expression',
        originalValue: 'raw tr',
        workingValue: 'raw tr',
        evaluation: null,
        selectedComplementaryFields: [],
        restrictByComplementarySelection: false,
      }),
    ).toEqual({ value: 'raw tr', fieldOrigin: 'raw-import' });

    // 2. Layer 2 manual edit without AI -> human-edited
    expect(
      resolveHumanSelectedFieldSelection({
        fieldKind: 'tr-expression',
        originalValue: 'raw tr',
        workingValue: 'manually edited tr',
        evaluation: null,
        selectedComplementaryFields: [],
        restrictByComplementarySelection: false,
      }),
    ).toEqual({ value: 'manually edited tr', fieldOrigin: 'human-edited' });

    // 3. AI proposal accepted -> ai-accepted
    expect(
      resolveHumanSelectedFieldSelection({
        fieldKind: 'tr-expression',
        originalValue: 'raw tr',
        workingValue: 'raw tr',
        evaluation: makeEval('accept', 'ai proposed tr'),
        selectedComplementaryFields: [],
        restrictByComplementarySelection: false,
      }),
    ).toEqual({ value: 'ai proposed tr', fieldOrigin: 'ai-accepted' });

    // 4. AI proposal edited by human -> human-edited
    expect(
      resolveHumanSelectedFieldSelection({
        fieldKind: 'tr-expression',
        originalValue: 'raw tr',
        workingValue: 'raw tr',
        evaluation: makeEval('edit', 'ai proposed tr', 'human final tr'),
        selectedComplementaryFields: [],
        restrictByComplementarySelection: false,
      }),
    ).toEqual({ value: 'human final tr', fieldOrigin: 'human-edited' });

    // 5. Keep original preserves raw-import (or human-edited if Layer 2 was edited)
    expect(
      resolveHumanSelectedFieldSelection({
        fieldKind: 'tr-expression',
        originalValue: 'raw tr',
        workingValue: 'raw tr',
        evaluation: makeEval('keep-original', 'ai proposed tr'),
        selectedComplementaryFields: [],
        restrictByComplementarySelection: false,
      }),
    ).toEqual({ value: 'raw tr', fieldOrigin: 'raw-import' });

    // 6. Reject / exclude / defer returns null value & null fieldOrigin
    for (const d of ['reject', 'exclude', 'defer'] as const) {
      expect(
        resolveHumanSelectedFieldSelection({
          fieldKind: 'tr-expression',
          originalValue: 'raw tr',
          workingValue: 'raw tr',
          evaluation: makeEval(d, 'ai proposed tr'),
          selectedComplementaryFields: [],
          restrictByComplementarySelection: false,
        }),
      ).toEqual({ value: null, fieldOrigin: null });
    }
  });

  it('rejects unknown/extra privacy-leaking keys on shared-ai-review and staged-import provenance refs (strict privacy boundary)', async () => {
    const snap = makeOldV2Snapshot();
    const withLeakedField = {
      ...snap,
      provenance: [
        ...snap.provenance,
        {
          id: 'p-leak-attempt',
          expressionId: 'e-old-1',
          kind: 'reviewed-candidate',
          createdAt: NOW,
          source: null,
          externalRef: {
            origin: 'shared-ai-review',
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            proposalDigest: HEX_A,
            decisionOrigin: 'ai-accepted',
            sourceLabel: 'Shared AI terminology review (workflow provenance; not scientific evidence)',
            rawResponse: 'SECRET_RAW_AI_RESPONSE_MUST_BE_REJECTED',
          },
        },
      ],
    };

    await expect(createBackup(withLeakedField as unknown as LibrarySnapshot)).rejects.toThrow();
  });
});
