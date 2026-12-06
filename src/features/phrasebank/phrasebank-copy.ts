import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { presentRetrievalRejection, presentRetrievalAdvisoryLabel } from '@/features/ui-locale/retrieval-copy';
import { ACADEMIC_REGISTER_LABELS, EDITORIAL_RULE_KIND_LABELS, IMRAD_SECTION_LABELS, RHETORICAL_FUNCTION_LABELS, type AcademicRegister, type EditorialRuleKind, type EditorialRuleScope, type ImradSection, type RhetoricalFunction } from '@/domain/phrasebank';

function render(locale: UiLocale, key: UiMessageKey, params: Readonly<Record<string, string>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : match);
}

const TEMPLATES: readonly (readonly [UiMessageKey, RegExp])[] = [
  ['closure32.phrasebank.recordRevision', /^(?<kind>Phrase|Parent phrase|Variant|Rule|Profile) "(?<id>[\s\S]*)" revision drifted \(expected (?<expected>\d+), current (?<current>\d+)\)\.$/],
  ['closure32.phrasebank.recordMissing', /^(?<kind>Phrase|Parent phrase|Variant|Rule|Profile) "(?<id>[\s\S]*)" does not exist\.$/],
  ['closure32.phrasebank.recordExists', /^(?<kind>Phrase|Variant|Rule|Profile) "(?<id>[\s\S]*)" already exists\.$/],
  ['closure32.phrasebank.recordMissingSession', /^(?<kind>Phrase|Editorial rule) "(?<id>[\s\S]*)" does not exist in current session\.$/],
  ['closure32.phrasebank.portableFormat', /^Unsupported portable workspace format "[\s\S]*"; expected "termforge-phrase-editorial-workspace" v1\.$/],
  ['closure32.phrasebank.exportChars', /^Portable phrase\/editorial workspace length \((?<size>\d+) UTF-16 chars\) exceeds maximum (?<limit>\d+) characters\.$/],
  ['closure32.phrasebank.exportBytes', /^Portable phrase\/editorial workspace size \((?<size>\d+) bytes\) exceeds 2 MiB \((?<limit>\d+) bytes\)\.$/],
  ['closure32.phrasebank.savedDigest', /^Saved Phrasebank workspace digest mismatch\.$/],
  ['closure32.phrasebank.proposalDigest', /^Proposal payload digest mismatch \(proposal appears tampered\)\.$/],
  ['closure32.phrasebank.approvalDigest', /^Approval does not match exact reviewed proposal digest or batchId\.$/],
  ['closure32.phrasebank.revision', /^Stale phrase\/editorial workspace revision: proposal targets Rev (?<old>\d+), current is Rev (?<current>\d+)\.$/],
  ['closure32.phrasebank.portableDepth', /^Portable phrase\/editorial file JSON nesting depth exceeds maximum \((?<limit>\d+) levels\)\.$/],
  ['closure32.phrasebank.portableBytes', /^Portable phrase\/editorial file \((?<bytes>\d+) bytes\) exceeds 2 MiB maximum \((?<limit>\d+) bytes\) and was rejected before parsing\.$/],
  ['closure32.phrasebank.portableChars', /^Portable phrase\/editorial file \((?<size>\d+) UTF-16 chars\) exceeds maximum (?<limit>\d+) characters\.$/],
  ['closure32.phrasebank.portableKey', /^Portable phrase\/editorial file contains forbidden prototype (?:key|property) "(?<key>__proto__|prototype|constructor)"\.$/],
  ['closure32.phrasebank.portableNonfinite', /^Portable phrase\/editorial file contains non-finite number\.$/],
  ['closure26.pb.savedEnabled', /^Local Phrasebank saving is enabled for this browser\. The saved copy is separate from canonical library backups\.$/],
  ['closure26.pb.openSaved', /^Opened saved local Phrasebank Rev (?<revision>\d+); reviewed edits will use generation-bound compare-and-swap\.$/],
  ['closure26.pb.stopSaving', /^Further edits are session-only; the existing saved local copy remains available\.$/],
  ['closure26.pb.deleted', /^Saved local Phrasebank deleted; the open session remains in memory only\.$/],
  ['closure26.pb.sample', /^Loaded project-authored synthetic EN\/TR IMRaD sample \(Rev (?<revision>\d+), (?<phrases>\d+) phrases, (?<rules>\d+) literal advisory rules\)\. Session-only — unsaved edits are lost on reload\.$/],
  ['closure26.pb.clear', /^Cleared the in-memory Phrasebank session\. Any previously saved local copy remains unchanged; canonical terminology library was untouched\.$/],
  ['closure26.pb.cancel', /^Pending Phrasebank & Editorial proposal canceled\. No session state was mutated\.$/],
  ['closure26.pb.proposal', /^Prepared reviewed session proposal \((?<count>\d+) atomic ops?\)\. Inspect preview and explicitly approve to apply\.$/],
  ['closure26.pb.applied', /^Applied reviewed session change -> Workspace Rev (?<revision>\d+)\. Remember: session-only until saved via Portable Workspace JSON\.$/],
  ['closure26.pb.replay', /^Batch already applied \(idempotent replay at Workspace Rev (?<revision>\d+)\)\.$/],
  ['closure26.pb.portablePrepared', /^Prepared separate Portable Phrase\/Editorial Workspace "(?<filename>[\s\S]*)" \((?<bytes>\d+) bytes, SHA-256 (?<digest>[a-f0-9]{12})\.\.\.\)\. Not compatible with canonical LibrarySnapshot backups\.$/],
  ['closure26.pb.portableVerified', /^Verified portable file "(?<filename>[\s\S]*)" \(Rev (?<revision>\d+), (?<phrases>\d+) phrases, (?<rules>\d+) rules, SHA-256 valid\)\. Confirm consent to open\.$/],
  ['closure26.pb.portableOpened', /^Opened verified portable workspace "(?<filename>[\s\S]*)" \(Rev (?<revision>\d+), (?<phrases>\d+) phrases, (?<rules>\d+) rules\)\. Canonical terminology library was untouched\.$/],
  ['closure26.pb.presentation', /^Generated (?<format>[A-Z0-9]+) presentation export "(?<filename>[\s\S]*)" \((?<count>\d+) variant rows\)\. Presentation export is NOT a recoverable backup — see explicit loss report below\.$/],
  ['closure26.pb.ngram', /^Extracted (?<count>\d+) bounded local (?<min>\d+)–(?<max>\d+) token n-gram candidates across (?<sentences>\d+) sentence\(s\)\. Descriptive frequency only — never auto-promoted\.$/],
  ['closure26.error.exists', /^A saved local Phrasebank already exists\. Open it explicitly before editing\.$/],
  ['closure26.error.missing', /^No saved local Phrasebank workspace was found\.$/],
  ['closure26.error.waitStop', /^Wait for the current storage operation to finish before stopping local saving\.$/],
  ['closure26.error.deleteConflict', /^Saved workspace changed in another tab\. Reopen it before deleting\.$/],
  ['closure26.error.reopen', /^Saved workspace changed in another tab\. Reopen the saved workspace before continuing\.$/],
  ['closure26.error.editConflict', /^Saved workspace changed in another tab\. The approved edit was not applied; reopen the saved workspace and review again\.$/],
  ['closure26.error.sample', /^Current session workspace is non-empty\. Save a portable workspace JSON or confirm discarding session edits before loading the synthetic sample\.$/],
  ['closure26.error.waitClear', /^Wait for the current Phrasebank storage operation to finish before clearing the session\.$/],
  ['closure26.error.waitProposal', /^Wait for the current Phrasebank storage operation to finish before proposing another change\.$/],
  ['closure26.error.noVerified', /^No verified portable phrase\/editorial file is staged\.$/],
  ['closure26.error.consent', /^Confirm synthetic-only workspace consent \(G4 NOT READY\) before opening a portable phrase\/editorial workspace file\.$/],
  ['closure26.error.discard', /^Current session phrasebank\/editorial workspace is non-empty\. Export the current workspace first or explicitly confirm discarding current session edits before opening another portable file\.$/],
  ['closure26.error.json', /^Portable phrase\/editorial file is not valid JSON\.$/],
  ['closure26.error.empty', /^Portable phrase\/editorial file is empty\.$/],
  ['closure26.error.utf8', /^Portable phrase\/editorial file contains malformed UTF-8 byte sequences\.$/],
  ['closure26.error.root', /^Portable phrase\/editorial JSON root must be a plain object\.$/],
  ['closure26.error.canonical', /^Canonical LibrarySnapshot backup \("termforge-backup"\) cannot be opened in the Phrasebank & Editorial workspace\. Use \/exchange Backup & Recovery for canonical backups\.$/],
  ['closure26.error.oversize', /^Selected portable file "(?<filename>[\s\S]*)" \((?<bytes>\d+) bytes\) exceeds the 2 MiB \((?<limit>\d+) bytes\) limit and was rejected before reading\.$/],
  ['closure26.error.inspect', /^Could not inspect local Phrasebank storage\.$/],
  ['closure26.error.save', /^Could not save the local Phrasebank workspace\.$/],
  ['closure26.error.verify', /^Could not verify the saved local Phrasebank workspace\.$/],
  ['closure26.error.delete', /^Could not delete the saved local Phrasebank\.$/],
  ['closure26.error.prepare', /^Unable to prepare phrase\/editorial proposal\.$/],
  ['closure26.error.apply', /^Failed to apply session proposal\.$/],
  ['closure26.error.serialize', /^Unable to serialize portable phrase\/editorial workspace\.$/],
  ['closure26.error.verifyFile', /^Unable to verify portable phrase\/editorial workspace file\.$/],
  ['closure26.error.ngram', /^Unable to run bounded local n-gram demo\.$/],
  ['closure26.context.scope', /^Declarative editorial rules are scoped by language \((?<language>[A-Za-z0-9_-]+)\) and section \((?<section>[A-Za-z0-9_-]+)\)\.$/],
  ['closure26.context.facets', /^Declarative editorial rules are scoped by language \((?<language>[A-Za-z0-9_-]+)\) and section \((?<section>[A-Za-z0-9_-]+)\); phrase-only facets \((?<facets>[^\r\n()]+)\) apply only to Phrases & Collocations\.$/],
];

function present(locale: UiLocale, message: string): string {
  for (const [key, pattern] of TEMPLATES) {
    const match = pattern.exec(message);
    if (match) {
      // The legacy applied notice incorrectly implied that durable saving was never active.
      // Use neutral copy in both locales; do not infer historical persistence from current UI state.
      return locale === 'en' && key !== 'closure26.pb.applied' && key !== 'closure32.phrasebank.portableFormat' ? message : render(locale, key, match.groups ?? {});
    }
  }
  return message;
}

export function presentPhrasebankNotice(locale: UiLocale, message: string): string {
  return present(locale, message);
}

export function presentPhrasebankError(locale: UiLocale, message: string): string {
  if (locale === 'tr' && /^Portable phrase\/editorial SHA-256 digest mismatch \(expected [a-f0-9]{64}, received [a-f0-9]{64}\)\. File appears corrupted or tampered\.$/.test(message)) {
    return translate(locale, 'closure26.error.digest');
  }
  return present(locale, message);
}

export function presentPhrasebankContext(locale: UiLocale, message: string): string {
  return present(locale, message);
}

const DENSE_BLOCK_KEYS = [
  'closure26.dense.pending',
  'closure26.dense.session',
  'closure26.dense.id',
  'closure26.dense.generation',
  'closure26.dense.stale',
  'closure26.dense.digest',
  'closure26.dense.document',
  'closure26.dense.query',
] as const;

export function presentPhrasebankDenseBlock(locale: UiLocale, message: string): string {
  if (locale === 'en') return message;
  const key = DENSE_BLOCK_KEYS.find(k => translate('en', k) === message);
  if (key) return translate(locale, key);
  const revision = message.match(/^Session revision \(Rev (\d+)\) differs from verified durable workspace revision \(Rev (\d+)\)\. Using exact and lexical search over live session state\.$/);
  if (revision) return render(locale, 'closure26.dense.revision', { session: revision[1], durable: revision[2] });
  return presentRetrievalRejection(locale, message);
}

export type PhrasebankFocusDetail =
  | { readonly kind: 'phrase'; readonly section: ImradSection; readonly rhetoricalFunction: RhetoricalFunction; readonly register?: AcademicRegister; readonly advisoryLabel?: string }
  | { readonly kind: 'rule'; readonly ruleKind: EditorialRuleKind; readonly scope: EditorialRuleScope; readonly replacement?: string | null };

/** Keep locale out of the focus state; scientific labels/replacements are never rewritten. */
export function presentPhrasebankFocusDetail(locale: UiLocale, detail: PhrasebankFocusDetail): string {
  if (detail.kind === 'phrase') {
    const section = locale === 'en' ? IMRAD_SECTION_LABELS[detail.section] : translate(locale, `pb.section.${detail.section}`);
    const fn = locale === 'en' ? RHETORICAL_FUNCTION_LABELS[detail.rhetoricalFunction] : translate(locale, `studio.rhetorical.${detail.rhetoricalFunction}`);
    const extra = detail.register !== undefined
      ? locale === 'en' ? ACADEMIC_REGISTER_LABELS[detail.register] : translate(locale, `pb.registerLabel.${detail.register}`)
      : detail.advisoryLabel !== undefined ? presentRetrievalAdvisoryLabel(locale, detail.advisoryLabel) : '';
    return [section, fn, extra].filter(Boolean).join(' · ');
  }
  const label = locale === 'en' ? EDITORIAL_RULE_KIND_LABELS[detail.ruleKind] : translate(locale, `pb.ruleKind.${detail.ruleKind}`);
  const scope = render(locale, 'closure26.context.ruleScope', { scope: locale === 'en' ? detail.scope : translate(locale, `pb.section.${detail.scope}`) });
  return label + ' · ' + scope + (detail.replacement ? ' → ' + detail.replacement : '');
}
