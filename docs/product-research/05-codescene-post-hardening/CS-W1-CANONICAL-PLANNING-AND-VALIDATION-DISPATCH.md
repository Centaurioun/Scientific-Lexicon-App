# TF-CS-01 — Batched execution strategy and Wave 1 dispatch

Date: 2026-12-09
Status: Architect's proposed consolidated execution plan; the Owner's explicit dispatch of this document authorizes W1 only.
Repository: Centaurioun/Scientific-Lexicon-App
Product baseline: c4596377257f7ee20bae2d302445a5619e1f941b (native qualification #138)
Documentation/CodeScene baseline: aad6b6a39e3e02720b141651977bada038de66d4
Pre-pilot CodeScene source: aece0d7ed90f06ac94c287868675de56ee156ff3
Authority: ANALYSIS-AND-REFINEMENT-ROADMAP.md, X-RAY-EVIDENCE.md, CS-A1A-STAGING-ATTRIBUTION-REFACTORING-REPORT.md, and ../../decisions/ENGINEERING-DECISION-WORKFLOW.md.
This document changes delivery cadence and proposes a bounded grouping of existing roadmap work; it does not supersede scientific, canonical, privacy, release or live-provider restrictions.

## 1. Verified post-pilot evidence

Comparison of the ten opened CodeScene views (dashboard, system map, refactoring targets, hotspots/biomarkers and staging-promotion X-Ray for each analysis). Both maps use the same displayed full health/coverage ranges and zero minimum change-frequency threshold. Source links on the selected file identify the exact analyzed commits. This is a comparison of published analysis results, not a reimplementation of CodeScene's scoring formula.

| Metric | Job 8811443, 17:15 GMT+3 | Job 8815675, 20:48 GMT+3 |
|---|---:|---:|
| Analyzed files | 480 | 480 |
| Dashboard analyzed LoC | 182635 | 183378 |
| System health (map) | 6.26 | 6.23 |
| Dashboard rounded health | 6.2 | 6.2 |
| Hotspot health | 6.9 | 6.9 |
| Refactoring targets | 18 | 18 |
| Impacted files | 52 | 52 |
| Red / yellow / green code | 22.8 / 56.6 / 20.5% | 22.9 / 56.6 / 20.4% |
| Hotspots / development effort | 1.3 / 10.3% | 1.3 / 10.3% |
| staging-promotion.ts map health | 1.55 | 1.11 |
| File analyzed LoC | 4259 | 4600 |
| File friction | 11% | 14% |
| File commits in displayed window | 5 | 6 |

Sources:
- https://codescene.io/projects/88667/jobs/8811443/results
- https://codescene.io/projects/88667/jobs/8815675/results
- https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App/src/application/staging-promotion.ts
- https://codescene.io/projects/88667/jobs/8815675/results/files/hotspots?file-name=Scientific-Lexicon-App/src/application/staging-promotion.ts
- Exact qualification: https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48356451719

The six listed hotspot files retain the same displayed metrics. Refactoring-target counts are not a complete enumerated roster; the selected map does not establish the health of every target independently. No architecture components are configured in these views. Do not compare a map value with a rounded dashboard value as if they were different measurements of the same precision.

CS-A1a is functionally qualified: 138 unit-test files, 736 passing unit tests, 123 passing Chromium E2E tests, 4 dependency gates and 2 performance checks at the product baseline. Its 882-physical-line function became a 40-line orchestrator with 18 private helpers. New X-Ray reports orchestrator complexity 2; the old X-Ray did not separately expose this function, so there is no supported numeric before/after complexity delta for that function. Physical file size increased 4600 to 4974 lines. Do not confuse physical lines with CodeScene analyzed LoC. No rollback is warranted solely on the score.

New X-Ray exposes residual complexity (LoC / complexity / displayed changes):
- finalizeCanonicalStagingAttribution 148 / 36 / 0
- verifyCreatedStagedRowAgainstTrustedPayload 89 / 36 / 0
- verifyCreatedStagedRowAgainstImmutableSnapshot 82 / 29 / 0
- verifyEnrichedStagedRowAgainstTrustedPayload 51 / 26 / 0
- deriveAddExpressionOpAttribution 90 / 21 / 0
- verifyDerivedStagingRowsHistoricalProof 74 / 20 / 0
- verifyEnrichedStagedRowHistoricalContent 59 / 20 / 0
- buildStagingPromotionPlan remains 863 / 95 / 3
- verifyStagingPromotionPlanApproval remains 231 / 57 / 1
- isExistingStagingReceiptFullyVerified remains 99 / 25 / 1
- resolveHumanSelectedFieldValue remains 60 / 23 / 2
- reconcileStagingPromotionWithCanonicalSnapshot remains 126 / 13 / 4
- recoverPendingPromotionManifestFromSnapshot remains 128 / 18 / 2

These observations support a change of strategy, not a claim about the proprietary score formula. Same-file extraction reduced the top-level function's burden without improving the analyzed file-level result. Added code, remaining branches and file concentration are plausible contributors, not a demonstrated attribution of the score change. Further mechanical helper extraction or arbitrary file movement is not a sufficient objective.

## 2. Six-cycle iterative refinement

1. Intent and scope: reduce actual maintainability cost across related responsibilities. Owner should not need to open a new analysis for each function or choose individual files. Maintain independent local evidence even when delivery is batched.
2. Architecture/semantics: prefer cohesive proof, planning, validation, projection and orchestration boundaries. Preserve existing public imports, single authorities and dependency direction; no cycles, duplicate validators or generic abstractions that conceal decision branches.
3. Evidence/reuse: keep CS-A1a and all qualified regression evidence. Reuse existing tests and canonical/domain mechanisms. The X-Ray residuals and initial 37-file investigation inform priorities, not an obligation to modify all 37 files.
4. Failure/integrity: this wave concerns planning and pure validation/projection. Protect execution ordering, exact approval payload, persistence/transactions, scientific identity and recovery. A failed checkpoint is not permission to weaken a test or silently advance a dependent checkpoint.
5. Efficiency/delivery: group independent checkpoints within one bounded dispatch, one cumulative report, one Owner sync and one native qualification per wave. Run focused local tests at each checkpoint; full local validation at the wave boundary. CodeScene remeasurement at meaningful wave boundaries or the final consolidated comparison, not at every function or checkpoint.
6. Challenge/reconcile: reject (a) repeating intra-file extractions solely for metrics, (b) a big-bang rewrite of all remaining targets, (c) skipping integrity checks in the name of fewer deliveries. Prefer scoped structural improvement with explicit HOLD for unsafe seams. No predetermined health-score target or guaranteed score improvement.

## 3. Proposed grouped roadmap

| Wave | Existing roadmap scope | Delivery |
|---|---|---|
| W1 — Canonical planning and validation | CS-A1b, CS-A2, CS-A3, CS-A4; preserve completed CS-A1a | The bounded execution plan below |
| W2 — Execution and review workflow | CS-A5, CS-B1, CS-B2; related high-change workspace boundaries from CS-D | Separate reviewed dispatch after W1, especially transaction/async risks |
| W3 — Scientific QA and remaining presentation | CS-C, remaining CS-D | Separate reviewed dispatch; no scientific-policy changes |
| W4 — Retrieval/runtime | CS-E | Conditional: assess concrete remaining debt, evidence and risk before dispatch; not a mandate to refactor every file |

Only W1 is covered by the Owner's dispatch of this document. Existing gate obligations and the right to hold an unsafe or unnecessary seam remain intact. W2–W4 are sequencing proposals, not implementation authority. Do not begin them automatically.

## 4. W1 execution contract

### Scope

Existing production files eligible for directly justified changes:

- src/application/staging-promotion.ts
- src/adapters/storage/staging-collections-store.ts
- src/application/shared-terminology-review.ts
- src/application/review-inbox.ts
- src/adapters/storage/review-inbox-store.ts
- src/application/staging-reconciliation.ts
- src/application/staging-ai-review.ts

Cohesive, directly related internal modules and leaf types may be added beside their owners where justified; preserve the existing public entry points and type/export compatibility. Only directly relevant unit/characterization tests and W1 evidence documentation may be changed. Do not edit other production areas, unrelated tests, lockfile, package versions, CI, schema, storage format, external APIs, or generated artifacts deliberately. No new dependency. The qualified baseline is the source of truth; documentation line numbers are navigational anchors and may drift.

### Forbidden changes

- Canonical mutation remains exclusively proposeChange → approveChange → applyChange with explicit human decisions, exact digest/generation/revision/CAS/backup proof, audit/provenance and <=250 actual operations per atomic batch. No automatic accept, write, replay, destructive mutation, silent fallback or global transaction/atomicity claim.
- Leave executeStagingPromotionPlan, commitAuthorizedProposalUnderLock, prepareBatchProposalUnderLock, recovery and receipt-ownership semantics intact. Do not change Dexie transaction ownership, restore, locks, CAS, retention or storage modes. In particular do not “simplify” by consolidating fail-closed proof and execution logic.
- Preserve all scientific distinctions, Unicode/case, original half-open UTF-16 spans, EN/TR semantics, existing field restrictions, stable IDs/digests and operation order; no new scientific or linguistic policy.
- Canonical, staging, Review Inbox, Phrasebank and derived indices stay distinct. Keep staging five layers, opt-in retention, no raw provider prompt/response/token/manuscript/vector persistence and all established byte/row/collection limits.
- No changes to provider invocation, async execution, credential handling, UI route/behavior, or live-provider behavior. No real user data.
- G1 remains unqualified for DOCX/PDF; G4 real-data NOT READY; G5 scientific qualification NOT ESTABLISHED; G6 release NOT APPROVED; R4 not approved. Local/native synthetic success does not alter them.

### W1-00 — Baseline and internal checkpoints

Confirm workspace matches the qualified product source and contains this dispatch. Record the exact baseline available in Studio and the seven-file boundary inventory; do not invent Git/CI evidence. Review AGENTS.md and the engineering decision workflow. Use applicable Superpowers skills if genuinely available; do not claim agent dispatch or tool use that did not occur. Record local tests and their actual results; record environment limitations.

Before changing each seam: read source and current tests, identify dependency/authority boundary and baseline fixtures, characterize externally observable outputs where missing. Save enough local checkpoint information to review/recover a change without reverting other successful work. Green-to-green characterization is appropriate for existing behavior. New tests must distinguish valid and adverse cases; do not manufacture a failing test for a pure move. If an actual behavioral defect is found, isolate/report it rather than expanding authority.

### W1-01 — Staging promotion planning and proof (CS-A1b)

Source at baseline: staging-promotion.ts has 4974 physical lines; planner ~775–1637, approval/signature region ~1639–2017, completed attribution region ~2065–3467, existing receipt/recovery/executor ~3469 onward.

- Build a coherent internal module map before editing: e.g. staging-promotion-planning.ts for plan construction, staging-promotion-approval.ts for approval evidence, staging-promotion-attribution.ts for the already-extracted attribution proof. Names are suggestions; boundaries, not the number of files, are the design. Keep the original staging-promotion entry point as a compatible facade. Move CS-A1a helpers only when there is a genuine cohesive proof boundary and acyclic imports; do not repeat the pilot as a second refactor or scatter each helper into a separate file. Shared pure field/provenance helpers may live in one justified leaf module if both sides need them. No import cycle back into the facade; do not duplicate rules.
- Decompose buildStagingPromotionPlan at meaningful existing decision phases: working-state initialization; row eligibility/decision; create vs enrich proposal construction; operation grouping/batch partition; final digest/backup metadata. Retain existing loop order, row-selection order, data structure iteration, revision tracking, exclusion reasons, curation order, exact labels and provenance. Do not reorder operations, coalesce differently, recompute IDs at a different time, change injected/default clock behavior or change createStagingId call count/order. Preserve 250-operation boundary and atomic concept/row bundles. Avoid merely passing a giant mutable context object between helpers.
- Simplify verifyStagingPromotionPlanApproval by explicit existing validation stages, preserve first failure, null vs omitted fields, exact signature input, all source mapping and pending-batch checks, snapshot/backup requirements. Do not change approve/verify contract or introduce an alternative signature.
- Leave canonical executor and receipt recovery unchanged; allow only mechanical imports necessary to maintain exact implementation and compatibility. Do not add new check variants, operations, defaults or authorization.

Focused tests: tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts; tests/unit/tf-research-03-final-corrections.test.ts; tests/unit/tf-research-03-independent-review-closure.test.ts. Characterize exact payloads and approval signatures under controlled existing fixtures; check stale/forged digest, row/source mapping and pending predecessor failure; create/enrich ordering, 250 boundary and changed-digest rejection. Preserve all 21 closure tests and prior 736-test baseline.

### W1-02 — Staging storage validation (CS-A1b)

src/adapters/storage/staging-collections-store.ts: validateDecisionAllowlist ~397; validateAndBuildAllowlistedRow ~627; validateSourceReceiptAllowlist ~782; validateAndBuildAllowlistedCollection ~1014–1648; class/transaction regions later.

- Separate cohesive pure allowlist validation and reconstruction from adapter I/O if beneficial. Preserve exports and public behavior. Use current schema/type checks and exact validation precedence/error text. No new schema or generalized rule engine.
- Characterize valid records, forbidden keys, malformed/oversized values, duplicate/invalid IDs, row/source counts, expected operation lists, receipt and pending-manifest nested allowlists, and stripping/omission behavior. Preserve all existing limits and distinctions between missing, null, invalid and optional fields.
- No changes to save/restore transactions, recovery commit ownership, locks, CAS, event timing or retention. Do not relax a validator because legacy fixtures are inconvenient.

Focused tests: tests/unit/tf-ai-01-g04-staging-collections-reconciliation.test.ts; tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts; tests/unit/tf-research-03-independent-review-closure.test.ts; tests/unit/staging-mapping.test.ts; tests/unit/staging-review.test.ts. Include relevant existing malformed/recovery cases, exact diagnostics and reconstructed records.

### W1-03 — Shared canonical planner (CS-A2)

src/application/shared-terminology-review.ts: planSharedReviewCanonicalApplication ~1483–2305. Preserve reconcileSharedReviewBatchAgainstSnapshot and existing public interfaces.

- Establish cohesive planning ownership, distinct from review/evaluation construction. Extract or simplify existing working-state/eligibility, approved action classification, operation building, revision tracking and batch-finalization phases only as supported by characterization. Keep strict G01/G02 target linking, explicit accepted expression requirements for new concepts, protected fields, exact exclusions, ordering, coalescing and revision increments. No new canonical mutation or acceptance path.
- Avoid artificial “factory”/service layers, cycles with staging planning, duplicate rules and tests that compare only counts. Reuse domain mechanisms without changing their meaning.

Focused tests: tests/unit/tf-ai-01-g01-shared-review-discover.test.ts; tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts; tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts; tests/unit/tf-research-03-final-corrections.test.ts; tests/unit/tf-research-03-independent-review-closure.test.ts. Compare exact operation arrays/payloads with existing controlled IDs/time, explicit field decisions, unsupported link, duplicate target, metadata-only refusal and multi-batch revision handling.

### W1-04 — Staging reconciliation and AI review construction (CS-A4)

src/application/staging-reconciliation.ts: index/match/diff helpers ~179–574; reconcileStagingCollection ~605–1284.
src/application/staging-ai-review.ts: scope selection ~330–504; buildSharedReviewEvaluationsFromStagingReview ~1062–1520.

- Improve cohesive matching/field-difference and classification construction while preserving conservative vs advisory distinctions, all match candidates, order, ambiguity, provenance, field differences, selected values and row decisions. Never make an advisory match an automatic canonical link.
- Clarify scope/evaluation/proposal construction, preserving exact field eligibility, requested vs omitted/unreviewed states, provenance/grounding, selected-field semantics and coverage. Do not change packet serialization, provider transport, grounding policy, raw-data handling or local/remote execution. Do not edit the UI/controller to accommodate a new abstraction.
- Keep staging original/working/match/AI/approved layers and no automatic promotion.

Focused tests: tests/unit/tf-ai-01-g04-staging-collections-reconciliation.test.ts; tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts; tests/unit/staging-review.test.ts; tests/unit/staging-mapping.test.ts; tests/unit/review-packet.test.ts; tests/unit/review-response.test.ts. Include exact candidate ordering, ambiguous/unmatched/conflicting cases, selected/omitted fields, protected tokens and stable coverage outcomes.

### W1-05 — Review Inbox validation and projection (CS-A3)

src/adapters/storage/review-inbox-store.ts: pure validation/builders ~219–812; classes ~821 onward.
src/application/review-inbox.ts: projectSharedReviewInbox ~758–1058 and filterSharedReviewInboxItems ~1060 onward.

- Isolate cohesive strict validation/reconstruction from storage implementation when beneficial; preserve existing exported functions, bounds, forbidden keys, error/return semantics and allowlisted persistence. No changes to transaction bodies, expiration, TTL, timestamps, retention, persistence toggles or receipt ownership.
- Separate projection phases for saved targets, Discover targets, orphan receipts, classification/counts and filtering, preserving exact deduplication, ordering, status, attribution and counts. Keep apply/reconcile receipt authority and canonical reconciliation unchanged; if simplification needs to alter it, mark that seam HOLD for later reviewed scope.
- Do not infer success from absent receipts or create new “verified”/completed states. No mixing saved and canonical records or raw AI data retention.

Focused tests: tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts; tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts; tests/unit/tf-research-03-independent-review-closure.test.ts. Validate forbidden/malformed records, receipt/proposal reconstruction, stale/orphan/partial states, selected coverage/counts and current storage-mode restrictions.

### W1-06 — Cumulative qualification, report and handoff

At EACH W1-01–05 checkpoint: record chosen boundary and why; source changes; actual focused test commands/counts; typecheck or equivalent available type validation; baseline/after output parity; remaining high-complexity seams; risk and disposition. Prefer substantive responsibility separation plus readable decision logic; no arbitrary relocation to improve score. Keep generated next-env.d.ts regeneration separate from intentional changes and report if Studio generates it. Preserve no unrelated modifications. A checkpoint may be COMPLETE, HOLD (no justified safe change), or BLOCKED. If a dependent integrity check fails, stop dependent work, preserve last good state and report; independent safe checkpoints may continue only when their shared prerequisites remain valid. Never hide a failed or skipped test.

At wave end, run full available Studio unit suite, typecheck, build, dependency gate and affected integrated E2E suite where supported. Use existing package scripts; do not invent a lint script, regenerate package-lock.json or alter versions. Explicitly distinguish sandbox-limited steps (including lockfile-dependent checks or browser timeouts) from actual success; carry unresolved qualification to native CI, not to “passed.” Native E2E must include the existing Discover, saved review/Inbox, integrated IDB, staging collections, staging promotion, and independent review closure regressions:
- tests/e2e/tf-ai-01-g01-discover-journey.spec.ts
- tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts
- tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts
- tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts
- tests/e2e/tf-research-03-independent-review-closure-idb.spec.ts

Retain all baseline tests (736 units, 123 E2E) or explain a genuinely additive/restructured test with preserved coverage; do not delete/skip/weaken regressions. Native qualification of the exact synced product SHA is a separate Architect/Owner gate. Studio cannot claim it before actual evidence.

Write CS-W1-CANONICAL-PLANNING-AND-VALIDATION-REPORT.md in this directory. Include baseline source, completed/held/blocked checkpoints, internal module and public API map, changed paths and actual physical line counts, behavioral parity fixtures, command results, source/lock/environment limitations, known debt and explicit gate status. Record applicable methodology and decisions, not fabricated independent reviewers or CodeScene scores. Include one consolidated Owner handoff, no repeated manual analysis request per checkpoint. Do not make a release or scientific qualification claim.

Stop at W1 completion or a blocker requiring new authority. Do not automatically perform W2–W4. Owner syncs once after consolidated W1 delivery; Architect verifies source scope and native CI. At the next meaningful comparison, use the same CodeScene analysis views, exact source and filters. If the score remains unchanged or worsens, report it and assess actual remaining complexity/duplication instead of forcing a score target.

## 5. Evidence and authority limits

This dispatch was prepared from the ten opened CodeScene tabs, the previous 37-file investigation, and source-anchor inspection of the seven existing W1 files. No product implementation or new test execution was performed by the Architect in preparing it. No independent agent was run for this dispatch. The native #138 result remains the exact qualified product baseline. The subsequent documentation-only qualification #139 was still running during preparation; a new docs-only main commit may supersede it through the existing CI concurrency policy. This is not a failed product qualification and must not be reported as a new pass. All further product qualification is required against the actual synced SHA.

The proposed grouping reduces Owner interaction and synchronization overhead, not the verification standards. Full-repository refactoring is neither authorized nor required.
