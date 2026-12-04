'use client';

import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import { useGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import type { GlobalNavigationIntent } from '@/features/global-search/global-search-types';

type SettingsIntent = Extract<GlobalNavigationIntent, { kind: 'settings-panel' }>;
type SettingsSection = SettingsIntent['panel'];

export function SettingsWorkspace() {
  const globalSearch = useGlobalSearch();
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
  // The consumed intent clears the provider token. A separate local request
  // survives that update and focuses the committed section even if unchanged.
  useEffect(() => {
    if (focusRequest !== null) heading.current?.focus();
  }, [focusRequest]);

  return (
    <>
      <AppHeader />
      <main className="workspace-container settings-pilot">
        <header className="masthead">
          <p className="eyebrow">WORKSPACE PREFERENCES</p>
          <h1>Settings</h1>
          <p className="lede">Manage local search assistance and optional AI connections.</p>
        </header>
        <div className="settings-pilot-layout">
          <nav className="panel stack-sm settings-pilot-nav" aria-label="Settings sections">
            <button type="button" className={section === 'local-model-settings' ? 'btn btn-primary' : 'btn'}
              aria-pressed={section === 'local-model-settings'}
              onClick={() => setSection('local-model-settings')}>Local Models &amp; Semantic Index</button>
            <button type="button" className={section === 'ai-connection-settings' ? 'btn btn-primary' : 'btn'}
              aria-pressed={section === 'ai-connection-settings'}
              onClick={() => setSection('ai-connection-settings')}>AI Connections</button>
          </nav>
          <section className="panel stack-md settings-pilot-content"
            aria-labelledby="settings-pilot-heading"
            data-testid="global-search-settings-panel" data-settings-panel-kind={section}>
            <h2 ref={heading} tabIndex={-1} id="settings-pilot-heading">
              {section === 'local-model-settings'
                ? 'Local EmbeddingGemma 2 & Semantic Index Settings'
                : 'AI Provider Connection Settings'}
            </h2>
            <p className="small muted">Opening Settings does not start a model download,
              runtime load, index build or external AI request.</p>
            <AiConnectionSettingsPanel section={section === 'local-model-settings' ? 'local' : 'external'} />
          </section>
        </div>
      </main>
    </>
  );
}
