'use client';

import { useEffect, useRef, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { readinessMessage } from '@/features/global-search/terminology-search-copy';
import { AppHeader } from '@/components/AppHeader';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import { LocalModelInstallCard } from '@/components/LocalModelInstallCard';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useGlobalSearchSelector } from '@/features/global-search/GlobalSearchProvider';
import type { GlobalNavigationIntent } from '@/features/global-search/global-search-types';
import { SemanticIndexSettingsPanel } from './SemanticIndexSettingsPanel';
import { getInventoryPresentation } from './settings-index-presentation';
import { SettingsInformationPanel, type SettingsSection } from './SettingsInformationPanel';

type SettingsIntent = Extract<GlobalNavigationIntent, { kind: 'settings-panel' }>;

const SECTIONS = ['general','local-model-settings','semantic-index','ai-connection-settings','search-preferences','privacy-storage','advanced-diagnostics'] as const satisfies readonly SettingsSection[];

export function SettingsWorkspace() {
  const {t,locale}=useUiLocale();
  const { token, consumeFocusIntent, readinessReason } = useGlobalSearchSelector((s) => ({
    token: s.pendingFocusIntent?.token ?? null,
    consumeFocusIntent: s.consumeFocusIntent,
    readinessReason: s.semanticStatus.readiness.reason,
  }));
  const { state, runtimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const [section, setSection] = useState<SettingsSection>('general');
  const heading = useRef<HTMLHeadingElement>(null);
  const [focusRequest, setFocusRequest] = useState<number | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('chatgpt') || params.get('openSettings') === 'ai-connections') {
      setSection('ai-connection-settings');
      return;
    }
    const requestedSection = params.get('section');
    if (requestedSection && (SECTIONS as readonly string[]).includes(requestedSection)) {
      setSection(requestedSection as SettingsSection);
    }
  }, []);
  useEffect(() => {
    if (token === null) return;
    const intent = consumeFocusIntent(
      (candidate): candidate is SettingsIntent =>
        candidate.kind === 'settings-panel' && candidate.route === '/settings',
    );
    if (!intent) return;
    setSection(intent.panel);
    setFocusRequest(token);
  }, [consumeFocusIntent, token]);
  useEffect(() => {
    if (focusRequest !== null) heading.current?.focus();
  }, [focusRequest]);

  return (
    <>
      <AppHeader />
      <main className="workspace-container settings-pilot settings-workspace">
        <header className="masthead">
          <p className="eyebrow">{t('settings.eyebrow')}</p>
          <h1>{t('nav.settings')}</h1>
          <p className="lede">{t('settings.intro')}</p>
        </header>
        <div className="settings-pilot-layout">
          <nav className="panel stack-sm settings-pilot-nav settings-category-nav" aria-label={t('settings.sections')}>
            <p className="status-label">{t('nav.settings')}</p>
            {SECTIONS.map(item => (
              <button key={item} type="button" data-testid={'settings-section-'+item}
                className={section === item ? 'btn btn-primary' : 'btn btn-subtle'}
                aria-pressed={section === item} onClick={() => setSection(item)}>
                {t(`settings.section.${item}`)}
              </button>
            ))}
            
          </nav>
          <section className="panel stack-md settings-pilot-content"
            aria-labelledby="settings-pilot-heading"
            data-testid="global-search-settings-panel" data-settings-panel-kind={section}>
            <div className="settings-section-heading">
              <h2 ref={heading} tabIndex={-1} id="settings-pilot-heading">{t(`settings.section.${section}`)}</h2>
              <p className="small muted">{t(`settings.description.${section}`)}</p>
            </div>

            {section === 'local-model-settings' ? (
              <>
                <div className="banner banner-info small">{t('settings.modelPurpose')}</div>
                <dl className="settings-status-list" data-testid="settings-model-summary">
                  <dt>{t('settings.installation')}</dt><dd>{t(`install.${state.status}`)}</dd>
                  <dt>{t('settings.runtime')}</dt><dd>{t(`runtime.${runtimeState.status}`)}</dd>
                  <dt>{t('settings.backend')}</dt><dd>{runtimeState.backend === 'none' ? t('settings.none') : runtimeState.backend.toUpperCase()}</dd>
                  <dt>{t('settings.coverage')}</dt><dd>{semanticIdx ? getInventoryPresentation(semanticIdx.state,locale).label : t('qa.unavailable')}</dd>
                  <dt>{t('settings.searchReadiness')}</dt><dd>{readinessMessage(locale,readinessReason)}</dd>
                  <dt>{t('settings.source')}</dt><dd>{t(`model.source.${state.installSourceKind}`)}</dd>
                </dl>
                <LocalModelInstallCard includeSemanticIndex={false} />

              </>
            ) : section === 'semantic-index' ? (
              <>
                <SemanticIndexSettingsPanel />

              </>
            ) : section === 'ai-connection-settings' ? (
              <AiConnectionSettingsPanel section="external" />
            ) : (
              <SettingsInformationPanel section={section} />
            )}
          </section>
        </div>
      </main>
    </>
  );
}
