# A05 — AI infrastructure, consent, transport, and local semantic retrieval

**Assignment:** TF-RESEARCH-02, A05 independent lane
**Pinned source:** `a679e7d9d2fe3840757f53520d4765db0b36d85c` (`/Users/yusuf/.codex/worktrees/tf-research-02/Scientific-Lexicon-App`)
**Date:** 2026-12-08
**Scope:** Provider integration and AI Connections; local ChatGPT auth; Gemini/Claude modes; model config/discovery; credential lifecycle; consent and packet planning; transport, response validation, timeout/cancellation/uncertain execution; shared review orchestration; semantic retrieval, local embeddings and index membership.
**Evidence rule:** Source and test inspection only. No provider calls, account use, model download, network request, or test execution occurred in this lane. Statements about live providers, entitlements, latency and current upstream compatibility are unverified.

## Executive assessment

The source has a comparatively careful outbound boundary: provider-specific consent binds the exact packet plan and connection identity, server routes enforce caller authorization and bounded payloads, upstream destinations are constrained, and the local ChatGPT route distinguishes uncertain post-dispatch outcomes and rejects incomplete responses. Local semantic indexing is explicitly derived data with reconciliation, cancellation and stale-job guards. These protections are substantial; they do not prove production reliability or scientific usefulness.

The highest-priority unresolved issue in this lane is **operationally uncertain live Discover execution**, not a newly proven transport defect. The P0 handoff records one successful local ChatGPT request but recurring failures/timeouts at larger packet sizes and explicitly says the cause is not established. The pinned code contains the later packet sizing and response-completion protections, but those do not establish end-to-end reliability. Avoid retries when dispatch outcome is uncertain; make stage timings and per-packet state visible and diagnose against synthetic/authorized test payloads before any scientific-data use.

Other improvement candidates are (1) unified provider/model capability metadata instead of duplicated static allowlists and separate SIWC-discovered models, (2) clarifying model/account/mode/billing identity only if user walkthroughs show the existing consent preview is insufficient, (3) deciding whether the intentionally session-scoped in-memory review ledger needs recoverable metadata, and (4) evaluating bilingual retrieval quality while preserving the existing index coverage UI. These are conditional proposals for future review, not fixes authorized or applied here.

## Evidence and scope limitations

- `git rev-parse HEAD` returned the pinned SHA above; `git status --short` was empty at inspection. Trail was invoked first as required, but returned no matching nodes and reported that the wiring graph is unavailable; no graph rebuild was run. Exact source files and targeted searches were used afterward.
- The assigned full-product research specification is broader than this A05 lane. This report is not the nine-report package and makes no claim of full repository coverage.
- Reviewed source includes `src/application/ai-providers.ts`, `ai-review-consent.ts`, `discover-ai-review.ts`, `shared-terminology-review.ts`, `semantic-similarity.ts`, `hybrid-retrieval.ts`, `staging-ai-review.ts`; `src/server/ai-provider-transport.ts` and SIWC runtime/core; AI review, auth and embedding API routes; AI-session, local-model and semantic-index feature modules; settings presentation; and targeted provider/index test files. Because several files are large, inspection was focused on exports, relevant control-flow regions, exact line ranges and searches; not every line in every listed large module was manually read.
- No dynamic browser run, test, build, typecheck, API request, or hosted evidence was performed. Test files are evidence of intended synthetic coverage only.
- No digests for the full first-party repository inventory were collected in this lane. The starting worktree was clean by `git status --short`; this is not a full inventory/hash proof. Only this new Markdown report is authorized here.

## Findings and dispositions

### TF2-CODEX-A05-F-001 — Large live Discover requests have a documented reliability gap, cause still open

**Class:** Defect / workflow blocker (historically reported; current live condition unverified)
**Severity:** High for intended real-provider workflow
**Confidence:** High that the limitation was reported; low that it persists at this SHA/runtime.
**Evidence class:** Historical report plus current static source; no reproduction in this lane.

The P0 partial handoff states that a local ChatGPT Discover request succeeded once (HTTP 200, 17.9 seconds), while a 120-group packet (~95.5 KiB) failed around 85 seconds and again around 2.3–2.5 minutes after timeout expansion; the Owner reported Packet 1 still failed. It explicitly says the cause beyond packet-planning mismatch is unestablished and that real usage accounting and broader live execution remain unverified (`docs/product-design/tf-ai-01/P0-PARTIAL-HANDOFF-2026-12-08.md:11,16,18`).

At this pinned revision, `resolveDiscoverAiPacketOperatingCap` gives `chatgpt-siwc` a default 20-group cap, and the plan builder records provider/model and packet digests (`src/application/discover-ai-review.ts:61-87,976-1007,1075-1107`). The SIWC runtime now requires completed SSE/JSON response status and returns uncertain-after-dispatch diagnostics on incomplete output; it documents no automatic retry (`src/server/siwc/siwc-runtime.ts:753-850,866-955`). These source changes address known failure modes, but do not show that the observed runtime issue is resolved. The former packet-size mismatch should therefore be considered **source-corrected at this SHA, live qualification pending**, not reopened as an established source bug.

**Expected:** Each packet gets a finite end-to-end deadline, observable lifecycle stages, and either a validated complete response or an explicit uncertain outcome; no repeat charged request without user decision.
**Observed:** Historical report says first packet failures persist; exact upstream stage/cause was not captured. Current source has a 20-group plan cap, finite abort mechanisms, bounded responses and uncertain classifications.
**Trace/reproduction:** Source review only; no safe live reproduction authorized. Historical evidence is summarized in the cited P0 handoff.
**Alternatives:** (a) maintain current cap, instrument authorized synthetic-provider diagnostics, and fix only measured bottleneck; (b) split by byte/token estimate and provider capability, preserving exact consent per plan; (c) leave all external provider use disabled until controlled qualification. Avoid arbitrary timeout inflation and retries.
**Risks:** More/smaller packets can increase cost and partial completion; longer timeouts increase waiting without guaranteeing completion.
**Acceptance proposal:** On a documented authorized synthetic endpoint, test delays before headers, stalled body, explicit provider rejection, terminal incomplete output, client cancellation, route timeout, malformed/truncated output, and account change during inference. Assert one dispatch maximum per packet, accurately classified outcome, bounded diagnostics without prompt/token data, finite total deadline, no result admission before terminal completion, and resumability of only undispatched packets. Live entitlement/account qualification remains a separate gate.

### TF2-CODEX-A05-I-001 — Provider/model capabilities are split across static configuration and runtime discovery

**Class:** Improvement / operational drift risk (not a proven failure)
**Severity:** Medium
**Confidence:** High for split implementation; low for user-visible impact without current capability status.
**Evidence class:** Current source.

`ai-providers.ts` defines static `ALLOWED_PROVIDER_MODELS` for Gemini, ChatGPT SIWC and Claude plus a separate embedding allowlist (`src/application/ai-providers.ts:97-134`). ChatGPT plan mode validates requested model IDs against `siwcSession.credentials.models` dynamically (`src/app/api/ai-review/chatgpt/route.ts:200-205`), while status exposes those account-discovered models and selected model separately (`src/app/api/ai-auth/chatgpt/status/route.ts:74-85`). The provider integration contract itself says use a current account/environment catalogue where offered instead of static lists (`docs/product-design/tf-ai-01/PROVIDER-INTEGRATION-CONTRACT.md:17`).

This arrangement can be intentional: API-key providers may use server-configured model IDs while account-plan mode has an account catalogue. The risk is duplicated capability truth and unclear distinction between model availability, feature compatibility, and cost/allowance. No stale model was proven here.

**Opportunity:** A provider capability descriptor should separate connection mode, authentication source, catalog source/time, model ID, supported structured-output behavior, context/output limits, tool/reasoning features, cost disclosure source, and last verified status. Keep mode-specific gates explicit; discovery must not imply entitlement or zero cost.
**Acceptance proposal:** Contract tests prove each mode uses the right catalogue, rejects a model not in that mode, handles catalogue expiry/unavailable discovery honestly, and never silently switches billing mode. UI copy should distinguish “listed”, “reachable”, “authorized”, and “successful review”.

### TF2-CODEX-A05-I-002 — Keep transport completion distinct from review admission

**Class:** Improvement / defense-in-depth
**Severity:** Medium
**Confidence:** High for Gemini/Claude normalization behavior; medium on user impact because shared client grounding is strong.
**Evidence class:** Current source.

Gemini and Claude routes parse and normalize provider output, then record provider success/reachability at the transport boundary (`src/app/api/ai-review/gemini/route.ts:158-200`; `src/app/api/ai-review/claude/route.ts:150-193`). The client subsequently validates and grounds the response against the expected packet, library freshness and source context before application (`src/application/discover-ai-review.ts:1485-1557` and following validation body). Therefore a route-level `reachable` result represents successful provider transport, not scientific/review admission. These are deliberately separate states; this review found no basis to claim that route-level validation is missing or that reachability means a result was accepted.

The OpenAI API-key route parses output as JSON object, while the SIWC runtime enforces completed provider envelope first; successful response still passes through client grounding (`src/server/ai-provider-transport.ts:1144-1175`; `src/server/siwc/siwc-runtime.ts:833-850`). No exploit or bad persisted result was reproduced.

**Disposition:** Preserve the transport-versus-review distinction. A possible improvement is more explicit status copy and telemetry labels for “provider response received”, “schema/grounding admitted”, and “human review pending”, if a current user walkthrough shows these states are conflated. No validator redesign is recommended from this evidence.
**Acceptance if pursued:** Synthetic invalid and valid responses should continue to show transport outcome separately from schema/grounding outcome; invalid outputs must not enter the review queue, while route reachability should not be redefined as review acceptance.

### TF2-CODEX-A05-I-003 — Exact consent and payload inspection are implemented; verify mode identity clarity

**Class:** Preserve and improve UX clarity; no defect established
**Severity:** Low (clarity), high potential privacy consequence if users misunderstand egress
**Confidence:** High
**Evidence class:** Current source and contract.

Consent context includes source kind, plan and serialized packet digests, ordered target IDs, requested fields/objective/deep review/instructions, provider/model/mode/account, credential/session epochs, source fingerprint, and library generation/revision (`src/application/ai-review-consent.ts:19-37,84-111`). Validation fails closed if the active plan, digests, ordered IDs or held consent key differ (`:114-183`). API transport independently verifies caller authorization, bounded request size and packet digest (`src/server/ai-provider-transport.ts:288-317,347-370,531-650`).

The product already provides a meaningful disclosure. Discover consent previews provider, candidate/packet counts, total payload size and Lexicon-context status, explicitly excludes full source text, and exposes an exact packet inspector (`src/features/extraction/AiReviewPanel.tsx:995-1000,2730-2819,3017-3025`). Saved Lexicon consent identifies minimized concept summaries, packet count/size, provider capability label, states that raw manuscripts are not sent, and provides exact outbound payload inspection (`src/features/library/SavedLexiconAiReviewPanel.tsx:1543-1581`). Thus a missing-preview defect is not supported.

**Conditional opportunity:** Review the visible consent text in a real user walkthrough to determine whether the selected model, connection mode (for example ChatGPT plan vs API key), account identity and billing/allowance label are sufficiently legible alongside the existing provider and payload details. Only if users cannot distinguish these modes should the UI add a compact identity line. The consent key already binds provider/model/mode/account and credential epoch (`src/application/ai-review-consent.ts:19-37,84-111`); Discover populates those values (`src/features/extraction/AiReviewPanel.tsx:898-932`) and Saved Lexicon has corresponding binding (`src/features/library/SavedLexiconAiReviewPanel.tsx:657-702`).
**Acceptance if evidence supports change:** A user should correctly identify provider, model, mode/account and applicable billing label from the current confirmation, and any identity change must continue to invalidate consent. Preserve the existing payload preview and exact inspector.

### TF2-CODEX-A05-I-004 — Packet progress and guarded recovery already exist; assess reload continuity only

**Class:** Improvement
**Severity:** Medium
**Confidence:** Medium; source has plan and packet states, but full UX traces were not reviewed in this lane.
**Evidence class:** Current source (partial inspection).

The multi-packet planner yields ordered packet records with index, total, byte length, group count, status and content digest (`src/application/discover-ai-review.ts:1061-1071`). The Discover UI exposes coverage counts, packet status, continue-remaining, failed-only retry, unknown-packet hold, and explicit re-consent warning for retrying unknown dispatched packets (`src/features/extraction/AiReviewPanel.tsx:1002-1048,1164-1187,2853-2967,2990-3009`). These are implemented controls; the P0 historical Packet 1 timeout does not show that packet recovery UX is missing.

**Disposition:** Do not propose packet progress/recovery as absent. The ledger is held in component state (`src/features/extraction/AiReviewPanel.tsx:236-240,549,1002-1005`), so reload durability is a separate question. This appears consistent with the local-first, session-scoped posture, but the intended retention contract should be confirmed before treating loss on reload as a defect or proposing persistence. Saved Lexicon may have a different lifecycle and should be evaluated independently.

**Conditional opportunity:** If user evidence shows that losing an in-progress ledger on reload creates costly repeated work, decide explicitly among RAM-only, recoverable local metadata, or durable local ledger. Any retention requires privacy/data-minimization review; do not persist prompts or source payloads by default. Existing failed-only, continuation and unknown re-consent semantics must remain unchanged.
**Acceptance if retention is authorized:** Synthetic reload/reopen scenarios should accurately restore only the selected retention class, mark in-flight dispatched packets uncertain, never auto-resend them, preserve exact consent invalidation, and avoid storing raw outbound content unless separately authorized.

### TF2-CODEX-A05-I-005 — Preserve index coverage UI; evaluate retrieval quality and metadata clarity

**Class:** Improvement / preserve strengths
**Severity:** Medium
**Confidence:** High for reviewed control points; no semantic-quality validation.
**Evidence class:** Current source plus synthetic test intent.

The Gemini embedding endpoint is intentionally disabled by policy and returns a clear offline alternative (`src/app/api/embeddings/gemini/route.ts:36-71`). Local EmbeddingGemma runtime and index coordinator use explicit local embedding paths. The coordinator tracks collection/item state, reconciles canonical inventory, aborts stale jobs, checks source/backend changes, and discards batches after concurrent clear or canonical drift (`src/features/semantic-index/semantic-index-coordinator.ts:1375-1388,1500-1592,1635-1672,1738-1843`). Hybrid retrieval partitions by exact scope/task profile and rejects mismatched vector inserts without silent clearing (`src/application/hybrid-retrieval.ts:111-124,246-260`). Synthetic tests cover corruption quarantine, reconciliation, cancellation and mid-job clear (`tests/unit/fc06-incremental-semantic-index.test.ts:966-1000,1088-1204`).

The settings panel already shows index status, last reconciliation, per-collection eligible/indexed coverage, pending/running/skipped/failed/cancelled counts, skipped reasons, Discover-session coverage, persistence toggle and runtime backend (`src/features/settings/SemanticIndexSettingsPanel.tsx:65-141,190-205,254-256`; `src/features/settings/settings-index-presentation.ts:3-24`). A missing freshness/coverage panel is therefore not supported. What remains unestablished is retrieval relevance for bilingual scientific terminology, clinical validity, model quality and production-scale performance. Semantic index state is derived from canonical records, not a trusted scientific source; a successful embedding operation is not evidence of a correct synonym or terminology match.

**Opportunity:** Prioritize a rights-cleared or synthetic EN/TR retrieval benchmark with expert judgments, explicit query intent classes, morphology/inflection cases, near-synonyms vs true synonyms, and lexical-only versus hybrid comparisons. A smaller metadata clarification may be warranted only if users cannot tell backend/model/task profile from the existing runtime backend label and embedding model disclosure elsewhere (`SemanticIndexSettingsPanel.tsx:254-256`).
**Acceptance proposal:** Separately evaluate retrieval quality with held-out judgments and report recall/ranking/abstention by language and query class. For any metadata change, confirm the runtime/backend/model distinction without implying semantic validity. Existing coverage presentation should be preserved.

### TF2-CODEX-A05-R-001 — Local ChatGPT auth has deliberately narrow session and deployment boundaries

**Class:** Preserve; operational caveat only
**Severity:** High consequence if boundary is weakened
**Confidence:** High on source shape; no OAuth flow executed.
**Evidence class:** Current source/test intent plus handoff.

The auth status/start routes describe registration eligibility and local loopback runtime separately from account plan access (`src/app/api/ai-auth/chatgpt/status/route.ts:24-85`; `start/route.ts:25-74`). Status exposes account reference, expiry/freshness, selected/discovered models and credential epoch, but not token values. A synthetic E2E checks no browser token input, no access/refresh token exposure, and loopback callback handling (`tests/e2e/tf-ai-01-provider-connectivity.spec.ts:1-35`). `AiSessionState` stores caller authorization separately from ChatGPT plan session facts (`src/features/ai-session/ai-session-store.ts:8-20,43-55,58-100`).

The handoff says OAuth is local-only, credentials remain server RAM, registration metadata has a separate minimal persistence boundary, and eligibility remains opt-in until confirmed (`P0-PARTIAL-HANDOFF-2026-12-08.md:12,15,19`). These are intentional constraints, not missing hosted support defects. The E2E describes assertions but was not run here; it cannot prove real account entitlement or upstream OAuth readiness.

**Conditional deployment caveat:** The separate external-provider caller bearer is held in React session state and added to request headers (`src/features/ai-session/ai-session-store.ts:8-20,58-100`; `src/features/ai-session/AiSessionProvider.tsx:110-116`). This means a page reload clears that caller token, but a token present in a hosted browser runtime is still available to that browser context. Transport rate/concurrency limits and last-success status use process-local in-memory maps (`src/server/ai-provider-transport.ts:39,174-245`), so horizontally scaled or restarted deployments would not share quotas. This is not evidence of abuse or a proven security defect; it is a deployment assumption to review if the product is exposed to untrusted users or multiple server instances. For those contexts, use short-lived scoped caller credentials and shared rate accounting, or keep provider endpoints disabled absent that need.

**Preserve:** Never fallback silently from plan usage to billed API key; never route personal OAuth through hosted Studio; preserve account/credential epoch binding and exact consent.
**Acceptance for future authorized live qualification:** Synthetic tests for refresh race, disconnect/forget during callback and inference, session restart, expired credential, account switch and stale consent; then a separately approved local account test with no real scientific text, minimal evidence, and explicit usage/allowance verification. No such verification occurred in this lane.

## Cross-cutting recommendations (proposal only)

| Priority | Proposal | Value | Effort / risk | Evidence that would change priority |
|---|---|---|---|---|
| 1 | Diagnose live Discover lifecycle with stage telemetry and synthetic fault injection before further timeout/cap changes | Separates browser, route, auth, provider and terminal-response failures; prevents blind retries | Medium; telemetry must exclude prompts, credentials and identifying text | Repeated controlled traces show a single stable bottleneck or current failure no longer reproduces |
| 2 | Decide whether in-progress review ledger remains RAM-only or needs recoverable local metadata | Could reduce repeated work after reload if users report this pain | Medium; retention adds privacy, stale-state and recovery obligations | User evidence confirms reload loss is costly and Owner approves retention class |
| 3 | Provider capability descriptor across mode/model/status/cost/limits | Reduces drift and clarifies “available” vs “authorized” | Medium; avoid creating premature abstraction | Mode-specific model lists prove stable and current UI sufficiently distinguishes them |
| 4 | Clarify transport-complete vs review-admitted statuses only if user evidence shows confusion | Prevents “reachable” from being read as scientifically accepted | Low; status language should stay provider-neutral | Walkthrough confirms existing state wording is already understood |
| 5 | Bilingual retrieval benchmark; preserve existing index coverage UI | Establishes quality limits without adding unsupported semantic claims | Medium; benchmark requires rights-cleared or synthetic judgments | Existing UI already exposes coverage; prioritize if retrieval errors affect real workflows |

## Verification and non-claims

The source supports that this revision has provider egress authorization gates, allowlisted model IDs, bounded request/response handling, server-side credentials, consent-plan binding, stale connection guards, terminal completion checks in SIWC, local semantic-index cancellation/reconciliation, and an intentionally disabled remote Gemini embedding route. It does **not** establish current vendor support, reachable endpoints, real billing/allowance behavior, live model quality, reliable completion at scale, retrieval relevance, or the effectiveness of UI consent in user practice.

No code, tests, configs, generated artifacts, credentials, private data, or external services were changed or used by this lane. The report is a source-focused A05 contribution for incorporation into the broader research synthesis; it is not an implementation request or approval.
