'use client';

import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { getInventoryPresentation } from './settings-index-presentation';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { SEARCH_COPY, readinessMessage } from '@/features/global-search/terminology-search-copy';

export type { SettingsPanelKey as SettingsSection } from '@/features/global-search/global-search-types';
import type { SettingsPanelKey as SettingsSection } from '@/features/global-search/global-search-types';

export function SettingsInformationPanel({ section, onSelectSection }: {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
}) {
  const { manifest, state, runtimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const search = useGlobalSearch();
  const {locale} = useUiLocale();
  const copy = SEARCH_COPY[locale];
  if (section === 'general') return (
    <div className="stack-sm">
      <h3>Scientific workbench</h3>
      <p>Local-first terminology, manuscript and phraseology tools. Text language is selected within each workflow.</p>
      <p className="small muted">No additional global language, history or startup preferences are implemented.</p>
    </div>
  );
  if (section === 'search-preferences') return (
    <div className="stack-md">
      <h3>Global Search</h3>
      <div className="banner banner-info small"><strong>Exact + lexical</strong> — available without the local model; exact scientific matches have priority.</div>
      <div className="panel stack-sm">
        <strong>{copy.semantic}</strong>
        <p className="small muted" data-testid="settings-search-readiness" data-readiness={search.semanticStatus.readiness.reason}>
          {readinessMessage(locale,search.semanticStatus.readiness.reason)}
          {search.semanticStatus.readiness.eligible!==null&&search.semanticStatus.readiness.indexed!==null?
            ` · ${search.semanticStatus.readiness.indexed}/${search.semanticStatus.readiness.eligible}`:''}
        </p>
        <p className="small" data-testid="settings-search-session-mode">Session selection: {search.semanticStatus.enabled ? 'Combined requested' : 'Exact + lexical'}</p>
        {/* Full Settings controls and localization remain B06. The shared readiness message
            already names the relevant existing category; no generic setup link. */}
        <p className="small muted">The palette reports actual execution and fallback per query. No persisted default or standalone semantic-only mode is implemented.</p>
      </div>
      <h3>Lexicon lookup</h3>
      <p>Direct lookup remains strict: literal substring, exact surface, prefix and separate case-insensitive view.</p>
      <p className="small muted">Related concepts are advisory and separate from direct lookup. Model availability never changes scientific identity or merges records.</p>
    </div>
  );
  if (section === 'privacy-storage') return (
    <div className="stack-sm">
      <h3>Local data boundaries</h3>
      <dl className="settings-status-list">
        <dt>Approved Lexicon</dt><dd>Canonical browser-local IndexedDB; reviewed changes only.</dd>
        <dt>Phrasebank</dt><dd>Independent workspace; explicit local persistence or portable save.</dd>
        <dt>Derived vectors</dt><dd>{semanticIdx ? semanticIdx.state.persistenceEnabled ? 'Local persistence enabled' : 'Local persistence disabled' : 'Unavailable'}</dd>
        <dt>Discover and queries</dt><dd>Temporary memory only; source retention requires explicit approval.</dd>
        <dt>External credentials</dt><dd>Session RAM only; explicit payload review, consent and authorization required for transfer.</dd>
      </dl>
      <p className="small muted">Manage canonical backups and recovery in Data Management; model files and derived caches are separate from canonical backups.</p>
      <button className="btn" type="button" onClick={() => onSelectSection('semantic-index')}>Manage derived cache</button>
    </div>
  );
  if (section !== 'advanced-diagnostics') return null;
  return (
    <div className="stack-sm" data-testid="settings-safe-diagnostics">
      <p className="small muted">Only allowlisted operational metadata is shown here. No credentials, source text, queries, vector values or raw error payloads.</p>
      <dl className="settings-status-list">
        <dt>Model repository</dt><dd>{manifest.repoId}</dd>
        <dt>Pinned revision</dt><dd className="mono">{manifest.revision}</dd>
        <dt>Verified files</dt><dd>{state.verifiedFiles.length}/{manifest.assets.length}</dd>
        <dt>Installation status</dt><dd>{state.status}</dd>
        <dt>Runtime status</dt><dd>{runtimeState.status}</dd>
        <dt>Backend</dt><dd>{runtimeState.backend}</dd>
        <dt>Index status</dt><dd>{semanticIdx?.state.status ?? 'Unavailable'}</dd>
        <dt>Inventory</dt><dd>{semanticIdx ? getInventoryPresentation(semanticIdx.state).label : 'Unavailable'}</dd>
        <dt>Cache version</dt><dd>{semanticIdx?.state.indexVersion ?? 'Unavailable'}</dd>
        <dt>Quarantined derived rows</dt><dd>{semanticIdx?.state.corruptedRowsQuarantined ?? 'Unavailable'}</dd>
      </dl>
      <p className="small muted">Synthetic runtime diagnostics do not establish G5 scientific quality. G4 NOT READY · G5 NOT ESTABLISHED · G6 NOT APPROVED.</p>
    </div>
  );
}
