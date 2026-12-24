import { describe, expect, it } from 'vitest';
import type {
  EvidenceRecord,
  Provenance,
  RetainedDocument,
  VerificationAssertion,
} from '@/domain/schema';
import {
  buildBoundedSourceQuote,
  countActiveAssertions,
  formatExternalRefSummary,
  formatProvenanceDisplay,
  resolveDefinitionEvidence,
  selectConceptEvidence,
  type ProvenanceDisplayLabels,
} from '@/features/library/provenance-display';
import { translate } from '@/features/ui-locale/locale-catalog';

const EN_LABELS: ProvenanceDisplayLabels = {
  retainedSource: translate('en', 'lexicon.retainedSource'),
  row: translate('en', 'lexicon.provenance.row'),
  packet: translate('en', 'lexicon.provenance.packet'),
  task: translate('en', 'lexicon.provenance.task'),
};

const TR_LABELS: ProvenanceDisplayLabels = {
  retainedSource: translate('tr', 'lexicon.retainedSource'),
  row: translate('tr', 'lexicon.provenance.row'),
  packet: translate('tr', 'lexicon.provenance.packet'),
  task: translate('tr', 'lexicon.provenance.task'),
};

const SHA = 'a'.repeat(64);
const TS = '2026-01-01T00:00:00.000Z';

function makeAssertion(
  id: string,
  status: 'active' | 'revoked',
): VerificationAssertion {
  return {
    id,
    expressionId: 'expr-1',
    field: 'text',
    value: 'TNF-α',
    recordRevision: 1,
    kind: 'user-confirmed',
    actor: 'local-user',
    assertedAt: TS,
    status,
    revokedAt: status === 'revoked' ? TS : null,
    revocationReason: status === 'revoked' ? 'Revoked after review' : null,
  };
}

function makeEvidence(
  id: string,
  targetKind: EvidenceRecord['targetKind'],
  targetId: string,
  status: EvidenceRecord['status'] = 'active',
): EvidenceRecord {
  return {
    id,
    targetKind,
    targetId,
    evidenceType: 'user-review',
    claimSummary: `Claim for ${id}`,
    sourceLabel: `Source ${id}`,
    sourceDigest: null,
    referenceKey: `REF-${id}`,
    policyVersion: null,
    rightsStatus: 'user-authored',
    status,
    supersededById: null,
    createdAt: TS,
    updatedAt: TS,
  };
}

describe('library provenance-display helpers', () => {
  describe('countActiveAssertions', () => {
    it('counts only active assertions in mixed active and revoked records', () => {
      const assertions: VerificationAssertion[] = [
        makeAssertion('a1', 'active'),
        makeAssertion('a2', 'revoked'),
        makeAssertion('a3', 'active'),
        makeAssertion('a4', 'revoked'),
      ];
      expect(countActiveAssertions(assertions)).toBe(2);
    });

    it('returns 0 when empty or all assertions are revoked', () => {
      expect(countActiveAssertions([])).toBe(0);
      expect(countActiveAssertions([makeAssertion('a1', 'revoked')])).toBe(0);
    });
  });

  describe('formatExternalRefSummary', () => {
    it('formats staged-import with 1-based row number, format, sourceLabel, and optional reviewedAction', () => {
      const withAction = formatExternalRefSummary(
        {
          origin: 'staged-import',
          importFormat: 'csv',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 0,
          reviewedAction: 'create-new-concept',
          sourceLabel: 'periodontology-glossary.csv',
        },
        EN_LABELS,
      );
      expect(withAction).toBe(
        'periodontology-glossary.csv (CSV, row 1, create-new-concept)',
      );

      const withoutAction = formatExternalRefSummary(
        {
          origin: 'staged-import',
          importFormat: 'tsv',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 4,
          sourceLabel: 'terms.tsv',
        },
        TR_LABELS,
      );
      expect(withoutAction).toBe('terms.tsv (TSV, satır 5)');
    });

    it('formats reviewed-enrichment with sourceLabel, short packetId, and short taskId', () => {
      const enFormatted = formatExternalRefSummary(
        {
          origin: 'reviewed-enrichment',
          packetId: 'packet-1234567890',
          taskId: 'task-abcdef1234',
          slotId: 'slot-1',
          responseDigest: SHA,
          suggestionId: 'sugg-1',
          sourceLabel: 'Offline Synthetic Enrichment',
        },
        EN_LABELS,
      );
      expect(enFormatted).toBe(
        'Offline Synthetic Enrichment (packet packet-1, task task-abc)',
      );

      const trFormatted = formatExternalRefSummary(
        {
          origin: 'reviewed-enrichment',
          packetId: 'pkt987654321',
          taskId: 'tsk123456789',
          slotId: 'slot-2',
          responseDigest: SHA,
          suggestionId: 'sugg-2',
          sourceLabel: 'Çevrimdışı Paket',
        },
        TR_LABELS,
      );
      expect(trFormatted).toBe(
        'Çevrimdışı Paket (paket pkt98765, görev tsk12345)',
      );
    });
  });

  describe('buildBoundedSourceQuote', () => {
    it('slices a bounded context window with leading and trailing ellipsis when clipped', () => {
      const text =
        '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ TNF-α elevates gingival inflammation in controlled studies 9876543210.';
      const start = text.indexOf('TNF-α');
      const end = start + 'TNF-α'.length;
      const quote = buildBoundedSourceQuote(text, start, end, 20);
      expect(quote).not.toBeNull();
      expect(quote?.startsWith('…')).toBe(true);
      expect(quote?.endsWith('…')).toBe(true);
      expect(quote).toContain('TNF-α');
    });

    it('omits leading ellipsis at start and trailing ellipsis at end of short text', () => {
      const text = 'Short sentence mentioning TNF-α here.';
      const start = text.indexOf('TNF-α');
      const end = start + 'TNF-α'.length;
      const quote = buildBoundedSourceQuote(text, start, end, 40);
      expect(quote).toBe('Short sentence mentioning TNF-α here.');
    });

    it('normalizes newlines and repeated whitespace', () => {
      const text = 'Line one\n\n  with   tabs\tand\r\nTNF-α\nexpression.';
      const start = text.indexOf('TNF-α');
      const end = start + 'TNF-α'.length;
      expect(buildBoundedSourceQuote(text, start, end, 40)).toBe(
        'Line one with tabs and TNF-α expression.',
      );
    });

    it('clamps out-of-range offsets safely without throwing', () => {
      const text = 'Bounded scientific excerpt.';
      expect(buildBoundedSourceQuote(text, -50, 9999, 10)).toBe(
        'Bounded scientific excerpt.',
      );
      expect(buildBoundedSourceQuote(text, 500, 600, 10)).toBe(
        '…c excerpt.',
      );
      expect(buildBoundedSourceQuote(text, Number.NaN, Number.POSITIVE_INFINITY, 10)).toBe(
        'Bounded sc…',
      );
      expect(buildBoundedSourceQuote('', 0, 5)).toBeNull();
      expect(buildBoundedSourceQuote('   \n\t  ', 0, 5)).toBeNull();
    });

    it('caps excessively long spans to keep table layouts bounded', () => {
      const text = 'word '.repeat(200);
      const quote = buildBoundedSourceQuote(text, 0, text.length, 40, 80);
      expect(quote).not.toBeNull();
      expect(quote!.length).toBeLessThanOrEqual(82); // 80 chars + ellipsis
      expect(quote?.endsWith('…')).toBe(true);
    });
  });

  describe('formatProvenanceDisplay', () => {
    const doc: RetainedDocument = {
      id: 'doc-1234567890',
      title: 'Periodontal Biomarkers Study',
      text: 'Observed elevated TNF-α levels in gingival crevicular fluid during acute inflammation.',
      createdAt: TS,
    };
    const docsById = new Map([[doc.id, doc]]);

    it('formats retained document provenance with title, span, and bounded quote', () => {
      const start = doc.text.indexOf('TNF-α');
      const end = start + 'TNF-α'.length;
      const prov: Provenance = {
        id: 'prov-1',
        expressionId: 'expr-1',
        kind: 'reviewed-candidate',
        createdAt: TS,
        source: { documentId: doc.id, runId: 'run-1', start, end },
        externalRef: null,
      };
      const display = formatProvenanceDisplay(prov, docsById, EN_LABELS);
      expect(display.hasAnySource).toBe(true);
      expect(display.sourceSummary).toBe(
        `Retained source: "Periodontal Biomarkers Study" [${start}, ${end})`,
      );
      expect(display.sourceQuote).toContain('TNF-α');
      expect(display.externalRefSummary).toBeNull();
    });

    it('falls back to short document ID and null quote when retained document is missing', () => {
      const prov: Provenance = {
        id: 'prov-2',
        expressionId: 'expr-1',
        kind: 'reviewed-candidate',
        createdAt: TS,
        source: { documentId: 'missingdoc-9999', runId: 'run-1', start: 5, end: 12 },
        externalRef: null,
      };
      const display = formatProvenanceDisplay(prov, docsById, EN_LABELS);
      expect(display.hasAnySource).toBe(true);
      expect(display.sourceSummary).toBe('Retained source: missingd [5, 12)');
      expect(display.sourceQuote).toBeNull();
    });

    it('marks externalRef-only provenance as having a source (no fallback to noRetainedSource)', () => {
      const prov: Provenance = {
        id: 'prov-3',
        expressionId: 'expr-1',
        kind: 'staged-import',
        createdAt: TS,
        source: null,
        externalRef: {
          origin: 'staged-import',
          importFormat: 'json',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 2,
          sourceLabel: 'curated.json',
        },
      };
      const display = formatProvenanceDisplay(prov, docsById, EN_LABELS);
      expect(display.hasAnySource).toBe(true);
      expect(display.sourceSummary).toBeNull();
      expect(display.externalRefSummary).toBe('curated.json (JSON, row 3)');
    });

    it('sets hasAnySource to false only when both source and externalRef are null', () => {
      const prov: Provenance = {
        id: 'prov-4',
        expressionId: 'expr-1',
        kind: 'manual',
        createdAt: TS,
        source: null,
        externalRef: null,
      };
      const display = formatProvenanceDisplay(prov, docsById, EN_LABELS);
      expect(display.hasAnySource).toBe(false);
      expect(display.sourceSummary).toBeNull();
      expect(display.externalRefSummary).toBeNull();
      expect(display.sourceQuote).toBeNull();
    });
  });

  describe('selectConceptEvidence and resolveDefinitionEvidence', () => {
    const records: EvidenceRecord[] = [
      makeEvidence('ev-concept', 'concept-metadata', 'concept-1', 'active'),
      makeEvidence('ev-expr', 'expression', 'expr-1', 'revoked'),
      makeEvidence('ev-other-concept', 'concept-metadata', 'concept-2', 'active'),
      makeEvidence('ev-other-expr', 'expression', 'expr-99', 'active'),
      makeEvidence('ev-relation', 'relation', 'rel-1', 'active'),
    ];

    it('selects concept-metadata for focused concept and expression evidence for its expressions', () => {
      const selected = selectConceptEvidence(
        records,
        'concept-1',
        new Set(['expr-1', 'expr-2']),
      );
      expect(selected.map((r) => r.id)).toEqual(['ev-concept', 'ev-expr']);
    });

    it('resolves definition evidenceIds against evidence map with null fallback for unknown IDs', () => {
      const byId = new Map(records.map((r) => [r.id, r]));
      const resolved = resolveDefinitionEvidence(['ev-concept', 'ev-missing'], byId);
      expect(resolved).toEqual([
        { id: 'ev-concept', record: records[0] },
        { id: 'ev-missing', record: null },
      ]);
    });
  });

  describe('locale keys for provenance, notes, and evidence', () => {
    it('provides both English and Turkish translations without missing-key fallback', () => {
      const keys = [
        'lexicon.b03.notes',
        'lexicon.b03.evidence',
        'lexicon.b03.noLinkedEvidence',
        'lexicon.b03.definitionEvidence',
        'lexicon.provenance.row',
        'lexicon.provenance.packet',
        'lexicon.provenance.task',
        'lexicon.provenance.reference',
      ] as const;

      for (const key of keys) {
        expect(translate('en', key)).not.toBe(key);
        expect(translate('tr', key)).not.toBe(key);
      }
    });
  });
});
