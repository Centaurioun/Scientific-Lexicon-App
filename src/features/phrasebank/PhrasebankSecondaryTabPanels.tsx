'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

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
  const { t } = useUiLocale();
  return (
    <div className="workbench-grid">
      <section className="panel stack-md" aria-labelledby="editorial-rules-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">{t('pb.secondary.profilesLabel')}</p>
            <h2 id="editorial-rules-heading">{t('pb.secondary.profilesHeading')}</h2>
          </div>
          <span className="tag tag-amber">{t('pb.secondary.advisoryOnly')}</span>
        </div>

        <div className="banner banner-info" style={{ marginBottom: 0 }}>
          {t('pb.secondary.profilesBody')}
        </div>

        {workspace.profiles.length > 0 ? (
          <div className="field">
            <label htmlFor="profile-selector">{t('pb.secondary.profileInspection')}</label>
            <select
              id="profile-selector"
              data-testid="editorial-profile-selector"
              className="select"
              value={effectiveProfileId}
              onChange={(event) => onSelectProfileId(event.target.value)}
            >
              {workspace.profiles.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.name} ({prof.locale}, {prof.ruleIds.length} {t('pb.secondary.rules')})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="empty-state">
            <h3>{t('pb.secondary.emptyProfiles')}</h3>
            <p>
              {t('pb.secondary.emptyProfilesBody')}
            </p>
          </div>
        )}

        <div
          className="panel stack-sm"
          style={{ background: 'var(--surface-subtle)' }}
          data-testid="editorial-conflict-panel"
        >
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>{t('pb.secondary.conflictHeading')}</h3>
            <span
              className={`tag ${workspaceRuleConflicts.length > 0 ? 'tag-danger' : 'tag-accent'}`}
            >
              {workspaceRuleConflicts.length === 0
                ? t('pb.secondary.noConflicts')
                : `${workspaceRuleConflicts.length} ${t('pb.secondary.conflictsFlagged')}`}
            </span>
          </div>
          {workspaceRuleConflicts.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              {t('pb.secondary.noConflictsBody')}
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
          <DataTable wrapped caption={t('tableCaption.phrasebankEditorialRules')}>
            <thead>
              <tr>
                <DataTableHeaderCell>{t('pb.secondary.kind')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.languageScope')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.targetReplacement')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.case')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.status')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.action')}</DataTableHeaderCell>
              </tr>
            </thead>
              <tbody>
                {workspace.rules.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <span className="tag">{t(`pb.ruleKind.${rule.kind}`)}</span>
                    </td>
                    <td className="mono">
                      {formatLanguageUse(rule.language)} / {t(`pb.section.${rule.scopeSection}`)}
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
                    <td className="small">{rule.caseSensitive ? t('pb.secondary.exact') : t('pb.secondary.folded')}</td>
                    <td>
                      <span className={`tag ${rule.active ? 'tag-accent' : ''}`}>
                        {rule.active ? t('pb.secondary.active') : t('pb.secondary.inactive')}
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
                        {rule.active ? t('pb.secondary.disable') : t('pb.secondary.enable')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
          </DataTable>
        )}

        {wp06PolicyPreview && profileInspection && (
          <div className="stack-sm" data-testid="wp06-policy-projection">
            <h3>
              {t('pb.secondary.policyProjection')}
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
          <p className="status-label">{t('pb.secondary.ruleLabel')}</p>
          <h2 id="create-rule-heading">{t('pb.secondary.proposeRule')}</h2>
          <form className="stack-sm" onSubmit={onCreateRuleSubmit}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="new-rule-kind">{t('pb.secondary.ruleKind')}</label>
                <select
                  id="new-rule-kind"
                  data-testid="new-rule-kind-select"
                  className="select"
                  value={newRuleKind}
                  onChange={(event) =>
                    onChangeNewRuleKind(event.target.value as EditorialRuleKind)
                  }
                >
                  {(Object.keys(EDITORIAL_RULE_KIND_LABELS) as EditorialRuleKind[]).map((k) => (
                    <option key={k} value={k}>
                      {t(`pb.ruleOption.${k}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="new-rule-lang">{t('pb.secondary.language')}</label>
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
                <label htmlFor="new-rule-scope">{t('pb.secondary.scope')}</label>
                <select
                  id="new-rule-scope"
                  data-testid="new-rule-scope-select"
                  className="select"
                  value={newRuleScope}
                  onChange={(event) =>
                    onChangeNewRuleScope(event.target.value as EditorialRuleScope)
                  }
                >
                  <option value="all">{t('pb.secondary.allSections')}</option>
                  {(Object.keys(IMRAD_SECTION_LABELS) as (keyof typeof IMRAD_SECTION_LABELS)[]).map((k) => (
                    <option key={k} value={k}>
                      {t(`pb.section.${k}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="new-rule-target">{t('pb.secondary.literalTarget')}</label>
              <input
                id="new-rule-target"
                data-testid="new-rule-target-input"
                className="input"
                required
                placeholder={t('pb.secondary.targetPlaceholder')}
                value={newRuleTarget}
                onChange={(event) => onChangeNewRuleTarget(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-rule-replacement">
                {t('pb.secondary.replacement')} {newRuleKind === 'preferred-form' ? '*' : t('pb.secondary.optional')}
              </label>
              <input
                id="new-rule-replacement"
                data-testid="new-rule-replacement-input"
                className="input"
                required={newRuleKind === 'preferred-form'}
                placeholder={t('pb.secondary.replacementPlaceholder')}
                value={newRuleReplacement}
                onChange={(event) => onChangeNewRuleReplacement(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-rule-rationale">{t('pb.secondary.rationale')}</label>
              <input
                id="new-rule-rationale"
                data-testid="new-rule-rationale-input"
                className="input"
                required
                placeholder={t('pb.secondary.rationalePlaceholder')}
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
              <span>{t('pb.secondary.caseSensitive')}</span>
            </label>
            {effectiveProfileId && (
              <label className="checkbox-row small">
                <input
                  type="checkbox"
                  checked={attachRuleToProfile}
                  onChange={(event) => onChangeAttachRuleToProfile(event.target.checked)}
                />
                <span>{t('pb.secondary.attachRule')}</span>
              </label>
            )}
            <button
              type="submit"
              className="btn btn-primary"
              data-testid="propose-create-rule-btn"
            >
              {t('pb.secondary.previewRule')}
            </button>
          </form>
        </section>

        <section className="panel stack-sm" aria-labelledby="create-profile-heading">
          <p className="status-label">{t('pb.secondary.newProfileLabel')}</p>
          <h3 id="create-profile-heading">{t('pb.secondary.proposeProfile')}</h3>
          <form className="stack-sm" onSubmit={onCreateProfileSubmit}>
            <div className="field">
              <label htmlFor="new-profile-name">{t('pb.secondary.profileName')}</label>
              <input
                id="new-profile-name"
                className="input"
                required
                placeholder={t('pb.secondary.profilePlaceholder')}
                value={newProfileName}
                onChange={(event) => onChangeNewProfileName(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-profile-locale">{t('pb.secondary.locale')}</label>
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
              <label htmlFor="new-profile-desc">{t('pb.secondary.description')}</label>
              <input
                id="new-profile-desc"
                className="input"
                required
                placeholder={t('pb.secondary.descriptionPlaceholder')}
                value={newProfileDescription}
                onChange={(event) => onChangeNewProfileDescription(event.target.value)}
              />
            </div>
            <button type="submit" className="btn">
              {t('pb.secondary.previewProfile')}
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
  const { t } = useUiLocale();
  return (
    <section className="panel stack-md" aria-labelledby="ngram-demo-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">{t('pb.secondary.ngramLabel')}</p>
          <h2 id="ngram-demo-heading">{t('pb.secondary.ngramHeading')}</h2>
        </div>
        <div className="row-inline">
          <button
            type="button"
            className="btn"
            data-testid="load-ngram-demo-text-btn"
            onClick={() => onChangeNgramText(SYNTHETIC_IMRAD_DEMO_TEXT)}
          >
            {t('pb.secondary.loadNgram')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="run-ngram-demo-btn"
            disabled={ngramText.trim().length === 0}
            onClick={() => controller.runBoundedNgramDemo(ngramText, ngramMinN, ngramMaxN)}
          >
            {t('pb.secondary.runNgram')}
          </button>
        </div>
      </div>

      <div className="banner banner-info" style={{ marginBottom: 0 }}>
        {t('pb.secondary.ngramBody')}
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="ngram-min-n">{t('pb.secondary.minTokens')}</label>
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
            <option value={2}>2 {t('pb.secondary.tokens')}</option>
            <option value={3}>3 {t('pb.secondary.tokens')}</option>
            <option value={4}>4 {t('pb.secondary.tokens')}</option>
            <option value={5}>5 {t('pb.secondary.tokens')}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="ngram-max-n">{t('pb.secondary.maxTokens')}</label>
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
            <option value={2}>2 {t('pb.secondary.tokens')}</option>
            <option value={3}>3 {t('pb.secondary.tokens')}</option>
            <option value={4}>4 {t('pb.secondary.tokens')}</option>
            <option value={5}>5 {t('pb.secondary.tokens')}</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label htmlFor="ngram-source-textarea">
          {t('pb.secondary.ngramInput')} ({ngramText.length} / 50,000 {t('pb.secondary.utf16')})
        </label>
        <textarea
          id="ngram-source-textarea"
          data-testid="ngram-source-textarea"
          className="textarea"
          placeholder={t('pb.secondary.ngramPlaceholder')}
          value={ngramText}
          onChange={(event) => onChangeNgramText(event.target.value)}
        />
      </div>

      {state.lastNgramResult && (
        <div className="stack-sm" data-testid="ngram-results-section">
          <p className="small muted" style={{ margin: 0 }}>
            {state.lastNgramResult.disclosure}
          </p>
          <DataTable wrapped caption={t('tableCaption.phrasebankNgramCandidates')}>
            <thead>
              <tr>
                <DataTableHeaderCell>{t('pb.secondary.surface')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.tokens')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.localCount')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.sections')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.spans')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('pb.secondary.nested')}</DataTableHeaderCell>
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
                  <td className="small">{cand.nestedInsideLonger ? t('pb.secondary.nestedValue') : t('pb.secondary.maximal')}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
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
  const { t } = useUiLocale();
  return (
    <div className="workbench-grid-equal">
      <section className="panel stack-md" aria-labelledby="portable-workspace-heading">
        <div>
          <p className="status-label">{t('pb.secondary.portableLabel')}</p>
          <h2 id="portable-workspace-heading">
            {t('pb.secondary.savePortableHeading')}
          </h2>
          <p className="muted small">
            {t('pb.secondary.portableBody')}{' '}<Link href="/exchange">/exchange</Link>.
          </p>
        </div>

        <div className="row-inline">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!state.portableBudget.portableSaveable}
            onClick={onSavePortable}
          >
            {t('pb.secondary.savePortable')}
          </button>
          {state.lastSavedPortable && (
            <span className="small muted mono">
              {t('pb.secondary.lastSaved')} {state.lastSavedPortable.filename} ({state.lastSavedPortable.byteLength} B)
            </span>
          )}
        </div>

        <hr className="divider" />

        <div className="stack-sm">
          <h3>{t('pb.secondary.reopen')}</h3>
          <div className="field">
            <label htmlFor="open-portable-file-input">
              {t('pb.secondary.choosePortable')}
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
                <span className="tag tag-accent">{t('pb.secondary.verified')}</span>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                {t('pb.secondary.workspaceRev')} {state.stagedPortable.envelope.snapshot.workspaceRevision} |{' '}
                {state.stagedPortable.envelope.snapshot.phrases.length} {t('pb.secondary.phrasesCount')} |{' '}
                {state.stagedPortable.envelope.snapshot.variants.length} {t('pb.secondary.variantsCount')} |{' '}
                {state.stagedPortable.envelope.snapshot.rules.length} {t('pb.secondary.literalRulesCount')} |{' '}
                {state.stagedPortable.envelope.snapshot.profiles.length} {t('pb.secondary.profilesCount')}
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
                  {t('pb.secondary.openConsent')}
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
                    {t('pb.secondary.discardConsent').replace('{revision}', String(workspace.workspaceRevision))}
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
                  {t('pb.secondary.openPortable')}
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
                  {t('pb.secondary.cancelFile')}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel stack-md" aria-labelledby="presentation-export-heading">
        <div>
          <p className="status-label">{t('pb.secondary.presentationLabel')}</p>
          <h2 id="presentation-export-heading">{t('pb.secondary.presentationHeading')}</h2>
          <p className="muted small">
            {t('pb.secondary.presentationBody')}
          </p>
        </div>

        <div className="row-inline">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="export-presentation-csv-btn"
            onClick={() => onExportPresentation('csv')}
          >
            {t('pb.secondary.downloadCsv')}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="export-presentation-md-btn"
            onClick={() => onExportPresentation('md')}
          >
            {t('pb.secondary.downloadMarkdown')}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="export-presentation-txt-btn"
            onClick={() => onExportPresentation('txt')}
          >
            {t('pb.secondary.downloadTxt')}
          </button>
        </div>

        {state.lastExportResult && (
          <div className="stack-sm" data-testid="export-loss-report">
            <div className="banner banner-warning" style={{ marginBottom: 0 }}>
              <strong>{t('pb.secondary.lossReport')}</strong>{' '}
              {state.lastExportResult.lossReport.disclosure}
            </div>
            <div className="small">
              <strong>{t('pb.secondary.exportedRows')}</strong>{' '}
              {state.lastExportResult.lossReport.exportedVariantRows} |{' '}
              <strong>{t('pb.secondary.omittedRules')}</strong> {state.lastExportResult.lossReport.omittedRuleCount} |{' '}
              <strong>{t('pb.secondary.omittedProfiles')}</strong>{' '}
              {state.lastExportResult.lossReport.omittedProfileCount} |{' '}
              <strong>{t('pb.secondary.omittedAudits')}</strong>{' '}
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
              {state.lastExportResult.content || t('pb.secondary.noRows')}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
