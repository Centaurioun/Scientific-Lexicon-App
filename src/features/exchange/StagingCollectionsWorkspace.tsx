'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  buildStagingCollectionExportEnvelope,
  computeUsageStats,
  getBrowserStagingCollectionsStore,
  parseAndValidateStagingRecoveryBundle,
  type StagingStoreUsageStats,
} from '@/adapters/storage/staging-collections-store';
import {
  buildG04Synthetic2000RowWorkload,
  formatCanonicalSummaryLabel,
  G04_SCIENTIFIC_CASES_CSV_TEXT,
  reconcileStagingCollection,
  type StagedRowReconciliationResult,
  type StagingReconciliationClassification,
} from '@/application/staging-reconciliation';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
  getSyntheticImportFixtureById,
  parseDelimitedText,
  verifyApprovedSyntheticImportBytes,
  type DelimitedDelimiter,
  type RawDelimitedStage,
} from '@/domain/delimited-intake';
import {
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
  stageBoundedGeneralSyntheticDelimitedInput,
} from '@/domain/general-delimited-intake';
import type { LibrarySnapshot } from '@/domain/schema';
import type { ReviewFieldKind } from '@/domain/shared-terminology-review';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigest,
  computeStagingMappingDigest,
  createEmptyStagingCollection,
  detectStagingReimport,
  getPrimaryDisplaySurface,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  renameStagingCollectionRecord,
  resetStagedRowWorkingValuesToOriginal,
  serializeStagingExportEnvelope,
  STAGING_DB_NAME,
  STAGING_EXPORT_FORMAT_VERSION,
  STAGING_LIMITS,
  updateStagedRowReconciliationDecision,
  updateStagedRowWorkingValues,
  type StagedCollectionRow,
  type StagedReconciliationDecisionKind,
  type StagingCollectionColumnMapping,
  type StagingCollectionRecord,
  type StagingFieldValues,
  type StagingPersistenceMode,
  type StagingReimportDetection,
} from '@/domain/staging-collections';
import type { StagingTextTransform } from '@/domain/staging-mapping';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import {
  ALL_RECONCILIATION_CLASSIFICATIONS,
  ALL_STAGED_DECISION_KINDS,
  formatBytesMiB,
  getClassificationLabel,
  getClassificationTagClass,
  getDecisionKindLabel,
} from './staging-collections-i18n';

interface StagingCollectionsWorkspaceProps {
  readonly snapshot: LibrarySnapshot | null;
  readonly disabled?: boolean;
}

const ROWS_PER_PAGE = 50;

type SortMode = 'row-order' | 'classification' | 'surface-asc' | 'unresolved-first';

interface StagedImportPreview {
  readonly rawStage: RawDelimitedStage;
  readonly intakeMode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification';
  readonly mapping: StagingCollectionColumnMapping;
  readonly mappingDigest: string;
  readonly reimportDetection: StagingReimportDetection;
}

const COMPLEMENTARY_FIELD_OPTIONS: readonly { kind: ReviewFieldKind; en: string; tr: string }[] = [
  { kind: 'en-expression', en: 'English (EN)', tr: 'İngilizce (EN)' },
  { kind: 'tr-expression', en: 'Turkish (TR)', tr: 'Türkçe (TR)' },
  { kind: 'abbreviation', en: 'Abbreviation', tr: 'Kısaltma' },
  { kind: 'subject-field', en: 'Subject Field', tr: 'Konu Alanı' },
  { kind: 'definition', en: 'Definition', tr: 'Tanım' },
];

function downloadStagingJsonFile(content: string, label: string): string {
  const safeSlug = label
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'collections';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `termforge-staging-${safeSlug}-${stamp}.json`;
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export function StagingCollectionsWorkspace({
  snapshot,
  disabled = false,
}: StagingCollectionsWorkspaceProps) {
  const { locale } = useUiLocale();
  const tr = locale === 'tr';

  // Store & persistence state (RAM-only by default — zero durable writes until explicit opt-in)
  const [persistenceMode, setPersistenceMode] = useState<StagingPersistenceMode>('ram-only');
  const [storeEpoch, setStoreEpoch] = useState<number>(0);
  const [collections, setCollections] = useState<readonly StagingCollectionRecord[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [compareCollectionIds, setCompareCollectionIds] = useState<readonly string[]>([]);

  // Banners & status
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [warningBanner, setWarningBanner] = useState<string | null>(null);
  const [staleEpochConflict, setStaleEpochConflict] = useState(false);

  // Collection management controls
  const [newCollectionName, setNewCollectionName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  // Bounded source import & positional column mapping state
  const [selectedWp03FixtureId, setSelectedWp03FixtureId] = useState<string>(
    APPROVED_SYNTHETIC_IMPORT_FIXTURES[0]?.id ?? '',
  );
  const [uploadDelimiter, setUploadDelimiter] = useState<DelimitedDelimiter>(',');
  const [importPreview, setImportPreview] = useState<StagedImportPreview | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  // Independent recovery state
  const [pendingRecoveryBundle, setPendingRecoveryBundle] = useState<{
    readonly filename: string;
    readonly collections: readonly StagingCollectionRecord[];
    readonly exportedAtIso: string;
  } | null>(null);

  // Workbench filter, sort, pagination, cross-page selection, and inspector state
  const [searchQuery, setSearchQuery] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<
    'all' | StagingReconciliationClassification
  >('all');
  const [onlyUnresolved, setOnlyUnresolved] = useState(false);
  const [onlyConflictsOrAmbiguous, setOnlyConflictsOrAmbiguous] = useState(false);
  const [onlyProtectedOrInactive, setOnlyProtectedOrInactive] = useState(false);
  const [onlyIntraOrCrossOverlap, setOnlyIntraOrCrossOverlap] = useState(false);
  const [onlyStaleDecisions, setOnlyStaleDecisions] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('row-order');
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [checkedRowIds, setCheckedRowIds] = useState<ReadonlySet<string>>(new Set());

  // Working value editor draft (strictly edits workingValues, never originalValues)
  const [workingDraft, setWorkingDraft] = useState<StagingFieldValues | null>(null);
  const [decisionKindDraft, setDecisionKindDraft] =
    useState<StagedReconciliationDecisionKind>('unresolved');
  const [decisionTargetDraft, setDecisionTargetDraft] = useState<string>('');
  const [decisionFieldsDraft, setDecisionFieldsDraft] = useState<readonly ReviewFieldKind[]>([]);
  const [decisionNoteDraft, setDecisionNoteDraft] = useState<string>('');
  const [batchDecisionKind, setBatchDecisionKind] =
    useState<StagedReconciliationDecisionKind>('skip-duplicate');

  const storeEpochRef = useRef(storeEpoch);
  storeEpochRef.current = storeEpoch;
  const persistenceModeRef = useRef(persistenceMode);
  persistenceModeRef.current = persistenceMode;

  const activeCollection = useMemo(
    () => collections.find((c) => c.collectionId === activeCollectionId) ?? null,
    [collections, activeCollectionId],
  );

  const usageStats: StagingStoreUsageStats = useMemo(
    () => computeUsageStats(collections),
    [collections],
  );

  // Reload from dedicated termforge-staging-v1 store
  const reloadFromLocalStore = useCallback(async (showSyncMessage = false) => {
    const store = getBrowserStagingCollectionsStore();
    const res = await store.readAll();
    if (!res.ok) {
      setErrorBanner(res.errorMessage);
      return;
    }
    const { meta, collections: storedCols, discardedCorruptedCount } = res.data;
    setPersistenceMode(meta.persistenceMode);
    setStoreEpoch(meta.storeEpoch);
    setStaleEpochConflict(false);

    if (meta.persistenceMode === 'saved-local-collections') {
      setCollections(storedCols);
      setActiveCollectionId((prev) =>
        prev && storedCols.some((c) => c.collectionId === prev)
          ? prev
          : (storedCols[0]?.collectionId ?? null),
      );
    } else if (showSyncMessage) {
      // Another tab switched to RAM-only or cleared all: reflect cleanly without resurrection
      setCollections([]);
      setActiveCollectionId(null);
      setSelectedRowId(null);
      setCheckedRowIds(new Set());
    }

    if (discardedCorruptedCount > 0) {
      setWarningBanner(
        tr
          ? `Bozuk veya yasaklı alan içeren ${discardedCorruptedCount} hazırlık kaydı otomatik olarak temizlendi (${STAGING_DB_NAME}).`
          : `Automatically purged ${discardedCorruptedCount} corrupted or invalid staging record(s) from ${STAGING_DB_NAME} while preserving valid collections.`,
      );
    }
    if (showSyncMessage) {
      setStatusNotice(
        tr
          ? `Başka bir sekmedeki hazırlık deposu değişikliği eşitlendi (dönem ${meta.storeEpoch}).`
          : `Synchronized staging store update from another browser tab (epoch ${meta.storeEpoch}).`,
      );
    }
  }, [tr]);

  // Initial read & BroadcastChannel multi-tab sync
  useEffect(() => {
    void reloadFromLocalStore(false);
    const store = getBrowserStagingCollectionsStore();
    const unsub = store.subscribe(() => {
      void reloadFromLocalStore(true);
    });
    return () => {
      unsub();
    };
  }, [reloadFromLocalStore]);

  // Helper to persist a mutated collection if user explicitly opted into local saved collections
  const persistCollectionIfSaved = useCallback(
    async (
      nextCol: StagingCollectionRecord,
      expectedCollectionRevision: number | null,
    ): Promise<boolean> => {
      if (persistenceModeRef.current !== 'saved-local-collections') {
        return true; // RAM-only mode: zero IndexedDB writes!
      }
      const store = getBrowserStagingCollectionsStore();
      const res = await store.saveCollection({
        expectedStoreEpoch: storeEpochRef.current,
        expectedCollectionRevision,
        collection: nextCol,
      });
      if (!res.ok) {
        if (res.errorCode === 'EPOCH_CONFLICT' || res.errorCode === 'REVISION_CONFLICT') {
          setStaleEpochConflict(true);
        }
        setErrorBanner(res.errorMessage);
        return false;
      }
      setStoreEpoch(res.data.storeEpoch);
      setStaleEpochConflict(false);
      return true;
    },
    [],
  );

  // Switch persistence mode (RAM-only vs opt-in local saved collections)
  const handleSetPersistenceMode = async (nextMode: StagingPersistenceMode) => {
    setErrorBanner(null);
    setWarningBanner(null);
    const store = getBrowserStagingCollectionsStore();
    const res = await store.setPersistenceMode({ mode: nextMode });
    if (!res.ok) {
      setErrorBanner(res.errorMessage);
      return;
    }
    let nextEpoch = res.data.storeEpoch;
    setPersistenceMode(res.data.persistenceMode);
    setStoreEpoch(nextEpoch);
    setStaleEpochConflict(false);

    if (nextMode === 'saved-local-collections') {
      // Persist any currently open in-RAM collections into termforge-staging-v1
      for (const col of collections) {
        const saved = await store.saveCollection({
          expectedStoreEpoch: nextEpoch,
          expectedCollectionRevision: null,
          collection: col,
        });
        if (!saved.ok) {
          setErrorBanner(saved.errorMessage);
          return;
        }
        nextEpoch = saved.data.storeEpoch;
        setStoreEpoch(nextEpoch);
      }
      setStatusNotice(
        tr
          ? `Yerel Hazırlık Koleksiyonları açıldı (${STAGING_DB_NAME}). Koleksiyonlar siz açıkça silene kadar bu tarayıcıda saklanır.`
          : `Local Saved Staging Collections enabled (${STAGING_DB_NAME}). Collections are retained locally until you explicitly delete them or switch back to RAM-only.`,
      );
    } else {
      setStatusNotice(
        tr
          ? `Yalnızca Bellek (RAM) moduna geçildi. ${STAGING_DB_NAME} deposundaki yerel kayıtlar temizlendi.`
          : `Switched to RAM-Only mode. Durable records in ${STAGING_DB_NAME} have been cleared.`,
      );
    }
  };

  // Create new collection
  const handleCreateCollection = async () => {
    setErrorBanner(null);
    setWarningBanner(null);
    const trimmed = newCollectionName.trim();
    if (!trimmed) {
      setErrorBanner(
        tr
          ? 'Lütfen yeni hazırlık koleksiyonu için bir ad girin.'
          : 'Please enter a name for the new staging collection.',
      );
      return;
    }
    if (collections.length >= STAGING_LIMITS.maxRetainedCollections) {
      setErrorBanner(
        tr
          ? `Koleksiyon sınırına ulaşıldı (${STAGING_LIMITS.maxRetainedCollections}). Mevcut veriler otomatik silinmez; kullanılmayan bir koleksiyonu dışa aktarıp silin.`
          : `Collection limit reached (${STAGING_LIMITS.maxRetainedCollections}). Existing collections are never evicted automatically; export or delete an unused collection first.`,
      );
      return;
    }
    try {
      const created = await createEmptyStagingCollection({ name: trimmed });
      const ok = await persistCollectionIfSaved(created, null);
      if (!ok) return;
      setCollections((prev) => [created, ...prev]);
      setActiveCollectionId(created.collectionId);
      setNewCollectionName('');
      setSelectedRowId(null);
      setCheckedRowIds(new Set());
      setImportPreview(null);
      setStatusNotice(
        tr
          ? `"${created.name}" hazırlık koleksiyonu oluşturuldu (kanonik Sözlükten tamamen ayrıdır).`
          : `Created staging collection "${created.name}" (strictly separate from the canonical Lexicon).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create staging collection.');
    }
  };

  // Rename active collection
  const handleConfirmRename = async () => {
    if (!activeCollection) return;
    setErrorBanner(null);
    try {
      const prevRev = activeCollection.collectionRevision;
      const renamed = await renameStagingCollectionRecord({
        collection: activeCollection,
        newName: renameDraft,
      });
      const ok = await persistCollectionIfSaved(renamed, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === renamed.collectionId ? renamed : c)),
      );
      setIsRenaming(false);
      setStatusNotice(
        tr
          ? `Koleksiyon adı "${renamed.name}" olarak güncellendi.`
          : `Renamed staging collection to "${renamed.name}".`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to rename collection.');
    }
  };

  // Delete active collection explicitly
  const handleDeleteActiveCollection = async () => {
    if (!activeCollection) return;
    setErrorBanner(null);
    const deletedName = activeCollection.name;
    const deletedId = activeCollection.collectionId;

    if (persistenceMode === 'saved-local-collections') {
      const store = getBrowserStagingCollectionsStore();
      const res = await store.deleteCollection({
        expectedStoreEpoch: storeEpoch,
        collectionId: deletedId,
      });
      if (!res.ok) {
        if (res.errorCode === 'EPOCH_CONFLICT') setStaleEpochConflict(true);
        setErrorBanner(res.errorMessage);
        return;
      }
      setStoreEpoch(res.data.storeEpoch);
    }

    const remaining = collections.filter((c) => c.collectionId !== deletedId);
    setCollections(remaining);
    setActiveCollectionId(remaining[0]?.collectionId ?? null);
    setCompareCollectionIds((prev) => prev.filter((id) => id !== deletedId));
    setSelectedRowId(null);
    setCheckedRowIds(new Set());
    setImportPreview(null);
    setStatusNotice(
      tr
        ? `"${deletedName}" hazırlık koleksiyonu açıkça silindi. Kanonik Sözlük etkilenmedi.`
        : `Explicitly deleted staging collection "${deletedName}". The canonical Lexicon was not affected.`,
    );
  };

  // Clear all staging collections
  const handleClearAllCollections = async () => {
    setErrorBanner(null);
    if (persistenceMode === 'saved-local-collections') {
      const store = getBrowserStagingCollectionsStore();
      const res = await store.clearAll();
      if (!res.ok) {
        setErrorBanner(res.errorMessage);
        return;
      }
      setStoreEpoch(res.data.storeEpoch);
    }
    setCollections([]);
    setActiveCollectionId(null);
    setCompareCollectionIds([]);
    setSelectedRowId(null);
    setCheckedRowIds(new Set());
    setImportPreview(null);
    setStatusNotice(
      tr
        ? 'Tüm hazırlık koleksiyonları temizlendi. Kanonik Sözlük ve İnceleme Gelen Kutusu etkilenmedi.'
        : 'Cleared all staging collections. Canonical Lexicon and AI Review Inbox remain untouched.',
    );
  };

  // Build import preview & re-import detection
  const prepareImportPreview = useCallback(
    async (
      rawStage: RawDelimitedStage,
      intakeMode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification',
      customMapping?: StagingCollectionColumnMapping,
    ) => {
      const mapping = customMapping ?? inferDefaultCollectionColumnMapping(rawStage.headers);
      const mappingDigest = await computeStagingMappingDigest(mapping);
      const reimportDetection = detectStagingReimport({
        existingSources: activeCollection?.sources ?? [],
        incomingSourceName: rawStage.sourceName,
        incomingRawByteSha256: rawStage.rawByteSha256,
        incomingMappingDigest: mappingDigest,
      });
      setImportPreview({
        rawStage,
        intakeMode,
        mapping,
        mappingDigest,
        reimportDetection,
      });
    },
    [activeCollection],
  );

  // Update column mapping in preview
  const handleUpdatePreviewMapping = async (
    patch: Partial<StagingCollectionColumnMapping>,
  ) => {
    if (!importPreview) return;
    const nextMapping: StagingCollectionColumnMapping = {
      ...importPreview.mapping,
      ...patch,
    };
    await prepareImportPreview(importPreview.rawStage, importPreview.intakeMode, nextMapping);
  };

  // Stage WP03 SHA-256 allowlisted fixture
  const handleStageWp03Fixture = async () => {
    if (!activeCollection) return;
    setErrorBanner(null);
    setWarningBanner(null);
    setIsImporting(true);
    try {
      const fixture = getSyntheticImportFixtureById(selectedWp03FixtureId);
      if (!fixture) throw new Error('Selected WP03 synthetic fixture not found.');
      const bytes = new TextEncoder().encode(fixture.rawText);
      const verified = await verifyApprovedSyntheticImportBytes(bytes);
      const stage = await parseDelimitedText(verified.fixture.rawText, {
        delimiter: verified.fixture.delimiter,
        sourceName: verified.fixture.filename,
        rawByteLength: bytes.byteLength,
        rawByteSha256: verified.rawByteSha256,
        approvedFixtureId: verified.fixture.id,
      });
      await prepareImportPreview(stage, 'sha256-allowlisted-fixture');
      setStatusNotice(
        tr
          ? `Onaylı WP03 sentetik örneği önizlendi (${stage.rows.length} satır). Sütun eşlemesini kontrol edip koleksiyona ekleyin.`
          : `Previewed approved WP03 synthetic fixture (${stage.rows.length} rows). Inspect positional column mapping and append to collection.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to stage WP03 fixture.');
    } finally {
      setIsImporting(false);
    }
  };

  // Stage controlled G04 Scientific Reconciliation Cases (Cases A-F + edge cases)
  const handleStageG04ScientificCases = async () => {
    if (!activeCollection) return;
    setErrorBanner(null);
    setWarningBanner(null);
    setIsImporting(true);
    try {
      const report = await stageBoundedGeneralSyntheticDelimitedInput(
        G04_SCIENTIFIC_CASES_CSV_TEXT,
        {
          delimiter: ',',
          sourceName: 'g04-scientific-reconciliation-cases.csv',
          allowGeneralSyntheticQualification: true,
        },
      );
      await prepareImportPreview(report.stage, report.mode);
      setStatusNotice(
        tr
          ? `G04 Bilimsel Uzlaştırma Örnekleri (Vaka A–F ve uç durumlar, ${report.stage.rows.length} satır) önizlemeye alındı.`
          : `Staged G04 Scientific Reconciliation Cases (Cases A–F & edge cases, ${report.stage.rows.length} rows) for mapping preview.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to stage G04 cases.');
    } finally {
      setIsImporting(false);
    }
  };

  // Stage & append 2,000-row synthetic scale workload across 3 bounded files (700 + 700 + 600)
  const handleImport2000RowScaleWorkload = async () => {
    if (!activeCollection) return;
    setErrorBanner(null);
    setWarningBanner(null);
    setIsImporting(true);
    try {
      const workload = buildG04Synthetic2000RowWorkload();
      let workingCol = activeCollection;
      const startRev = activeCollection.collectionRevision;
      for (const file of workload.files) {
        const report = await stageBoundedGeneralSyntheticDelimitedInput(file.rawText, {
          delimiter: file.delimiter,
          sourceName: file.filename,
          allowGeneralSyntheticQualification: true,
        });
        const mapping = inferDefaultCollectionColumnMapping(report.stage.headers);
        const mapped = await mapDelimitedStageToCollectionRows({
          collectionId: workingCol.collectionId,
          rawStage: report.stage,
          mapping,
          intakeMode: report.mode,
        });
        workingCol = await appendMappedSourceToCollection({
          collection: workingCol,
          sourceReceipt: mapped.sourceReceipt,
          incomingRows: mapped.rows,
        });
      }
      const ok = await persistCollectionIfSaved(workingCol, startRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === workingCol.collectionId ? workingCol : c)),
      );
      setImportPreview(null);
      setCurrentPage(1);
      setStatusNotice(
        tr
          ? `3 sınırlı dosyadan (700 + 700 + 600) toplam 2.000 sentetik satır "${workingCol.name}" koleksiyonuna eklendi. Kanonik Sözlük değişmedi.`
          : `Appended 2,000 synthetic rows across 3 bounded files (700 + 700 + 600) into "${workingCol.name}". Canonical Lexicon unchanged.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to import 2,000-row synthetic workload.',
      );
    } finally {
      setIsImporting(false);
    }
  };

  // Upload allowlisted CSV/TSV file (fail-closed behind GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false)
  const handleUploadAllowlistedFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !activeCollection) return;
    setErrorBanner(null);
    setWarningBanner(null);
    setIsImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const report = await stageBoundedGeneralSyntheticDelimitedInput(bytes, {
        delimiter: uploadDelimiter,
        sourceName: file.name,
        allowGeneralSyntheticQualification: false,
      });
      await prepareImportPreview(report.stage, report.mode);
      setStatusNotice(
        tr
          ? `Onaylı dosya "${file.name}" doğrulandı (${report.stage.rows.length} satır).`
          : `Verified allowlisted delimited file "${file.name}" (${report.stage.rows.length} rows).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'File rejected by fail-closed policy.');
    } finally {
      setIsImporting(false);
    }
  };

  // Confirm appending mapped preview into active collection (ZERO canonical writes!)
  const handleAppendPreviewToCollection = async () => {
    if (!activeCollection || !importPreview) return;
    setErrorBanner(null);
    setWarningBanner(null);
    setIsImporting(true);
    try {
      const prevRev = activeCollection.collectionRevision;
      const mapped = await mapDelimitedStageToCollectionRows({
        collectionId: activeCollection.collectionId,
        rawStage: importPreview.rawStage,
        mapping: importPreview.mapping,
        intakeMode: importPreview.intakeMode,
      });
      const updated = await appendMappedSourceToCollection({
        collection: activeCollection,
        sourceReceipt: mapped.sourceReceipt,
        incomingRows: mapped.rows,
      });
      const ok = await persistCollectionIfSaved(updated, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === updated.collectionId ? updated : c)),
      );
      setImportPreview(null);
      setCurrentPage(1);
      if (!selectedRowId && mapped.rows[0]) {
        setSelectedRowId(mapped.rows[0].rowId);
      }
      setStatusNotice(
        tr
          ? `"${mapped.sourceReceipt.sourceName}" kaynağından ${mapped.rows.length} satır "${updated.name}" koleksiyonuna eklendi. Kanonik Sözlüğe hiçbir yazma yapılmadı.`
          : `Appended ${mapped.rows.length} row(s) from "${mapped.sourceReceipt.sourceName}" to "${updated.name}". Zero canonical writes occurred.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to append rows to collection.');
    } finally {
      setIsImporting(false);
    }
  };

  // Independent Staging Export (JSON with SHA-256 integrity digest)
  const handleExportStagingJson = async (scope: 'active' | 'all') => {
    setErrorBanner(null);
    const toExport =
      scope === 'active' && activeCollection ? [activeCollection] : [...collections];
    if (toExport.length === 0) {
      setErrorBanner(
        tr
          ? 'Dışa aktarılacak hazırlık koleksiyonu yok.'
          : 'No staging collections available to export.',
      );
      return;
    }
    const envRes = await buildStagingCollectionExportEnvelope({ collections: toExport });
    if (!envRes.ok) {
      setErrorBanner(envRes.errorMessage);
      return;
    }
    const serialized = serializeStagingExportEnvelope(envRes.data);
    const filename = downloadStagingJsonFile(
      serialized,
      scope === 'active' && activeCollection ? activeCollection.name : 'all-collections',
    );
    setStatusNotice(
      tr
        ? `Bağımsız hazırlık dışa aktarımı indirildi: "${filename}" (${toExport.length} koleksiyon, SHA-256 ${envRes.data.digest.slice(0, 12)}…).`
        : `Downloaded independent staging export "${filename}" (${toExport.length} collection(s), SHA-256 ${envRes.data.digest.slice(0, 12)}…).`,
    );
  };

  // Independent Staging Recovery upload
  const handleSelectRecoveryFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorBanner(null);
    setPendingRecoveryBundle(null);
    try {
      const text = await file.text();
      const validated = await parseAndValidateStagingRecoveryBundle(text);
      if (!validated.ok) {
        setErrorBanner(validated.errorMessage);
        return;
      }
      setPendingRecoveryBundle({
        filename: file.name,
        collections: validated.data.collections,
        exportedAtIso: validated.data.exportedAtIso,
      });
      setStatusNotice(
        tr
          ? `"${file.name}" doğrulandı (${validated.data.collections.length} hazırlık koleksiyonu). Birleştirme veya değiştirme modunu onaylayın.`
          : `Validated staging recovery file "${file.name}" (${validated.data.collections.length} collection(s)). Choose merge or replace below.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to read recovery file.');
    }
  };

  const handleApplyRecovery = async (mode: 'merge-by-id' | 'replace-all') => {
    if (!pendingRecoveryBundle) return;
    setErrorBanner(null);
    const incoming = pendingRecoveryBundle.collections;

    if (persistenceMode === 'saved-local-collections') {
      const store = getBrowserStagingCollectionsStore();
      const res = await store.restoreCollections({
        expectedStoreEpoch: storeEpoch,
        collections: incoming,
        mode,
      });
      if (!res.ok) {
        if (res.errorCode === 'EPOCH_CONFLICT') setStaleEpochConflict(true);
        setErrorBanner(res.errorMessage);
        return;
      }
      await reloadFromLocalStore(false);
    } else {
      setCollections((prev) => {
        if (mode === 'replace-all') return [...incoming];
        const incomingIds = new Set(incoming.map((c) => c.collectionId));
        return [...prev.filter((c) => !incomingIds.has(c.collectionId)), ...incoming];
      });
      setActiveCollectionId(incoming[0]?.collectionId ?? null);
    }
    setPendingRecoveryBundle(null);
    setStatusNotice(
      tr
        ? `${incoming.length} hazırlık koleksiyonu kurtarıldı (${mode === 'replace-all' ? 'tümü değiştirildi' : 'kimliğe göre birleştirildi'}). Kanonik Sözlük etkilenmedi.`
        : `Recovered ${incoming.length} staging collection(s) (${mode === 'replace-all' ? 'replaced all' : 'merged by ID'}). Canonical Lexicon untouched.`,
    );
  };

  // Run O(N + M) local reconciliation report automatically when collection, snapshot, or compared collections change
  const comparedCollections = useMemo(
    () =>
      collections.filter(
        (c) =>
          c.collectionId !== activeCollectionId && compareCollectionIds.includes(c.collectionId),
      ),
    [collections, activeCollectionId, compareCollectionIds],
  );

  const reconciliationReport = useMemo(() => {
    if (!activeCollection || !snapshot) return null;
    return reconcileStagingCollection({
      collection: activeCollection,
      snapshot,
      compareCollections: comparedCollections,
    });
  }, [activeCollection, snapshot, comparedCollections]);

  // Filter and sort reconciled rows
  interface RowWithResult {
    readonly row: StagedCollectionRow;
    readonly result: StagedRowReconciliationResult;
  }

  const filteredRows: readonly RowWithResult[] = useMemo(() => {
    if (!activeCollection || !reconciliationReport) return [];
    const q = searchQuery.trim().toLowerCase();
    const list: RowWithResult[] = [];
    for (const row of activeCollection.rows) {
      const result = reconciliationReport.rowsById[row.rowId];
      if (!result) continue;

      if (classificationFilter !== 'all' && result.classification !== classificationFilter) {
        continue;
      }
      if (onlyUnresolved && row.reconciliationDecision.kind !== 'unresolved') {
        continue;
      }
      if (
        onlyConflictsOrAmbiguous &&
        result.classification !== 'conflicting-field-values' &&
        result.classification !== 'ambiguous-multi-concept-match' &&
        result.classification !== 'possible-homonym'
      ) {
        continue;
      }
      if (
        onlyProtectedOrInactive &&
        !result.protectedNotation &&
        !result.inactiveCanonicalTarget
      ) {
        continue;
      }
      if (
        onlyIntraOrCrossOverlap &&
        !result.hasIntraCollectionDuplicate &&
        !result.hasCrossCollectionOverlap &&
        !result.hasConflictingGroup
      ) {
        continue;
      }
      if (onlyStaleDecisions && !result.isDecisionStale) {
        continue;
      }

      if (q) {
        const hay = [
          row.workingValues.enExpression ?? '',
          row.workingValues.trExpression ?? '',
          row.workingValues.abbreviation ?? '',
          row.workingValues.subjectField ?? '',
          row.workingValues.groupKey ?? '',
          row.originalValues.enExpression ?? '',
          row.originalValues.trExpression ?? '',
          row.sourceName,
          result.rationale,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }

      list.push({ row, result });
    }

    if (sortMode === 'classification') {
      list.sort((a, b) => a.result.classification.localeCompare(b.result.classification));
    } else if (sortMode === 'surface-asc') {
      list.sort((a, b) =>
        getPrimaryDisplaySurface(a.row.workingValues).localeCompare(
          getPrimaryDisplaySurface(b.row.workingValues),
        ),
      );
    } else if (sortMode === 'unresolved-first') {
      list.sort((a, b) => {
        const aUn = a.row.reconciliationDecision.kind === 'unresolved' ? 0 : 1;
        const bUn = b.row.reconciliationDecision.kind === 'unresolved' ? 0 : 1;
        if (aUn !== bUn) return aUn - bUn;
        return a.row.rowNumber - b.row.rowNumber;
      });
    }
    return list;
  }, [
    activeCollection,
    reconciliationReport,
    searchQuery,
    classificationFilter,
    onlyUnresolved,
    onlyConflictsOrAmbiguous,
    onlyProtectedOrInactive,
    onlyIntraOrCrossOverlap,
    onlyStaleDecisions,
    sortMode,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / ROWS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const pageRows = useMemo(() => {
    const start = (safePage - 1) * ROWS_PER_PAGE;
    return filteredRows.slice(start, start + ROWS_PER_PAGE);
  }, [filteredRows, safePage]);

  // Selected row details for side-by-side inspector
  const selectedEntry = useMemo(() => {
    if (!selectedRowId || !activeCollection || !reconciliationReport) return null;
    const row = activeCollection.rows.find((r) => r.rowId === selectedRowId);
    const result = reconciliationReport.rowsById[selectedRowId];
    if (!row || !result) return null;
    return { row, result };
  }, [selectedRowId, activeCollection, reconciliationReport]);

  // Sync inspector draft inputs when selected row changes
  useEffect(() => {
    if (!selectedEntry) {
      setWorkingDraft(null);
      return;
    }
    setWorkingDraft({ ...selectedEntry.row.workingValues });
    setDecisionKindDraft(selectedEntry.row.reconciliationDecision.kind);
    setDecisionTargetDraft(
      selectedEntry.row.reconciliationDecision.selectedTargetConceptId ??
        selectedEntry.result.primaryTargetConceptId ??
        selectedEntry.result.canonicalMatches[0]?.conceptId ??
        '',
    );
    setDecisionFieldsDraft(
      selectedEntry.row.reconciliationDecision.selectedComplementaryFields.length > 0
        ? selectedEntry.row.reconciliationDecision.selectedComplementaryFields
        : selectedEntry.result.complementaryFieldsInStaged,
    );
    setDecisionNoteDraft(selectedEntry.row.reconciliationDecision.decisionNote);
  }, [selectedEntry?.row.rowId, selectedEntry?.row.updatedAtIso]);

  // Save edited working values (NEVER mutates originalValues!)
  const handleSaveWorkingValues = async () => {
    if (!activeCollection || !selectedEntry || !workingDraft) return;
    setErrorBanner(null);
    try {
      const prevRev = activeCollection.collectionRevision;
      const updated = await updateStagedRowWorkingValues({
        collection: activeCollection,
        rowId: selectedEntry.row.rowId,
        workingValuesPatch: workingDraft,
      });
      const ok = await persistCollectionIfSaved(updated, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === updated.collectionId ? updated : c)),
      );
      setStatusNotice(
        tr
          ? `Satır #${selectedEntry.row.rowNumber} çalışma değerleri güncellendi. Özgün içe aktarılan değerler korundu.`
          : `Updated editable working values for row #${selectedEntry.row.rowNumber}. Original imported values remain immutable.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save working edits.');
    }
  };

  // Reset working values back to immutable originalValues
  const handleResetWorkingValues = async () => {
    if (!activeCollection || !selectedEntry) return;
    setErrorBanner(null);
    try {
      const prevRev = activeCollection.collectionRevision;
      const updated = await resetStagedRowWorkingValuesToOriginal({
        collection: activeCollection,
        rowId: selectedEntry.row.rowId,
      });
      const ok = await persistCollectionIfSaved(updated, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === updated.collectionId ? updated : c)),
      );
      setStatusNotice(
        tr
          ? `Satır #${selectedEntry.row.rowNumber} özgün içe aktarılan değerlere sıfırlandı.`
          : `Reset row #${selectedEntry.row.rowNumber} working values back to immutable original values.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reset row values.');
    }
  };

  // Save human preparatory reconciliation decision for selected row (zero canonical writes!)
  const handleSaveRowDecision = async () => {
    if (!activeCollection || !selectedEntry || !snapshot) return;
    setErrorBanner(null);
    try {
      const prevRev = activeCollection.collectionRevision;
      const rowDigest = await computeStagedRowWorkingDigest(selectedEntry.row);
      const updated = await updateStagedRowReconciliationDecision({
        collection: activeCollection,
        rowIds: [selectedEntry.row.rowId],
        decision: {
          kind: decisionKindDraft,
          selectedTargetConceptId: decisionTargetDraft.trim() || null,
          selectedComplementaryFields: decisionFieldsDraft,
          decisionNote: decisionNoteDraft.trim(),
          decidedAtIso: decisionKindDraft === 'unresolved' ? null : new Date().toISOString(),
          decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
          decidedAgainstLibraryRevision: snapshot.libraryRevision,
          decidedAgainstRowDigest: rowDigest,
        },
      });
      const ok = await persistCollectionIfSaved(updated, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === updated.collectionId ? updated : c)),
      );
      setStatusNotice(
        tr
          ? `Satır #${selectedEntry.row.rowNumber} için hazırlık kararı kaydedildi (kanonik Sözlükte değişiklik yapılmaz).`
          : `Saved preparatory staging decision for row #${selectedEntry.row.rowNumber} (staged only — zero canonical writes in G04).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save decision.');
    }
  };

  // Batch apply preparatory decision across cross-page selection
  const handleApplyBatchDecision = async () => {
    if (!activeCollection || !snapshot || checkedRowIds.size === 0) return;
    setErrorBanner(null);
    try {
      const prevRev = activeCollection.collectionRevision;
      const targetIds = Array.from(checkedRowIds);
      const updated = await updateStagedRowReconciliationDecision({
        collection: activeCollection,
        rowIds: targetIds,
        decision: {
          kind: batchDecisionKind,
          selectedTargetConceptId: null,
          selectedComplementaryFields: [],
          decisionNote: '',
          decidedAtIso: batchDecisionKind === 'unresolved' ? null : new Date().toISOString(),
          decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
          decidedAgainstLibraryRevision: snapshot.libraryRevision,
          decidedAgainstRowDigest: null,
        },
      });
      const ok = await persistCollectionIfSaved(updated, prevRev);
      if (!ok) return;
      setCollections((prev) =>
        prev.map((c) => (c.collectionId === updated.collectionId ? updated : c)),
      );
      setStatusNotice(
        tr
          ? `${targetIds.length} seçili satır için toplu hazırlık kararı kaydedildi (yalnızca hazırlık aşaması).`
          : `Applied preparatory staging decision to ${targetIds.length} selected row(s) (staged only — canonical Lexicon untouched).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to apply batch decision.');
    }
  };

  const toggleRowChecked = (rowId: string) => {
    setCheckedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const handleSelectPage = () => {
    setCheckedRowIds((prev) => {
      const next = new Set(prev);
      for (const item of pageRows) next.add(item.row.rowId);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setCheckedRowIds(new Set(filteredRows.map((item) => item.row.rowId)));
  };

  const handleClearSelection = () => {
    setCheckedRowIds(new Set());
  };

  const toggleCompareCollection = (collectionId: string) => {
    setCompareCollectionIds((prev) =>
      prev.includes(collectionId)
        ? prev.filter((id) => id !== collectionId)
        : [...prev, collectionId],
    );
  };

  const toggleDecisionComplementaryField = (kind: ReviewFieldKind) => {
    setDecisionFieldsDraft((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
    );
  };

  return (
    <section
      className="stack-md"
      data-testid="staging-collections-workspace"
      aria-labelledby="staging-collections-heading"
    >
      {/* Top Collection Manager & Storage Isolation Bar */}
      <div className="panel stack-md">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">
              {tr
                ? 'G04 HAZIRLIK KOLEKSİYONLARI VE YEREL UZLAŞTIRMA'
                : 'G04 STAGING COLLECTIONS & LOCAL RECONCILIATION'}
            </p>
            <h2 id="staging-collections-heading">
              {tr
                ? 'Bağımsız Hazırlık Koleksiyonları'
                : 'Independent Staging Collections'}
            </h2>
            <p className="muted small" style={{ margin: 0, maxWidth: '54rem' }}>
              {tr
                ? 'Kanonik Sözlükten (termforge-library-v1) ve Yapay Zekâ İnceleme Gelen Kutusundan tamamen ayrı çalışma alanı. Dış yapay zekâ çağrısı ve kanonik yazma yapmaz; tüm uzlaştırma yerel olarak yürütülür.'
                : 'Strictly separate working area isolated from the canonical Lexicon (termforge-library-v1) and AI Review Inbox. Zero external AI calls and zero canonical writes occur in G04; all reconciliation runs locally.'}
            </p>
          </div>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <span
              className={
                persistenceMode === 'saved-local-collections' ? 'tag tag-accent' : 'tag tag-indigo'
              }
              data-testid="staging-persistence-mode-badge"
            >
              {persistenceMode === 'saved-local-collections'
                ? tr
                  ? `Yerel Kayıt Açık (${STAGING_DB_NAME})`
                  : `Saved Locally (${STAGING_DB_NAME})`
                : tr
                  ? 'Yalnızca Bellek — RAM (Varsayılan)'
                  : 'RAM-Only (Default)'}
            </span>
            <span
              className="tag tag-mono"
              data-testid="staging-storage-usage-badge"
              style={{ whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: '100%' }}
            >
              {usageStats.retainedCollectionCount}/{STAGING_LIMITS.maxRetainedCollections}{' '}
              {tr ? 'koleksiyon' : 'col.'} · {usageStats.retainedRowCount.toLocaleString('en-US')}/
              {STAGING_LIMITS.maxAggregateRetainedRows.toLocaleString('en-US')}{' '}
              {tr ? 'satır' : 'rows'} · {formatBytesMiB(usageStats.serializedByteLength)} / 16 MiB
            </span>
          </div>
        </div>

        {/* Persistence retention toggle & Export/Recovery controls */}
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.65rem',
            paddingTop: '0.5rem',
            borderTop: '1px solid var(--line)',
          }}
        >
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            <span className="small" style={{ fontWeight: 700 }}>
              {tr ? 'Saklama Modu:' : 'Retention Mode:'}
            </span>
            <div className="tabs" role="group" aria-label={tr ? 'Hazırlık saklama modu' : 'Staging retention mode'}>
              <button
                type="button"
                className="tab-btn"
                data-testid="staging-mode-ram-only-btn"
                aria-pressed={persistenceMode === 'ram-only'}
                disabled={disabled}
                onClick={() => void handleSetPersistenceMode('ram-only')}
              >
                {tr ? 'Yalnızca RAM (Varsayılan)' : 'RAM-Only (Default)'}
              </button>
              <button
                type="button"
                className="tab-btn"
                data-testid="staging-mode-saved-btn"
                aria-pressed={persistenceMode === 'saved-local-collections'}
                disabled={disabled}
                onClick={() => void handleSetPersistenceMode('saved-local-collections')}
              >
                {tr ? 'Yerel Koleksiyonları Kaydet' : 'Save Locally (Opt-In)'}
              </button>
            </div>
          </div>

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="staging-export-json-btn"
              disabled={disabled || collections.length === 0}
              onClick={() => void handleExportStagingJson('all')}
            >
              {tr ? 'Hazırlık JSON Dışa Aktar' : 'Export Staging JSON'}
            </button>
            <label
              className="btn btn-sm"
              style={{ cursor: disabled ? 'not-allowed' : 'pointer', margin: 0 }}
            >
              <span>{tr ? 'Hazırlık JSON Kurtar' : 'Recover Staging JSON'}</span>
              <input
                type="file"
                accept=".json,application/json"
                data-testid="staging-restore-file-input"
                disabled={disabled}
                onChange={(e) => void handleSelectRecoveryFile(e)}
                style={{ display: 'none' }}
              />
            </label>
            {collections.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                data-testid="staging-clear-all-btn"
                disabled={disabled}
                onClick={() => void handleClearAllCollections()}
              >
                {tr ? 'Tüm Hazırlığı Temizle' : 'Clear All Staging'}
              </button>
            )}
          </div>
        </div>

        {/* Stale epoch conflict banner */}
        {staleEpochConflict && (
          <div className="banner banner-warning" role="alert" style={{ marginBottom: 0 }}>
            <strong>{tr ? 'Eşzamanlı Sekme Çakışması:' : 'Concurrent Tab Conflict:'}</strong>{' '}
            {tr
              ? 'Hazırlık deposu başka bir sekmede güncellendi. En son durumu yükleyin.'
              : 'The staging store changed in another tab. Reload latest state before saving.'}{' '}
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginLeft: '0.5rem' }}
              onClick={() => void reloadFromLocalStore(false)}
            >
              {tr ? 'Güncel Durumu Yükle' : 'Reload Latest'}
            </button>
          </div>
        )}

        {errorBanner && (
          <div className="banner banner-error" role="alert" data-testid="staging-error-banner" style={{ marginBottom: 0 }}>
            <strong>{tr ? 'Hata:' : 'Error:'}</strong> {errorBanner}
          </div>
        )}
        {warningBanner && (
          <div className="banner banner-warning" role="status" data-testid="staging-warning-banner" style={{ marginBottom: 0 }}>
            <strong>{tr ? 'Uyarı:' : 'Warning:'}</strong> {warningBanner}
          </div>
        )}
        {statusNotice && (
          <div className="banner banner-success" role="status" data-testid="staging-status-banner" style={{ marginBottom: 0 }}>
            {statusNotice}
          </div>
        )}

        {/* Pending Staging JSON recovery confirmation */}
        {pendingRecoveryBundle && (
          <div className="banner banner-info stack-sm" data-testid="staging-recovery-confirm" style={{ marginBottom: 0 }}>
            <div>
              <strong>
                {tr ? 'Hazırlık Kurtarma Paketi Doğrulandı:' : 'Validated Staging Recovery Bundle:'}
              </strong>{' '}
              <code>{pendingRecoveryBundle.filename}</code> ({pendingRecoveryBundle.collections.length}{' '}
              {tr ? 'koleksiyon' : 'collection(s)'}, {STAGING_EXPORT_FORMAT_VERSION}).{' '}
              {tr
                ? 'Kanonik Sözlük yedeklerinden bağımsızdır ve Sözlüğü değiştirmez.'
                : 'Independent from canonical Lexicon backups; canonical Lexicon will not be modified.'}
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="staging-recovery-merge-btn"
                onClick={() => void handleApplyRecovery('merge-by-id')}
              >
                {tr ? 'Mevcut Koleksiyonlarla Birleştir' : 'Merge Into Staging Collections'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                data-testid="staging-recovery-replace-btn"
                onClick={() => void handleApplyRecovery('replace-all')}
              >
                {tr ? 'Tüm Hazırlık Koleksiyonlarını Değiştir' : 'Replace All Staging Collections'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPendingRecoveryBundle(null)}
              >
                {tr ? 'İptal' : 'Cancel'}
              </button>
            </div>
          </div>
        )}

        {/* Create / Select / Rename / Delete Collection Bar */}
        <div className="form-grid" style={{ alignItems: 'end' }}>
          <div className="field">
            <label htmlFor="staging-create-collection-input">
              {tr ? 'Yeni Hazırlık Koleksiyonu Adı' : 'New Staging Collection Name'}
            </label>
            <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'nowrap' }}>
              <input
                id="staging-create-collection-input"
                data-testid="staging-create-collection-input"
                type="text"
                className="input"
                style={{ minWidth: 0, flex: '1 1 auto' }}
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder={
                  tr ? 'ör. Periodontoloji 2026 Toplu Aktarım' : 'e.g. Periodontology 2026 Batch'
                }
                disabled={disabled}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateCollection();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                data-testid="staging-create-collection-btn"
                disabled={disabled || !newCollectionName.trim()}
                onClick={() => void handleCreateCollection()}
                style={{ whiteSpace: 'nowrap', flex: '0 0 auto' }}
              >
                {tr ? 'Oluştur' : 'Create'}
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="staging-collection-select">
              {tr ? 'Aktif Hazırlık Koleksiyonu' : 'Active Staging Collection'}
            </label>
            <select
              id="staging-collection-select"
              data-testid="staging-collection-select"
              className="select"
              value={activeCollectionId ?? ''}
              onChange={(e) => {
                setActiveCollectionId(e.target.value || null);
                setSelectedRowId(null);
                setCheckedRowIds(new Set());
                setImportPreview(null);
                setCurrentPage(1);
                setIsRenaming(false);
              }}
              disabled={disabled || collections.length === 0}
            >
              {collections.length === 0 ? (
                <option value="">
                  {tr ? 'Henüz koleksiyon yok' : 'No collections created yet'}
                </option>
              ) : (
                collections.map((col) => (
                  <option key={col.collectionId} value={col.collectionId}>
                    {col.name} ({col.rows.length} {tr ? 'satır' : 'rows'} · {col.sources.length}{' '}
                    {tr ? 'kaynak' : 'src'})
                  </option>
                ))
              )}
            </select>
          </div>

          {activeCollection && (
            <div className="field">
              <label>{tr ? 'Koleksiyon İşlemleri' : 'Collection Actions'}</label>
              <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                {isRenaming ? (
                  <>
                    <input
                      type="text"
                      className="input"
                      data-testid="staging-rename-input"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      style={{ flex: '1 1 8rem' }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid="staging-rename-save-btn"
                      onClick={() => void handleConfirmRename()}
                    >
                      {tr ? 'Kaydet' : 'Save'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setIsRenaming(false)}
                    >
                      {tr ? 'İptal' : 'Cancel'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-rename-collection-btn"
                      disabled={disabled}
                      onClick={() => {
                        setRenameDraft(activeCollection.name);
                        setIsRenaming(true);
                      }}
                    >
                      {tr ? 'Yeniden Adlandır' : 'Rename'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-export-active-btn"
                      disabled={disabled}
                      onClick={() => void handleExportStagingJson('active')}
                    >
                      {tr ? 'Bu Koleksiyonu Aktar' : 'Export Active'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      data-testid="staging-delete-collection-btn"
                      disabled={disabled}
                      onClick={() => void handleDeleteActiveCollection()}
                    >
                      {tr ? 'Koleksiyonu Sil' : 'Delete Collection'}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Empty State when no collection exists */}
      {!activeCollection && (
        <div className="empty-state" data-testid="staging-empty-state">
          <h3>
            {tr
              ? 'Hazırlık Koleksiyonu Oluşturun'
              : 'Create a Staging Collection to Begin Local Reconciliation'}
          </h3>
          <p>
            {tr
              ? 'Birden fazla sınırlı CSV/TSV dosyasını tek bir çalışma koleksiyonuna alın, mevcut kanonik Sözlük ve diğer koleksiyonlarla karşılaştırın, çakışmaları yan yana inceleyin ve özgün değerleri koruyarak çalışma düzenlemeleri yapın.'
              : 'Import one or more bounded CSV/TSV files into an isolated staging collection, compare against your canonical Lexicon and other collections, inspect field diffs side by side, and prepare human decisions without mutating the canonical Lexicon.'}
          </p>
        </div>
      )}

      {/* Active Collection Workspace */}
      {activeCollection && (
        <>
          {/* Bounded Source Intake & Positional Column Mapper */}
          <div className="panel stack-md" data-testid="staging-intake-panel">
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <p className="status-label">
                  {tr ? 'SINIRLI CSV/TSV KAYNAK ALIMI' : 'BOUNDED CSV/TSV SOURCE INTAKE'}
                </p>
                <h3>
                  {tr
                    ? `"${activeCollection.name}" Koleksiyonuna Kaynak Ekle`
                    : `Import Bounded Sources Into "${activeCollection.name}"`}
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
                    onChange={(e) => setSelectedWp03FixtureId(e.target.value)}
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
                    onClick={() => void handleStageWp03Fixture()}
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
                    onClick={() => void handleStageG04ScientificCases()}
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
                      activeCollection.rows.length + 2000 > STAGING_LIMITS.maxRowsPerCollection
                    }
                    onClick={() => void handleImport2000RowScaleWorkload()}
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
                    onChange={(e) => setUploadDelimiter(e.target.value as DelimitedDelimiter)}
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
                      onChange={(e) => void handleUploadAllowlistedFile(e)}
                      style={{ display: 'none' }}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Imported Sources History Strip */}
            {activeCollection.sources.length > 0 && (
              <div className="stack-sm">
                <span className="small" style={{ fontWeight: 700 }}>
                  {tr ? 'İçe Aktarılan Kaynaklar:' : 'Imported Sources in Collection:'}
                </span>
                <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  {activeCollection.sources.map((src) => (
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
                      onClick={() => void handleAppendPreviewToCollection()}
                    >
                      {tr
                        ? `${importPreview.rawStage.rows.length} Satırı Koleksiyona Ekle`
                        : `Append ${importPreview.rawStage.rows.length} Rows to Collection`}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setImportPreview(null)}
                    >
                      {tr ? 'İptal' : 'Cancel'}
                    </button>
                  </div>
                </div>

                {/* Re-import detection banner */}
                {importPreview.reimportDetection.kind !== 'new-source' && (
                  <div
                    className="banner banner-warning"
                    data-testid="staging-reimport-warning"
                    style={{ marginBottom: 0 }}
                  >
                    <strong>
                      {tr ? 'Yeniden İçe Aktarım Algılandı:' : 'Re-Import Detected:'}
                    </strong>{' '}
                    {importPreview.reimportDetection.message}
                  </div>
                )}

                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="map-layout">{tr ? 'Tablo Düzeni' : 'Table Layout'}</label>
                    <select
                      id="map-layout"
                      className="select"
                      value={importPreview.mapping.layout}
                      onChange={(e) =>
                        void handleUpdatePreviewMapping({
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
                        void handleUpdatePreviewMapping({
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
                          void handleUpdatePreviewMapping({ enExpressionColumnIndex: idx })
                        }
                        unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                      />
                      <ColumnSelectField
                        id="map-tr-col"
                        label={tr ? 'Türkçe (TR)' : 'Turkish (TR)'}
                        headers={importPreview.rawStage.headers}
                        value={importPreview.mapping.trExpressionColumnIndex}
                        onChange={(idx) =>
                          void handleUpdatePreviewMapping({ trExpressionColumnIndex: idx })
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
                        onChange={(idx) => void handleUpdatePreviewMapping({ termColumnIndex: idx })}
                        unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                      />
                      <ColumnSelectField
                        id="map-lang-col"
                        label={tr ? 'Dil Etiketi' : 'Language Tag'}
                        headers={importPreview.rawStage.headers}
                        value={importPreview.mapping.languageColumnIndex}
                        onChange={(idx) =>
                          void handleUpdatePreviewMapping({ languageColumnIndex: idx })
                        }
                        unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                      />
                      <ColumnSelectField
                        id="map-role-col"
                        label={tr ? 'İfade Rolü' : 'Expression Role'}
                        headers={importPreview.rawStage.headers}
                        value={importPreview.mapping.roleColumnIndex}
                        onChange={(idx) => void handleUpdatePreviewMapping({ roleColumnIndex: idx })}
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
                      void handleUpdatePreviewMapping({ abbreviationColumnIndex: idx })
                    }
                    unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                  />
                  <ColumnSelectField
                    id="map-subj-col"
                    label={tr ? 'Konu Alanı' : 'Subject Field'}
                    headers={importPreview.rawStage.headers}
                    value={importPreview.mapping.subjectFieldColumnIndex}
                    onChange={(idx) =>
                      void handleUpdatePreviewMapping({ subjectFieldColumnIndex: idx })
                    }
                    unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                  />
                  <ColumnSelectField
                    id="map-def-col"
                    label={tr ? 'Tanım' : 'Definition'}
                    headers={importPreview.rawStage.headers}
                    value={importPreview.mapping.definitionColumnIndex}
                    onChange={(idx) =>
                      void handleUpdatePreviewMapping({ definitionColumnIndex: idx })
                    }
                    unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                  />
                  <ColumnSelectField
                    id="map-group-col"
                    label={tr ? 'Kavram Grubu' : 'Concept Group'}
                    headers={importPreview.rawStage.headers}
                    value={importPreview.mapping.groupKeyColumnIndex}
                    onChange={(idx) =>
                      void handleUpdatePreviewMapping({ groupKeyColumnIndex: idx })
                    }
                    unmappedLabel={tr ? '— Eşlenmedi —' : '— Unmapped —'}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Cross-Collection Comparison Selector */}
          {collections.length > 1 && (
            <div className="panel stack-sm" data-testid="staging-cross-collection-selector">
              <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span className="small" style={{ fontWeight: 700 }}>
                  {tr
                    ? 'Diğer Hazırlık Koleksiyonlarıyla Karşılaştır (Açık Seçim):'
                    : 'Compare Against Other Staging Collections (Explicit Selection):'}
                </span>
                <span className="muted small">
                  {tr
                    ? 'Yalnızca işaretlenen koleksiyonlar çapraz örtüşme için karşılaştırılır.'
                    : 'Only checked collections are compared for cross-collection overlaps.'}
                </span>
              </div>
              <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                {collections
                  .filter((c) => c.collectionId !== activeCollection.collectionId)
                  .map((other) => (
                    <label key={other.collectionId} className="checkbox-row">
                      <input
                        type="checkbox"
                        data-testid={`staging-compare-collection-${other.collectionId}`}
                        checked={compareCollectionIds.includes(other.collectionId)}
                        onChange={() => toggleCompareCollection(other.collectionId)}
                      />
                      <span>
                        {other.name} ({other.rows.length} {tr ? 'satır' : 'rows'})
                      </span>
                    </label>
                  ))}
              </div>
            </div>
          )}

          {/* Truthful Reconciliation Summary Metrics */}
          {reconciliationReport && (
            <div className="panel stack-md" data-testid="staging-reconciliation-workbench">
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <p className="status-label">
                    {tr ? 'YEREL UZLAŞTIRMA ÇALIŞMA MASASI' : 'LOCAL RECONCILIATION WORKBENCH'}
                  </p>
                  <h3>
                    {activeCollection.name} ·{' '}
                    <span className="muted small" style={{ fontWeight: 500 }}>
                      {tr
                        ? `Sözlük Rev ${reconciliationReport.libraryRevision} ile yerel karşılaştırma (${reconciliationReport.elapsedMs} ms)`
                        : `Compared locally against Lexicon Rev ${reconciliationReport.libraryRevision} (${reconciliationReport.elapsedMs} ms)`}
                    </span>
                  </h3>
                </div>
                <span className="tag">
                  {tr
                    ? 'G04: Yalnızca Hazırlık (Kanonik Yazma Yok · AI Yok)'
                    : 'G04: Staged Only (Zero Canonical Writes · No AI)'}
                </span>
              </div>

              <div className="metrics-strip" data-testid="staging-reconciliation-metrics" style={{ marginBottom: 0 }}>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.totalRows.toLocaleString('en-US')}</strong>
                  <span>{tr ? 'Satır' : 'Rows'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.conceptGroupCount.toLocaleString('en-US')}</strong>
                  <span>{tr ? 'Kavram Grubu' : 'Groups'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.exactOverlapCount}</strong>
                  <span>{tr ? 'Tam Örtüşme' : 'Exact Overlap'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.lessCompleteCount}</strong>
                  <span>{tr ? 'Daha Eksik' : 'Less Complete'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.moreCompleteCount}</strong>
                  <span>{tr ? 'Tamamlayıcı' : 'More Complete'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.conflictingCount}</strong>
                  <span>{tr ? 'Çakışma' : 'Conflicting'}</span>
                </div>
                <div className="metric-chip">
                  <strong>
                    {reconciliationReport.counts.ambiguousCount +
                      reconciliationReport.counts.homonymCount}
                  </strong>
                  <span>{tr ? 'Belirsiz / Eşadlı' : 'Ambiguous / Homonym'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.potentiallyNewCount}</strong>
                  <span>{tr ? 'Potansiyel Yeni' : 'Potentially New'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.protectedNotationCount}</strong>
                  <span>{tr ? 'Korumalı Gösterim' : 'Protected'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.unresolvedDecisionCount}</strong>
                  <span>{tr ? 'Kararsız' : 'Unresolved'}</span>
                </div>
                <div className="metric-chip">
                  <strong>{reconciliationReport.counts.decidedCount}</strong>
                  <span>{tr ? 'Kararlı' : 'Decided'}</span>
                </div>
                {reconciliationReport.counts.staleDecisionCount > 0 && (
                  <div className="metric-chip">
                    <strong style={{ color: 'var(--amber)' }}>
                      {reconciliationReport.counts.staleDecisionCount}
                    </strong>
                    <span>{tr ? 'Eski Karar' : 'Stale'}</span>
                  </div>
                )}
              </div>

              {/* Filter, Search, Sort & Cross-Page Selection Bar */}
              <div className="stack-sm">
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="staging-search-input">{tr ? 'Ara' : 'Search Rows'}</label>
                    <input
                      id="staging-search-input"
                      data-testid="staging-search-input"
                      type="search"
                      className="input"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCurrentPage(1);
                      }}
                      placeholder={
                        tr
                          ? 'EN, TR, kısaltma, grup veya kaynak...'
                          : 'EN, TR, abbreviation, group, or source...'
                      }
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="staging-classification-filter">
                      {tr ? 'Sınıflandırma Filtresi' : 'Classification Filter'}
                    </label>
                    <select
                      id="staging-classification-filter"
                      data-testid="staging-classification-filter"
                      className="select"
                      value={classificationFilter}
                      onChange={(e) => {
                        setClassificationFilter(
                          e.target.value as 'all' | StagingReconciliationClassification,
                        );
                        setCurrentPage(1);
                      }}
                    >
                      <option value="all">
                        {tr ? 'Tüm Sınıflandırmalar' : 'All Classifications'}
                      </option>
                      {ALL_RECONCILIATION_CLASSIFICATIONS.map((cls) => (
                        <option key={cls} value={cls}>
                          {getClassificationLabel(cls, locale)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="staging-sort-select">{tr ? 'Sıralama' : 'Sort'}</label>
                    <select
                      id="staging-sort-select"
                      className="select"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                    >
                      <option value="row-order">{tr ? 'İçe Aktarım Sırası' : 'Import Row Order'}</option>
                      <option value="classification">
                        {tr ? 'Sınıflandırmaya Göre' : 'By Classification'}
                      </option>
                      <option value="surface-asc">{tr ? 'Alfabetik (A–Z)' : 'Alphabetical (A–Z)'}</option>
                      <option value="unresolved-first">
                        {tr ? 'Önce Kararsızlar' : 'Unresolved First'}
                      </option>
                    </select>
                  </div>
                </div>

                <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.85rem' }}>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={onlyUnresolved}
                      onChange={(e) => {
                        setOnlyUnresolved(e.target.checked);
                        setCurrentPage(1);
                      }}
                    />
                    <span className="small">{tr ? 'Yalnızca kararsız' : 'Unresolved only'}</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={onlyConflictsOrAmbiguous}
                      onChange={(e) => {
                        setOnlyConflictsOrAmbiguous(e.target.checked);
                        setCurrentPage(1);
                      }}
                    />
                    <span className="small">
                      {tr ? 'Çakışan / Belirsiz / Eşadlı' : 'Conflicts / Ambiguous / Homonyms'}
                    </span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={onlyProtectedOrInactive}
                      onChange={(e) => {
                        setOnlyProtectedOrInactive(e.target.checked);
                        setCurrentPage(1);
                      }}
                    />
                    <span className="small">
                      {tr ? 'Korumalı Gösterim / Pasif Hedef' : 'Protected / Inactive Target'}
                    </span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={onlyIntraOrCrossOverlap}
                      onChange={(e) => {
                        setOnlyIntraOrCrossOverlap(e.target.checked);
                        setCurrentPage(1);
                      }}
                    />
                    <span className="small">
                      {tr ? 'Koleksiyon İçi / Çapraz Örtüşme' : 'Intra / Cross-Collection Overlap'}
                    </span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={onlyStaleDecisions}
                      onChange={(e) => {
                        setOnlyStaleDecisions(e.target.checked);
                        setCurrentPage(1);
                      }}
                    />
                    <span className="small">{tr ? 'Eski Kararlar' : 'Stale Decisions'}</span>
                  </label>
                </div>

                {/* Cross-Page Selection & Batch Decision Bar */}
                <div
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    padding: '0.55rem 0.75rem',
                    background: 'var(--surface-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span className="small" style={{ fontWeight: 700 }} data-testid="staging-selection-count">
                      {checkedRowIds.size} {tr ? 'seçili' : 'selected'} ({filteredRows.length}{' '}
                      {tr ? 'filtrelenmiş' : 'filtered'})
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleSelectPage}
                      disabled={pageRows.length === 0}
                    >
                      {tr ? 'Sayfayı Seç' : 'Select Page'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="staging-select-all-filtered-btn"
                      onClick={handleSelectAllFiltered}
                      disabled={filteredRows.length === 0}
                    >
                      {tr ? 'Filtrelenen Tümünü Seç' : 'Select All Filtered'}
                    </button>
                    {checkedRowIds.size > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={handleClearSelection}
                      >
                        {tr ? 'Seçimi Temizle' : 'Clear Selection'}
                      </button>
                    )}
                  </div>

                  {checkedRowIds.size > 0 && (
                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                      <select
                        className="select"
                        aria-label={tr ? 'Toplu hazırlık kararı' : 'Batch preparatory decision'}
                        value={batchDecisionKind}
                        onChange={(e) =>
                          setBatchDecisionKind(e.target.value as StagedReconciliationDecisionKind)
                        }
                        style={{ width: 'auto', minWidth: '14rem', padding: '0.3rem 0.5rem', fontSize: '0.8rem' }}
                      >
                        {ALL_STAGED_DECISION_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {getDecisionKindLabel(k, locale)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        data-testid="staging-apply-batch-decision-btn"
                        disabled={disabled}
                        onClick={() => void handleApplyBatchDecision()}
                      >
                        {tr ? 'Seçilenlere Uygula' : 'Apply to Selected'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Two-Pane Workbench: Reconciled Rows Table + Side-by-Side Detail Inspector */}
              <div className="workbench-grid">
                {/* Left: Paginated Reconciled Table */}
                <div className="stack-sm" style={{ minWidth: 0 }}>
                  {pageRows.length === 0 ? (
                    <div className="empty-state">
                      <p style={{ margin: 0 }}>
                        {activeCollection.rows.length === 0
                          ? tr
                            ? 'Bu koleksiyona henüz satır eklenmedi. Yukarıdan sınırlı bir CSV/TSV kaynağı önizleyip ekleyin.'
                            : 'No rows in this collection yet. Preview and append a bounded CSV/TSV source above.'
                          : tr
                            ? 'Mevcut filtrelerle eşleşen satır bulunamadı.'
                            : 'No staged rows match the active filters.'}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="table-wrap">
                        <table className="data-table" data-testid="staging-reconciliation-table">
                          <thead>
                            <tr>
                              <th style={{ width: '2.2rem' }}>
                                <span className="sr-only">{tr ? 'Seç' : 'Select'}</span>
                              </th>
                              <th>{tr ? 'Satır / Kaynak' : 'Row / Source'}</th>
                              <th>{tr ? 'Çalışma Değerleri' : 'Working Values'}</th>
                              <th>{tr ? 'Uzlaştırma Durumu' : 'Reconciliation'}</th>
                              <th>{tr ? 'Hazırlık Kararı' : 'Staged Decision'}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pageRows.map(({ row, result }) => {
                              const isSelected = row.rowId === selectedRowId;
                              const isChecked = checkedRowIds.has(row.rowId);
                              const isEdited =
                                JSON.stringify(row.originalValues) !==
                                JSON.stringify(row.workingValues);
                              return (
                                <tr
                                  key={row.rowId}
                                  data-testid={`staging-row-${row.rowNumber}`}
                                  className={isSelected ? 'row-selected' : undefined}
                                >
                                  <td>
                                    <input
                                      type="checkbox"
                                      aria-label={
                                        tr
                                          ? `Satır #${row.rowNumber} seç`
                                          : `Select row #${row.rowNumber}`
                                      }
                                      checked={isChecked}
                                      onChange={() => toggleRowChecked(row.rowId)}
                                    />
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-subtle"
                                      data-testid={`staging-inspect-row-${row.rowNumber}`}
                                      onClick={() => setSelectedRowId(row.rowId)}
                                    >
                                      #{row.rowNumber}
                                    </button>
                                    {row.groupKey && (
                                      <div className="muted small" style={{ marginTop: '0.2rem' }}>
                                        <code>{row.groupKey}</code>
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <div style={{ fontWeight: 600 }}>
                                      {row.workingValues.enExpression || (
                                        <span className="muted">—</span>
                                      )}
                                    </div>
                                    {row.workingValues.trExpression && (
                                      <div className="small" style={{ color: 'var(--ink-secondary)' }}>
                                        TR: {row.workingValues.trExpression}
                                      </div>
                                    )}
                                    <div
                                      className="row-inline"
                                      style={{ flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}
                                    >
                                      {row.workingValues.abbreviation && (
                                        <span className="tag tag-mono">
                                          {row.workingValues.abbreviation}
                                        </span>
                                      )}
                                      {row.workingValues.subjectField && (
                                        <span className="tag">{row.workingValues.subjectField}</span>
                                      )}
                                      {isEdited && (
                                        <span className="tag tag-indigo">
                                          {tr ? 'Düzenlendi' : 'Edited'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td>
                                    <div className="stack-sm" style={{ gap: '0.25rem' }}>
                                      <span
                                        className={getClassificationTagClass(result.classification)}
                                        data-testid={`staging-row-class-${row.rowNumber}`}
                                      >
                                        {getClassificationLabel(result.classification, locale)}
                                      </span>
                                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.25rem' }}>
                                        {result.protectedNotation && (
                                          <span className="tag tag-amber">
                                            {tr ? 'Korumalı' : 'Protected'}
                                          </span>
                                        )}
                                        {result.inactiveCanonicalTarget && (
                                          <span className="tag tag-danger">
                                            {tr ? 'Pasif Hedef' : 'Inactive Target'}
                                          </span>
                                        )}
                                        {result.hasIntraCollectionDuplicate && (
                                          <span className="tag tag-amber">
                                            {tr ? 'İç Yineleme' : 'Intra-Dup'}
                                          </span>
                                        )}
                                        {result.hasConflictingGroup && (
                                          <span className="tag tag-danger">
                                            {tr ? 'Çakışan Grup' : 'Conflicting Group'}
                                          </span>
                                        )}
                                        {result.hasCrossCollectionOverlap && (
                                          <span className="tag tag-indigo">
                                            {tr ? 'Çapraz Örtüşme' : 'Cross-Col'}
                                          </span>
                                        )}
                                        {result.hasFormulaWarning && (
                                          <span className="tag tag-amber">
                                            {tr ? 'Formül Uyarısı' : 'Formula Guard'}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td>
                                    <span
                                      className={
                                        row.reconciliationDecision.kind === 'unresolved'
                                          ? 'tag'
                                          : result.isDecisionStale
                                            ? 'tag tag-amber'
                                            : 'tag tag-accent'
                                      }
                                      style={{ whiteSpace: 'normal', lineHeight: 1.25 }}
                                    >
                                      {getDecisionKindLabel(row.reconciliationDecision.kind, locale)}
                                    </span>
                                    {result.isDecisionStale && (
                                      <div className="small" style={{ color: 'var(--amber)', marginTop: '0.2rem' }}>
                                        {tr ? 'Eski karar — yeniden inceleyin' : 'Stale — re-verify'}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Pagination controls */}
                      {totalPages > 1 && (
                        <div
                          className="row-inline"
                          style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                        >
                          <span className="muted small">
                            {tr
                              ? `Sayfa ${safePage} / ${totalPages} (${filteredRows.length.toLocaleString('en-US')} satır)`
                              : `Page ${safePage} of ${totalPages} (${filteredRows.length.toLocaleString('en-US')} rows)`}
                          </span>
                          <div className="row-inline" style={{ gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={safePage <= 1}
                              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                            >
                              {tr ? 'Önceki' : 'Previous'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={safePage >= totalPages}
                              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                            >
                              {tr ? 'Sonraki' : 'Next'}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Right: Side-by-Side Row Detail Inspector */}
                <aside
                  className="panel sticky-panel stack-md"
                  data-testid="staging-row-inspector"
                  aria-label={tr ? 'Satır Uzlaştırma Denetçisi' : 'Row Reconciliation Inspector'}
                >
                  {!selectedEntry || !workingDraft ? (
                    <div className="empty-state" style={{ padding: '1.5rem 1rem' }}>
                      <h4>{tr ? 'Bir Satır Seçin' : 'Inspect a Staged Row'}</h4>
                      <p style={{ margin: 0 }}>
                        {tr
                          ? 'Özgün içe aktarılan değerleri, düzenlenebilir çalışma değerlerini, kanonik Sözlük eşleşmelerini, alan farklarını ve hazırlık kararlarını görmek için soldaki tablodan bir satır numarasına tıklayın.'
                          : 'Click any row number on the left to inspect immutable original imported values, edit working values, review canonical matches and field diffs, and record a preparatory human decision.'}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="stack-sm">
                        <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                          <h4 style={{ margin: 0 }}>
                            {tr ? `Satır #${selectedEntry.row.rowNumber}` : `Row #${selectedEntry.row.rowNumber}`}{' '}
                            · {getPrimaryDisplaySurface(selectedEntry.row.workingValues)}
                          </h4>
                          <span className={getClassificationTagClass(selectedEntry.result.classification)}>
                            {getClassificationLabel(selectedEntry.result.classification, locale)}
                          </span>
                        </div>
                        <p className="muted small" style={{ margin: 0 }}>
                          {selectedEntry.result.rationale}
                        </p>
                        {selectedEntry.result.protectedCaseAdvisoryNotes.map((note, idx) => (
                          <div key={idx} className="banner banner-warning" style={{ marginBottom: 0, padding: '0.5rem 0.7rem' }}>
                            {note}
                          </div>
                        ))}
                        {selectedEntry.result.isDecisionStale && selectedEntry.result.staleDecisionReason && (
                          <div className="banner banner-warning" style={{ marginBottom: 0, padding: '0.5rem 0.7rem' }}>
                            <strong>{tr ? 'Eski Karar:' : 'Stale Decision:'}</strong>{' '}
                            {selectedEntry.result.staleDecisionReason}
                          </div>
                        )}
                      </div>

                      {/* Immutable Original Imported Values */}
                      <div
                        className="stack-sm"
                        data-testid="staging-original-values-box"
                        style={{
                          padding: '0.7rem 0.8rem',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                          <strong className="small">
                            {tr ? 'Özgün İçe Aktarılan Değerler' : 'Original Imported Values'}
                          </strong>
                          <span className="tag tag-mono">
                            {tr ? 'Değişmez' : 'Immutable'}
                          </span>
                        </div>
                        <dl
                          style={{
                            margin: 0,
                            display: 'grid',
                            gridTemplateColumns: 'auto 1fr',
                            gap: '0.2rem 0.6rem',
                            fontSize: '0.82rem',
                          }}
                        >
                          <dt className="muted">EN:</dt>
                          <dd style={{ margin: 0 }} data-testid="staging-orig-en">
                            {selectedEntry.row.originalValues.enExpression ?? '—'}
                          </dd>
                          <dt className="muted">TR:</dt>
                          <dd style={{ margin: 0 }} data-testid="staging-orig-tr">
                            {selectedEntry.row.originalValues.trExpression ?? '—'}
                          </dd>
                          <dt className="muted">{tr ? 'Kısaltma:' : 'Abbr:'}</dt>
                          <dd style={{ margin: 0 }}>
                            {selectedEntry.row.originalValues.abbreviation ?? '—'}
                          </dd>
                          <dt className="muted">{tr ? 'Alan:' : 'Subject:'}</dt>
                          <dd style={{ margin: 0 }}>
                            {selectedEntry.row.originalValues.subjectField ?? '—'}
                          </dd>
                          <dt className="muted">{tr ? 'Tanım:' : 'Def:'}</dt>
                          <dd style={{ margin: 0 }}>
                            {selectedEntry.row.originalValues.definition ?? '—'}
                          </dd>
                        </dl>
                      </div>

                      {/* Editable Working Values (Separate from Immutable Original) */}
                      <div className="stack-sm" data-testid="staging-working-values-editor">
                        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                          <strong className="small">
                            {tr ? 'Düzenlenebilir Çalışma Değerleri' : 'Editable Working Values'}
                          </strong>
                          <button
                            type="button"
                            className="btn btn-sm"
                            data-testid="staging-reset-original-btn"
                            disabled={disabled}
                            onClick={() => void handleResetWorkingValues()}
                          >
                            {tr ? 'Özgüne Sıfırla' : 'Reset to Original'}
                          </button>
                        </div>

                        <div
                          className="form-grid"
                          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(10.5rem, 1fr))' }}
                        >
                          <div className="field">
                            <label htmlFor="work-en">{tr ? 'İngilizce (EN)' : 'English (EN)'}</label>
                            <input
                              id="work-en"
                              data-testid="staging-work-en-input"
                              type="text"
                              className="input"
                              value={workingDraft.enExpression ?? ''}
                              onChange={(e) =>
                                setWorkingDraft((prev) =>
                                  prev ? { ...prev, enExpression: e.target.value || null } : prev,
                                )
                              }
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="work-tr">{tr ? 'Türkçe (TR)' : 'Turkish (TR)'}</label>
                            <input
                              id="work-tr"
                              data-testid="staging-work-tr-input"
                              type="text"
                              className="input"
                              value={workingDraft.trExpression ?? ''}
                              onChange={(e) =>
                                setWorkingDraft((prev) =>
                                  prev ? { ...prev, trExpression: e.target.value || null } : prev,
                                )
                              }
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="work-abbr">{tr ? 'Kısaltma' : 'Abbreviation'}</label>
                            <input
                              id="work-abbr"
                              type="text"
                              className="input"
                              value={workingDraft.abbreviation ?? ''}
                              onChange={(e) =>
                                setWorkingDraft((prev) =>
                                  prev ? { ...prev, abbreviation: e.target.value || null } : prev,
                                )
                              }
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="work-subj">{tr ? 'Konu Alanı' : 'Subject Field'}</label>
                            <input
                              id="work-subj"
                              type="text"
                              className="input"
                              value={workingDraft.subjectField ?? ''}
                              onChange={(e) =>
                                setWorkingDraft((prev) =>
                                  prev ? { ...prev, subjectField: e.target.value || null } : prev,
                                )
                              }
                            />
                          </div>
                        </div>
                        <div className="field">
                          <label htmlFor="work-def">{tr ? 'Tanım' : 'Definition'}</label>
                          <textarea
                            id="work-def"
                            className="textarea"
                            style={{ minHeight: '4rem' }}
                            value={workingDraft.definition ?? ''}
                            onChange={(e) =>
                              setWorkingDraft((prev) =>
                                prev ? { ...prev, definition: e.target.value || null } : prev,
                              )
                            }
                          />
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          data-testid="staging-save-working-btn"
                          disabled={disabled}
                          onClick={() => void handleSaveWorkingValues()}
                        >
                          {tr ? 'Çalışma Düzenlemelerini Kaydet' : 'Save Working Edits'}
                        </button>
                      </div>

                      {/* Canonical Lexicon Matches & Field-by-Field Diffs */}
                      <div className="stack-sm" data-testid="staging-canonical-matches-box">
                        <strong className="small">
                          {tr ? 'Kanonik Sözlük Eşleşmeleri' : 'Canonical Lexicon Matches'} (
                          {selectedEntry.result.canonicalMatches.length})
                        </strong>
                        {selectedEntry.result.canonicalMatches.length === 0 ? (
                          <p className="muted small" style={{ margin: 0 }}>
                            {tr
                              ? 'Kanonik Sözlükte doğrudan eşleşme bulunamadı.'
                              : 'No grounded canonical Lexicon match found.'}
                          </p>
                        ) : (
                          <div className="stack-sm">
                            {selectedEntry.result.canonicalMatches.map((m) => (
                              <div
                                key={m.conceptId}
                                className="concept-card"
                                style={{ padding: '0.6rem 0.75rem' }}
                              >
                                <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                                  <strong className="small">
                                    {formatCanonicalSummaryLabel(m)}
                                  </strong>
                                  <span
                                    className={
                                      m.isInactiveTarget
                                        ? 'tag tag-danger'
                                        : m.matchStrength === 'advisory-semantic'
                                          ? 'tag tag-amber'
                                          : 'tag tag-indigo'
                                    }
                                  >
                                    {m.matchStrength === 'advisory-semantic'
                                      ? tr
                                        ? 'Öneri (Anlamsal)'
                                        : 'Advisory Semantic'
                                      : m.conceptLifecycleStatus}
                                  </span>
                                </div>
                                <p className="muted small" style={{ margin: '0.25rem 0 0' }}>
                                  {m.rationale}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        {selectedEntry.result.fieldDiffs.length > 0 && (
                          <div className="table-wrap">
                            <table className="data-table" data-testid="staging-field-diffs-table">
                              <thead>
                                <tr>
                                  <th>{tr ? 'Alan' : 'Field'}</th>
                                  <th>{tr ? 'Sözlükte' : 'Canonical'}</th>
                                  <th>{tr ? 'Hazırlıkta' : 'Staged'}</th>
                                  <th>{tr ? 'Durum' : 'Status'}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {selectedEntry.result.fieldDiffs.map((diff) => (
                                  <tr key={diff.fieldKind}>
                                    <td style={{ fontWeight: 600 }}>{diff.fieldLabel}</td>
                                    <td>{diff.existingValue ?? '—'}</td>
                                    <td>{diff.stagedValue ?? '—'}</td>
                                    <td>
                                      <span
                                        className={
                                          diff.status === 'conflict'
                                            ? 'tag tag-danger'
                                            : diff.status === 'complementary'
                                              ? 'tag tag-accent'
                                              : diff.status === 'missing-in-staged'
                                                ? 'tag tag-amber'
                                                : 'tag'
                                        }
                                      >
                                        {diff.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Intra-collection & Cross-collection Match Evidence */}
                      {(selectedEntry.result.intraCollectionMatches.length > 0 ||
                        selectedEntry.result.crossCollectionMatches.length > 0) && (
                        <div className="stack-sm">
                          <strong className="small">
                            {tr
                              ? 'Koleksiyon İçi ve Çapraz Koleksiyon Eşleşmeleri'
                              : 'Intra-Collection & Cross-Collection Matches'}
                          </strong>
                          {selectedEntry.result.intraCollectionMatches.map((im) => (
                            <div key={im.peerRowId} className="banner banner-warning" style={{ marginBottom: 0, padding: '0.45rem 0.65rem' }}>
                              <span className="small">{im.detail}</span>
                            </div>
                          ))}
                          {selectedEntry.result.crossCollectionMatches.map((cm) => (
                            <div
                              key={`${cm.collectionId}-${cm.rowId}`}
                              className={cm.hasFieldConflict ? 'banner banner-error' : 'banner banner-info'}
                              style={{ marginBottom: 0, padding: '0.45rem 0.65rem' }}
                            >
                              <span className="small">
                                <strong>{cm.collectionName}</strong> #{cm.rowNumber}: {cm.displaySurface}{' '}
                                {cm.hasFieldConflict
                                  ? tr
                                    ? '(çakışan alan değeri)'
                                    : '(conflicting field value)'
                                  : tr
                                    ? '(örtüşme)'
                                    : '(overlap)'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Preparatory Human Decision Controls (G04 staged-only) */}
                      <div
                        className="stack-sm"
                        data-testid="staging-decision-form"
                        style={{
                          paddingTop: '0.75rem',
                          borderTop: '1px solid var(--line)',
                        }}
                      >
                        <strong className="small">
                          {tr
                            ? 'İnsan Uzlaştırma Hazırlık Kararı (Yalnızca Hazırlık — G04)'
                            : 'Human Preparatory Reconciliation Decision (Staged Only — G04)'}
                        </strong>
                        <div className="field">
                          <label htmlFor="staging-decision-kind">
                            {tr ? 'Karar Türü' : 'Decision'}
                          </label>
                          <select
                            id="staging-decision-kind"
                            data-testid="staging-decision-kind-select"
                            className="select"
                            value={decisionKindDraft}
                            onChange={(e) =>
                              setDecisionKindDraft(
                                e.target.value as StagedReconciliationDecisionKind,
                              )
                            }
                          >
                            {ALL_STAGED_DECISION_KINDS.map((k) => (
                              <option key={k} value={k}>
                                {getDecisionKindLabel(k, locale)}
                              </option>
                            ))}
                          </select>
                        </div>

                        {selectedEntry.result.canonicalMatches.length > 0 && (
                          <div className="field">
                            <label htmlFor="staging-decision-target">
                              {tr ? 'Hedef Kanonik Kavram' : 'Target Canonical Concept'}
                            </label>
                            <select
                              id="staging-decision-target"
                              data-testid="staging-decision-target-select"
                              className="select"
                              value={decisionTargetDraft}
                              onChange={(e) => setDecisionTargetDraft(e.target.value)}
                            >
                              <option value="">
                                {tr ? '— Hedef seçilmedi —' : '— No target selected —'}
                              </option>
                              {selectedEntry.result.canonicalMatches.map((m) => (
                                <option key={m.conceptId} value={m.conceptId}>
                                  {formatCanonicalSummaryLabel(m)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {decisionKindDraft === 'prepare-complementary-fields' && (
                          <div className="stack-sm">
                            <span className="small" style={{ fontWeight: 600 }}>
                              {tr
                                ? 'G05 için Hazırlanacak Tamamlayıcı Alanlar:'
                                : 'Complementary Fields to Stage for G05:'}
                            </span>
                            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
                              {COMPLEMENTARY_FIELD_OPTIONS.map((opt) => (
                                <label key={opt.kind} className="checkbox-row">
                                  <input
                                    type="checkbox"
                                    checked={decisionFieldsDraft.includes(opt.kind)}
                                    onChange={() => toggleDecisionComplementaryField(opt.kind)}
                                  />
                                  <span className="small">{tr ? opt.tr : opt.en}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="field">
                          <label htmlFor="staging-decision-note">
                            {tr ? 'İnceleyici Notu (İsteğe Bağlı)' : 'Reviewer Note (Optional)'}
                          </label>
                          <input
                            id="staging-decision-note"
                            data-testid="staging-decision-note-input"
                            type="text"
                            className="input"
                            value={decisionNoteDraft}
                            onChange={(e) => setDecisionNoteDraft(e.target.value)}
                            placeholder={
                              tr
                                ? 'Bilimsel gerekçe veya hatırlatma...'
                                : 'Scientific rationale or reminder...'
                            }
                          />
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          data-testid="staging-save-decision-btn"
                          disabled={disabled || !snapshot}
                          onClick={() => void handleSaveRowDecision()}
                        >
                          {tr
                            ? 'Hazırlık Kararını Kaydet (Sözlüğe Yazmaz)'
                            : 'Save Staged Decision (No Canonical Write)'}
                        </button>
                      </div>
                    </>
                  )}
                </aside>
              </div>
            </div>
          )}
        </>
      )}
    </section>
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
