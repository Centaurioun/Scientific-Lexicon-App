# TF-HARDEN-01 — Independently Reviewed Final Integrity Closure

**Status:** Owner-authorized, main-resident Google AI Studio execution dispatch; documentation publication only. Execute on the Owner's explicit short prompt. This is the current execution scope, not a restart of the historical B01/B02 or A–F dispatches.

**Goal:** Close the three residual canonical integrity/coordination contracts identified by the independent review, with discriminating synthetic tests and truthful evidence, on the current architecture.

**Architecture:** Preserve the sole canonical mutation gateway, existing shared audit ownership oracle, immutable human authorization, portable pre-commit backup proof, staging coordination protocol and IndexedDB transaction/CAS. Keep correctness changes separate from structural refactoring.

**Tech stack:** Existing pinned TypeScript, React/Next.js, Dexie, Vitest and Chromium/Playwright; no dependency or lock changes.

**Specification:** [FINAL-CORRECTION-DISPATCH.md](FINAL-CORRECTION-DISPATCH.md) Tasks A–C and F, as narrowed by this independently reviewed dispatch. [FINAL-CORRECTIONS-AND-REVIEW.md](FINAL-CORRECTIONS-AND-REVIEW.md) records previous implementation. Read the project's [engineering decision workflow](../../decisions/ENGINEERING-DECISION-WORKFLOW.md) and enduring AGENTS.md requirements. Older status/dispatch headings are historical; this document supersedes their outstanding-task descriptions, not their enduring safety constraints.

## 1. Verified baseline and independent review evidence

- Product source: `4fad756f14d5707373eb25423456544c89708982`.
- Exact product native GitHub Actions [run 48136788300](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48136788300): success; 137/137 unit files, 713/713 unit tests, 111/111 native Chromium E2E, 4/4 dependency gates, 2/2 performance tests, TypeScript, production build, lock/tracked-source integrity and npm audit (0 reported vulnerabilities). N01–N03 passed. These are historical exact-product results, not results for changes made under this dispatch.
- Independent review: eight Codex specialist reviewers (A1–A4, B1–B3, C1), GPT-6 Luna Medium as reported. Documentation-only [draft PR #10](https://github.com/Centaurioun/Scientific-Lexicon-App/pull/10), review documentation head `f911e7e23a39335e4a1572e7ddd2a4567d44d7b6`. It contains 20 Markdown files and no product changes. Review inventory: 253 production files and 207 test files; principal workflows traced, not exhaustive line-by-line certification. Coordinator ran three existing unit files, 11/11 tests. New adversarial runtime cases, full suite, browser tests, live providers and CodeScene were not run by Codex.
- Architect inspected PR metadata/diff, consolidated findings, adversarial review, roadmap, decomposition and parity strategy and relevant source. Agrees with two High source-contract violations and one Medium coordination gap. No Critical finding, demonstrated production corruption or confirmed AiReviewPanel runtime defect was established.
- The PR and its branch are archival evidence only. **Studio must not access, fetch, checkout, merge or rely on them. All actionable requirements are contained in this main-resident document and the existing main-resident specification.** No GitHub or local Git capability is assumed in Studio.

Preserve completed B01/B02, N01–N03, SYN-F25 and previously verified protections. If the workspace already contains a correction, verify it instead of repeating it. If the source materially differs from the baseline, reconcile actual source and evidence; do not overwrite unrelated work or fabricate a SHA.

## 2. Global constraints and review focus

Execute the three mandatory tasks below in priority order IC-01, IC-02, IC-03, with independently testable checkpoints. Use systematic debugging, TDD (focused RED/GREEN), relevant review methods and substantive Six-Cycle Iterative Refinement; use actual available skills, otherwise apply the documented equivalent and disclose limitations. Use a fresh independent reviewer only if supported; do not claim one was dispatched if self-review was used. Checkpoints are local verification records, not Git commits or branch operations.

- Canonical v2; legacy v1 read/recovery compatibility; sole proposeChange → approveChange → applyChange authority; maximum 250 actual atomic operations per batch.
- Exact scientific identity, protected notation, original source text and half-open UTF-16 spans. No automatic scientific acceptance, destructive operation, silent rebase or implicit approval.
- Distinct canonical, staging, Inbox, Phrasebank and derived index boundaries. RAM-only default, explicit retention permissions, existing bounds and minimal authorized recovery metadata only. No raw AI proposals/responses, prompts, credentials, manuscripts or new telemetry persisted.
- Preserve existing validated portable backup artifact and explicit acknowledgment; do not equate an offered download with proven external file survival.
- Keep exact AI consent, provider/account/model/credential identity, cancellation, grounded coverage, terminal/unknown outcomes and explicit unknown retry. No live provider requests, real data, paid usage, fallback or automatic retry.
- Preserve nine routes, EN/TR locale behavior, G1/G4/G5/G6 restrictions, pinned dependency graph, existing schema/database/format scope, original tests and CI. No R4, new feature, broad refactoring or release.
- Review focus: a valid canonical batch with forged row attribution; a genuine final digest divergence after a verified predecessor; same-origin restore between staging authorization and canonical application; epoch/identity drift between confirmation and reacquired lock; committed-but-unreceipted state after durable restart. Tasks below provide the discriminators.

## 3. Task IC-01 / FC-R01 — Exact recovery attribution (High)

**Evidence class:** confirmed source-contract violation; tampered-manifest runtime reproduction unrun.

**Owning paths and existing interfaces:**
- `src/application/staging-promotion.ts`: `recoverPendingPromotionManifestFromSnapshot` (~2159–2232), `reconcileStagingPromotionWithCanonicalSnapshot`, plan/manifest construction, existing receipts and execution.
- `src/domain/canonical-audit-ownership.ts`: `verifyCanonicalBatchOwnership`.
- `src/adapters/storage/staging-collections-store.ts`: pending-manifest and recovery-bundle validators (~1420–1495), restore path.
- `src/domain/staging-collections.ts`: `recordStagingPromotionBatchReceiptOnCollection` (~1300–1355).
- Existing focused tests: `tests/unit/tf-research-03-final-corrections.test.ts`; existing storage/browser and staging promotion E2E families. Extend the owning tests or add a narrowly named focused test file.

The existing verifier checks canonical digest, generation, revision and audit operation ownership. Recovery then copies separately stored `rowOutcomes` into a map and updates staging state. `expectedOps.rowId` is itself staging metadata, not an independently authenticated canonical claim. Matching canonical audit membership does not prove which row, target or field was authorized. The collection content digest does not itself bind the pending manifest; even a valid recomputable envelope checksum is not authorization.

- [ ] Construct a genuine synthetic canonical commit and recovery record. Modify only recovery attribution while preserving valid canonical digest/audit. Cover foreign, duplicate, out-of-list rows, wrong concept/status, cross-collection/generation, changed row content/source/mapping, field/op attribution and legacy/existing receipt inconsistencies. Assert no false promoted-row status, no duplicate canonical write, no unverified success receipt. Establish RED or refute a specific hypothesis with stronger evidence.
- [ ] Implement the smallest safe proof of exact row→operation→target/field attribution, bound to authorized evidence independent of the mutable claim. Verify actual batch digest, generation, expected applied revision, op IDs/kinds/record IDs and row/collection identity. Checking two claims from the same untrusted metadata is insufficient. Reverify existing receipts; batch ID alone is not proof. Preserve verified canonical history and independently provable rows; ambiguous rows remain unresolved/history-only. Never automatically replay an ambiguous commit.
- [ ] Test positive same-plan recovery, real executor commit followed by receipt persistence interruption, actual durable close/reopen, partial recovery, idempotence and unchanged unrelated rows. Preserve 250-op atomic boundaries and existing replay/rollback contracts. A fabricated manifest attached after the canonical commit is not sufficient as the sole positive crash-recovery proof.
- [ ] Verify GREEN and record actual evidence/limitations. If available existing evidence cannot prove attribution without an unapproved schema or persistence change, leave it unresolved and report the blocker; do not invent authenticity or expand retention.

**Acceptance:** A canonical batch can remain valid while an unprovable staging row stays unresolved. A legitimate recoverable committed batch is recognized exactly once when its attribution is independently supportable.

## 4. Task IC-02 / FC-R03 — Exact final canonical payload authorization (High)

**Evidence class:** confirmed source-contract violation on a feasible multi-batch path; divergent execution unrun.

**Owning paths:** `src/application/staging-promotion.ts` (`approveStagingPromotionPlan`, `verifyStagingPromotionPlanApproval`, manifest preparation ~2491–2549, `executeStagingPromotionPlan` ~2699–2777); `src/application/shared-terminology-review.ts::reconcileSharedReviewBatchAgainstSnapshot`; `src/features/exchange/StagingPromotionAndAiPanel.tsx` current confirmation path. Reuse the existing proposal, backup and approval types.

The gateway correctly compares Approval.digest to actual ProposedChange.digest. The missing proof is **human authorization of that exact final digest**. Plan approval signs preliminary payload digests. After a predecessor commits, reconciliation may alter revisions or merged metadata, and the executor can call approveChange on the new proposal when planApproval exists. The plan already predicts sequential library revisions, so a mere revision-only rebase is not proof of divergence.

- [ ] Build a discriminating same-concept enrichment fixture with two row bundles forced into separate batches at the existing 250-op boundary (e.g. definitions, notes, subject fields). Capture human-approved batch-2 digest, reconciled final proposal digest, displayed approval context, apply outcome and audit. Demonstrate genuine divergence or report why the proposed path is refuted. Add a deliberate changed-payload control. Verify RED against the exact authorization invariant, not merely a gateway equality check.
- [ ] Require actual final ProposedChange.digest to be covered by the exact human-authorized canonical batch before automatic plan-based approval/application. If changed, stop affected execution, retain earlier committed batches, and require new preview and explicit approval. A deterministic preauthorized sequential alternative is acceptable only if exact final payloads were actually presented and authorized and exact predecessor transitions are proven. No silent auto-rebase, approval of an unshown payload or borrowed digest.
- [ ] Persist only the actual authorized canonical proposal identity in minimal pre-commit recovery metadata before each applicable commit. Require matching immutable approval, source/mapping/collection generation/revision/content/selected fields, retention/epochs, canonical generation/revision and valid backup proof/ack. Preserve the approved backup policy for genuinely deterministic sequences; do not relabel stale backup. Verify all intended predecessor commits with actual audit evidence. Do not hold any coordination lock through a human confirmation: release, obtain confirmation, reacquire, re-read authoritative state and revalidate exact authorization and CAS.
- [ ] Test unchanged single-batch and valid independent/multi-batch continuation, digest drift, actual receipt digest agreement, no unapproved canonical write, partial failure preserving prior commits, unexpected canonical edit, delete/replace/mode/selection drift, cancellation, stale approval and backup. Confirm no operation count exceeds 250. Verify GREEN with positive controls and record evidence.

**Acceptance:** Every applied final proposal digest has exact human authorization, correct backup binding and canonical audit identity; a divergent unapproved payload cannot be applied.

## 5. Task IC-03 / FC-R02 — Restore coordination (Medium)

**Evidence class:** confirmed missing cooperative-lock participation; data corruption hypothesis only partially confirmed. No demonstrated loss. Existing Dexie transaction and epoch CAS are substantive protections.

**Owning paths:** `src/adapters/storage/staging-collections-store.ts::DexieStagingCollectionsStore.restoreCollections` (~2662–2816), `runUnderLock` / `withCoordinationLock`, `src/adapters/storage/staging-coordination-lock.ts`, affected authoritative staging state and promotion path in `src/features/exchange/StagingCollectionsWorkspace.tsx`. Extend the actual storage/browser test harness and relevant E2E coverage.

- [ ] Inspect same-origin shared lock key and writer call paths. Create a deterministic interleaving of two real browser tabs/instances at the same store epoch: restore (including replace-all) versus promotion/save/delete/mode transition. Distinguish evidence of omitted lock participation from actual data safety. Assert correct ordering, genuine conflicting stale-epoch loser and no partial state; establish the protocol failure before changing code.
- [ ] Include restore's critical section in the existing global staging coordination protocol. Keep input verification outside the lock where safe; preserve transaction, saved-mode checks, in-transaction expectedStoreEpoch CAS, rollback, merge-by-id and replace-all semantics. Verify expected authoritative epochs instead of adopting newly observed epochs as authority; allow only demonstrably intended self-generated transitions. Preserve any safe unrelated operations and avoid nested lock deadlocks.
- [ ] Verify saved/RAM restore interactions, actual authoritative state before each affected promotion batch, concurrency and no resurrected collection. A process-local queue is not cross-tab mutual exclusion. If a required coordination guarantee is unavailable, fail closed for the affected unsafe operation. Do not claim cross-store atomicity or that Web Locks replace IndexedDB/CAS. Keep lock sections short; no human interaction/network await under lock.
- [ ] Execute focused lock and storage regressions, including real Chromium/IndexedDB where supported, and record GREEN or remaining limitations.

**Acceptance:** All applicable staging writers participate in the same coordination protocol and preserve transaction/CAS; no inferred data-corruption claim without a reproduced unsafe interleaving.

## 6. Adjacent shared-contract review (bounded)

Check the directly affected ownership/authorization/receipt paths in Library and Discover, especially `LibraryWorkspace::handleApproveAndSave`, `ExtractionWorkspace::handleApproveAndSave`, `filterUncommittedSharedReviewBatches`, `registerApprovedCanonicalPlan`, `recordCanonicalCommitReceipt`, and `buildExpectedCanonicalOpSpecs`. Preserve existing explicit per-batch previews and separate human approvals; do not impose staging whole-plan semantics on distinct workflows. Change adjacent code only when necessary to close a demonstrated existing shared-contract violation, with a focused regression. No broad decomposition or duplicate mutation/ownership gateway.

## 7. Recorded independent review follow-ups — not implementation authorization

Preserve these dispositions in delivery documentation. Optional isolated synthetic diagnostics are allowed if practical and do not delay Tasks IC-01–03; report actual results separately. No scientific correction or panel refactor is authorized by this dispatch.

| ID | Evidence / next step |
|---|---|
| SC-01 (Medium) | Source-supported bilingual numerical ambiguity: `writing-qa-bilingual.ts::normalizeNumericSurface` compares punctuation without locale interpretation. Identical EN/TR `1,000` can mean thousand versus one; do not assert all such values are unequal. Future conservative ambiguity warning, not automatic rewriting. Synthetic controls: EN 0.05/TR 0,05, percentages, grouping, signs, exponents, units, identifiers and original spans. |
| SC-02 (Low) | Turkish lexical advisory comparison may distinguish composed İ from decomposed I + U+0307; future comparison-only canonical-equivalence test with dotted/dotless-I negatives and original text/span preservation. Do not globally normalize scientific identities or offset-bearing text. |
| UI-01 (Low, coverage candidate) | Mounted deferred-promise tests for `AiReviewPanel::handleRunLocalPrioritizer` and `handleImportResponseJson` after relevant identity/context changes. No confirmed runtime defect. Preserve existing controller and guards; characterize before changing behavior-bearing views. |
| AX-01 (Low) | Returning Turkish locale first-paint html lang timing, unmeasured; deferred. |
| MA-01 | Large orchestration and direct feature-to-adapter acquisition; maintainability opportunity, not a proven functional defect. Deferred. |

Other reviewer notes (loopback local-model raw body cap, global search startup snapshot measurement, focus-loop coverage) remain bounded backlog, not new implementation tasks.

### CodeScene context (historical, not exact-head verification)

Analysis 8746241 (Dec 5) → 8797020 (Dec 8): system LoC 120,776→173,597; system map files 355→467; hotspot health 5.9→7.1 but common-four LoC-weighted health 5.71→5.29; average health 6.7→6.4; hotspot entries 16→6; recommended refactoring targets 4→16; impacted files 44→50; red code 13.2%→20.7%. All 12 former entries absent from the current list still exist. New high-health locale catalog accounts for ~39% of current hotspot LoC. The exact CodeScene analysis SHAs and 16 current target identities were not established.

AiReviewPanel 1,796→3,757 CodeScene LoC, health 7.55→5.87 (3,991 physical source lines at review HEAD); runControlledExternalPlan 176 LoC/complexity 38, handlePrepareLocalSemanticContext 94/29. ExtractionWorkspace.handleApproveAndSave 180/31; LibraryWorkspace.handleApproveAndSave 188/34. WritingQaWorkspace component 1,090/117. Treat these as risk prioritization, not defects or mandatory score targets. No CodeScene access or fresh CodeScene measurement required.

### Separate future AiReviewPanel package (HOLD)

The independent B1–B3/C1 proposal recommends controlled view extraction retaining AiReviewPanel as single Discover state/handler owner, existing DiscoverAiPlanExecutionController, application helpers and ExtractionWorkspace canonical handoff. Candidate checkpoints: M01 packet inspector; M02 status; M03 shared target table + application bar; M04 recommendations; M05 scope/provider controls; M06 packet controls. Preserve hidden-mounted drawer vs true-unmount semantics, state/ref/effect ownership, exact consent, provider dispatch and canonical callbacks. Characterize affected rendered branches and event traces first; mounted async identity cases before moving related behavior; full integrated parity at the subsequent qualification gate. No giant hook, new controller/store/context, cross-workspace consolidation or artificial file splitting. **Do not execute M01–M06 or begin a refactoring package now.** Separate Architect/Owner approval and a main-resident dispatch will be required after correctness closure.

## 8. Verification, evidence and delivery

- [ ] Run focused RED/GREEN cases, real durable recovery and cross-tab tests, then all supported full checks using existing commands: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` (or supported targeted Playwright runs with explicit scope), `npm run test:gate`. Preserve native qualification's existing locked Chromium, performance, audit, lock and source-integrity steps. Do not invent lint, regenerate the lock, change CI, or report unavailable checks as successful. No weakening of existing regression expectations.
- [ ] Update [DELIVERY-REPORT.md](DELIVERY-REPORT.md), [FINDINGS-VERIFICATION-LEDGER.md](FINDINGS-VERIFICATION-LEDGER.md) and [FINAL-CORRECTIONS-AND-REVIEW.md](FINAL-CORRECTIONS-AND-REVIEW.md). Record exact changed paths/symbols, discriminating tests and observed outputs; evidence class, severity/confidence, before/after, unresolved cases and scope. Retain N01–N03 and earlier evidence. Identify actual verification environment and any missing Git, lockfile, browser, dependency or agent capabilities. Do not fabricate checkpoint manifests, independent reviewers, CodeScene results or native runs.
- [ ] Review final implementation against the original safety requirements and this scope. Record substantive six-cycle decision evidence: (1) narrowed intent, (2) single authority and exact identities, (3) source/CI/reviewer evidence versus unrun tests, (4) tamper/digest/concurrency failure modes, (5) smallest correction versus larger redesign, (6) adversarial review and next gate. A passing existing suite alone is not sufficient for the new adversarial cases.
- [ ] Return one concise local delivery report with IC-01–03 individual dispositions (fixed and locally verified / already protected or refuted with evidence / implemented verification pending / partially resolved / blocked), adjacent review disposition, optional diagnostic observations, actual counts and ready/not-ready for Owner sync. Distinguish source publication, native qualification, live-provider verification, scientific validity and Owner acceptance.

## 9. Execution and stop rule

Work exclusively in the current Google AI Studio workspace. Studio reads and operates only on the main-synchronized workspace; no branch/PR access, git checkout, pull, push, merge, commit or GitHub Actions orchestration is requested. Owner handles normal workspace-to-main synchronization; Architect subsequently verifies exact published source and native CI. This documentation-only publication does not change the qualified product source. Automatic CI on a docs-only main update, if observed, is distinct from qualification of the later corrections.

**Complete only Tasks IC-01–03 and necessary directly related shared-contract regressions, documentation and supported verification in one bounded execution. Stop.** Do not initiate the scientific follow-up implementation, AiReviewPanel modularization, live AI acceptance or R4. Unresolved safety gates must remain explicit; do not silently weaken requirements to declare closure.
