import { describe, expect, it } from 'vitest';
import { presentDictionaryPackError, presentStorageNotice, presentReviewError, presentKnownControllerNotice } from '@/features/ui-locale/controller-notice-copy';

describe('controller notice presentation', () => {
  it('distinguishes dictionary policy rejection from digest failure and suppresses untrusted identifiers', () => {
    const unknown = 'Dictionary pack "SYNTH_PRIVATE_ID" is not in the approved WP02 synthetic fixture allowlist (wp02-synthetic-allowlist-v1). Arbitrary third-party packs are blocked during synthetic qualification; self-declared metadata does not grant activation.';
    const modified = 'Dictionary pack "SYNTH_PRIVATE_ID" failed exact SHA-256 content digest verification (expected aaaaaaaaaaaa…, computed bbbbbbbbbbbb…). Tampered or modified packs are rejected before activation.';
    expect(presentDictionaryPackError('en', unknown)).toContain('not in the approved WP02 synthetic fixture allowlist');
    expect(presentDictionaryPackError('tr', modified)).toContain('SHA-256');
    expect(presentDictionaryPackError('tr', unknown)).not.toBe(presentDictionaryPackError('tr', modified));
    expect(presentDictionaryPackError('en', unknown) + presentDictionaryPackError('tr', modified)).not.toContain('SYNTH_PRIVATE_ID');
  });
  it('preserves actual limit and size without changing units', () => {
    const reason = 'Dictionary pack JSON exceeds the 2,097,152-byte limit (2,097,153 bytes provided).';
    expect(presentDictionaryPackError('tr', reason)).toContain('2,097,152');
    expect(presentDictionaryPackError('tr', reason)).toContain('2,097,153');
  });
  it('keeps known revisions and unclassified scientific notice text intact', () => {
    expect(presentKnownControllerNotice('tr', 'Saved approved change locally (library revision 17).')).toContain('17');
    expect(presentKnownControllerNotice('tr', 'p53 P53 CD4+')).toBe('p53 P53 CD4+');
  });
  it('does not expose unknown storage and review exceptions', () => {
    expect(presentStorageNotice('tr', 'SYNTH_PRIVATE_PATH')).not.toContain('SYNTH_PRIVATE_PATH');
    expect(presentReviewError('en', 'SYNTH_PRIVATE_PATH')).not.toContain('SYNTH_PRIVATE_PATH');
    const blocked = 'Uploaded ReviewResponse (aaaaaaaaaaaa…) is not in the synthetic fixture allowlist; arbitrary unallowlisted external response activation is blocked under G4/synthetic gate.';
    expect(presentReviewError('en', blocked)).toContain('not in the synthetic fixture allowlist');
    expect(presentReviewError('tr', blocked)).toContain('G4');
  });
  it('distinguishes stale review authorization and preserves revision numbers', () => {
    const missing = 'A validated pre-commit portable backup offer bound to this exact proposal and library revision is required before acknowledgment or commit.';
    expect(presentReviewError('tr', missing)).toContain('taşınabilir yedeğin');
    const stale = 'Proposal targets library revision 4, but authoritative snapshot is at revision 9. Rebuild the proposal against the latest revision.';
    expect(presentReviewError('en', stale)).toBe(stale);
    expect(presentReviewError('tr', stale)).toContain('4');
    expect(presentReviewError('tr', stale)).toContain('9');
  });
});
