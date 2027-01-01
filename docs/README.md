# Documentation index

## Current decisions and work package

- [WASM and connection verification, 2027-01-01](qualification/TERMFORGE-WASM-AND-CONNECTIONS-2027-01-01.md) updates the local model and provider findings below.
- [Local TermForge candidate, 2027-01-01](qualification/TERMFORGE-LOCAL-2027-01-01.md) covers reviewed saves, recovery, model diagnostics and browser verification on the local branch.
- [G2 bounded acceptance](qualification/G2-ACCEPTANCE.md) — current S0 decision and limits.
- [Application starter qualification](qualification/APP-STARTER-QUALIFICATION.md) — added packages, lock graph and verification.
- [WP01 — Complete Core Application](WP01_COMPLETE_CORE_APPLICATION.md) — consolidated S1a/S1b/S1c package with all 15 tasks.
- [Approved context index](approved/README.md) — authoritative specifications copied from Scientific-Lexicon-Lab commit `438da22aedcaa0eb51a8f5b49d249a0dd1d65c3a`.
- [Master Design owner approval record](decisions/MASTER-DESIGN-APPROVAL.md), [S1 plan index](superpowers/plans/README.md), and [S1 writing-plan review](evaluation/S1-WRITING-PLANS-REVIEW.md) provide planning provenance. The current WP01 authorization clarification supersedes their historical “pending approval” statements for this bounded work package.
- [Historical G2 blocked review](qualification/G2-qualification-historical-blocked.md) — preserved as history; superseded by the current G2 acceptance.
- [S0 independent verification](qualification/S0-VERIFICATION.md) and [controlled S0 npm lock](qualification/S0-package-lock.json) — evidence/reference only; the S0 probe implementation is not part of this application.

## Approved requirements

- [Master Design Baseline v1.0](architecture/MASTER-DESIGN-BASELINE-v1.0.md)
- [S1 Implementation Contracts v0.1](specifications/S1-IMPLEMENTATION-CONTRACTS-v0.1.md)
- [S1a — Foundation and Library](superpowers/plans/2026-11-26-s1a-foundation-library.md)
- [S1b — Extraction and Review](superpowers/plans/2026-11-26-s1b-extraction-review.md)
- [S1c — Export and Recovery](superpowers/plans/2026-11-26-s1c-export-recovery.md)
- [Engineering Decision Workflow](decisions/ENGINEERING-DECISION-WORKFLOW.md)

The linked baseline, contract, plans and workflow are copied verbatim from the approved source snapshot. The WP01 file combines the three plans into one sequential handoff while preserving all task acceptance criteria and execution order.

## Current checkpoint — WP02
WP01 G3 synthetic PASS integrated at `09a505b12db12b5830921120020d3084fe080e8c`. [WP01 independent qualification](evaluation/WP01-INDEPENDENT-QUALIFICATION.md). Next [WP02 Scientific Intelligence execution plan](WP02_SCIENTIFIC_INTELLIGENCE.md), [design and six-cycle decision](superpowers/specs/2026-11-27-wp02-scientific-intelligence-design.md), [current ChatGPT continuation](handoffs/CHATGPT-CONTINUATION-2026-11-27.md). G4 NOT READY; G5 NOT ESTABLISHED. Owner manually pulls and sends task; no WP02 implementation in this documentation commit.

## Current checkpoint — WP02 closed / WP03 start
[WP02 final bounded acceptance](evaluation/WP02-FINAL-QUALIFICATION.md) at `f7857d8d9e11fbcd5e40b1731f8ad52217ea54fd`; [WP03 Data Operations](WP03_DATA_OPERATIONS.md), [design](superpowers/specs/2026-11-27-wp03-data-operations-design.md), [single execution handoff](handoffs/WP02-CLOSE-WP03-START.md). Prior checkpoint sections historical. G4 NOT READY; G5 NOT ESTABLISHED; no release. Owner manually pulls and supplies combined prompt.

## Current checkpoint — WP03 native PASS, conditional WP04 transition
[WP03 qualification](evaluation/WP03-FINAL-QUALIFICATION.md), [combined handoff](handoffs/WP03-CLOSE-WP04-START.md), [WP04 plan](WP04_SOURCE_ENRICHMENT_AI.md), [design](superpowers/specs/2026-11-27-wp04-source-enrichment-ai-design.md). H1–H3 mandatory at F1 before F2. Native combined verification pending for new source. G4 NOT READY; G5 NOT ESTABLISHED; release NOT APPROVED.

## Current checkpoint — WP03 H1–H3 & WP04 Source Enrichment & AI (`F1–F11`) implemented (2026-11-30)
[WP04 acceptance & F10 roadmap](evaluation/WP04-ACCEPTANCE.md), [WP03 transition hardening report](evaluation/WP03-TRANSITION-HARDENING.md), [WP04 implementation ledger](handoffs/WP04-IMPLEMENTATION-LEDGER.md), [current state](handoffs/CURRENT-STATE.md). Verdict: **IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING**. Local AI Studio verification PASS (`164/164` unit tests, typecheck, production build, live Chromium walkthroughs); independent native GitHub Actions CI run (`npm ci`, `npm run test:gate`, `30` E2E specs) pending manual owner sync. Stopped strictly before WP05. `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.

## Current checkpoint — WP04 native failure / combined WP05 transition
[WP04 qualification](evaluation/WP04-FINAL-QUALIFICATION.md), [combined handoff](handoffs/WP04-CLOSE-WP05-START.md), [WP05 plan](WP05_PHRASEBANK_EDITORIAL.md), [design](superpowers/specs/2026-12-01-wp05-phrasebank-editorial-design.md). 199/200 native at c0bf5e0; P1 remediation mandatory before P2. No WP06. G4 NOT READY, G5 NOT ESTABLISHED, no release.

## Current checkpoint — WP04 `P1 (T1–T3)` & WP05 Phrasebank & Editorial (`P2–P10`) implemented (2026-11-30)
[WP05 acceptance & P9 interchange/corpus roadmap](evaluation/WP05-ACCEPTANCE.md), [WP04 transition hardening report](evaluation/WP04-TRANSITION-HARDENING.md), [WP05 implementation ledger](handoffs/WP05-IMPLEMENTATION-LEDGER.md), [current state](handoffs/CURRENT-STATE.md). Verdict: **IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING**. Local AI Studio verification PASS (`185/185` unit tests, typecheck, production build, local Chromium `s5`/`s4`/`s3` E2E & visual review); independent native GitHub Actions CI run (`npm ci`, `npm run test:gate`, `185` unit tests, `31` E2E specs) pending manual owner sync. Stopped strictly before WP06. `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.

## Current checkpoint — WP05 accepted / WP06 start
[WP03–WP05 final qualification](evaluation/WP05-FINAL-QUALIFICATION.md), [combined handoff](handoffs/WP05-CLOSE-WP06-START.md), [WP06 plan](WP06_SCIENTIFIC_WRITING_QA.md), [design](superpowers/specs/2026-12-01-wp06-scientific-writing-qa-design.md). 222/222 native PASS at 21f8ea6. No WP07. Nonblocking residuals carried to integrated final review after WP07. G4 NOT READY, G5 NOT ESTABLISHED, no release.

## Current checkpoint — WP06 Scientific Writing QA (`Q1–Q9`) implemented (2026-11-30)
[WP06 acceptance report](evaluation/WP06-ACCEPTANCE.md), [WP06 implementation ledger](handoffs/WP06-IMPLEMENTATION-LEDGER.md), [current state](handoffs/CURRENT-STATE.md). Verdict: **IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING**. Local AI Studio verification PASS (`197/197` unit tests across `52` files, typecheck, production build, local Chromium `s6`×2 and `s5`/`s4`/`s3` E2E & visual review); independent native GitHub Actions CI run (`npm ci`, `npm run test:gate` [`4`], `197` unit tests, `2` prod observations, `32` E2E specs) pending manual owner sync. Stopped strictly before WP07. `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.


## Current checkpoint — WP06 accepted / WP07 final feature package
[WP06 qualification](evaluation/WP06-FINAL-QUALIFICATION.md), [combined handoff](handoffs/WP06-CLOSE-WP07-START.md), [WP07 plan](WP07_TURKISH_ADVANCED_FEATURES.md), [design](superpowers/specs/2026-12-01-wp07-turkish-advanced-features-design.md). 235/235 native PASS at 369c5ac. Stop before final integrated review. G4 NOT READY, G5 NOT ESTABLISHED, no release.

## Current checkpoint — WP07 Turkish & Advanced Features (`U1–U9`) implemented (2026-12-01)
[WP07 acceptance report](evaluation/WP07-ACCEPTANCE.md), [WP07 implementation ledger](handoffs/WP07-IMPLEMENTATION-LEDGER.md), [final integrated review register](evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md), [current state](handoffs/CURRENT-STATE.md). Verdict: **IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING**. Local AI Studio verification PASS (`211/211` unit tests across `59` files, typecheck, production build, local Chromium `33/33` E2E across `:3000` + `:3100` & visual review); independent native GitHub Actions CI run (`npm ci`, `npm run test:gate` [`4`], `211` unit tests, `2` prod observations, `33` E2E specs) pending manual owner sync. Stopped strictly after WP07 and before the Final Integrated Review. `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.


## Current checkpoint — WP07 accepted / Final Integrated Review & Hardening
[WP07 final qualification](evaluation/WP07-FINAL-QUALIFICATION.md), [handoff](handoffs/WP07-CLOSE-FINAL-REVIEW-START.md), [R1–R10 plan](FINAL_INTEGRATED_REVIEW_HARDENING.md), [design](superpowers/specs/2026-12-01-final-integrated-review-design.md). 250/250 native PASS at 916dbe7. All bounded feature packages complete; owner-authorized final review only. G4/G5/G6 unchanged.

## Current checkpoint — Final Integrated Review & Hardening (`R1`–`R10`) completed locally (2026-12-01)
[Final Integrated Review Report](evaluation/FINAL-INTEGRATED-REVIEW-REPORT.md), [updated Final Integrated Review Register](evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md), [Final Integrated Review Ledger](handoffs/FINAL-INTEGRATED-REVIEW-LEDGER.md), [G4 Real-Data Readiness Checklist](evaluation/G4-REAL-DATA-READINESS.md), [G5 Scientific Holdout Protocol](evaluation/G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md), [current state](handoffs/CURRENT-STATE.md). Verdict: **`HARDENED — INDEPENDENT FINAL QUALIFICATION PENDING`**. Local AI Studio verification PASS (`225/225` unit tests across `63` files, `0` typecheck errors, production build PASS, `34/34` production E2E specs across `24` files PASS, `2/2` production qualification specs PASS, and `8`-route desktop/mobile browser audit PASS); independent native GitHub Actions CI run (`npm ci`, `npm run test:gate`, `225` unit tests, `34` E2E specs, `2` production observations) pending manual owner sync. Stopped cleanly after `R10`. `D3 DOCX EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.


## Final bounded engineering checkpoint — 2026-12-01
[Final native qualification](evaluation/FINAL-NATIVE-ENGINEERING-QUALIFICATION.md), 265/265 native PASS at 1a141d8; WP01–WP07 + R1–R10 complete within tested synthetic scope, documented residuals. No further package authorized. G4 NOT READY, G5 NOT ESTABLISHED, G6 NOT APPROVED.

## TermForge evolution — three-block plan
[Roadmap](evolution/ROADMAP.md), [Block 01 handoff](handoffs/EVOLUTION-BLOCK01-START.md). Historical final 265/265 at 1a141d8; research snapshot 5168bee28919bb88fdaeb80233d60e4c0bf94d2e. Block 01 only on owner prompt, no v2 migration until separately authorized. G4/G5/G6 unchanged.

## Current checkpoint — TermForge 2.0 Evolution Block 01 (`B1-01`–`B1-10`) implemented locally (2026-12-01)
[Block 01 Acceptance & Handoff Report](evaluation/BLOCK01-ACCEPTANCE.md), [Block 01 Synthetic Evaluation](evaluation/BLOCK01-SYNTHETIC-EVALUATION.md), [Block 01 Implementation Ledger](handoffs/BLOCK01-IMPLEMENTATION-LEDGER.md), [Current State](handoffs/CURRENT-STATE.md). Verdict: **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**. Local AI Studio verification PASS (`252/252` unit tests across `72` files, `0` typecheck errors, production `next build` PASS, frozen `dev`/`eval` synthetic comparison + 5k scale observation PASS, and live `playwright-cli` cross-workspace desktop/mobile + privacy audit PASS with `0` console/page/network errors); independent native Linux GitHub Actions CI run (`npm ci`, `npm run test:gate`, `252` unit tests, `35` E2E specs, `2` production observations) pending manual owner sync. Stopped cleanly after Block 01 (Block 02/03 NOT started). `D3 DOCX EXCLUDED`; `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`.


## Evolution — Block 02 authorized
[Execution handoff](handoffs/EVOLUTION-BLOCK02-START.md), [roadmap](evolution/ROADMAP.md), [final review queue](evolution/FINAL-REVIEW-QUEUE.md). Block 01 implemented locally; native review deferred to Block 03 by owner, not a native qualification pass. Canonical v2 authorized within Block 02 design only. G4/G5/G6 unchanged.
