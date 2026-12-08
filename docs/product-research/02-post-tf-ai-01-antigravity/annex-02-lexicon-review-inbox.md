# Annex 02: Saved Lexicon, Terminology Review, Decision Memory & Review Inbox

**Specialist:** 2 (`lexicon-res`)  
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity` (pinned at `a679e7d9d2fe3840757f53520d4765db0b36d85c`)  
**Scope:** `src/app/library/page.tsx`, `src/app/enrichment/page.tsx`, `src/features/library/*`, `src/features/enrichment/*`, `src/features/review-inbox/*`, `src/application/library*.ts`, `src/application/enrichment-*.ts`, `src/application/review-inbox.ts`, `src/application/review-groups.ts`, `src/application/review-response.ts`, `src/application/saved-lexicon-review.ts`, `src/application/shared-terminology-review.ts`, `src/application/concept-graph.ts`, `src/domain/duplicate-policy.ts`, `src/domain/review-*.ts`, `src/domain/shared-terminology-review.ts`, `src/adapters/storage/review-inbox-store.ts`.

---

## 1. Executive Summary & Architectural Reconstruction

The owned surface spans two distinct, parallel terminology-review architectures that share no runtime state:

1. **Saved Lexicon AI Review & Shared Review Inbox (`/library` — TF-AI-01 G01/G02/G03):**
   - `LibraryWorkspace.tsx` mounts `SavedLexiconAiReviewPanel.tsx`, which consumes `useOptionalReviewInbox()` from `ReviewInboxProvider.tsx`.
   - `ReviewInboxProvider.tsx` manages in-memory `evaluations` and `receipts`, optional IndexedDB persistence (`DexieReviewInboxStore` in `src/adapters/storage/review-inbox-store.ts`, DB `termforge-review-inbox-v1`) with three modes (`ram-only` default, `receipts-only`, `receipts-and-pending-proposals`), and cross-tab `BroadcastChannel` (`termforge-review-inbox-sync-v1`) synchronization.
   - `src/application/saved-lexicon-review.ts` and `src/application/shared-terminology-review.ts` support 7 `ReviewFieldKind`s (`en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`, `relation`, `concept-link`), independent `SuitabilityAssessment`, `DecisionMemoryAdvisoryMatch`, and multi-batch canonical application (`planSharedReviewCanonicalApplication`, `attachPlannedCanonicalBatchesToReceipt`, `applyCommittedBatchToReceipt`).

2. **Offline/Manual Enrichment & Synthetic Simulation (`/enrichment` — WP04):**
   - `EnrichmentWorkspace.tsx` + `enrichment-controller.ts` + `enrichment-planner.ts` + `enrichment-tasks.ts` + `review-groups.ts` + `review-response.ts` + `review-comparison.ts` + `review-exchange.ts`.
   - Generates `ReviewTaskPacketV1` JSON packets for missing-field tasks, supports synthetic simulation (`SyntheticSimulationScenario`) or manual `ReviewResponsePacketV1` import, and plans `addExpression`-only canonical changes.
   - Does **not** integrate with `ReviewInboxProvider` (`useOptionalReviewInbox` is absent from `src/features/enrichment/`).

---

## 2. Category A — Defects (`TF2-AG-F-2xx`)

### `TF2-AG-F-201`: Stale `hydratedGeneration` closure in `ReviewInboxProvider.persistIfOptedIn` on `EPOCH_CONFLICT`
- **Evidence Label:** `CONFIRMED-SOURCE`
- **Location:** `src/features/review-inbox/ReviewInboxProvider.tsx#L218-L252`
- **Observation:** `persistIfOptedIn` is wrapped in `useCallback(..., [])` with an empty dependency array, but inside the `EPOCH_CONFLICT` branch (lines 234–245) it reads React state `hydratedGeneration`:
  ```ts
  const latestRead = await storeRef.current.read({
    activeLibraryGeneration: hydratedGeneration ?? 'none',
  });
  ```
  Because `hydratedGeneration` is not in the dependency array and is not mirrored in a `useRef` (unlike `persistenceModeRef`, `storeEpochRef`, `ttlDaysRef`), `hydratedGeneration` is permanently captured as `null`, so `activeLibraryGeneration` is always `'none'` during conflict resync.
- **Impact:** On cross-tab `EPOCH_CONFLICT`, `storeRef.current.read(...)` receives `'none'` instead of the active library generation, causing generation-filtered reads to treat all persisted receipts/pending evaluations for the active generation as wrong-generation (`discardedWrongGenerationCount`) if `latestRead` data were ever used beyond `meta`.
- **Proposed Remedy:** Mirror `hydratedGeneration` in a `hydratedGenerationRef` (consistent with `storeEpochRef` and `persistenceModeRef`) and read `hydratedGenerationRef.current ?? 'none'`.

### `TF2-AG-F-202`: `EnrichmentWorkspace` is completely disconnected from `ReviewInboxProvider`
- **Evidence Label:** `CONFIRMED-SOURCE`
- **Location:** `src/features/enrichment/EnrichmentWorkspace.tsx` (imports lines 1–46; `useOptionalReviewInbox` not imported or called)
- **Observation:** Searching `src/features/enrichment/` confirms zero references to `useOptionalReviewInbox` or `ReviewInboxProvider`. Enrichment tasks discovered and applied in `/enrichment` do not emit coverage receipts or update the Shared Review Inbox.
- **Impact:** Users who enrich concepts via `/enrichment` see no coverage credit in `/library`'s Shared Review Inbox, and `/library` may re-queue the same concepts as uncovered.
- **Proposed Remedy:** Either consolidate `/enrichment` into the unified review workflow (see `TF2-AG-I-201`) or emit `PersistedReviewCoverageReceipt` records to `ReviewInboxProvider` upon enrichment commit.

---

## 3. Category B — Improvements (`TF2-AG-I-2xx`)

### `TF2-AG-I-201`: Consolidate `/enrichment` (WP04) and `/library` Saved Lexicon AI Review (G02)
- **Evidence Label:** `CONFIRMED-SOURCE`
- **Location:** `src/app/enrichment/page.tsx`, `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/library/SavedLexiconAiReviewPanel.tsx`
- **Observation:** The application maintains two separate terminology-enrichment UIs and application pipelines: `/enrichment` (limited to `addExpression` via `ReviewTaskPacketV1`/`ReviewResponsePacketV1` and synthetic simulation) and `/library`'s `SavedLexiconAiReviewPanel` (supporting 7 field kinds, Decision Memory advisory, multi-batch canonical application, and opt-in IndexedDB persistence).
- **Recommendation:** Deprecate `/enrichment` as a standalone route or fold its offline JSON packet export/import capability into `SavedLexiconAiReviewPanel` as an import/export transport option, eliminating duplicate task discovery and planner code.

### `TF2-AG-I-202`: Surface clearer opt-in persistence affordance for `ram-only` default
- **Evidence Label:** `CONFIRMED-SOURCE`
- **Location:** `src/features/review-inbox/ReviewInboxProvider.tsx#L121-L122`, `src/domain/review-inbox-persistence.ts#L13`
- **Observation:** `ReviewInboxProvider` initializes `persistenceMode` to `'ram-only'` ("zero durable bytes written"). While this is an intentional privacy-first default (`INTENTIONAL-RESTRICTION`), users who spend significant time reviewing Saved Lexicon proposals in `/library` lose all pending proposals on tab reload unless they explicitly switch to `'receipts-and-pending-proposals'` in `SavedLexiconAiReviewPanel.tsx`.
- **Recommendation:** Surface a lightweight, non-intrusive banner or status pill in `SavedLexiconAiReviewPanel` when the user has unapplied `decided` proposals while in `'ram-only'` mode, offering a one-click switch to `'receipts-and-pending-proposals'` (next-day continuation).

---

## 4. Category C — New Opportunities (`TF2-AG-N-2xx`)

### `TF2-AG-N-201`: Cross-surface Review Inbox Drawer / Global Queue
- **Evidence Label:** `CONCEPTUAL-PROPOSAL`
- **Observation:** Currently `SavedLexiconAiReviewPanel` is embedded inside `/library` (`LibraryWorkspace.tsx#L941`). A global, collapsible Review Inbox drawer accessible from `AppHeader` would allow users to inspect pending `discover-run`, `saved-lexicon`, and `staging-collection` evaluations without leaving their current workspace.

---

## 5. Intentional Restrictions & Rejected Options

- **`TF2-AG-R-201` (Intentional Restriction — `ram-only` default & `OVERSIZED_VALUE` rejection):** `src/domain/review-inbox-persistence.ts#L12-L23` intentionally defaults to `'ram-only'` and rejects oversized scientific values with `OVERSIZED_VALUE` rather than silently truncating them. **Verdict:** Retain; do not auto-enable IndexedDB persistence or silent truncation. (`INTENTIONAL-RESTRICTION`)
- **`TF2-AG-R-202` (Rejected Option — Auto-committing `SavedLexiconAiReviewPanel` proposals):** `ReviewGuard` (`src/domain/review-guard.ts`) and `SavedLexiconAiReviewPanel` require explicit human approval and pre-commit backup/freshness checks. Bypassing this for speed is rejected due to canonical lexicon integrity risk. (`CONCEPTUAL-PROPOSAL`)
