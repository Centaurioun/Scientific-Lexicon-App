import { describe, expect, it } from 'vitest';
import { presentDataIntakeError, presentDataNotice, presentDataPlanningError, presentStagingBlockingReason, presentStagingIssue, presentStagingIssueLabel, presentStagingClassification, presentFixtureName } from '@/features/exchange/data-intake-copy';

describe('reviewed data intake presentation', () => {
  it('keeps the synthetic upload gate explicit without exposing arbitrary error detail', () => {
    const reason = 'Delimited file raw-byte SHA-256 (aaaaaaaaaaaaaaaa…) is not in the approved WP03 synthetic fixture allowlist (wp03-synthetic-raw-allowlist-v1). Real personal spreadsheets and unapproved files are blocked while Gate G4 is NOT READY.';
    expect(presentDataIntakeError('en', reason)).toContain('not in the approved WP03 synthetic fixture allowlist');
    expect(presentDataIntakeError('tr', reason)).toContain('G4');
    expect(presentDataIntakeError('tr', 'SYNTH_PRIVATE_PATH')).not.toContain('SYNTH_PRIVATE_PATH');
  });
  it('distinguishes partial, final and discarded batches without changing committed counts', () => {
    const partial = 'Committed reviewed additive import batch 1 of 3 (166 operations) atomically at library revision 7. 2 pending batches remain — build, back up, and approve the next batch explicitly.';
    const final = 'Committed final reviewed additive import batch 3 of 3 (154 operations) atomically at library revision 9. All reviewed batches are complete.';
    const discard = 'Staging session discarded after 1 committed batch (166 operations). Earlier committed batches remain persisted; remaining uncommitted rows were discarded and not imported.';
    expect(presentDataNotice('en', partial)).toBe(partial);
    expect(presentDataNotice('tr', partial)).toContain('2 grup bekliyor');
    expect(presentDataNotice('tr', partial)).toContain('166');
    expect(presentDataNotice('tr', final)).toContain('tüm gruplar tamamlandı');
    expect(presentDataNotice('tr', discard)).toContain('Önceden kaydedilen gruplar korunur');
  });
  it('preserves exact filename, digest and revision in the download offer without claiming disk persistence', () => {
    const file = 'fixture-{revision}-$&.json';
    const reason = 'Pre-commit backup "' + file + '" (Rev 7, Backup SHA-256 aaaaaaaaaaaaaaaa…, bound to Batch 1 of 2 (batch-A1…)) offered for browser download. Note: browser download initiation cannot verify external disk storage.';
    const result = presentDataNotice('tr', reason);
    expect(result).toContain(file);
    expect(result).toContain('aaaaaaaaaaaaaaaa');
    expect(result).toContain('Rev 7');
    expect(result).toContain('1/2');
    expect(result).toContain('batch-A1');
    expect(result).toContain('diske kaydedildiğini doğrulamaz');
  });
  it('localizes blocking reasons and retains actual review counts', () => {
    const unresolved = '1 staged row remains unresolved and require an explicit decision (create, link, or skip).';
    expect(presentStagingBlockingReason('tr', unresolved)).toContain('1 satır');
    expect(presentDataPlanningError('tr', 'Authoritative library revision advanced to Rev 9 (stale proposal targeted Rev 4). Rebuild the proposal before offering a backup.')).toContain('Rev 4');
  });
  it('localizes typed row diagnostics and classifications while preserving original codes in English', () => {
    const issue = { code: 'IRREGULAR_COLUMN_COUNT', severity: 'error', message: 'Row 2 (line 3) has 4 fields, but the header defines 5 columns.' } as const;
    expect(presentStagingIssue('en', issue)).toBe(issue.message);
    expect(presentStagingIssue('tr', issue)).toContain('5 sütun');
    expect(presentStagingIssueLabel('en', issue.code)).toBe(issue.code);
    expect(presentStagingClassification('tr', 'ambiguous-multi-concept-homonym')).toContain('eş yazım');
    expect(presentFixtureName('tr', 'unknown-fixture', 'literal fixture name')).toBe('literal fixture name');
  });
  it('distinguishes pre-read size rejection and preserves invalid literal language tags', () => {
    const rejected = 'File "private.csv" (2,097,153 bytes) exceeds the 2 MiB (2,097,152 bytes) maximum limit and was rejected before reading.';
    expect(presentDataIntakeError('tr', rejected)).toContain('okunmadan reddedildi');
    expect(presentDataIntakeError('tr', rejected)).toContain('2,097,153');
    expect(presentDataIntakeError('tr', rejected)).not.toContain('private.csv');
    const issue = { code: 'INVALID_LANGUAGE_TAG', severity: 'error', message: 'Unsupported language designation "SYNTH-İ". Allowed values: en, en-US, en-GB, tr, shared, undetermined.' } as const;
    expect(presentStagingIssue('tr', issue)).toContain('SYNTH-İ');
  });
  it('preserves bounded reconciliation revisions and separates conflict from stale without leaking repository details', () => {
    const stale = 'STALE: Authoritative revision freshness could not be confirmed after bounded reconciliation (pending revision high-water mark: Rev 12, loaded: Rev unknown). Reload latest library snapshot before applying further changes.';
    const result = presentDataPlanningError('tr', stale);
    expect(result).toContain('Rev 12');
    expect(result).toContain('bilinmiyor');
    const conflict = presentDataPlanningError('tr', 'CONFLICT: SYNTH_PRIVATE_PATH');
    expect(conflict).not.toContain('SYNTH_PRIVATE_PATH');
    expect(conflict).not.toBe(presentDataPlanningError('tr', 'STALE: SYNTH_PRIVATE_PATH'));
  });
});
