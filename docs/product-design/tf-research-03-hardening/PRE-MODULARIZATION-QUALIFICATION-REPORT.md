# TF-HARDEN-01 — Pre-Modularization Qualification Report (`Q01`–`Q03`)

**Date:** 2026-12-08  
**Dispatch Authority:** `docs/product-design/tf-research-03-hardening/PRE-MODULARIZATION-QUALIFICATION-DISPATCH.md`  
**Verified Main Baseline:** `033137bb6922fa065d6931101658275a896dd3e9` (native GitHub Actions run `48168849171`, workflow `#129`, job `147841000322`: `138/138` unit files, `727/727` unit tests, `113/113` real Chromium E2E, `4/4` dependency gate, `2/2` perf, typecheck, production build, audit 0 vulnerabilities, artifact `16223126131`)  
**Reviewer Mode Disclosure:** Executed in Google AI Studio main-synchronized single-agent workspace with **documented adversarial self-review** and local Six-Cycle Iterative Refinement. No separate subagent runtime was invoked; no CodeScene metrics or native CI results were fabricated.

---

## 1. Separate Gate & Delivery Statuses

- **STUDIO IMPLEMENTED & LOCALLY VERIFIED (`Q01`–`Q03`):** `YES`
- **SOURCE PUBLISHED (`main`):** `PENDING OWNER SYNC` (Google AI Studio has no `.git` remote access; Owner syncs to `main` manually)
- **NATIVE CI QUALIFIED:** `PENDING` (Requires exact-head `.github/workflows/termforge-native-qualification.yml` run after Owner sync, including authoritative `package-lock.json` `4/4` gate and full `113+`-test native Playwright E2E suite)
- **ARCHITECT ACCEPTANCE:** `PENDING`
- **LIVE PROVIDER VERIFIED:** `NOT RUN / SEPARATE` (Synthetic/mocked transports only; zero live API calls, paid usage, or model downloads)
- **`G1` / `G4` / `G5` / `G6` STATUS:** `G1` preserved; `G4` `NOT READY` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`, `combinedCrossStoreDestructiveRestoreEnabled = false`); `G5` `NOT ESTABLISHED`; `G6` `NOT APPROVED`
- **MODULARIZATION (`M01`–`M06`) & `AX-01` HOLD:** `PRESERVED` — Zero extracted subcomponents created in `src/features/extraction/`.

---

## 2. Six-Cycle Iterative Refinement Decision Register

1. **Cycle 1 — Frame (Intent & Boundaries):**
   - Settle the retained `IC-01` historical row/field evidence questions and real executor crash/lock-interleaving browser tests (`Q01-A`, `Q01-B`).
   - Reproduce or refute `SC-01` (locale numeric ambiguity) and `SC-02` (Turkish composed/decomposed dotted-I equivalence) with end-to-end QA/advisory evidence and apply only minimal contract-safe fixes (`Q02`).
   - Test `AiReviewPanel::handleRunLocalPrioritizer` (`UI-01a`) and `AiReviewPanel::handleImportResponseJson` (`UI-01b`) under controlled async deferral/context switches and capture the static characterization baseline for upcoming `M01`/`M02` extractions (`Q03`), holding `M01`–`M06` decomposition.
2. **Cycle 2 — Investigate (Authority Boundaries):**
   - Audited `verifyAndDeriveCanonicalStagingBatchAttribution` (`src/application/staging-promotion.ts`) and confirmed that local decision/row checksums and `buildStagedImportProvenanceRef` could match altered staging rows without independent in-session proof when imported collection metadata (`rowOutcomes` / `expectedOps[].rowId`) or subsequent canonical/staging edits occurred.
   - Audited `src/application/turkish-tokenizer.ts`, `src/application/turkish-morphology.ts`, and `src/application/writing-qa-bilingual.ts`, confirming decomposed `I\u0307` split across token/lowercase boundaries and bare numeric surface checks conflated ambiguous `1,000` / `1.000` across EN <-> TR.
   - Mounted real `<AiReviewPanel>` in Chromium and reproduced genuine `RED` races on both `UI-01a` and `UI-01b`, plus three owner-boundary state bugs during `M01`/`M02` characterization (`maxGroupsPerPacket` omission in `planIsStale` / `runControlledExternalPlan`, mid-batch `coveredTargetSignatures` shrinkage aborting/wiping active multi-packet ledgers, and `authoritativeEvaluationContextKey` clearing being skipped when `eligibleGroupsKey` superseded `refreshPacketPlan` in the same commit).
3. **Cycle 3 — Diverge (Options & Chosen Invariants):**
   - **Q01-A:** Rather than adding new persisted canonical schema/provenance fields (forbidden by contract), added strict historical field/value attribution (`deriveExactAuthorizedOperationSpecs` / `buildTrustedCurrentSessionRowDigest` / `verifyRecordedStagingPromotionStatusAgainstSnapshot`), checking canonical expression/metadata/decision evidence, in-session trusted payload tracking, and fail-closed classification (`resolvedAttributedRowIds` vs `unresolvedHistoryOnlyRowIds` + `tag-amber` UI warning).
   - **Q02:** Added comparison-only `turkishComparisonKey` (leaving width-preserving UTF-16 `turkishSurfaceLowercase` intact for offset spans) and conservative bilingual locale-ambiguity flagging (`ambiguous-locale-separator`) without converting, rounding, or silently normalizing canonical text.
   - **Q03:** Fixed stale/unmount/plan-freshness guards directly at the `AiReviewPanel` owner boundary using monotonic `localReviewSeqRef`, `importResponseSeqRef`, `isMountedRef`, frozen `coveredTargetSignaturesState` (`planCoverageTriggerKey`), and full post-await live identity checks without creating a replacement controller or splitting components.
4. **Cycle 4 — Challenge (Adversarial Self-Review Catches):**
   - Caught duplicate `subjectFields` metadata normalization nuance during `Q01-B (3)` real mounted browser execution: modifying `definition` on a concept with duplicate `subjectFields` triggers `updateConceptMetadata` whose canonical deduplication alters the reconciled digest, causing Batch 2 to stop cleanly (proven independently vs clean `en-expression` Batch 2 commit).
   - Caught Vite 8 `oxc` emitting `jsxDEV` in harness bundles under Studio `NODE_ENV=development`; pinned `oxc: { jsx: { runtime: 'automatic', development: false } }` inside Q01-B and Q03 test harness builders without modifying production build config.
   - Caught genuine mid-batch ledger-wipe bug in `AiReviewPanel.tsx` when `syncSharedEvaluations` marked Packet 2 covered while Packet 1 was `'unknown'` and Packet 3 `'pending'`, triggering `refreshPacketPlan()` + `controller.invalidateAndAbort()`. Resolved cleanly with frozen queue snapshot `activeQueueCoveredSignatures` synced on `planCoverageTriggerKey` transitions.
   - Caught skipped result clearing when `authoritativeEvaluationContextKey` and `eligibleGroupsKey` fired in the same React commit (`seq = N+1` returned `null` for `seq = N`). Moved clearing synchronously into `authoritativeEvaluationContextKey` effect.
5. **Cycle 5 — Refine (Proportional Verification):**
   - Re-ran discriminating RED -> GREEN checks on every fixed unit and Chromium browser invariant; kept test helpers clean and `typecheck`-clean (`GroundedAiRelationProposal.fromPreferredLabel` / `toPreferredLabel` fix verified by both `npm run typecheck` and subsequent Chromium E2E re-run).
6. **Cycle 6 — Reconcile (Final Truthful Ledger):**
   - Reconciled all exact file paths, counts, Studio limitations (`package-lock.json` absent -> `1/4` `test:gate`; Cloud Run env vars requiring unset for loopback SIWC tests; temporary `/tmp` Playwright config removed after execution), and M01/M02 parity observations.

---

## 3. Checkpoint Dispositions (`Q01`–`Q03`)

| Checkpoint / Item | Status Label | Baseline / Observed RED (or Protection) | Bounded Implementation / Resolution | Verification Evidence |
|---|---|---|---|---|
| **Q01-A** Historical row-content & selected-field binding | **FIXED AND VERIFIED (LOCAL)** | Recomputed mutable row checksums / forged `rowOutcomes` / altered working fields or mismatched metadata (`definition`, `subjectFields`) could not be independently separated from authentic in-session approvals without canonical audit + field/value binding | Hardened `verifyAndDeriveCanonicalStagingBatchAttribution` and added `verifyRecordedStagingPromotionStatusAgainstSnapshot` in `src/application/staging-promotion.ts`; added in-session payload tracking & `staging-promotion-unverified-receipts-banner` (`tag-amber`) in `src/features/exchange/StagingCollectionsWorkspace.tsx` and `src/features/exchange/StagingPromotionAndAiPanel.tsx` | `tests/unit/tf-research-03-independent-review-closure.test.ts` (`18/18`, `+4` discriminating Q01-A tests covering altered working values, create/add-expression vs metadata-only enrich, contradicted claimed fields, missing freshness fields, and untrusted import vs in-session receipt parity) |
| **Q01-B (1)** Real executor interruption after canonical apply & before receipt write | **FIXED AND VERIFIED (LOCAL)** (Test harness addition; executor invariant confirmed intact) | Prior native test reconstructed pre-commit manifest artificially from post-commit receipt | Added `tests/browser/tf-research-03-q01b-harness.tsx` + `Q01-B (1)` in `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` driving real `executeStagingPromotionPlan` over real IndexedDB with fault-injected `persistCollectionUpdate` failure after canonical commit; observed persisted `pendingPromotionManifest`, committed canonical digest, absent receipt, database close/reopen, and zero-replay auto-recovery | `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`Q01-B (1)` PASS in Chromium, `14.9s`) |
| **Q01-B (2)** Deterministic same-origin `restoreCollections` vs promotion critical section | **VERIFIED (LOCAL)** (No defect in lock/CAS invariant) | Prior test exercised `restoreCollections` vs `saveCollection` only | Added `Q01-B (2)` in `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` testing real `restoreCollections` vs `executeStagingPromotionPlan` critical section with real `navigator.locks` and authoritative `storeEpoch` CAS (`EPOCH_CONFLICT` abort before stale write/apply; collection integrity & zero stale canonical commit) | `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`Q01-B (2)` PASS in Chromium, `6.9s`) |
| **Q01-B (3)** Mounted `StagingPromotionAndAiPanel` changed-digest stop & re-preview behavior | **VERIFIED (LOCAL)** (No defect in panel behavior) | Needed direct mounted UI verification that caller supplies `planApproval` (not `confirmBatchApproval`), halts Batch 2 on changed digest, preserves Batch 1, clears stale approval, and rebuilds cleanly | Added `Q01-B (3)` in `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` using mounted real `StagingPromotionAndAiPanel`; verified Batch 1 preserved, stale approval cleared, and rebuilt remaining plan committed (`en-expression` path). Observed real parity nuance: updating `definition` on duplicate-`subjectFields` concept emits `updateConceptMetadata` whose canonical deduplication stops Batch 2 cleanly | `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`Q01-B (3)` PASS in Chromium, `4.5s`) |
| **Q02 (`SC-01`)** Locale-sensitive numerical ambiguity | **FIXED AND VERIFIED (LOCAL)** | Reproduced RED: identical surface `1,000` (and `1.000`) between EN <-> TR silently equated `1,000 === 1,000` (`numericMismatch: false`) despite conventional 1,000 vs 1.000 locale ambiguity | Updated `extractNumericTokens` and bilingual comparison in `src/application/writing-qa-bilingual.ts` to emit conservative `ambiguous-locale-separator` human-review warnings for identical ambiguous EN <-> TR grouped/decimal surfaces (`1,000`, `1.000`, negatives, percentages) while preserving unambiguous `0.05` <-> `0,05`, `45%` <-> `%45`, same-language equality, protected IDs (`p53`, `HLA-B27`, `CD4+`), and exact UTF-16 spans; complex non-tokenized numeric shapes remain explicitly outside bounded tokenizer claims | `tests/unit/writing-qa-bilingual.test.ts` (`3/3` PASS) + `tests/e2e/s6-writing-qa.spec.ts` PASS (`25.1s`) |
| **Q02 (`SC-02`)** Turkish canonical Unicode equivalence | **FIXED AND VERIFIED (LOCAL)** | Reproduced RED: decomposed `I\u0307stanbul` failed lexical advisory match against composed `İstanbul` and corrupted UTF-16 alignment when naive `.normalize('NFC')` altered string length | Exported comparison-only `turkishComparisonKey` in `src/application/turkish-tokenizer.ts` keeping 1:1 UTF-16 `turkishSurfaceLowercase` untouched for offsets; wired into `src/application/turkish-morphology.ts` & `findTurkishCaseInsensitiveLexicalMatches` (`src/application/writing-qa-bilingual.ts`) in both directions | `tests/unit/writing-qa-bilingual.test.ts`, `tests/unit/turkish-tokenizer.test.ts`, `tests/unit/turkish-morphology.test.ts`, `tests/e2e/s7-turkish-advanced.spec.ts` (`13.4s`) PASS |
| **Q03 (`UI-01a`)** `handleRunLocalPrioritizer` async identity & unmount races | **FIXED AND VERIFIED (LOCAL)** | Reproduced genuine RED: delayed local completion from Context A published banner/workbench into Context B (`ai-review-status-banner` count `1`), and same-commit `authoritativeEvaluationContextKey` + `eligibleGroupsKey` skipped clearing stale evaluations | Added `isMountedRef`, `localReviewSeqRef`, full live identity revalidation in `handleRunLocalPrioritizer`, stale-clear on context switch (`authoritativeEvaluationContextKey`), and frozen `activeQueueCoveredSignatures` in `src/features/extraction/AiReviewPanel.tsx`. Preserved hidden-drawer same-context completion (`setDrawerHidden(true)`), rejected field decision immunity against superseded calls, and true unmount discard | `tests/e2e/tf-research-03-q03-ai-panel.spec.ts` (`UI-01a` PASS in Chromium, `3.5s` post-final edit) |
| **Q03 (`UI-01b`)** `handleImportResponseJson` stale/deferred `refreshPacketPlan` races | **FIXED AND VERIFIED (LOCAL)** | Reproduced genuine RED (2 bugs): (1) switching Context A -> Context B with identical `snapshot` while Context B's plan was pending allowed import against Context A's stale `packetPlan`; (2) deferred `refreshPacketPlan` when `packetPlan === null` lacked post-await live identity/sequence/freshness re-verification | Hardened `handleImportResponseJson` & `refreshPacketPlan` in `src/features/extraction/AiReviewPanel.tsx` (`importResponseSeqRef`, pre-use `isDiscoverAiPacketPlanFresh`, deferred plan refresh if stale/null, post-await `isMountedRef` / sequence / full live identity / plan freshness / `runId` & `sourceTextDigest` verification, and `handleDownloadPacketJson` / `handleCopyProviderPrompt` staleness guards). Verified positive same-context partial import (omitted groups accounted, zero canonical writes) & digest mismatch rejection | `tests/e2e/tf-research-03-q03-ai-panel.spec.ts` (`UI-01b` PASS in Chromium, `2.3s` post-final edit) |
| **Q03 (`M01` & `M02`)** Mounted Packet Inspector & Status View baseline + bonus `planIsStale` / ledger-wipe fixes | **FIXED & CHARACTERIZED (LOCAL)** | Found & fixed two genuine owner-boundary bugs: (1) missing `maxGroupsPerPacket: effectiveMaxGroupsPerPacket` in `planIsStale` & `runControlledExternalPlan` marked valid non-`'auto'` packet plans falsely `Stale` against Gemini; (2) `setCoveredTargetSignatures` updating `eligibleGroupsKey` mid-batch aborted multi-packet external runs and wiped partial ledgers (`Unknown: 1`, `Succeeded: 1`, `Partial`). Characterized M01 & M02 DOM/callback baseline without splitting files | Fixed `planIsStale`, `runControlledExternalPlan`, and `coveredTargetSignaturesState` (`activeQueueCoveredSignatures`) in `src/features/extraction/AiReviewPanel.tsx`; created `tests/browser/tf-research-03-q03-ai-panel-harness.tsx` + `tests/e2e/tf-research-03-q03-ai-panel.spec.ts` covering M01 (3-packet selector, JSON preview, clipboard prompt, Playwright download, count-shrink clamping, EN/TR checks) and M02 (Ready/Pending/Unknown/Failed/Retry-Failed/Continue-Remaining/Local/Staged/Pending Commit/Cancel/Committed) | `tests/e2e/tf-research-03-q03-ai-panel.spec.ts` (`M01 & M02` PASS in Chromium, `2.9s` post-final edit) |

---

## 4. Intentional Behavior Changes vs Parity Observations (M01–M06 Pre-Modularization Baseline)

### Intentional Correctness Changes (Keep Locked During Future Refactor)
1. **Stale async local review & manual JSON import isolation (`AiReviewPanel.tsx`):** `handleRunLocalPrioritizer` and `handleImportResponseJson` refuse to publish when run, text, snapshot, scope/eligible targets, model, provider, connectionMode, objective, deepReview, refinementInstruction, researchField, sourceLanguage, sessionEpoch, or mount state changed across `await`.
2. **Authoritative context invalidation (`AiReviewPanel.tsx`):** `evaluatedReview`, `sharedEvaluations`, `reviewOriginMode`, selections, and status/error banners clear synchronously on `authoritativeEvaluationContextKey` transition even if `eligibleGroupsKey` supersedes `refreshPacketPlan` in the same commit.
3. **Packet-cap plan freshness (`AiReviewPanel.tsx`):** Changing `Groups per Packet` (e.g. `'1'`) produces fresh (non-stale) external packet plans (`maxGroupsPerPacket: effectiveMaxGroupsPerPacket`).
4. **Mid-batch ledger stability (`AiReviewPanel.tsx`):** Completing an individual packet during an active/partial multi-packet review preserves the batch's `eligibleGroups`, in-flight `controllerRef` execution, and partial ledger counts (`Unknown`, `Failed`, `Partial`, `Succeeded`) until context/scope/replan triggers (`planCoverageTriggerKey`) rebuild the next batch plan.

### Captured Parity Observations (Preserve As-Is When Extracting M01/M02 Unless Separate i18n Task Dispatched)
1. **`M01` Packet Inspector Locale Behavior:** Under `locale === 'tr'`, button/label catalog entries (`aiReview.inspectPacket`, `aiReview.hidePacket`, `aiReview.validateJson`, `aiReview.copy`, `aiReview.export`) localize cleanly, while hardcoded strings inside the Packet Inspector body (`"Packet:"`, `"Packet X of Y (Z groups)"` `<option>` text, and `"Import Structured Response JSON (DiscoverAiReviewResponseV1):"`) remain English in current production code.
2. **`M02` Continue-Remaining Visibility Condition:** `ai-review-continue-remaining-btn` renders only when `coverageSummary.pendingCount > 0 && coverageSummary.reviewedCount > 0`. When prior packets ended solely in `'unknown'` or `'failed'` (`reviewedCount === 0`), the active button to advance remaining pending packets is `invoke-external-ai-provider-btn` (`'start-or-resume'`).
3. **Local Review Default-Selected Count Behavior:** Unmatched terms evaluated by `runCompleteLocalRuleReview` initialize with `suitability.humanDecision = 'keep-for-lexicon'` and primary `en-expression` `humanDecision = 'accept'`, so `Decided:` begins equal to the default-selected target count (and `shared-review-bulk-reset-btn` resets actionable fields to `'pending'`).

### Remaining Parity Scenarios Deferred to Later `M03`–`M06` Extraction Checkpoints
- Multi-packet pause-after-current-packet (`ai-review-pause-after-packet-btn`), cancel-remaining (`ai-review-cancel-remaining-btn`), and consented retry-unknown (`ai-review-retry-unknown-btn` execution).
- Full inline field editing (`shared-review-field-edit-*`), defer/reject interactions across all 5 field kinds, bulk-by-field actions, and diff-preview skipped-unattached invariants (`M03`–`M04`).
- Full ChatGPT SIWC access-mode switching, Connection Settings toggle, and Scope/Objective/Filter/Cap parity (`M05`–`M06`), integrated end-to-end against `ExtractionWorkspace.tsx`.

---

## 5. Exact Studio Verification Ledger (`PRE-MODULARIZATION` Final Run)

| Check | Exact Command | Outcome | Scope & Environment Limitations |
|---|---|---|---|
| TypeScript Typecheck | `npm run typecheck` | **PASS (`0` errors)** | Clean across all `src/` and `tests/` files (`tsc --noEmit`). |
| Full Unit Test Suite (Non-Cloud-Run Env) | `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npm test` | **PASS (`138/138` files, `733/733` tests)** | `+6` net unit tests over `033137bb` baseline (`727 -> 733`). Default container `npm test` (with `K_SERVICE` set) passes **`134/138` files (`724/733` tests)**, failing only the `4` loopback-SIWC test files (`9` tests returning `403 LOCAL_SIWC_DISABLED`). |
| Dependency & Lock Gate | `npm run test:gate` | **PARTIAL (`1/4` PASS in Studio)** | Subtest 4 (`all direct dependency and toolchain entry points resolve`) **PASS**. Subtests 1–3 fail with `authoritative package-lock.json is missing` because `package-lock.json` is omitted in Studio snapshot. Full `4/4` gate + `npm audit` run in native GitHub Actions. |
| Production Build | `NODE_ENV=production npm run build` + `compile_applet` | **PASS (`17/17` static pages + API routes)** | Next.js `16.4.6` Turbopack clean (`1` pre-existing warning on dynamic FS path in `local-model-filesystem.ts`). |
| Real Chromium E2E — Q01/Q02/Q03 & Adjacent Regression Suite | `npx playwright test --config=/tmp/pw-q-verify.config.mjs ...` (pre-installed `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell`, `http://127.0.0.1:3000`; temp `/tmp` config & output deleted after run) | **PASS (`27/27` across 19 spec executions)** | Core 11-spec run (**`17/17` PASS**, `4.6m`): `s4-enrichment-review`, `s6-writing-qa`, `s7-turkish-advanced`, `tf-ai-01-g01-discover-journey`, `tf-ai-01-g03-integrated-review-and-idb`, `tf-ai-01-g04-staging-collections-idb`, `tf-ai-01-g05-staging-review-promotion-idb`, `tf-research-03-independent-review-closure-idb` (`5/5`: IC-01, IC-03, Q01-B (1), Q01-B (2), Q01-B (3)), `tf-research-03-q03-ai-panel` (`3/3`: UI-01a, UI-01b, M01/M02), `uxp04-discover`, `uxp06-review-data`. Additional 3-spec run (**`7/7` PASS**): `s2-async-races` (`5/5`), `tf-ai-01-provider-connectivity`, `tf-ai-01-settings-stability`. Semantic run (`NODE_ENV=production` required in Studio shell due to Vite 8 `oxc` `jsxDEV`): `tf-ou01-semantic-interaction` (**`3/3` PASS**). Final post-harness-typefix re-verification of `tf-research-03-q03-ai-panel.spec.ts`: **`3/3` PASS** (`10.2s`). Remaining native specs (`~118+` total E2E matrix) run in GitHub Actions after Owner sync. |

---

## 6. Files Created & Modified in Pre-Modularization Qualification (`Q01`–`Q03`)

- **Created:**
  - `tests/browser/tf-research-03-q01b-harness.tsx`
  - `tests/browser/tf-research-03-q03-ai-panel-harness.tsx`
  - `tests/e2e/tf-research-03-q03-ai-panel.spec.ts`
  - `docs/product-design/tf-research-03-hardening/PRE-MODULARIZATION-QUALIFICATION-REPORT.md`
- **Modified:**
  - `src/application/staging-promotion.ts`
  - `src/features/exchange/StagingCollectionsWorkspace.tsx`
  - `src/features/exchange/StagingPromotionAndAiPanel.tsx`
  - `src/application/turkish-tokenizer.ts`
  - `src/application/turkish-morphology.ts`
  - `src/application/writing-qa-bilingual.ts`
  - `src/features/extraction/AiReviewPanel.tsx` (`4,328` lines; single-owner preserved)
  - `tests/unit/tf-research-03-independent-review-closure.test.ts` (`18` tests)
  - `tests/unit/writing-qa-bilingual.test.ts` (`3` tests)
  - `tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts` (`5` tests)
  - `docs/product-design/tf-research-03-hardening/DELIVERY-REPORT.md`
  - `docs/product-design/tf-research-03-hardening/FINDINGS-VERIFICATION-LEDGER.md`
  - `docs/product-design/tf-research-03-hardening/FINAL-CORRECTIONS-AND-REVIEW.md`
