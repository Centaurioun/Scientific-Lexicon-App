# Canonical Architecture, Persistence, Provenance, Backup & Recovery

**Specialist 4 Report** (`@canonical-res`)  
**Pinned Commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Owned Modules:** `src/domain/schema.ts`, `src/domain/schema-v1.ts`, `src/domain/repository.ts`, `src/domain/migration.ts`, `src/domain/backup.ts`, `src/domain/changes*.ts`, `src/domain/source-registry.ts`, `src/adapters/storage/dexie-library.ts`, `src/adapters/storage/v1-migration-storage.ts`, `src/adapters/storage/derived-semantic-index.ts`, `src/application/workspace-bundle.ts`, `src/components/ChangeApprovalDialog.tsx`

---

## 1. Executive Summary & Critical Path Verification

The canonical persistence and provenance architecture is built around a strict single-gateway write model (`LibraryRepository.apply`), deterministic canonical JSON serialization (`canonicalJson` + SHA-256 `digest`), generation/revision Compare-And-Swap (CAS) guards, and fail-closed schema validation.

### Traced Critical Paths
1. **Canonical Gateway & CAS (`src/domain/changes.ts:555-688`, `src/adapters/storage/dexie-library.ts:559-733`)**:
   - `DexieLibraryRepository.apply()` validates `proposal.payload` and `approval` via Zod (`parseChangePayload`, `parseApproval`), recomputes the SHA-256 digest, and verifies `recomputedDigest === proposal.digest === approval.digest` and `approval.batchId === validPayload.batchId`.
   - Inside a single Dexie `'rw'` transaction over `[...this.allTables]`, it reads the current snapshot (`readSnapshotInsideTransaction()`), evaluates `evaluateChangeOnSnapshot()`, and enforces:
     1. **Generation check first** (`payload.libraryGeneration !== currentSnapshot.libraryGeneration || approval.libraryGeneration !== currentSnapshot.libraryGeneration` → `stale`).
     2. **Same-generation batch idempotency** (`batchId` match with `replayable === true`, `originSchemaVersion === 2`, and matching `digest` → `replay`; otherwise `conflict`).
     3. **Base revision CAS** (`payload.baseLibraryRevision !== currentSnapshot.libraryRevision` → `stale`).
     4. **Safe integer overflow guard** (`Number.isSafeInteger(nextRevision)`).
     5. **Cross-batch `opId` uniqueness** against `currentSnapshot.audit`.
     6. **Duplicate & homonym policy verification** (`verifyBatchDuplicatePolicy`).
   - Up to `MAX_CHANGE_OPS_PER_BATCH = 250` operations (`src/domain/changes.ts:55`) execute atomically within the transaction. Creates use `db.<table>.add()` (fail-closed on duplicate IDs); core updates (`concepts`, `expressions`) use revision-checked `.where('id').equals(...).and(row => row.revision === prevRev).modify(...)`; `meta.libraryRevision` advances atomically with `.and(row => row.libraryRevision === snapshot.libraryRevision).modify(nextMeta)`.

2. **Backup & Restore (`src/domain/backup.ts:141-256`, `src/adapters/storage/dexie-library.ts:735-1098`)**:
   - `createBackup()` validates the snapshot against `CANONICAL_SCHEMA_VERSION` (`2`), deep-freezes canonical JSON, and embeds a SHA-256 `digest`.
   - `validateAnyBackup()` enforces `MAX_BACKUP_FILE_BYTES`, `MAX_BACKUP_JSON_DEPTH = 32`, `MAX_BACKUP_JSON_KEYS = 2_000_000`, rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`), and dispatches strictly to `validateBackupV1` or `validateBackupV2` with full digest recomputation.
   - `replaceLibrary` and `resetLibraryToEmpty` require `ReplaceLibraryApproval` with `currentLibraryGeneration`, `currentLibraryRevision`, `currentBackupDigest`, `acknowledgedCurrentBackupDownload: true`, and a typed confirmation phrase (`recoveryConfirmationPhrase`).

3. **v1 → v2 Migration (`src/domain/migration.ts`, `src/adapters/storage/v1-migration-storage.ts`, `src/adapters/storage/dexie-library.ts:456-535`)**:
   - `inspectStorageState()` detects legacy v1 (`LEGACY_NATIVE_VERSION = 10`) vs v2 (`CANONICAL_NATIVE_VERSION = 20`), computes `v1SerializedBytes` and `estimatedV2Bytes`, and gates migration behind explicit `MigrationConsent` (`expectedV1Digest`, `acknowledgedBackupDigest`, `consentedAt`).

4. **Derived Semantic Index Isolation (`src/adapters/storage/derived-semantic-index.ts`)**:
   - Stored in a separate Dexie database (`DEFAULT_DERIVED_SEMANTIC_DB_NAME`) with `DERIVED_SEMANTIC_SCHEMA_VERSION = 1`, `DERIVED_SEMANTIC_LOCK_NAME`, and strict `Float32Array` buffer validation (`decodeAndValidateFloat32VectorBuffer`, `validateUntrustedDerivedRow`), keeping derived/rebuildable vectors isolated from canonical truth.

5. **Workspace Bundle (`src/application/workspace-bundle.ts`)**:
   - Combines canonical backup and phrasebank workspace state under `WORKSPACE_BUNDLE_FORMAT = 'termforge-workspace-bundle'`, `MAX_WORKSPACE_BUNDLE_BYTES` (18 MiB), `MAX_WORKSPACE_BUNDLE_JSON_DEPTH = 28`, and `MAX_WORKSPACE_BUNDLE_JSON_NODES = 250_000`.

---

## 2. Findings

### Category A — Defects (`TF2-AG-F-4xx`)

- **TF2-AG-F-401: Unchecked `.put()` on Knowledge Tables Inside `apply()`**
  - **Evidence:** `src/adapters/storage/dexie-library.ts:670-673`
  - **Observation:** While `updatedConcepts` and `updatedExpressions` enforce row-level revision checks via `.where('id').equals(...).and((row) => row.revision === prevRev).modify(...)` (`lines 637-659`), `updatedEvidence`, `updatedRelations`, `updatedDomainProfiles`, and `updatedDecisions` use unconditional `await this.db.<table>.put(row)` (`lines 670-673`).
  - **Impact:** Although the surrounding Dexie `'rw'` transaction and `meta.libraryRevision` CAS protect against concurrent external writers, an internal logic bug or partial state mismatch in `evaluateChangeOnSnapshot` would silently overwrite/insert knowledge rows instead of failing closed like `concepts`/`expressions`.

- **TF2-AG-F-402: No Cross-Tab Commit Notification Channel**
  - **Evidence:** `src/adapters/storage/dexie-library.ts:363-367`, `725-727`
  - **Observation:** `notifyRevisionCommitted(revision, generation)` only invokes in-process `this.revisionListeners`. There is no `BroadcastChannel` or `storage` event listener to notify other open tabs when a commit, restore, or migration advances `libraryRevision` or `libraryGeneration`.
  - **Impact:** A second open tab remains on a stale UI snapshot until the user attempts a write (which fails with `stale` CAS) or manually reloads.

### Category B — Improvements (`TF2-AG-I-4xx`)

- **TF2-AG-I-401: O(N) Full-Snapshot Read & O(A) Audit Scan on Every `apply()`**
  - **Evidence:** `src/adapters/storage/dexie-library.ts:601`, `src/domain/changes.ts:623`
  - **Observation:** Every `apply()` call executes `readSnapshotInsideTransaction()`, loading all tables into memory, and `evaluateChangeOnSnapshot()` constructs `new Set(currentSnapshot.audit.map((a) => a.opId))` over the entire audit history.
  - **Recommendation:** For large libraries, replace full-table reads with targeted IndexedDB primary-key lookups for referenced IDs and index-backed `opId` / `batchId` existence checks, while keeping `evaluateChangeOnSnapshot` pure for in-memory/test usage.

- **TF2-AG-I-402: Consistent Row-Level Existence/Revision Guards for Knowledge Tables**
  - **Evidence:** `src/adapters/storage/dexie-library.ts:661-673`
  - **Recommendation:** Align `updatedEvidence`, `updatedRelations`, `updatedDomainProfiles`, and `updatedDecisions` with `updatedProvenance` / `updatedConcepts` by using `.where('id').equals(row.id).modify(row)` and asserting `modified === 1`.

### Category C — New Opportunities (`TF2-AG-N-4xx`)

- **TF2-AG-N-401: Cross-Tab `BroadcastChannel` Revision Sync**
  - **Evidence:** `src/adapters/storage/dexie-library.ts:240-241`, `363-367`
  - **Opportunity:** Broadcast `{ revision, generation }` over a `BroadcastChannel` keyed by `dbName` after `notifyRevisionCommitted` so peer tabs can proactively refresh read-only views or warn users before they compose a stale batch.

- **TF2-AG-N-402: Incremental / Chunked Backup Streaming for Large Libraries**
  - **Evidence:** `src/domain/backup.ts:207-221`, `233-256`
  - **Opportunity:** `serializeBackupFile` and `parseBackupFileText` materialize the entire JSON string in memory (`MAX_BACKUP_FILE_BYTES`). Supporting streaming JSON or compressed envelopes would raise practical headroom without increasing browser memory spikes.

### Rejected Options (`TF2-AG-R-4xx`)

- **TF2-AG-R-401: Bypassing `LibraryRepository.apply()` for Bulk Knowledge/UI Edits**
  - **Reason Rejected:** Direct table writes would bypass `libraryGeneration` / `baseLibraryRevision` CAS, `opId` uniqueness, `batches` idempotency, and `audit` provenance, violating the single canonical gateway invariant.

- **TF2-AG-R-402: Storing Derived Semantic Vectors Inside Canonical `LibrarySnapshot`**
  - **Reason Rejected:** Mixing rebuildable `Float32Array` embeddings (`src/adapters/storage/derived-semantic-index.ts`) into canonical `LibrarySnapshot` would bloat `backup.ts` digests, violate `MAX_BACKUP_FILE_BYTES`, and couple model/index version upgrades to canonical schema migrations.
