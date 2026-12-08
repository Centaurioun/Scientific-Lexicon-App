# G02 Persistence & Decision Memory Contract Design

Status: BOUNDED DESIGN PROPOSAL & OPT-IN IMPLEMENTATION (DEFAULT RAM-ONLY).
Scope: TF-AI-01 G02 (Saved Lexicon AI Review, Shared AI Review Inbox, Next-Day Continuity, Advisory Decision Memory).

## 1. Bounded Persistence Alternatives Evaluated

| Alternative | Mechanism | Pros | Cons / Risks | Verdict |
|---|---|---|---|---|
| **A. Session-only + JSON Export/Receipt** | Keep all review state in React/session RAM; allow manual JSON receipt export. | Zero browser-disk footprint, zero schema migration risk, trivial privacy boundary. | Reloading the page or returning next day loses coverage history and pending proposals; user cannot exclude yesterday's 300 reviewed concepts from today's 200 without re-uploading a manual receipt file. | **Default mode (`ram-only`)** until user explicitly opts in. |
| **B. Separate Opt-In Minimal Local Review Store** | Dedicated Dexie IndexedDB database (`termforge-review-inbox-v1`) strictly separate from canonical `termforge-library-v1`, with explicit opt-in modes (`ram-only` default, `receipts-only`, `receipts-and-pending-proposals`). | Preserves canonical v2 schema untouched; supports exact next-day exclusion (`receipts-only`) and full next-day human decision continuation (`receipts-and-pending-proposals`); independent clear/expiry/quota/generation invalidation; zero silent migration. | Requires explicit origin/multi-tab CAS epoch, truthful `"Result not retained"` UI when in `receipts-only`, and crash-safe canonical batch reconciliation. | **RECOMMENDED** |
| **C. Canonical v2 Library Extension** | Add AI review receipts and pending unapproved proposals directly to `termforge-library-v1` canonical tables. | Single backup file. | Violates canonical v2 contract; pollutes authoritative scientific lexicon with unapproved AI output; breaks frozen reader compatibility and backup/restore boundaries. | **REJECTED** |

## 2. Recommended Contract: `termforge-review-inbox-v1` (Opt-In, Default Off)

### 2.1 Explicit User Retention Modes
1. **`ram-only` (Default)**: Zero writes to IndexedDB. All evaluations, queue state, and receipts live in RAM only and clear on reload.
2. **`receipts-only` (Opt-In)**: Persists ONLY minimal per-target coverage & canonical commit receipts (`targetId`, `sourceKind`, `libraryGeneration`, `conceptRevision`, `contentDigest`, `reviewObjective`, `requestedFields`, `coveredFields`, `isFullyFieldCovered`, `canonicalApplicationStatus`, `committedBatchIds`, `appliedLibraryRevision`, `updatedAtIso`, `expiresAtIso`). **NEVER persists pending proposal values.** On reload, UI MUST truthfully display `"Result not retained (receipt only)"` and NEVER pretend pending proposals are reviewable.
3. **`receipts-and-pending-proposals` (Explicit Next-Day Continuation Opt-In)**: Persists minimal sanitized pending field proposals and human field decisions for **Saved Lexicon (`saved-lexicon`) targets ONLY** (never raw Discover manuscripts or unretained Discover passages), subject to strict length caps, expiry, quota bounds, and generation/digest staleness checks.

### 2.2 Strictly Forbidden Persisted Data
- NEVER persists raw Discover manuscript text, source spans from unretained documents, full AI prompts, full raw provider responses, API keys, OAuth tokens, SIWC cookies, or query embedding vectors.
- NEVER silently migrates or mutates `termforge-library-v1`.
- NEVER automatically resends AI requests on reload; any paused/pending/interrupted queue item requires fresh explicit user authorization & consent.

### 2.3 Lifecycle, Quotas, Expiry, Multi-Tab & Crash Reconciliation
- **Schema version**: `REVIEW_INBOX_SCHEMA_VERSION = 1`.
- **Bounds & Quotas**: Max `5,000` persisted receipt rows, max `2,000` retained pending Saved Lexicon evaluations, max `512` chars per sanitized proposal rationale, max `1,024` chars per definition proposal. Default TTL: `30` days (`expiresAtIso` enforced on every read).
- **Generation, Backup, Restore & Reset Invalidation**: Every row binds strictly to `libraryGeneration`. Switching generation, restoring a backup, or resetting the Lexicon automatically invalidates non-matching receipts/proposals on read and purge.
- **Origin & Multi-Tab Ownership**: Origin-scoped browser IndexedDB with monotonic `storeEpoch` CAS so concurrent clears/mode downgrades in another tab cannot be resurrected by stale writes.
- **Separate User Deletion Controls**: Users can independently clear (a) retained pending proposals only, (b) review coverage receipts only, or (c) all local review store data, plus export a sanitized JSON receipt.
- **Crash Reconciliation Without Duplicate Writes**: Each pending/committed receipt records `committedBatchIds`. On reload, `reconcileInboxReceiptsWithSnapshot` checks `snapshot.batches` by `batchId` and `libraryGeneration`; any batch already committed in canonical storage is promoted to `'committed'` with its exact `appliedRevision`, preventing duplicate canonical writes after a crash between stores.

## 3. Advisory Decision Memory Integration
- Reuses existing canonical `CurationDecision` records (`snapshot.decisions`) as strictly **advisory, read-only** prior researcher signals scoped by normalized surface, language, domain/subject-field, conceptId, and `policyVersion`.
- Displays prior action (`accept`/`reject`/`skip`/`defer`) and rationale alongside matching field proposals without ever auto-accepting, auto-rejecting, or sending Decision Memory externally without explicit payload consent.
- Field-level preference extensions beyond existing `CurationDecision` remain out of canonical v2 schema; if ever needed, they belong in a future separately approved metadata contract, never silent canonical mutation or model fine-tuning.
