'use client';

import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { getInventoryPresentation } from './settings-index-presentation';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { useUiContrast } from '@/features/ui-contrast/UiContrastProvider';
import { SEARCH_COPY, readinessMessage } from '@/features/global-search/terminology-search-copy';
import { ContextualHelp } from '@/components/ContextualHelp';
export type { SettingsPanelKey as SettingsSection } from '@/features/global-search/global-search-types';
import type { SettingsPanelKey as SettingsSection } from '@/features/global-search/global-search-types';

export function SettingsInformationPanel({section}:{section:SettingsSection}){
  const {manifest,state,runtimeState}=useLocalModel();
  const semanticIdx=useOptionalSemanticIndex();
  const search=useGlobalSearch();
  const {locale,setLocale,t}=useUiLocale();
  const {preference,setContrast,resetContrast}=useUiContrast();
  const copy=SEARCH_COPY[locale];
  const status=search.semanticStatus;
  if(section==='general')return <div className="stack-sm">
    <h3>{t('shell.language')}</h3>
    <div className="row-inline" role="group" aria-label={t('shell.language')}>
      <button type="button" className={locale==='en'?'btn btn-primary':'btn'} data-testid="settings-locale-en" lang="en" aria-pressed={locale==='en'} onClick={()=>setLocale('en')}>English</button>
      <button type="button" className={locale==='tr'?'btn btn-primary':'btn'} data-testid="settings-locale-tr" lang="tr" aria-pressed={locale==='tr'} onClick={()=>setLocale('tr')}>Türkçe</button>
    </div>
    <p>{t('settings.languageBody')}</p>
    <h3>{t('settings.contrastTitle')}</h3>
    <div className="row-inline" role="group" aria-label={t('settings.contrastTitle')}>
      <button type="button" className={preference===null?'btn btn-primary':'btn'} data-testid="settings-contrast-system" aria-pressed={preference===null} onClick={resetContrast}>{t('settings.contrastSystem')}</button>
      <button type="button" className={preference==='default'?'btn btn-primary':'btn'} data-testid="settings-contrast-default" aria-pressed={preference==='default'} onClick={()=>setContrast('default')}>{t('settings.contrastDefault')}</button>
      <button type="button" className={preference==='high'?'btn btn-primary':'btn'} data-testid="settings-contrast-high" aria-pressed={preference==='high'} onClick={()=>setContrast('high')}>{t('settings.contrastHigh')}</button>
    </div>
    <p>{t('settings.contrastBody')}</p>
    <h3>{t('shell.localWorkspace')}</h3>
    <p>{t('settings.localBody')}</p>
    <p className="small muted">{t('settings.noAuto')}</p>
  </div>;
  if(section==='search-preferences')return <div className="stack-md">
    <h3>{copy.lexical}</h3>
    <p>{t('settings.lexicalBody')}</p>
    <div className="panel stack-sm">
      <label className="checkbox-row"><input type="checkbox" data-testid="settings-semantic-toggle" checked={status.enabled} disabled={!status.available} aria-describedby="settings-search-readiness-description" onChange={e=>search.setSemanticOptIn(e.target.checked)}/><strong>{copy.semantic}</strong></label>
      <ContextualHelp label={copy.semanticHelpLabel} description={copy.semanticHelp} example={copy.semanticExample}/>
      <p className="small muted" id="settings-search-readiness-description" data-testid="settings-search-readiness" data-readiness={status.readiness.reason}>
        {readinessMessage(locale,status.readiness.reason)}
        {status.readiness.eligible!==null&&status.readiness.indexed!==null?` · ${status.readiness.indexed}/${status.readiness.eligible}`:''}
      </p>
      <p className="small" data-testid="settings-search-session-mode">{t('settings.sessionSelection')} {status.enabled?t('settings.combinedRequested'):copy.lexicalShort}</p>
      <p className="small muted">{t('settings.searchActual')}</p>
      {status.available&&!status.enabled&&<p role="status">{t('settings.availableOff')}</p>}
    </div>
    <h3>{t('settings.directLookup')}</h3>
    <p>{t('settings.directBody')}</p>
  </div>;
  if(section==='privacy-storage')return <div className="stack-sm">
    <h3>{t('settings.privacyTitle')}</h3>
    <dl className="settings-status-list">
      <dt>{t('nav.lexicon')}</dt><dd>{t('settings.privacyLexicon')}</dd>
      <dt>{t('nav.phrasebank')}</dt><dd>{t('settings.privacyPhrasebank')}</dd>
      <dt>{t('settings.derived')}</dt><dd>{semanticIdx?semanticIdx.state.persistenceEnabled?t('settings.persistOn'):t('settings.persistOff'):t('qa.unavailable')}</dd>
      <dt>{t('settings.temporary')}</dt><dd>{t('settings.temporaryBody')}</dd>
      <dt>{t('settings.credentials')}</dt><dd>{t('settings.credentialsBody')}</dd>
    </dl>
    <p className="small muted">{t('settings.backupBody')}</p>
  </div>;
  if(section!=='advanced-diagnostics')return null;
  return <div className="stack-sm" data-testid="settings-safe-diagnostics">
    <p className="small muted">{t('settings.diagnosticsBody')}</p>
    <dl className="settings-status-list">
      <dt>{t('settings.repo')}</dt><dd>{manifest.repoId}</dd>
      <dt>{t('settings.revision')}</dt><dd className="mono">{manifest.revision}</dd>
      <dt>{t('settings.verified')}</dt><dd>{state.verifiedFiles.length}/{manifest.assets.length}</dd>
      <dt>{t('settings.installation')}</dt><dd>{state.status}</dd>
      <dt>{t('settings.runtime')}</dt><dd>{runtimeState.status}</dd>
      <dt>{t('settings.backend')}</dt><dd>{runtimeState.backend}</dd>
      <dt>{t('settings.section.semantic-index')}</dt><dd>{semanticIdx?.state.status??t('qa.unavailable')}</dd>
      <dt>{t('settings.coverage')}</dt><dd>{semanticIdx?getInventoryPresentation(semanticIdx.state,locale).label:t('qa.unavailable')}</dd>
      <dt>{t('settings.indexVersion')}</dt><dd>{semanticIdx?.state.indexVersion??t('qa.unavailable')}</dd>
      <dt>{t('settings.quarantine')}</dt><dd>{semanticIdx?.state.corruptedRowsQuarantined??t('qa.unavailable')}</dd>
    </dl>
    <p className="small muted">{t('settings.noScience')} G4 NOT READY · G5 NOT ESTABLISHED · G6 NOT APPROVED.</p>
  </div>;
}
