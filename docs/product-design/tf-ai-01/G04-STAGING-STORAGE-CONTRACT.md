# G04 Staging Storage Contract — `termforge-staging-v1`

Status: AUTHORIZED BOUNDED LOCAL STAGING ARCHITECTURE (G04 SYNTHETIC ENGINEERING QUALIFICATION).
Scope: TF-AI-01 G04 (Independent Staging Collections & Local Reconciliation inside Data Management).

## 1. Storage Isolation & Non-Authoritative Boundary

- **Independent Database**: Dedicated Dexie IndexedDB database named `termforge-staging-v1` (`STAGING_SCHEMA_VERSION = 1`), strictly separate from:
  - Canonical Lexicon database (`termforge-library-v1`, Canonical v2 schema untouched)
  - Phrasebank store (untouched)
  - Opt-in AI Review Inbox database (`termforge-review-inbox-v1`, untouched)
- **Not a Second Lexicon**: Staging Collections are a preparatory working area only. No staged row enters the canonical Lexicon automatically, appears in Global Lexicon Search, or enters the canonical semantic index.
- **No Raw File Retention by Default**: Only bounded structured mapped rows and source receipts (`sourceName`, `rawByteSha256`, `rawByteLength`, `delimiter`, `mappingDigest`, `unmappedColumns`, `formulaWarningCount`) are stored. Raw uploaded file text/bytes are never persisted in `termforge-staging-v1`.

## 2. Explicit Opt-In Retention Modes

1. **`ram-only` (Default)**: Zero durable bytes written to `termforge-staging-v1`. All collections, imported rows, edits, and reconciliation decisions live in session RAM only and clear on reload.
2. **`saved-local-collections` (Explicit Opt-In)**: Persists allowlisted structured collections and mapped rows locally in `termforge-staging-v1`. Explicitly saved collections remain until the user deletes them; no automatic destructive expiry or silent eviction is permitted.

## 3. Stable Identities & Immutability

- **Collection Identity**: `collectionId`, independent `collectionGeneration` (UUID), monotonic `collectionRevision`, and canonical SHA-256 `contentDigest`.
- **Source & Mapping Identity**: `sourceId`, `rawByteSha256`, `mappingDigest`, `intakeMode`, `approvedFixtureId`. Used for deterministic re-import detection (identical source + mapping, same source + changed mapping, changed source + same name).
- **Row Identity**: Deterministic `rowId` (`${sourceId}:r${rowNumber}`) with physical `rowNumber`, `startLine`, `endLine`, and optional `groupKey`.
- **Original vs. Working Values**: Every `StagedCollectionRow` stores immutable `originalValues` separately from editable `workingValues`. Editing working values or changing reconciliation decisions never mutates `originalValues`.

## 4. Engineering Bounds, Non-Truncation & Non-Eviction

| Bound | Limit | Enforcement |
|---|---|---|
| Maximum retained collections | `20` | Rejects additional durable saves with `QUOTA_EXCEEDED` (never silently evicts) |
| Maximum rows per collection | `2,000` (assembled from multiple individually permitted bounded inputs) | Rejects append/save exceeding 2,000 rows with `QUOTA_EXCEEDED` |
| Maximum aggregate retained rows across collections | `5,000` | Rejects durable save exceeding aggregate cap with `QUOTA_EXCEEDED` |
| Maximum aggregate serialized structured staging data | `16 MiB` (`16,777,216` bytes) | Rejects durable save exceeding aggregate byte budget with `QUOTA_EXCEEDED` |
| Parser per-file limits (preserved unchanged) | `1,000` rows, `2 MiB`, `200,000` UTF-16 code units, `32` columns, `8,192` chars/cell | Reuses `DELIMITED_INTAKE_LIMITS` and keeps `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false` |

- **Exact Scientific Values (No Silent Truncation)**: Any field value exceeding `8,192` characters or note exceeding `1,024` characters is rejected truthfully with `OVERSIZED_VALUE` rather than truncated.

## 5. Forbidden Fields, Validation, Corruption Recovery & Concurrency

- **Strictly Forbidden Keys (Rejected Recursively on Write & Read)**: Credentials/tokens (`apiKey`, `authorization`, `token`, `cookie`, `secret`, `password`), raw files (`rawFileText`, `rawBytes`, `rawText`), AI payloads (`prompt`, `rawResponse`, `rawResponseJson`), manuscripts (`manuscriptText`, `sourceText`), and embeddings (`embedding`, `vector`, `vectors`).
- **Corruption Recovery**: Every stored meta, collection, and row record is validated against strict allowlists on read. Corrupted or tampered records are quarantined/purged fail-closed and reported via `discardedCorruptedCount` without corrupting valid collections.
- **Multi-Tab Concurrency & Stale-Write Rejection**:
  - Store-level monotonic `storeEpoch` CAS + per-collection `expectedCollectionRevision` CAS reject stale writes with `EPOCH_CONFLICT` or `REVISION_CONFLICT`.
  - Origin-scoped `BroadcastChannel('termforge-staging-sync-v1')` synchronizes saves, renames, deletions, clears, restores, and persistence mode transitions across open tabs without resurrecting deleted collections.
  - Zero cross-origin synchronization.

## 6. Independent Export & Validated Recovery

- Staging export (`termforge-staging-export-v1`) is strictly separate from canonical Lexicon backup/restore.
- Exports include a canonical SHA-256 `digest` over the structured staging payload and are validated fail-closed on recovery (format version, SHA-256 digest match, forbidden-key scan, exact non-truncating field limits, and engineering quotas) before importing into RAM or `termforge-staging-v1`.
- This contract authorizes bounded synthetic engineering qualification only; it does not authorize arbitrary real-data admission or alter G1/G4/G5/G6 release gates.
