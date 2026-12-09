# TF-HARDEN-01 — Behavior-Preserving `AiReviewPanel` Modularization Report (`M01`–`M06`)

**Date:** 2026-12-09  
**Dispatch Authority:** `docs/product-design/tf-research-03-hardening/AI-REVIEW-PANEL-MODULARIZATION-DISPATCH.md`  
**Verified Pre-Extraction Baseline:** `a2d93ac1fd247455e9c9b44f119436f1ba497ea1` (native GitHub Actions run `48185609392`, workflow `#131`, job `147899718165`: `138/138` unit files, `733/733` unit tests, `119/119` real Chromium E2E, `4/4` dependency gate, `2/2` perf, typecheck, production build, audit `0` vulnerabilities, artifact `16229443939`)  
**Reviewer Mode Disclosure:** Executed sequentially across `M01`–`M06` in the Google AI Studio main-synchronized single-agent workspace with **documented adversarial self-review** and Six-Cycle Iterative Refinement. No separate subagent runtime was invoked; no CodeScene scores, Git commits, or native CI passes were fabricated.

---

## 1. Separate Gate & Delivery Statuses

- **STUDIO IMPLEMENTED & LOCALLY VERIFIED (`M01`–`M06`):** `YES`
- **SOURCE PUBLISHED (`main`):** `YES` — Owner sync verified at [`8992d9497c436b867465b6c8dbbdb337bc79a32a`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/8992d9497c436b867465b6c8dbbdb337bc79a32a).
- **NATIVE CI QUALIFIED:** `YES` — [native run 48313854722](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48313854722) passed on [`8992d9497c436b867465b6c8dbbdb337bc79a32a`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/8992d9497c436b867465b6c8dbbdb337bc79a32a) (733/733 unit, 123/123 Chromium E2E, 4/4 gate).
- **FINAL INDEPENDENT CODE REVIEW:** `COMPLETE` — Owner-supplied Codex report identifies no release-blocking code regression.
- **ARCHITECT ACCEPTANCE:** `PENDING FINAL CLOSURE` — CodeScene comparison and final decision remain.
- **LIVE PROVIDER VERIFIED:** `NOT RUN / SEPARATE` (Mock/synthetic transports only; zero live API calls, paid usage, or model downloads)
- **`G1` / `G4` / `G5` / `G6` STATUS:** `G1` preserved; `G4` `NOT READY` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`, `combinedCrossStoreDestructiveRestoreEnabled = false`); `G5` `NOT ESTABLISHED`; `G6` `NOT APPROVED`

---

## 2. Physical Line Counts & Architecture Invariants

| Module | Role | Pre-Extraction Lines | Post-Extraction Lines |
|---|---|---|---|
| `src/features/extraction/AiReviewPanel.tsx` | **Single State, Ref, Effect, Policy & Handler Owner** | `4,328` | `2,557` |
| `src/features/extraction/ai-review/DiscoverAiReviewPacketInspector.tsx` | `M01`: Controlled Packet Inspector & JSON Import View | — | `98` |
| `src/features/extraction/ai-review/DiscoverAiReviewStatusView.tsx` | `M02`: Controlled Coverage Bar & Lifecycle/Human Status View | — | `267` |
| `src/features/extraction/ai-review/SharedReviewTargetTable.tsx` | `M03a`: Controlled Shared Terminology Review Table & Filter Strip | — | `620` |
| `src/features/extraction/ai-review/SharedReviewApplicationBar.tsx` | `M03b`: Controlled Canonical Staging/Apply Summary & Diff Preview Bar | — | `164` |
| `src/features/extraction/ai-review/DiscoverAiRecommendationResults.tsx` | `M04`: Controlled Legacy Quick-Approval Bar, Table & Missing Terms | — | `219` |
| `src/features/extraction/ai-review/DiscoverAiReviewScopeProviderControls.tsx` | `M05`: Controlled Left-Card Scope, Objective, Provider & Quick-Send View | — | `570` |
| `src/features/extraction/ai-review/DiscoverAiReviewPacketControls.tsx` | `M06`: Controlled Right-Card Transmission Preview & Batch Execution View | — | `348` |
| **Combined `AiReviewPanel` + `ai-review/` views** | **8 files (`1` owner + `7` controlled views)** | **`4,328`** | **`4,843`** (`+515` lines from explicit `readonly` prop interfaces) |

### Preserved Single-Owner Inventory in `src/features/extraction/AiReviewPanel.tsx`
- **Public API:** `AiReviewPanelProps` and `CanonicalCommitReceiptNotification` preserved unchanged.
- **Controller & Store Hooks:** `useAiSession()` (`callerAccessToken`, `chatgptConnectionMode`, `selectedProvider` / credentials / readiness), `useUiLocale()`, `useOptionalLocalModelRuntime()`, `useOptionalSemanticIndex()`, `DiscoverAiPlanExecutionController` (`controllerRef`).
- **All State & Refs Retained in Parent:** `packetPlan`, `inspectedPacketIdx`, `showPacketInspector`, `importJsonText`, `ledger`, `evaluatedReview`, `sharedEvaluations`, `reviewOriginMode`, `scopeMode`, `excludeAlreadyCovered`, `maxSelectedCount`, `reviewObjective`, `deepReview`, `requestedPacketCap`, `refinementInstruction`, `userConsented`, `unknownRetryConsented`, `isRunningProvider`, `pausePending`, `selectedGroupKeys`, `selectedMissingIds`, `suitabilityFilter`, `fieldKindFilter`, `missingOnlyFilter`, `conflictsOnlyFilter`, `editingProposalId`, `editingProposalText`, `showDiffPreview`, `statusMessage`, `errorMessage`, `isMountedRef`, `liveIdentityRef`, `localReviewSeqRef`, `importResponseSeqRef`, `planRefreshSeqRef`, `hasUserSelectedProviderRef`, `coveredTargetSignaturesState` (`activeQueueCoveredSignatures`), `planCoverageTriggerKey`, `authoritativeEvaluationContextKey`.
- **All Effects & Handlers Retained in Parent:** synchronous context invalidation (`authoritativeEvaluationContextKey`), deferred/fresh `refreshPacketPlan`, canonical receipt & cancellation reconciliation (`canonicalCommitReceipt`, `canonicalProposalCancelledSeq`), `handleRunLocalPrioritizer`, `runControlledExternalPlan`, `handleInvokeExternalProvider`, `handleRetryFailedPacketsOnly`, `handleRetryUnknownPacketsConsented`, `handleContinueRemainingPackets`, `handlePauseAfterCurrentPacket`, `handleCancelRemainingPackets`, `handleDownloadPacketJson`, `handleCopyProviderPrompt`, `handleImportResponseJson`, `handleFieldDecision`, `handleSuitabilityDecision`, `handleBulkFieldAction`, `sharedApplicationPlan` (`useMemo`), `handleApplySharedDecisions`, `handleSelectAllLowRisk`, `handleDeselectAll`, `handleApproveSelectedRecommendations`, `toggleGroupSelection`, `toggleMissingSelection`.
- **Child Pure-View Audit:** Static verification across all 7 files under `src/features/extraction/ai-review/` confirmed **zero** occurrences of `useState`, `useEffect`, `useRef`, `useReducer`, `useContext`, `createContext`, `as any`, `fetch(`, or `indexedDB`.

---

## 3. Checkpoint-by-Checkpoint Dispositions & Prop Contracts (`M01`–`M06`)

| Checkpoint | Disposition | File Path | Exported Props & Callback Contract | Parity Scenario & Evidence |
|---|---|---|---|---|
| **M01** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/DiscoverAiReviewPacketInspector.tsx` | `DiscoverAiReviewPacketInspectorProps`: `activePacket`, `packetPlan`, `safeInspectedIdx`, `importJsonText`, `t`, `onSelectPacket(index)`, `onImportTextChange(text)`, `onImportResponse()` | Preserves `JSON.stringify(activePacket, null, 2)`, selector `<option>` keys/clamping, copy/export placement upstream, and current mixed EN/TR strings (`Q03 M01 & M02` + `UI-01b` **`PASS`**). |
| **M02** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/DiscoverAiReviewStatusView.tsx` | `DiscoverAiReviewStatusViewProps` + `DiscoverAiHumanDecisionCounts`: `coverageSummary`, `resolvedScope`, `ledgerSummary`, `humanDecisionCounts`, `planIsStale`, `reviewedPct`, `pendingPct`, `failedPct`, `excludedPct`, `locale`, `t` | Preserves Ready/Pending/Running/Failed/Unknown/Excluded percentages, local vs external coverage bars, `planIsStale` indicator, and human lifecycle counts (`Q03 M01 & M02` **`PASS`**). |
| **M03 (`M03a` + `M03b`)** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/SharedReviewTargetTable.tsx`<br>`src/features/extraction/ai-review/SharedReviewApplicationBar.tsx` | `SharedReviewTargetTableProps`: `filteredEvaluations`, filters + filter callbacks, `editingProposalId/Text` + edit lifecycle callbacks, `onBulkFieldAction`, `onSuitabilityDecision`, `onFieldDecision`, `locale`<br>`SharedReviewApplicationBarProps`: `sharedApplicationPlan`, `sharedPreviewRows`, `showDiffPreview`, `locale`, `onToggleDiffPreview`, `onApplySharedDecisions(commitMode)` | `M03 parity` E2E (**`PASS`**) + `G01 Discover journey` (**`PASS`**): verifies all 5 field kinds, protected (`kept-existing`), `abstained`, `conflict-flagged`, `unreviewed` (`omitted-by-provider`), filters, `skippedUnattachedProposals` notice, bulk/reset, inline edit/save/cancel, hidden drawer persistence, `routeToPhrasebank -> rejectTargetGroups -> proposeBatches` callback order, `stage-cart` vs `propose-batches`, cancellation & `Committed (Rev 2)` receipts. |
| **M04** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/DiscoverAiRecommendationResults.tsx` | `DiscoverAiRecommendationResultsProps`: `evaluatedReview`, `coverageSummary`, `selectedGroupKeys`, `selectedMissingIds`, `t`, `onSelectAllLowRisk`, `onDeselectAll`, `onApproveSelectedRecommendations`, `onToggleGroupSelection`, `onToggleMissingSelection`, `onSelectGroupAndOccurrence` | `M04 parity` E2E (**`PASS`**): verifies partial coverage banner (`3/4`), Select recommended (`3`) vs Clear selection (`0`), grounded (`Verified UTF-16 Span`) vs ungrounded (`Unresolved (Blocked)`) missing terms, candidate jump callback, Phrasebank routing, and exact `CurationCartItemDraft[]` emission without auto-approval. |
| **M05** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/DiscoverAiReviewScopeProviderControls.tsx` | `DiscoverAiReviewScopeProviderControlsProps`: controlled `scopeMode`, `excludeAlreadyCovered`, `maxSelectedCount`, `reviewObjective`, `deepReview`, `requestedPacketCap`, `effectiveMaxGroupsPerPacket`, `refinementInstruction`, `resolvedScope`, count metrics, `selectedProvider`, `chatgptConnectionMode`, `providerStatus`, `localChatgptPlanReady`, `localChatgptSelectedModelId`, `activeProviderMeta`, `activeProviderBadge`, `scopePreview`, `userConsented`, `isRunningProvider`, `locale`, `t`, and semantic callbacks | `M05 parity` (**`PASS`**) + `Q03 UI-01a/b` (**`PASS`**) + `provider-connectivity` + `settings-stability` (**`PASS`**): verifies scope transitions (`all-eligible`/`active-filter`/`selected-subset`), count presets/inputs, packet cap `'1'` batch split, ChatGPT connection mode switching & reset, unconsented block (`0` requests), bi-directional quick-send <-> right-card consent sync, consent invalidation on refinement edit, frozen active queue coverage, `exclude-covered` adoption, objective switching, and connection drawer toggle. |
| **M06** | **EXTRACTED AND LOCALLY VERIFIED** | `src/features/extraction/ai-review/DiscoverAiReviewPacketControls.tsx` | `DiscoverAiReviewPacketControlsProps`: `packetPlan`, `scopePreview`, `ledgerSummary`, `coverageSummary`, `selectedProvider`, `userConsented`, `unknownRetryConsented`, `isRunningProvider`, `pausePending`, `showPacketInspector`, `locale`, `t`, and semantic callbacks (`onConsentChange`, `onInvokeExternalProvider`, `onPauseAfterCurrentPacket`, `onRetryFailedPacketsOnly`, `onContinueRemainingPackets`, `onCancelRemainingPackets`, `onDownloadPacketJson`, `onCopyProviderPrompt`, `onTogglePacketInspector`, `onUnknownRetryConsentChange`, `onRetryUnknownPacketsConsented`) | `M06 parity` (**`PASS`**) + `Q03 M01/M02` (**`PASS`**): verifies Packet 1 `Pause after current packet`, `Continue remaining packets` skipping completed Packet 1, Packet 3 `rejected-by-provider` failure isolating retry to Packet 3 (`Retry failed packets`), Packet 4 mid-flight `Cancel remaining` -> `unknown` transition, disabled `Retry unknown packets` until explicit re-consent checkbox is checked, and `Succeeded: 4` with zero duplicate dispatches. |

---

## 4. Six-Cycle Iterative Refinement Decision Register

1. **Cycle 1 — Frame:** Isolate UI presentation across seven controlled views (`M01`–`M06`) while keeping `AiReviewPanel.tsx` as the sole owner of all state, refs, effects, async sequencing, consent invalidation, and canonical application handoff.
2. **Cycle 2 — Diverge (Alternatives Evaluated):**
   - *Leave unchanged (`4,328` lines):* safe, but keeps UI markup tightly interleaved with async controller logic.
   - *Extract a monolithic custom hook / secondary controller:* rejected because moving effects/refs risks hook dependency ordering and fragments single-writer authority.
   - *Selected:* sequential bottom-up controlled view extraction (`M01` inspector -> `M02` status -> `M03` shared workbench/bar -> `M04` legacy results -> `M05` scope/provider left card -> `M06` packet/execution right card) passing narrow props and semantic callbacks only.
3. **Cycle 3 — Reuse Existing Tests & Characterization:** Reused `tests/browser/tf-research-03-q03-ai-panel-harness.tsx` and `tests/e2e/tf-research-03-q03-ai-panel.spec.ts` (`3/3`) for `M01`/`M02`/`UI-01a`/`UI-01b`, and extended the harness with structured invocation/callback logs (`stageOrProposePayloads`, `proposeBatchesDetails`, `phrasebankDetails`, `rejectedTargetGroupCalls`, `callbackOrder`, `refreshProviderStatus`) to drive a dedicated `tests/e2e/tf-research-03-m03-m06-ai-panel-parity.spec.ts` (`4/4`) suite before/after extraction.
4. **Cycle 4 — Challenge (Adversarial Catches During Verification):**
   - Caught TypeScript `TS2307` in `tf-research-03-m03-m06-ai-panel-parity.spec.ts` caused by importing untyped `esbuild`; aligned the parity spec to use `vite`'s typed programmatic `build()` matching `tf-research-03-q03-ai-panel.spec.ts` without modifying `package.json` or `tsconfig.json`.
   - Verified real runtime `M03`/`M04`/`M06` contract details against production `discover-ai-review.ts` and `shared-terminology-review.ts` during parity test construction (`discover-ai-review.v1` schema tag, `${targetId}::${fieldKind}` proposal IDs, `conflict-flagged` actionable status meaning `skippedUnattachedProposals` triggers cleanly when accepting metadata fields like `definition` without an approved expression/link, grounded missing terms defaulting selected on `Select recommended`, and `ai-review-controller.ts` stopping packet iteration after a `rejected-by-provider` packet failure so `Retry failed packets` and `Continue remaining packets` operate deterministically).
5. **Cycle 5 — Failure & Rollback Boundaries:** Every checkpoint preserved exact DOM attributes, inline styles, mixed EN/TR labels, conditional wrappers (`<section data-testid="shared-terminology-review-workbench">` staying in parent around `SharedReviewTargetTable` + `SharedReviewApplicationBar`), and callback order. Zero changes were made to `src/application/`, `src/domain/`, `src/adapters/`, or `src/features/extraction/ai-review-controller.ts`.
6. **Cycle 6 — Reconcile (Final Self-Review):** Audited all 7 view files via `grep` for disallowed hooks, casts, or side effects (0 matches); verified `npm run typecheck`, full 733-test unit suite, production build (`compile_applet`), and 17 Chromium E2E tests post-extraction; disclosed Studio sandbox limitations honestly below.

---

## 5. Exact Studio Verification Matrix & Limitations

| Check | Exact Command | Outcome | Notes & Environment Limitations |
|---|---|---|---|
| TypeScript Typecheck | `npm run typecheck` | **PASS (`0` errors)** | Clean across all `src/` and `tests/` files (`tsc --noEmit`). |
| Full Unit Test Suite | `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx vitest run tests/unit --testTimeout=15000` | **PASS (`138/138` files, `733/733` tests)** | Preserves all `733` baseline unit tests unchanged; Cloud Run env vars unset so loopback SIWC tests execute truthfully, and `--testTimeout=15000` avoids parallel worker CPU contention on `block01-synthetic-evaluation.test.ts`. |
| Dependency Gate | `npm run test:gate` | **PARTIAL (`1/4` PASS in Studio)** | Subtest 4 (entry points resolve) **PASS**. Subtests 1–3 fail in Studio solely because `package-lock.json` is omitted from the Studio container snapshot; `package.json` 16 pinned dependencies remain untouched. Full `4/4` runs in native CI. |
| Mounted Chromium E2E (`Q03` + `M03`–`M06` Parity) | `npx playwright test --config=/tmp/pw-m-verify.config.mjs tests/e2e/tf-research-03-q03-ai-panel.spec.ts tests/e2e/tf-research-03-m03-m06-ai-panel-parity.spec.ts` (temp `/tmp` config deleted before delivery) | **PASS (`7/7` in `19.3s`)** | `UI-01a`, `UI-01b`, `M01 & M02` (`3/3`) + `M03`, `M04`, `M05`, `M06` parity scenarios (`4/4`) all PASS after final edit. |
| Integrated Chromium E2E (Single-Tab Discover / Async / Connectivity / Settings / Review-Data) | `npx playwright test --config=/tmp/pw-m-verify.config.mjs ...` | **PASS (`10/10`)** | `tf-ai-01-g01-discover-journey` (`1/1`), `tf-ai-01-provider-connectivity` (`1/1`), `tf-ai-01-settings-stability` (`1/1`), `s2-async-races` (`5/5`), `uxp04-discover` (`1/1`), and `uxp06-review-data` (`1/1` in `18.4s` under clean Chromium session; `17/17` executed Chromium E2E total PASS). |
| Studio Sandbox Unrun / Stalled E2E Matrix | `tf-ai-01-g03-integrated-review-and-idb.spec.ts` and remaining ~106 native E2E cases | **NOT COMPLETED IN STUDIO (SANDBOX TIMEOUT)** | Multi-tab/IndexedDB browser spec `tf-ai-01-g03-integrated-review-and-idb.spec.ts` stalled headless Chromium in the AI Studio container (triggering RPC filesystem timeouts). Full `123`-case E2E suite (`119` baseline + `4` new M03–M06 parity cases) runs natively in GitHub Actions after Owner sync. |
| Production Build & Lint | `compile_applet` (`npm run build`) + `lint_applet` | **Build PASS** (`lint_applet`: N/A) | Executed after final edits; `npm run build` (`compile_applet`) compiled cleanly. `lint_applet` exited because `package.json` defines `typecheck` rather than a `lint` script. |

---

## 6. Changed Files Inventory (Scoped to Dispatch)

- **Created (Controlled Views & Parity Test Suite & Report):**
  - `src/features/extraction/ai-review/DiscoverAiReviewPacketInspector.tsx` (`M01`)
  - `src/features/extraction/ai-review/DiscoverAiReviewStatusView.tsx` (`M02`)
  - `src/features/extraction/ai-review/SharedReviewTargetTable.tsx` (`M03a`)
  - `src/features/extraction/ai-review/SharedReviewApplicationBar.tsx` (`M03b`)
  - `src/features/extraction/ai-review/DiscoverAiRecommendationResults.tsx` (`M04`)
  - `src/features/extraction/ai-review/DiscoverAiReviewScopeProviderControls.tsx` (`M05`)
  - `src/features/extraction/ai-review/DiscoverAiReviewPacketControls.tsx` (`M06`)
  - `tests/e2e/tf-research-03-m03-m06-ai-panel-parity.spec.ts` (`4` new parity E2E scenarios)
  - `docs/product-design/tf-research-03-hardening/AI-REVIEW-PANEL-MODULARIZATION-REPORT.md`
- **Modified (Single-Owner Parent, Test Harness & Scoped Hardening Docs):**
  - `src/features/extraction/AiReviewPanel.tsx` (`4,328` -> `2,557` lines)
  - `tests/browser/tf-research-03-q03-ai-panel-harness.tsx` (extended callback/payload instrumentation for M03–M06 parity verification)
  - `docs/product-design/tf-research-03-hardening/DELIVERY-REPORT.md`
  - `docs/product-design/tf-research-03-hardening/FINDINGS-VERIFICATION-LEDGER.md`

**Publication and native qualification:** Owner sync completed and native qualification passed on the exact reviewed product baseline. See Section 7 for subsequent evidence. Historical Studio limitations above are retained, not reclassified as local passes.

---

## 7. Post-Publication Native Evidence and Final Independent Review (2026-12-09)

Exact product baseline [`8992d9497c436b867465b6c8dbbdb337bc79a32a`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/8992d9497c436b867465b6c8dbbdb337bc79a32a); [native run 48313854722](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48313854722), workflow #134, job 148337874505, completed successfully on 2026-12-09. Logs confirm 138/138 unit files, 733/733 unit tests, 123/123 Chromium E2E (all four M03–M06 parity cases and the multi-tab G03 IndexedDB case), 4/4 dependency gates, 2/2 performance cases, typecheck, production build, audit (0 vulnerabilities), canonical lock and final tracked-source integrity. [Artifact 16291198932](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48313854722/artifacts/16291198932), SHA-256 `ce25a35e43a80fcd4c87ba681476b2d4cd0b2a19ebc6ae5fa43f02852fa6ab29` (metadata verified; ZIP contents not independently inspected).

The Owner supplied Codex's read-only final independent review of the seven-commit range `4fad756f14d5707373eb25423456544c89708982..8992d9497c436b867465b6c8dbbdb337bc79a32a` and three-commit modularization range `a2d93ac1fd247455e9c9b44f119436f1ba497ea1..8992d9497c436b867465b6c8dbbdb337bc79a32a`. Codex reported a separate GPT-6 Luna Medium reviewer and six-cycle review, no release-blocking code regression, no required product-code fixes, and one Low/high-confidence documentation finding (stale publication and native qualification statuses). It traced canonical ownership, staging attribution, final digest authorization, restore CAS, single-owner view extraction and parity evidence. No independent concurrency stress test was claimed. The Architect reconciled this supplied report with prior source inspection, exact-head Actions logs and artifact metadata; the separate reviewer execution transcript was not independently retrieved.

The Architect's source comparison found the public interfaces unchanged, the 72,354-character pre-render function body identical, hook counts preserved, and no independent state/effect/storage/network authority in the seven views. M03 also moved the filter and bulk-action presentation into the controlled table (state and policies stayed in the parent); this is an accepted bounded presentation seam adjustment, not authorization for new behavior. The five fields in the actual M03 fixture are en-expression, tr-expression, abbreviation, subject-field and definition, not all seven domain field kinds. The ApplicationBar reads previewRows from the existing plan; no new plan computation. See [DELIVERY-REPORT.md](DELIVERY-REPORT.md) for current cross-package status. CodeScene measurement and final Architect/Owner acceptance remain separate.
