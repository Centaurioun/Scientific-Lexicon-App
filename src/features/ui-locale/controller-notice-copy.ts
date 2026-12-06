import { translate, type UiLocale, type UiMessageKey } from './locale-catalog';

function format(locale: UiLocale, key: UiMessageKey, values: Readonly<Record<string, string>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match);
}

const FIXED_KEYS = [
  'notice.library.generation',
  'notice.library.conceptMissing',
  'notice.library.expressionMissing',
  'notice.library.empty',
  'notice.discover.revision',
  'notice.discover.source',
  'notice.discover.clearPack',
  'notice.discover.cancel',
  'notice.discover.clearSource',
  'notice.discover.clearCart',
  'notice.discover.retentionConsent',
  'notice.discover.retentionTitle',
  'notice.review.noSnapshot',
  'notice.review.packetDownload',
  'notice.review.packetSimulation',
  'notice.review.packetStage',
  'notice.review.packetConsent',
  'notice.review.activePacket',
  'notice.review.packetReport',
  'notice.review.proposalBackup',
  'notice.review.freshness',
  'notice.review.backupAck',
  'notice.review.noProposal',
  'notice.review.clear',
  'notice.review.cancel',
  'notice.review.reload',
  'notice.review.guardFreshness',
  'notice.review.guardProposal',
  'notice.review.guardSnapshot',
  'notice.review.guardIntent',
  'notice.review.guardBackup',
  'notice.review.guardBackupMismatch',
  'notice.review.guardBackupIntent',
  'notice.review.guardAck',
  'notice.review.guardContext',
  'notice.review.guardCancelled',
] as const;

export function presentStorageNotice(locale: UiLocale, reason: string): string {
  if (reason === 'A populated v1 library requires backup download and explicit migration consent.') return translate(locale, 'notice.storage.migration');
  if (reason === 'Database was created by a newer TermForge schema.') return translate(locale, 'notice.storage.future');
  if (reason.startsWith('Local IndexedDB storage is unavailable or denied:') ||
      reason === 'IndexedDB is unavailable in this runtime environment.' || reason === 'IndexedDB is unavailable.') return translate(locale, 'notice.storage.denied');
  return translate(locale, 'notice.storage.integrity');
}

export function presentDictionaryPackError(locale: UiLocale, reason: string): string {
  const size = reason.match(/^Dictionary pack (?:content )?exceeds the ([0-9,]+)-byte limit and was rejected without (reading|parsing)\.$/);
  if (size) return format(locale, size[2] === 'reading' ? 'notice.pack.beforeRead' : 'notice.pack.beforeParse', { limit: size[1] });
  const jsonSize = reason.match(/^Dictionary pack JSON exceeds the ([0-9,]+)-byte limit \(([0-9,]+) bytes provided\)\.$/);
  if (jsonSize) return format(locale, 'notice.pack.jsonLimit', { limit: jsonSize[1], bytes: jsonSize[2] });
  if (reason === 'Dictionary pack contains invalid UTF-8 and was rejected.') return translate(locale, 'notice.pack.utf8');
  if (reason === 'Dictionary pack file is not valid JSON.') return translate(locale, 'notice.pack.json');
  if (/^Dictionary pack "[\s\S]*" is not in the approved WP02 synthetic fixture allowlist \(wp02-synthetic-allowlist-v1\)\. Arbitrary third-party packs are blocked during synthetic qualification; self-declared metadata does not grant activation\.$/.test(reason)) return translate(locale, 'notice.pack.allowlist');
  if (/^Dictionary pack "[\s\S]*" failed exact SHA-256 content digest verification \(expected [a-f0-9]{12}…, computed [a-f0-9]{12}…\)\. Tampered or modified packs are rejected before activation\.$/.test(reason)) return translate(locale, 'notice.pack.digest');
  if (/^Invalid dictionary pack: duplicate entry ID "[\s\S]*"\. Pack rejected before activation\.$/.test(reason)) return translate(locale, 'notice.pack.duplicate');
  if (reason.startsWith('Invalid dictionary pack: ')) return translate(locale, 'notice.pack.schema');
  return translate(locale, 'notice.pack.unknown');
}

/** Known producer templates only; unknown scientific/operation status evidence stays intact. */
export function presentKnownControllerNotice(locale: UiLocale, reason: string): string {
  const key = FIXED_KEYS.find(k => translate('en', k) === reason);
  if (key) return translate(locale, key);
  const stale = reason.match(/^STALE: Library moved to revision (\d+); open change proposal targeting revision (\d+) was invalidated\.$/);
  if (stale) return format(locale, 'notice.library.stale', { current: stale[1], previous: stale[2] });
  const saved = reason.match(/^Saved approved change locally \(library revision (\d+)\)\.$/);
  if (saved) return format(locale, 'notice.library.saved', { revision: saved[1] });
  const replay = reason.match(/^Change batch already recorded at revision (\d+) \(idempotent replay\)\.$/);
  if (replay) return format(locale, 'notice.library.replay', { revision: replay[1] });
  const revision = reason.match(/^Library snapshot updated to revision (\d+); prior enrichment selections, packets, and proposals were invalidated\.$/);
  if (revision) return format(locale, 'notice.review.revision', { revision: revision[1] });
  const targets = reason.match(/^Cannot select more than (\d+) target concepts per task\.$/);
  if (targets) return format(locale, 'notice.review.maxTargets', { count: targets[1] });
  const proposalRevision = reason.match(/^Proposal targets library revision (\d+), but authoritative snapshot is at revision (\d+)\. Rebuild the proposal against the latest revision\.$/);
  if (proposalRevision) return format(locale, 'notice.review.guardRevision', { previous: proposalRevision[1], current: proposalRevision[2] });
  const backupRevision = reason.match(/^Pre-commit backup offer was generated at revision (\d+), but current library revision is (\d+)\. Offer a fresh pre-commit backup\.$/);
  if (backupRevision) return format(locale, 'notice.review.guardBackupRevision', { previous: backupRevision[1], current: backupRevision[2] });
  return reason;
}

function isReviewAllowlistRejection(reason: string): boolean {
  return /(?:^|: )Uploaded ReviewResponse \([a-f0-9]{12}…\) is not in the synthetic fixture allowlist; arbitrary unallowlisted external response activation is blocked under G4\/synthetic gate\.$/.test(reason);
}

export function presentReviewError(locale: UiLocale, reason: string): string {
  if (isReviewAllowlistRejection(reason)) return translate(locale, 'notice.review.allowlist');
  if (/^Proposal targets library generation "[^"]*", but authoritative snapshot is at generation "[^"]*"\. Reload and rebuild the proposal against the current library generation\.$/.test(reason)) return translate(locale, 'notice.review.guardGeneration');
  if (/^Pre-commit backup offer was generated for library generation "[^"]*", but current library generation is "[^"]*"\. Offer a fresh pre-commit backup\.$/.test(reason)) return translate(locale, 'notice.review.guardBackupGeneration');
  const known = presentKnownControllerNotice(locale, reason);
  if (known !== reason || FIXED_KEYS.some(k => translate('en', k) === reason) ||
    /^Cannot select more than \d+ target concepts per task\.$/.test(reason) ||
    /^Proposal targets library revision \d+, but authoritative snapshot is at revision \d+\. Rebuild the proposal against the latest revision\.$/.test(reason) ||
    /^Pre-commit backup offer was generated at revision \d+, but current library revision is \d+\. Offer a fresh pre-commit backup\.$/.test(reason)) return known;
  return translate(locale, 'notice.review.unknown');
}

export function presentRejectedResponse(locale: UiLocale, reason: string): string {
  return translate(locale, isReviewAllowlistRejection(reason) ? 'notice.review.allowlist' : 'notice.review.rejectedUnknown');
}
