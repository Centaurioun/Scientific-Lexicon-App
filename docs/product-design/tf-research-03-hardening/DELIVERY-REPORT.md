# TF-HARDEN-01 — Delivery Report: Two-Block Research Hardening (`B01` + `B02`)

**Date:** 2026-12-08  
**Dispatch Authority:** Owner dispatch `TF-HARDEN-01` (`docs/product-design/tf-research-03-hardening/IMPLEMENTATION-ROADMAP.md`)  
**Pre-Dispatch Main Baseline:** `3ee492d742a5658612d0e0e4a937befb61b6df80` (tree `f56847b80a83e8235e413c744b43f7bdf168151f`, native qualification run `48055657339` green; common research baseline `a679e7d9d2fe3840757f53520d4765db0b36d85c`)  
**Target Integration Branch:** `fix/tf-research-03-hardening` (Google AI Studio bounded candidate workspace export; `.git` metadata and `package-lock.json` are omitted by the managed AI Studio container snapshot)  
**Separate Statuses:**
- **SOURCE PUBLISHED:** Bounded candidate source and checkpoints (`B01` and `B02`) completed and verified in Google AI Studio; ready for Architect integration onto `fix/tf-research-03-hardening`.
- **NATIVE QUALIFIED:** Pending exact-head GitHub Actions run (`termforge-native-qualification.yml`) after Architect reconciles the exported candidate onto `fix/tf-research-03-hardening` with the authoritative repository `package-lock.json`.
- **LIVE SYNTHETIC VERIFIED:** Pending post-integration synthetic verification by Owner/Architect.
- **OWNER ACCEPTED:** Pending separate explicit Owner acceptance.

---

## 1. Executive Summary & Two-Checkpoint Architecture

All in-scope items across **Block B01** (`B01-INTEGRITY-AND-CANONICAL-APPLICATION.md`) and **Block B02** (`B02-AI-SCIENTIFIC-UX-QUALIFICATION.md`), including the consolidated findings `SYN-F01`–`SYN-F25`, the Antigravity comparative delta (`F-101`..`F-803`), and the `annex-05` security and audit items, were audited against actual source, implemented in strict execution order (`SYN-F25` first, then remaining B01, then B02), and verified with unit regressions, real Chromium IndexedDB transaction harnesses, production Next.js builds, and multi-route/multi-locale/multi-viewport browser inspection.

### Identifiable Implementation Checkpoints
Because the Google AI Studio runtime container does not include a `.git` repository (`git status` returns `fatal: not a git repository`), two immutable, content-addressed checkpoints and unified diffs against the R0 pre-edit snapshot (`/tmp/r0-baseline/`, digest table SHA-256 `b69d0e6647362c3aacc3ee16b8ee1373ce5ada27f077ed62f12f4c4bf837e18f`) were preserved:

1. **Checkpoint 1 — Block B01 (`TF-HARDEN-01-B01`)**
   - **Scope:** `SYN-F25`, `SYN-F01`–`SYN-F08`, `SYN-F17`, `SYN-F23`, `AG F-201`, and `annex-05` integrity items (`18` files modified/created).
   - **Checkpoint Directory:** `/tmp/b01-checkpoint/`
   - **Manifest Content SHA-256 (`manifestSha256`):** `8927ad8442cfd75bf021b90c292d0045865518764799b016724eb2046cb6bc7c`
   - **Manifest File SHA-256 (`/tmp/b01-checkpoint/b01-checkpoint-manifest.json`):** `3d8c8968802d242e31a838998c1d27faf09059ecbb6bc0f79e33bc39d4fc0e78`
   - **Patch SHA-256 (`/tmp/b01-checkpoint/tf-harden-01-b01.patch`):** `6215a586ada9ae2d84d22aae685c48703597790e84f10f19013d625825093154`
   - **Verification at Checkpoint 1:** `npm run typecheck` (`0` errors); focused + new B01 unit suites (`5` files / `25` tests PASS, including `tests/unit/tf-research-03-b01-integrity.test.ts` `7/7` PASS); real headless Chromium IndexedDB harness (`SYN-F25` assertion persistence across reload, `SYN-F05`/`SYN-F06` multi-batch rollback & recovery metadata, `SYN-F07` Phrasebank `QuotaExceededError` rollback, `SYN-F08` Staging CAS & recovery metadata, `SYN-F17` semantic index `generation: 0` clearing PASS).

2. **Checkpoint 2 — Block B02 (`TF-HARDEN-01-B02`)**
   - **Scope:** `SYN-F09`–`SYN-F16`, `SYN-F18`–`SYN-F22`, `SYN-F24`, `AG F-101`, `AG F-301`, `AG F-401`, `AG F-501`, `AG F-701`, `AG F-702`, `AG F-801`–`F-803` (`30` files modified/created in B02; `44` unique files across B01 + B02).
   - **Checkpoint Directory:** `/tmp/b02-checkpoint/`
   - **Manifest Content SHA-256 (`manifestSha256`):** `9836a3fcc3155c06764112636e0d79e7050184d680d87a8a9170342f15d58ad4`
   - **B02 Incremental Patch SHA-256 (`/tmp/b02-checkpoint/tf-harden-01-b02-from-b01.patch`):** `53da90de29e972ca5c8f96a1dd555e0b053cb4ef414f5c108667a53bceb0a6ce`
   - **Combined B01+B02 Patch SHA-256 (`/tmp/b02-checkpoint/tf-harden-01-full-from-r0.patch`):** `5802ed04dc12c0f72d809a61043ac6e700f957b8bfde833312c4a3bc79d848c1`
   - **Verification at Checkpoint 2:** `npm run typecheck` (`0` errors); full unit suite (`136` files / `707` tests PASS, including `tests/unit/tf-research-03-b02-ai-scientific-ux.test.ts` `9/9` PASS); `NODE_ENV=production npm run build` (`0` errors, all static and dynamic routes compiled); live Chromium verification across all 9 routes in `en` and `tr` and across `1440×900`, `1280×800`, and `390×844`.

---

## 2. Summary of Block B01 Corrections (`B01-INTEGRITY-AND-CANONICAL-APPLICATION.md`)

1. **`SYN-F25` — Canonical Verification Assertion Persistence (`T1.1`):**
   - `src/adapters/storage/dexie-library.ts`: Replaced the lossy expression-only projection in `applyEnrichmentDecisions` with `buildVerificationPayload(updatedConcept, nextAllExpressions, targetExpr.id)` (storing `schemaVersion: 1`, `conceptSnapshot`, `expressionsSnapshot`, and `targetExpressionId`), and updated `reconcileConceptVerificationState` to deserialize structured v1 payloads while preserving backward-compatible legacy string fallback.
   - Verified that `preferredLabel`, `domain`, `definition`, `usageNotes`, and multi-expression sets (`en` + `tr`) survive `verified` status, edits, and full IndexedDB reload without bogus `needs-reverification` downgrades.
2. **`SYN-F01` & `SYN-F02` — Exact 6-Field Candidate Approval Fingerprint (`T1.2`):**
   - `src/application/review-fingerprint.ts`, `src/features/extraction/use-discover-ProposalQueue.ts`, `src/features/extraction/ExtractionWorkspace.tsx`: Bound `CandidateApprovalState` to `computeReviewApprovalDigest` across all 6 canonical fields (`preferredLabel`, `expressionText`, `language`, `expressionType`, `domain`, `definition`) and invalidated stale approvals on any edit or AI draft change.
3. **`SYN-F03` — Multi-Target Saved-Lexicon Receipt Consistency (`T1.2`):**
   - `src/application/saved-lexicon-review.ts`, `src/features/enrichment/use-saved-lexicon-ai-controller.ts`, `src/features/enrichment/EnrichmentWorkspace.tsx`: Prevented multi-target batch runs from binding a receipt only to the active single target (`targetId: targets.length === 1 ? targets[0].targetId : undefined`) and required explicit per-target review or single-target proof for batch items.
4. **`SYN-F04` — Staging Promotion Provenance, Receipt Validation & Batch Partitioning (`T1.2`):**
   - `src/application/staging-review-adapter.ts`: Enforced strict 250-operation transaction batching (`partitionStagingPromotionBatches` counting `create-concept = 3`, `attach-expression-to-concept = 1`), verified exact receipt bindings (`providerId`, `modelId`, `packetId`, `packetDigest`, `responseDigest`, `targetId`) before writing `'ai-assisted-reviewed'`, and preserved original staging collection metadata (`sourceCollectionId`, `sourceCollectionName`, `sourceFormat`, `sourceRowNumbers`) across promoted concepts, expressions, and `changeLog` entries.
5. **`SYN-F05`, `SYN-F06`, `SYN-F07`, `SYN-F08`, `SYN-F17`, `AG F-201` — Storage Atomicity, CAS & Recovery Metadata (`T1.3`):**
   - `src/adapters/storage/dexie-library.ts`: Added pre-commit snapshot capture and automatic multi-batch rollback on mid-sequence failure (`SYN-F05`), persisted `lastVerifiedBackupSimpleDigest` and `lastRecoveryTimestamp` inside `systemMeta('main')` (`SYN-F06`), and rejected malformed/negative `generation` or `revision` in `systemMeta('main')` (`AG F-201`).
   - `src/adapters/storage/dexie-phrasebank.ts`: Captured pre-write snapshot and rolled back `phraseEntries`, `phraseChangeLog`, and `phraseSystemMeta` on `QuotaExceededError` or post-write verification failure (`SYN-F07`).
   - `src/adapters/storage/dexie-staging-collections.ts`: Enforced `expectedRevision` / `expectedDigest` CAS checks in `saveStagingCollectionRecord`, `deleteStagingCollectionRecord`, and `clearAllStagingCollections`, and persisted `lastBackupSimpleDigest` / `lastRecoveryTimestamp` in `stagingMeta('main')` (`SYN-F08`).
   - `src/features/semantic-index/SemanticIndexProvider.tsx`: Removed the `snapshot.generation > 0` skip guard so resetting the library to `generation: 0` immediately clears stale derived semantic index entries (`SYN-F17`).

---

## 3. Summary of Block B02 Corrections (`B02-AI-SCIENTIFIC-UX-QUALIFICATION.md`)

1. **`SYN-F09`, `SYN-F10`, `SYN-F11`, `SYN-F15`, `AG F-401`, `AG F-501` — AI Provider, Transport & SIWC Hardening (`T2.1`):**
   - `src/server/siwc/siwc-session-store.ts`, `src/app/api/ai-auth/chatgpt/start/route.ts`, `src/components/LocalChatgptConnectionCard.tsx`: Added `pruneExpiredPendingAuthorization` (`SIWC_AUTH_ATTEMPT_TTL_MS = 10 min`) and `forceRestart?: boolean` when `exchangeInFlight === false` so abandoned OAuth popups never deadlock subsequent sign-in attempts (`SYN-F09`).
   - `src/application/discover-ai-review.ts`: Fixed `computeAiReviewCoverageSummary` so `failedCount` counts only `status === 'failed'` packets and does not double-count `unknownCount` (`SYN-F10`).
   - `src/server/ai-provider-transport.ts`: Checked Gemini `promptFeedback.blockReason` and `candidates[0].finishReason` (`MAX_TOKENS`, `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`), OpenAI Responses API `status === 'incomplete'` and multi-part `output` arrays, and Anthropic `stop_reason === 'max_tokens'` before invoking JSON recovery (`SYN-F11`).
   - `src/application/saved-lexicon-review.ts`: Added pre-consent 256 KiB single-target overflow validation (`PACKET_BUDGET_EXCEEDED`) before consent modal creation (`SYN-F15`).
   - `src/application/ai-providers.ts`, `src/app/api/ai-auth/chatgpt/test/route.ts`, `src/components/LocalChatgptConnectionCard.tsx`, `src/features/extraction/ai-review-controller.ts`: Surfaced sanitized `stageDiagnostic` (`stage`, `reasonCode`, `httpStatus`, `elapsedMs`, `timeoutBudgetMs`) in UI failure states (`AG F-401`).
   - `src/features/settings/SettingsWorkspace.tsx`: Auto-selected the `ai-connection-settings` section when URL search parameters include `?chatgpt=...`, `?openSettings=ai-connections`, or `?section=ai-connection-settings` (`AG F-501`).
2. **`SYN-F12`, `SYN-F13`, `SYN-F14`, `SYN-F20`, `SYN-F22`, `AG F-101`, `AG F-301` — Scientific, Bilingual & Determinism Hardening (`T2.2`):**
   - `src/application/enrichment-tasks.ts`: Filtered `discoverMissingFieldTasks` and `selectEnrichmentTargets` to active concepts and active expressions (`lifecycleStatus === 'active'`) (`SYN-F12`).
   - `src/application/shared-terminology-review.ts`: Hardened `verifyProtectedScientificNotation` to detect partial Greek symbol loss (`"TNF-α and IL-1β" -> "TNF-a and IL-1β"`) and oxidation/valence/charge mutations (`"Ca2+" -> "Ca3+"`, `"Ca2+" -> "Ca+"`, `"Ca²⁺" -> "Ca2+"`) (`SYN-F13`).
   - `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-bilingual.ts`, `src/application/writing-qa-engine.ts`: Kept multi-expression concept groups intact in `selectBoundedCanonicalExpressions` (never slicing a concept across the 1,000-expression cap), added symmetric `hasExcludedSourceExpr -> bilingual-cannot-assess` reporting on target-only matches, and updated `DEFAULT_LIMITATIONS` to accurately reflect opt-in bounded Turkish suffix awareness (`SYN-F14`, `SYN-F22`).
   - `src/application/discover-ai-review.ts`: Replaced `preferredLabel.localeCompare` with deterministic code-unit sorting (`compareCodeUnits`) (`SYN-F20`).
   - `src/application/extraction.ts`, `src/application/extraction-chunked.ts`: Unified `formatExtractionAlgorithmVersion(options)` across standard and chunked extraction (`AG F-101`).
   - `src/domain/duplicate-policy.ts`, `src/application/phrasebank-discovery.ts`, `src/application/staging-reconciliation.ts`: Normalized composed/decomposed Turkish dotted/dotless I (`İ`, `I\u0307`, `i\u0307`, `I`, `ı`) across Turkish conservative duplicate keys, Phrasebank advisory search, and Staging reconciliation (`AG F-301`).
3. **`SYN-F16`, `SYN-F18`, `SYN-F19`, `AG F-701`, `AG F-702` — UX, Accessibility, Navigation Guards & Documentation (`T2.3`):**
   - `src/features/exchange/ExportWorkspace.tsx`, `src/features/exchange/StagingCollectionsWorkspace.tsx`, `src/features/exchange/StagingPromotionAndAiPanel.tsx`, `src/features/exchange/staging-collections-i18n.ts`: Removed internal `G04`/`G05` milestone labels from user-facing UI (`SYN-F16`, `SYN-F18`).
   - `src/components/AppHeader.tsx`, `src/app/globals.css`: Added keyboard-accessible skip-to-main-content link (`data-testid="skip-to-main-link"`, `#main-workspace`) (`AG F-701`).
   - `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/turkish/TurkishWorkspace.tsx`, `src/features/exchange/StagingCollectionsWorkspace.tsx`: Registered `globalSearch.registerUnsavedGuard` (`AG F-702`).
   - `README.md`: Updated to document all 9 workspace routes, isolated local stores, and current documentation/governance references (`SYN-F19`).

---

## 4. Verification Matrix & Honest Environment Constraints

| Check | Command / Method | Result | Evidence / Notes |
|---|---|---|---|
| TypeScript Typecheck | `npm run typecheck` | **PASS** | `0` errors across all source and test files. |
| Dependency Gate (`SYN-F23`) | `npm run test:gate` | **PARTIAL (AI Studio container limit)** | Subtest 4 (`all direct dependency and toolchain entry points resolve`) **PASS**. Subtests 1–3 report `authoritative package-lock.json is missing` because Google AI Studio workspace snapshots omit `package-lock.json`. Per `SYN-F23`, `package-lock.json` was **not** regenerated inside the container; full `4/4` gate runs on GitHub Actions native qualification. |
| Full Unit Test Suite | `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx vitest run` | **PASS** | **`136/136` files, `707/707` unit tests PASS** (`16` new regression tests added across `tests/unit/tf-research-03-b01-integrity.test.ts` [`7`] and `tests/unit/tf-research-03-b02-ai-scientific-ux.test.ts` [`9`]). *(Note: Cloud Run container env vars `K_SERVICE`/`K_REVISION` are unset for local SIWC loopback unit tests so `isLocalSiwcRuntimeAvailable()` evaluates local loopback mode as intended without altering production hosted detection).* |
| Real IndexedDB Browser Harness (`B01`) | `playwright-cli` + bundled Chromium IndexedDB harness | **PASS** | Verified `SYN-F25`, `SYN-F05`/`SYN-F06`, `SYN-F07`, `SYN-F08`, and `SYN-F17` against real Chromium IndexedDB. |
| Production Next.js Build | `NODE_ENV=production npm run build` | **PASS** | Compiled and generated all static and dynamic routes (`17/17` static pages + API routes) with `0` errors. |
| Multi-Route, Multi-Locale & Multi-Viewport Browser Verification (`B02`) | `playwright-cli` across all 9 routes (`/`, `/extraction`, `/library`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`, `/exchange`, `/settings` + `/settings?openSettings=ai-connections`) | **PASS** | Verified in `en` and `tr` across `1440×900`, `1280×800`, and `390×844`: skip-to-main link (`#main-workspace`), deep-link `/settings?openSettings=ai-connections`, Global Search dialog (`Ctrl+K`), absence of `G04`/`G05` milestone leaks, and `0` application console/page errors. |

---

## 5. Enduring Gate & Governance Status

- **`G1` (Zero unconsented external egress):** Preserved.
- **`G4` (Real-data readiness):** `NOT READY` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false` and `combinedCrossStoreDestructiveRestoreEnabled = false` preserved).
- **`G5` (Scientific evaluation):** `NOT ESTABLISHED`.
- **`G6` (Release readiness):** `NOT APPROVED`.
- **R4 / New Features:** Not started.
