'use client';

import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import { LocalModelInstallCard } from '@/components/LocalModelInstallCard';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import type { GlobalNavigationIntent } from '@/features/global-search/global-search-types';
import { SemanticIndexSettingsPanel } from './SemanticIndexSettingsPanel';
import { getInventoryPresentation } from './settings-index-presentation';
import { SettingsInformationPanel, type SettingsSection } from './SettingsInformationPanel';

type SettingsIntent = Extract<GlobalNavigationIntent, { kind: 'settings-panel' }>;

const SECTIONS: readonly { key: SettingsSection; title: string; description: string }[] = [
  { key: 'general', title: 'General', description: 'Workspace behavior and supported preferences.' },
  { key: 'local-model-settings', title: 'Local Models', description: 'Optional local similarity-assisted retrieval.' },
  { key: 'semantic-index', title: 'Semantic Index', description: 'Rebuildable derived vectors, separate from approved terminology.' },
  { key: 'ai-connection-settings', title: 'AI Connections', description: 'Optional external assistance, separate from the local model.' },
  { key: 'search-preferences', title: 'Search Preferences', description: 'Search selection and actual execution are distinct.' },
  { key: 'privacy-storage', title: 'Privacy & Storage', description: 'Explicit persistence and transfer boundaries.' },
  { key: 'advanced-diagnostics', title: 'Advanced Diagnostics', description: 'Sanitized local operational status, not scientific qualification.' },
];

export function SettingsWorkspace() {
  const globalSearch = useGlobalSearch();
  const { state, runtimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const [section, setSection] = useState<SettingsSection>('local-model-settings');
  const heading = useRef<HTMLHeadingElement>(null);
  const [focusRequest, setFocusRequest] = useState<number | null>(null);
  const token = globalSearch.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (token === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (candidate): candidate is SettingsIntent =>
        candidate.kind === 'settings-panel' && candidate.route === '/settings',
    );
    if (!intent) return;
    setSection(intent.panel);
    setFocusRequest(token);
  }, [globalSearch.consumeFocusIntent, token]);
  useEffect(() => {
    if (focusRequest !== null) heading.current?.focus();
  }, [focusRequest]);

  const active = SECTIONS.find(item => item.key === section)!;
  return (
    <>
      <AppHeader />
      <main className="workspace-container settings-pilot settings-workspace">
        <header className="masthead">
          <p className="eyebrow">WORKSPACE PREFERENCES</p>
          <h1>Settings</h1>
          <p className="lede">Manage the local research engine, search behavior, optional AI and storage.</p>
        </header>
        <div className="settings-pilot-layout">
          <nav className="panel stack-sm settings-pilot-nav settings-category-nav" aria-label="Settings sections">
            <p className="status-label">Settings</p>
            {SECTIONS.map(item => (
              <button key={item.key} type="button"
                className={section === item.key ? 'btn btn-primary' : 'btn btn-subtle'}
                aria-pressed={section === item.key} onClick={() => setSection(item.key)}>
                {item.title}
              </button>
            ))}
            <p className="small muted">Controls affect this workspace; model operations remain explicit.</p>
          </nav>
          <section className="panel stack-md settings-pilot-content"
            aria-labelledby="settings-pilot-heading"
            data-testid="global-search-settings-panel" data-settings-panel-kind={section}>
            <div className="settings-section-heading">
              <h2 ref={heading} tabIndex={-1} id="settings-pilot-heading">{active.title}</h2>
              <p className="small muted">{active.description}</p>
            </div>
            <p className="small muted">Opening Settings does not start a model download,
              runtime load, index build or external AI request.</p>
            {section === 'local-model-settings' ? (
              <>
                <div className="banner banner-info small">Exact and lexical search work without this model.
                  Install only for optional local similarity assistance. Installation, loading and indexing are separate actions.</div>
                <dl className="settings-status-list" data-testid="settings-model-summary">
                  <dt>Installation</dt><dd>{state.statusLabel}</dd>
                  <dt>Runtime</dt><dd>{runtimeState.statusLabel}</dd>
                  <dt>Active backend</dt><dd>{runtimeState.backend === 'none' ? 'None' : runtimeState.backend.toUpperCase()}</dd>
                  <dt>Index coverage</dt><dd>{semanticIdx ? getInventoryPresentation(semanticIdx.state).label : 'Unavailable'}</dd>
                  <dt>Initial search mode</dt><dd>Exact + lexical</dd>
                  <dt>Storage source</dt><dd>{state.sourceLabel}</dd>
                </dl>
                <LocalModelInstallCard includeSemanticIndex={false} />
                <button type="button" className="btn" onClick={() => setSection('semantic-index')}>Manage Semantic Index</button>
              </>
            ) : section === 'semantic-index' ? (
              <>
                <SemanticIndexSettingsPanel />
                <p className="small muted">Checking eligible records reconciles the derived cache without running model inference.
                  Approved records and installed model files are not cleared.</p>
                <button type="button" className="btn" onClick={() => setSection('local-model-settings')}>Manage Local Models</button>
              </>
            ) : section === 'ai-connection-settings' ? (
              <AiConnectionSettingsPanel section="external" />
            ) : (
              <SettingsInformationPanel section={section} onSelectSection={setSection} />
            )}
          </section>
        </div>
      </main>
    </>
  );
}
