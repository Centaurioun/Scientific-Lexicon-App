# WP04 Transition Hardening & P1 Remediation Evidence (`T1`–`T3`)

- **Date:** 2026-11-30
- **Authority:** `docs/handoffs/WP04-CLOSE-WP05-START.md`, `docs/evaluation/WP04-FINAL-QUALIFICATION.md`, `docs/WP05_PHRASEBANK_EDITORIAL.md`
- **Baseline commit under remediation:** `c0bf5e070e13660627771e150b039bcd407a70de` (native CI `199/200`, `s4-enrichment-review.spec.ts` timeout failure)
- **Local Transition Gate Verdict:** `PASS (LOCAL GATE SATISFIED — NATIVE CI RERUN PENDING)`

---

## 1. Erratum: Native Qualification Test Count (`200` Total)

Prior summary text in earlier notes summed `164 + 4 + 30 = 198`, omitting the `2` production performance observations executed in `tests/qualification/production-performance.spec.ts`. The exact native qualification breakdown recorded in GitHub Actions runs `46063390828` and `46518787729` at `c0bf5e070e13660627771e150b039bcd407a70de` is:

| Suite | Count | Recorded Outcome at `c0bf5e0` |
| --- | ---: | --- |
| Unit tests (`npm run test`) | 164 | 164/164 PASS |
| Dependency/lockfile gate (`npm run test:gate`) | 4 | 4/4 PASS |
| End-to-end Playwright specs (`tests/e2e/*.spec.ts`) | 30 | 29/30 PASS (`s4-enrichment-review.spec.ts` timed out at 30.0s) |
| Production performance observations (`tests/qualification/production-performance.spec.ts`) | 2 | 2/2 PASS |
| **Total** | **200** | **199/200 (WP04 not qualified until T1–T3 closed)** |

---

## 2. Task `T1` — `tests/e2e/s4-enrichment-review.spec.ts` 30.0s Timeout Root Cause & Fix

### 2.1 Reproduction & Root Cause
Running `tests/e2e/s4-enrichment-review.spec.ts` unmodified in clean headless Chromium reproduced the exact 30.0s timeout on line 29 (`await page.getByTestId('build-import-proposal-btn').click()`). Inspection of the generated Playwright DOM `error-context.md` proved the exact cause:

1. `await page.goto('/exchange')` opens `/exchange` while `ExportWorkspace` is asynchronously loading the IndexedDB `LibrarySnapshot` (`snapshot` is initially `null`).
2. `setInputFiles(...)` fires `DataOperationsSessionController.stageUploadedFile()` immediately during initial hydration.
3. Previously, `DataOperationsSessionController.applyNewStage()` read `this.deps.getSnapshot()` synchronously; when `snapshot` was `null`, `buildSuggestedInitialDecisions(...)` was skipped and `rowDecisions` remained `{}`.
4. Moments later `snapshot` (`Rev 0`) finished hydrating, rendering all 12 rows of `synthetic-dirty-bilingual-v1.csv` as `Unresolved (must choose)` (`12 / 12`), leaving `Build immutable import proposal` permanently `disabled` until Playwright timed out at 30,000 ms.

### 2.2 Minimal Root-Cause Fix (No Timeout/Retry Workarounds)
- **Files modified:**
  - `src/features/exchange/data-operations-controller.ts`: added `resolveSnapshotForStage(capturedIntakeGen)` called inside both `stageBuiltInFixture` and `stageUploadedFile`. If `this.deps.getSnapshot()` is `null`, it awaits `this.deps.readAuthoritativeSnapshot()`, re-checks `this.mounted && capturedIntakeGen === this.intakeGen`, notifies `onSnapshotChanged(snapshot)`, and passes the resolved snapshot to `applyNewStage(...)` so initial row decisions are deterministically computed against the real IndexedDB snapshot.
  - `tests/e2e/s4-enrichment-review.spec.ts` and `tests/e2e/s3-data-operations.spec.ts`: preserved 100% of original assertions and timeouts; derived `appOrigin = new URL(page.url()).origin` (asserted `/^http:\/\/127\.0\.0\.1:\d+$/`) for the zero-external-request check so the exact same loopback-only assertion holds on native CI port `3100` and local port `3000`.
- **TDD evidence:**
  - RED: new unit test `T1-controller` in `tests/unit/h1-h2-data-operations-hardening.test.ts` failed with `expected [] to have a length of 12 but got +0`.
  - GREEN: `T1-controller` passed (`5ms`), and `tests/e2e/s4-enrichment-review.spec.ts` passed **2/2 consecutive clean isolated contexts** (`8.5s`, `6.9s`) plus `tests/e2e/s3-data-operations.spec.ts` passed (`7.4s`) in headless Chromium.

---

## 3. Task `T2` — Pre-Dispatch Authorization / Cancellation Race Closure

### 3.1 Root Cause
Both `DataOperationsSessionController.approveAndApply()` and `EnrichmentSessionController.approveAndApplyCommit()` previously captured `state` before preparatory `await` calls (`computeDelimitedReviewIntentDigest`, `readAuthoritativeSnapshot`, `computeEnrichmentReviewIntentDigest`), captured generation/epoch counters **after** those awaits, and validated against stale pre-await `plannedImport`/`plannedEnrichment`, `backupProof`, and `preCommitAckChecked`. If `cancelProposal()` (even at the same revision with identical selected items), `clearStagingSession()`/`clearSession()`, row/selection edits, `setPreCommitAck(false)`/`setPreCommitAckChecked(false)`, or `unmount()` ran during preparatory validation, `applyBatch` still dispatched.

### 3.2 Minimal Fix & TDD Proof
- **Files modified:**
  - `src/features/exchange/data-operations-controller.ts`: captures `intakeGen`, `reviewGen`, `proposalGen`, `backupGen`, `initiatedPlanned`, `initiatedIntentDigest`, and `initiatedBackupProof` synchronously at entry before any `await`; reads authoritative snapshot during preparatory validation; invokes `verifyLiveDispatchGate()` synchronously before `runCommit` and again with **zero intervening `await`** at the top of `applyProposal` right before `approveChange` + `this.deps.applyBatch(...)`.
  - `src/features/enrichment/enrichment-controller.ts`: captures `sessionEpoch`, `lookupGen`, `packetGen`, `responseGen`, `planGen`, `backupGen`, `initiatedPlanned`, `initiatedPacket`, and `initiatedBackupProof` synchronously before any `await`; runs identical zero-gap live-state `verifyLiveDispatchGate()` immediately before `approveChange` + `this.deps.applyBatch(...)`.
- **TDD evidence:**
  - RED: `T2-controller` (`tests/unit/h1-h2-data-operations-hardening.test.ts`) and `T2-enrichment-controller` (`tests/unit/wp04-privacy-recovery.test.ts`) both failed with `scenario=cancelProposal-same-revision: expected 1 to be +0`.
  - GREEN: all 5 pre-dispatch invalidation scenarios (`cancelProposal-same-revision`, `clearStagingSession`/`clearSession`, decision/selection change, ack revocation, `unmount`) produce `0` `applyBatch` calls in both controllers, while already-dispatched in-flight commits preserve their transaction outcome on unmount and duplicate clicks still dispatch at most once.

---

## 4. Task `T3` — Planner Narrowing & Strict Synthetic Evidence Binding

### 4.1 Planner Narrowing
- **Files modified:** `src/domain/review-guard.ts`, `src/application/enrichment-planner.ts`
- Narrowed `EnrichmentSelectedProposalItem`, `EnrichmentProposalSelectionItem`, and `EnrichmentBeforeAfterPreview` to `operation: 'addExpression'` only with non-null `targetConceptId` and `expectedConceptRevision`.
- Removed the unreachable `else` `createConcept` branch and added explicit runtime rejection (`EnrichmentPlanningError`) for any non-`'addExpression'` operation (`createConcept`, `deleteConcept`, etc.), any externally supplied canonical ID property (`id`, `expressionId`, `conceptId`, `provenanceId`, `assertionId`, `opId`, `batchId`), and any target outside active `ReviewTaskPacket` scope.

### 4.2 Strict Synthetic Evidence Matching & Mixed Claim Separation
- **Files modified:** `src/domain/review-comparison.ts`, `src/features/enrichment/EnrichmentWorkspace.tsx`
- Hardened allowlisted synthetic source matching to require exact parity on:
  - `sourceId` + `referenceId` (`evidenceId`),
  - `targetConceptId`,
  - exact `candidateText`,
  - exact `candidateLanguage` (`formatLanguageUse`),
  - exact `candidateRole`,
  - exact `sourceUri` whenever `ref.referenceUri` is present,
  - exact `evidenceSnippet` whenever `ref.quotedEvidence` is present.
- Added explicit `'mixed-supported-and-unverified'` status to `EvidenceValidityStatus` and `unverifiedEvidenceCount` to `ComparisonProposalGroup` so mixed supported and unverified references are never mislabeled as cleanly `'supported-by-allowlisted-source'`; updated `EnrichmentWorkspace.tsx` to render an amber badge and unverified claim count.
- **TDD evidence:**
  - RED: new T3 tests in `tests/unit/enrichment-planner.test.ts` and `tests/unit/review-comparison.test.ts` failed prior to changes.
  - GREEN: all planner narrowing and forged/mismatched/mixed evidence tests pass (`enrichment-planner.test.ts` 3/3, `review-comparison.test.ts` 4/4).

---

## 5. P1 Local Transition Gate Verification Summary

| Check | Command / Scope | Result | Environment Boundary |
| --- | --- | --- | --- |
| TypeScript check | `npm run typecheck` | PASS (0 errors) | AI Studio local workspace |
| Full unit regression suite | `npm run test` | **169/169 PASS** (39/39 files, +5 new P1 tests) | AI Studio local workspace |
| Next.js production build | `compile_applet` | PASS | AI Studio local workspace |
| Focused S4 E2E (2x clean isolated contexts) | `npx playwright test --config=/tmp/pw-diag.config.mjs tests/e2e/s4-enrichment-review.spec.ts --repeat-each=2` | **2/2 PASS** (`8.5s`, `6.9s`) | Local headless Chromium against `127.0.0.1:3000` (diagnostic; not native port-3100 CI) |
| Focused S3 E2E regression | `npx playwright test --config=/tmp/pw-diag.config.mjs tests/e2e/s3-data-operations.spec.ts` | **1/1 PASS** (`7.4s`) | Local headless Chromium against `127.0.0.1:3000` |

- **Gate decision:** Mandatory P1 local transition gate is **SATISFIED**. Proceeding directly to WP05 (`P2`–`P10`). Native GitHub Actions CI (`npm ci` + `npm run test:gate` + managed-server Playwright suite on port `3100`) remains required before claiming final native qualification.
