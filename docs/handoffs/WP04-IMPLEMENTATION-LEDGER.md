# TermForge — WP04 Implementation Ledger (`F1–F11`)

- **Date:** `2026-11-30`
- **Work Package:** `docs/WP04_SOURCE_ENRICHMENT_AI.md` (WP03 Transition Hardening `H1–H3` + Source Enrichment & AI `F2–F11`)
- **Design Specification:** `docs/superpowers/specs/2026-11-27-wp04-source-enrichment-ai-design.md`
- **Combined Handoff:** `docs/handoffs/WP03-CLOSE-WP04-START.md`
- **Acceptance & Roadmap Report:** `docs/evaluation/WP04-ACCEPTANCE.md`
- **Starting Application Baseline:** `e9f91a3b816b999599f19172cdcd84fd9f9cda23` (WP03 native `173/173` tests PASS in GitHub Actions run `46058256556`; engineering acceptance `CONDITIONAL` pending mandatory `F1 H1–H3` local hardening gate before `F2`)
- **Pinned Lockfile Authority:** Canonical npm `package-lock.json` SHA-256 `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033` (`15` direct dependencies unchanged; lockfile omitted in AI Studio Bun container and never fabricated locally)
- **Baseline Verification (Pre-WP04 Edits):**
  - `npm run typecheck`: `0` errors (`PASS`)
  - `npm run test`: `31` test files / `138` tests (`PASS`)
- **Final Local Verification (Post-WP04 `F1–F11` Edits):**
  - `npm run typecheck`: `0` errors (`PASS`)
  - `npm run test`: `39` test files / `164` tests (`PASS`, `+8` files / `+26` tests)
  - `next build` (`compile_applet`): `PASS` (`0` errors)
  - `npx playwright test --list`: `20` E2E files / `30` tests discovered (`PASS`)
  - Live headless Chromium (`playwright-cli`) walkthroughs on `/`, `/exchange` (`H1+H2`), and `/enrichment` (`F2–F9` + reload + privacy sentinel check + backup boundary grep + empty-context restore): `PASS` (`0` console errors, `0` console warnings, `0` external HTTP requests)
  - `npm run test:gate` (AI Studio Bun container): exited `1` (`1 pass / 3 fail`: `authoritative package-lock.json is missing` — expected container environment blocker; native GitHub Actions CI run pending owner push)
- **Verdict:** **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Gate Boundaries:**
  - **G2 Starter & Architecture Baseline:** ACCEPTED (preserved)
  - **WP01 & WP02:** Preserved (`D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`)
  - **G4 Real-Data Readiness:** `NOT READY`
  - **G5 Scientific Accuracy:** `NOT ESTABLISHED`
  - **G6 Release Approval:** `NOT APPROVED`
  - **WP05 Boundary:** Strictly stopped before WP05

---

## Checkpoint F1 — Transition Baseline + Mandatory WP03 Hardening (`H1–H3`)

- **Status:** `CLOSED—VERIFIED` (local hardening gate satisfied; native CI rerun on combined delivery pending).
- **Evidence Report:** `docs/evaluation/WP03-TRANSITION-HARDENING.md`.
- **Changed Files:** `src/domain/review-guard.ts`, `src/features/exchange/data-operations-controller.ts`, `src/features/exchange/DataOperationsPanel.tsx`, `src/features/exchange/ExportWorkspace.tsx`, `tests/unit/h1-h2-data-operations-hardening.test.ts` (`4/4` PASS), `tests/e2e/s3-data-operations.spec.ts`, `docs/evaluation/WP03-ACCEPTANCE.md` (`H3`), `docs/evaluation/G4-REAL-DATA-READINESS.md` (`H3`).

---

## Checkpoint F2 — Missing-Field & Enrichment Task Discovery

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/application/enrichment-tasks.ts`, `tests/unit/enrichment-tasks.test.ts` (`4/4` PASS).
- **Key Invariants:** Discovers `missing-tr`, `missing-en`, `unspecified-role`, `undetermined-language`, and `candidate-review` deterministically in UTF-16 order; treats missing fields as open scope (not errors); caps selection at `<= 50` targets per task.

---

## Checkpoint F3 — Bounded Offline Synthetic Source Registry & Adapter

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/domain/source-registry.ts`, `src/adapters/sources/synthetic-source-adapter.ts`, `tests/unit/source-adapter.test.ts` (`3/3` PASS).
- **Key Invariants:** Enables only `synth-bilingual-lexicon-v1` offline (`rightsVerified: false`, `verificationStatus: 'synthetic-unverified'`, case-sensitive matching, `PD` homonym ambiguity preservation); keeps all 8 external sources (`MeSH`, `SPECIALIST`, `OBO`, `UMLS`, `PubTator 3`, `TDK`, `TÜBA`, `TBT`) registered as metadata-only `disabled` and fail-closed.

---

## Checkpoint F4 — Standardized `ReviewTaskPacket v1` Export

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/domain/review-exchange.ts`, `tests/unit/review-packet.test.ts` (`3/3` PASS).
- **Key Invariants:** `<= 50` targets, `<= 3` blind slots, `<= 256 KiB`, `contextMode: 'none' | 'explicit-scoped-note'` (default `'none'`, max `4096` UTF-16 chars), canonical SHA-256 `taskDigest`, zero unrelated concepts or retained document text, explicit export consent gate.

---

## Checkpoint F5 — Structured `ReviewResponse v1` Verification & Synthetic Simulator

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/domain/review-exchange.ts`, `src/application/review-response.ts`, `tests/unit/review-response.test.ts` (`3/3` PASS).
- **Key Invariants:** Pre-read `> 256 KiB` rejection, JSON depth `<= 16`, `<= 100` suggestions, `<= 32` evidence refs, allowlisted synthetic digests / local deterministic simulator only, strict `taskId`/`taskDigest`/`slotId` binding, canceled async file-read isolation.

---

## Checkpoint F6 — Blind-Slot Comparison Engine

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/domain/review-comparison.ts`, `tests/unit/review-comparison.test.ts` (`3/3` PASS).
- **Key Invariants:** Exact UTF-16 grouping, vote tally strictly separated from `evidenceValidity` (`supported-by-allowlisted-source` | `unverified-claim` | `none`), `canAutoAccept: false`, explicit `selfReportedUnauthenticated: true` disclosure.

---

## Checkpoint F7 — Additive Enrichment Proposal, H1/H2 Guard & Non-Canonical Evidence Report

- **Status:** `CLOSED—VERIFIED` (local; native CI pending).
- **Changed Files:** `src/application/enrichment-planner.ts`, `src/domain/review-guard.ts`, `tests/unit/enrichment-planner.test.ts` (`2/2` PASS).
- **Key Invariants:** `addExpression` only (`<= 250` ops), canonical v1 `{ kind: 'manual', source: null }`, zero verification assertions, proposal-bound `PreCommitBackupProof` + `reviewIntentDigest`, `Cancel proposal`, separate `termforge-non-canonical-evidence-*.json` export.

---

## Checkpoint F8 — Browser-Local `/enrichment` Workspace & Controller

- **Status:** `CLOSED—VERIFIED` (local build + live Chromium walkthrough PASS; native CI pending).
- **Changed Files:** `src/app/enrichment/page.tsx`, `src/features/enrichment/enrichment-controller.ts`, `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/exchange/ExportWorkspace.tsx`.
- **Defects Caught & Fixed via Live Browser Review:**
  1. Moved file reading (`uploadSyntheticResponseFile`) inside `EnrichmentSessionController` so `sessionEpoch`/`responseGen` capture precedes `arrayBuffer()` and pre-read `> 256 KiB` rejection executes before any byte read.
  2. Split `invalidatePacketAndDownstream()` out of `invalidateExchangeAndPlan()` after Round 1 Chromium screenshot inspection revealed that editing Step 3's scoped context note cleared Step 2's offline `sourceLookup`; verified fixed in unit tests and Round 2 Chromium walkthrough (`tümör baskılayıcı p53` + `supported-by-allowlisted-source` preserved end-to-end).
  3. Wired `repo.subscribeRevision` + `RevisionReconciliationController` freshness confirmation, bounded comparison pagination (`25/page`), and `Cancel proposal` control.

---

## Checkpoint F9 — Privacy, Adversarial Input & Recovery Drill

- **Status:** `IMPLEMENTED—VERIFICATION BLOCKED` (unit + live Chromium drill PASS; native GitHub Actions `s4-enrichment-review.spec.ts` pending).
- **Changed Files:** `tests/unit/wp04-privacy-recovery.test.ts` (`4/4` PASS), `tests/e2e/s4-enrichment-review.spec.ts` (aligned BackupPanel locators + `blob:` request filter + scoped sentinel & XSS assertions).

---

## Checkpoint F10 & F11 — Source/Provider Qualification Roadmap & Integrated Closure Handoff

- **Status:** `IMPLEMENTED—VERIFICATION BLOCKED` (all documentation deliverables complete locally; independent native CI qualification pending).
- **Changed Files:** `docs/evaluation/WP04-ACCEPTANCE.md`, `docs/evaluation/WP03-TRANSITION-HARDENING.md`, `docs/handoffs/WP04-IMPLEMENTATION-LEDGER.md`, `docs/handoffs/CURRENT-STATE.md`, `docs/README.md`.
- **Next Exact Step:** Owner manually pushes changes to GitHub to run `.github/workflows/termforge-native-qualification.yml` (`198` native tests) for independent qualification. Stopped strictly before WP05.
