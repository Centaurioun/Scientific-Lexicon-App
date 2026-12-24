'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  formatExport,
  selectExportRows,
  summarizeExportProjection,
  type ExportFormat,
  type ExportLanguageFilter,
  type ExportScope,
  type ExportSort,
} from '@/application/exchange';
import { listLibrary } from '@/application/library';
import { AppHeader } from '@/components/AppHeader';
import type { LibrarySnapshot } from '@/domain/schema';
import { shouldApplySnapshotLoad } from '@/features/extraction/concurrency-controller';
import { getSessionExtractionRun } from '@/features/extraction/session-run-store';
import { BackupPanel } from './BackupPanel';
import { DataOperationsPanel } from './DataOperationsPanel';
import { QualityInspectorPanel } from './QualityInspectorPanel';
import { StagingCollectionsWorkspace } from './StagingCollectionsWorkspace';

function downloadExportFile(content: string, format: ExportFormat, scope: ExportScope): string {
  const mimeByFormat: Record<ExportFormat, string> = {
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    json: 'application/json',
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `termforge-${scope}-${stamp}.${format}`;
  const blob = new Blob([content], { type: `${mimeByFormat[format]};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

const DATA_TASKS = ['import','export','backup','restore','quality'] as const;
export type DataManagementTask = typeof DATA_TASKS[number];

export function ExportWorkspace() {
  const {t,locale}=useUiLocale();
  const [task,setTask]=useState<DataManagementTask>('import');
  const [importMode,setImportMode]=useState<'direct'|'staging-collections'>('direct');
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [scope, setScope] = useState<ExportScope>('library-expressions');
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [sort, setSort] = useState<ExportSort>('alphabetical');
  const [language, setLanguage] = useState<ExportLanguageFilter>('all');
  const [includeKnown, setIncludeKnown] = useState(true);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const snapshotLoadSeqRef = useRef(0);
  const loadedRevisionRef = useRef<number | null>(null);
  const loadedGenerationRef = useRef<string | null>(null);

  const sessionRun = getSessionExtractionRun();

  const loadSnapshot = useCallback(async (providedSnapshot?: LibrarySnapshot) => {
    const loadSeq = ++snapshotLoadSeqRef.current;
    if (providedSnapshot) {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        loadedRevisionRef.current = providedSnapshot.libraryRevision;
        loadedGenerationRef.current = providedSnapshot.libraryGeneration;
        setSnapshot(providedSnapshot);
        setStorageError(null);
        setLoading(false);
      }
      return;
    }
    if (mountedRef.current) {
      setLoading(true);
      setStorageError(null);
    }
    try {
      const repo = getBrowserLibraryRepository();
      const loaded = await listLibrary(repo);
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        loadedRevisionRef.current = loaded.libraryRevision;
        loadedGenerationRef.current = loaded.libraryGeneration;
        setSnapshot(loaded);
      }
    } catch (error) {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        loadedRevisionRef.current = null;
        loadedGenerationRef.current = null;
        setStorageError(
          error instanceof Error ? error.message : 'Unable to open browser IndexedDB library.',
        );
        setSnapshot(null);
      }
    } finally {
      if (
        shouldApplySnapshotLoad({
          mounted: mountedRef.current,
          capturedLoadSeq: loadSeq,
          currentLoadSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSnapshot();
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision((revision, generation) => {
      if (!mountedRef.current) return;
      if (
        revision !== loadedRevisionRef.current ||
        generation !== loadedGenerationRef.current
      ) {
        void loadSnapshot();
      }
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [loadSnapshot]);

  const rows = useMemo(() => {
    if (!snapshot) return [];
    return selectExportRows(snapshot, sessionRun, {
      scope,
      sort,
      language,
      includeKnown,
      includeInactive,
    });
  }, [snapshot, sessionRun, scope, sort, language, includeKnown, includeInactive]);

  const projectionSummary = useMemo(() => summarizeExportProjection(rows), [rows]);

  const formattedPreview = useMemo(() => formatExport(rows, format), [rows, format]);

  const handleDownloadExport = () => {
    const filename = downloadExportFile(formattedPreview, format, scope);
    setDownloadNotice(
      `Presentation export "${filename}" offered for browser download (${rows.length} rows, ${format.toUpperCase()}).`,
    );
  };

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container stack-md data-management-workspace">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t('data.eyebrow')}</p>
            <h1>{t('nav.data')}</h1>
            <p className="muted small">
              {t('data.intro')}
            </p>
          </div>
          <div className="row-inline">
            <button
              type="button"
              className="btn"
              onClick={() => void loadSnapshot()}
              disabled={loading}
            >
              {t('data.refresh')}
            </button>
          </div>
        </div>

        <div role="tablist" aria-label={t('data.tasks')} data-testid="data-management-task-cards" className="tabs" style={{flexWrap:'wrap'}}
          onKeyDown={event=>{
            const index=DATA_TASKS.indexOf(task);
            const next=event.key==='ArrowRight'?(index+1)%DATA_TASKS.length:event.key==='ArrowLeft'?(index+DATA_TASKS.length-1)%DATA_TASKS.length:event.key==='Home'?0:event.key==='End'?DATA_TASKS.length-1:-1;
            if(next<0)return;
            event.preventDefault();const selected=DATA_TASKS[next];setTask(selected);
            document.getElementById('data-task-'+selected)?.focus();
          }}>
          {DATA_TASKS.map(item=><button key={item} id={'data-task-'+item} data-testid={'data-task-'+item} type="button" role="tab" className="tab-btn" aria-selected={task===item} aria-controls={'data-panel-'+item} tabIndex={task===item?0:-1} onClick={()=>setTask(item)}>{t(`data.task.${item}`)}</button>)}
        </div>

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>{t('data.unavailable')}</strong> {storageError}
          </div>
        )}

        <div role="tabpanel" id="data-panel-import" aria-labelledby="data-task-import" hidden={task!=='import'} inert={task!=='import'} style={task!=='import'?{display:'none'}:undefined}>
          <div className="stack-md">
            <div
              className="row-inline"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem' }}
            >
              <div
                role="group"
                aria-label={locale === 'tr' ? 'İçe aktarım çalışma modu' : 'Import workflow mode'}
                className="tabs"
                data-testid="import-workflow-mode-switcher"
              >
                <button
                  type="button"
                  className="tab-btn"
                  data-testid="import-mode-direct-btn"
                  aria-pressed={importMode === 'direct'}
                  onClick={() => setImportMode('direct')}
                >
                  {locale === 'tr'
                    ? 'Doğrudan Paket ve Dosya İçe Aktarımı'
                    : 'Direct Pack & File Import'}
                </button>
                <button
                  type="button"
                  className="tab-btn"
                  data-testid="import-mode-staging-collections-btn"
                  aria-pressed={importMode === 'staging-collections'}
                  onClick={() => setImportMode('staging-collections')}
                >
                  {locale === 'tr'
                    ? 'Hazırlık Koleksiyonları, AI İnceleme ve Aktarım'
                    : 'Staging Collections, AI Review & Promotion'}
                </button>
              </div>
              <span className="muted small">
                {importMode === 'staging-collections'
                  ? locale === 'tr'
                    ? 'Kanonik Sözlükten ayrı çoklu dosya hazırlık, RAM içi AI incelemesi ve onaylı seçici kanonik aktarım'
                    : 'Multi-file staging isolated from Lexicon with RAM-only AI review and explicit selective canonical promotion'
                  : locale === 'tr'
                    ? 'Sözlük paketleri ve onaylı tekil sentetik aktarım'
                    : 'Dictionary packs and single-file approved synthetic import'}
              </span>
            </div>

            <div
              hidden={importMode !== 'direct'}
              style={importMode !== 'direct' ? { display: 'none' } : undefined}
            >
              <DataOperationsPanel snapshot={snapshot} disabled={loading || Boolean(storageError)} onSnapshotChanged={loadSnapshot}/>
            </div>

            <div
              hidden={importMode !== 'staging-collections'}
              style={importMode !== 'staging-collections' ? { display: 'none' } : undefined}
            >
              <StagingCollectionsWorkspace
                snapshot={snapshot}
                disabled={loading || Boolean(storageError)}
                onSnapshotChanged={loadSnapshot}
              />
            </div>
          </div>
        </div>
        <div role="tabpanel" id="data-panel-export" aria-labelledby="data-task-export" hidden={task!=='export'} inert={task!=='export'} style={task!=='export'?{display:'none'}:undefined}>
          {/* C1 Presentation Exports */}
          <section className="panel stack-md" aria-labelledby="presentation-export-heading">
            <div>
              <p className="status-label">{t('data.exportLabel')}</p>
              <h2 id="presentation-export-heading">{t('data.exportTitle')}</h2>
              <p className="muted small">
                {t('data.exportBody')}
              </p>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="export-scope">{t('data.scope')}</label>
                <select
                  id="export-scope"
                  className="select"
                  value={scope}
                  onChange={(event) => setScope(event.target.value as ExportScope)}
                >
                  <option value="library-expressions">{t('data.expressions')}</option>
                  <option value="library-concepts">{t('data.concepts')}</option>
                  <option value="current-run">
                    {t('data.run')} ({sessionRun ? `${sessionRun.occurrences.length} ${locale==='tr'?'kullanım':'occ.'}` : t('data.noRun')})
                  </option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="export-format">{t('data.format')}</label>
                <select
                  id="export-format"
                  className="select"
                  value={format}
                  onChange={(event) => setFormat(event.target.value as ExportFormat)}
                >
                  <option value="csv">{t('data.csv')}</option>
                  <option value="md">{t('data.md')}</option>
                  <option value="txt">{t('data.txt')}</option>
                  <option value="json">{t('data.json')}</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="export-sort">{t('data.sort')}</label>
                <select
                  id="export-sort"
                  className="select"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as ExportSort)}
                >
                  <option value="alphabetical">{t('data.alpha')}</option>
                  <option value="frequency">{t('data.frequency')}</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="export-language">{t('data.language')}</label>
                <select
                  id="export-language"
                  className="select"
                  value={language}
                  onChange={(event) => setLanguage(event.target.value as ExportLanguageFilter)}
                >
                  <option value="all">{t('data.all')}</option>
                  <option value="en">{t('data.en')}</option>
                  <option value="tr">{t('data.tr')}</option>
                  <option value="shared">{t('data.shared')}</option>
                </select>
              </div>
            </div>

            {scope !== 'current-run' && (
              <label className="checkbox-row">
                <input
                  id="export-include-inactive"
                  data-testid="export-include-inactive"
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(event) => setIncludeInactive(event.target.checked)}
                />
                <span>{t('data.includeInactive')}</span>
              </label>
            )}

            {projectionSummary.inactiveRowCount > 0 && (
              <div className="banner banner-warning" role="status" data-testid="export-inactive-warning">
                {t('data.inactiveWarning')}{' '}
                ({projectionSummary.inactiveRowCount}{' '}
                {locale === 'tr'
                  ? 'etkin olmayan satır'
                  : projectionSummary.inactiveRowCount === 1
                    ? 'inactive row'
                    : 'inactive rows'})
              </div>
            )}

            {scope === 'current-run' && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={includeKnown}
                  onChange={(event) => setIncludeKnown(event.target.checked)}
                />
                <span>{t('data.includeKnown')}</span>
              </label>
            )}

            {downloadNotice && (
              <div className="banner banner-success" role="status">
                {downloadNotice}
              </div>
            )}

            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={loading || !snapshot}
                onClick={handleDownloadExport}
              >
                {locale==='tr'?`${format.toUpperCase()} dışa aktarımını indir`:`Download ${format.toUpperCase()} export`}
              </button>
              <span className="muted small">
                {rows.length} {locale==='tr'?'satır':rows.length===1?'row in projection':'rows in projection'}
              </span>
            </div>

            <div>
              <h3>{t('data.preview')}</h3>
              <pre className="code-preview" data-testid="export-preview">
                {formattedPreview || t('data.emptyExport')}
              </pre>
            </div>
          </section>

        </div>
        <BackupPanel snapshot={snapshot} disabled={loading || Boolean(storageError)} onRestored={loadSnapshot} task={task}/>
        <div role="tabpanel" id="data-panel-quality" aria-labelledby="data-task-quality" hidden={task!=='quality'} inert={task!=='quality'} style={task!=='quality'?{display:'none'}:undefined}>
          <QualityInspectorPanel snapshot={snapshot}/>
        </div>
      </main>
    </>
  );
}
