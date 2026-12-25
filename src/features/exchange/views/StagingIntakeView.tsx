import type { ChangeEvent } from 'react';
import { StatusBanner } from '@/components/StatusBanner';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
  type DelimitedDelimiter,
  type RawDelimitedStage,
} from '@/domain/delimited-intake';
import { GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED } from '@/domain/general-delimited-intake';
import {
  STAGING_LIMITS,
  type StagingCollectionColumnMapping,
  type StagingCollectionRecord,
  type StagingReimportDetection,
} from '@/domain/staging-collections';
import type { StagingTextTransform } from '@/domain/staging-mapping';
import type { UiLocale } from '../staging-collections-i18n';

export interface StagingIntakePreviewSummary {
  readonly rawStage: RawDelimitedStage;
  readonly mapping: StagingCollectionColumnMapping;
  readonly mappingDigest: string;
  readonly reimportDetection: StagingReimportDetection;
}

export interface StagingIntakeViewProps {
  readonly locale: UiLocale;
  readonly collectionName: string;
  readonly existingRowCount: number;
  readonly sources: StagingCollectionRecord['sources'];
  readonly disabled: boolean;
  readonly isImporting: boolean;
  readonly selectedWp03FixtureId: string;
  readonly onSelectedWp03FixtureIdChange: (fixtureId: string) => void;
  readonly onStageWp03Fixture: () => void;
  readonly onStageG04ScientificCases: () => void;
  readonly onImport2000RowScaleWorkload: () => void;
  readonly uploadDelimiter: DelimitedDelimiter;
  readonly onUploadDelimiterChange: (delimiter: DelimitedDelimiter) => void;
  readonly onUploadAllowlistedFile: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly importPreview: StagingIntakePreviewSummary | null;
  readonly onUpdatePreviewMapping: (patch: Partial<StagingCollectionColumnMapping>) => void;
  readonly onAppendPreviewToCollection: () => void;
  readonly onCancelPreview: () => void;
}

export function StagingIntakeView({
  locale,
  collectionName,
  existingRowCount,
  sources,
  disabled,
  isImporting,
  selectedWp03FixtureId,
  onSelectedWp03FixtureIdChange,
  onStageWp03Fixture,
  onStageG04ScientificCases,
  onImport2000RowScaleWorkload,
  uploadDelimiter,
  onUploadDelimiterChange,
  onUploadAllowlistedFile,
  importPreview,
  onUpdatePreviewMapping,
  onAppendPreviewToCollection,
  onCancelPreview,
}: StagingIntakeViewProps) {
  const tr = locale === 'tr';

  return (
    <div className="panel stack-md" data-testid="staging-intake-panel">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">
            {tr ? 'SINIRLI CSV/TSV KAYNAK ALIMI' : 'BOUNDED CSV/TSV SOURCE INTAKE'}
          </p>
          <h3>
            {tr
              ? `"${collectionName}" Koleksiyonuna Kaynak Ekle`
              : `Import Bounded Sources Into "${collectionName}"`}
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            {tr
              ? `WP03 sınırları korunur: dosya başına en fazla ${DELIMITED_INTAKE_LIMITS.maxDataRows.toLocaleString('en-US')} satır, 2 MiB, 32 sütun, hücre başına ${DELIMITED_INTAKE_LIMITS.maxCellUtf16CodeUnits.toLocaleString('en-US')} karakter. Koleksiyon sınırı: ${STAGING_LIMITS.maxRowsPerCollection.toLocaleString('en-US')} satır (çoklu dosya).`
              : `Preserves all WP03 parser bounds: max ${DELIMITED_INTAKE_LIMITS.maxDataRows.toLocaleString('en-US')} rows/file, 2 MiB/file, 32 columns, ${DELIMITED_INTAKE_LIMITS.maxCellUtf16CodeUnits.toLocaleString('en-US')} chars/cell. Collection cap: ${STAGING_LIMITS.maxRowsPerCollection.toLocaleString('en-US')} rows across multiple bounded files.`}
          </p>
        </div>
        <span className="tag tag-amber" data-testid="staging-intake-policy-badge">
          {GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED
            ? 'General CSV Open'
            : tr
              ? 'Genel Güvenilmeyen CSV Kapalı (G4 Hazır Değil)'
              : 'Untrusted General CSV Disabled (G4 Not Ready)'}
        </span>
      </div>

      <div className="form-grid" style={{ alignItems: 'end' }}>
        <div className="field">
          <label htmlFor="staging-wp03-fixture-select">
            {tr ? 'Onaylı WP03 Sentetik Örneği' : 'Approved WP03 Synthetic Fixture'}
          </label>
          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'nowrap' }}>
            <select
              id="staging-wp03-fixture-select"
              className="select"
              style={{ minWidth: 0, flex: '1 1 auto' }}
              value={selectedWp03FixtureId}
              onChange={(e) => onSelectedWp03FixtureIdChange(e.target.value)}
              disabled={disabled || isImporting}
            >
              {APPROVED_SYNTHETIC_IMPORT_FIXTURES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="staging-load-wp03-btn"
              disabled={disabled || isImporting}
              onClick={onStageWp03Fixture}
              style={{ whiteSpace: 'nowrap', flex: '0 0 auto' }}
            >
              {tr ? 'Önizle' : 'Preview'}
            </button>
          </div>
        </div>

        <div className="field">
          <label>
            {tr
              ? 'Kontrollü G04 Bilimsel Doğrulama Örnekleri'
              : 'Controlled G04 Synthetic Qualification Workloads'}
          </label>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="staging-load-g04-cases-btn"
              disabled={disabled || isImporting}
              onClick={onStageG04ScientificCases}
            >
              {tr ? 'G04 Vaka A–F Örneğini Önizle (16 satır)' : 'Preview G04 Cases A–F (16 rows)'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="staging-load-2000-scale-btn"
              disabled={
                disabled ||
                isImporting ||
                existingRowCount + 2000 > STAGING_LIMITS.maxRowsPerCollection
              }
              onClick={onImport2000RowScaleWorkload}
            >
              {tr
                ? '2.000 Satırlık Çoklu Dosya Yükle (700+700+600)'
                : 'Append 2,000-Row Scale Workload (3 files)'}
            </button>
          </div>
        </div>

        <div className="field">
          <label htmlFor="staging-upload-delimiter">
            {tr
              ? 'Onaylı Yerel CSV/TSV Dosyası (SHA-256 Doğrulamalı)'
              : 'Allowlisted Local CSV/TSV File (SHA-256 Verified)'}
          </label>
          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'nowrap' }}>
            <select
              id="staging-upload-delimiter"
              className="select"
              value={uploadDelimiter}
              onChange={(e) => onUploadDelimiterChange(e.target.value as DelimitedDelimiter)}
              style={{ width: '6.5rem', flex: '0 0 auto' }}
              disabled={disabled || isImporting}
            >
              <option value=",">CSV (,)</option>
              <option value={'\t'}>TSV (Tab)</option>
            </select>
            <label
              className="btn btn-sm"
              style={{ cursor: disabled ? 'not-allowed' : 'pointer', margin: 0, whiteSpace: 'nowrap' }}
            >
              <span>{tr ? 'Dosya Seç' : 'Choose File'}</span>
              <input
                type="file"
                accept=".csv,.tsv,text/csv,text/tab-separated-values"
                data-testid="staging-upload-file-input"
                disabled={disabled || isImporting}
                onChange={onUploadAllowlistedFile}
                style={{ display: 'none' }}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Imported Sources History Strip */}
      {sources.length > 0 && (
        <div className="stack-sm">
          <span className="small" style={{ fontWeight: 700 }}>
            {tr ? 'İçe Aktarılan Kaynaklar:' : 'Imported Sources in Collection:'}
          </span>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            {sources.map((src) => (
              <span
                key={src.sourceId}
                className="tag tag-mono"
                style={{ whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: '100%' }}
              >
                {src.sourceName} · {src.rowCount} {tr ? 'satır' : 'rows'} · SHA{' '}
                {src.rawByteSha256.slice(0, 8)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Positional Column Mapper & Re-import Detection Preview */}
      {importPreview && (
        <div
          className="panel stack-md"
          data-testid="staging-column-mapper"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h4 style={{ margin: 0 }}>
                {tr ? 'Konumsal Sütun Eşleme Önizlemesi:' : 'Positional Column Mapping Preview:'}{' '}
                <code>{importPreview.rawStage.sourceName}</code> ({importPreview.rawStage.rows.length}{' '}
                {tr ? 'satır' : 'rows'})
              </h4>
              <span className="muted small">
                SHA-256: <code>{importPreview.rawStage.rawByteSha256.slice(0, 16)}…</code> ·{' '}
                {tr ? 'Eşleme Özeti:' : 'Mapping Digest:'}{' '}
                <code>{importPreview.mappingDigest.slice(0, 12)}…</code>
              </span>
            </div>
            <div className="row-inline" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="staging-import-append-btn"
                disabled={disabled || isImporting}
                onClick={onAppendPreviewToCollection}
              >
                {tr
                  ? `${importPreview.rawStage.rows.length} Satırı Koleksiyona Ekle`
                  : `Append ${importPreview.rawStage.rows.length} Rows to Collection`}
              </button>
              <button
                type="button"
                className="btn"
                onClick={onCancelPreview}
              >
                {tr ? 'İptal' : 'Cancel'}
              </button>
            </div>
          </div>

          {/* Re-import detection banner */}
          {importPreview.reimportDetection.kind !== 'new-source' && (
            <StatusBanner
              variant="warning"
              data-testid="staging-reimport-warning"
              style={{ marginBottom: 0 }}
            >
              <strong>
                {tr ? 'Yeniden İçe Aktarım Algılandı:' : 'Re-Import Detected:'}
              </strong>{' '}
              {importPreview.reimportDetection.message}
            </StatusBanner>
          )}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="map-layout">{tr ? 'Tablo Düzeni' : 'Table Layout'}</label>
              <select
                id="map-layout"
                className="select"
                value={importPreview.mapping.layout}
                onChange={(e) =>
                  onUpdatePreviewMapping({
                    layout: e.target.value as 'bilingual-wide' | 'expression-long',
                  })
                }
              >
                <option value="bilingual-wide">
                  {tr ? 'İki Dilli Geniş (EN / TR Sütunları)' : 'Bilingual Wide (EN / TR Columns)'}
                </option>
                <option value="expression-long">
                  {tr ? 'Satır Başına İfade (Terim / Dil / Rol)' : 'Expression Long (Term / Lang / Role)'}
                </option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="map-transform">{tr ? 'Metin Dönüşümü' : 'Text Transform'}</label>
              <select
                id="map-transform"
                className="select"
                value={importPreview.mapping.textTransform}
                onChange={(e) =>
                  onUpdatePreviewMapping({
                    textTransform: e.target.value as StagingTextTransform,
                  })
                }
              >
                <option value="none">{tr ? 'Yok (Tam Koruma)' : 'None (Exact)'}</option>
                <option value="trim-exterior">
                  {tr ? 'Dış Boşlukları Kırp' : 'Trim Exterior Spaces'}
                </option>
                <option value="trim-collapse-spaces">
                  {tr ? 'Çoklu Boşlukları Teke İndir' : 'Trim & Collapse Spaces'}
                </option>
              </select>
            </div>

            {importPreview.mapping.layout === 'bilingual-wide' ? (
              <>
                <ColumnSelectField
                  id="map-en-col"
                  label={tr ? 'İngilizce (EN)' : 'English (EN)'}
                  headers={importPreview.rawStage.headers}
                  value={importPreview.mapping.enExpressionColumnIndex}
                  onChange={(idx) =>
                    onUpdatePreviewMapping({ enExpressionColumnIndex: idx })
                  }
                  unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                />
                <ColumnSelectField
                  id="map-tr-col"
                  label={tr ? 'Türkçe (TR)' : 'Turkish (TR)'}
                  headers={importPreview.rawStage.headers}
                  value={importPreview.mapping.trExpressionColumnIndex}
                  onChange={(idx) =>
                    onUpdatePreviewMapping({ trExpressionColumnIndex: idx })
                  }
                  unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                />
              </>
            ) : (
              <>
                <ColumnSelectField
                  id="map-term-col"
                  label={tr ? 'Terim Metni' : 'Term Text'}
                  headers={importPreview.rawStage.headers}
                  value={importPreview.mapping.termColumnIndex}
                  onChange={(idx) => onUpdatePreviewMapping({ termColumnIndex: idx })}
                  unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                />
                <ColumnSelectField
                  id="map-lang-col"
                  label={tr ? 'Dil Etiketi' : 'Language Tag'}
                  headers={importPreview.rawStage.headers}
                  value={importPreview.mapping.languageColumnIndex}
                  onChange={(idx) =>
                    onUpdatePreviewMapping({ languageColumnIndex: idx })
                  }
                  unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                />
                <ColumnSelectField
                  id="map-role-col"
                  label={tr ? 'İfade Rolü' : 'Expression Role'}
                  headers={importPreview.rawStage.headers}
                  value={importPreview.mapping.roleColumnIndex}
                  onChange={(idx) => onUpdatePreviewMapping({ roleColumnIndex: idx })}
                  unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                />
              </>
            )}

            <ColumnSelectField
              id="map-abbr-col"
              label={tr ? 'Kısaltma' : 'Abbreviation'}
              headers={importPreview.rawStage.headers}
              value={importPreview.mapping.abbreviationColumnIndex}
              onChange={(idx) =>
                onUpdatePreviewMapping({ abbreviationColumnIndex: idx })
              }
              unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
            />
            <ColumnSelectField
              id="map-subj-col"
              label={tr ? 'Konu Alanı' : 'Subject Field'}
              headers={importPreview.rawStage.headers}
              value={importPreview.mapping.subjectFieldColumnIndex}
              onChange={(idx) =>
                onUpdatePreviewMapping({ subjectFieldColumnIndex: idx })
              }
              unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
            />
            <ColumnSelectField
              id="map-def-col"
              label={tr ? 'Tanım' : 'Definition'}
              headers={importPreview.rawStage.headers}
              value={importPreview.mapping.definitionColumnIndex}
              onChange={(idx) =>
                onUpdatePreviewMapping({ definitionColumnIndex: idx })
              }
              unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
            />
            <ColumnSelectField
              id="map-group-col"
              label={tr ? 'Kavram Grubu' : 'Concept Group'}
              headers={importPreview.rawStage.headers}
              value={importPreview.mapping.groupKeyColumnIndex}
              onChange={(idx) =>
                onUpdatePreviewMapping({ groupKeyColumnIndex: idx })
              }
              unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
            />
          </div>
        </div>
      )}
    </div>
  );
}

interface ColumnSelectFieldProps {
  readonly id: string;
  readonly label: string;
  readonly headers: readonly { readonly columnIndex: number; readonly rawName: string }[];
  readonly value: number | null;
  readonly onChange: (idx: number | null) => void;
  readonly unmappedLabel: string;
}

function ColumnSelectField({
  id,
  label,
  headers,
  value,
  onChange,
  unmappedLabel,
}: ColumnSelectFieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="select"
        value={value === null ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      >
        <option value="">{unmappedLabel}</option>
        {headers.map((h) => (
          <option key={h.columnIndex} value={String(h.columnIndex)}>
            [{h.columnIndex}] {h.rawName || `(col ${h.columnIndex})`}
          </option>
        ))}
      </select>
    </div>
  );
}
