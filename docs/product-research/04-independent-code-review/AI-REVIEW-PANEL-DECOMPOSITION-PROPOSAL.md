# Candidate `AiReviewPanel` decomposition

**Status:** Architecture proposal for Principal Architect and Owner review. No implementation authorization. Source: `4fad756f14d5707373eb25423456544c89708982`, `src/features/extraction/AiReviewPanel.tsx` (3,991 lines). Detailed independent source maps: [B01 state and lifecycle](reviews/B01-AI-PANEL-STATE-LIFECYCLE.md), [B02 modularization](reviews/B02-AI-PANEL-MODULARIZATION.md), and [B03 behavior parity](reviews/B03-AI-PANEL-BEHAVIOR-PARITY.md).

## Decision and alternatives

**Recommend controlled view extraction, one section at a time.** Keep `AiReviewPanel` the sole owner of Discover review UI state and event handlers. Keep `DiscoverAiPlanExecutionController` as the external packet lifecycle authority. Keep packet planning/grounding, consent calculation, shared field decisions, coverage and canonical application planning in their existing application/domain modules. `ExtractionWorkspace` continues to own the extraction run, candidate selection, curation and canonical handoff. This changes the component boundaries but not the user workflow, persistence, AI provider mode, or canonical contract.

| Alternative | Assessment |
|---|---|
| Minimal pure-helper and view extraction | Lowest lifecycle risk; suitable first slice. Pure computations are largely already extracted, so focus on controlled display sections. |
| Cohesive feature views with selected hooks/helpers | Possible after small views prove the prop contracts. A hook is justified only if it owns one coherent transition set and avoids duplicated authority. |
| New controller/view state machine or a single large `useAiReviewPanelController` | Defer. It would duplicate or wrap the existing controller and relocate the same 30+ states/effect dependencies behind a broad interface without established benefit. |
| Keep current file intact | Viable until approved work touches it; size alone is not a defect. It leaves future changes difficult to isolate and review. |

The proposed components preserve the current React hierarchy and hook order. No second store, context, provider, reducer, or canonical writer is introduced. Child views are controlled by props and callbacks; they do not dispatch providers, build packets, validate consent, parse manual responses, or apply canonical changes.

```mermaid
flowchart LR
  EW[ExtractionWorkspace\nrun, selection, canonical callbacks] --> P[AiReviewPanel\nsole Discover state and handler owner]
  P --> V[Controlled feature views\nstatus, controls, inspector, workbench, results]
  P --> X[Existing execution controller\nledger, abort, pause, retry, stale checks]
  P --> A[Existing application helpers\nplan, consent, grounding, field decisions]
  X --> A
  A --> D[Domain contracts]
  P --> S[Existing session, locale, semantic and inbox providers]
```

## Candidate files and contracts

All ranges refer to the pinned `AiReviewPanel.tsx`. These are source content boundaries, not a request to move entire functions blindly. B02 supplies fuller per-unit risks and test references.

| Candidate file / current range | Inputs → outputs and state owner | Dependency / regression boundary |
|---|---|---|
| `ai-review/DiscoverAiReviewPacketInspector.tsx` (`3017–3085`) | Active packet, packet list, clamped selected index, response text, and callbacks → existing inspector controls. Parent owns index, draft, import action and validation. | Presentation only. Preserve packet identity, copy/export/import test IDs and disabled conditions. Do not move `handleImportResponseJson` (`1407–1492`). |
| `ai-review/DiscoverAiReviewStatusView.tsx` (`2013–2247`, exact JSX cuts to be syntax-checked) | Already-derived scope, coverage, ledger, human-decision counts, staleness, locale → status JSX. Parent retains all calculations. | Do not recompute local versus external coverage or turn human application status into packet status. |
| `ai-review/SharedReviewTargetTable.tsx` (`3284–3666`) | Filtered target evaluations and typed target/proposal decision/edit callbacks → field table. Parent owns `sharedEvaluations`, filters, edit state and decision functions. | Preserve protected scientific fields, omitted/partial coverage, conflict/abstain states, stable target/proposal IDs and dependency suppression. Move with the application bar as one checkpoint. |
| `ai-review/SharedReviewApplicationBar.tsx` (`3668–3810`) | Existing application plan, diff/preview rows, visibility and action callbacks → preview and stage/apply controls. Parent builds canonical plan and owns staging/commit notifications. | No child canonical write or payload construction; preserve pending versus committed distinction and skipped/unattached counts. |
| `ai-review/DiscoverAiRecommendationResults.tsx` (`3812–3991`) | Evaluated review, selected IDs, missing-term grounding and callbacks → recommendation list and actions. Parent owns selections and draft creation. | Keep recommendation and field-workbench state separate; preserve source-span grounding, disabled ungrounded actions and candidate/phrasebank routing. |
| `ai-review/DiscoverAiReviewScopeProviderControls.tsx` (`2260–2720`) | Current provider/mode/readiness, scope/objective/cap/instruction, consent and callbacks → controlled setup controls. Parent owns selection-intent ref and state transitions. | Higher risk: current default-provider selection and consent invalidation depend on effect/identity ordering. Defer until characterization exists. |
| `ai-review/DiscoverAiReviewPacketControls.tsx` (`2722–3015`) | Exact active plan/ledger/consent/unknown-retry status and action callbacks → preview/send/pause/retry/cancel controls. Parent owns all actions. | Preserve both current consent presentations and their shared value; do not merge them or create child consent state during extraction. |

No public `AiReviewPanelProps` change is expected. Each view should use explicit, typed values and callback signatures keyed by existing target/proposal/packet IDs. Before implementation, the Architect should check practical prop width for one small view and reject any interface that merely exports the entire parent closure as a single opaque object. Application and domain types may be imported by views for props; behavior-bearing application functions remain upstream in the parent.

## State and lifecycle invariants across every extraction

- The controller token, AbortController, live-identity ref, packet reducer and `ledger` projection remain one execution boundary. Session/account/credential/model/provider/source/scope/library changes must invalidate the same plans, consent, and pending work in the same order.
- Consent is bound to the exact displayed packet plan, content and ordered targets. Unknown-outcome retry consent is separate. A child may display and signal a checkbox; it may not compute a new consent key or independently dispatch.
- `sharedEvaluations` remains the human decision owner; asynchronous evaluation reconciliation must continue preserving only compatible decisions. Coverage signatures remain session observations, not canonical truth.
- Manual JSON import remains grounded against the exact packet/source and never becomes a direct canonical write. Local deterministic review remains separate from external coverage.
- The parent currently keeps the panel mounted while its drawer is hidden. Hiding therefore preserves state and does not abort active work; unmount does abort. Preserve this unless an approved behavior change explicitly says otherwise.
- Parent commit/cancel receipt sequence guards continue to reconcile application status without duplicate transitions.

## Extraction order and stop gates

1. **Characterize the affected boundary first:** for a static inspector/status move, capture its rendered branches, stable identifiers, accessibility and callbacks. Add mounted identity/consent, manual import, local review, field-decision and canonical-handoff scenarios before extracting the controls that own those joins. The full parity matrix belongs at the integrated gate or whenever a slice moves behavior-bearing state/effects.
2. **Inspector:** move only display markup, wire controlled props, verify response draft/packet selection/import target and unchanged source diff.
3. **Status:** move pure status JSX, verify all coverage and packet states including partial, failed and unknown.
4. **Workbench table plus application bar:** one reviewed checkpoint because decision and apply presentation share the same evaluation authority. Verify protected fields, dependency suppression, preview counts, stage/pending/commit and rejection semantics.
5. **Recommendations:** verify grounding, selections and routing.
6. **Provider/scope and packet controls:** last, after mounted consent/identity and pause/cancel/unknown-outcome characterization. Keep event handlers and safety decisions in the parent.

For each checkpoint, compare the same synthetic scenario on the pinned original and candidate implementation, run focused tests and typecheck, review the diff for moved policy or new side effects, and stop on any changed packet digest, consent decision, callback count/order, audit payload, status classification, field decision, retained data, or ungrounded action. Revert only that extraction step, diagnose the difference, and restart from the last verified checkpoint. Full native qualification remains a separate delivery gate for an approved implementation.

## Six-Cycle decision record

1. **Intent/scope:** improve reviewability of the Discover panel while preserving every observable state transition and approved safety boundary; no UX or product feature change.
2. **Architecture/semantics:** one parent state owner, existing controller/application helpers, controlled downstream views; no parallel orchestration.
3. **Evidence/reuse:** complete panel inspection by B1/B2/B3, caller/controller/tests and approved architecture; CodeScene is prioritization only, not defect proof.
4. **Failure/integrity:** sensitive joins are exact consent, identity freshness, unknown retry, local/import async completion, human field decisions, coverage and canonical handoff.
5. **Efficiency/delivery:** smallest display seams first; defer broad hooks, generic controller and shared cross-workspace abstractions.
6. **Challenge/reconciliation:** C01 adversarial review and Architect/Owner approval must challenge the interface and test gates. This document is a candidate design, not an approved implementation plan.
