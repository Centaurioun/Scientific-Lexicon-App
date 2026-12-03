'use client';

import Link from 'next/link';
import type { RefObject } from 'react';
import type { PhrasebankPresentationFormat } from '@/application/phrasebank-export';
import {
  EDITORIAL_RULE_KIND_LABELS,
  IMRAD_SECTION_LABELS,
  type EditorialProfileLocale,
  type EditorialRuleKind,
  type EditorialRuleScope,
  type PhraseEditorialWorkspaceSnapshot,
} from '@/domain/phrasebank';
import { formatLanguageUse } from '@/domain/schema';
import { SYNTHETIC_IMRAD_DEMO_TEXT } from '@/domain/synthetic-phrasebank-sample';
import type {
  PhrasebankControllerState,
  PhrasebankSessionController,
} from './phrasebank-controller';
import type {
  EditorialProfileInspection,
  EditorialRuleConflict,
  Wp06EditorialQaPolicyProjection,
} from '@/application/editorial-profiles';

export interface PhrasebankEditorialTabPanelProps {
  readonly workspace: PhraseEditorialWorkspaceSnapshot;
  readonly effectiveProfileId: string;
  readonly onSelectProfileId: (id: string) => void;
  readonly workspaceRuleConflicts: readonly EditorialRuleConflict[];
  readonly wp06PolicyPreview: Wp06EditorialQaPolicyProjection | null;
  readonly profileInspection: EditorialProfileInspection | null;
  readonly controller: PhrasebankSessionController;
  readonly newRuleKind: EditorialRuleKind;
  readonly onChangeNewRuleKind: (k: EditorialRuleKind) => void;
  readonly newRuleLang: string;
  readonly onChangeNewRuleLang: (l: string) => void;
  readonly newRuleScope: EditorialRuleScope;
  readonly onChangeNewRuleScope: (s: EditorialRuleScope) => void;
  readonly newRuleTarget: string;
  readonly onChangeNewRuleTarget: (t: string) => void;
  readonly newRuleReplacement: string;
  readonly onChangeNewRuleReplacement: (r: string) => void;
  readonly newRuleRationale: string;
  readonly onChangeNewRuleRationale: (r: string) => void;
  readonly newRuleCaseSensitive: boolean;
  readonly onChangeNewRuleCaseSensitive: (c: boolean) => void;
  readonly attachRuleToProfile: boolean;
  readonly onChangeAttachRuleToProfile: (a: boolean) => void;
  readonly onCreateRuleSubmit: (e: React.FormEvent) => void;
  readonly newProfileName: string;
  readonly onChangeNewProfileName: (n: string) => void;
  readonly newProfileLocale: EditorialProfileLocale;
  readonly onChangeNewProfileLocale: (l: EditorialProfileLocale) => void;
  readonly newProfileDescription: string;
  readonly onChangeNewProfileDescription: (d: string) => void;
  readonly onCreateProfileSubmit: (e: React.FormEvent) => void;
}

export function PhrasebankEditorialTabPanel({
  workspace,
  effectiveProfileId,
  onSelectProfileId,
  workspaceRuleConflicts,
  wp06PolicyPreview,
  profileInspection,
  controller,
  newRuleKind,
  onChangeNewRuleKind,
  newRuleLang,
  onChangeNewRuleLang,
  newRuleScope,
  onChangeNewRuleScope,
  newRuleTarget,
  onChangeNewRuleTarget,
  newRuleReplacement,
  onChangeNewRuleReplacement,
  newRuleRationale,
  onChangeNewRuleRationale,
  newRuleCaseSensitive,
  onChangeNewRuleCaseSensitive,
  attachRuleToProfile,
  onChangeAttachRuleToProfile,
  onCreateRuleSubmit,
  newProfileName,
  onChangeNewProfileName,
  newProfileLocale,
  onChangeNewProfileLocale,
  newProfileDescription,
  onChangeNewProfileDescription,
  onCreateProfileSubmit,
}: PhrasebankEditorialTabPanelProps) {
  return (
    <div className="workbench-grid">
      <section className="panel stack-md" aria-labelledby="editorial-rules-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">DECLARATIVE LITERAL PROFILES (P5 — ZERO REGEX)</p>
            <h2 id="editorial-rules-heading">Editorial Profiles &amp; Conflict Inspector</h2>
          </div>
          <span className="tag tag-amber">Advisory Only — Preferred != Verified</span>
        </div>

        <div className="banner banner-info" style={{ marginBottom: 0 }}>
          Editorial rules are strictly declarative literal preferences (zero regex, zero automatic
          text rewriting). A preferred style form never implies scientific verification or overrides
          protected canonical terminology.
        </div>

        {workspace.profiles.length > 0 ? (
          <div className="field">
            <label htmlFor="profile-selector">Active Editorial Profile for Inspection</label>
            <select
              id="profile-selector"
              data-testid="editorial-profile-selector"
              className="select"
              value={effectiveProfileId}
              onChange={(event) => onSelectProfileId(event.target.value)}
            >
              {workspace.profiles.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.name} ({prof.locale}, {prof.ruleIds.length} rules)
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="empty-state">
            <h3>No editorial profiles in session</h3>
            <p>
              Load the synthetic EN/TR IMRaD sample or create a declarative editorial profile on
              the right.
            </p>
          </div>
        )}

        <div
          className="panel stack-sm"
          style={{ background: 'var(--surface-subtle)' }}
          data-testid="editorial-conflict-panel"
        >
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>Advisory Conflict Inspector</h3>
            <span
              className={`tag ${workspaceRuleConflicts.length > 0 ? 'tag-danger' : 'tag-accent'}`}
            >
              {workspaceRuleConflicts.length === 0
                ? '0 conflicts detected'
                : `${workspaceRuleConflicts.length} contradiction(s) flagged`}
            </span>
          </div>
          {workspaceRuleConflicts.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No overlapping contradictions detected among active literal editorial rules.
              Conflicts are surfaced explicitly and never silently auto-resolved.
            </p>
          ) : (
            <ul className="preview-list" style={{ margin: 0 }}>
              {workspaceRuleConflicts.map((c) => (
                <li key={c.conflictId}>
                  <span className="tag tag-danger">{c.kind}</span>{' '}
                  <span className="tag tag-mono">{c.language}</span> {c.explanation}
                </li>
              ))}
            </ul>
          )}
        </div>

        {workspace.rules.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kind</th>
                  <th>Lang / Scope</th>
                  <th>Literal Target &rarr; Replacement</th>
                  <th>Case</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {workspace.rules.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <span className="tag">{rule.kind}</span>
                    </td>
                    <td className="mono">
                      {formatLanguageUse(rule.language)} / {rule.scopeSection}
                    </td>
                    <td>
                      <strong>{rule.literalTarget}</strong>
                      {rule.preferredReplacement && (
                        <>
                          {' '}
                          &rarr; <strong>{rule.preferredReplacement}</strong>
                        </>
                      )}
                      <div className="small muted">{rule.rationale}</div>
                    </td>
                    <td className="small">{rule.caseSensitive ? 'Exact' : 'Folded'}</td>
                    <td>
                      <span className={`tag ${rule.active ? 'tag-accent' : ''}`}>
                        {rule.active ? 'active' : 'inactive'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void controller.proposeToggleRuleActive(rule.id, !rule.active)
                        }
                      >
                        {rule.active ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {wp06PolicyPreview && profileInspection && (
          <div className="stack-sm" data-testid="wp06-policy-projection">
            <h3>
              Typed WP06 QA Policy Projection (Read-Only Boundary — WP06 Audit NOT Executed)
            </h3>
            <pre className="code-preview">
              {JSON.stringify(
                {
                  policyVersion: wp06PolicyPreview.policyVersion,
                  profileId: wp06PolicyPreview.profileId,
                  locale: wp06PolicyPreview.locale,
                  advisoryOnly: wp06PolicyPreview.advisoryOnly,
                  autoApplyForbidden: wp06PolicyPreview.autoApplyForbidden,
                  wp06AuditExecuted: wp06PolicyPreview.wp06AuditExecuted,
                  activeLiteralRules: wp06PolicyPreview.literalRules.length,
                  preferredVariants: wp06PolicyPreview.preferredVariants.length,
                  conflicts: wp06PolicyPreview.conflicts.length,
                  protectedCanonicalSurfacesCount:
                    wp06PolicyPreview.protectedCanonicalSurfaces.length,
                },
                null,
                2,
              )}
            </pre>
          </div>
        )}
      </section>

      <aside className="stack-md sticky-panel">
        <section className="panel stack-sm" aria-labelledby="create-rule-heading">
          <p className="status-label">DECLARATIVE LITERAL RULE (P5)</p>
          <h2 id="create-rule-heading">Propose Advisory Rule</h2>
          <form className="stack-sm" onSubmit={onCreateRuleSubmit}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="new-rule-kind">Rule Kind</label>
                <select
                  id="new-rule-kind"
                  data-testid="new-rule-kind-select"
                  className="select"
                  value={newRuleKind}
                  onChange={(event) =>
                    onChangeNewRuleKind(event.target.value as EditorialRuleKind)
                  }
                >
                  {Object.entries(EDITORIAL_RULE_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="new-rule-lang">Language</label>
                <select
                  id="new-rule-lang"
                  className="select"
                  value={newRuleLang}
                  onChange={(event) => onChangeNewRuleLang(event.target.value)}
                >
                  <option value="en">en</option>
                  <option value="tr">tr</option>
                  <option value="en-US">en-US</option>
                  <option value="en-GB">en-GB</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="new-rule-scope">Scope Section</label>
                <select
                  id="new-rule-scope"
                  data-testid="new-rule-scope-select"
                  className="select"
                  value={newRuleScope}
                  onChange={(event) =>
                    onChangeNewRuleScope(event.target.value as EditorialRuleScope)
                  }
                >
                  <option value="all">All sections</option>
                  {Object.entries(IMRAD_SECTION_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="new-rule-target">Literal target text * (no regex)</label>
              <input
                id="new-rule-target"
                data-testid="new-rule-target-input"
                className="input"
                required
                placeholder="e.g., utilize"
                value={newRuleTarget}
                onChange={(event) => onChangeNewRuleTarget(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-rule-replacement">
                Preferred replacement {newRuleKind === 'preferred-form' ? '*' : '(optional)'}
              </label>
              <input
                id="new-rule-replacement"
                data-testid="new-rule-replacement-input"
                className="input"
                required={newRuleKind === 'preferred-form'}
                placeholder="e.g., use"
                value={newRuleReplacement}
                onChange={(event) => onChangeNewRuleReplacement(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-rule-rationale">Editorial rationale *</label>
              <input
                id="new-rule-rationale"
                data-testid="new-rule-rationale-input"
                className="input"
                required
                placeholder="House style rationale (advisory only)"
                value={newRuleRationale}
                onChange={(event) => onChangeNewRuleRationale(event.target.value)}
              />
            </div>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                checked={newRuleCaseSensitive}
                onChange={(event) => onChangeNewRuleCaseSensitive(event.target.checked)}
              />
              <span>Case-sensitive exact literal match</span>
            </label>
            {effectiveProfileId && (
              <label className="checkbox-row small">
                <input
                  type="checkbox"
                  checked={attachRuleToProfile}
                  onChange={(event) => onChangeAttachRuleToProfile(event.target.checked)}
                />
                <span>Attach rule to currently selected editorial profile</span>
              </label>
            )}
            <button
              type="submit"
              className="btn btn-primary"
              data-testid="propose-create-rule-btn"
            >
              Preview new literal rule
            </button>
          </form>
        </section>

        <section className="panel stack-sm" aria-labelledby="create-profile-heading">
          <p className="status-label">NEW EDITORIAL PROFILE</p>
          <h3 id="create-profile-heading">Propose Editorial Profile</h3>
          <form className="stack-sm" onSubmit={onCreateProfileSubmit}>
            <div className="field">
              <label htmlFor="new-profile-name">Profile Name *</label>
              <input
                id="new-profile-name"
                className="input"
                required
                placeholder="e.g., EN-GB Clinical Style (Synthetic)"
                value={newProfileName}
                onChange={(event) => onChangeNewProfileName(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-profile-locale">Locale</label>
              <select
                id="new-profile-locale"
                className="select"
                value={newProfileLocale}
                onChange={(event) =>
                  onChangeNewProfileLocale(event.target.value as EditorialProfileLocale)
                }
              >
                <option value="en-US">en-US</option>
                <option value="en-GB">en-GB</option>
                <option value="en">en</option>
                <option value="tr">tr</option>
                <option value="bilingual-en-tr">bilingual-en-tr</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="new-profile-desc">Description *</label>
              <input
                id="new-profile-desc"
                className="input"
                required
                placeholder="Advisory scope description"
                value={newProfileDescription}
                onChange={(event) => onChangeNewProfileDescription(event.target.value)}
              />
            </div>
            <button type="submit" className="btn">
              Preview new profile
            </button>
          </form>
        </section>
      </aside>
    </div>
  );
}

export function PhrasebankNgramDemoTabPanel({
  ngramText,
  onChangeNgramText,
  ngramMinN,
  onChangeNgramMinN,
  ngramMaxN,
  onChangeNgramMaxN,
  state,
  controller,
}: {
  readonly ngramText: string;
  readonly onChangeNgramText: (t: string) => void;
  readonly ngramMinN: number;
  readonly onChangeNgramMinN: (n: number) => void;
  readonly ngramMaxN: number;
  readonly onChangeNgramMaxN: (n: number) => void;
  readonly state: PhrasebankControllerState;
  readonly controller: PhrasebankSessionController;
}) {
  return (
    <section className="panel stack-md" aria-labelledby="ngram-demo-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">BOUNDED LOCAL N-GRAM CANDIDATE DEMO (P4)</p>
          <h2 id="ngram-demo-heading">Local 2–5 Token Phrase Discovery (Synthetic Text)</h2>
        </div>
        <div className="row-inline">
          <button
            type="button"
            className="btn"
            data-testid="load-ngram-demo-text-btn"
            onClick={() => onChangeNgramText(SYNTHETIC_IMRAD_DEMO_TEXT)}
          >
            Load synthetic IMRaD demo text
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="run-ngram-demo-btn"
            disabled={ngramText.trim().length === 0}
            onClick={() => controller.runBoundedNgramDemo(ngramText, ngramMinN, ngramMaxN)}
          >
            Run local n-gram demo
          </button>
        </div>
      </div>

      <div className="banner banner-info" style={{ marginBottom: 0 }}>
        <strong>Descriptive frequency only:</strong> Counts n-grams locally within sentence and
        IMRaD section boundaries (max 50,000 chars, max 200 candidates). Preserves exact UTF-16
        spans, nested spans, abbreviations (e.g., <span className="mono">et al.</span>), and exact
        case/Unicode (<span className="mono">p53</span> vs <span className="mono">P53</span>,{' '}
        <span className="mono">İ</span> vs <span className="mono">I</span> vs{' '}
        <span className="mono">ı</span>). Never auto-promotes to phrasebank or canonical
        terminology.
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="ngram-min-n">Minimum tokens (2–5)</label>
          <select
            id="ngram-min-n"
            className="select"
            value={ngramMinN}
            onChange={(event) => {
              const val = Number(event.target.value);
              onChangeNgramMinN(val);
              if (ngramMaxN < val) onChangeNgramMaxN(val);
            }}
          >
            <option value={2}>2 tokens</option>
            <option value={3}>3 tokens</option>
            <option value={4}>4 tokens</option>
            <option value={5}>5 tokens</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="ngram-max-n">Maximum tokens (2–5)</label>
          <select
            id="ngram-max-n"
            className="select"
            value={ngramMaxN}
            onChange={(event) => {
              const val = Number(event.target.value);
              onChangeNgramMaxN(val);
              if (ngramMinN > val) onChangeNgramMinN(val);
            }}
          >
            <option value={2}>2 tokens</option>
            <option value={3}>3 tokens</option>
            <option value={4}>4 tokens</option>
            <option value={5}>5 tokens</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label htmlFor="ngram-source-textarea">
          Synthetic IMRaD input text ({ngramText.length} / 50,000 UTF-16 chars)
        </label>
        <textarea
          id="ngram-source-textarea"
          data-testid="ngram-source-textarea"
          className="textarea"
          placeholder="Click 'Load synthetic IMRaD demo text' or enter synthetic academic sentences..."
          value={ngramText}
          onChange={(event) => onChangeNgramText(event.target.value)}
        />
      </div>

      {state.lastNgramResult && (
        <div className="stack-sm" data-testid="ngram-results-section">
          <p className="small muted" style={{ margin: 0 }}>
            {state.lastNgramResult.disclosure}
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Surface (Exact UTF-16)</th>
                  <th>Tokens</th>
                  <th>Local Count</th>
                  <th>Sections</th>
                  <th>Exact UTF-16 Spans</th>
                  <th>Nested</th>
                </tr>
              </thead>
              <tbody>
                {state.lastNgramResult.candidates.slice(0, 40).map((cand) => (
                  <tr key={`${cand.tokenCount}-${cand.surface}`}>
                    <td>
                      <strong>{cand.surface}</strong>
                    </td>
                    <td className="mono">{cand.tokenCount}</td>
                    <td className="mono">{cand.frequency}</td>
                    <td>{cand.sections.join(', ')}</td>
                    <td className="mono small">
                      {cand.spans
                        .slice(0, 3)
                        .map((s) => `[${s.start}..${s.end}]`)
                        .join(', ')}
                    </td>
                    <td className="small">{cand.nestedInsideLonger ? 'Nested' : 'Maximal'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

export function PhrasebankPortableExportTabPanel({
  state,
  workspace,
  workspaceIsEmpty,
  controller,
  portableFileInputRef,
  portableSyntheticConsent,
  onChangePortableSyntheticConsent,
  portableDiscardConfirm,
  onChangePortableDiscardConfirm,
  onSavePortable,
  onExportPresentation,
}: {
  readonly state: PhrasebankControllerState;
  readonly workspace: PhraseEditorialWorkspaceSnapshot;
  readonly workspaceIsEmpty: boolean;
  readonly controller: PhrasebankSessionController;
  readonly portableFileInputRef: RefObject<HTMLInputElement | null>;
  readonly portableSyntheticConsent: boolean;
  readonly onChangePortableSyntheticConsent: (c: boolean) => void;
  readonly portableDiscardConfirm: boolean;
  readonly onChangePortableDiscardConfirm: (c: boolean) => void;
  readonly onSavePortable: () => void;
  readonly onExportPresentation: (format: PhrasebankPresentationFormat) => void;
}) {
  return (
    <div className="workbench-grid-equal">
      <section className="panel stack-md" aria-labelledby="portable-workspace-heading">
        <div>
          <p className="status-label">SEPARATE PORTABLE WORKSPACE (P6 — NOT CANONICAL BACKUP)</p>
          <h2 id="portable-workspace-heading">
            Save &amp; Reopen Phrase/Editorial Workspace JSON
          </h2>
          <p className="muted small">
            Uses the separate{' '}
            <span className="mono">termforge-phrase-editorial-workspace</span> v1 envelope with
            SHA-256 tamper/corruption integrity verification (max 2 MiB, synthetic-only). Canonical{' '}
            <span className="mono">termforge-backup</span> v1 files are rejected here and must be
            restored via <Link href="/exchange">/exchange</Link>.
          </p>
        </div>

        <div className="row-inline">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!state.portableBudget.portableSaveable}
            onClick={onSavePortable}
          >
            Save portable workspace JSON
          </button>
          {state.lastSavedPortable && (
            <span className="small muted mono">
              Last saved: {state.lastSavedPortable.filename} ({state.lastSavedPortable.byteLength} B)
            </span>
          )}
        </div>

        <hr className="divider" />

        <div className="stack-sm">
          <h3>Reopen Verified Portable Workspace</h3>
          <div className="field">
            <label htmlFor="open-portable-file-input">
              Select portable workspace JSON (max 2 MiB)
            </label>
            <input
              ref={portableFileInputRef}
              id="open-portable-file-input"
              data-testid="open-portable-file-input"
              type="file"
              accept=".json,application/json"
              className="input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void controller.stagePortableFileUpload(file);
                }
              }}
            />
          </div>

          {state.stagedPortable && (
            <div
              className="panel stack-sm"
              style={{ background: 'var(--surface-subtle)' }}
              data-testid="staged-portable-preview"
            >
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <strong>{state.stagedPortable.filename}</strong>
                <span className="tag tag-accent">SHA-256 Verified</span>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Workspace Rev {state.stagedPortable.envelope.snapshot.workspaceRevision} |{' '}
                {state.stagedPortable.envelope.snapshot.phrases.length} phrases |{' '}
                {state.stagedPortable.envelope.snapshot.variants.length} variants |{' '}
                {state.stagedPortable.envelope.snapshot.rules.length} literal rules |{' '}
                {state.stagedPortable.envelope.snapshot.profiles.length} profiles
              </p>
              <p className="small muted" style={{ margin: 0 }}>
                {state.stagedPortable.envelope.integrityDisclosure}
              </p>

              <label className="checkbox-row small">
                <input
                  type="checkbox"
                  data-testid="portable-open-consent"
                  checked={portableSyntheticConsent}
                  onChange={(event) => onChangePortableSyntheticConsent(event.target.checked)}
                />
                <span>
                  I confirm this file contains synthetic/non-confidential fixtures only (G4 NOT
                  READY) and will load into this session-only Phrasebank &amp; Editorial workspace.
                </span>
              </label>

              {!workspaceIsEmpty && (
                <label className="checkbox-row small">
                  <input
                    type="checkbox"
                    data-testid="portable-discard-confirm"
                    checked={portableDiscardConfirm}
                    onChange={(event) => onChangePortableDiscardConfirm(event.target.checked)}
                  />
                  <span>
                    Current session workspace is non-empty (Rev {workspace.workspaceRevision}). I
                    have exported what I need and confirm discarding current session edits.
                  </span>
                </label>
              )}

              <div className="row-inline">
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="confirm-open-portable-btn"
                  onClick={() => {
                    const ok = controller.confirmOpenPortableWorkspace({
                      syntheticConsentChecked: portableSyntheticConsent,
                      confirmDiscardNonEmpty: portableDiscardConfirm,
                    });
                    if (ok) {
                      onChangePortableSyntheticConsent(false);
                      onChangePortableDiscardConfirm(false);
                      if (portableFileInputRef.current) {
                        portableFileInputRef.current.value = '';
                      }
                    }
                  }}
                >
                  Open verified workspace
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    controller.clearStagedPortable();
                    if (portableFileInputRef.current) {
                      portableFileInputRef.current.value = '';
                    }
                  }}
                >
                  Cancel file
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel stack-md" aria-labelledby="presentation-export-heading">
        <div>
          <p className="status-label">PRESENTATION EXPORTS WITH EXPLICIT LOSS REPORT (P6)</p>
          <h2 id="presentation-export-heading">CSV / Markdown / TXT Presentation Exports</h2>
          <p className="muted small">
            Read-only flat projections of matching phrasebank variants (CSV applies formula
            injection neutralization without mutating stored text). Explicitly <strong>NOT</strong>{' '}
            a recoverable backup and <strong>NOT</strong> TBX/TMX interchange.
          </p>
        </div>

        <div className="row-inline">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="export-presentation-csv-btn"
            onClick={() => onExportPresentation('csv')}
          >
            Download CSV
          </button>
          <button
            type="button"
            className="btn"
            data-testid="export-presentation-md-btn"
            onClick={() => onExportPresentation('md')}
          >
            Download Markdown
          </button>
          <button
            type="button"
            className="btn"
            data-testid="export-presentation-txt-btn"
            onClick={() => onExportPresentation('txt')}
          >
            Download TXT
          </button>
        </div>

        {state.lastExportResult && (
          <div className="stack-sm" data-testid="export-loss-report">
            <div className="banner banner-warning" style={{ marginBottom: 0 }}>
              <strong>Explicit Export Loss Report:</strong>{' '}
              {state.lastExportResult.lossReport.disclosure}
            </div>
            <div className="small">
              <strong>Exported rows:</strong>{' '}
              {state.lastExportResult.lossReport.exportedVariantRows} |{' '}
              <strong>Omitted rules:</strong> {state.lastExportResult.lossReport.omittedRuleCount} |{' '}
              <strong>Omitted profiles:</strong>{' '}
              {state.lastExportResult.lossReport.omittedProfileCount} |{' '}
              <strong>Omitted batch audit IDs:</strong>{' '}
              {state.lastExportResult.lossReport.omittedBatchAuditCount}
            </div>
            <ul className="preview-list" style={{ margin: 0 }}>
              {state.lastExportResult.lossReport.lostFields.map((field) => (
                <li key={field} className="small muted">
                  {field}
                </li>
              ))}
            </ul>
            <pre className="code-preview">
              {state.lastExportResult.content || '(0 rows in presentation export)'}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
