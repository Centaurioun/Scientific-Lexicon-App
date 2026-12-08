# Annex 03 — Staging Collections, Import, Reconciliation & Canonical Promotion

**Specialist:** Specialist 3 (Staging Collections, Import, Reconciliation & Canonical Promotion)  
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity`  
**Pinned Baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Date:** 2026-12-08  
**Boundary:** Read-only static inspection; zero modifications to application code, tests, or configs.

---

## 1. Scope, Coverage & Verification Limitations

### Owned Modules Inspected
- `src/app/exchange/page.tsx` (mounts `ExportWorkspace`)
- `src/features/exchange/ExportWorkspace.tsx` (mounts `StagingCollectionsWorkspace`)
- `src/features/exchange/StagingCollectionsWorkspace.tsx` (3,668 lines)
- `src/features/exchange/StagingPromotionAndAiPanel.tsx` (checked row selection & promotion integration)
- `src/adapters/storage/staging-collections-store.ts` (2,833 lines)
- `src/application/staging-reconciliation.ts` (1,552 lines)
- `src/application/staging-ai-review.ts` (checked exported pipeline)
- `src/application/staging-promotion.ts` (checked exported pipeline)
- `src/domain/staging-collections.ts` (constants & schema versions)
- `src/domain/general-delimited-intake.ts` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`)

### Verification Limitation (`COVERAGE-GAP / NOT-RUN`)
- `node_modules` is not installed in the research workspace (`npx vitest run` prompted to install `vitest@5.1.2` and was cancelled to preserve read-only/no-install boundaries). Therefore, unit tests (`tests/unit/staging-mapping.test.ts`, `tests/unit/staging-review.test.ts`, `tests/unit/tf-ai-01-g04-staging-collections-reconciliation.test.ts`, `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts`) were **not executed** in this session.

---

## 2. Evaluation of Owner-Supplied Studio Suggestions (Section 6)

### SUG-01: `StagingCollectionsWorkspace.tsx`
- **Status:** `EXISTING` (with `IMPROVEMENT` opportunities)
- **Evidence (`CONFIRMED-SOURCE`):**
  - `src/features/exchange/StagingCollectionsWorkspace.tsx` (3,668 lines) already exists and is mounted in `src/features/exchange/ExportWorkspace.tsx` (lines 22, 270).
  - It already implements collection creation, renaming, deletion, persistence mode toggling (`ram-only` default vs `saved-local-collections`), `BroadcastChannel` multi-tab sync (`store.subscribe(...)`, lines 306–315), concurrency-guarded `persistCollectionIfSaved` (lines 318–380), synthetic fixture & bounded general CSV/TSV intake, column mapping, 2,000-row reconciliation, pagination (`ROWS_PER_PAGE = 50`), row editing/reset, export/recovery bundles, and `StagingPromotionAndAiPanel` integration.
- **Missing Capability:** No missing base capability. Structural cohesion and cross-page bulk selection can be improved (see `TF2-AG-I-301`, `TF2-AG-I-302`).
- **Risk of Recreating:** **High.** Recreating a "base" `StagingCollectionsWorkspace.tsx` would overwrite or conflict with 3,668 lines of concurrency-guarded persistence, epoch/revision conflict handling, i18n, and G04/G05 promotion wiring.
- **Recommended Action:** **Reject** the suggestion as redundant; **preserve** the existing component and schedule targeted responsibility decomposition (`TF2-AG-I-301`).

### SUG-02: `staging-collections-store.ts`
- **Status:** `EXISTING`
- **Evidence (`CONFIRMED-SOURCE`):**
  - `src/adapters/storage/staging-collections-store.ts` (2,833 lines) already exists.
  - `STAGING_DB_NAME = 'termforge-staging-v1'` and `STAGING_SCHEMA_VERSION = 1` are defined in `src/domain/staging-collections.ts` (lines 39–41).
  - `TermForgeStagingDexie extends Dexie` (lines 1542–1555) defines `meta`, `collections`, and `rows` tables.
  - `defaultMeta()` (lines 1557–1565) sets `persistenceMode: 'ram-only'`.
  - `DexieStagingCollectionsStore.readAll()` (lines 1631–1655) returns `ram-only` with empty collections and zero IndexedDB writes when `metaRow` is absent or `persistenceMode === 'ram-only'`.
  - `saveCollection()` (lines 1997–2065+) enforces `verifyCollectionIntegrityAsync`, `saved-local-collections` opt-in check, `expectedStoreEpoch` CAS, `create-only` vs `update-existing` revision checks, and recursive `FORBIDDEN_STAGING_KEYS` allowlist validation.
  - `InMemoryStagingCollectionsStore` (lines 2440+) provides an isolated in-memory implementation of `StagingCollectionsStorePort`.
- **Missing Capability:** None for the stated contract.
- **Risk of Recreating:** **Critical.** Recreating `staging-collections-store.ts` would risk breaking strict allowlist validation, CAS epoch/revision guards, `BroadcastChannel` sync, and RAM-only default guarantees.
- **Recommended Action:** **Reject** the suggestion as redundant; **preserve** the existing adapter.

---

## 3. Category A — Defects (`TF2-AG-F-3xx`)

### `TF2-AG-F-301`: Turkish `İ`/`I`/`ı`/`i` case-folding mismatch in staging reconciliation
- **Category:** Defect (Scientific Language / Correctness)
- **Severity:** Medium (false negatives in advisory matching, subject-field matching, and definition matching for Turkish terminology)
- **Evidence:** `CONFIRMED-SOURCE` (Confidence: High)
- **Source:** `src/application/staging-reconciliation.ts`
  - `makeCaseInsensitiveAdvisoryKey` (lines 184–186): `text.trim().replace(/\s+/g, ' ').toLowerCase()`
  - `normalizeComparableSubject` (lines 188–190): `text.trim().replace(/\s+/g, ' ').toLowerCase()`
  - Definition comparison (line 526): `d.trim().toLowerCase() === defStaged.toLowerCase()`
  - `normalizedSurface` (line 1366): `displaySurface.trim().toLowerCase()`
- **Expected vs Actual:** In JavaScript, `'İ'.toLowerCase()` produces `'i\u0307'` (with combining dot above) and `'I'.toLowerCase()` produces `'i'` rather than `'ı'`. Consequently, Turkish terms such as `"İnflamasyon"` vs `"inflamasyon"` or `"Işık"` vs `"ışık"` fail to match canonical keys or subject fields when locale-independent `.toLowerCase()` is used.
- **Proposed Remedy:** Use Unicode NFC normalization combined with Turkish-aware case folding (`toLocaleLowerCase('tr')` when language is `'tr'`, or explicit `İ`→`i` / `I`→`ı` handling) in `makeCaseInsensitiveAdvisoryKey`, `normalizeComparableSubject`, and definition/surface comparisons.
- **Future Acceptance Test:** Unit test reconciling `"İnflamasyon"` against canonical `"inflamasyon"` and `"Işık"` against `"ışık"` in `staging-reconciliation.ts` verifying exact advisory/subject match.

---

## 4. Category B — Improvements (`TF2-AG-I-3xx`)

### `TF2-AG-I-301`: Decompose `StagingCollectionsWorkspace.tsx` by responsibility
- **Problem:** `src/features/exchange/StagingCollectionsWorkspace.tsx` is 3,668 lines long and mixes collection lifecycle/persistence, intake & column mapping, 2,000-row reconciliation filtering/pagination, row-level editing, export/recovery, and promotion panel hosting.
- **Proposed Experience / Architecture:** Extract cohesive sub-components/hooks (e.g., `useStagingCollectionsStore`, `StagingIntakeMappingPanel`, `StagingReconciliationTable`, `StagingCollectionHeader`) while keeping `StagingCollectionsStorePort` and domain contracts unchanged.
- **Effort / Risk:** Medium effort, low-to-medium risk (UI-only refactor, preserves all domain/adapter invariants).

### `TF2-AG-I-302`: Cross-page / filtered bulk selection for large staging workloads
- **Problem:** `StagingCollectionsWorkspace.tsx` paginates at `ROWS_PER_PAGE = 50` (line 94), while `StagingPromotionAndAiPanel.tsx` (line 296) operates on `checkedRowIds`. For 2,000-row collections (40 pages), curators cannot easily select all rows matching a reconciliation filter across pages.
- **Proposed Experience:** Add a "Select all N matching rows across pages" action alongside page-level selection, with explicit count badge and clear-selection control.

### `TF2-AG-I-303`: Context-aware capability inventory to prevent redundant suggestions
- **Problem:** Studio generated SUG-01 and SUG-02 for modules that already exist in full.
- **Proposed Experience:** Maintain a lightweight, machine-readable capability index (or `.trail/`-backed inventory) surfaced to external suggestion generators so existing workspaces and stores are not re-proposed.

---

## 5. Category C — New Opportunities (`TF2-AG-N-3xx`)

### `TF2-AG-N-301`: Incremental / delta-aware staging reconciliation
- **Opportunity:** Reconciling 2,000+ rows on every collection edit or canonical snapshot update can be expensive. Caching per-row reconciliation digests and only re-reconciling rows whose `workingDigest` or relevant canonical concept changed would improve responsiveness for large-scale curation.

### `TF2-AG-N-302`: Pre-flight bilingual & abbreviation-collision summary
- **Opportunity:** Before sending staged rows to AI review or promotion, surface a deterministic pre-flight summary of abbreviation collisions (e.g., `CAL` = clinical attachment loss vs clinical attachment level) and EN/TR casing/diacritic mismatches.

---

## 6. Rejected / Deferred Options (`TF2-AG-R-3xx`)

- **`TF2-AG-R-301` — Recreate `StagingCollectionsWorkspace.tsx` or `staging-collections-store.ts` (SUG-01 / SUG-02):** **Rejected.** Both already exist with comprehensive validation, CAS concurrency, and RAM-only default behavior.
- **`TF2-AG-R-302` — Enable `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = true` in default UI:** **Deferred / Intentional Restriction (`INTENTIONAL-RESTRICTION`).** `src/domain/general-delimited-intake.ts` (lines 19–31) intentionally keeps general untrusted CSV intake fail-closed behind the SHA-256 synthetic fixture allowlist until Gate G4 and S3 qualification are completed.
