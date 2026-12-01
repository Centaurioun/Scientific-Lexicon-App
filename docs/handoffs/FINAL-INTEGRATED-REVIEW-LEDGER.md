# Final Integrated Review & Hardening (`R1`–`R10`) — Implementation Ledger

- **Date:** 2026-12-01
- **Starting Baseline:** `916dbe7613a47d1e338339dd5475bbd3a849ac36` (`WP01`–`WP07`, GitHub Actions run `46560599886`, `250/250` native PASS)
- **Final Local Status:** **`HARDENED — INDEPENDENT FINAL QUALIFICATION PENDING`**
- **Governance Unchanged:** `D3 DOCX EXCLUDED` · `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED`

---

## 1. Phase-by-Phase Work Log

- **R1 — Baseline Freeze & Audit Matrix:** Audited `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `playwright*.config.ts`, workflows, canonical schemas, all seven workspace controllers, exporters, tokenizers, matchers, and `FIR-01`–`FIR-11`. Baseline Vitest `59` files / `211` tests PASS; `tsc` `0` errors.
- **R2 — Cross-Controller Concurrency & Lifecycle (`FIR-02`):**
  - Added `src/features/library/library-guards.ts` (`LibraryMutationGuard`, `shouldApplyLibrarySnapshot`, `shouldApplyLibraryProposal`) and hardened `src/features/library/LibraryWorkspace.tsx` (`mountedRef`, sequence guards, revision subscription, stale proposal invalidation, conflict reload).
  - Hardened `src/features/writing-qa/writing-qa-controller.ts` & `src/features/writing-qa/WritingQaWorkspace.tsx` (`policyEpoch`, `sessionEpoch`, `runToken`, StrictMode `dispose()` `'running' → 'idle'` reset, newer failed upload invalidation of prior in-flight upload).
  - Hardened `src/features/turkish/turkish-controller.ts` (`dispose()` incrementing `runToken` and resetting `'running' → 'idle'`), `src/features/extraction/ExtractionWorkspace.tsx` (`mountedRef`, `isCommitInFlight()`), and `src/features/exchange/ExportWorkspace.tsx` (`loadedRevisionRef` + revision cleanup).
  - Added regression suite `tests/unit/fir-r2-concurrency.test.ts` (`6/6` PASS).
- **R3 — Data Integrity, CSV Neutralization, Portable Capacity & Privacy (`FIR-04`, `FIR-05`):**
  - Standardized CSV formula-injection escaping (`/^[ \t\r\n]*[=+\-@\t\r\n]/`) and single-line Markdown CR/LF sanitization in `src/application/writing-qa-export.ts`, `src/application/turkish-export.ts`, and `src/application/phrasebank-export.ts`.
  - Added `measurePhraseEditorialPortableBudget` (`PortableWorkspaceBudget`) in `src/domain/phrasebank-portable.ts`; wired live meter (`phrasebank-portable-budget`), `>= 80%` / `> 200k` warning (`phrasebank-portable-limit-warning`), and save disabling into `src/features/phrasebank/phrasebank-controller.ts` and `src/features/phrasebank/PhrasebankWorkspace.tsx`.
  - Updated default export privacy notices in `WritingQaWorkspace.tsx` and `TurkishWorkspace.tsx` (`EN` / `TR`) to explicitly clarify default reports exclude raw source/context while including matched `observedSurface` substrings and rationales.
  - Added `tests/unit/fir-r3-integrity-privacy.test.ts` (`3/3` PASS).
- **R4 — Controlled Baseline Production Profiling (`FIR-01`, `FIR-07`):**
  - Executed counterbalanced `3+3` production profiling on headless Chromium (`next start`, `1440×900`) for `5k` & `10k` `CD4+. `, `mixedS2`, and `11k` cap saturation, proving synchronous mounting of `95,218` / `190,219` DOM nodes caused `1.1–4.2 s` RAF gaps.
- **R5 — Targeted Lossless Pagination & Post-Fix Re-Profiling (`FIR-01`, `FIR-07`):**
  - Added pure pagination helpers `src/features/extraction/pagination.ts` (`100` rows/page flat, `25` groups/page + `100` rows/group, `250` segments / `24,000` chars per `SourceContext` window, auto-jump to `selectedOccurrenceId`).
  - Wired pagination into `src/features/extraction/CandidateTable.tsx` and `src/features/extraction/SourceContext.tsx`.
  - Added `tests/unit/fir-r5-pagination.test.ts` (`2/2` PASS) and updated tail-row & page-1 assertions in `tests/e2e/processing-limits-ui.spec.ts` and `tests/qualification/production-performance.spec.ts`.
  - Verified `17×–119×` max-RAF speedups across `3+3` post-fix trials and `2/2` `production-performance.spec.ts` PASS.
- **R6 — Cross-Module Semantics & Archived Variant Projection Fix (`FIR-03`, `FIR-06`, `FIR-08`):**
  - Fixed `buildWp06EditorialQaPolicy()` in `src/application/editorial-profiles.ts` to exclude `preferredVariants` belonging to `archived: true` or missing parent phrases.
  - Added negative/positive regression assertions in `tests/unit/editorial-profiles.test.ts` (`3/3` PASS) and `tests/unit/fir-r6-semantics.test.ts` (`2/2` PASS covering UTF-16 emoji/combining offsets, `I/İ/ı`, `p53`/`P53`, `CD4+`/`CD4++`, `HLA-B`/`HLA-B27`, Markdown exclusions, and fail-closed incomplete QA/TR exports).
- **R7 — Multi-Route Desktop/Mobile Accessibility & Responsive Audit:**
  - Audited all 8 routes (`/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`) in headless Chromium via `playwright-cli` at `1440×900` and `390×844` plus desktop/mobile screenshot review.
  - Caught & fixed horizontal overflow (`scrollWidth 472 > 390`) in `.tabs` on `/exchange` (`QualityInspectorPanel` tab bar) by adding `flex-wrap: wrap; max-width: 100%;` in `src/app/globals.css`; re-verified `scrollWidth === 390` (`overflowX: false`) with zero console/page/network errors or unlabeled controls.
- **R8 — Full Integrated Cross-Workspace Journey & Regression (`24` E2E Files):**
  - Added `tests/e2e/r8-integrated-journey.spec.ts` traversing empty library → `/extraction` (`Rev 1`) → `/library` TR expression & case-sensitive search (`Rev 2`) → `/exchange` CSV + S3 additive import (`Rev 3`) → `/enrichment` lookup/compare/commit (`Rev 4`) → `/exchange` canonical backup → `/phrasebank` create & portable save → `/writing-qa` WP05 sample/invalidation/export → `/turkish` mixed analysis/export → isolated empty-context canonical SHA-256 restore + separate portable reopen.
  - Executed all **34/34 E2E specs** (`24` files, `1.7m`) + **2/2 production qualification specs** (`9.0s`) against production `next start`.
- **R9–R10 — Temporary Artifact Cleanup, Hash Verification & Closeout Documentation:**
  - Deleted temporary local Playwright/profiler configs and output folders; verified all 12 protected baseline file SHA-256 digests unchanged; produced `FINAL-INTEGRATED-REVIEW-REPORT.md`, updated register, `G4` manual workstation checklist, `G5` independent expert holdout protocol, `CURRENT-STATE.md`, and `docs/README.md`.

---

## 2. Final Verification Snapshot

- `npm run typecheck`: `0` errors
- `npm run test` (Vitest): `63` files / `225` tests **PASS**
- `NODE_ENV=production npm run build`: **PASS**
- Local Playwright E2E (production build): `24` files / `34` specs **PASS**
- Local Qualification Spec (production build): `2/2` **PASS**
- `npm run test:gate`: `1/4` pass, exit `1` in AI Studio Bun container solely due to omitted `package-lock.json` (`4/4` native CI check pending manual owner sync)
