# TF-HARDEN-01 — Final Targeted Corrections, Six-Cycle Refinement & Adversarial Self-Review

**Date:** 2026-12-08  
**Dispatch Reference:** `docs/product-design/tf-research-03-hardening/FINAL-CORRECTION-DISPATCH.md`  
**Base Product Main Observed Before Edits:** `209684a189195fc90fce4d39baaa0bdd98c23ddc` (native runs `48079853431` and `48120204353` failed on `N01`–`N03`, `108/111` E2E, `707/707` unit tests)  
**Reviewer Mode Disclosure:** Executed in Google AI Studio single-agent workspace with **documented adversarial self-review** (no independent subagent runtime was available or invoked; no fabricated independent review).

---

## 1. Six-Cycle Iterative Refinement Summary

### Cycle 1 — Frame
- Bound scope strictly to the 3 native CI failures (`N01`–`N03`) and Tasks `A`–`F` in `FINAL-CORRECTION-DISPATCH.md`.
- Explicitly excluded: repeating completed B01/B02 work, starting R4, modifying `package.json` / regenerating `package-lock.json`, adding a `lint` script, running live external AI calls, or relaxing `G1`/`G4`/`G5`/`G6`.

### Cycle 2 — Investigate
- Re-opened actual source files on disk before modifying anything:
  - Confirmed `SYN-F25` (`src/adapters/storage/dexie-library.ts`) already persisted `outcome.updatedAssertions`; traced `N01` failure directly to the stale assertion check and missing restore roundtrip in `tests/browser/storage-harness.ts`.
  - Confirmed `AppHeader.tsx` skip-link (`#main-workspace`) conflicted with `tests/e2e/shell.spec.ts` applying the 9-route whitelist to every `a[href]`.
  - Confirmed `resolveHumanSelectedFieldValue` (`src/application/staging-promotion.ts`) returned `workingClean` on `'reject'`, causing `N03` (`'STA'` instead of `'—'`).
  - Confirmed weak receipt reconciliation predicates (batch-ID-only / empty-audit fallbacks), OR-matching in `isStagingBackupProofValidForPlan`, missing UI backup export button in `StagingPromotionAndAiPanel.tsx`, lack of frozen `capturedApprovedPlan` / `capturedPlanApproval` + cooperative cross-tab lock during promotion, and raw `rowId` RAM lookup + `!hasExplicitFieldProposalsArray` bypass in Staging AI review.
  - Confirmed prior `DELIVERY-REPORT.md` and `FINDINGS-VERIFICATION-LEDGER.md` contained nonexistent paths and scrambled `SYN-F01`–`SYN-F25` mappings.

### Cycle 3 — Diverge (Key Design Choices)
1. **Shared Canonical Ownership Oracle (Task A):** Chose one pure domain module `src/domain/canonical-audit-ownership.ts` consumed by both Staging Promotion (`mode: 'full-batch'`) and Review Inbox (`mode: 'target-subset'`) rather than duplicating partial checks. Exact audit `recordIds` derivation was audited directly against all 3 canonical handlers (`changes-core-handlers.ts`, `changes-lifecycle-handlers.ts`, `changes-knowledge-handlers.ts`).
2. **Pre-Commit Backup Binding & UI Flow (Task B):** Chose explicit download button (`staging-promotion-export-backup-btn`) + separate acknowledgment checkbox (`staging-promotion-backup-checkbox`) + `verifyStagingPreCommitBackupAuthorization` delegating to `verifyPreCommitCommitAuthorization` rather than auto-exporting or keeping boolean-only acknowledgment.
3. **Immutable Approval & Cooperative Concurrency (Task C):** Chose freezing `capturedApprovedPlan` + `capturedPlanApproval` at confirmation time, binding `collectionName`, `retentionMode`, `storeEpoch`, `mutationEpoch`, `executionEpoch`, `sourceMappingDigests`, `selectedRowSpecs`, and `backupProof`, plus per-batch authoritative re-read under `withStagingCoordinationLock` (Web Locks API + deterministic in-process async queue fallback).
4. **Field Decisions & Incremental Coverage (N03 + Task D):** Separated `'reject'` / `'exclude'` / `'defer'` (omit from Layer 5 & promotion while keeping immutable Layer 1 `originalValues`) from explicit `'keep-original'` (preserve working value). Scoped RAM evaluations by `${collectionId}::${collectionGeneration}::${rowId}` and added per-field coverage keys (`computeStagingAiFieldCoverageKey`) so incremental runs request only uncovered fields.

### Cycle 4 — Challenge (Adversarial Self-Review Findings & Fixes)
Every defect below was discovered during code audit, static typechecking, unit testing, or real Chromium E2E testing and resolved before completion:

1. **[CRITICAL — Caught by Real Chromium E2E] Backup Export Self-Invalidation Loop (`StagingPromotionAndAiPanel.tsx`):**
   - *Finding:* Passing `verifiedBackupProof` into `useMemo(() => buildStagingPromotionPlan({ ..., backupProof: verifiedBackupProof }), [..., verifiedBackupProof])` caused `setVerifiedBackupProof(offer.proof)` to re-run `buildStagingPromotionPlan` milliseconds later with a new `new Date().toISOString()`, minting a new `planDigest` and `batchId` that immediately invalidated the just-exported backup proof!
   - *Fix:* Removed `verifiedBackupProof` from `promotionPlan`'s `useMemo` dependencies and attached `verifiedBackupProof` cleanly onto the frozen `approvedPlanSnapshot` and `approveStagingPromotionPlan` call at confirmation time. Re-verified in real Chromium (`tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts` PASS).
2. **[HIGH — Caught by Handler Audit + Typecheck] Exact Audit `recordIds` Parity (`canonical-audit-ownership.ts`):**
   - *Finding:* Initial switch cases used approximate names (`updateExpression`, `updateExpressionMetadata`, `retainExtractionRun`) and omitted child `recordIds` for `deleteRetainedDocument`, `setConceptLifecycle`, `mergeConcepts`, and `deleteUnreferencedRecord`.
   - *Fix:* Cross-checked every single case against `changes-core-handlers.ts`, `changes-lifecycle-handlers.ts`, and `changes-knowledge-handlers.ts` so `deriveExpectedAuditRecordIdsForOp` matches `evaluateChangeOnSnapshot` exhaustively.
3. **[MEDIUM — Caught by Typecheck] Exhaustive `HumanFieldDecisionKind` & `FieldCoverageOrigin` Coverage:**
   - *Finding:* Adding `'keep-original'` revealed `SavedLexiconAiReviewPanel.tsx` `HUMAN_DECISION_LABELS` and `StagingCollectionsWorkspace.tsx` `handleClearAllCollections` needed matching updates.
   - *Fix:* Updated both files and added `'ai-reviewed'` cleanly to `FieldCoverageOrigin`.
4. **[MEDIUM — Caught by Unit Suite] Exact Error Message Contract Preservation (`staging-promotion.ts`):**
   - *Finding:* Rewording external canonical drift error broke an existing regression test substring assertion (`'Canonical library revision changed externally'`).
   - *Fix:* Restored exact expected wording without weakening the test.

### Cycle 5 — Refine (Cooperative Lock Linearization Point & Residual Cross-Store Risks)
- **Exact Linearization Point:**
  - Canonical library (`termforge-library-v1`) and staging collections (`termforge-staging-v1`) are intentionally separate IndexedDB databases (cannot share a single native IDB transaction).
  - For each staging promotion batch, `executeStagingPromotionPlan` acquires the cooperative Web Lock `buildStagingCollectionLockKey(collectionId)` (or in-process per-key queue fallback when `navigator.locks` is unavailable), re-reads authoritative staging collection state (`readAuthoritativeCollectionState`) and authoritative canonical snapshot (`repo.snapshot()`), verifies zero drift against `planApproval` (`collectionRevision`, `collectionGeneration`, `contentDigest`, `collectionName`, `retentionMode`, `storeEpoch`, `mutationEpoch`, `sourceMappingDigests`), writes the v2 `pendingPromotionManifest` (in saved mode) under CAS, commits the single canonical batch (`<= 250` ops) through `proposeChange -> approveChange -> applyChange` (canonical CAS is the true linearization point for library mutation), and immediately records the staging promotion receipt under CAS before releasing the lock.
- **Residual Risks (Honestly Disclosed):**
  - If the browser tab crashes or is killed *after* the canonical `applyChange` commits and *before* the staging receipt write completes, the two stores are momentarily out of sync until recovery runs. In opted-in saved staging mode, the pre-written v2 `pendingPromotionManifest` enables exact crash recovery via `recoverPendingPromotionManifestFromSnapshot` + `verifyCanonicalBatchOwnership` (zero duplicate canonical writes). In RAM-only mode, volatile staging state is lost on tab close by design (canonical library remains intact and auditable).
  - Environments lacking `navigator.locks` fall back to same-tab async serialization; cross-tab concurrent mutations in such environments are still caught fail-closed by IndexedDB `expectedStoreEpoch` and `expectedCollectionRevision` CAS checks.

### Cycle 6 — Reconcile
- Verified all 713 unit tests across 137 files, production Next.js build, and 17 real Chromium Playwright E2E tests (including all 3 previously failing native CI specs `N01`–`N03`).
- Reconstructed `DELIVERY-REPORT.md`, `FINDINGS-VERIFICATION-LEDGER.md`, `CURRENT-STATE.md`, and `DELIVERY-REGISTER.md` with zero fabricated file paths, hashes, or claims.

---

## 2. Exact Files Created & Modified in This Final Corrections Pass

### Created
- `src/domain/canonical-audit-ownership.ts`
- `src/adapters/storage/staging-coordination-lock.ts`
- `tests/unit/tf-research-03-final-corrections.test.ts`
- `docs/product-design/tf-research-03-hardening/FINAL-CORRECTIONS-AND-REVIEW.md`

### Modified
- `src/domain/shared-terminology-review.ts`
- `src/domain/staging-collections.ts`
- `src/domain/review-inbox-persistence.ts`
- `src/adapters/storage/review-inbox-store.ts`
- `src/adapters/storage/staging-collections-store.ts`
- `src/application/review-inbox.ts`
- `src/application/staging-promotion.ts`
- `src/application/staging-ai-review.ts`
- `src/features/review-inbox/ReviewInboxProvider.tsx`
- `src/features/library/LibraryWorkspace.tsx`
- `src/features/library/SavedLexiconAiReviewPanel.tsx`
- `src/features/exchange/staging-collections-i18n.ts`
- `src/features/exchange/StagingCollectionsWorkspace.tsx`
- `src/features/exchange/StagingPromotionAndAiPanel.tsx`
- `tests/browser/storage-harness.ts`
- `tests/e2e/shell.spec.ts`
- `tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts`
- `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts`
- `tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts`
- `tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts`
- `docs/product-design/tf-research-03-hardening/DELIVERY-REPORT.md`
- `docs/product-design/tf-research-03-hardening/FINDINGS-VERIFICATION-LEDGER.md`
- `docs/handoffs/CURRENT-STATE.md`
- `docs/product-design/tf-ai-01/DELIVERY-REGISTER.md`

---

## 3. Environment Limitations & Next Steps

1. **No Git remote / push from Studio:** Owner handles manual sync from Google AI Studio to GitHub `main`.
2. **`package-lock.json` absent in Studio container:** `npm run test:gate` passes subtest 4 (`1/4`) in Studio; full `4/4` lock/SRI gate + `npm audit` + full `111+`-test Playwright E2E suite must run in native GitHub Actions (`.github/workflows/termforge-native-qualification.yml`) after Owner syncs to `main`.
3. **Playwright binary version in Studio:** Local Chromium E2E runs used the container's pre-installed `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell` via a temporary `/tmp` config (cleaned up on exit; repo `playwright.config.ts` untouched).
4. **No live external AI calls / real data / R4:** Preserved throughout; `G4`/`G5`/`G6` remain unchanged.

---

## 4. Independent Review Closure (`INDEPENDENT-REVIEW-CLOSURE-DISPATCH.md` — `IC-01`–`IC-03` & Section 6)

**Reviewer Mode Disclosure:** Executed in Google AI Studio single-agent workspace with **documented adversarial self-review** (no separate subagent runtime invoked).

### Six-Cycle Refinement Summary (`IC-01`–`IC-03` + Section 6)
1. **Frame & Investigate:** Scoped strictly to `IC-01` (`FC-R01`), `IC-02` (`FC-R03`), `IC-03` (`FC-R02`), and Section 6 bounded adjacent shared-contract inspection (`LibraryWorkspace`, `ExtractionWorkspace`, `shared-terminology-review`, `review-inbox`), excluding Section 7 follow-ups (`SC-01`, `SC-02`, `UI-01`, `AX-01`, `MA-01`) and `AiReviewPanel` `M01`–`M06` modularization.
2. **Design & Adversarial Challenge:**
   - **`IC-01` Catch (Audit `recordIds` Order):** Initial switch logic checked `audit.recordIds[0]` for `exprId` on `addExpression` and `[decisionId, ...]` on `recordCurationDecision`; checking `src/domain/canonical-audit-ownership.ts` directly showed `addExpression` emits `[conceptId, exprId, provId]` and `recordCurationDecision` emits `[decisionId]` (with `conceptId` and `policyVersion` resolved independently from `snapshot.decisions`). Fixed `verifyAndDeriveCanonicalStagingBatchAttribution` so create, enrich (`addExpression` + `updateConceptMetadata`), and homonym override (`recordCurationDecision`) all validate against actual canonical audit tuples without false rejections.
   - **`IC-02` Three-Phase Lock-Free Confirmation:** `executeStagingPromotionPlan` verifies final `proposal.digest === approvedBatchEntry.batchPayloadDigest` after `reconcileSharedReviewBatchAgainstSnapshot`; if a clean reconciled proposal diverges from initial pre-commit digest, it releases the cooperative lock cleanly (Phase 1 -> Phase 2 unlocked `confirmBatchApproval(proposal)` -> Phase 3 re-lock + re-validate drift + persist single-batch manifest + apply). Declining or concurrent drift aborts with zero canonical/manifest writes.
   - **`IC-03` BroadcastChannel vs Queue Contention (Real Chromium E2E):** Multi-tab sync via `BroadcastChannel` automatically reconciles `storeEpoch` in idle tabs, whereas queueing `Tab 2 restoreCollections` and `Tab 1 saveCollection` concurrently behind a real `navigator.locks` exclusive hold reproduces exact FIFO serialization and `EPOCH_CONFLICT` fail-closed protection in IndexedDB (`tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts`).
   - **Section 6 Adjacent Catch (`LibraryWorkspace.tsx`):** `LibraryWorkspace::handleApproveAndSave` previously passed stale pre-reconcile `committedGroup` instead of the reconciled `proposalToCommit.payload` and omitted the pre-commit `snapshot` when calling `reviewInbox.registerApprovedCanonicalPlan` for multi-batch Batch 2+. Updated `LibraryWorkspace.tsx` so Batch 2 receipts recover cleanly via exact post-reconcile `ProposedChange.digest`. Other inspected Section 6 paths (`ExtractionWorkspace::handleApproveAndSave`, `filterUncommittedSharedReviewBatches`, `registerApprovedCanonicalPlan`, `recordCanonicalCommitReceipt`, `buildExpectedCanonicalOpSpecs`) were verified clean.

### Additional Files Created & Modified in Independent Review Closure
- **Created:**
  - `tests/unit/tf-research-03-independent-review-closure.test.ts` (`14` unit/integration tests across `IC-01`, `IC-02`, `IC-03`, and Section 6)
  - `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`2` real Chromium IndexedDB & Web Locks E2E tests for `IC-01` & `IC-03`)
- **Modified:**
  - `src/domain/staging-collections.ts`
  - `src/application/staging-promotion.ts`
  - `src/adapters/storage/staging-collections-store.ts`
  - `src/features/exchange/StagingPromotionAndAiPanel.tsx`
  - `src/features/exchange/StagingCollectionsWorkspace.tsx`
  - `src/features/library/LibraryWorkspace.tsx`
  - `tests/unit/tf-research-03-final-corrections.test.ts`
  - `docs/product-design/tf-research-03-hardening/DELIVERY-REPORT.md`
  - `docs/product-design/tf-research-03-hardening/FINDINGS-VERIFICATION-LEDGER.md`
  - `docs/product-design/tf-research-03-hardening/FINAL-CORRECTIONS-AND-REVIEW.md`

### Closure Verification Summary (Executed Locally)
- `npm run typecheck`: **PASS** (`0` errors)
- `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npm test`: **PASS** (`138/138` files, `727/727` tests; default Cloud Run env passes `134/138` files / `718/727` tests)
- `NODE_ENV=production npm run build`: **PASS** (Next.js `16.4.6` Turbopack)
- `npm run test:gate`: **PARTIAL (`1/4` PASS in Studio container; `package-lock.json` absent per Studio environment)**
- Real Chromium E2E (closure + adjacent specs): **PASS (`6/6` across 5 specs)**

---

## 5. Pre-Modularization Qualification (`PRE-MODULARIZATION-QUALIFICATION-DISPATCH.md` — `Q01`–`Q03`)

**Reviewer Mode Disclosure:** Executed in Google AI Studio main-synchronized workspace (`033137bb6922fa065d6931101658275a896dd3e9`) with **documented adversarial self-review** (no independent subagent runtime invoked; zero live AI calls, real data, or CodeScene metrics). See full register in `PRE-MODULARIZATION-QUALIFICATION-REPORT.md`.

### Six-Cycle Refinement Summary (`Q01`–`Q03`)
1. **Frame & Investigate:** Executed checkpoints `Q01`–`Q03` strictly before any `M01`–`M06` extraction out of `AiReviewPanel.tsx` (`4,328` lines), holding `M01`–`M06` and `AX-01`.
2. **Adversarial Challenges Resolved (`RED -> GREEN`):**
   - **`Q01-A` (`src/application/staging-promotion.ts` & Exchange UI):** Added strict historical row/field evidence & in-session payload tracking (`verifyRecordedStagingPromotionStatusAgainstSnapshot`, `staging-promotion-unverified-receipts-banner`) so altered working values and contradicted field claims refuse automatic attribution.
   - **`Q01-B` (`tests/browser/tf-research-03-q01b-harness.tsx`, `tf-research-03-independent-review-closure-idb.spec.ts`):** Added real executor crash/manifest IDB fault injection, `restoreCollections`-vs-promotion `navigator.locks`/`storeEpoch` CAS interleaving, and mounted changed-digest panel verification (confirming `definition` update on duplicate-`subjectFields` stops Batch 2 cleanly while `en-expression` commits cleanly).
   - **`Q02` (`SC-01`, `SC-02`):** Preserved 1:1 UTF-16 `turkishSurfaceLowercase` while introducing comparison-only `turkishComparisonKey` (`İstanbul` <-> `I\u0307stanbul`) and conservative `ambiguous-locale-separator` detection for ambiguous EN <-> TR numeric strings (`1,000` / `1.000`).
   - **`Q03` (`UI-01a`, `UI-01b`, `M01`/`M02`):** Reproduced genuine `UI-01a` and `UI-01b` stale async/context races RED in mounted Chromium; fixed at the `AiReviewPanel.tsx` owner boundary along with two genuine owner-boundary defects discovered during `M01`/`M02` characterization (omitted `maxGroupsPerPacket` in `planIsStale` / `runControlledExternalPlan`, and mid-batch `coveredTargetSignatures` shrinkage aborting/wiping active partial multi-packet ledgers, plus skipped result clearing on concurrent `authoritativeEvaluationContextKey` + `eligibleGroupsKey` commits).

### Pre-Modularization Verification Summary (Executed Locally After Final Code & Harness Edits)
- `npm run typecheck`: **PASS** (`0` errors)
- `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npm test`: **PASS (`138/138` files, `733/733` tests)**; default Cloud Run env passes **`134/138` files (`724/733` tests)** (`4` loopback-SIWC files / `9` tests fail with `403 LOCAL_SIWC_DISABLED`).
- `NODE_ENV=production npm run build` & `compile_applet`: **PASS** (`17/17` static pages + API routes).
- `npm run test:gate`: **PARTIAL (`1/4` PASS in Studio; `package-lock.json` absent in container)**.
- Real Chromium E2E: **`17/17` PASS** across core/regression 11-spec run (`tf-research-03-independent-review-closure-idb` `5/5`, `tf-research-03-q03-ai-panel` `3/3`, `tf-ai-01-g01`/`g03`/`g04`/`g05`, `s4`, `s6`, `s7`, `uxp04`, `uxp06`), **`7/7` PASS** on `s2-async-races` (`5/5`) + `tf-ai-01-provider-connectivity` + `tf-ai-01-settings-stability`, **`3/3` PASS** on `tf-ou01-semantic-interaction` (`NODE_ENV=production`), plus **`3/3` PASS** final re-verification of `tf-research-03-q03-ai-panel.spec.ts` after the final `tf-research-03-q03-ai-panel-harness.tsx` type fix.


