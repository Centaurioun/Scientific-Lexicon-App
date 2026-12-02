# TermForge Canonical v2 Data, Migration & Lifecycle Contract

- **Document Role:** Authoritative Implementation Contract for Evolution Block 02 (`B2-01` – `B2-10`)
- **Date:** `2026-12-01`
- **Authorization:** Owner-authorized TermForge 2.0 Evolution Block 02 (`docs/handoffs/EVOLUTION-BLOCK02-START.md`, `docs/superpowers/specs/2026-12-01-termforge-evolution-block02-design.md`, `docs/superpowers/plans/2026-12-01-termforge-evolution-block02.md`)
- **Supersedes:** Block 01 v1-only restriction strictly for authorized Block 02 data lifecycle. Legacy v1 readers, digests, fixtures, and historical tests remain exact and preserved.
- **Governance Gates:** `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED` · `DOCX EXCLUDED`

---

## 1. Version Discrimination & Identity Semantics

### 1.1 Strict Schema Versions (No Optional-v1 Workaround)
- **Legacy v1 (`schemaVersion: 1`)**: Frozen in `src/domain/schema-v1.ts`. Strict read-only parser, exact canonical JSON SHA-256 digest algorithm, and legacy v1 evaluator retained for historical contract tests, v1 backup validation, and pre-migration inspection. Active v2 application **never** executes unbound v1 write payloads.
- **Active Canonical v2 (`schemaVersion: 2`)**: Defined in `src/domain/schema.ts`. All v2 fields are strict, explicitly typed, and non-optional (explicit empty arrays, `''`, or `null` where absent). Migration from v1 **never invents** definitions, domains, morphological classes, or evidence facts.

### 1.2 Generation + Monotonic Revision Identity
Every v2 `LibrarySnapshot` carries:
- `schemaVersion: 2`
- `libraryGeneration: OpaqueId` (UUID allocated on fresh DB init, v1->v2 migration, and every restore/replace/reset; deterministic sentinel `00000000-0000-4000-8000-000000000000` only for pure in-memory `createEmptySnapshot()` when no explicit generation argument is passed).
- `libraryRevision: Revision` (nonnegative safe integer, monotonically advancing on every commit, migration, restore/replace, or reset; fails closed if `libraryRevision + 1 > Number.MAX_SAFE_INTEGER`).

### 1.3 Write Validation Order (Fail-Closed)
Every v2 `ChangePayload` (`schemaVersion: 2`, `libraryGeneration`, `batchId`, `baseLibraryRevision`, `ops` `[1..250]`) is checked inside a single atomic Dexie `rw` transaction in exact order:
1. **Payload & Approval Integrity:** Canonical JSON safety, Zod strict schema, SHA-256 `proposal.digest === digest(payload) === approval.digest`, `approval.batchId === payload.batchId`, `approval.libraryGeneration === payload.libraryGeneration`.
2. **Generation Check (Precedes Replay & Revision):** If `payload.libraryGeneration !== currentSnapshot.libraryGeneration`, reject with `status: 'stale'` even if `baseLibraryRevision === currentSnapshot.libraryRevision` or `batchId` matches a historical batch.
3. **Batch Replay / Collision Check:** Within the **current** `libraryGeneration` only, if `batchId` already exists in `snapshot.batches`:
   - If `batch.replayable === true && batch.generation === currentSnapshot.libraryGeneration && batch.digest === approval.digest`, return `{ status: 'replay', revision: batch.appliedRevision }`.
   - Otherwise return `{ status: 'conflict' }` (prevents cross-generation or migrated v1 / restored-backup batch replay!).
4. **Base Revision CAS:** `payload.baseLibraryRevision === currentSnapshot.libraryRevision`, else `status: 'stale'`.
5. **Cross-Batch `opId` Uniqueness & Record-Level CAS:** Every op checks target/source `expectedRevision` and protection invariants; any failure aborts the entire batch with zero partial writes.

---

## 2. Canonical v2 Entity Schemas

| Collection | Key Fields & Strict v2 Additions | Invariants |
|---|---|---|
| **`concepts`** | `id`, `revision`, `createdAt`, `updatedAt`, `lifecycleStatus` (`'active' \| 'archived' \| 'merged'`), `mergedIntoConceptId` (`OpaqueId \| null`), `labels` (`ConceptLabel[]`, max 20), `subjectFields` (`string[]`, max 16), `definitions` (`ConceptDefinition[]`, max 20, each `{ id, language, text, evidenceIds }`), `notes` (`string`, max 4096), `domainProfileIds` (`OpaqueId[]`, max 16) | Active concept MUST have `>= 1` active expression; `mergedIntoConceptId` required iff `lifecycleStatus === 'merged'`, must point to distinct concept with zero redirect cycles; archived/merged concepts may have 0 active expressions; no active expression allowed under an archived/merged concept. |
| **`expressions`** | `id`, `conceptId`, `revision`, `text`, `language`, `role` (unchanged 9 roles), `lifecycleStatus` (`'active' \| 'deprecated' \| 'archived'`), `lexicalMetadata` (`{ classKind, allowlistedAlternates, blockedForms, note, policyRevision }`), `createdAt`, `updatedAt` | Exact `text` and `language` preserved unchanged. `lexicalMetadata.classKind` defaults to `'unknown'` (conservative abstention). `policyRevision` increments on every reviewed lexical metadata change and invalidates cached QA/TR policy outputs. |
| **`assertions`** | `id`, `expressionId`, `field: 'text'`, `value`, `recordRevision`, `kind: 'user-confirmed'`, `actor: 'local-user'`, `assertedAt`, `status` (`'active' \| 'revoked'`), `revokedAt` (`UtcIso \| null`), `revocationReason` (`string \| null`) | Active protection (`isExpressionProtected`) requires `status === 'active' && value === expr.text`. Revocation preserves the historical assertion record (`status = 'revoked'`, reason, timestamp) rather than deleting it. Assertions are never transferred to a different surface text. |
| **`provenance`** | `id`, `expressionId`, `kind` (`'manual' \| 'reviewed-candidate' \| 'staged-import' \| 'reviewed-enrichment' \| 'legacy-unknown'`), `createdAt`, `source` (`ProvenanceSource \| null`), `externalRef` (`StructuredProvenanceRef \| null`) | Preserves exact `source` pointers (`{ documentId, runId, start, end }`) for retained documents; `externalRef` captures bounded WP03 (`importFormat`, `fileDigest`, `rowIndex`, `mappingDigest`, `sourceLabel`) or WP04 (`packetId`, `taskId`, `slotId`, `responseDigest`, `suggestionId`) metadata without raw source text or prompts. |
| **`evidence`** | `id`, `targetKind` (`'concept-metadata' \| 'expression' \| 'translation-pair' \| 'morphology' \| 'relation' \| 'domain-profile'`), `targetId`, `evidenceType` (`'observed-source' \| 'user-review' \| 'staged-import' \| 'reviewed-enrichment' \| 'external-citation-metadata' \| 'expert-review-designation' \| 'legacy-unknown'`), `claimSummary`, `sourceLabel`, `sourceDigest` (`Sha256 \| null`), `referenceKey` (`string \| null`), `policyVersion` (`string \| null`), `rightsStatus` (`'project-synthetic' \| 'user-authored' \| 'external-metadata-only' \| 'unknown'`), `status` (`'active' \| 'revoked' \| 'superseded'`), `supersededById` (`OpaqueId \| null`), `createdAt`, `updatedAt` | Typed claim-target evidence ledger; distinguishes unverified proposals, observed source spans, user reviews, external metadata, and expert designations. Never stores raw unretained document text. Revoking/superseding preserves immutable history. |
| **`relations`** | `id`, `kind` (`'broader' \| 'related'`), `fromConceptId`, `toConceptId`, `evidenceIds`, `status` (`'active' \| 'archived'`), `createdAt`, `updatedAt` | No self-loops (`from !== to`), no duplicate active `(kind, from, to)` edges, strict acyclicity enforced across all active `'broader'` edges. Zero automatic transitive inference. |
| **`domainProfiles`** | `id`, `revision`, `name`, `description`, `domainTags`, `linkedEditorialProfileId` (`OpaqueId \| null`), `linkedEditorialWorkspaceGeneration` (`OpaqueId \| null`), `status` (`'active' \| 'archived'`), `evidenceIds`, `createdAt`, `updatedAt` | User-authored / synthetic domain scopes for curated terminology organization and Block 03 profile binding; zero claim of official journal authority. |
| **`decisions`** | `id`, `revision`, `observedSurface`, `normalizedKey`, `domainScope`, `language`, `conceptId` (`OpaqueId \| null`), `action` (`'accept' \| 'reject' \| 'skip' \| 'defer'`), `reason`, `policyVersion`, `status` (`'active' \| 'revoked' \| 'archived'`), `createdAt`, `updatedAt` | Opt-in bounded advisory Decision Memory; zero raw unretained document text or source excerpts; never auto-rejects or auto-commits in future runs. |
| **`documents` & `runs`** | Unchanged exact v1 `RetainedDocument` & `RetainedRun` records | Exact UTF-16 slice validation preserved. Deleting a retained document removes raw text and runs and clears `provenance.source = null` (retaining non-text metadata). |
| **`batches` & `audit`** | `AppliedBatch` adds `generation`, `originSchemaVersion` (`1 \| 2`), `replayable` (`boolean`); `AuditEntry` expands `kind` to all 18 v2 `ChangeOpKind` values | Migrated v1 batches and restored-backup batches are marked `replayable: false` and preserve original historical digests and revisions. |
| **`recoveryHistory`** | `eventId`, `kind` (`'migrated-v1' \| 'restored-empty' \| 'replaced-nonempty' \| 'reset-empty'`), `occurredAt`, `fromGeneration`, `toGeneration`, `fromRevision`, `toRevision`, `sourceBackupDigest`, `sourceSchemaVersion`, `priorBackupDigest` | Append-only migration & recovery provenance without raw text. |

---

## 3. Authorized v2 Mutation Operations (All Through Single Gateway)

1. `createConcept` (existing, strict v2 defaults)
2. `addExpression` (existing, requires target concept `lifecycleStatus === 'active'`)
3. `editExpression` (existing, preserves active text/language protection)
4. `assertExpression` (existing, creates active `user-confirmed` assertion)
5. `retainDocument` (existing, explicit consent)
6. `deleteRetainedDocument` (existing, clears raw text/runs & `provenance.source`)
7. `updateConceptMetadata` (CAS on `concept.revision`; updates `labels`, `subjectFields`, `definitions`, `notes`, `domainProfileIds`)
8. `updateExpressionLexicalMetadata` (CAS on `expression.revision`; validates class against expression language/text; increments `lexicalMetadata.policyRevision`)
9. `setExpressionLifecycle` (CAS on `expression.revision` + `concept.revision`; transitions `'active' | 'deprecated' | 'archived'`; requires `acknowledgeProtectedImpact: true` if archiving a protected expression; refuses archiving/deprecating the last active expression of an active concept)
10. `setConceptLifecycle` (CAS on `concept.revision`; `'active' | 'archived'`; archiving archives child expressions and requires `acknowledgeProtectedImpact: true` if any active protected expression is affected; unarchiving requires `>= 1` expression and reactivates at least one designated expression or refuses if none)
11. `moveExpression` (CAS on `expression`, `fromConcept`, `toConcept`; refuses leaving an active `fromConcept` with 0 active expressions; requires `toConcept.lifecycleStatus === 'active'`; requires `acknowledgeProtectedImpact: true` if expression is protected; assertion stays attached to same expression ID/text)
12. `mergeConcepts` (CAS on `sourceConcept` and `targetConcept`; `source !== target`; `target` must be `'active'`; moves source expressions to target with explicit `duplicateStrategy: 'keep-distinct' | 'archive-exact-duplicates'`; preserves homonyms; sets `source.lifecycleStatus = 'merged'`, `source.mergedIntoConceptId = target.id`; verifies zero cycles; requires `acknowledgeProtectedImpact: true` if source has active protected expressions)
13. `revokeAssertion` (CAS on `expression.revision`; marks active assertion `status = 'revoked'` with non-blank `reason` and `revokedAt`; never erases record)
14. `deleteUnreferencedRecord` (physical delete ONLY when record is unprotected, unreferenced by active runs/provenance/relations/assertions, not the last active expression of an active concept, AND `verifiedBackupDigest` matches a valid backup digest; otherwise fails closed requiring logical archive)
15. `upsertRelation` / `setRelationStatus` (exact-record CAS; prevents ID repurposing, self-loops, duplicates, and active `'broader'` cycles)
16. `upsertDomainProfile` / `setDomainProfileStatus`
17. `recordEvidence` / `setEvidenceStatus` (`'revoked' | 'superseded'`)
18. `recordCurationDecision` / `setDecisionStatus` (`'revoked' | 'archived'`)

**Non-revisioned record CAS (TF-B02-ADR-007):** `upsertRelation` carries `expectedRecord: ConceptRelation | null` (`null` means create only if absent); `setRelationStatus` and `setEvidenceStatus` carry the complete reviewed `expectedRecord`. The synchronous evaluator compares it with the current transactional record using `canonicalJson`. `recordEvidence` creates only against an absent ID. These preconditions supplement the existing generation, batch, and base-library-revision checks. Existing v2 record shapes, stored backups, digests, and IndexedDB version remain unchanged; older unexecuted proposals missing these preconditions fail closed.

**Active morphology policy (`tr-morph-v3`):** Possessive-compound pronominal-n recognition and stripped plural-stem generation require explicit reviewed `tr-possessive-3sg-compound` metadata. Unknown and migrated expressions remain unclassified. Historical `tr-morph-v1` and `tr-morph-v2` remain explicitly selectable. Blocked forms suppress advisory hypotheses; allowlisted alternates are used only for the matching reviewed lexical class. The frozen B1 corpus and labels remain unchanged.

The test-only overlay `b2-03-synthetic-tr-compound-overlay-v1` assigns the compound class to `e-compound`; its SHA-256 digest is `64208087c0fc209bee4427c519f1be5864c48bf5f00f8dc70f1acc78d714bc8d`. It affects only a synthetic test fixture and is not a migrated-library default or independent holdout evidence.

The frozen-text comparison uses `b2-03-block01-compound-overlay-v1` (SHA-256 `cd3e5d3d6e1947f074da8ddf2630538d43163c7949e6a0e712b876f4cc3d06e7`) with explicit class assignments for known compound expression IDs. Text, language, concept IDs, spans, and expected labels are unchanged. Under active v3, unclassified DEV recognized 4/6 expected forms, had 0 false positives, and abstained on 2; the overlay recognized 6/6, had 0 false positives, and abstained on 0. Unclassified EVAL recognized 1/5, had 0 false positives, and abstained on 4; the overlay recognized 5/5, had 0 false positives, and abstained on 0. This is a synthetic conditional comparison, not independent holdout performance.

Evidence status changes are one-way from active to revoked or superseded. Supersession requires a distinct active evidence record for the same target claim; historical evidence is retained. Relation IDs preserve their semantic endpoints and creation timestamp; changing a relationship requires archiving the old record and creating another.

---

## 4. Physical Same-DB Migration Procedure (`termforge-library-v1`, IDB Version `1 -> 2`)

- **Database Name Preserved:** `termforge-library-v1` (same origin, same DB name; zero `deleteDatabase` fallback).
- **Pre-Open Inspection (`inspectStorageState`):**
  1. Inspects existing IndexedDB version without triggering an automatic version upgrade.
  2. **Fresh DB (absent or empty v1 with 0 records & 0 meta):** Opens directly at Dexie `version(2)` and initializes `meta` with `schemaVersion: 2`, fresh `libraryGeneration` UUID, `libraryRevision: 0`.
  3. **Populated v1 DB (`version === 1` with existing data):** Does **NOT** auto-upgrade on route mount. Opens v1 read-only, validates full v1 snapshot via `parseLibrarySnapshotV1`, computes exact v1 `BackupEnvelopeV1` + SHA-256 digest, verifies serialized v1 backup `<= 16 MiB` and projected v2 backup `<= 16 MiB`, and presents explicit migration preview + backup download + user consent gate.
  4. **Explicit Atomic Migration (`migrateV1ToV2`):** Opens Dexie `version(2)` with `.upgrade(tx => ...)` inside the atomic IndexedDB `versionchange` transaction:
     - Re-reads all v1 tables inside `tx` and re-verifies `digest(v1Snapshot) === expectedV1Digest` (fails closed & aborts `versionchange` if concurrent v1 writes occurred!).
     - Transforms v1 snapshot via `migrateLibrarySnapshotV1ToV2` (exact IDs, Unicode, spans, assertions, runs, batches marked `originSchemaVersion: 1, replayable: false`, audit entries preserved verbatim; `libraryRevision = v1.libraryRevision + 1`; appends `migrated-v1` `RecoveryEvent`).
     - Writes all migrated records + new stores (`evidence`, `relations`, `domainProfiles`, `decisions`, `recoveryHistory`, `phraseWorkspaces`) + updated `meta`.
     - If `onblocked`, fault, quota error, or integrity mismatch occurs, aborts atomically leaving v1 DB intact at version 1.
  5. **Higher Version (`version > 2`):** Fails closed with read-only unsupported-future-version notice.

---

## 5. Separate Durable Phrasebank & Editorial Workspace (`B2-06`)

- Persisted in a **dedicated IndexedDB table (`phraseWorkspaces`)** in Dexie v2, strictly separate from canonical `LibrarySnapshot` and canonical backups.
- Session-only by default; an explicit consent checkbox and save action create the independent local record. Reload does not auto-open it.
- Strict `phraseWorkspaces` record identity is `(workspaceId, workspaceGeneration, workspaceRevision, snapshotDigest)`. `DexieLibraryRepository` validates the record and snapshot digest and performs generation/revision/digest compare-and-swap for each reviewed mutation. The snapshot's own revision must match the wrapper revision.
- Preflights serialized portable v1 JSON envelope against exact caps (`2_097_152` bytes / `200_000` UTF-16 chars including `appliedBatchIds`) before committing any durable mutation; fails closed rather than persisting unsaveable state.
- Canonical library restore/replace NEVER overwrites `phraseWorkspaces`. `relatedCanonicalConceptIds` are opaque IDs, never auto-linked to the active canonical generation, and shown as unresolved in the Phrasebank UI.
- A reviewed custom saved editorial profile is loaded explicitly by Writing QA and consumed as policy input; loading is read-only and does not turn session-only Phrasebank material into implicit persistence.

---

## 6. Backup & Recovery Matrix (`B2-07`)

| Backup Format | Validation & Digest | Restore Target Rules |
|---|---|---|
| `termforge-backup` v1 (`version: 1`) | Strict `validateBackupV1` (exact historical canonical JSON SHA-256 digest over v1 snapshot) | Validated in memory, previewed with migration mapping (`migrateLibrarySnapshotV1ToV2`), restorable into empty v2 or via guarded non-empty replacement. |
| `termforge-backup` v2 (`version: 2`) | Strict `validateBackupV2` (canonical JSON SHA-256 digest over full v2 snapshot; bounded depth `<= 32`, `<= 16 MiB`, fatal UTF-8, prototype-pollution rejection) | Restorable into empty v2 (allocating fresh local `libraryGeneration` + explicit `restored-empty` recovery event; preserves imported records/history verbatim excluding local recovery metadata) OR guarded non-empty replacement. |
| Non-Empty Replacement / Empty Reset | Requires: (1) fresh verified backup of exact current `(libraryGeneration, libraryRevision, currentDigest)` offered for download, (2) explicit user acknowledgment + typed confirmation with exact counts, (3) one atomic Dexie `rw` transaction re-checking live generation/revision/digest before replacing only canonical tables, allocating a new generation, setting revision to `max(currentRev, incomingRev) + 1`, marking imported batches `replayable: false`, and appending `RecoveryEvent`. | Aborts atomically on fault/stale/conflict/overflow with zero data loss; never calls `deleteDatabase`; leaves `phraseWorkspaces` untouched. |

The backup selection UI binds filename, validated backup, digest and preview to one selection generation. Selecting or clearing a file invalidates earlier candidate and approval state; delayed success or failure from an older read cannot replace the active candidate. Cancel and unmount also invalidate pending work. The repository validates the target digest again before applying recovery. Offering a browser download is not proof that the operating system saved it.

---

## 7. Integration Producer & Subscriber Map (`B2-01` Inventory)

All active producers/caches updated to propagate `(libraryGeneration, libraryRevision)`:
- **Core Domain & Gateway:** `src/domain/schema-v1.ts`, `src/domain/schema.ts`, `src/domain/migration.ts`, `src/domain/changes.ts`, `src/domain/backup.ts`, `src/domain/repository.ts`, `src/application/library.ts`, `src/adapters/storage/dexie-library.ts`
- **Extraction & Cart:** `src/application/curation-cart.ts`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/session-run-store.ts`, `src/features/extraction/concurrency-controller.ts`
- **Library & Metadata:** `src/features/library/LibraryWorkspace.tsx`, `src/features/library/ExpressionList.tsx`, `src/features/library/library-guards.ts`
- **Data Operations & Exchange:** `src/application/import-planner.ts`, `src/application/exchange.ts`, `src/features/exchange/BackupPanel.tsx`, `src/features/exchange/ExportWorkspace.tsx`, `src/features/exchange/DataOperationsPanel.tsx`, `src/features/exchange/data-operations-controller.ts`
- **Enrichment:** `src/application/enrichment-tasks.ts`, `src/application/enrichment-planner.ts`, `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/enrichment/enrichment-controller.ts`
- **Phrasebank & Writing QA & Turkish:** `src/application/phrasebank-session.ts`, `src/domain/phrasebank-persistence.ts`, `src/adapters/storage/dexie-library.ts`, `src/features/phrasebank/phrasebank-controller.ts`, `src/features/phrasebank/PhrasebankWorkspace.tsx`, `src/application/turkish-morphology.ts`, `src/application/english-advisory-morphology.ts`, `src/features/writing-qa/writing-qa-controller.ts`, `src/features/writing-qa/WritingQaWorkspace.tsx`, `src/features/turkish/turkish-controller.ts`, `src/features/turkish/TurkishWorkspace.tsx`
- **Header & Approval Dialog:** `src/components/AppHeader.tsx` (preserves 4-link contract!), `src/components/ChangeApprovalDialog.tsx`

Active Turkish result state is invalidated when canonical generation, revision or expression count changes. Historical `tr-morph-v1`/`v2` policies remain explicit reproduction paths and are not active workspace fallbacks; `tr-morph-v3` is the metadata-aware production default.
