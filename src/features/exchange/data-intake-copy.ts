import type { StagingRowIssue, StagingRowIssueCode } from '@/domain/staging-mapping';
import type { StagedRowClassification, StagedConflictFlag } from '@/domain/staging-review';
import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { presentReviewError } from '@/features/ui-locale/controller-notice-copy';
import type { MultiBatchSlotStatus } from './data-operations-controller';

function format(locale: UiLocale, key: UiMessageKey, values: Readonly<Record<string, string>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match);
}

export function presentDataIntakeError(locale: UiLocale, reason: string): string {
  if (/^Delimited file raw-byte SHA-256 \([a-f0-9]{16}…\) is not in the approved WP03 synthetic fixture allowlist \([^)]+\)\. Real personal spreadsheets and unapproved files are blocked while Gate G4 is NOT READY\.$/.test(reason)) return translate(locale, 'intake.dynamic.error.allowlist');
  const size = reason.match(/^(?:File "[\s\S]*" |Selected file |Delimited input size )\(([0-9,]+) bytes\) exceeds the 2 MiB \([0-9,]+ bytes\) maximum limit( and was rejected before reading)?\.$/);
  if (size) return format(locale, size[2] ? 'intake.dynamic.error.sizeBeforeReadActual' : 'intake.dynamic.error.sizeActual', { bytes: size[1] });
  if (/^File "[\s\S]*" exceeds the 2 MiB maximum limit and was rejected before reading\.$/.test(reason)) return translate(locale, 'intake.dynamic.error.sizeBeforeRead');
  if (/^File "[\s\S]*" contains malformed UTF-8 byte sequences and cannot be decoded safely\.$/.test(reason)) return translate(locale, 'intake.dynamic.error.utf8');
  if (/^Approved synthetic fixture "[\s\S]*" requires explicit delimiter /.test(reason) || reason.startsWith('Delimiter must be explicitly specified as comma')) return translate(locale, 'intake.dynamic.error.delimiter');
  if (reason === 'Delimited input is empty or contains only whitespace.') return translate(locale, 'intake.dynamic.error.empty');
  if (reason === 'Delimited input contains no header row.') return translate(locale, 'intake.dynamic.error.noHeader');
  const nul = reason.match(/^Delimited source contains a NUL byte\/character at UTF-16 offset (\d+); binary or corrupted files are rejected\.$/);
  if (nul) return format(locale, 'intake.dynamic.error.nul', { offset: nul[1] });
  return translate(locale, 'intake.dynamic.error.unknown');
}

/** Present only recognized producer templates; original operation evidence remains unchanged. */
export function presentDataNotice(locale: UiLocale, reason: string): string {
  if (locale === 'en') return reason;
  const stage = reason.match(/^(Staged approved synthetic fixture|Verified and staged uploaded synthetic file|Staged controlled application-generated synthetic qualification table) "([\s\S]*)" \((\d+) rows, SHA-256 ([a-f0-9]{16})…\)\.(?: Public uploads remain gated behind the SHA-256 allowlist\.)?$/);
  if (stage) {
    const key = stage[1] === 'Staged approved synthetic fixture' ? 'intake.dynamic.stage.builtin' : stage[1] === 'Verified and staged uploaded synthetic file' ? 'intake.dynamic.stage.upload' : 'intake.dynamic.stage.generated';
    return format(locale, key, { filename: stage[2], rows: stage[3], digest: stage[4] });
  }
  const download = reason.match(/^Synthetic fixture "([\s\S]*)" offered for download \(SHA-256 ([a-f0-9]{16})…\)\.$/);
  if (download) return format(locale, 'intake.dynamic.stage.download', { filename: download[1], digest: download[2] });
  const single = reason.match(/^Committed reviewed additive import batch \((\d+) operations\) atomically at library revision (\d+)\.$/);
  if (single) return format(locale, 'intake.dynamic.commit.single', { ops: single[1], revision: single[2] });
  const partial = reason.match(/^Committed reviewed additive import batch (\d+) of (\d+) \((\d+) operations\) atomically at library revision (\d+)\. (\d+) pending (?:batch remains|batches remain) — build, back up, and approve the next batch explicitly\.$/);
  if (partial) return format(locale, 'intake.dynamic.commit.partial', { batch: partial[1], total: partial[2], ops: partial[3], revision: partial[4], remaining: partial[5] });
  const final = reason.match(/^Committed final reviewed additive import batch (\d+) of (\d+) \((\d+) operations\) atomically at library revision (\d+)\. All reviewed batches are complete\.$/);
  if (final) return format(locale, 'intake.dynamic.commit.final', { batch: final[1], total: final[2], ops: final[3], revision: final[4] });
  const replay = reason.match(/^Import batch already recorded at library revision (\d+) \(idempotent replay\)\.$/);
  if (replay) return format(locale, 'intake.dynamic.commit.replay', { revision: replay[1] });
  const discard = reason.match(/^Staging session discarded after (\d+) committed (?:batch|batches) \((\d+) operations\)\. Earlier committed batches remain persisted; remaining uncommitted rows were discarded and not imported\.$/);
  if (discard) return format(locale, 'intake.dynamic.commit.discard', { count: discard[1], ops: discard[2] });
  const backup = reason.match(/^Pre-commit backup "([\s\S]*)" \(Rev (\d+), Backup SHA-256 ([a-f0-9]{16})…, bound to Batch ([A-Za-z0-9_-]{1,8})…\) offered for browser download\. Note: browser download initiation cannot verify external disk storage\.$/);
  if (backup) return format(locale, 'intake.dynamic.backup.single', { filename: backup[1], revision: backup[2], digest: backup[3], id: backup[4] });
  const multi = reason.match(/^Pre-commit backup "([\s\S]*)" \(Rev (\d+), Backup SHA-256 ([a-f0-9]{16})…, bound to Batch (\d+) of (\d+) \(([A-Za-z0-9_-]{1,8})…\)\) offered for browser download\. Note: browser download initiation cannot verify external disk storage\.$/);
  if (multi) return format(locale, 'intake.dynamic.backup.multi', { filename: multi[1], revision: multi[2], digest: multi[3], batch: multi[4], total: multi[5], id: multi[6] });
  return reason;
}

const PLANNING_KEYS = [
  'intake.dynamic.plan.mappingLocked',
  'intake.dynamic.plan.ack',
  'intake.dynamic.plan.freshness',
  'intake.dynamic.plan.snapshot',
  'intake.dynamic.plan.none',
  'intake.dynamic.plan.backupRequired',
  'intake.dynamic.plan.backupSnapshot',
  'intake.dynamic.plan.context',
  'intake.dynamic.plan.cancelled',
] as const;

export function presentDataPlanningError(locale: UiLocale, reason: string): string {
  const known = PLANNING_KEYS.find(key => translate('en', key) === reason);
  if (known) return translate(locale, known);
  const committed = reason.match(/^Row "(row-\d+)" was already committed in an earlier batch and cannot be modified or re-imported\.$/);
  if (committed) return format(locale, 'intake.dynamic.plan.committedRow', { row: committed[1] });
  const contained = reason.match(/^Batch contains row "(row-\d+)", which was already committed in an earlier batch\. Rebuild the remaining batch plan before committing\.$/);
  if (contained) return format(locale, 'intake.dynamic.plan.alreadyCommitted', { row: contained[1] });
  if (reason.startsWith('Cannot build import proposal while blocking review issues remain: ')) return translate(locale, 'intake.dynamic.plan.blocking');
  if (/^Authoritative library generation changed \("[^"]*" → "[^"]*"\)\. Remaining multi-batch execution stopped; re-review staged rows against the new generation\.$/.test(reason)) return translate(locale, 'intake.dynamic.plan.generation');
  if (/^Authoritative library generation changed to "[^"]*" \(stale proposal targeted "[^"]*"\)\. Rebuild the proposal before offering a backup\.$/.test(reason)) return translate(locale, 'intake.dynamic.plan.backupGeneration');
  const rev = reason.match(/^Authoritative library revision advanced to Rev (\d+) \(stale proposal targeted Rev (\d+)\)\. Rebuild the proposal before offering a backup\.$/);
  if (rev) return format(locale, 'intake.dynamic.plan.backupRevision', { current: rev[1], previous: rev[2] });
  const drift = reason.match(/^Library changes after previous batch altered duplicate\/homonym classification for remaining uncommitted row\(s\): (row-\d+(?:, row-\d+)*(?: \(\+\d+ more\))?)\. Review remaining decisions or confirm them against Rev (\d+) before building the next batch\.$/);
  if (drift) return format(locale, 'intake.dynamic.plan.drift', { rows: locale === 'tr' ? drift[1].replace(' more)', ' daha)') : drift[1], revision: drift[2] });
  const stalePending = reason.match(/^Pending proposal was invalidated because authoritative revision freshness could not be confirmed \(observed revision (\d+)\)\. Reload latest snapshot before proposing changes\.$/);
  if (stalePending) return format(locale, 'intake.dynamic.plan.stalePending', { revision: stalePending[1] });
  const advancedPending = reason.match(/^Pending proposal was invalidated because library revision advanced to revision (\d+)\.$/);
  if (advancedPending) return format(locale, 'intake.dynamic.plan.advancedPending', { revision: advancedPending[1] });
  const bounded = reason.match(/^STALE: Authoritative revision freshness could not be confirmed after bounded reconciliation \(pending revision high-water mark: Rev (\d+), loaded: Rev (\d+|unknown)\)\. Reload latest library snapshot before applying further changes\.$/);
  if (bounded) return format(locale, 'intake.dynamic.plan.boundedStale', { pending: bounded[1], loaded: bounded[2] === 'unknown' ? translate(locale, 'intake.dynamic.plan.unknownRevision') : bounded[2] });
  // The reconciliation controller supplies a typed ApplyResult status as an uppercase prefix.
  // Classify the prefix only; do not expose arbitrary repository reason text.
  const status = reason.match(/^(CONFLICT|STALE|INVALID|PROTECTED|ABORTED|UNAVAILABLE): /)?.[1];
  switch (status) {
    case 'CONFLICT': return translate(locale, 'intake.dynamic.plan.status.conflict');
    case 'STALE': return translate(locale, 'intake.dynamic.plan.status.stale');
    case 'INVALID': return translate(locale, 'intake.dynamic.plan.status.invalid');
    case 'PROTECTED': return translate(locale, 'intake.dynamic.plan.status.protected');
    case 'ABORTED': return translate(locale, 'intake.dynamic.plan.status.aborted');
    case 'UNAVAILABLE': return translate(locale, 'intake.dynamic.plan.status.unavailable');
  }
  const guard = presentReviewError(locale, reason);
  if (guard !== translate(locale, 'notice.review.unknown')) return guard;
  return translate(locale, 'intake.dynamic.plan.unknown');
}

export function presentStagingBlockingReason(locale: UiLocale, reason: string): string {
  if (locale === 'en') return reason;
  if (/^Stale staging library generation: staged against "[^"]*", but current library snapshot is "[^"]*"\. Reload latest snapshot before building a proposal\.$/.test(reason)) return translate(locale, 'intake.dynamic.block.generation');
  if (reason === translate('en', 'intake.dynamic.block.parse')) return translate(locale, 'intake.dynamic.block.parse');
  if (reason === translate('en', 'intake.dynamic.block.noAction')) return translate(locale, 'intake.dynamic.block.noAction');
  const unresolved = reason.match(/^(\d+) staged (?:row remains|rows remain) unresolved and require an explicit decision \(create, link, or skip\)\.$/);
  if (unresolved) return format(locale, 'intake.dynamic.block.unresolved', { count: unresolved[1] });
  const conflict = reason.match(/^(\d+) staged (?:row has|rows have) blocking target or duplicate conflicts\.$/);
  if (conflict) return format(locale, 'intake.dynamic.block.conflict', { count: conflict[1] });
  return translate(locale, 'intake.dynamic.block.unknown');
}

export function presentStagingClassification(locale: UiLocale, value: StagedRowClassification): string {
  return translate(locale, `intake.dynamic.class.${value}`);
}
export function presentStagingFlag(locale: UiLocale, value: StagedConflictFlag): string {
  return translate(locale, `intake.dynamic.flag.${value}`);
}
export function presentStagingIssueLabel(locale: UiLocale, code: StagingRowIssueCode): string {
  return translate(locale, `intake.dynamic.issueLabel.${code}`);
}
export function presentStagingIssue(locale: UiLocale, issue: StagingRowIssue): string {
  if (locale === 'en') return issue.message;
  if (issue.code === 'IRREGULAR_COLUMN_COUNT') {
    const m = issue.message.match(/^Row (\d+) \(line (\d+)\) has (\d+) fields, but the header defines (\d+) columns\.$/);
    return m ? format(locale, 'intake.dynamic.issue.IRREGULAR_COLUMN_COUNT', { row: m[1], line: m[2], actual: m[3], expected: m[4] }) : translate(locale, 'intake.dynamic.issue.parseFallback');
  }
  if (issue.code === 'BLANK_LINE') {
    const m = issue.message.match(/^Line (\d+) is blank and blank-line policy is set to error-row\.$/);
    return m ? format(locale, 'intake.dynamic.issue.BLANK_LINE', { line: m[1] }) : translate(locale, 'intake.dynamic.issue.parseFallback');
  }
  if (issue.code === 'INVALID_LANGUAGE_TAG') {
    const m = issue.message.match(/^Unsupported language designation "([\s\S]*)"\. Allowed values: en, en-US, en-GB, tr, shared, undetermined\.$/);
    if (m) return format(locale, 'intake.dynamic.issue.languageValue', { value: m[1] });
  }
  if (issue.code === 'INVALID_EXPRESSION_ROLE') {
    const m = issue.message.match(/^Unsupported expression role "([\s\S]*)"\. Allowed roles: ([A-Za-z0-9_, -]+)\.$/);
    if (m) return format(locale, 'intake.dynamic.issue.roleValue', { value: m[1], roles: m[2] });
  }
  return translate(locale, `intake.dynamic.issue.${issue.code}`);
}
export function presentBatchStatus(locale: UiLocale, status: MultiBatchSlotStatus): string {
  if (status === 'committed') return translate(locale, 'intake.statusCommitted');
  if (status === 'failed') return translate(locale, 'intake.statusFailed');
  return translate(locale, `intake.dynamic.status.${status}`);
}
const FIXTURE_KEYS: Readonly<Record<string, UiMessageKey>> = {
  'synth-bilingual-dirty-csv-v1': 'intake.dynamic.fixture.dirty',
  'synth-bilingual-symbols-tsv-v1': 'intake.dynamic.fixture.symbols',
  'synth-privacy-recovery-drill-csv-v1': 'intake.dynamic.fixture.privacy',
  'synth-qual-multibatch-160groups-csv-v1': 'intake.dynamic.fixture.two',
  'synth-qual-multibatch-480ops-csv-v1': 'intake.dynamic.fixture.three',
  'synth-qual-edge-cases-tsv-v1': 'intake.dynamic.fixture.edge',
};
export function presentFixtureName(locale: UiLocale, id: string, name: string): string {
  return Object.prototype.hasOwnProperty.call(FIXTURE_KEYS, id) ? translate(locale, FIXTURE_KEYS[id]) : name;
}
