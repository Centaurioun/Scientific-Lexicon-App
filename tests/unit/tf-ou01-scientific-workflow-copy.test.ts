import { describe, expect, it } from 'vitest';
import { presentScientificWorkflowNotice, presentScientificWorkflowError, presentEnrichmentWorkflowError } from '@/features/ui-locale/scientific-workflow-copy';

describe('scientific workflow notice presentation', () => {
  it('preserves local analysis provenance, counts, revision and session-only status', () => {
    const text = 'Analyzed locally (matcher-v1, markdown, 1 block) at library revision 7: 3 occurrence spans identified (session-only; not persisted).';
    expect(presentScientificWorkflowNotice('en', text)).toBe(text);
    const tr = presentScientificWorkflowNotice('tr', text);
    for (const literal of ['matcher-v1', 'markdown', '1 blok', '7', '3', 'kalıcı olarak kaydedilmedi']) expect(tr).toContain(literal);
  });
  it('preserves a literal scientific surface and does not claim scientific verification', () => {
    const text = 'Resolved ambiguous occurrence "p53 P53 CD4+" to concept batch-A1 in current session (not independent scientific verification).';
    const tr = presentScientificWorkflowNotice('tr', text);
    expect(tr).toContain('p53 P53 CD4+');
    expect(tr).toContain('bağımsız bilimsel doğrulama değildir');
  });
  it('retains backup filename and digest without asserting external disk persistence', () => {
    const filename = 'synthetic-{revision}-$&.json';
    const text = 'Pre-commit portable backup "' + filename + '" (Rev 7, digest abcdef123456…) offered for browser download. Browser download initiation cannot verify external filesystem persistence on disk.';
    const tr = presentScientificWorkflowNotice('tr', text);
    expect(tr).toContain(filename);
    expect(tr).toContain('abcdef123456');
    expect(tr).toContain('diske kaydedildiğini doğrulamaz');
  });
  it('distinguishes additive commit and replay with exact provenance contract identifiers', () => {
    const saved = 'Committed 3 approved additive enrichment expression(s) atomically at library revision 7 (provenance kind: "manual", source: null).';
    const replay = 'Enrichment batch already applied at revision 7 (idempotent replay).';
    expect(presentScientificWorkflowNotice('tr', saved)).toContain('"manual"');
    expect(presentScientificWorkflowNotice('tr', saved)).toContain('null');
    expect(presentScientificWorkflowNotice('tr', replay)).toContain('yeniden uygulanmadı');
  });
  it('preserves committed status even if later revisions cannot be reconciled', () => {
    const text = 'Saved approved change locally (library revision 7), but subsequent rapid revision updates up to Rev 12 exceeded bounded reconciliation. Refresh library snapshot to confirm freshness.';
    const tr = presentScientificWorkflowNotice('tr', text);
    expect(tr).toContain('kaydedildi');
    expect(tr).toContain('Rev 12');
    expect(tr).toContain('yenileyin');
  });
  it('keeps a multi-batch stop distinct from rollback and preserves remaining count', () => {
    const text = 'Pending proposal was invalidated because library revision advanced to revision 9. Multi-batch sequence stopped after 1 committed batch(es); re-preview the remaining 2 uncommitted batch(es) against the latest Lexicon revision.';
    const tr = presentScientificWorkflowNotice('tr', text);
    expect(tr).toContain('1 grup kaydedildikten sonra');
    expect(tr).toContain('kalan 2');
  });
  it('does not alter unknown scientific text, and separates review statuses', () => {
    const literal = 'p53 P53 β-catenin Na+/K+-ATPase';
    expect(presentScientificWorkflowError('tr', literal)).toBe(literal);
    expect(presentEnrichmentWorkflowError('tr', 'CONFLICT: SYNTH_PRIVATE_PATH')).not.toContain('SYNTH_PRIVATE_PATH');
    expect(presentEnrichmentWorkflowError('tr', 'CONFLICT: SYNTH_PRIVATE_PATH')).not.toBe(presentEnrichmentWorkflowError('tr', 'STALE: SYNTH_PRIVATE_PATH'));
  });
  it('localizes bulk preview without implying an approved commit', () => {
    const text = 'Bulk Create Concepts (320 eligible, 2 skipped): Prepared 2 atomic batches (<= 250 ops each). Opening Batch 1 of 2 for review.';
    const tr = presentScientificWorkflowNotice('tr', text);
    expect(tr).toContain('320 uygun');
    expect(tr).toContain('en fazla 250 işlem');
    expect(tr).toContain('İnceleme');
    expect(tr).not.toContain('kaydedildi');
    const ai = 'AI Recommendation Bulk Approval: Prepared 5 operation(s) for review.';
    expect(presentScientificWorkflowNotice('tr', ai)).toContain('5 işlem hazırlandı');
  });
  it('retains known backup authorization detail wrapped in an invalid result', () => {
    const text = 'INVALID: A validated pre-commit portable backup offer bound to this exact proposal and library revision is required before acknowledgment or commit.';
    expect(presentEnrichmentWorkflowError('tr', text)).toContain('taşınabilir yedeğin');
  });
});
