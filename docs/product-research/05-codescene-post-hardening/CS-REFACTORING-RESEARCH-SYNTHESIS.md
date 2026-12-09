# TF-CS-01 — Independent refactoring research: critical synthesis and proposed execution design

**Status:** PROPOSED — owner approval required; not an implementation dispatch  
**Date:** 2026-12-09  
**Product baseline:** `c4596377257f7ee20bae2d302445a5619e1f941b`  
**Research snapshot:** `934282db8400a6c5fea37db2e0eff417b47716fa`  
**Original Studio report:** [CS-INDEPENDENT-REFACTORING-RESEARCH-REPORT.md](CS-INDEPENDENT-REFACTORING-RESEARCH-REPORT.md), preserved unedited  
**Prior evidence:** [X-RAY-EVIDENCE.md](X-RAY-EVIDENCE.md), [ANALYSIS-AND-REFINEMENT-ROADMAP.md](ANALYSIS-AND-REFINEMENT-ROADMAP.md), [CS-W1-CANONICAL-PLANNING-AND-VALIDATION-DISPATCH.md](CS-W1-CANONICAL-PLANNING-AND-VALIDATION-DISPATCH.md)  
**Assignment:** [CS-INDEPENDENT-REFACTORING-RESEARCH-ASSIGNMENT.md](CS-INDEPENDENT-REFACTORING-RESEARCH-ASSIGNMENT.md)

## 1. Executive decision

The research is useful as a second design perspective, especially for cross-file duplication and boundaries that should not be unified. It is not a qualified implementation plan. Retain its original report, correct its evidence in this separate document, and integrate the defensible proposals into a small number of coherent delivery waves. Do not execute the twelve proposals or all 37 file changes indiscriminately.

The architect recommends one consolidated W1 focused on canonical planning and strict validation, followed by separate scientific, presentation, and conditional runtime work. Internally ordered checkpoints are for the executing agent, not additional owner synchronization cycles. The existing W1 dispatch remains held; only an approved, revised dispatch may supersede it. No product code, tests, dependency, configuration, or schema changes are authorized by this synthesis.

## 2. Evidence identity and reliability

The GitHub comparison from assignment commit `cf00e06c7201f3e193f2325dbafb880caf9b37bf` to report commit `934282db8400a6c5fea37db2e0eff417b47716fa` contains only the added 586-line research Markdown file. Studio reports 37/37 inspected. Architect reviewed its proposals, file matrix, and targeted high-risk source and test excerpts; this is not an independent complete inspection of every source line of all 37 files. No new CodeScene measurement, execution of tests, provider call, or independent agent run was performed in this review.

Last qualified product baseline is `c4596377257f7ee20bae2d302445a5619e1f941b`, native run #138 (48356451719): 736/736 unit tests in 138 files, 123/123 E2E, 4/4 gates, 2/2 performance tests, typecheck/build/audit/lock/source checks passed. This is historical baseline evidence, not a new test result for proposed changes.

### 2.1 Measurement correction

| Evidence | Correct interpretation |
|---|---|
| 37-file physical-line matrix | Its rows sum to 66,380, not the reported 67,385. |
| 37-file analyzed-LoC matrix | Its rows sum to 61,475, not 61,996. This is the historical 61,134 selected cohort plus the 341-line F11 analyzed delta, not a fresh whole-cohort measurement. |
| CS-A1a F11 | Code Health 1.55 → 1.11; analyzed LoC 4,259 → 4,600; physical lines 4,600 → 4,974; friction 11 → 14. System 6.26 → 6.23, hotspot 6.9 unchanged, 18/52 unchanged. |
| Original 882-line attribution method | Not separately identified with a complexity score in the original X-Ray evidence. Report's cc=230 is unsupported; earlier cc=359 claim was removed. Current orchestrator is 40 analyzed LoC / cc 2. |
| Current verified attribution helpers (analyzed LoC/cc) | finalize 148/36; trusted 89/36; immutable 82/29; enriched trusted 51/26; add-expression 90/21; derived rows 74/20; enriched historical 59/20. Planner 863/95, approval 231/57, receipt verifier 99/25. Executor 1,016 physical lines is not a measured baseline complexity value. |
| Causal explanation | In-file extraction did not deliver the hoped-for score improvement; complexity remains in helpers and the file grew. This supports considering cohesive module boundaries, not a proven attribution of score causation to any particular metric or a promise of score recovery. |
| Claimed local complexity numbers and target scores | Treat as hypotheses unless a reproducible tool, metric definition, exact source, and output are available. Do not enforce all functions cc<=20 or guarantee a target Code Health score. |
| Cohort completeness | The 37 files are the observed selected cohort, not a verified complete inventory of all CodeScene refactoring targets. |
| Five waves | The report numbers five waves but lists 1A, 1B, 2, 3, 4, 5 (six named blocks). Consolidate by dependencies and risk, not labels. |

### 2.2 Source references requiring correction

At the research snapshot, the following F11 identifiers used by the report were not found: `VerificationLoopStateParams`, `VerifyCreateConceptRowParams`, `VerifyModifyConceptGroupParams`, `verifyModifyConceptGroup`, `verifyOpAgainstExpectedSpec`, `verifyUpdateExpressionField`, `verifyCreateConceptRow`, `verifyHistoricalOpEvidence`. Do not design edits against those names. Locate current exported/private symbols and call sites.

F30 actually exposes `ensureLoaded` and `embedTextBatch` (approximately 1063 and 1458), not the cited `initializeRuntime` and `embedBatch`. F32 has `reconcileWithCanonical`; cited `reconcileAndSchedule` and `runWorkerLoop` were not found. F29 has `initializeCheck` (641), `installOrRepair` (738), `installOrRepairManagedDisk` (1125), `downloadSingleEntry` (1157); the claimed `verifyCachedInstallation`, `probeAndReuseLoopbackDirectory`, `startInstall` were not found. F17 has `stageUploadedFile` (551), not the cited `uploadIntakeFile`. F37 path is `tests/e2e/tf-ou01-localization-coverage.spec.ts`, not `tests/ee2/...`. Line locators refer to the research snapshot, not future edited code.

The claim that the prior W1 dispatch restricted work to in-file helper extraction is incorrect. Its scope already allows cohesive internal modules; W1-01 suggests planning, approval and attribution modules. Modular boundaries therefore represent convergence of the two analyses, not a newly discovered incompatibility. Studio disclosed prior roadmap exposure; this is a best-effort independent perspective, not a blind experiment.

### 2.3 Test-reference audit

The report names 22 distinct literal unit-test paths. Exactly four exist at the pinned repository tree: `writing-qa-bilingual.test.ts`, `writing-qa-editorial.test.ts`, `phrasebank-discovery.test.ts`, `siwc-runtime.test.ts` (under tests/unit). The following 18 named files were not found:

- staging-promotion.test.ts; tf-harden-01-a-to-f.test.ts; shared-terminology-review.test.ts
- staging-ai-review.test.ts; saved-lexicon-review.test.ts; staging-collections-store.test.ts
- review-inbox-store.test.ts; review-inbox.test.ts; discover-ai-review.test.ts; staging-reconciliation.test.ts
- hybrid-retrieval.test.ts; local-model-installer.test.ts; transformers-embeddinggemma2.test.ts; semantic-index-coordinator.test.ts
- ai-review-controller.test.ts; enrichment-controller.test.ts; data-operations-controller.test.ts; markdown.test.ts

The cited 65/65 and 19/19 results for nonexistent paths are not usable evidence. This does not demonstrate a product regression or invalidate all the architectural reasoning. Actual source-backed baseline test references are listed in section 5. An existing file name alone does not establish the claimed coverage. New work must identify actual assertions and add missing characterization tests.

## 3. Proposal-by-proposal adjudication

| Studio ID | Decision | Scope and rationale |
|---|---|---|
| RF-001 | ADAPT | F11: cohesive private modules, exact expression-spec reuse, planner/approval boundaries; keep trust proofs, receipt recovery, executor distinct. |
| RF-002 | ADAPT | F09/F10: shared canonical planner extraction first; do not unify field-evaluation pipelines with different omitted-field and coverage semantics. |
| RF-003 | ADAPT | F03: strict allowlists and receipt/manifest validation; reuse existing shared validator; do not merge mutation/transaction paths. |
| RF-004 | ADAPT | F02/F08: pure validation and projection only; do not turn sanitization into validity checking or unify persistence transactions. |
| RF-005 | ADAPT | F04/F10/F12: source-specific deterministic grounding, staging reconciliation and scope/proposal preparation; preserve identities and actual coverage. |
| RF-006 | ADAPT | F13/F14: ordered scientific QA stages; directional findings are not symmetric. Preserve offsets, locale ambiguity, advisory-only policy and ordering. |
| RF-007 | NEEDS EVIDENCE | F06/F07/F29/F30/F32: correct source locators, demonstrate actual avoidable duplication and trust/eligibility parity before any runtime plan. |
| RF-008 | ADAPT | F20/F22/F24/F27/F28/F31/F34: accept non-unification boundaries; consider stateless capability helpers only after parity proof. Hold shared stateful consent/query hooks. |
| RF-009 | HOLD | F15/F17: existing shared backup/authorization machinery already exists. New abstraction not justified; commit/backup/CAS lifecycle remains frozen. |
| RF-010 | ACCEPT (bounded) | F16/F19/F25/F26/F31: controlled presentational seams, not a generalized reset/state owner or lifecycle rewrite. Other views only with evidence. |
| RF-011 | ADAPT | F01: scanner decomposition only with exact UTF-16 exclusion spans, warnings, precedence, pointer progress and dialect parity. |
| RF-012 | NEEDS EVIDENCE | F36: JSON/SSE branches are not semantically identical; characterize real differences before proposing any shared parser. |

Totals: 1 ACCEPT (bounded), 8 ADAPT, 2 NEEDS EVIDENCE, 1 HOLD. Acceptance is a design recommendation, not authorization to edit. Rejected *subproposals* include universal proof evaluators, generic stateful consent hooks, unconditional transaction/preparation merging, duplicate backup abstractions, and numerical score guarantees.

### 3.1 RF-001: reuse construction, not proof authority

In F11 `src/application/staging-promotion.ts`, planner lines ~960–1033 repeat much of the expression-spec derivation in the existing private `deriveExpectedCreateExprSpecs` (~2118–2203). This is a defensible concrete improvement. The existing helper takes an object containing rowWorkingValues, enExpression, trExpression, abbreviation; do not call it with the entire row. Supply the actual approved selection from the planner. Preserve trim, exact text and formatLanguageUse equality, language/role/preferred ordering, abbreviation language fallback, input selection, and exact emitted operations. Establish independently fixed expected payload/spec fixtures before replacing the duplicated construction, to avoid shared planner/verifier bugs passing an equivalence test that uses the same helper on both sides.

Do not collapse `verifyCreatedStagedRowAgainstTrustedPayload` (~2826–2914) and `verifyCreatedStagedRowAgainstImmutableSnapshot` (~2916–2997). The former relies on authenticated committed payload evidence, operation kind, concept/first expression, metadata and secondary audited IDs, and homonym reason. The latter establishes immutable actual snapshot/revision constraints (including concept revision relative to secondary additions and expression revision zero). Shared pure comparisons are conceivable only *after* independent trust checks and explicit negative characterization. They are not interchangeable verification authorities.

Expected-op mapping occurs both in `buildPendingManifestSpec` (~4307+) and `commitAuthorizedProposalUnderLock` (~4775+). Similar structure alone does not establish equivalent timing, snapshot or proof requirements. Do not deduplicate those execution paths in W1. Existing CS-A1a behavior is preserved. Keep public facade and dependency direction; cohesive attribution/planning/approval internal modules are preferable when acyclic and meaningful. Receipt/reconciliation/recovery/executor boundaries (~3469, 3584, 3683, 3821, 3959 onward) stay stable. No target file count or maximum complexity dictates the split.

### 3.2 RF-002: preserve field truthfulness

In F09 `shared-terminology-review.ts` planner ~1483–2305, isolate deterministic canonical planning behind unchanged public entry points. Do not merge its `makeProposal` (~444–526) with F10 `staging-ai-review.ts` `addFieldProposal` (~1149+). Discover's wasExplicitlyEvaluatedByProvider allows the absence of an explicit-proposals array, and assessment-only can return an abstained not-applicable proposal with coveredByReview. Staging can skip assessment-only/unrequested fields entirely; external coverage requires a nonlocal recommendation, not marked omitted, and an explicit field or top-level signal. Their evidence, trimming and injection context differ. These are observable domain contracts, not cosmetic duplication.

Reuse only genuinely equivalent pure predicates, including already-shared protected-notation/injection handling; preserve exact provider omission, abstention, local/external, selected/rejected, deep-review, and no-auto-link behavior. No change to reconcileSharedReviewBatchAgainstSnapshot in W1. W2 may revisit small leaf helpers after explicit truth tables for both surfaces.

### 3.3 RF-003 and RF-004: validation is not a transaction

F03 `staging-collections-store.ts` already shares `validateExpectedOpsList` (~1166–1236) for receipt (~1317) and manifest (~1495). Do not introduce a redundant new shared validator. The ID-list loops (~1247–1267 and ~1420–1444) have similar structure but different error prefixes (Promotion receipt vs pendingPromotionManifest). Preserve first failure, labels, duplicate behavior and exact bounds. Extract cohesive pure allowlist/parsing stages, preserving exact validation, manifest/receipt provenance and digest/recovery contracts. Do not introduce extra rejection rules under the guise of refactoring.

F02 `review-inbox-store.ts` RAM and Dexie write paths (~962+ and ~1438+) differ in observable diagnostics (quota reached vs exceeded). Builders including buildAllowlistedExpectedOps (~492 onward) sanitize/bound input; read validators (~673, ~747) establish validity. Do not derive acceptance from a sanitizer that truncates or drops data. Proposed commitEvaluationStatusUpdate was not found in inspected source. Preserve strict nontruncation, forbidden keys, quota/TTL, opt-in persistence, generation fencing, lock ownership and failure behavior. No fake IndexedDB replacing actual native qualification. F08 `review-inbox.ts` projection (~758–1058) is a suitable deterministic decomposition candidate if dedup/order/coverage/counts are exact. Apply/reconcile, storage writes, and transaction orchestration remain unchanged.

### 3.4 RF-005, RF-006, RF-011: science and source identity

F04/F10/F12 have related but not identical grounding scopes and provenance. Extract deterministic source-specific stages only; preserve packet boundaries, ordered IDs, payload digests, omission and partial coverage, scope signatures, exact source span offsets and unresolved/conflict outcomes. No normalization that silently merges scientific identifiers.

In F13 `writing-qa-bilingual.ts`, matched-source numeric loop (~1099–1177) performs locale-ambiguity handling, advisoryOnly and autoRewriteForbidden, while target-side loop (~1180+) accounts for unmatched extra values. They are not mirror-image logic. Preserve both language directions, first-failure behavior, finding order, severity, warning budget, numeric ambiguity and prohibition of automatic rewriting. F14 editorial stages remain separate from bilingual QA.

F01 scanner (~112–416) checks LaTeX at ~125 before generic escape and emits unsupported warnings (~133, ~184). A helper returning only nextIndex and exclusion can lose warnings. Require exact warning, exclusion, source byte/text and half-open UTF-16 parity for closed/unclosed delimiters, escapes, code/math/LaTeX, dialect differences and pointer progress. No parser replacement.

### 3.5 RF-008 and RF-010: controlled views and deliberate non-unification

The non-unification table is particularly valuable. F20 and F28 have separate provider capability and consent ownership (F20 ~298,612,658,665; F28 ~406,659,704,712); F22 has its own consent/liveness boundaries (~1063,1116,1135). Pure capability descriptors may converge if exact inputs/results match, but consent authority, session/credential identity, frozen queue coverage, async stale/unknown states and callbacks must remain surface-owned.

The explicit semantic query lifecycle differs across DiscoverInspector (identity ref ~146, abort ~204), LibraryWorkspace (~411,473,490), PhrasebankWorkspace (~475,563,580), ContextualLlmAdvisoryPanel (~311,383,390,403), and debounced GlobalSearchProvider (~465). Preserve each request's task, source corpus, budget, eligibility, abort, generation and stale-response guards. Do not build one generic stateful hook from similar-looking fragments. Shared pure functions require a surface-by-surface contract matrix and regression evidence.

F25 source-text change (~393), clearActiveRunForPolicyChange (~422), file input (~529), analyze (~582) and clear (~691) have different reset meanings. Do not centralize reset behavior merely because some setters recur. RF-010 is accepted only for controlled render/projection seams with parent-owned state and unchanged handlers, DOM/test IDs, keys, focus, locale, route behavior, scientific data and visibility. No new product UX. M01–M06 provide a qualified pattern for this narrower choice.

### 3.6 RF-007, RF-009, RF-012: defer risky abstractions

RF-007 needs current symbol inventory and a demonstrated benefit. Asset install/cache trust, retrieval eligibility, rank fusion, index reconciliation, inference cancellation, vector model/backend/revision/dimension, RAM vs durable lifecycle are separate authorities. Never use generic normalization or generic cache abstraction to conceal those differences. Runtime work is conditional, not a reward for low Code Health.

RF-009 proposes sharing backup preparation although F15/F17 already import and use createValidatedPreCommitBackupOffer (~F15:39/735, F17:32/1076) and verifyPreCommitCommitAuthorization (~F15:40/872, F17:33/1242). Preserve real backup proof, explicit offer/decision, unlocked human confirmation, locked recheck, partial batch outcome, CAS, exact authorized digest and receipt verification. No new duplicate abstraction. Revisit only a specific verified residual problem.

RF-012 is not safe as a direct JSON/SSE merge. F36 `siwc-runtime.ts` explicit JSON (~833–837) treats absent status or incomplete status as RESPONSE_INCOMPLETE. Missing content-type branch (~942–946) tests only incomplete status; absent status without provider error can yield STREAM_NOT_COMPLETED. Explicit JSON bound (~788–791), headerless SSE bound (~866) with separate JSON bound (~900), and stale-check order (explicit SSE parse before isCurrent ~759–760 vs headerless check ~868 before parse) differ. Actual SSE parser is parseSiwcSseText, unsupported type gives SIWC_STREAM_REQUIRED (~993), not a generic provider-protocol-mismatch label. These are source observations, not a reproduced runtime defect. Characterize each branch and status/size/stale outcome before any pure parsing extraction. If behavior is to change, obtain separate explicit approval. Preserve provider auth, token secrecy, refresh, transport and no automatic resend of unknown outcomes.

## 4. Revised finite delivery design (recommended, not approved)

| Wave | Target responsibilities | Existing proposals | Limits / completion |
|---|---|---|---|
| W1 — Canonical planning and strict validation | F11, F09, F03, F02, F08 | RF-001–004 narrowed | One consolidated Studio implementation/sync. Internal checkpoints A–D below. Exact outputs, proof and storage contracts preserved. No execution/receipt/recovery/transaction or field-pipeline merge. |
| W2 — Scientific reconciliation and QA | F04, F10, F12, F13, F14, F01 | RF-005,006,011; residual pure field helpers from RF-002 only if proved | Ordered checkpoints for grounding/staging, bilingual/editorial, scanner. Separate scientific/locale/span/coverage truth tables. One consolidated qualification. |
| W3 — Controlled workspace presentation | F16, F19, F25, F26, F31 and justified narrow seams in F20, F22, F24, F27, F28, F34 | RF-008,010 | Presentational extraction or pure capability parity only; retain parent state/consent/async ownership, no generic reset or universal panel. No mandatory edits to every listed file. |
| W4 — Conditional runtime work | F06, F07, F29, F30, F32, F36; F15/F17 only if a separate justified issue is approved | RF-007,009,012 | Not authorized or automatic. Obtain corrected source evidence and focused risk-specific approval; may conclude with no changes. |

### W1 internal checkpoints

- **A — Staging promotion (F11):** freeze fixed baseline fixtures for exact selected expressions, operation and digest/order output and trusted/no-trusted-payload negative proofs. Preserve completed CS-A1a. Establish acyclic internal attribution/planning/approval modules if useful; relocate tested proof logic without combining authority. Replace only confirmed expression-spec construction duplication using actual helper signature and independent expected results. Separate planning/approval pure stages; unchanged executor and existing receipt/recovery behavior. Verify exported contract, dependencies and no new side effects.
- **B — Shared terminology planner (F09):** isolate pure ordered canonical operation preparation, keeping acceptance/link eligibility, metadata, revision/coalescing, batching and preview/skip semantics exact. Do not share Discover/Staging field evaluation in this checkpoint. No change to commit/receipt reconciliation.
- **C — Staging store validation (F03):** pure strict allowlist decomposition, reuse the already-shared expected-op validator, preserve list labels and failure ordering, receipt/manifest shapes, provenance and integrity. Preserve all adapter transaction, write, mode, restore, lock and CAS behavior.
- **D — Review Inbox (F02/F08):** strict pure validation separation only; do not replace read validators with sanitizers or unify RAM/Dexie transactions. Deterministic projection decomposition with exact ordering, dedup, coverage and counts. Preserve write/receipt/reconcile, TTL, quota, persistence and generation boundaries.

Checkpoints are sequential within the one wave; they are not four separate owner dispatches or syncs. If a proposed extraction requires changing observable behavior, expanding scope or weakening proof, leave the seam intact, record HOLD, and continue independent authorized work only. Before implementing, produce a revised dispatch with precise allowlist, new internal file names and import directions, characterization cases, scope fences, stop conditions and rollback plan. Do not automatically reuse the older W1 document.

### Protected file register

F05 extraction.ts, F18 DataOperationsPanel.tsx, F21 ai-review-controller.ts, F23 CandidateTable.tsx, F33 locale-catalog.ts, F35 WritingQaWorkspace.tsx, F37 localization-coverage E2E remain HOLD/no-change in this design. This is a prioritization and risk decision, not a certification that their Code Health or all behavior is ideal. Do not alter existing baseline tests simply to satisfy a refactoring score. Any additive characterization must be explicitly allowed in the revised wave dispatch.

## 5. Test evidence and qualification design

The following actual unit suites were inspected for test names/assertions in this review (counts are observed test inventory, not newly executed passes).

| Actual tests/unit file | Relevant established coverage |
|---|---|
| tf-ai-01-g05-staging-review-promotion.test.ts (8 tests) | Field coverage/consent, selective operations, synthetic 2,000 rows and <=250 batching, partial CAS/no replay, stale, exact approval/backup/recovery, provenance/quota. |
| tf-research-03-independent-review-closure.test.ts (21) | Create/add receipts, tampered row/op, partial, metadata refusal vs authenticated payload, malformed manifest, changed digest, unlocked confirmation, concurrent mutation/epoch/restore lock, batch re-registration, Q01 content/selected-field binding, A1a characterization. |
| tf-research-03-final-corrections.test.ts (6) | N03, ownership/digest, v2 recovery/batching, backup/immutable approval, coverage. |
| tf-ai-01-g04-staging-collections-reconciliation.test.ts (7) | Reconciliation cases, stale, RAM/quotas/forbidden keys/SHA/CAS, 2,000 rows, writes and malformed recovery. |
| tf-ai-01-g01-shared-review-discover.test.ts (9) | Scope, packet limit, queue, protected notation/injection, selective fields, explicit linking, unknown/stale state and revision coalescing. |
| tf-ai-01-g02-saved-lexicon-inbox.test.ts (6) | Saved scale/incremental/stale, safe fill, multi-batch, RAM/TTL/CAS/generation. |
| tf-ai-01-g02-corrections-and-g03-qualification.test.ts (9) | Exact consent/epoch, stale/unknown/ordered, receipts/nontruncation, scale/adversarial. |

Additional actual tree paths for later test planning (existence verified; coverage not fully audited): block01-b1-09-academic-markdown.test.ts, fc05-local-embedding-inference.test.ts, fc06-incremental-semantic-index.test.ts, fc06-semantic-contract-and-retrieval.test.ts, fc08b-phrasebank-studio-workflows.test.ts, fc09-data-operations.test.ts, h1-h2-data-operations-hardening.test.ts, r1-safety-hardening.test.ts, enrichment-planner.test.ts, enrichment-tasks.test.ts, writing-qa-bilingual.test.ts, writing-qa-editorial.test.ts, writing-qa-engine.test.ts, writing-qa-controller.test.ts, writing-qa-terminology.test.ts, siwc-core.test.ts, siwc-runtime.test.ts, siwc-session-store.test.ts, siwc-metadata.test.ts, review-packet.test.ts, review-response.test.ts, staging-mapping.test.ts, staging-review.test.ts, phrasebank-discovery.test.ts. Select exact assertions by reading source before dispatch.

Relevant existing E2E suites include tf-ai-01-g01-discover-journey.spec.ts, tf-ai-01-g03-integrated-review-and-idb.spec.ts, tf-ai-01-g04-staging-collections-idb.spec.ts, tf-ai-01-g05-staging-review-promotion-idb.spec.ts, tf-research-03-independent-review-closure-idb.spec.ts, tf-research-03-q03-ai-panel.spec.ts, tf-research-03-m03-m06-ai-panel-parity.spec.ts, uxp06-review-data.spec.ts. Preserve these tests. Add independent fixed expected results and negative characterizations before refactoring rather than using the same shared helper as the oracle. Local Studio limitations must be explicitly reported; post-owner-sync native CI is required for the exact resulting product SHA. One full qualification per coherent delivered wave; CodeScene comparisons at meaningful delivery boundaries, not every helper move.

Mandatory W1 characterization: exact selected vs rejected expression spec/payload order and language/role/preferred rules; byte/digest parity; trusted payload and immutable snapshot negative proofs independently; 250 actual operations and partial batch behavior; approval/digest/revision/epoch/backup constraints; malformed receipt/manifest and exact validation failure order/messages; RAM/Dexie persistence boundaries, no truncation/forbidden keys; projection order/dedup/coverage/unknown status. No test deletion, relaxation, fabricated run evidence or expected-output regeneration to conceal regression. Inspect actual test files and commands, not the unverified names in the independent report.

## 6. Six-Cycle Iterative Refinement — architect synthesis

| Cycle | Decision / refinement |
|---|---|
| 1 — Intent and scope | Reduce accidental complexity without behavior change or a new product release. Keep the useful 37-file evidence and second perspective; reject debt-score chasing and wholesale rewrite. |
| 2 — Architecture and semantics | Separate cohesive pure rules behind stable facades. Preserve trust, science, persistence, approval, consent, and lifecycle as independent authorities. Source comparison identifies actual semantic divergences that similarity metrics miss. |
| 3 — Evidence and reuse | Reuse deriveExpectedCreateExprSpecs with exact inputs, the existing validateExpectedOpsList and backup authorization mechanisms. Correct unsupported metrics, symbol names and test paths. Treat unmeasured scores as unknown. |
| 4 — Failure and integrity | Guard against common-mode oracle errors, payload/snapshot trust collapse, sanitization-as-validation, changed first-failure behavior, stale identity, unknown resend, and partial commit regression. Independent expected fixtures and negative proof tests precede movement. |
| 5 — Efficiency and delivery | Consolidate W1 into one owner sync/native qualification with four agent-managed checkpoints. Follow with science and presentation waves; conditional runtime work only if justified. Avoid repeated research assignments and unnecessary micro-deliveries. |
| 6 — Challenge and reconcile | Accept controlled views, adapt eight proposals, hold or require evidence on three. Correct mistaken characterization of prior W1: modules were already allowed. Preserve original report and all baseline qualification evidence. No new dispatch before owner approval; no code changes here. |

Brainstorming, receiving-code-review and verification-before-completion principles informed this source-based critical review. No autonomous reviewer, separate full static-analysis engine, new test run or new CodeScene job is claimed.

## 7. Governance and next decision

All existing project invariants remain binding: canonical v2 and frozen v1 recovery; sole proposeChange → approveChange → applyChange; exact authorized payload/digest/generation/revision/CAS, actual backup proof, audit/provenance/lifecycle/assertions/relations; <=250 actual ops/batch; no global cross-store atomicity, replay, silent fallback or autoapproval. Preserve distinct canonical/staging/Inbox/Phrasebank/derived layers, RAM-only AI by default, explicit opt-in storage, retention, no raw prompts/responses/tokens/manuscripts/query vectors/telemetry persisted. Preserve scientific strings, original half-open UTF-16 spans, EN/TR locales and routes. No dependency, lock, schema, CI, provider, real-data or feature expansion. G1 DOCX/PDF unqualified, G4 real-data not ready, G5 scientific validation not established, G6 release not approved, R4 not authorized. Native synthetic qualification is not live-provider verification or Owner acceptance.

This document is a decision proposal. Owner approval of the design is the next gate. On approval, prepare the revised consolidated W1 implementation dispatch and one short Studio prompt pointing to it and the source-pinned research synthesis. Do not send Studio back to repeat the 37-file investigation. Subsequent waves require their own exact scope based on the preceding published and qualified source. Preserve single writer and exact-source evidence. An incidental documentation-only workflow run is not product qualification.

