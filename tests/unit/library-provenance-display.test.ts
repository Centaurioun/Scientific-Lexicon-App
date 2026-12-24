import { describe, expect, it } from 'vitest';
import type { StructuredProvenanceRef, VerificationAssertion } from '@/domain/schema';
import {
  countActiveAssertions,
  formatExternalProvenanceRef,
} from '@/features/library/provenance-display';

const TS = '2026-12-24T12:00:00.000Z';
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);

function makeAssertion(
  id: string,
  status: VerificationAssertion['status'],
): VerificationAssertion {
  if (status === 'active') {
    return {
      id,
      expressionId: 'expr-1',
      field: 'text',
      value: 'TNF-α',
      recordRevision: 0,
      kind: 'user-confirmed',
      actor: 'local-user',
      assertedAt: TS,
      status: 'active',
      revokedAt: null,
      revocationReason: null,
    };
  }
  return {
    id,
    expressionId: 'expr-1',
    field: 'text',
    value: 'TNF-α',
    recordRevision: 0,
    kind: 'user-confirmed',
    actor: 'local-user',
    assertedAt: TS,
    status: 'revoked',
    revokedAt: TS,
    revocationReason: 'Revoked during review.',
  };
}

describe('countActiveAssertions', () => {
  it('returns 0 for an empty list', () => {
    expect(countActiveAssertions([])).toBe(0);
  });

  it('counts only assertions with status === "active" and excludes revoked assertions', () => {
    const assertions: VerificationAssertion[] = [
      makeAssertion('a-1', 'active'),
      makeAssertion('a-2', 'revoked'),
      makeAssertion('a-3', 'active'),
      makeAssertion('a-4', 'revoked'),
    ];
    expect(countActiveAssertions(assertions)).toBe(2);
  });

  it('returns 0 when all retained assertions are revoked', () => {
    const assertions: VerificationAssertion[] = [
      makeAssertion('a-1', 'revoked'),
      makeAssertion('a-2', 'revoked'),
    ];
    expect(countActiveAssertions(assertions)).toBe(0);
  });
});

describe('formatExternalProvenanceRef', () => {
  it('formats staged-import refs with sourceLabel, importFormat, and 1-based rowIndex', () => {
    const csvRef: StructuredProvenanceRef = {
      origin: 'staged-import',
      importFormat: 'csv',
      fileDigest: DIGEST_A,
      mappingDigest: DIGEST_B,
      rowIndex: 0,
      sourceLabel: 'immunology-glossary.csv',
    };
    expect(formatExternalProvenanceRef(csvRef)).toBe('immunology-glossary.csv (CSV, row 1)');

    const tsvRef: StructuredProvenanceRef = {
      origin: 'staged-import',
      importFormat: 'tsv',
      fileDigest: DIGEST_A,
      mappingDigest: DIGEST_B,
      rowIndex: 41,
      rowId: 'row-42',
      reviewedAction: 'create-new-concept',
      sourceLabel: 'synthetic-terms.tsv',
    };
    expect(formatExternalProvenanceRef(tsvRef)).toBe('synthetic-terms.tsv (TSV, row 42)');

    const xmlRef: StructuredProvenanceRef = {
      origin: 'staged-import',
      importFormat: 'term-xml',
      fileDigest: DIGEST_A,
      mappingDigest: DIGEST_B,
      rowIndex: 2,
      sourceLabel: 'tbx-export.xml',
    };
    expect(formatExternalProvenanceRef(xmlRef)).toBe('tbx-export.xml (TERM-XML, row 3)');
  });

  it('formats reviewed-enrichment refs with sourceLabel, short packetId, and short taskId', () => {
    const enrichmentRef: StructuredProvenanceRef = {
      origin: 'reviewed-enrichment',
      packetId: 'pkt-12345678-abcd-ef00',
      taskId: 'tsk-87654321-fedc-ba99',
      slotId: 'slot-1',
      responseDigest: DIGEST_A,
      suggestionId: 'sug-1',
      sourceLabel: 'AI enrichment batch #3',
    };
    expect(formatExternalProvenanceRef(enrichmentRef)).toBe(
      'AI enrichment batch #3 (packet pkt-1234, task tsk-8765)',
    );
  });

  it('handles short packetId and taskId values without error', () => {
    const shortRef: StructuredProvenanceRef = {
      origin: 'reviewed-enrichment',
      packetId: 'p1',
      taskId: 't2',
      slotId: 's1',
      responseDigest: DIGEST_A,
      suggestionId: 'sug-2',
      sourceLabel: '  Enrichment packet  ',
    };
    expect(formatExternalProvenanceRef(shortRef)).toBe('Enrichment packet (packet p1, task t2)');
  });
});
