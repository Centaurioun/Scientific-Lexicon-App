import { translate, type UiLocale, type UiMessageKey } from './locale-catalog';
import { presentKnownControllerNotice, presentReviewError } from './controller-notice-copy';

function format(locale: UiLocale, key: UiMessageKey, params: Readonly<Record<string, string>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    // Localize only semantic sentinel values in their specific numeric fields.
    if (locale === 'tr' && (name === 'loaded' || name === 'pending') && value === 'unknown') return translate(locale, 'workflow.notice.value.unknown');
    if (locale === 'tr' && name === 'top' && value === 'All') return translate(locale, 'workflow.notice.value.all');
    return value;
  });
}

// Exact producer templates; do not alter controller state or reinterpret user scientific text.
const TEMPLATES: readonly (readonly [UiMessageKey, RegExp])[] = [
  ['workflow.notice.input.format', /^Unsupported source document format\. Select UTF-8 TXT or Markdown \(\.md or \.markdown\)\.$/],
  ['workflow.notice.input.emptyFile', /^Selected (?<format>TXT|MARKDOWN) file is empty\.$/],
  ['workflow.notice.input.preRead', /^File exceeds the (?<limit>[0-9,]+) byte size limit \((?<bytes>[0-9,]+) bytes\)\. File rejected without truncation\.$/],
  ['workflow.notice.input.postRead', /^File content exceeds the (?<limit>[0-9,]+) byte size limit \((?<bytes>[0-9,]+) bytes\)\. File rejected without truncation\.$/],
  ['workflow.notice.input.utf8', /^File contains invalid UTF-8 byte sequences and cannot be decoded safely\.$/],
  ['workflow.notice.input.decoded', /^Decoded text exceeds the (?<limit>[0-9,]+) UTF-16 character limit\.$/],
  ['workflow.notice.input.empty', /^Input text must not be empty or whitespace-only\.$/],
  ['workflow.notice.input.textLimit', /^Input text exceeds the (?<limit>[0-9,]+) UTF-16 character limit \((?<size>[0-9,]+) provided\)\. Input is rejected rather than truncated\.$/],
  ['workflow.notice.input.byteLimit', /^Input text exceeds the (?<limit>[0-9,]+) byte size limit \((?<bytes>[0-9,]+) UTF-8 bytes\)\. Input is rejected rather than truncated\.$/],
  ['workflow.notice.review.lookup', /^Found (?<count>\d+) synthetic-unverified candidate\(s\) from (?<source>[A-Za-z0-9_.:-]+) \(release (?<release>[^\r\n()]+)\)\.$/],
  ['workflow.notice.review.packet', /^Built ReviewTaskPacket v1 \((?<bytes>\d+) bytes, (?<count>\d+) targets, digest (?<digest>[a-f0-9]{12})…\)\.$/],
  ['workflow.notice.review.export', /^Exported "(?<filename>[\s\S]*)" for offline\/manual synthetic-only external review \(no network transfer performed\)\.$/],
  ['workflow.notice.review.simulated', /^Staged (?<count>\d+) deterministic synthetic-simulated slot response\(s\) \(scenario: (?<scenario>[A-Za-z0-9_-]+)\)\.$/],
  ['workflow.notice.review.verified', /^Verified synthetic allowlisted response "(?<filename>[\s\S]*)" for slot (?<slot>[A-Za-z0-9_-]+)\.$/],
  ['workflow.notice.review.proposal', /^Built immutable enrichment proposal \((?<count>\d+) operation\(s\), digest (?<digest>[a-f0-9]{12})…\)\. Offer a pre-commit portable backup before committing\.$/],
  ['workflow.notice.review.report', /^Exported non-canonical session evidence report "(?<filename>[\s\S]*)" \(separate from portable backups\)\.$/],
  ['workflow.notice.review.backup', /^Pre-commit portable backup "(?<filename>[\s\S]*)" \(Rev (?<revision>\d+), digest (?<digest>[a-f0-9]{12})…\) offered for browser download\. Browser download initiation cannot verify external filesystem persistence on disk\.$/],
  ['workflow.notice.review.committed', /^Committed (?<count>\d+) approved additive enrichment expression\(s\) atomically at library revision (?<revision>\d+) \(provenance kind: "manual", source: null\)\.$/],
  ['workflow.notice.review.replay', /^Enrichment batch already applied at revision (?<revision>\d+) \(idempotent replay\)\.$/],
  ['workflow.notice.discover.grammar', /^Grammar mode switched to (?<mode>[A-Za-z0-9_-]+)\. Previous run cleared; analyze again to compare outputs\.$/],
  ['workflow.notice.discover.markdown', /^Input format set to Structured Markdown \(\.md\)\. Analyze again to re-parse source\.$/],
  ['workflow.notice.discover.plain', /^Input format set to Plain text \(\.txt\)\. Analyze again to re-parse source\.$/],
  ['workflow.notice.discover.pack', /^Loaded session-only dictionary pack "(?<name>[\s\S]*)" \((?<count>\d+) entries; read-only, never writes library\)\.$/],
  ['workflow.notice.discover.morphOn', /^Opt-in English advisory morphology \(en-morph-v1\) enabled\. Analyze again to surface regular plurals and sentence-initial capitalizations as possible-new-form\.$/],
  ['workflow.notice.discover.morphOff', /^Opt-in English advisory morphology disabled \(exact registered matching only\)\.$/],
  ['workflow.notice.discover.mathOn', /^Opt-in academic Markdown exclusion \(md-academic-v1\) enabled\. Analyze again to exclude inline\/display math, Pandoc citations, and bounded LaTeX commands\.$/],
  ['workflow.notice.discover.mathOff', /^Opt-in academic Markdown exclusion disabled \(standard md-conservative-v1\)\.$/],
  ['workflow.notice.discover.file', /^Loaded "(?<filename>[\s\S]*)" \((?<format>[A-Za-z0-9_-]+), (?<size>[0-9,]+) UTF-16 chars\) into session memory only\.$/],
  ['workflow.notice.discover.analyzed', /^Analyzed locally \((?<algorithm>[A-Za-z0-9_.:-]+), (?<format>[A-Za-z0-9_-]+), (?<blocks>\d+) blocks?\) at library revision (?<revision>\d+): (?<count>\d+) occurrence spans identified \(session-only; not persisted\)\.$/],
  ['workflow.notice.discover.stageNew', /^Staged new concept "(?<surface>[\s\S]*)" in session curation cart \((?<count>\d+) staged items?\)\.$/],
  ['workflow.notice.discover.stageLink', /^Staged linked form "(?<surface>[\s\S]*)" → concept (?<id>[A-Za-z0-9_-]{1,8}) in session curation cart \((?<count>\d+) staged items?\)\.$/],
  ['workflow.notice.discover.resolve', /^Resolved ambiguous occurrence "(?<surface>[\s\S]*)" to concept (?<id>[A-Za-z0-9_-]{1,8}) in current session \(not independent scientific verification\)\.$/],
  ['workflow.notice.discover.shortlist', /^Selected (?<count>\d+) recommended scientific candidate group\(s\) from Top-(?<top>(?:\d+|All)) shortlist \((?<skipped>\d+) skipped due to existing Lexicon match, ambiguity, or homonym review\)\.$/],
  ['workflow.notice.discover.noCreate', /^No eligible unique candidates to create \((?<skipped>\d+) skipped due to existing concept match, ambiguity, or duplicate surface\)\.$/],
  ['workflow.notice.discover.noLink', /^No eligible unique forms to link \((?<skipped>\d+) skipped due to existing match or collision\)\.$/],
  ['workflow.notice.discover.noStageCandidate', /^No eligible candidates to stage \((?<skipped>\d+) skipped\)\.$/],
  ['workflow.notice.discover.noStageForm', /^No eligible forms to stage \((?<skipped>\d+) skipped\)\.$/],
  ['workflow.notice.discover.rejected', /^Rejected (?<count>\d+) selected review group\(s\) across all their occurrences in the current session\.$/],
  ['workflow.notice.discover.phraseExists', /^Selected phrase\(s\) already exist in the Academic Phrasebank\.$/],
  ['workflow.notice.discover.phraseSaved', /^Routed (?<count>\d+) phrase\(s\) to Academic Phrasebank \((?<section>[^\r\n()]+), Revision (?<revision>\d+)\) without polluting Lexicon concepts\.$/],
  ['workflow.notice.discover.phraseInitConflict', /^Phrasebank workspace already initialized concurrently; retry routing\.$/],
  ['workflow.notice.discover.phraseRevisionConflict', /^Phrasebank workspace update encountered a concurrent revision conflict\.$/],
  ['workflow.notice.discover.languageEn', /^Source language changed to English\. Previous run cleared; analyze again under the updated language policy\.$/],
  ['workflow.notice.discover.languageTr', /^Source language changed to Turkish\. Previous run cleared; analyze again under the updated language policy\.$/],
  ['workflow.notice.discover.languageMixed', /^Source language changed to Mixed \(EN \/ TR\)\. Previous run cleared; analyze again under the updated language policy\.$/],
  ['workflow.notice.discover.field', /^Research field changed to "(?<field>[\s\S]*)"\. Previous run cleared; analyze again under the updated domain policy\.$/],
  ['workflow.notice.discover.scope', /^Document scope changed to "(?<scope>[\s\S]*)"\. Previous run cleared; analyze again to recompute excluded sections\.$/],
  ['workflow.notice.discover.stageBulk', /^Staged (?<count>\d+) unique candidate operation\(s\) into session curation cart \((?<total>\d+) total\)\.$/],
  ['workflow.notice.discover.stageBulkSkipped', /^Staged (?<count>\d+) unique candidate operation\(s\) into session curation cart \((?<total>\d+) total\); (?<skipped>\d+) skipped\.$/],
  ['workflow.notice.reconcile.pending', /^Pending proposal was invalidated because authoritative revision freshness could not be confirmed \(observed revision (?<revision>\d+)\)\. Reload latest snapshot before proposing changes\.$/],
  ['workflow.notice.reconcile.advanced', /^Pending proposal was invalidated because library revision advanced to revision (?<revision>\d+)\.$/],
  ['workflow.notice.reconcile.bounded', /^STALE: Authoritative revision freshness could not be confirmed after bounded reconciliation \(pending revision high-water mark: Rev (?<pending>(?:\d+|unknown)), loaded: Rev (?<loaded>(?:\d+|unknown))\)\. Reload latest library snapshot before applying further changes\.$/],
  ['workflow.notice.reconcile.beforeProposal', /^STALE: Authoritative revision freshness is not confirmed \(pending revision high-water mark: Rev (?<pending>(?:\d+|unknown))\)\. Reload latest snapshot before proposing changes\.$/],
  ['workflow.notice.reconcile.savedPending', /^Saved approved change locally \(library revision (?<revision>\d+)\), but subsequent rapid revision updates up to Rev (?<pending>(?:\d+|unknown)) exceeded bounded reconciliation\. Refresh library snapshot to confirm freshness\.$/],
  ['workflow.notice.reconcile.savedLater', /^Saved approved change locally \(library revision (?<revision>\d+)\); later library revision (?<later>\d+) was also reconciled\.$/],
  ['workflow.notice.reconcile.savedChanged', /^Saved approved change locally \(library revision (?<revision>\d+)\)\. Active source view changed while saving; stale run link was not attached\.$/],
  ['workflow.notice.reconcile.savedRefresh', /^Saved approved change locally \(library revision (?<revision>\d+)\)\. Re-analyze if you want matcher states refreshed against the new revision\.$/],
  ['workflow.notice.reconcile.stopped', /^Multi-batch sequence stopped after (?<committed>\d+) committed batch\(es\); re-preview the remaining (?<remaining>\d+) uncommitted batch\(es\) against the latest Lexicon revision\.$/],
  ['workflow.notice.error.read', /^Unable to read local document file\.$/],
  ['workflow.notice.error.analyze', /^Local analysis failed\.$/],
  ['workflow.notice.error.proposal', /^Unable to prepare change proposal\.$/],
  ['workflow.notice.error.stage', /^Unable to stage candidate in curation cart\.$/],
  ['workflow.notice.error.link', /^Unable to stage linked form in curation cart\.$/],
  ['workflow.notice.error.update', /^Unable to update staged cart item\.$/],
  ['workflow.notice.error.batch', /^Unable to build staged batch proposal\.$/],
  ['workflow.notice.error.phrase', /^Unable to save phrases to Academic Phrasebank\.$/],
  ['workflow.notice.error.assertion', /^Unable to propose assertion\.$/],
  ['workflow.notice.error.save', /^Unexpected error while saving approved change\.$/],
  ['workflow.notice.error.postCommit', /^Post-commit working-view reconciliation exceeded bounds\.$/],
  ['workflow.notice.bulk.createSingle', /^Bulk Create Concepts \((?<eligible>\d+) eligible, (?<skipped>\d+) skipped\): Prepared (?<ops>\d+) operation\(s\) for review\.$/],
  ['workflow.notice.bulk.createMulti', /^Bulk Create Concepts \((?<eligible>\d+) eligible, (?<skipped>\d+) skipped\): Prepared (?<count>\d+) atomic batches \(<= 250 ops each\)\. Opening Batch 1 of (?<total>\d+) for review\.$/],
  ['workflow.notice.bulk.linkSingle', /^Bulk Link Forms \((?<eligible>\d+) eligible, (?<skipped>\d+) skipped\): Prepared (?<ops>\d+) operation\(s\) for review\.$/],
  ['workflow.notice.bulk.linkMulti', /^Bulk Link Forms \((?<eligible>\d+) eligible, (?<skipped>\d+) skipped\): Prepared (?<count>\d+) atomic batches \(<= 250 ops each\)\. Opening Batch 1 of (?<total>\d+) for review\.$/],
  ['workflow.notice.bulk.aiSingle', /^AI Recommendation Bulk Approval: Prepared (?<ops>\d+) operation\(s\) for review\.$/],
  ['workflow.notice.bulk.aiMulti', /^AI Recommendation Bulk Approval: Prepared (?<count>\d+) atomic batches \(<= 250 ops each\)\. Opening Batch 1 of (?<total>\d+) for review\.$/],
];

function knownWorkflowNotice(locale: UiLocale, reason: string): string | undefined {
  for (const [key, pattern] of TEMPLATES) {
    const match = pattern.exec(reason);
    if (match) return locale === 'en' ? reason : format(locale, key, match.groups ?? {});
  }
  return undefined;
}

export function presentScientificWorkflowNotice(locale: UiLocale, reason: string): string {
  if (locale === 'en') return reason;
  const known = knownWorkflowNotice(locale, reason);
  if (known !== undefined) return known;
  // Reconciliation can append a multi-batch stop suffix to a known underlying reason.
  const marker = ' Multi-batch sequence stopped after ';
  const split = reason.lastIndexOf(marker);
  if (split > 0) {
    const prefix = reason.slice(0, split);
    const suffix = knownWorkflowNotice(locale, reason.slice(split + 1));
    if (suffix !== undefined) return (knownWorkflowNotice(locale, prefix) ?? presentKnownControllerNotice(locale, prefix)) + ' ' + suffix;
  }
  return presentKnownControllerNotice(locale, reason);
}

function resultStatus(locale: UiLocale, reason: string): string | undefined {
  switch (reason.match(/^(CONFLICT|STALE|INVALID|PROTECTED|ABORTED|UNAVAILABLE): /)?.[1]) {
    case 'CONFLICT': return translate(locale, 'workflow.notice.error.conflict');
    case 'STALE': return translate(locale, 'workflow.notice.error.stale');
    case 'INVALID': return translate(locale, 'workflow.notice.error.invalid');
    case 'PROTECTED': return translate(locale, 'workflow.notice.error.protected');
    case 'ABORTED': return translate(locale, 'workflow.notice.error.aborted');
    case 'UNAVAILABLE': return translate(locale, 'workflow.notice.error.unavailable');
    default: return undefined;
  }
}

export function presentScientificWorkflowError(locale: UiLocale, reason: string): string {
  // Preserve exact English diagnostics and unclassified mixed scientific evidence.
  if (locale === 'en') return reason;
  const known = presentScientificWorkflowNotice(locale, reason);
  if (known !== reason) return known;
  return resultStatus(locale, reason) ?? reason;
}

export function presentEnrichmentWorkflowError(locale: UiLocale, reason: string): string {
  const known = knownWorkflowNotice(locale, reason);
  if (known !== undefined) return known;
  const review = presentReviewError(locale, reason);
  const fallback = translate(locale, 'notice.review.unknown');
  if (review !== fallback) return review;
  const prefix = reason.match(/^(CONFLICT|STALE|INVALID|PROTECTED|ABORTED|UNAVAILABLE): /);
  if (prefix) {
    // Preserve a recognized authorization reason even when wrapped in repository status.
    const detail = presentReviewError(locale, reason.slice(prefix[0].length));
    if (detail !== fallback) return detail;
  }
  return resultStatus(locale, reason) ?? review;
}
