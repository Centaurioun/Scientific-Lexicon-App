# CS-W1 Reconciled Implementation Report (TF-CS-01-R2)

**Date:** 2026-12-09  
**Decision / Dispatch:** `TF-CS-01-R2` — `docs/product-research/05-codescene-post-hardening/CS-W1-RECONCILED-IMPLEMENTATION-DISPATCH.md`  
**Scope Executed:** **W1 ONLY** (`W1-00`, `W1-A`, `W1-B`, `W1-C`, `W1-D`, `W1-Q`). W2, W3, and W4 were **not** started.  
**Product Source Identity:** Google AI Studio workspace aligned to pinned baseline (`c4596377257f7ee20bae2d302445a5619e1f941b` product tree, 13,850 physical baseline lines across F11/F09/F03/F02/F08, `138` baseline unit files / `736` baseline unit tests).

---

## 1. Executive Disposition & Checkpoint Summary

| Checkpoint | Target / File | Disposition | Key Outcome & Evidence |
|---|---|---|---|
| **W1-00** | `tests/unit/tf-cs-01-w1-characterization.test.ts` + baseline audit | **COMPLETE** | Pinned all 5 W1 failure classes on unchanged baseline (`5/5` PASS before any production edit); baseline line counts, export inventories, and runtime import graph recorded. |
| **W1-A (RF-001)** | `src/application/staging-promotion.ts` (F11) | **COMPLETE** | Separated into 6 cohesive internal modules (`contracts`, `row-selection`, `expression-spec`, `approval`, `attribution`, `planning`). Deleted 74-line duplicated expression-spec loop in `planning.ts` via existing `deriveExpectedCreateExprSpecs`. Extracted `buildWorkingConceptTrackers` and `partitionRowBundlesIntoBatches`. Protected execution/recovery/reconciliation suffix (`56,979` chars from `isExistingStagingReceiptFullyVerified` to EOF) preserved byte-for-byte identical. All 25 public exports preserved. |
| **W1-B (RF-002)** | `src/application/shared-terminology-review.ts` (F09) | **COMPLETE** | Separated `planning-contracts.ts` and `canonical-planning.ts` with cohesive phases (`toLanguageUse`, `buildWorkingConceptPlanStates`, `planExistingConceptEnrichment`, `planNewConceptCreation`, `emitBoundedChangeBatches`). Protected `reconcileSharedReviewBatchAgainstSnapshot` suffix (`7,710` chars) and lines 1–1418 preserved byte-for-byte identical. All 21 public exports preserved. |
| **W1-C (RF-003)** | `src/adapters/storage/staging-collections-store.ts` (F03) | **COMPLETE** | Extracted `staging-collections-store-result.ts` and `staging-collections-allowlist.ts`. Unified duplicate ID-list closures (`validateIdList` + `validateManifestIdList`) into `validateAllowlistedIdList(prefix, val, label, maxItems)` preserving exact `'Promotion receipt'` vs `'pendingPromotionManifest'` prefixes and error messages; hoisted `validateExpectedOpsList`; decomposed `validateAndBuildAllowlistedCollection` into source, row, receipt, and manifest allowlist helpers. Protected `verifyCollectionIntegrityAsync` through `DexieStagingCollectionsStore` / `InMemoryStagingCollectionsStore` (`64,106` chars) preserved byte-for-byte identical. All 17 public exports preserved. |
| **W1-D (RF-02 & F08)** | `src/adapters/storage/review-inbox-store.ts` (F02), `src/application/review-inbox.ts` (F08) | **COMPLETE** | F02 split into `review-inbox-store-result.ts` and `review-inbox-validation.ts` preserving strict separation between write-side allowlist builders and read-side validators; `InMemoryReviewInboxStore` and `DexieReviewInboxStore` (`33,517` chars) preserved byte-for-byte identical; all 12 public exports preserved. F08 split into `review-inbox-projection-types.ts` and `review-inbox-projection.ts` decomposing `buildLatestReceiptMap` (exact `r.reviewObjective === activeObjective` / `r.updatedAtIso > existing.updatedAtIso` semantics), `projectSavedLexiconInboxItem`, `projectLiveEvaluationInboxItem`, `projectOrphanReceiptInboxItem`, and single-pass O(N) `computeSharedReviewInboxCounts`; protected receipt/reconciliation functions (`24,747` chars including JSDoc/section framing) and `filterSharedReviewInboxItems` (`2,554` chars) preserved byte-for-byte identical; all 13 public exports preserved. |
| **W1-Q** | Integrated Qualification | **PASS-LOCAL / PARTIAL-E2E** | Typecheck (`0` errors), full unit suite (`139/139` files, `741/741` tests PASS), isolated production build (`npm run build` / `next build` with TypeScript validation: **PASS**, `BUILD_EXIT=0`, 17/17 static pages + all dynamic API routes), export parity (`5/5` facades exact), cycle audit (`W1_CYCLES_COUNT=0`), and protected-body parity (`6/6` segments byte-for-byte identical) all PASS. Chromium E2E `tf-ai-01-g01-discover-journey.spec.ts` **PASSED (`20.3s`)** via preinstalled container Chromium (`1247`); `tf-ai-01-g03-integrated-review-and-idb.spec.ts` (multi-tab IndexedDB) triggered a `4096 MB` / `0` swap container OOM reset (`RPC::DEADLINE_EXCEEDED`), leaving 7/8 affected E2E specs unexecuted locally. `npm run test:gate` passed `1/4` locally (`3/4` fail due to unmounted `package-lock.json`). Native GitHub CI remains required. |

---

## 2. Source, Authority, and Dependency-Direction Map (DAG Verification)

Static AST/import verification across all 19 W1 modules (5 facades + 14 internal modules) confirmed **zero circular dependencies (`W1_CYCLES_COUNT=0`)**, no runtime imports back into any owner facade, and strict separation of trust authorities.

### Dependency Graph (Verified Edges)

- **F11 — Staging Promotion (`src/application/staging-promotion.ts`)**
  - `src/application/staging-promotion/contracts.ts` → `[]` *(leaf types & decision sets; type-only imports from domain/reconciliation)*
  - `src/application/staging-promotion/row-selection.ts` → `contracts.ts` *(language, freshness, provenance & 5-layer inspector helpers)*
  - `src/application/staging-promotion/expression-spec.ts` → `row-selection.ts` *(pure `deriveExpectedCreateExprSpecs` & provenance ref guard)*
  - `src/application/staging-promotion/approval.ts` → `contracts.ts` *(plan signature digest, backup proof predicate, approval verification; never invokes executor)*
  - `src/application/staging-promotion/attribution.ts` → `contracts.ts`, `expression-spec.ts`, `row-selection.ts` *(internal CS-A1a historical audit & immutable snapshot proof stages)*
  - `src/application/staging-promotion/planning.ts` → `approval.ts`, `contracts.ts`, `expression-spec.ts`, `row-selection.ts` *(planner working state, row selection, bundle partitioning, digest computation)*
  - `src/application/staging-promotion.ts` (facade) → `shared-terminology-review.ts`, `approval.ts`, `attribution.ts`, `contracts.ts`, `planning.ts`, `row-selection.ts` *(re-exports exact 25 public symbols; retains canonical executor, receipt reconciliation, recovery)*

- **F09 — Shared Terminology Review (`src/application/shared-terminology-review.ts`)**
  - `src/application/shared-terminology-review/planning-contracts.ts` → `[]` *(leaf contracts & internal planning state types; type-only imports)*
  - `src/application/shared-terminology-review/canonical-planning.ts` → `planning-contracts.ts` *(cohesive working-concept setup, enrichment branch, new-concept branch, bounded batch emission)*
  - `src/application/shared-terminology-review.ts` (facade) → `planning-contracts.ts`, `canonical-planning.ts` *(re-exports exact 21 public symbols; retains field evaluation, protected notation, snapshot reconciliation)*

- **F03 — Staging Collections Store (`src/adapters/storage/staging-collections-store.ts`)**
  - `src/adapters/storage/staging-collections-store-result.ts` → `[]` *(leaf `StagingStoreResult<T>` type)*
  - `src/adapters/storage/staging-collections-allowlist.ts` → `staging-collections-store-result.ts` *(pure allowlist validators, forbidden key scan, receipt/manifest sub-validators)*
  - `src/adapters/storage/staging-collections-store.ts` (facade) → `staging-collections-allowlist.ts`, `staging-collections-store-result.ts` *(re-exports exact 17 public symbols; retains Dexie & InMemory store classes, CAS, locks, quotas, export/recovery)*

- **F02 — Review Inbox Store (`src/adapters/storage/review-inbox-store.ts`)**
  - `src/adapters/storage/review-inbox-store-result.ts` → `[]` *(leaf `ReviewInboxStoreResult<T>` type)*
  - `src/adapters/storage/review-inbox-validation.ts` → `review-inbox-store-result.ts` *(distinct write allowlist builders & read row validators)*
  - `src/adapters/storage/review-inbox-store.ts` (facade) → `review-inbox-store-result.ts`, `review-inbox-validation.ts` *(re-exports exact 12 public symbols; retains Dexie & InMemory store classes, expiry, quotas, export)*

- **F08 — Review Inbox Projection (`src/application/review-inbox.ts`)**
  - `src/application/review-inbox-projection-types.ts` → `[]` *(leaf projection interface/union types)*
  - `src/application/review-inbox-projection.ts` → `review-inbox-projection-types.ts` *(projection helpers & single O(N) count pass)*
  - `src/application/review-inbox.ts` (facade) → `shared-terminology-review.ts`, `review-inbox-projection-types.ts`, `review-inbox-projection.ts` *(re-exports exact 13 public symbols; retains coverage receipts, snapshot reconciliation, filter function)*

---

## 3. Protected Bodies & Public Export Parity Verification

All 6 designated protected code regions inside the 5 facades were diffed directly against the backed-up baseline files (`100%` character-for-character equality verified via Node script before `/tmp` cleared on container reboot, and confirmed unchanged via file lengths and timestamps):

| Family | Protected Segment | Verified Char Length | Export Count Baseline → Post | Exact Symbol Match |
|---|---|---:|---:|---|
| **F11** | `isExistingStagingReceiptFullyVerified` .. EOF (`executeStagingPromotionPlan`, recovery, reconciliation) | `56,979` | `25` → `25` | `true` |
| **F09** | `reconcileSharedReviewBatchAgainstSnapshot` .. EOF | `7,710` | `21` → `21` | `true` |
| **F03** | `verifyCollectionIntegrityAsync` .. EOF (`DexieStagingCollectionsStore`, `InMemoryStagingCollectionsStore`, quotas, export/recovery) | `64,106` | `17` → `17` | `true` |
| **F02** | `InMemoryReviewInboxStore` .. EOF (`DexieReviewInboxStore`, export receipt) | `33,517` | `12` → `12` | `true` |
| **F08** | `uniqueStrings`..`buildCoverageIndexFromInbox` + `filterSharedReviewInboxItems` | `24,640` / `2,554` | `13` → `13` | `true` |

---

## 4. Genuine Duplication Removal vs. Structural Relocation Accounting

| Category | Specific Location | Action Taken & Future Maintenance Impact |
|---|---|---|
| **REMOVED DUPLICATION** | `F11`: `src/application/staging-promotion/planning.ts` (lines 960–1033 in baseline) vs `deriveExpectedCreateExprSpecs` (lines 2118–2203) | Deleted the 74-line inline candidate-ordering / language-use / duplicate-within-concept expression-spec loop in `buildStagingPromotionPlan` and replaced it with a direct call to the single shared helper `deriveExpectedCreateExprSpecs` in `expression-spec.ts`. Future changes to EN-first vs TR-first primary expression precedence or duplicate-within-concept checks now edit **1** pure function rather than keeping two copies synchronized. |
| **REMOVED DUPLICATION** | `F03`: `src/adapters/storage/staging-collections-allowlist.ts` (`validateIdList` at baseline lines 1247–1267 vs `validateManifestIdList` at baseline lines 1420–1444) | Unified the two identical ID-list validators into a single parameterized `validateAllowlistedIdList(prefix, val, label, maxItems)` while preserving the exact distinct error prefixes (`'Promotion receipt'` vs `'pendingPromotionManifest'`) and bounded lengths (`250` vs `STAGING_LIMITS.maxRowsPerCollection`). Future ID-list validation changes require editing **1** loop. |
| **DECOMPOSED (SAME COMPLEXITY, CLEANER PHASES)** | `F11` (`buildWorkingConceptTrackers`, `partitionRowBundlesIntoBatches`), `F09` (`buildWorkingConceptPlanStates`, `planExistingConceptEnrichment`, `planNewConceptCreation`, `emitBoundedChangeBatches`), `F03` (`validateCollectionSourcesAllowlist`, `validateCollectionRowsAllowlist`, `validatePromotionReceiptsAllowlist`, `validatePendingPromotionManifestAllowlist`, hoisted `validateExpectedOpsList`), `F08` (`buildLatestReceiptMap`, `projectSavedLexiconInboxItem`, `projectLiveEvaluationInboxItem`, `projectOrphanReceiptInboxItem`, `computeSharedReviewInboxCounts`) | Extracted monolithic loops into coherent phase helpers without inventing generic abstractions or altering control flow, error precedence, or mutability order. |
| **RELOCATED (NOT REDUCED)** | Internal type files (`contracts.ts`, `planning-contracts.ts`, `staging-collections-store-result.ts`, `review-inbox-store-result.ts`, `review-inbox-projection-types.ts`), `approval.ts`, `attribution.ts`, `review-inbox-validation.ts` | Cohesive domain/store concerns separated out of oversized facades to isolate edit surfaces and prevent unrelated edits in planning from touching approval, CS-A1a historical attribution, or storage allowlists. Complexity is **relocated**, not deleted; net imports and headers increased combined family physical lines. |

---

## 5. Exact Physical Line Counts (`\n` count) & Remaining Debt

| Family | File Path | Baseline Lines | Post-W1 Lines | Family Delta | Remaining Debt / Intentionally Held Seams |
|---|---|---:|---:|---:|---|
| **F11** | `src/application/staging-promotion.ts` *(facade + executor)* | 4,974 | 1,662 | — | `executeStagingPromotionPlan`, receipt recovery, and reconciliation remain unified in facade (`~1,506` lines) to avoid splitting transaction/CAS boundaries; `attribution.ts` internal proof stages (`1,321` lines) intentionally kept distinct between trusted payload vs immutable snapshot paths (baseline-ref `2826–2997`). |
| F11 internal | `src/application/staging-promotion/contracts.ts` | — | 229 | — | Leaf contracts & decision sets |
| F11 internal | `src/application/staging-promotion/row-selection.ts` | — | 369 | — | Row language/freshness/selection & inspector |
| F11 internal | `src/application/staging-promotion/expression-spec.ts` | — | 137 | — | Shared `deriveExpectedCreateExprSpecs` & provenance guard |
| F11 internal | `src/application/staging-promotion/approval.ts` | — | 505 | — | Plan digest signature, approval & backup proof verification |
| F11 internal | `src/application/staging-promotion/attribution.ts` | — | 1,321 | — | CS-A1a historical proof & op attribution |
| F11 internal | `src/application/staging-promotion/planning.ts` | — | 921 | — | `buildStagingPromotionPlan` + phase helpers |
| **F11 Subtotal** | **7 files** | **4,974** | **5,144** | **+170** | |
| **F09** | `src/application/shared-terminology-review.ts` *(facade)* | 2,537 | 1,663 | — | `buildSharedReviewEvaluationsFromDiscoverReview`, `verifyProtectedScientificNotation`, and `reconcileSharedReviewBatchAgainstSnapshot` retained intact; `makeProposal` vs staging `addFieldProposal` kept separate due to distinct assessment-only semantics. |
| F09 internal | `src/application/shared-terminology-review/planning-contracts.ts` | — | 70 | — | Planner & batch contract types |
| F09 internal | `src/application/shared-terminology-review/canonical-planning.ts` | — | 1,005 | — | Canonical planning phases & bounded batch emitter |
| **F09 Subtotal** | **3 files** | **2,537** | **2,738** | **+201** | |
| **F03** | `src/adapters/storage/staging-collections-store.ts` *(facade)* | 3,429 | 1,913 | — | `DexieStagingCollectionsStore`, `InMemoryStagingCollectionsStore`, export/recovery, and integrity checks intentionally kept intact without altering transaction/lock/CAS logic. |
| F03 internal | `src/adapters/storage/staging-collections-store-result.ts` | — | 9 | — | `StagingStoreResult<T>` leaf type |
| F03 internal | `src/adapters/storage/staging-collections-allowlist.ts` | — | 1,586 | — | Strict allowlist validation & reconstruction |
| **F03 Subtotal** | **3 files** | **3,429** | **3,508** | **+79** | |
| **F02** | `src/adapters/storage/review-inbox-store.ts` *(facade)* | 1,790 | 1,067 | — | RAM vs Dexie store methods, TTL purge, quota checks, and mode transitions preserved untouched. |
| F02 internal | `src/adapters/storage/review-inbox-store-result.ts` | — | 9 | — | `ReviewInboxStoreResult<T>` leaf type |
| F02 internal | `src/adapters/storage/review-inbox-validation.ts` | — | 747 | — | Distinct write allowlist builders vs read validators |
| **F02 Subtotal** | **3 files** | **1,790** | **1,823** | **+33** | |
| **F08** | `src/application/review-inbox.ts` *(facade)* | 1,120 | 730 | — | Receipt builders, canonical reconciliation, and inbox filter preserved intact. |
| F08 internal | `src/application/review-inbox-projection-types.ts` | — | 84 | — | Inbox projection types |
| F08 internal | `src/application/review-inbox-projection.ts` | — | 423 | — | Inbox projection phases & O(N) count pass |
| **F08 Subtotal** | **3 files** | **1,120** | **1,237** | **+117** | |
| **W1 Grand Total** | **5 facades → 19 files** | **13,850** | **14,450** | **+600** | Facade sizes dropped by `-6,815` lines (`13,850` → `7,035`); total family expanded `+600` lines from imports, re-export shims, and helper boundaries despite deleting ~74 lines in F11 planning and ~25 lines in F03 ID-list closures. |

---

## 6. Independent Characterization Evidence & Actual Execution Log

### New Independent Characterization Suite (`tests/unit/tf-cs-01-w1-characterization.test.ts` — 5/5 PASS baseline & post-W1)

1. **`1. Staging promotion planning, expression derivation, batch boundaries, and approval verification`** — Fixes clock/fixture IDs across a 2-source collection (`p53`, `interleukin-6`, `macrophage polarization`, `cytokine storm`), exercises `retain-distinct-concept` homonym override + `prepare-new-concept`, verifies exact `batchPayload.ops` count (`13`), literal op ordering (`createConcept`, `recordCurationDecision`, `addExpression`, `addExpression`), expression texts, deterministic `planDigest` & `batchPayloadDigest` repeatability, backup proof generation, approval signature verification, and tampered-digest fail-closed rejection.
2. **`2. Shared terminology review canonical planning: selective approvals, metadata coalescing, unattached skips, and revision sequencing`** — Verifies accepted `tr-expression` + rejected `concept-link` + metadata coalescing, skipped unattached metadata without primary expression, protected notation preservation (`CD4+`), revision sequencing, and exact op/proposal attribution.
3. **`3. Staging collections allowlist: forbidden keys, exact prefix error strings, and omitted optional property semantics`** — Verifies forbidden recursive key rejection, invalid ID list error precedence with distinct exact prefixes (`'Promotion receipt ...'` vs `'pendingPromotionManifest ...'`), and clean round-trip preserving explicitly omitted optional fields.
4. **`4. Review inbox store write-allowlist vs strict read validation separation and oversized fail-closed behavior`** — Verifies RAM store write sanitization/rejection without silent truncation (`OVERSIZED_VALUE`), receipts-only mode exclusion of pending proposals, forbidden key rejection, and strict read-validator separation.
5. **`5. Shared review inbox projection: receipt tie-breaking, outdated/result-not-retained classification, and single-pass counts`** — Verifies active-objective vs `updatedAtIso` tie-breaking, outdated generation detection, `result-not-retained` classification, Discover/orphan ordering, and exact single-pass counts.

### Exact Commands Executed After Final Code Changes

| Check | Exact Command | Observed Result |
|---|---|---|
| **TypeScript Typecheck** | `npm run typecheck` | **PASS** (`tsc --noEmit`, `0` errors) |
| **W1 Characterization Suite** | `npx vitest run tests/unit/tf-cs-01-w1-characterization.test.ts` | **PASS** (`1` file, `5/5` tests) |
| **All Focused W1 Domain/Adapter Suites** | `npx vitest run tests/unit/staging-mapping.test.ts tests/unit/staging-review.test.ts tests/unit/tf-cs-01-w1-characterization.test.ts` plus checkpoint runs on closure, final-corrections, G01, G02, G02/G03, G04, G05 suites | **PASS** (`100%` passing across every checkpoint & final sweep) |
| **Full Unit Suite** | `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx vitest run tests/unit --testTimeout=15000` | **PASS** (`139/139` test files, `741/741` tests passing in `41.62s` — exact `138`/`736` baseline + `1`/`5` new W1 characterization tests; Cloud Run env vars unset only per documented local-only SIWC convention) |
| **Isolated Production Build (`npm run build`)** | Dev server stopped (`NO_DEV_SERVER_RUNNING`, `2,793 MB` RAM free), then `rm -rf .next/dev/lock && sha256sum next-env.d.ts && timeout 120s env RAYON_NUM_THREADS=1 TOKIO_WORKER_THREADS=1 NODE_ENV=production NODE_OPTIONS="--max-old-space-size=1536" npm run build` | **PASS (`BUILD_EXIT=0`)** — `next build` (Next.js 16.4.6 Turbopack): `✓ Running next.config.ts took 76ms`, `✓ Compiled successfully in 12.9s`, `Finished TypeScript in 8.5s`, `✓ Generating static pages using 3 workers (17/17) in 1339ms`. All 28 static/dynamic routes built cleanly. Only 1 pre-existing Turbopack warning (`./src/server/local-model/local-model-filesystem.ts:410:20`, outside W1 scope). |
| **Generated `next-env.d.ts` Drift Check** | `sha256sum next-env.d.ts` before/after isolated `npm run build` | **INCIDENTAL BUILD REGENERATION OBSERVED, NOT HAND-EDITED** — Baseline: `0f70629890b72a0a82e91972cc032c04b658b26c265373cb711cf576bfbf8fcc`; immediately after `npm run build`: `1862ac4bbbc5192d4bf562161df66ea547ed3e67173100656ab606ae9797db2b` (Next.js updated generated `.next/dev/types/*.d.ts` imports); after container reset back to baseline workspace snapshot: `0f70629890b72a0a82e91972cc032c04b658b26c265373cb711cf576bfbf8fcc`. Never manually modified. |
| **Dependency Gate (`test:gate`)** | `npm run test:gate` | **1/4 PASS, 3/4 FAIL** — Pass: `all direct dependency and toolchain entry points resolve after npm ci` (`15.6ms`). Fail (3/4): `AssertionError: authoritative package-lock.json is missing` (`scripts/dependency-gate.test.mjs:28:10`). Expected in Google AI Studio where `package-lock.json` is unmounted; lockfile was **not** regenerated. |
| **Affected Chromium E2E — Step A (Default Environment)** | `timeout 300s env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx playwright test tests/e2e/tf-ai-01-g01-discover-journey.spec.ts tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts --workers=1` | **BLOCKED AT BROWSER LAUNCH (`BATCH1_EXIT=1`)** — Pinned `@playwright/test@1.65.1` looked for `/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`, whereas the Studio container preinstalls `chromium_headless_shell-1247` (`Error: browserType.launch: Executable doesn't exist`). No browser binary was downloaded or installed into project files. |
| **Affected Chromium E2E — Step B (Container Chromium `1247` via `/tmp/pw-browsers`)** | `mkdir -p /tmp/pw-browsers && ln -sfn /ms-playwright/chromium_headless_shell-1247 /tmp/pw-browsers/chromium_headless_shell-1255 && ln -sfn /ms-playwright/ffmpeg-1011 /tmp/pw-browsers/ffmpeg-1011 && timeout 240s env -u ... PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers npx playwright test tests/e2e/tf-ai-01-g01-discover-journey.spec.ts tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts --workers=1` | **1/8 PASSED, 7/8 BLOCKED BY SANDBOX OOM** — `tests/e2e/tf-ai-01-g01-discover-journey.spec.ts` **PASSED (`1/1`, `20.3s`)**. During `tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts` (multi-tab real IndexedDB + `next dev --webpack` on port `3100`), the `4096 MB` / `0` swap container hit OOM/stall (`RPC::DEADLINE_EXCEEDED`) and reset. Per stop rules, the failing container E2E run was not repeatedly restarted. The remaining 7 affected E2E specs (`tf-ai-01-g03-integrated-review-and-idb.spec.ts`, `tf-ai-01-g04-staging-collections-idb.spec.ts`, `tf-ai-01-g05-staging-review-promotion-idb.spec.ts`, `tf-research-03-independent-review-closure-idb.spec.ts`, `tf-research-03-q03-ai-panel.spec.ts`, `tf-research-03-m03-m06-ai-panel-parity.spec.ts`, `uxp06-review-data.spec.ts`) were **not completed locally** and are **not** claimed as passed. |

---

## 7. Self-Review, Remaining Limitations & Gate Status

1. **Scope Compliance Self-Review:** Verified that ONLY the 5 authorized baseline files, 14 authorized internal modules, `tests/unit/tf-cs-01-w1-characterization.test.ts`, and this report were modified/created. Zero edits were made to existing unit tests, E2E specs, `package.json`, `playwright.config.ts`, `next.config.ts`, schemas, CI workflows, UI components, or prior research reports. Temporary artifacts (`test-results/`, `playwright-report/`, `/tmp/pw-browsers`) are confirmed absent.
2. **No CodeScene Claim:** No predicted or post-refactor CodeScene Code Health score is claimed. Re-evaluation requires native Architect-controlled analysis on matched file families after Owner sync.
3. **Unresolved Environment Gates Pending Native CI:**
   - Native GitHub CI full run (`npm ci`, `4/4` `npm run test:gate` with authoritative `package-lock.json`, `npm run typecheck`, full `npm test` (`139+` files / `741+` tests), `npm run build`, and full `123` Chromium E2E suite including all 7 remaining W1-Q multi-tab/IDB/crash-recovery/AI-panel specs) is **required** before Owner acceptance or starting W2.
4. **Scientific / Policy / Release Gates Unchanged:**
   - G1 DOCX/PDF unqualified; G4 real-data NOT READY; G5 science NOT ESTABLISHED; G6 release NOT APPROVED.
5. **STOP:** W1 is complete within Studio's local verification envelope. **W2, W3, and W4 are not started.**

---

## 8. Architect Qualification Addendum — 2026-12-10 (Europe/Istanbul)

**Qualified product SHA:** `d2e1f99760fc62092c521f52e3b6530bd4f90bd6`. The original Studio implementation report above is retained as contemporaneous evidence; its pending native-environment items are superseded by the following verified native results.

### 8.1 Exact-source native evidence

[Native workflow #146](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48410632383) was executed twice on the identical product commit. Attempt 1 (job 148684927642) completed with 741/741 unit tests, 4/4 dependency gates, 2/2 performance tests, typecheck/build/audit/lock/source PASS, and 122/123 E2E tests. The sole failure was `tests/e2e/library-ui.spec.ts:82`: after entering PD in substring lookup, the test expected two concept cards and observed three within its 5-second assertion window. The failed test and direct Lexicon lookup implementation were not changed by W1. A timing or asynchronous state-update race is a hypothesis, not an established cause. No test, timeout, CI configuration, or product source was changed to obtain a pass.

[Attempt 2](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48410632383/attempts/2), job 148693851866, started 2026-12-09 21:47:41 UTC and completed 22:00:04 UTC (2026-12-10 01:00:04 Istanbul). Exact checkout was logged at 21:47:52 UTC. The job and workflow concluded SUCCESS: npm ci, dependency gates 4/4, 139/139 unit files, 741/741 unit tests (including W1's five new tests), TypeScript, production build, performance 2/2, Chromium E2E 123/123 (10.7m), all five real IndexedDB/Web Locks independent-review-closure cases, npm audit (zero vulnerabilities), final lock and tracked-source integrity. The previously failed Lexicon case passed in 4.5 seconds. The rerun is evidence of intermittent observed failure and successful exact-source requalification, not proof that the failure's root cause is resolved.

| Attempt | Artifact | SHA-256 | Size (bytes) |
|---|---|---|---:|
| 1 — FAIL | [16339416231](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48410632383/artifacts/16339416231) | b1e9d6bc464872e6b9c4fe75b919d8ef5a00174311fad2fb0489969e875a43af | 29430309 |
| 2 — PASS | [16338963072](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48410632383/artifacts/16338963072) | f5eef2dfae7934e6b50aecf230b5faa8036eb7de3278ef918f58d362a59c3f89 | 25177782 |

Both artifact identities, sizes and published SHA-256 digests were checked against the workflow logs and artifact metadata. The archives themselves and failed Playwright trace have not been independently opened or hashed. Artifact retention expires December 23, 2026 (21:46:20 UTC for attempt 1, 21:59:58 UTC for attempt 2). Preserve both attempts in the record; do not erase the failed run.

### 8.2 Source disposition and residual evidence requirement

Relative to `c4596377257f7ee20bae2d302445a5619e1f941b`, the W1 product diff is confined to five original modules, fourteen internal modules, one additive unit test file and the W1 report. Architect source comparisons confirmed the protected execution/recovery/store/receipt/filter regions, six attribution proof/finalization function bodies, and the original `deriveExpectedCreateExprSpecs` body remain unchanged. The planner now calls that unchanged helper with the selected field values rather than duplicating its candidate loop. Receipt and pending-manifest ID validation reuse a bounded helper with distinct context labels. Observed direct imports among the 19 W1 modules introduce no detected cycle. Studio's full export/cycle checks and pre-edit baseline test execution remain reported evidence; this review is not an independently executed whole-repository AST equivalence proof.

Physical family size is 13,850 to 14,450 lines (+600, 4.33%); the five original facades are 7,035 lines (-6,815, 49.21%). Count all moved modules in future comparisons. Actual CodeScene results remain unmeasured.

**W1-E1 — residual characterization evidence:** The first new test in `tests/unit/tf-cs-01-w1-characterization.test.ts` asserts literal primary expression texts, counts and partial operation ordering, but its digest assertions at approximately lines 401–413 validate hash format and repeatability between two executions of the planner. It does not assert a pre-refactor independently frozen literal digest or the complete ordered expression specification (including secondary expressions, roles and language uses). The unchanged shared helper, protected proof bodies, source review, five new tests and native passes provide substantial supporting evidence; they do not satisfy the full stronger independent-oracle requirement of the reconciled dispatch. No product regression has been demonstrated. Do not fabricate expected digest values by treating the refactored implementation as its own oracle. Preserve the requirement and address it with narrowly scoped, baseline-derived characterization evidence or an explicitly documented Owner-approved exception before W2 implementation. No need to repeat the W1 structural refactoring. If baseline execution is unavailable in Studio, state that limitation and use the pinned pre-refactor source and independently specified literal semantic expectations; do not claim complete digest parity without evidence.

**W1-N1 — intermittent Lexicon E2E:** Record attempt 1's failure as open diagnostic debt. Retain the existing test and timeout; if it recurs, inspect the preserved trace and exact search/update lifecycle under Systematic Debugging before any correction. Do not infer a W1 regression or a resolved root cause solely from these two runs.

### 8.3 Gate status and next decision

- W1 source publication: COMPLETE.
- Native engineering qualification for the exact product SHA: PASS (attempt 2), with attempt 1 retained.
- Architect bounded source review: acceptable for inspected scope; final W1 closure pending disposition of W1-E1. W1-N1 remains an observed intermittent failure, not a proven fix.
- Next: one meaningful post-W1 CodeScene comparison on the complete original/new module families and the same analysis scope, followed by W1-E1 disposition and a separately approved W2 dispatch. No further W1 structural changes or automatic W2–W4 execution.
- Scientific/real-data/live-provider/release/Owner acceptance remain distinct. G1/G4/G5/G6 and R4 restrictions unchanged.

This addendum changes documentation only and makes no new product qualification claim for its own documentation commit.

---

## 9. Architect CodeScene comparison — 2026-12-10

Reviewed eight Owner-opened tabs: before/after dashboards, latest system map, hotspot biomarkers, refactoring targets and three friction views (one selected features folder). Compare [job 8815675, Dec 9 20:48 GMT+3](https://codescene.io/projects/88667/jobs/8815675/results) against [job 8818635, Dec 10 01:29 GMT+3](https://codescene.io/projects/88667/jobs/8818635/results). Both dashboards show month scope; latest map uses the same displayed full-health/coverage ranges and zero minimum change threshold as the earlier recorded map. No analyzer settings changed by the Architect.

| Metric | Pre-W1 | Post-W1 | Delta |
|---|---:|---:|---:|
| Rounded dashboard average health | 6.2 | 6.4 | +0.2 |
| Hotspot health | 6.9 | 6.9 | 0 |
| System map files | 480 | 495 | +15 |
| Dashboard analyzed LoC | 183378 | 184996 | +1618 (+0.88%) |
| Red code (%) | 22.9 | 20.3 | -2.6 pp |
| Yellow code (%) | 56.6 | 59.3 | +2.7 pp |
| Green code (%) | 20.4 | 20.4 | 0 |
| Recommended targets / impacted files | 18 / 52 | 18 / 52 | unchanged |
| Hotspots / development effort (%) | 1.3 / 10.3 | 1.2 / 10.2 | -0.1 / -0.1 pp |
| File-level commit coupling entities | 47 | 49 | +2 |

The old map's more precise 6.23 is historical; latest observed system map displays 6.4, without further precision. Compare rounded dashboard values as shown. Red-code share fell approximately 11.35% relative to its previous share; the green share stayed constant. This is an aggregate positive signal, not proof of the elimination of specific debt or a literal migration of individual lines from one category to another. Analyzed file count +15 is consistent with 14 new internal modules and one additive test, but the latest opened views do not expose the analyzed commit SHA; exact-job source identity and full analyzer-configuration equivalence are not independently established here.

Latest biomarker cohort is unchanged from the prior recorded six-file cohort, including exact displayed scores and analyzed sizes: AiReviewPanel 4.036969521509208 / 2351 LoC / 24 commits; ExtractionWorkspace 4.232990468166825 / 2472 / 38; WritingQaWorkspace 5.001974926168563 / 1139 / 17; LibraryWorkspace 5.844700558297816 / 1240 / 28; locale-catalog 9.6882083290695 / 5721 / 36; localization E2E 10 / 339 / 17. Latest features folder health is 5.81; no matched prior value was retrieved for this folder. Local architectural opportunities remain unavailable because components are not configured. PR analysis remains pending. Neither the unchanged 18-target count nor the 49 coupling entities identifies a specific new runtime dependency or cycle.

**Measurement limits:** the opened maps do not expose the individual post-W1 values for all five original files and fourteen new modules. No comparable family-level weighted health, duplication, complexity, or precise new staging-promotion score is established. Source-family physical lines and actual protected-body/deduplication evidence remain as in sections 5 and 8, not substitutes for missing analyzed metrics. Avoid repeated per-file manual navigation or numerical targets as implementation gates.

**Decision:** retain the qualified W1 architecture; there is no score-based reason to reopen or roll it back. The comparative system measurement is recorded with limitations. W1-E1 remains an independent-oracle evidence requirement, W1-N1 an intermittent test observation. Resolve W1-E1 before W2 production edits (a test/evidence-only entry checkpoint in the next consolidated approved dispatch is preferable to another refactoring wave). W2 remains a separate source-grounded scientific reconciliation and QA scope under TF-CS-01-R2. No product/test/configuration change, fresh product test execution, new CodeScene job or full 19-file metric extraction was performed in this comparison. Native product qualification remains #146 attempt 2; prior documentation-only run 48416608335 has subsequently completed successfully. All existing scientific/release/provider gates remain unchanged.
