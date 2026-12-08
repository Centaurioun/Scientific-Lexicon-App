# B01 — Discover AI panel state lifecycle review

**Reviewed source:** `Centaurioun/Scientific-Lexicon-App` at `4fad756f14d5707373eb25423456544c89708982` (2026-12-08). The report is specific to this immutable head. **Review mode:** static source and existing-test inspection; no product edits, test execution, browser session, or live AI/provider call. This is an independent source review, not runtime reproduction or qualification.

## Verdict

The panel has identifiable state owners and substantial lifecycle protection for external packet execution. The external controller is the authoritative runtime state machine for dispatch, identity freshness, abort, pause, retry eligibility, and packet outcomes; the React `ledger` is its UI projection. Consent is separately bound to a derived exact-plan key, and shared human-review evaluations are guarded against stale asynchronous construction. The biggest maintainability risk is that all orchestration, human decisions, inbox publication, and presentation remain coupled in one 3,991-line component.

No confirmed external-provider stale-output or consent-bypass defect was established by this source pass. Controller contract and tests cover important transitions, though tests mostly exercise controller/application logic rather than mounted `AiReviewPanel` interactions. Two panel-local async paths deserve targeted component-level verification before extraction: local-rule review applies its result after `await` without a captured live-identity check, and manual response import awaits plan refresh when no plan exists, then grounds against the closure's current `run/groups/snapshot` without rechecking that the plan is still the matching plan. These are plausible race risks, not demonstrated runtime defects; synchronous/current React rendering may constrain them, and an exact discriminating mounted test is needed.

The caller intentionally keeps the panel mounted while the optional AI drawer is hidden (`hidden` plus `display:none`), which preserves UI state and means hiding/navigation to candidate view does not cancel work. There is no panel visibility lifecycle effect. This is an observable design boundary, not necessarily a defect: users can explicitly pause or cancel, and completed results remain useful. Any extraction must retain this behavior unless product requirements change.

## Six-cycle review

1. **Intent and scope.** The approved workflow and B01 architecture retain canonical write ownership in the existing application/domain path. This panel plans/reviews, gathers human decisions, and delegates staging/proposal to parent callbacks; it must not become a canonical writer. Scope here is state lifecycle and extraction safety, not re-evaluation of all B01 findings.
2. **Architecture and semantics.** Separate authoritative identities and the packet controller from React display state. Consent is a digest of active plan/context, not a boolean. Ledger packet status and human application status are distinct. UI booleans (`isRunningProvider`, `pausePending`) mirror controller lifecycle and can transiently diverge until promise completion.
3. **Evidence and reuse.** Existing controller, consent, scope, shared-evaluation guard, and canonical-application planner are deliberate reusable seams. Existing unit tests prove those modules' logic on synthetic inputs but do not, by themselves, prove hook/effect ordering or hidden-panel behavior in React.
4. **Failure and integrity.** Check stale responses at dispatch, after fetch/body/grounding, before publishing; classify post-dispatch uncertainty as `unknown`; require explicit retry consent. Consider account/session changes, plan refresh ordering, callback rejection, and parent hide/unmount separately.
5. **Efficiency and delivery.** Extract pure projections and narrowly scoped hooks only behind explicit inputs/outputs. Keep one owner for controller, consent, async guards, and ledger transitions. Avoid moving the full JSX/state graph wholesale or duplicating controller state.
6. **Challenge and reconciliation.** The suspicion that “large panel implies uncontrolled lifecycle” is not supported: the controller and guards are explicit. Conversely, controller tests do not fully close the component-integration evidence gap. No source finding here justifies a product fix without reproduction; report the two panel-local async candidates as tests to add, not established bugs.

## Ownership and dependency matrix

| State / owner | Kind and authority | Inputs / invalidation / transition | Downstream consumers and boundary |
|---|---|---|---|
| Props: `run`, groups/filters/selections/rejections, `snapshot`, quality, callbacks, commit/cancel notifications | Parent-authoritative inputs; not panel state | Updated by `ExtractionWorkspace`; source and library may change independently | Scope/planning, live identity, grounding, application plan, callback handoff. Props declared at `AiReviewPanel.tsx:103-145`, destructured `170-210`. |
| AI session context (`sessionEpoch`, token, account/credential epoch, provider status/readiness) | Provider-owned authoritative identity/capability | Provider context; session epoch effect aborts and clears current consent/retry approval (`522-532`) | Active provider, consent key, live identity, controller execution. Do not duplicate in extracted local state. |
| `selectedProvider`, `chatgptConnectionMode` | React source-of-truth user settings (provider selection can be initialized from readiness) | Provider select, connection-mode UI; auto-select Gemini effect only until user selection ref is set (`213-217`, `266-276`) | Effective model/readiness, cap, packet plan, consent, external execution. Provider change is included in authoritative context key. |
| `scopeMode`, `excludeAlreadyCovered`, `maxSelectedCount`; `reviewObjective`, `deepReview`, `requestedPacketCap`, `refinementInstruction` | React source-of-truth review intent | Scope controls; eligible list derives from groups, selection/filter/page, rejections, coverage (`296-345`); effective cap and eligible key (`346-376`) | Plan build, freshness, consent, controller live identity. Scope/count/eligible-key effect refreshes plan/clears consent (`747-753`); objective/deep/cap/instruction join authoritative key (`621-648`). `excludeAlreadyCovered` changes derived eligible set and key. |
| `coveredTargetSignatures`, `appliedTargetGroupKeys` | React session accumulators, derived from completed fully covered targets and parent commit receipts | Reset on `run.id` (`290-294`); populated after guarded shared evaluation build (`650-719`); applied IDs on monotonic commit receipt (`755-779`) | Exclude covered targets, coverage counts. They are session/UI state, not durable canonical truth. |
| `ledger` | React-held projection of packet plan + packet statuses/evaluations; controller is transition authority during external execution | Initial/refresh plan (`551-611`); controller callbacks replace it (`1285-1305`); local/import paths can also construct/update it (`1121-1129`, `1419-1473`); cancel reducer (`1352-1363`) | Packet plan, summary, consent, import, retry and UI. `packetPlan = ledger?.plan` (`984`). Keep reducer/controller transitions centralized. |
| Controller instance (`controllerRef`) | Runtime authority for external execution token, active abort controller, disposed state, pause request | Created once/reactivated (`378-384`); mount effect activates/disposes (`506-516`); invalidated on context change/refresh/cancel (`522-532`, `551-560`, `1349-1354`) | `execute` validates against current identity before publish; pause/cancel/unmount. |
| `liveIdentityRef` | Latest render snapshot exposed to async controller, intentionally mutable ref | Rewritten every render with run/groups/snapshot/provider/model/instruction/objective/deep/session/ordered target IDs/readiness/cap/scope key (`443-489`) | Controller freshness checks (`isExecutionStillValid`, controller `438-478`). Every new identity dimension used in planning must be reflected here and in freshness/consent where appropriate. |
| `consentedPlanDigest`, `unknownRetryConsented` | React authorization acknowledgements, exact consent key is derived | User checks; key changes clear previous consent via effect (`961-978`); context/selection refresh and session change clear them (`522-532`, `724-753`); unknown consent also cleared on retry success or uncheck | `validateAiReviewConsentForDispatch` and `execute` gating (`1184-1205`, `1260+`). Key contains plan/packet digests, ordered targets, objective/fields, deep mode, instructions, provider/model/mode/account/credential/session epochs and source/library identity (`901-958`). Never treat these states as interchangeable with provider readiness. |
| `isRunningProvider`, `pausePending`, messages | React UI status projection, not controller truth | Set on execution start/finally, cancel/context refresh; pause asks controller then sets UI pending (`1269`, `1319`, `1347`) | Disabled buttons, status banners. Because reset effects do not necessarily await old `finally`, retain controller token guards and avoid relying on this boolean for freshness. |
| `evaluatedReview`, `reviewOriginMode`, `sharedEvaluations` | React result + human-review state; `sharedEvaluations` is authoritative for human field/suitability choices in this panel | Local/import result via `applyEvaluatedReview`; external ledger merge callback (`1285-1302`); async conversion guarded by `SharedReviewAsyncEvaluationGuard` (`616-619`, `650-719`); context effect clears old result (`724-745`) | Group approval UI, shared inbox (RAM-only effect `282-288`), shared plan (`1688-1695`), parent proposal/staging callbacks. Application status updated only by staging/pending approval and parent commit/cancel receipts (`1750-1838`, `755-800`). |
| Group/missing/relation selections and editing/filter/diff controls | React interaction state | User controls and result application; bulk apply may clear selection; context reset clears selections when new plan resolves (`724-745`) | Quick approval and filtered workbench. Selection sets should remain distinct from human decisions in `sharedEvaluations`. |
| Import JSON, packet inspector visibility/index, connection settings | React transient UI state | User input; inspected index reset to 0 on plan refresh (`551-611`); safe display index clamped to packet count (`981-990`) | Manual exchange and presentation only. |
| `preparedQueryEmbeddings`, semantic busy/abort/sequence refs | React cache plus request lifecycle guards, local semantic context only | Reset/abort on run, library generation/revision, document scope, index version, local runtime readiness (`534-549`); bounded query loop checks sequence, abort, run/library/scope identity (`803-887`) | Packet plan retrieval; no direct external request until plan inspection/consent. Cache should not be promoted to durable or shared state by extraction. |
| Plan/evaluation sequence refs and receipt refs | Non-rendering lifecycle coordination | `planRefreshSeqRef` rejects older plan results (`551-611`); `evalGuardRef` rejects stale shared conversion (`650-719`); handled receipt seq refs deduplicate parent notifications (`755-800`) | Prevent stale overwrite / duplicate receipt application. Preserve monotonic semantics. |
| Derived memos | No authority; render projection | active/current page sets, coverage-derived group keys, resolved scope, cap/key, provider display/model/readiness, target IDs, context key, active consent/packet, summaries, coverage, application plan/filtered rows/counts/staleness (`296-376`, `386-441`, `492-500`, `621-649`, `901-1003`, `1007-1073`, `1688-1900`) | UI and exact plan inputs. Do not persist or create a second state owner for these. |

## Effect and async lifecycle inventory

| Lines | Trigger | Effect |
|---|---|---|
| 266-276 | readiness/running/origin/provider | Auto-selects Gemini only if user has not explicitly selected a provider and no review has begun. Ref records user intent. |
| 282-288 | inbox method/shared evaluations | Publishes the complete Discover evaluation collection into optional RAM Review Inbox. |
| 290-294 | `run.id` | Clears coverage and applied-key accumulators. It does not itself clear all result/UI state; authoritative context key handles result invalidation. |
| 506-516 | mount/unmount | Activates controller; on unmount disposes/aborts it and invalidates semantic/plan sequences. |
| 518-520 | provider status callback identity | Refreshes capabilities; duplicate refresh is also owned by session provider at `AiSessionProvider.tsx:119-121`. |
| 522-532 | `sessionEpoch` | Aborts external and semantic work; resets running/pause/consent/retry state. Ledger and completed results are preserved here. |
| 534-549 | source run, library rev/gen, document scope, semantic index version, local readiness | Aborts semantic preparation, clears cache and increments sequence. |
| 724-745 | authoritative context key | Invalidates in-progress shared conversion; clears consent; refreshes plan; then clears evaluation/shared human state and selections if effect remains current. Cleanup aborts controller execution. |
| 747-753 | scope/count/eligible-group key | Clears consent/retry consent and refreshes packet plan while preserving completed result state. |
| 756-779 | parent commit receipt seq | Applies committed status idempotently and records target IDs. |
| 782-800 | parent cancellation seq | Reverts approved-pending targets to not-applied/decided. |
| 962-978 | derived consent key | Clears consent/retry consent if non-null previous key changed; records latest key. |

`refreshPacketPlan` increments a generation, invalidates/aborts current controller execution, clears running/pause state, builds from captured render inputs, and installs only if its generation is still current (`551-611`). The caller effects deliberately suppress dependency lint and use explicit identity keys. That dependency contract is important during refactoring: a new input added to the plan builder must be represented in the authoritative key, refresh triggers, consent key, and live identity/freshness checks as appropriate.

## Async transitions: observed contract and remaining evidence

### External dispatch, pause, cancel, stale response, retry

`runControlledExternalPlan` checks exact current consent, separately checks uncertain-retry acknowledgement, checks plan freshness, then checks token/mode/configuration before invoking the controller (`1166-1260`). Controller execution checks readiness/session/scope/plan identity via `getLiveIdentity` (`438-478`), uses a monotonic token and AbortController (`523-554`), and rechecks after fetch and body before grounding/publish. After-dispatch abort/network/timeout maps the running packet to `unknown`; pending packets become cancelled; completed packets are preserved (`576+`, `850-895`, reducer `163-190`). Pause is cooperative: finish current request then leave untouched pending packets (`420-422`, `873-876`). Retry modes are selected by the controller, with unknown retry gated on explicit renewed consent (`495-507`).

At panel level, `handleCancelRemainingPackets` invalidates and aborts before locally reducing pending/running ledger rows (`1349-1369`). Context-key effect cleanup invalidates controller work; session epoch also resets transient busy and consent UI. This layering is coherent: controller owns execution validity and reducer owns packet transitions; React booleans are only display state.

### Semantic preparation

Semantic query preparation is bounded to 16 distinct surfaces and has AbortController + sequence protection; each returned vector is discarded when run, library generation/revision, scope or signal no longer matches (`803-887`). Context/index changes also cancel and clear cached vectors (`534-549`). Scope selection changes increment plan refresh but do not directly cancel semantic preparation; the query loop is bounded and subsequent refresh is generation-checked. Whether it can install vectors for an obsolete selected subset is a testable UI race, but vectors are keyed by surface and plan context retrieval consumes matching current surfaces; no exposure defect established here.

### Panel-local async candidates

1. `handleRunLocalPrioritizer` awaits `runCompleteLocalRuleReview`, then updates ledger and applies the returned review using captured render values without checking a sequence or `liveIdentityRef` after the await (`1114-1164`). The resulting function is asynchronous even though it performs deterministic local review; no mounted test here establishes whether a render/identity transition can occur before resolution. Suggested discriminator: defer the local review promise, change run/library/source context, resolve old promise, assert old recommendations are not published/applied.
2. `handleImportResponseJson` may await `refreshPacketPlan()` when `packetPlan` is null and then validates imported JSON against that plan while using captured `run`, `eligibleGroups`, `snapshot`, and `ledger` (`1407-1492`). If context changes while refresh is in flight, plan generation guards prevent stale plan installation, but the returned plan is consumed by the awaiting handler before that state guard is reflected in a new render. Suggested discriminator: defer builder, change context, resolve and assert no stale import is applied. This remains plausible, not confirmed; inspect exact call/result behavior in a mounted component test.

### Parent handoff, unmount and navigation

`ExtractionWorkspace` always renders `AiReviewPanel` inside a drawer which toggles `hidden` and `display` rather than conditionally mounting it (`ExtractionWorkspace.tsx:2310-2330`; drawer state/control at `190-195`, 2255-2272). Therefore switching back to candidates does not invoke panel unmount cleanup or cancel controller work. This preserves packet/result/edit state and allows work to continue while hidden. Actual component unmount does dispose/abort. Stage/propose, canonical proposal, phrasebank, reject, and relation changes are delegated to parent callbacks (`103-145`, call sites beginning `2337+`); no local canonical write. Parent commit/cancel notifications reconcile proposal application status by sequence (`755-800`). Callback promises are awaited by handlers; rejection handling is not locally wrapped in all proposal paths, so rejection may escape event handler promise, but no canonical integrity issue is implied by this static observation.

## Safe and unsafe extraction boundaries

**Safe seams (inputs/outputs are already explicit or mostly pure):**

- Derived scope projection and display summaries, provided functions receive all source props/state and return values without side effects (`296-376`, `1007-1073`, `1839-1900`).
- Provider labels/copy and packet-inspector presentation (`386-441`, 1900+ JSX), which must not own consent or identity.
- Pure mapping from `EvaluatedDiscoverAiReview` to shared evaluations; the existing async guard/reconciliation in `650-719` should stay at the call boundary.
- Human field/suitability decision handlers and planner may move as one workbench slice with `sharedEvaluations` as sole mutable owner and explicit parent callbacks (`1620-1838`).
- Packet controller/ledger already form the natural execution boundary (`ai-review-controller.ts`); React may adapt callbacks but should not reimplement transitions.

**Unsafe to extract independently or duplicate:**

- Consent construction separately from active plan and dispatch validation: key fields must match the displayed exact packet and controller identity.
- Controller lifecycle separately from `liveIdentityRef`, session epoch, scope key or the AbortController/sequence cleanup paths.
- `ledger` packet statuses separately from controller reducer, especially unknown/cancelled/completed semantics and retry selection.
- Shared evaluations separate from the decision and application-status owner, since asynchronous reconciliation preserves only compatible human choices.
- Coverage signatures separate from objective and digest semantics; don't reset or infer them from human applied status.
- Hidden drawer visibility as an effect dependency without an explicit product behavior decision: current behavior preserves and continues work while hidden.
- Whole component hook extraction as a single pass: it risks stale closure dependencies across plan refresh, consent, provider identity and parent receipts. Prefer seams with tests before changing ownership.

## Existing tests and coverage limits

Inspected, not run:

- `tests/unit/tf-ai-01-g01-shared-review-discover.test.ts:149-455` exercises scope/count and sequential controller pause/continue/retry/stale discard; `911-1041` uncertainty and async guards; `1042+` shared evaluation coverage.
- `tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts:265-459` covers consent binding and delayed response identity changes; `640+` guard and ordered target freshness.
- `tests/unit/r1-safety-hardening.test.ts:335-495` covers abort, late resolution, failure cleanup, resume, and generation switch.
- `tests/unit/fc08a-terminology-workflows.test.ts:1093-1175` has a render smoke test for `AiReviewPanel` in lexical-only mode; `rg` found no dedicated component test named for panel lifecycle, parent hiding/unmount, consent effect ordering, local-review stale completion, or import during context replacement.

These tests are positive evidence for shared controller/application contracts, but they are mostly direct unit calls and do not establish React effect ordering, button state synchronization, parent drawer retention, or stale local/import handler behavior. The repository's pinned-head CI result is historical evidence recorded in the baseline/methodology; this review did not rerun tests. The report does not claim live provider validation or actual production race reproduction.

## Findings and disposition

| ID | Type | Severity / confidence | Finding | Disposition |
|---|---|---|---|---|
| B01-STATE-01 | Coverage gap / plausible race | Low / medium | Local rule review completion has no post-await identity check before applying (`1114-1164`). | Add mounted deferred-promise test. Do not label confirmed defect or edit without reproducing. |
| B01-STATE-02 | Coverage gap / plausible race | Low / medium | Manual import that first awaits a new plan does not revalidate returned plan against current handler identity after await (`1407-1492`). | Add mounted context-change test. A plan generation check exists, but handler consumes the return value directly. |
| B01-STATE-03 | Maintainability opportunity | Medium / high | Component combines 30+ React state variables (plus refs/effects) with provider controls, packet orchestration, shared human workbench, and 2,000+ lines of JSX. | Incremental extraction only after state owner contracts/tests are documented. Size alone is not a correctness defect. |
| B01-STATE-04 | Intentional lifecycle boundary | Informational / high | Hiding the Discover drawer keeps component mounted and work active (`ExtractionWorkspace.tsx:2310-2330`). | Preserve unless product behavior is explicitly revised; document that hide is not pause/cancel. |

No confirmed runtime defect or source-contract violation is assigned in this review. The two async candidates are specific verification gaps, not asserted failures. No code or tests were changed or executed by this reviewer.
