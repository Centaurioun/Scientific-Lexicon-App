# TF-HARDEN-01 — Delivery Report: Research Hardening (`B01` + `B02` + Final Targeted Corrections)

**Date:** 2026-12-08  
**Dispatch Authority:**
- Initial two-block hardening: `docs/product-design/tf-research-03-hardening/IMPLEMENTATION-ROADMAP.md`, `B01-INTEGRITY-AND-CANONICAL-APPLICATION.md`, `B02-AI-SCIENTIFIC-UX-QUALIFICATION.md`
- Final targeted corrections: `docs/product-design/tf-research-03-hardening/FINAL-CORRECTION-DISPATCH.md` (Owner main-only Google AI Studio pull/push workflow)
- Independent review closure: `docs/product-design/tf-research-03-hardening/INDEPENDENT-REVIEW-CLOSURE-DISPATCH.md` (`IC-01` / `FC-R01`, `IC-02` / `FC-R03`, `IC-03` / `FC-R02`, Section 6 adjacent shared-contract review)

**Baselines & Historical Runs:**
- Pre-dispatch qualified `main`: `3ee492d742a5658612d0e0e4a937befb61b6df80` (tree `f56847b80a83e8235e413c744b43f7bdf168151f`, native run `48055657339` green)
- Published B01/B02 `main`: `209684a189195fc90fce4d39baaa0bdd98c23ddc` (tree `cdd6b976b1a6096bf5a1389364d8076c0fdcd444`), native runs `48079853431` and `48120204353` **FAILED** (`707/707` unit tests passed; `108/111` E2E passed; `3` E2E failures `N01`–`N03`)

**Separate Statuses (Strict Gate Distinction):**
- **STUDIO IMPLEMENTED & LOCALLY VERIFIED:** `YES` — `N01`–`N03`, Tasks `A`–`F`, and Independent Review Closure (`IC-01`–`IC-03` + Section 6 adjacent review) implemented and locally verified in Google AI Studio (`/app/applet`).
- **SOURCE PUBLISHED (`main`):** `PENDING OWNER SYNC` — Owner performs manual sync to `main` from Google AI Studio; Studio has no `.git` remote access.
- **NATIVE CI QUALIFIED:** `PENDING` — Requires exact-head automatic GitHub Actions run (`.github/workflows/termforge-native-qualification.yml`) against authoritative `package-lock.json` after Owner syncs to `main`.
- **LIVE PROVIDER VERIFIED:** `NOT RUN / SEPARATE` — No live external AI API calls or paid requests were executed.
- **OWNER ACCEPTED:** `PENDING` — Requires explicit Owner acceptance after native CI qualification.

> **Report Reconstruction Notice (Task F):** An earlier version of this report and ledger written during the initial B01/B02 pass contained unverified/nonexistent file paths, mis-mapped `SYN-F01`–`SYN-F25` descriptions, and container-only `/tmp/b01-checkpoint` / `/tmp/b02-checkpoint` SHA-256 hashes. Those historical `/tmp` checkpoint manifests are not available in this workspace and are **not** independent proof of file contents. This report and `FINDINGS-VERIFICATION-LEDGER.md` have been reconstructed exclusively from actual inspected source files on disk and actual executed verification runs.

---

## 1. Resolution of Native CI Failures (`N01`–`N03`)

1. **`N01` — Real Browser IndexedDB `revokeAssertion` Backup & Restore Roundtrip (`tests/browser/storage-harness.ts`):**
   - **Root cause:** The `SYN-F25` durable write fix in `src/adapters/storage/dexie-library.ts` (persisting `outcome.updatedAssertions` inside the canonical `rw` transaction) was already correct, and `finalSnap.assertions` persisted both revoked assertions (`a1`, `a2`). However, `tests/browser/storage-harness.ts` still compared against a stale pre-`SYN-F25` expectation (`status === 'active'` / missing real restore verification), causing `revokedAssertionBackupRoundtripValid` to evaluate `false`.
   - **Correction:** Narrowed `validatedBackup.version === 2` (`schemaVersion === 2`), asserted exact revoked fields on `a1` (`'Superseded by updated clinical consensus'`, `TS_REVOKE`) and `a2` (`'Immediate same-batch correction'`, `TS_REVOKE`), and added an actual `restoreEmptyLibrary(..., approveRestore(validatedBackup))` roundtrip into a fresh temporary IndexedDB (`${dbName}-restore-roundtrip`) confirming exact reopened parity with `finalSnap.assertions` (with guaranteed database cleanup in `finally`).
   - **Verification:** `tests/e2e/library-storage.spec.ts` **PASS** in real headless Chromium (`2.2s`).

2. **`N02` — Application Shell Skip-Link & Strict 9-Route Whitelist (`tests/e2e/shell.spec.ts`):**
   - **Root cause:** `src/components/AppHeader.tsx` added the keyboard-accessible skip-to-main-content link (`data-testid="skip-to-main-link"`, `href="#main-workspace"`), while `tests/e2e/shell.spec.ts` queried `a[href]` across the entire document and asserted every link matched the 9 workspace routes, rejecting `#main-workspace`.
   - **Correction:** Preserved `AppHeader.tsx`'s skip link intact and updated `tests/e2e/shell.spec.ts` to explicitly assert `[data-testid="skip-to-main-link"]` (`href === '#main-workspace'`, keyboard focus + `Enter`, `#main-workspace` visible) while continuing to enforce the strict 9-route whitelist on all non-skip links and preserving all zero-egress / privacy assertions.
   - **Verification:** `tests/e2e/shell.spec.ts` (`1.8s`), `tests/e2e/hub-navigation.spec.ts` (`5.2s`), and `tests/e2e/uxp01-shell.spec.ts` (3 tests, `10.8s`) **PASS** in real headless Chromium.

3. **`N03` — Staging Field Decision Semantics (`reject` vs `keep-original` vs `exclude` vs `defer`):**
   - **Root cause:** `resolveHumanSelectedFieldValue` in `src/application/staging-promotion.ts` treated `'reject'` as falling back to `workingValue`, causing a rejected abbreviation (`STA`) to remain in Layer 5 and be promoted instead of showing `'—'` and excluding the field.
   - **Correction:** Added explicit `'keep-original'` to `HumanFieldDecisionKind` (`src/domain/shared-terminology-review.ts`, `src/adapters/storage/review-inbox-store.ts`, `src/features/exchange/staging-collections-i18n.ts`, `src/features/library/SavedLexiconAiReviewPanel.tsx`, `src/features/exchange/StagingCollectionsWorkspace.tsx`). In `resolveHumanSelectedFieldValue` (`src/application/staging-promotion.ts`), `'reject'`, `'exclude'`, and `'defer'` all return `null` (omitting the field from Layer 5 and canonical promotion while leaving immutable Layer 1 `originalValues` untouched), whereas explicit `'keep-original'` retains the working value.
   - **Verification:** `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts`, `tests/unit/tf-research-03-final-corrections.test.ts`, and `tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts` (`32.4s` on closure run) **PASS**.

---

## 2. Summary of Hardening Corrections (B01, B02, and Final Targeted Tasks A–E)

### Block B01 + Final Tasks A–C (Canonical Integrity, Receipts, Backup Proof, Immutable Approval & Concurrency)
- **Canonical Verification Assertion Persistence (`SYN-F25`):** `src/adapters/storage/dexie-library.ts` persists `outcome.updatedAssertions` inside the atomic canonical `rw` transaction (alongside `createdAssertions`, concepts, expressions, audit, batch marker, and meta revision). `src/domain/changes.ts` exports read-only diagnostic `detectHistoricalAssertionAuditInconsistencies` (no automatic rewrite).
- **Task A — Exact Canonical Operation Ownership & Crash Recovery (`SYN-F01`, `SYN-F04`, `SYN-F07`):**
  - Created `src/domain/canonical-audit-ownership.ts` (`computeCanonicalProposalDigestSync`, `deriveExpectedAuditRecordIdsForOp`, `buildExpectedCanonicalOpSpecs`, `verifyCanonicalBatchOwnership`) enforcing exact 64-hex `canonicalProposalDigest`, `libraryGeneration`, `appliedRevision`, exact audit entry count, zero duplicate `opId`s, and exact per-op `opId`/`kind`/`recordIds` in both `'full-batch'` and `'target-subset'` modes. Missing/legacy/tampered receipts fail closed (never auto-reconcile on `batchId` alone or empty audit).
  - Wired into `src/domain/staging-collections.ts`, `src/adapters/storage/staging-collections-store.ts`, `src/application/staging-promotion.ts` (v2 `pendingPromotionManifest` with `expectedOps` and `expectedAppliedRevision`), `src/domain/review-inbox-persistence.ts`, `src/adapters/storage/review-inbox-store.ts`, `src/application/review-inbox.ts`, `src/features/review-inbox/ReviewInboxProvider.tsx`, and `src/features/library/LibraryWorkspace.tsx`.
  - Preserved `<= 250` canonical operations per atomic batch without splitting dependent concept operations (`src/application/shared-terminology-review.ts`, `src/application/staging-promotion.ts`).
- **Task B — Real Pre-Commit Backup Offer & Strict Binding (`SYN-F03`):**
  - `src/application/staging-promotion.ts`: Eliminated OR-matching in `isStagingBackupProofValidForPlan` (requires BOTH `proposalDigest` AND `reviewIntentDigest` equal to `expectedPlanDigest`, plus exact `batchId`, `snapshotGeneration`, `snapshotRevision`, `filename`, `offeredAt`, `byteLength > 0`, and 64-hex `backupDigest`). Added `verifyStagingPreCommitBackupAuthorization` delegating to `verifyPreCommitCommitAuthorization` (`src/domain/review-guard.ts`).
  - `src/features/exchange/StagingPromotionAndAiPanel.tsx`: Added explicit `"Export Pre-Commit Backup (.json)"` button (`staging-promotion-export-backup-btn`) triggering a real validated canonical v2 JSON backup download, displaying `staging-promotion-backup-status`, gating `staging-promotion-backup-checkbox` until an exact current backup offer exists, and enforcing `requireVerifiedBackupProof: true` at execution time. Fixed a React `useMemo` re-computation defect caught by real Chromium E2E so exporting a backup does not re-run `buildStagingPromotionPlan` with a fresh timestamp and invalidate its own `planDigest`/`batchId`.
- **Task C — Immutable Approved Plan, Live Freshness & Cooperative Locking (`SYN-F02`, `SYN-F05`):**
  - Created `src/adapters/storage/staging-coordination-lock.ts` (`buildStagingCollectionLockKey`, `buildStagingGlobalLockKey`, `withStagingCoordinationLock`) using Web Locks API when available with an in-process per-key async queue fallback.
  - Expanded `StagingPromotionPlanApproval` (`src/application/staging-promotion.ts`) to bind `collectionName`, `retentionMode`, `storeEpoch`, `mutationEpoch`, `executionEpoch`, `sourceMappingDigests`, `selectedRowSpecs`, `backupProof`, and `preCommitBackupAcknowledged`.
  - `StagingPromotionAndAiPanel.tsx` freezes an immutable `capturedApprovedPlan` and `capturedPlanApproval` at confirmation time and auto-invalidates both backup and approval on any collection, snapshot, persistence mode, or RAM-evaluation change.
  - `executeStagingPromotionPlan` re-reads authoritative collection state (`readAuthoritativeCollectionState`) under `withCoordinationLock` before each batch commit and aborts on any revision, generation, content digest, name, retention mode, `storeEpoch`, or `mutationEpoch` drift.
  - `src/adapters/storage/staging-collections-store.ts` enforces `expectedStoreEpoch` and `expectedMode` CAS checks inside transactions across mode transitions and collection saves/deletes.

### Block B02 + Final Task D (AI Coverage Truthfulness, Scientific & Bilingual Hardening, UX)
- **Task D — Staging AI Coverage Truthfulness & Scoped RAM Isolation (`SYN-F06`, `SYN-F08`):**
  - `src/application/staging-ai-review.ts`: Scoped `computeStagingAiCoverageKey` by `collectionId`, `sourceId`, `deepReview`; added per-field `computeStagingAiFieldCoverageKey`; implemented incremental per-field scope selection in `selectStagingAiReviewScope` (e.g., 3/5 already covered -> only 2 remaining fields requested); removed `!hasExplicitFieldProposalsArray` bypass in `buildSharedReviewEvaluationsFromStagingReview`; recorded truthful `coverageOrigin` (`ai-reviewed`, `locally-verified-compatible`, `local-deterministic`, `omitted`, `invalid-blocked`); forced `isFullyFieldCovered: false` on omitted targets including `assessment-only`; exported `summarizeStagingAiReviewCoverage` and `collectVerifiedStagingAiCoverageKeys`.
  - `src/features/exchange/StagingCollectionsWorkspace.tsx`: Scoped RAM evaluations map by `${collectionId}::${collectionGeneration}::${rowId}`, tracked `ramCoveredFieldKeys`, and added the explicit `Keep Original` / `Özgünü Koru` button (`staging-ai-field-keep-original-${fieldKind}`).
  - `src/features/exchange/StagingPromotionAndAiPanel.tsx`: Local deterministic checks pass `[]` covered keys (never falsely marking external AI coverage).
- **B02 AI, Scientific, Bilingual & UX Hardening (Preserved & Verified):**
  - `SYN-F09` (`src/server/siwc/siwc-session-store.ts`, `src/app/api/ai-auth/chatgpt/start/route.ts`, `src/components/LocalChatgptConnectionCard.tsx`, `src/features/settings/SettingsWorkspace.tsx`): Auto-expiry of abandoned SIWC attempts (`SIWC_AUTH_ATTEMPT_TTL_MS`), `forceRestart` when not exchanging, and `/settings?chatgpt=...` / `?openSettings=ai-connections` deep-link selection.
  - `SYN-F10` / `SYN-F11` (`src/server/ai-provider-transport.ts`, `src/application/discover-ai-review.ts`, `src/application/saved-lexicon-review.ts`, `src/application/ai-providers.ts`): Terminal provider checks (`finishReason`/`blockReason`, OpenAI `incomplete`, Anthropic `max_tokens`), non-overlapping `failedCount` vs `unknownCount`, pre-consent 256 KiB single-target overflow check, and sanitized stage diagnostics.
  - `SYN-F12` / `SYN-F13` / `SYN-F14` / `SYN-F20` / `SYN-F22` / `AG F-101` / `AG F-301` (`src/application/enrichment-tasks.ts`, `src/application/shared-terminology-review.ts`, `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-bilingual.ts`, `src/application/writing-qa-engine.ts`, `src/application/extraction.ts`, `src/application/extraction-chunked.ts`, `src/domain/duplicate-policy.ts`, `src/application/phrasebank-discovery.ts`, `src/application/staging-reconciliation.ts`): Active-only enrichment coverage, strengthened Greek/ionic scientific notation checks, concept-coherent 1,000-expression QA cap, symmetric `bilingual-cannot-assess`, truthful bounded Turkish morphology disclosure, deterministic `compareCodeUnits` sorting, unified `formatExtractionAlgorithmVersion`, and Turkish composed/decomposed dotted/dotless I advisory folding.
  - `SYN-F19` / `SYN-F23` / `AG F-701` / `AG F-702` (`src/components/AppHeader.tsx`, `src/app/globals.css`, `src/features/exchange/*`, `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/turkish/TurkishWorkspace.tsx`, `README.md`): Keyboard skip-to-main link, unsaved navigation guards, removal of internal `G04`/`G05` UI labels, truthful 1-based batch receipt display, and updated 9-route `README.md`.

---

## 2A. Independent Review Closure (`IC-01`–`IC-03` & Section 6 Adjacent Shared-Contract Review)

1. **`IC-01` / `FC-R01` (High) — Independent Canonical Attribution for Crash Recovery & Receipt Writing:**
   - **Closure fix (`src/application/staging-promotion.ts`, `src/domain/staging-collections.ts`, `src/adapters/storage/staging-collections-store.ts`, `src/features/exchange/StagingPromotionAndAiPanel.tsx`, `src/features/exchange/StagingCollectionsWorkspace.tsx`):** Added `verifyAndDeriveCanonicalStagingBatchAttribution` and `isExistingStagingReceiptFullyVerified`. Recovery and receipt writing now prove exact `row -> operation -> target/field` attribution from independent canonical audit + snapshot evidence (`audit.recordIds` parity for `createConcept`, `addExpression`, `updateConceptMetadata`, and `recordCurationDecision` homonym override; concept/expression field & subject parity; non-empty valid `rowOutcomes`). Tampered `rowOutcomes` or tampered `expectedOps[].rowId` fail closed cleanly (`ambiguousCommittedBatchIds`, explicit warning banner in `StagingCollectionsWorkspace`) while preserving canonical history and partial recovery of independently provable rows; ambiguous committed batches never auto-replay. `recordStagingPromotionBatchReceiptOnCollection` and `validateAndBuildAllowlistedCollection` reject duplicate/foreign `promotedRowIds`, invalid `rowOutcomes`, and malformed manifests.
2. **`IC-02` / `FC-R03` (High) — Final Post-Reconcile `ProposedChange.digest` Consent & Unlocked Batch Confirmation:**
   - **Closure fix (`src/application/staging-promotion.ts`):** `executeStagingPromotionPlan` enforces exact final `proposal.digest === approvedBatchEntry.batchPayloadDigest` after `reconcileSharedReviewBatchAgainstSnapshot`. When canonical state evolved and a reconciled proposal differs cleanly, execution supports explicit unlocked `confirmBatchApproval` of that exact final `ProposedChange` (with cooperative lock released before UI confirmation and re-acquired + re-validated after). Pre-commit recovery manifests are written per batch only AFTER exact final proposal digest approval, predecessor batches are verified in canonical audit before subsequent batches proceed, and mid-batch `storeEpoch` drift fails closed.
3. **`IC-03` / `FC-R02` (Medium) — Global Cooperative Lock Serialization for `restoreCollections` & Authoritative `storeEpoch` Hygiene:**
   - **Closure fix (`src/adapters/storage/staging-collections-store.ts`, `src/features/exchange/StagingCollectionsWorkspace.tsx`):** Added optional `coordinationLockHeld?: boolean` to `StagingCollectionsStorePort` and wrapped `DexieStagingCollectionsStore.restoreCollections` + `InMemoryStagingCollectionsStore` write operations in `runUnderLock` (`buildStagingGlobalLockKey`), keeping input/quota validation outside the lock and eliminating lock-reentry deadlocks via `coordinationLockHeld`. Removed blind external `storeEpochRef.current = res.data.meta.storeEpoch` adoption in `readAuthoritativeStagingStateForPromotion`, returning self-generated `storeEpoch` verified inside IndexedDB CAS writes.
4. **Section 6 Bounded Adjacent Shared-Contract Review:**
   - **Fix applied (`src/features/library/LibraryWorkspace.tsx`):** Fixed `handleApproveAndSave` so reconciled Batch 2 proposals register their exact final `proposalToCommit.payload` and pre-commit `snapshot` via `reviewInbox.registerApprovedCanonicalPlan` before `applyChange`.
   - **Verified clean (no defect found):** `ExtractionWorkspace::handleApproveAndSave` (re-opens updated `openProposal` for separate human approval after reconciliation), `filterUncommittedSharedReviewBatches`, `registerApprovedCanonicalPlan`, `recordCanonicalCommitReceipt`, and `buildExpectedCanonicalOpSpecs`.
5. **Preserved Deferrals (Per Dispatch §7):** `SC-01`, `SC-02`, `UI-01`, `AX-01`, `MA-01`, and `AiReviewPanel` `M01`–`M06` modularization remain untouched on hold.

---

## 3. Actual Verification Results (Executed Locally in Google AI Studio After Closure Changes)

| Check | Exact Command | Outcome | Notes / Limitations |
|---|---|---|---|
| TypeScript Typecheck | `npm run typecheck` | **PASS** | `0` errors across all `src/` and `tests/` files. |
| Dependency Gate | `npm run test:gate` | **PARTIAL (`1/4` PASS in Studio)** | Subtest 4 (direct package entry points resolve) **PASS**. Subtests 1–3 fail with `authoritative package-lock.json is missing` because the AI Studio container omits `package-lock.json`. Per contract, `package.json` was untouched and `package-lock.json` was NOT regenerated. Full `4/4` gate runs in native GitHub Actions CI. |
| Full Unit Test Suite | `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npm test` | **PASS** | **`138/138` files, `727/727` tests PASS** (includes `14` new closure tests in `tests/unit/tf-research-03-independent-review-closure.test.ts`, `6` tests in `tests/unit/tf-research-03-final-corrections.test.ts`, and `9` tests in `tests/unit/tf-research-03-b02-ai-scientific-ux.test.ts`). Cloud Run env vars were unset so local loopback SIWC unit tests run without modifying `isLocalSiwcRuntimeAvailable()`; default container `npm test` passes `134/138` files (`718/727` tests), failing only the `4` SIWC loopback tests that require non-Cloud-Run runtime. |
| Production Build | `NODE_ENV=production npm run build` | **PASS** | Next.js `16.4.6` (Turbopack) compiled cleanly (`0` TypeScript errors, `17/17` static pages + all API routes generated). |
| Real Chromium E2E — Closure & Adjacent Storage/Inbox Specs | `npx playwright test --config=/tmp/pw-closure.config.mjs` (temporary `/tmp` config targeting pre-installed `/ms-playwright/chromium_headless_shell-1247/...` against `http://127.0.0.1:3000`; deleted on completion; `playwright.config.ts` untouched) | **PASS (`6/6` across 5 specs)** | Verified **PASS**: `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`2/2`: IC-01 durable close/reopen crash recovery & tamper rejection `29.8s`; IC-03 2-tab real Web Locks + IndexedDB `restoreCollections` vs stale `saveCollection` contention `11.8s`), `tf-ai-01-g04-staging-collections-idb.spec.ts` (`51.4s`), `tf-ai-01-g05-staging-review-promotion-idb.spec.ts` (`32.4s`), `tf-ai-01-g03-integrated-review-and-idb.spec.ts` (`27.4s`), `multibatch-persistence.spec.ts` (`4.6s`). Previously verified prior to closure: `N01` (`library-storage.spec.ts`), `N02` (`shell.spec.ts`), and `15` other E2E tests (`17/17`). Full `111+`-test native E2E matrix + `npm audit` + lock integrity run in GitHub Actions after Owner sync. |

---

## 4. Enduring Gates & Governance

- **`G1` (Zero unconsented external egress):** Preserved.
- **`G4` (Real-data readiness):** `NOT READY` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`, `combinedCrossStoreDestructiveRestoreEnabled = false` preserved).
- **`G5` (Scientific evaluation):** `NOT ESTABLISHED`.
- **`G6` (Release readiness):** `NOT APPROVED`.
- **R4 / New Features / Dependencies:** Not started; `package.json` 16 pinned direct dependencies unchanged.

