# B02 — Discover AI Review Panel Modularization Review

**Disposition:** Prefer incremental, behavior-preserving extraction of presentation views from `AiReviewPanel`; retain one Discover feature state owner and the existing execution controller/application/domain boundaries. Treat the panel's size as a reviewability signal, not a defect or a target LOC. Do not extract or redesign the safety-sensitive execution flow as part of a view split.

## Scope and evidence

- **Pinned source:** `4fad756f14d5707373eb25423456544c89708982` (2026-12-08); `AiReviewPanel.tsx` blob `be622e80175a4a7ab11c86f85b7d0e8e67835eb3`, 3,991 lines. The whole file was read in contiguous ranges from line 1 through line 3,991. Related controller, application/domain imports, caller and named tests were inspected at the same checkout.
- Root `AGENTS.md`, `docs/handoffs/CURRENT-STATE.md`, `docs/README.md`, `docs/approved/AGENTS.md`, `docs/approved/README.md`, the approved [Master Design Baseline](../../../architecture/MASTER-DESIGN-BASELINE-v1.0.md), [engineering decision workflow](../../../decisions/ENGINEERING-DECISION-WORKFLOW.md), TF-HARDEN-01 B02 disposition, findings ledger, final corrections dispatch and current handoff were reviewed. The approved snapshot notes the baseline was copied from the Lab at `438da22aedcaa0eb51a8f5b49d249a0dd1d65c3a`.
- Trail was queried first. Its initial natural-language hit exposed the `AiReviewPanel` span; its later API lookup did not index the file. `trail skeleton` and direct reads were then used. Trail is navigation, not evidence.
- Product source, tests, architecture, dependency manifest and CI were not changed. No tests, typecheck, build, browser run, profiler, or external provider call was performed. Exact-head native run `48136788300` is described in the review baseline as historical CI evidence only; it was not rerun by this reviewer.

## Current responsibility map

`AiReviewPanel` is mounted from one call site, `ExtractionWorkspace.tsx:2320-2390+`, and receives a deliberate set of run/scope/library inputs and callbacks. Its public props are at `AiReviewPanel.tsx:97-145`; the component and its internal state begin at `:170`.

The component currently combines:

1. **Discover-local UI and workflow state** (`:193-275` and later): provider/mode, scope/objective/caps, coverage signatures, consent and retry-consent, packet inspection, review ledger/evaluations/origin, selected recommendations, field decisions/filters, import text, connection drawer, run/pause/status/error. `ExtractionWorkspace` remains owner of extraction run, selected candidates, cart and canonical proposal queue.
2. **Derived planning and live identity** (`:296-648`, `:901-1073`, `:1876-1906`): eligible scope, packet cap and plan freshness, provider readiness/model, the mutable live identity read during async work, exact outbound consent context/key, active packet and coverage/status summaries.
3. **Lifecycle and async work** (`:650-800`, `:803-899`, `:1074-1480`): guarded shared-evaluation construction and reconciliation, packet-plan refresh, provider/session invalidation, semantic-context query preparation, local rule review, controlled external execution, packet export/copy/import, pause/cancel and retry.
4. **Human decision and application orchestration** (`:1482-1900`): recommendation selections, draft construction, Phrasebank routing, field/suitability decisions, filtered evaluation projection, canonical application planning, staged/proposal/commit-notification transitions and count summaries.
5. **Presentation** (`:1908-3991`): header, coverage/status, provider/scope controls and outbound preview, packet controls/inspector, banners, shared field-review workbench, application preview and recommendation tables.

The execution concern is already partly separated. `ai-review-controller.ts` (blob `f47677c97b1c215fa5d0b1775ee86377f9375f08`) owns the pure packet ledger (`createInitialAiReviewLedger`, `reduceAiReviewLedger`, `summarizeAiReviewLedger`, `selectTargetPacketIndexes`) and `DiscoverAiPlanExecutionController` (`:393+`), including cancellation, timeout, live identity checks, and guarded publish. The consent contract/helpers are application-level in `ai-review-consent.ts` (blob `13aad0f1a2b8710a5e01f2dab5b5e2045bea3ecb5`). Packet planning/grounding is already application-level in `discover-ai-review.ts` (blob `31baf5cc873e67861aa48ce4d645b71c1563c2ab`). Shared field decisions, coverage signatures, async evaluation guard and canonical plan are application helpers imported from `shared-terminology-review.ts` (blob `b2c35f8c15aebcccae815743dd72fdd316497418`). These are existing seams to preserve, not work to recreate.

The approved baseline specifies a modular monolith with UI → use cases → domain/narrow ports → adapters, and features organized by ownership. Current handoff's F24 says extraction is justified by actual ownership, not LOC goals. B02 similarly rejects arbitrary line-count or directory restructuring. Therefore the recommendation is controlled view extraction only, with the panel retaining state ownership and all business actions delegated through existing application functions/controller.

## Recommended design

Keep `src/features/extraction/AiReviewPanel.tsx` as the feature composition root and authoritative owner of Discover AI session UI state. Introduce a feature-local `src/features/extraction/ai-review/` directory containing controlled view components. Components receive current values/derived view data and callbacks; they do not import application planners, providers, adapters, persistence, or acquire their own copies of workflow state. The panel continues to call existing application helpers and the existing controller.

```mermaid
flowchart TD
  EW[ExtractionWorkspace\nrun, selected groups, cart/proposal callbacks]
  ARP[AiReviewPanel\nsole Discover AI UI state owner\nplan/consent/evaluation orchestration]
  VC[Controlled feature views\nheader/status, controls, inspector, field table, recommendations]
  EX[DiscoverAiPlanExecutionController\npacket ledger and async execution identity]
  APP[Application helpers\npacket plan, grounding, shared review/application plan, consent key]
  DOM[Domain contracts and invariants]
  AD[Existing provider/session/semantic-index/inbox adapters]
  EW --> ARP
  ARP --> VC
  ARP --> EX
  ARP --> APP
  EX --> APP
  APP --> DOM
  ARP --> AD
```

Dependency direction stays feature → application/domain and feature → existing provider hooks; application → domain; adapter details remain behind current existing boundaries. The new views are children of the feature and are downstream of its view data/callback interface. They must not create a reverse import from application/controller into React views. No new service layer or second controller is needed.

### Proposed extraction units

The ranges below are pinned-source ranges and identify content to move, not implementation authorization. Small changes to exact cut points should follow syntax and avoid splitting event logic from the controls it serves.

| Proposed file and source range | Responsibility and interface | State owner / dependency direction | Main risk and equivalence evidence |
|---|---|---|---|
| `ai-review/DiscoverAiReviewStatusView.tsx` from `AiReviewPanel.tsx:2013-2247` (context retrieval status, coverage/status strip; header may remain in shell) | Present `coverageSummary`, `resolvedScope` display counts, `ledgerSummary`, human-decision counts, `planIsStale`, packet/context summary, `locale`/translator; no actions. Return status/coverage JSX. | `AiReviewPanel` owns all source values; child imports only React types and locale/presentation copy as needed. No state. | Incorrectly recomputing coverage in view could mix local/external coverage semantics. Pass already-computed values unchanged. Evidence: existing G01 journey assertions for coverage/status IDs; static render test; new component-level render assertion if extraction adds a new contract. Check all status `data-testid` and text branches remain identical. |
| `ai-review/DiscoverAiReviewScopeProviderControls.tsx` from left card `:2260-2720` | Controlled inputs for scope, counts, objective, packet cap, deep-review, local review action and provider/mode, refinement instruction, provider readiness/copy, consent toggle/send entry. Props should be grouped by semantic value objects (scope, provider, callbacks), including the existing `AiConnectionSettingsPanel` visibility only if its toggle is included. | Parent owns every setter and selection ref, consent digest, provider metadata and execution call. Child emits typed change/action callbacks; it does not create consent or infer readiness. Feature-local presentation may import existing locale/provider-copy helpers. | Biggest interface/lifecycle risk: generated event callbacks can accidentally change default-provider selection, chatgpt mode reset, exact consent and disabled/readiness behavior. Keep state transitions in parent callbacks and transfer markup mechanically. Existing G01 Playwright journey covers scope/objective/cap and local review; existing consent/controller unit suites cover exact dispatch authorization. Add/retain assertions for every rendered callback effect before replacing any legacy markup. |
| `ai-review/DiscoverAiReviewPacketControls.tsx` from right card `:2722-3015` | Present outbound-content preview, repeat exact consent control as currently rendered, send/pause/retry/continue/cancel/export/copy/inspect actions, unknown-outcome re-consent, packet statuses. Inputs: `scopePreview`, packet/ledger summaries, provider/run state and current consent; callbacks only. | Parent owns exact consent value/key and callbacks. Child cannot construct a consent key or dispatch requests itself. | There are two consent checkbox presentations today (`:2688-2701` and `:2803-2816`) with shared `userConsented`/`setUserConsented`. Do not merge/remove either while extracting. Keep unknown retry re-consent distinct. Preserve packet ordinals, all test IDs, disabled conditions and pending/unknown distinctions. Test exact consent changes through existing consent/controller tests plus G01 browser journey. |
| `ai-review/DiscoverAiReviewPacketInspector.tsx` from conditional inspector `:3017-3085` | Controlled packet JSON viewer/packet selector and response JSON textarea/import button. Inputs: active packet, packet list, `safeInspectedIdx`, response draft and callbacks. Output: selection/text/import actions. | Parent owns selected packet index, draft text, plan refresh, grounding and import result. Child must not parse/validate or store packet data. | Index clamping, packet identity and digest matching happen in parent (`:982-990`, `:1408-1480`). Preserve the exact selected packet and import target behavior. Evidence: existing unit grounding/import coverage and a browser/UI assertion for packet switch and import result; G01 route journey is not currently an external import proof. |
| `ai-review/SharedReviewTargetTable.tsx` from shared workbench table `:3284-3666` | Render target rows, independent suitability selectors, coverage/source indicators, field proposal state/edit controls. Inputs: already filtered evaluations plus typed field/suitability/edit callbacks and locale. Output: existing actions only. | Parent retains `sharedEvaluations`, filters, `editingProposalId/text` and applies `setFieldProposalDecision`/`setSuitabilityDecision`. Component imports shared/domain types only; no evaluation builder or canonical planner. | Highest scientific/human-decision risk. Do not move acceptance policy or change which fields can be accepted. Preserve protected notation, partial coverage, omitted/unreviewed/abstained/conflict rendering, proposal identity and edit lifecycle. Equivalence: G01 journey's target/field selection and exact row/preview assertions; application tests for field decisions and protected notation; static test for stable target/proposal test IDs. |
| `ai-review/SharedReviewApplicationBar.tsx` from workbench diff/apply region `:3668-3810` | Present application plan counts, diff rows, skipped unattached notice, preview toggle, stage/apply buttons. Inputs: existing `sharedApplicationPlan`, preview rows, diff visibility and callbacks. | Parent retains `planSharedReviewCanonicalApplication`, visibility state, and `handleApplySharedDecisions`; child cannot construct payloads, commit, approve, or mark committed. | Must preserve dependent-field suppression, Phrasebank routing, session rejection, stage vs pending-commit vs committed states, and canonical batch target mapping. Equivalence: G01 E2E already verifies dependent-field rejection removes exactly the expected preview rows, exposes skipped-unattached, stages the accepted decisions, and returns to candidates. Existing unit canonical application planner coverage. |
| `ai-review/DiscoverAiRecommendationResults.tsx` from recommendation/action bar and result tables `:3812-3991` | Render quick-approval selection bar, group recommendations and source-grounded missing terms. Inputs: `evaluatedReview`, selected IDs and partial-coverage summary; callbacks for toggle/select/deselect/stage/propose/select candidate. | Parent owns selected IDs, draft construction, `onSelectGroupAndOccurrence`, `onStageOrProposeDrafts`, and Phrasebank routing. Child must not create drafts or reinterpret grounding. | Keep group selection and missing-term selection distinct, preserve disabled ungrounded rows, occurrence routing, labels and partial-coverage notice. Equivalence: existing G01 journey and local review browser states; static test plus one UI assertion for missing terms/grounding. This result view is shown with `evaluatedReview`; do not conflate it with the separate field workbench. |

For a first implementation slice, extract only `DiscoverAiReviewPacketInspector` and `DiscoverAiReviewStatusView`, then the target table and application bar as one shared-workbench step. Defer scope/provider and packet-control split until props can be introduced without changing consent lifecycle. The table/application bar can be separate files but should land together because their data is one shared workbench workflow. Each slice remains a behavior-preserving presentation change; no provider/model, packet, state lifecycle or UX change is bundled.

### Interface shape (proposal, not an approved code contract)

Use ordinary explicit component props, not a new “controller/view” domain abstraction. Keep action ownership visible:

```ts
type DiscoverAiPacketInspectorProps = {
  readonly packet: DiscoverAiReviewPacketV1 | null;
  readonly packets: readonly DiscoverAiPacketPlanItem[];
  readonly inspectedIndex: number;
  readonly responseText: string;
  readonly onInspectedIndexChange: (index: number) => void;
  readonly onResponseTextChange: (value: string) => void;
  readonly onImportResponse: () => void;
};
```

This illustrates the intended controlled boundary only; exact exported type locations and names should be decided with the implementation plan. Do not move `handleImportResponseJson`, `validateAndGroundDiscoverAiReviewResponse`, or packet refresh into this view. For the large table, pass one already-derived list and small callbacks keyed by `targetId`/`proposalId`, avoiding a new store/context and avoiding the component reaching into the parent's internal setters.

## Alternatives and rejected choices

| Alternative | Disposition | Reason |
|---|---|---|
| Keep the whole panel unchanged | Viable short-term; no functional defect is established. | Lowest regression risk, but future view work remains coupled to a 3,991-line render/orchestration file. If no owned change needs these seams, this remains acceptable. |
| Extract only presentational views incrementally (recommended) | Proceed to a scoped design/implementation plan, not directly to implementation from this review. | Follows approved modular monolith and F24; preserves controller and application authorities while allowing view-local changes and simpler rendered tests. |
| Move all lines 170-1906 into `useAiReviewPanelController` returning a huge view model | Reject as first move. | It relocates a large body without creating focused ownership, creates a very broad interface and hides provider/effect/consent dependencies. It may be revisited only after view boundaries demonstrate which cohesive state transitions should be grouped. |
| Replace existing controller with a new React controller/view object or context/provider | Reject. | Duplicates the existing `DiscoverAiPlanExecutionController`, ledger, and React state owner; expands invalidation/disposal and dependency risks with no demonstrated feature need. |
| Move planning/grounding/consent into component hooks or presentation modules | Reject. | Violates existing application responsibility and risks UI changes affecting packet digest, consent, stale identity, coverage, or proposal grounding. Existing application/controller functions are the correct authorities. |
| Unify Discover, Saved Lexicon and Staging panels in this task | Reject. | They have different source identity, selection, freshness, consent and persistence semantics. The current single Discover panel call site does not establish a safe shared state contract. Shared field presentation is a future reuse question only after its input authority is explicit. |
| Reorganize by arbitrary line count, optimize score, redesign three-column UX or consolidate repeated consent UI | Reject for this scope. | No measured performance defect or approved UX scope is established; duplication may have intentionally distinct placement/affordance. F24 explicitly rules out LOC goals. |

## Dependency and ownership constraints

- Parent is the only owner of panel-local workflow state. Existing `ExtractionWorkspace` remains owner of run/candidate selection/cart/canonical proposal processing. Existing providers remain owners of AI session, model runtime, semantic index, locale and Review Inbox state.
- The new child views may depend on React, feature presentation copy, and domain/application **types** used to describe their values. They should receive application results as values and should not call `buildDiscoverAiReviewPacketPlan`, `validateAndGroundDiscoverAiReviewResponse`, consent computation/validation, `DiscoverAiPlanExecutionController`, or canonical application planners.
- Existing application helpers remain the only producers of packet plan, consent identity, evaluation grounding, coverage semantics and canonical application plan. Existing controller remains the only external packet execution state machine.
- No child owns provider credentials, consent, retry consent, abort controllers, sequence refs, selected IDs, edit state, shared evaluations, ledger, or commit status. Do not split one authoritative state into mirrored child state.
- Preserve React hook order/lifecycle and existing reset effects. If a child needs local view-only disclosure state, it must be genuinely local and not affect workflow identity or persist across source/run changes.

## Incremental implementation and equivalence gates

1. Before each slice, capture exact base SHA and inspect current branch/source and changed-file status; keep the scope to presentation movement. Record current static IDs/copy and existing behavior assertions.
2. Extract packet inspector with controlled props; run TypeScript and the smallest relevant tests, then existing `fc08a-terminology-workflows` static-render test and G01 journey when UI behavior changed. Verify view packet selection, response draft persistence while mounted, import target, and unchanged output/error handling.
3. Extract status presentation as a pure display component; compare all scope, coverage, failed/unknown/cancelled and human-decision branches. Verify that local rule results remain separate from external ledger coverage and that counts are not recomputed in JSX.
4. Extract shared field table and application bar together. Run `tf-ai-01-g01-discover-journey.spec.ts`, shared-review unit tests, controller/consent tests if state wiring changes, plus typecheck. Verify the exact dependent-field suppression, preview counts, button modes and pending-commit/commit notification behavior.
5. Extract recommendation results and controls only after earlier interfaces are stable. Run the same G01 UI journey and relevant tests for missing-term source grounding, recommendation selection, Phrasebank routing and return-to-candidates. For provider-control extraction, additionally verify exact plan-digest consent invalidation, unknown retry re-consent, provider mode defaults, packet caps and abort/stale-discard behavior.
6. After all slices, run the repository-required exact source qualification workflow and review final diff. No claim of scientific G5, real provider, real-data, G4, release or Owner acceptance follows from component tests or a proposed plan. A broad full suite is required only when the approved delivery stage requires it; do not alter gates to reduce cost.

Acceptance is behavioral equivalence, not LOC reduction: same parent props contract unless a necessary type move preserves it, same rendered copy and stable test IDs, same callback/action outcomes, same hook/effect timing and state reset boundaries, and same controller/application calls with no extra side effects. A snapshot alone is insufficient; retain the discriminating field-dependency and consent/stale identity scenarios.

## Six-Cycle refinement

1. **Intent and scope:** The deliverable here is an architecture review for one Discover panel, not implementation, UX redesign or consolidation. First considered a broad panel decomposition because of the 3,991-line file; narrowed it to actual UI seams under F24 and the active handoff.
2. **Architecture and semantics:** The source shows several meanings sharing one component, but the controller and application already own important business boundaries. Revised the first proposal from “extract orchestration” to “extract controlled presentation; retain all workflow state and safety decisions at the current parent.” Existing `ExtractionWorkspace` separately owns source run and canonical/cart work.
3. **Evidence and reuse:** Read the complete component and its declared props/call site, controller, consent/planning/field-review imports, current G01 tests, approved architecture and correction dispositions. Existing tests exercise decision dependency, consent, packet, stale response and bounded scale scenarios; no performance claim is needed to justify reviewability. Tests were inspected, not executed.
4. **Failure and integrity:** Considered prop extraction as a place where safety can be lost. Identified exact sensitive joins: consent checkbox/key, live identity, packet import grounding, local-vs-external coverage, unknown retry, selection IDs, pending commit notifications and dependent fields. Rejected moving these authorities with the markup; table callbacks carry IDs into parent state transitions.
5. **Efficiency and delivery:** Rejected a 1-shot 3,800-line move and generic controller hook. Chose low-coupling inspector/status first, then the connected review table/apply bar, then the larger setup/results surfaces. Do not remove duplicate consent or redesign the layout while extracting.
6. **Challenge and reconcile:** Challenged the recommendation against “keep as-is” and found the no-change option defensible until actual work touches the panel. Kept the extraction recommendation conditional and incremental, with named equivalence evidence and no authorization. A builder can locate each range, know who owns its inputs/actions, follow dependency direction and test the safety-sensitive interfaces without inventing contracts.

**Review confidence:** High for the current source boundaries and ownership; medium for the proposed component boundaries until a builder prototypes one controlled view and checks practical prop width. This document is a recommendation, not an approved implementation plan. Superpowers design/build skills were not independently loaded in this subtask; the repository's required Six-Cycle workflow was followed. No second independent reviewer, runtime qualification or visual tool was used.

🌱 Trail saved ~152,504 tokens this turn (estimates from the reported Trail queries).
