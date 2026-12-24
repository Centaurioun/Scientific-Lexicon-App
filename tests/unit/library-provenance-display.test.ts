import { describe, expect, it } from 'vitest';
import type {
  EvidenceRecord,
  Expression,
  Provenance,
  RetainedDocument,
  VerificationAssertion,
} from '@/domain/schema';
import {
  countProtectedExpressions,
  extractRetainedSourceExcerpt,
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
  digest: translate('en', 'lexicon.provenance.digest'),
};

const TR_LABELS: ProvenanceDisplayLabels = {
  retainedSource: translate('tr', 'lexicon.retainedSource'),
  row: translate('tr', 'lexicon.provenance.row'),
  packet: translate('tr', 'lexicon.provenance.packet'),
  task: translate('tr', 'lexicon.provenance.task'),
  digest: translate('tr', 'lexicon.provenance.digest'),
};

const SHA = 'a'.repeat(64);
const TS = '2026-01-01T00:00:00.000Z';

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function makeExpr(id: string, text: string): Pick<Expression, 'id' | 'text'> {
  return { id, text };
}

function makeAssertion(
  id: string,
  overrides: Partial<VerificationAssertion> & { status: 'active' | 'revoked' },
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
    revokedAt: overrides.status === 'revoked' ? TS : null,
    revocationReason: overrides.status === 'revoked' ? 'Revoked after review' : null,
    ...overrides,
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
  describe('countProtectedExpressions (isExpressionProtected equivalence)', () => {
    it('counts only expressions protected by active, field="text", value-matching assertions', () => {
      const expressions = [
        makeExpr('expr-1', 'TNF-α'),
        makeExpr('expr-2', 'IL-6'),
        makeExpr('expr-3', 'CRP'),
        makeExpr('expr-4', 'MMP-8'),
      ];
      const assertions: VerificationAssertion[] = [
        // Valid active protection on expr-1 (plus a duplicate active assertion on expr-1)
        makeAssertion('a1', { expressionId: 'expr-1', value: 'TNF-α', status: 'active' }),
        makeAssertion('a2', { expressionId: 'expr-1', value: 'TNF-α', status: 'active' }),
        // Revoked assertion on expr-2
        makeAssertion('a3', { expressionId: 'expr-2', value: 'IL-6', status: 'revoked' }),
        // Value-mismatched active assertion on expr-3 (expression text changed after assertion)
        makeAssertion('a4', { expressionId: 'expr-3', value: 'CRP-old', status: 'active' }),
        // Field-mismatched active assertion on expr-4 (runtime defense-in-depth)
        makeAssertion('a5', {
          expressionId: 'expr-4',
          field: 'language' as unknown as VerificationAssertion['field'],
          value: 'MMP-8',
          status: 'active',
        }),
        // Orphaned active assertion targeting non-existent expression
        makeAssertion('a6', { expressionId: 'expr-missing', value: 'Orphan', status: 'active' }),
      ];
      expect(countProtectedExpressions(expressions, assertions)).toBe(1);
    });

    it('returns 0 when expressions or assertions are empty or all assertions are revoked', () => {
      const expressions = [makeExpr('expr-1', 'TNF-α')];
      expect(countProtectedExpressions([], [])).toBe(0);
      expect(countProtectedExpressions(expressions, [])).toBe(0);
      expect(
        countProtectedExpressions(expressions, [
          makeAssertion('a1', { expressionId: 'expr-1', value: 'TNF-α', status: 'revoked' }),
        ]),
      ).toBe(0);
    });
  });

  describe('formatExternalRefSummary', () => {
    it('formats staged-import with 1-based row number, format, sourceLabel, reviewedAction, and PR #34 fieldOrigin', () => {
      const withActionAndOrigin = formatExternalRefSummary(
        {
          origin: 'staged-import',
          importFormat: 'csv',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 0,
          reviewedAction: 'create-new-concept',
          fieldOrigin: 'ai-accepted',
          sourceLabel: 'periodontology-glossary.csv',
        },
        EN_LABELS,
      );
      expect(withActionAndOrigin).toBe(
        'periodontology-glossary.csv (CSV, row 1, create-new-concept, ai-accepted)',
      );

      const withoutOptionals = formatExternalRefSummary(
        {
          origin: 'staged-import',
          importFormat: 'tsv',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 4,
          sourceLabel: '  terms.tsv  ',
        },
        TR_LABELS,
      );
      expect(withoutOptionals).toBe('terms.tsv (TSV, satır 5)');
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

    it('formats PR #34 shared-ai-review origin with provider, model, optional objective, and short digest', () => {
      const formattedEn = formatExternalRefSummary(
        {
          origin: 'shared-ai-review',
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          responseDigest: '1234567890abcdef'.repeat(4),
          objective: 'comprehensive',
          sourceLabel: 'Shared AI terminology review',
        },
        EN_LABELS,
      );
      expect(formattedEn).toBe(
        'Shared AI terminology review (gemini / gemini-2.5-flash, comprehensive, digest 12345678)',
      );

      const formattedTr = formatExternalRefSummary(
        {
          origin: 'shared-ai-review',
          providerId: 'openai',
          modelId: 'gpt-4.1-mini',
          responseDigest: 'fedcba9876543210'.repeat(4),
          sourceLabel: 'Paylaşılan YZ incelemesi',
        },
        TR_LABELS,
      );
      expect(formattedTr).toBe(
        'Paylaşılan YZ incelemesi (openai / gpt-4.1-mini, özet fedcba98)',
      );
    });

    it('falls back safely for unknown future origins without throwing', () => {
      expect(
        formatExternalRefSummary(
          { origin: 'future-origin-v3', sourceLabel: 'External Registry' },
          EN_LABELS,
        ),
      ).toBe('External Registry (future-origin-v3)');
      expect(formatExternalRefSummary({ origin: 'future-origin-v3' }, EN_LABELS)).toBe(
        'future-origin-v3',
      );
    });
  });

  describe('extractRetainedSourceExcerpt', () => {
    it('preserves exactSpan verbatim (including internal newlines and whitespace) and separates surrounding context', () => {
      const text = 'Intro text before\n  TNF-\n  α   marker\tand trailing clinical context.';
      const rawSpan = 'TNF-\n  α';
      const start = text.indexOf(rawSpan);
      const end = start + rawSpan.length;

      const excerpt = extractRetainedSourceExcerpt(text, start, end, 12);
      expect(excerpt.status).toBe('valid');
      if (excerpt.status !== 'valid') return;

      expect(excerpt.exactSpan).toBe(rawSpan);
      expect(excerpt.exactSpanTruncated).toBe(false);
      expect(excerpt.beforeContext).toBe('xt before\n  ');
      expect(excerpt.afterContext).toBe('   marker\tan');
      expect(excerpt.hasLeadingClip).toBe(true);
      expect(excerpt.hasTrailingClip).toBe(true);
    });

    it('sets clip flags to false when context covers the entire document', () => {
      const text = 'Short sentence mentioning TNF-α here.';
      const start = text.indexOf('TNF-α');
      const end = start + 'TNF-α'.length;
      const excerpt = extractRetainedSourceExcerpt(text, start, end, 40);
      expect(excerpt).toEqual({
        status: 'valid',
        exactSpan: 'TNF-α',
        exactSpanTruncated: false,
        beforeContext: 'Short sentence mentioning ',
        afterContext: ' here.',
        hasLeadingClip: false,
        hasTrailingClip: false,
      });
    });

    it('flags invalid spans as invalid-span instead of clamping or fabricating excerpts', () => {
      const text = 'Bounded scientific excerpt.';
      expect(extractRetainedSourceExcerpt('', 0, 5)).toEqual({
        status: 'invalid-span',
        reason: 'empty-document',
      });
      expect(extractRetainedSourceExcerpt(text, -1, 5)).toEqual({
        status: 'invalid-span',
        reason: 'out-of-bounds',
      });
      expect(extractRetainedSourceExcerpt(text, 0, text.length + 1)).toEqual({
        status: 'invalid-span',
        reason: 'out-of-bounds',
      });
      expect(extractRetainedSourceExcerpt(text, 500, 600)).toEqual({
        status: 'invalid-span',
        reason: 'out-of-bounds',
      });
      expect(extractRetainedSourceExcerpt(text, 5, 5)).toEqual({
        status: 'invalid-span',
        reason: 'empty-or-inverted-span',
      });
      expect(extractRetainedSourceExcerpt(text, 10, 4)).toEqual({
        status: 'invalid-span',
        reason: 'empty-or-inverted-span',
      });
      expect(extractRetainedSourceExcerpt(text, Number.NaN, 5)).toEqual({
        status: 'invalid-span',
        reason: 'non-integer-offset',
      });
      expect(extractRetainedSourceExcerpt(text, 0, Number.POSITIVE_INFINITY)).toEqual({
        status: 'invalid-span',
        reason: 'non-integer-offset',
      });
      expect(extractRetainedSourceExcerpt(text, 1.5, 5)).toEqual({
        status: 'invalid-span',
        reason: 'non-integer-offset',
      });
    });

    it('handles Turkish, Greek, combining marks, and astral Unicode surrogate-pair offsets safely', () => {
      // Astral symbols 🧬 (U+1F9EC) and 𝛂 (U+1D6C2) each occupy 2 UTF-16 code units.
      const text = 'İnflamasyon 🧬 TNF-𝛂 ve dişeti eğilimi (e\u0301) 🧬 sonuç.';
      const target = 'TNF-𝛂';
      const start = text.indexOf(target);
      const end = start + target.length;

      const valid = extractRetainedSourceExcerpt(text, start, end, 3);
      expect(valid.status).toBe('valid');
      if (valid.status !== 'valid') return;
      expect(valid.exactSpan).toBe('TNF-𝛂');
      expect(hasLoneSurrogate(valid.exactSpan)).toBe(false);
      expect(hasLoneSurrogate(valid.beforeContext)).toBe(false);
      expect(hasLoneSurrogate(valid.afterContext)).toBe(false);

      // Context window landing right inside the 🧬 surrogate pair must snap cleanly without lone surrogates
      const dnaIndex = text.indexOf('🧬');
      const snapWindow = start - (dnaIndex + 1); // lands between high & low surrogate of 🧬
      const snapped = extractRetainedSourceExcerpt(text, start, end, snapWindow);
      expect(snapped.status).toBe('valid');
      if (snapped.status !== 'valid') return;
      expect(hasLoneSurrogate(snapped.beforeContext)).toBe(false);
      expect(hasLoneSurrogate(snapped.afterContext)).toBe(false);

      // Splitting a surrogate pair at start or end must be flagged as invalid-span
      expect(extractRetainedSourceExcerpt(text, dnaIndex + 1, end)).toEqual({
        status: 'invalid-span',
        reason: 'surrogate-boundary',
      });
      expect(extractRetainedSourceExcerpt(text, start, end - 1)).toEqual({
        status: 'invalid-span',
        reason: 'surrogate-boundary',
      });
    });

    it('truncates excessively long spans cleanly at UTF-16 surrogate boundaries without lone surrogates', () => {
      // 'a' (1) + '🧬' (2) + '🧬' (2) + 'b' (1) = length 6
      const astralSpan = 'a🧬🧬b';
      const truncated = extractRetainedSourceExcerpt(astralSpan, 0, astralSpan.length, 0, 4);
      expect(truncated.status).toBe('valid');
      if (truncated.status !== 'valid') return;
      expect(truncated.exactSpanTruncated).toBe(true);
      expect(truncated.exactSpan).toBe('a🧬');
      expect(hasLoneSurrogate(truncated.exactSpan)).toBe(false);

      const longText = 'word '.repeat(200);
      const capped = extractRetainedSourceExcerpt(longText, 0, longText.length, 10, 80);
      expect(capped.status).toBe('valid');
      if (capped.status !== 'valid') return;
      expect(capped.exactSpanTruncated).toBe(true);
      expect(capped.exactSpan.length).toBeLessThanOrEqual(80);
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

    it('formats retained document provenance with title, span, and separated valid excerpt', () => {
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
      expect(display.sourceExcerpt?.status).toBe('valid');
      if (display.sourceExcerpt?.status === 'valid') {
        expect(display.sourceExcerpt.exactSpan).toBe('TNF-α');
        expect(display.sourceExcerpt.beforeContext).toContain('Observed elevated ');
      }
      expect(display.externalRefSummary).toBeNull();
    });

    it('flags out-of-bounds span on an existing retained document as invalid-span', () => {
      const prov: Provenance = {
        id: 'prov-invalid',
        expressionId: 'expr-1',
        kind: 'reviewed-candidate',
        createdAt: TS,
        source: { documentId: doc.id, runId: 'run-1', start: 500, end: 520 },
        externalRef: null,
      };
      const display = formatProvenanceDisplay(prov, docsById, EN_LABELS);
      expect(display.hasAnySource).toBe(true);
      expect(display.sourceExcerpt).toEqual({
        status: 'invalid-span',
        reason: 'out-of-bounds',
      });
    });

    it('falls back to short document ID and missing-document status when retained document is missing', () => {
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
      expect(display.sourceExcerpt).toEqual({ status: 'missing-document' });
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
      expect(display.sourceExcerpt).toBeNull();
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
      expect(display.sourceExcerpt).toBeNull();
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
        'lexicon.provenance.digest',
        'lexicon.provenance.reference',
        'lexicon.provenance.showSourceExcerpt',
        'lexicon.provenance.exactSpan',
        'lexicon.provenance.surroundingContext',
        'lexicon.provenance.truncated',
        'lexicon.provenance.invalidSpan',
      ] as const;

      for (const key of keys) {
        expect(translate('en', key)).not.toBe(key);
        expect(translate('tr', key)).not.toBe(key);
      }
    });
  });
});
