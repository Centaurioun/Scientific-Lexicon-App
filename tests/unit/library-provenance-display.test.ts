import { describe, expect, it } from 'vitest';
import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
  type StructuredProvenanceRef,
} from '@/domain/schema';
import {
  countProtectedActiveExpressions,
  formatExternalProvenanceRef,
  formatProvenanceAttribution,
  type ProvenanceDisplayLabels,
} from '@/features/library/provenance-display';
import { translate } from '@/features/ui-locale/locale-catalog';

const TS = '2026-12-24T12:00:00.000Z';
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);

function makeLabels(locale: 'en' | 'tr'): ProvenanceDisplayLabels {
  return {
    retainedSource: translate(locale, 'lexicon.retainedSource'),
    externalAttribution: translate(locale, 'lexicon.externalAttribution'),
    noRetainedSource: translate(locale, 'lexicon.noRetainedSource'),
    row: translate(locale, 'lexicon.provenanceRow'),
    packet: translate(locale, 'lexicon.provenancePacket'),
    task: translate(locale, 'lexicon.provenanceTask'),
  };
}

describe('countProtectedActiveExpressions', () => {
  it('returns 0 for an empty snapshot', () => {
    expect(countProtectedActiveExpressions(createEmptySnapshot())).toBe(0);
  });

  it('counts unique active expressions protected by matching active assertions', () => {
    const activeConcept = createConceptRecord({ id: 'c-active', createdAt: TS });
    const archivedConcept = createConceptRecord({
      id: 'c-archived',
      lifecycleStatus: 'archived',
      createdAt: TS,
    });
    const mergedConcept = createConceptRecord({
      id: 'c-merged',
      lifecycleStatus: 'merged',
      mergedIntoConceptId: 'c-active',
      createdAt: TS,
    });

    const exprProtected = createExpressionRecord({
      id: 'e-protected',
      conceptId: 'c-active',
      text: 'TNF-α',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
    });
    const exprStaleAssertion = createExpressionRecord({
      id: 'e-stale',
      conceptId: 'c-active',
      revision: 1,
      text: 'IL-6',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
    });
    const exprRevoked = createExpressionRecord({
      id: 'e-revoked',
      conceptId: 'c-active',
      text: 'CRP',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
    });
    const exprDeprecated = createExpressionRecord({
      id: 'e-deprecated',
      conceptId: 'c-active',
      text: 'old-term',
      language: { kind: 'language', tag: 'en' },
      role: 'historical',
      lifecycleStatus: 'deprecated',
      createdAt: TS,
    });
    const exprInArchivedConcept = createExpressionRecord({
      id: 'e-in-archived-concept',
      conceptId: 'c-archived',
      text: 'archived-term',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      lifecycleStatus: 'archived',
      createdAt: TS,
    });
    const exprInMergedConcept = createExpressionRecord({
      id: 'e-in-merged-concept',
      conceptId: 'c-merged',
      text: 'merged-term',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      lifecycleStatus: 'archived',
      createdAt: TS,
    });

    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      concepts: [activeConcept, archivedConcept, mergedConcept],
      expressions: [
        exprProtected,
        exprStaleAssertion,
        exprRevoked,
        exprDeprecated,
        exprInArchivedConcept,
        exprInMergedConcept,
      ],
      assertions: [
        // Two active assertions on the same active expression must still count as 1 unique expression
        createAssertionRecord({
          id: 'a-1',
          expressionId: 'e-protected',
          value: 'TNF-α',
          recordRevision: 0,
          assertedAt: TS,
        }),
        createAssertionRecord({
          id: 'a-2',
          expressionId: 'e-protected',
          value: 'TNF-α',
          recordRevision: 0,
          assertedAt: TS,
        }),
        // Active assertion with stale value !== current expression.text must not count
        createAssertionRecord({
          id: 'a-stale',
          expressionId: 'e-stale',
          value: 'IL-6-old',
          recordRevision: 0,
          assertedAt: TS,
        }),
        // Revoked assertion must not count
        createAssertionRecord({
          id: 'a-revoked',
          expressionId: 'e-revoked',
          value: 'CRP',
          recordRevision: 0,
          assertedAt: TS,
          status: 'revoked',
          revokedAt: TS,
          revocationReason: 'Revoked during review.',
        }),
        // Active assertion on deprecated expression must not count
        createAssertionRecord({
          id: 'a-deprecated',
          expressionId: 'e-deprecated',
          value: 'old-term',
          recordRevision: 0,
          assertedAt: TS,
        }),
        // Active assertions on archived/merged concept expressions must not count
        createAssertionRecord({
          id: 'a-archived',
          expressionId: 'e-in-archived-concept',
          value: 'archived-term',
          recordRevision: 0,
          assertedAt: TS,
        }),
        createAssertionRecord({
          id: 'a-merged',
          expressionId: 'e-in-merged-concept',
          value: 'merged-term',
          recordRevision: 0,
          assertedAt: TS,
        }),
      ],
    };

    expect(countProtectedActiveExpressions(snapshot)).toBe(1);
  });
});

describe('formatExternalProvenanceRef', () => {
  it('formats staged-import refs with localized row labels (EN and TR)', () => {
    const csvRef: StructuredProvenanceRef = {
      origin: 'staged-import',
      importFormat: 'csv',
      fileDigest: DIGEST_A,
      mappingDigest: DIGEST_B,
      rowIndex: 0,
      sourceLabel: 'immunology-glossary.csv',
    };
    expect(formatExternalProvenanceRef(csvRef, makeLabels('en'))).toBe(
      'immunology-glossary.csv (CSV, row 1)',
    );
    expect(formatExternalProvenanceRef(csvRef, makeLabels('tr'))).toBe(
      'immunology-glossary.csv (CSV, satır 1)',
    );

    const xmlRef: StructuredProvenanceRef = {
      origin: 'staged-import',
      importFormat: 'term-xml',
      fileDigest: DIGEST_A,
      mappingDigest: DIGEST_B,
      rowIndex: 2,
      sourceLabel: 'tbx-export.xml',
    };
    expect(formatExternalProvenanceRef(xmlRef, makeLabels('en'))).toBe(
      'tbx-export.xml (TERM-XML, row 3)',
    );
  });

  it('formats reviewed-enrichment refs with localized packet/task labels (EN and TR)', () => {
    const enrichmentRef: StructuredProvenanceRef = {
      origin: 'reviewed-enrichment',
      packetId: 'pkt-12345678-abcd-ef00',
      taskId: 'tsk-87654321-fedc-ba99',
      slotId: 'slot-1',
      responseDigest: DIGEST_A,
      suggestionId: 'sug-1',
      sourceLabel: 'AI enrichment batch #3',
    };
    expect(formatExternalProvenanceRef(enrichmentRef, makeLabels('en'))).toBe(
      'AI enrichment batch #3 (packet pkt-1234, task tsk-8765)',
    );
    expect(formatExternalProvenanceRef(enrichmentRef, makeLabels('tr'))).toBe(
      'AI enrichment batch #3 (paket pkt-1234, görev tsk-8765)',
    );
  });

  it('handles forward-compatible additive origins (such as #34 shared-ai-review and future origins) safely', () => {
    const sharedAiRef = {
      origin: 'shared-ai-review',
      providerId: 'openai',
      modelId: 'gpt-4o',
      responseDigest: DIGEST_A,
      sourceLabel: 'Shared AI terminology review',
    } as unknown as StructuredProvenanceRef;
    expect(formatExternalProvenanceRef(sharedAiRef, makeLabels('en'))).toBe(
      'Shared AI terminology review (openai / gpt-4o)',
    );

    const unknownOriginRef = {
      origin: 'future-external-source',
      sourceLabel: '  External registry  ',
    } as unknown as StructuredProvenanceRef;
    expect(formatExternalProvenanceRef(unknownOriginRef, makeLabels('en'))).toBe(
      'External registry (future-external-source)',
    );
  });
});

describe('formatProvenanceAttribution', () => {
  const docsById = new Map([['doc-1', { title: 'Periodontology Note' }]]);

  it('distinguishes retained source evidence from external attribution and no retained source', () => {
    const enLabels = makeLabels('en');
    const trLabels = makeLabels('tr');

    expect(
      formatProvenanceAttribution(
        {
          source: { documentId: 'doc-1', runId: 'run-1', start: 0, end: 12 },
          externalRef: null,
        },
        docsById,
        enLabels,
      ),
    ).toBe('Retained source: "Periodontology Note" [0, 12)');

    expect(
      formatProvenanceAttribution(
        {
          source: null,
          externalRef: {
            origin: 'staged-import',
            importFormat: 'csv',
            fileDigest: DIGEST_A,
            mappingDigest: DIGEST_B,
            rowIndex: 3,
            sourceLabel: 'synthetic-import.csv',
          },
        },
        docsById,
        enLabels,
      ),
    ).toBe('External attribution: synthetic-import.csv (CSV, row 4)');

    expect(
      formatProvenanceAttribution(
        {
          source: null,
          externalRef: {
            origin: 'staged-import',
            importFormat: 'csv',
            fileDigest: DIGEST_A,
            mappingDigest: DIGEST_B,
            rowIndex: 3,
            sourceLabel: 'synthetic-import.csv',
          },
        },
        docsById,
        trLabels,
      ),
    ).toBe('Dış kaynak atfı: synthetic-import.csv (CSV, satır 4)');

    // When both retained source and external attribution exist, both are displayed distinctly
    expect(
      formatProvenanceAttribution(
        {
          source: { documentId: 'doc-1', runId: 'run-1', start: 5, end: 10 },
          externalRef: {
            origin: 'reviewed-enrichment',
            packetId: 'pkt-12345678',
            taskId: 'tsk-87654321',
            slotId: 'slot-1',
            responseDigest: DIGEST_A,
            suggestionId: 'sug-1',
            sourceLabel: 'Batch A',
          },
        },
        docsById,
        enLabels,
      ),
    ).toBe(
      'Retained source: "Periodontology Note" [5, 10) · External attribution: Batch A (packet pkt-1234, task tsk-8765)',
    );

    expect(
      formatProvenanceAttribution({ source: null, externalRef: null }, docsById, enLabels),
    ).toBe('No retained source');
    expect(
      formatProvenanceAttribution({ source: null, externalRef: null }, docsById, trLabels),
    ).toBe('Saklanan kaynak yok');
  });
});
