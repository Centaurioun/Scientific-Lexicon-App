# A03 — Staging, reconciliation, review and promotion

**Research lane:** TF2-CODEX-A03
**Pinned source:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Scope:** Data Management staging import/mapping, original and working values, local reconciliation, five-layer inspector, G05 AI review, exact approval, selected-field canonical promotion, receipts, persistence and recovery. This is a source and test review; no tests, app, provider or preview were run.

## Evidence boundary and inspected surface

The requested pinned HEAD is present. The worktree had no reported dirty files when checked (`git status --short` empty); no tracked source was changed. Trail was attempted first, but this isolated checkout has no local graph (`trail map`: “no graph: run trail build first”); the Trail MCP index also reports nothing under the requested source prefixes. Per the no-code-change boundary, the graph was not built. Subsequent targeted reads and searches were therefore done directly against the pinned files. This report is the only file created by this lane.

Inspected the complete G04 storage contract and G05 design stub; key symbols and control paths in `StagingCollectionsWorkspace.tsx`, `StagingPromotionAndAiPanel.tsx`, `staging-collections-store.ts`, `staging-collections.ts`, `staging-mapping.ts`, `staging-reconciliation.ts`, `staging-ai-review.ts`, `staging-promotion.ts`, `import-planner.ts`, and the G05 browser spec. Also located related quality inspector, backup and multi-batch tests. This is not a line-by-line review of every named file or every test: targeted functions were read, but I did not fully inspect every surrounding module, backup/restore test, API route, or all 1,137 lines of G05 unit tests. No runtime behavior is asserted from source alone. The single E2E spec is a test oracle, not evidence that it passes on this checkout.

## Core assessment

The two Studio suggestions largely describe existing capabilities. G04 already has a distinct Staging Collections workspace, store, RAM-only default, explicit saved-local opt-in and strict adapter validation. G05 extends this with an isolated five-layer review model, local and advisory AI review, exact field decisions, selected promotion plans and persistent promotion receipts when the user has opted into saved collections. Neither suggestion warrants recreating its target file.

The design preserves the essential scientific/data-integrity distinction: imported source values, editable working values, canonical comparison, ephemeral AI proposals, and the human-selected final value are separate states. The storage contract explicitly excludes raw imported bytes and AI payloads, keeps staging separate from canonical search and the AI Inbox, and specifies CAS, recovery validation, quota behavior and opt-in persistence.

### Suggestion disposition

| Suggestion | Disposition | Evidence and recommendation |
|---|---|---|
| **SUG-01** — create `StagingCollectionsWorkspace.tsx` | **EXISTING; IMPROVEMENT opportunity** | [StagingCollectionsWorkspace](../../../../src/features/exchange/StagingCollectionsWorkspace.tsx) exists and owns collection create/rename/delete, import/mapping, reconciliation, row selection/inspection, recovery, persistence mode and G05 wiring. It has EN/TR labels and shared panel/table primitives, but the file is 3,668 lines and combines many responsibilities. Preserve capability; consider an incremental extraction by user task (collection lifecycle/intake, reconciliation table, row inspector) after mapping state ownership and interactions. Do not rebuild a “base component”. |
| **SUG-02** — create `staging-collections-store.ts` | **EXISTING; core requested properties CONFIRMED-SOURCE** | [DexieStagingCollectionsStore](../../../../src/adapters/storage/staging-collections-store.ts) exists, uses the domain DB name and dedicated schema, offers allowlist validators and mode transitions. [G04 contract](../../../../docs/product-design/tf-ai-01/G04-STAGING-STORAGE-CONTRACT.md) explicitly requires RAM-only default and opt-in persistence. UI helper bypasses durable writes in RAM mode (workspace lines 317–384); saved-mode writes go through store CAS. Preserve and audit the current adapter; no new store file. Static inspection is not independent proof of every IndexedDB edge case. |

## Findings

### TF2-CODEX-A03-F-001 — Very large staging UI concentrates distinct workflows

**Disposition:** Improvement, not a defect. This is a maintainability/UX risk to evaluate; no current user-visible failure is established.

- **Category:** Improvement / maintainability and UX risk; not a demonstrated functional defect.
- **Impact / confidence:** Medium / high that responsibilities are co-located; low that this causes a current user-visible failure. No line-count-only defect claim.
- **Evidence:** `StagingCollectionsWorkspace` spans 3,668 lines and contains collection lifecycle, retention mode, import, reconciliation, recovery and the row inspector. The workspace itself labels those concerns separately (lines 145–179, 305–429, 1575–1660, 2338 onward, 2854 onward); the G05 promotion/AI panel is split out as a sibling, showing partial separation already.
- **User job and trace:** A curator creates a collection, maps/imports a source, reconciles rows, inspects selected records, and may later recover or promote. State and async guards in one large component increase the cost of reasoning about transitions across that journey.
- **Remedy options:** (1) keep as-is until concrete navigation or defect evidence; (2) extract stable view sections behind narrow props/callbacks without changing behavior; (3) deeper workflow/state decomposition only after documenting ownership and proving parity. Preserve one coherent task flow and avoid turning the page into many disjoint panels.
- **Acceptance:** Existing synthetic journeys retain original/working values and all current controls; create/import/edit/reconcile/recover paths remain isolated; keyboard navigation and EN/TR copy remain intact; no persistence/approval invariant moves into presentation-only code. Compare task completion and error recovery in moderated synthetic walkthroughs before/after. **CONCEPTUAL-PROPOSAL;** effort moderate, regression risk moderate.

### TF2-CODEX-A03-F-002 — Promotion receipt recoverability merits fault-boundary proof

**Disposition:** Narrow coverage/verification gap, unconfirmed. Same-plan receipt recovery after canonical apply is already covered synthetically; the residual question is durable IndexedDB behavior under tab-close, quota, or storage failure, not whether the same plan can be safely retried.

- **Category:** Verification gap / static risk, not confirmed defect.
- **Impact / confidence:** A duplicate canonical write would be high consequence, but the cited same-plan case is covered by unit evidence. Confidence is high in the narrow verification gap for durable browser-storage failure handling; there is no established defect in same-plan recovery.
- **Evidence:** `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts:947–1042` simulates canonical Batch 1 apply followed by receipt persistence failure, reconstructs a receipt from canonical audit, retries the same plan, and asserts no duplicate application (revision increments only for remaining batches). The G05 E2E scenario also checks the normal saved-mode receipt survives reload (`tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts:98–103,240–269`). These do not qualify actual IndexedDB quota/transaction failure or abrupt tab-close behavior.
- **Trigger / competing explanations:** A real IndexedDB write failure, quota exhaustion, or tab termination after canonical apply and before receipt save. The in-memory unit test establishes recovery logic for same-plan retry but not browser durability at that boundary. The separately identified A04 changed-plan attribution issue is distinct: it must not be used to characterize the same-plan recovery covered here as unsafe.
- **Remedy options:** No change if browser-level fault injection confirms current durable behavior. Otherwise address only the demonstrated IndexedDB recovery edge; do not replace the existing same-plan audit reconciliation with a new journal absent evidence.
- **Acceptance:** In an isolated browser database, force transaction/quota failure and terminate/reopen at the apply/receipt boundary; reconcile by canonical audit, retry the identical plan, and prove one canonical effect plus a durable receipt. Test stale/ambiguous state refusal. **COVERAGE-GAP / NOT-RUN;** scoped to durable browser-storage failure qualification.

### TF2-CODEX-A03-F-003 — Restore/backup consent and batch replay need a stitched end-to-end fault matrix

**Disposition:** Narrow coverage/verification gap, unconfirmed. Selection, operation limits, dependency grouping and the simulated same-plan receipt crash are already unit-tested; only untested combinations such as restore collision with actual IndexedDB failure remain candidates if risk review justifies them.

- **Category:** Verification gap / test-scope improvement.
- **Impact / confidence:** Medium / medium for the remaining combined browser-storage/restore cases. No defect is asserted.
- **Evidence:** `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts:610–850` covers selected-field preservation, protected notation and promotion behavior; `:855–945` covers <=250-operation batches and dependency grouping; `:947–1042` covers partial batch/CAS failure and simulated post-apply/pre-receipt same-plan recovery. The G05 E2E has UI consent/readiness controls, but its “backup proof” is a local boolean/user attestation (`StagingPromotionAndAiPanel.tsx:1763–1791`; planner consumes `hasBackupProof` as a boolean at `staging-promotion.ts:517,1282–1283`), not validation of an exported artifact or digest. This is a recommendation/readiness cue and user attestation, not a demonstrated backup artifact and not a mandatory promotion gate. No defect follows from that distinction.
- **Remaining validation option:** If justified by the target risk model, test combinations not established by the cited unit cases, such as a staging restore collision concurrent with actual IndexedDB failure or abrupt browser termination. Keep canonical backup artifact verification separate from the readiness checkbox unless the Owner later requires it.
- **Acceptance:** Existing unit invariants remain; browser-level fault tests demonstrate no duplicate canonical effects and truthful recovery state under real IndexedDB failure. Do not require a cryptographic backup proof unless the requirement is explicitly changed. **COVERAGE-GAP / NOT-RUN** for those specific browser combinations only.

## Trace of data and decision layers

1. **Intake/mapping:** `StagingCollectionsWorkspace` orchestrates bounded input and positional mapping; domain `mapDelimitedStageToCollectionRows`, `validateStagingMappingSpec`, and `applyStagingMapping` produce structured rows and source receipts. Source identity/digest and deterministic row identity are specified by G04 contract lines 20–25. Contract parser limits remain 1,000 rows/file and 2 MiB/file; collection assembly can reach 2,000 rows.
2. **Original/working:** The contract requires immutable `originalValues` and editable `workingValues`; domain helpers include `updateStagedRowWorkingValues` and reset-to-original. This is the correct audit-friendly baseline for editing imported terminology, but source-only review does not prove all UI write paths preserve it.
3. **Local reconciliation:** `reconcileStagingCollection` indexes canonical and staged values, classifies overlap/conflict/ambiguity/new candidates and presents counts including stale decisions. It explicitly cautions that matching text does not prove identical scientific meaning. Reconciliation is preparatory; no automatic canonical write is evidenced by the inspected path.
4. **Five-layer inspector:** `projectRowToFiveLayerInspector` and UI distinguish original values, working values, canonical match/field differences, RAM-only AI proposals and final selected values/readiness. The G05 spec checks visibility of layers 1, 2, 3, 4 and 5, and verifies AI proposals vanish on reload while saved promotion receipts remain.
5. **AI review:** Packet planning precedes consent; the G05 E2E asserts that changing instructions invalidates consent and that local deterministic check emits no AI request. `validateAndGroundStagingAiReviewResponse` binds packet digest, library generation/revision, collection generation/revision and row working digest before accepting grounded proposals. Review remains advisory; tests use synthetic/manual packet contents, not real provider performance.
6. **Selective promotion:** `buildStagingPromotionPlan` derives operations from human-selected row decisions and field selections; its documented invariants preserve unselected canonical fields and protected scientific notation. `executeStagingPromotionPlan` applies through the canonical change gateway, while reconciliation logic can recover receipts from canonical audit. The E2E covers selected field decisions, backup/confirmation toggles, promotion, reload receipt and canonical visibility. This supports a positive source-level disposition, not live qualification.

## Six substantive refinement cycles

1. **Discover:** Initially treated the Studio wording as a possible missing staging foundation. Pinned file inventory established both target paths already exist, and UI/store APIs substantially exceed the proposal.
2. **Investigate:** Followed create/import/working edits/reconcile/inspector/review/promotion and adapter persistence gates. This shifted the risk question from “missing base component/store” to “can the existing boundaries be independently proven under interruption?”
3. **Diverge:** Considered recreating the workspace, keeping current monolith, extracting task sections, and introducing a separate staging architecture. Recreating duplicates current capabilities; full rewrite has no evidence-based advantage. Incremental decomposition is the only plausible improvement to explore.
4. **Challenge:** Checked scientific ambiguity and data authority: matching text remains a candidate, AI remains proposal-only, and final selected fields remain distinct from canonical state. This argues against collapsing five layers into a single editable record or treating a hash as source authenticity.
5. **Refine:** Prioritized fault-injection and batch/backup/restore evidence over cosmetic component splitting. The UI decomposition should be justified by measured comprehension or change-risk evidence and must preserve the same safety states.
6. **Synthesize:** Final disposition: preserve the existing staging architecture; reject both Studio suggestions as new-file work; investigate component extraction as an optional improvement; treat promotion durability as a high-consequence verification gap pending targeted interruption evidence, not a confirmed bug.

## Recommendations and acceptance agenda

1. **Preserve** separate staging and canonical stores, RAM-only default, explicit persistence opt-in, immutable import values, review layers, explicit promotion and receipts.
2. **Do not implement SUG-01 or SUG-02 as written.** Both would duplicate existing files. If Studio suggestions recur, improve discovery/context about existing repo capabilities outside TermForge only if that external workflow is independently useful; it is not a TermForge defect.
3. **Prioritize verification:** Review all branches in promotion, backup proof, receipt reconciliation, recovery and multi-batch code; design interruption tests against the exact accepted invariant. Keep findings conditional until a counterexample is reproduced.
4. **Consider UI decomposition only as a behavior-preserving maintenance slice.** Start with a component/state ownership map and a curator walkthrough. Keep shared design system and EN/TR labels; do not add a second navigation surface without evidence.
5. **Do not infer AI quality or real-data readiness.** The manual packet and local deterministic route are useful control paths, but they establish neither scientific translation quality nor external provider readiness.

## Evidence and file boundary

Evidence labels used: **CONFIRMED-SOURCE** for directly read code/contract structure; **COVERAGE-GAP / NOT-RUN** for runtime and interruption evidence unavailable here; **CONCEPTUAL-PROPOSAL** for unimplemented designs. The E2E spec was read as test design only and was not executed. No Studio suggestion was clicked or accepted. No provider, private dataset, real library, install, application edit, or test run was used. The worktree was pinned at the requested commit and initially clean per `git status --short`; this lane created only this new Markdown report. A full first-party hash/diff inventory and post-write boundary check remain responsibilities of the lead research lane.
