# TF-CS-01-R2 — Final consolidated engineering review and W4 disposition

**Date:** 2026-12-10 (Europe/Istanbul)  
**Decision:** TF-CS-01-R2-CLOSE — retain W1–W3; close the conditional W4 evaluation with HOLD / NEEDS EVIDENCE; no runtime implementation dispatch.  
**Exact qualified product:** `48fb539ef0794e21f2721571f52dc2f10bd620b7`, tree `65e330e983c4dd5cad92a2d72e60c8d70133bab3`. Main at review `77c9bf05e13d29c3ffdc375a7fbe477ecc15bd1f` is the qualified product plus a documentation-only qualification addendum. This decision closes the scoped structural-refactoring campaign, not the product roadmap or release/scientific/live qualification.

## 1. Decision context and source of authority

Read the [original independent research](CS-INDEPENDENT-REFACTORING-RESEARCH-REPORT.md), [reconciled synthesis](CS-REFACTORING-RESEARCH-SYNTHESIS.md), [W1 dispatch](CS-W1-RECONCILED-IMPLEMENTATION-DISPATCH.md), [W1 report](CS-W1-RECONCILED-IMPLEMENTATION-REPORT.md), [W2 dispatch](CS-W2-RECONCILED-IMPLEMENTATION-DISPATCH.md), [W2 report](CS-W2-RECONCILED-IMPLEMENTATION-REPORT.md), [W3 dispatch](CS-W3-RECONCILED-IMPLEMENTATION-DISPATCH.md), [W3 report](CS-W3-RECONCILED-IMPLEMENTATION-REPORT.md) and [engineering decision workflow](../../decisions/ENGINEERING-DECISION-WORKFLOW.md). Original source observations and failed native evidence remain preserved. Later reconciled dispatches supersede broader original recommendations.

The Owner delegated engineering decisions and requested consolidated delivery, not a mandatory edit to every research candidate. W4 was expressly conditional and not automatically authorized. We choose to stop structural implementation on the evidence below instead of fragmenting runtime authority for a numerical score. No extra Studio execution or manual sync is required for this disposition.

## 2. Cumulative implementation and native evidence

| Checkpoint | Exact product SHA | Native qualification | Unit files / cases | E2E cases |
|---|---|---|---:|---:|
| Post-CS-A1a baseline | c4596377257f7ee20bae2d302445a5619e1f941b | [#138](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48356451719) SUCCESS | 138 / 736 | 123 |
| W1 | d2e1f99760fc62092c521f52e3b6530bd4f90bd6 | [#146 attempt 2](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48410632383/attempts/2) SUCCESS | 139 / 741 | 123 |
| W2 incl. W1-E1 | 14ea2082e805ad56c147c639572c92cb6e4e690a | [#150](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48432817833) SUCCESS | 140 / 752 | 123 |
| W3 | 48fb539ef0794e21f2721571f52dc2f10bd620b7 | [#154](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48548429280) SUCCESS | 140 / 752 | 127 |

Final exact-source #154 passed canonical lock/npm ci, all 4 dependency gates, TypeScript, all 752 unit cases, production build, 2 production browser performance cases (9.0 seconds), 127 locked Chromium cases (9.6 minutes), 5 real IDB/Web Locks closure cases, 4 additive W3 cases, audit 0 and final tracked-source/lock integrity. [Artifact 16408128708](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48548429280/artifacts/16408128708), SHA-256 `6d5757ea0ef2882ebc88e5811b3999067f993f9ca55520933ebb08d23569293a`, 25,147,176 bytes, expires 2026-12-24 12:54:17 UTC; previously verified upload metadata/log, not independently downloaded or hashed. W1 attempt 1 failed one unchanged Lexicon PD substring test; same-source rerun and W2/W3 pass retained. Do not claim the root cause is fixed.

Cumulative Git comparison from c4596377 to pre-close main confirms 80 changed production paths: 19 modified originals, 61 additive internal modules/views. Three additive test paths (two unit files, one E2E spec), +16 unit and +4 E2E cases relative to the qualified baseline. No W4 candidate source path changed. The per-wave verified physical family ledger is the basis for size accounting below, not incomplete aggregated compare line statistics or CodeScene analyzed LoC.

| Wave | Original candidates | Modified originals | New production modules | Before physical family | After parent/facade | After complete family | Family delta |
|---|---:|---:|---:|---:|---:|---:|---:|
| W1 | 5 | 5 | 14 | 13850 | 7035 | 14450 | +600 |
| W2 | 6 | 6 | 26 | 7897 | 2002 | 9123 | +1226 |
| W3 | 9 | 8 | 21 | 18660 | 15875 | 19900 | +1240 |
| Total | 20 | 19 | 61 | 40407 | 24912 | 43473 | +3066 |

LibraryWorkspace is the unchanged ninth W3 parent included in the physical ledger. Parent/facade lines decreased 15,495 (38.35%); complete family physical size increased 3,066 (7.59%). Do not present facade shrinkage as deleted product complexity or a 38% total code reduction. W1 independently confirmed expression specification and ID-list validation reuse; W2/W3 are mainly decomposition/relocation with explicit ownership boundaries. No broad verified code deduplication claim. Preserve qualified API, scientific and transaction authority. W3 HOLDs and M01–M06 remain intact.

## 3. CodeScene cumulative comparison and its limits

Full observations are in wave reports. Baseline [8815675](https://codescene.io/projects/88667/jobs/8815675/results) → [8818635](https://codescene.io/projects/88667/jobs/8818635/results) → [8819605](https://codescene.io/projects/88667/jobs/8819605/results) → [8829611](https://codescene.io/projects/88667/jobs/8829611/results).

| Metric | Pre-W1 | W1 | W2 | W3 |
|---|---:|---:|---:|---:|
| Rounded system average | 6.2 | 6.4 | 6.5 | 6.7 |
| Hotspot health | 6.9 | 6.9 | 6.9 | 6.5 |
| Red share (%) | 22.9 | 20.3 | 16.7 | 12.5 |
| Green share (%) | 20.4 | 20.4 | 20.9 | 21.7 |
| Recommended targets | 18 | 18 | 6 | 6 |
| Impacted files | 52 | 52 | 49 | 49 |
| Analyzed files | 480 | 495 | 522 | 544 |
| Analyzed LoC | 183378 | 184996 | 187937 | 189289 |
| Hotspot development effort (%) | 10.3 | 10.2 | 10.0 | 11.7 |

Latest precise system map 6.71. Red-share change -10.4 percentage points, -45.41% relative; target-count change -12, -66.67%; analyzed LoC +3.22%. Positive aggregate observations, not proof of exact per-file improvement, cost savings or causal effect. Latest hotspot cohort expanded to eight with PhrasebankWorkspace and EnrichmentWorkspace added; matched six previous exact file scores unchanged. ExtractionWorkspace still 4.232990468166825, analyzed LoC 2472→2379 in W3. Avoid more controlled-view fragmentation to chase that score. Hotspot effort increase merits future targeted investigation rather than assuming lower aggregate proves a regression. No exact matched module-family scores, latest analyzed source SHA, full analyzer-configuration equivalence or target identities from these tabs. Components not configured, PR integration pending first analysis. No config or toolchain modifications in this campaign. CodeScene indicators inform engineering judgment, not a release or scientific gate.

## 4. W4 current-source admission review — RF-007, RF-009, RF-012

Pinned all eight candidates at pre-close main, examined their actual source and focused existing test declarations. No W4 candidate has been modified since the pre-W1 qualified product. Historical X-Ray scores from the old cohort are prioritization evidence only. Latest tabs do not establish a specific runtime defect or measurable opportunity in these files. Native passing tests are useful regression evidence, not representative Mac/WebGPU benchmarks or live-provider evidence.

| ID | Exact current path | Physical lines | Blob | Decision |
|---|---|---:|---|---|
| F06 | src/application/hybrid-retrieval.ts | 1545 | dd22a9e7c60582b97335580998f105a235937efe | HOLD — no demonstrated retrieval bottleneck or identical redundant phase |
| F07 | src/application/phrasebank-discovery.ts | 1188 | c90c8085bcc888d53ec43e52c1ca0798277f7be2 | HOLD — distinct durable identity, filtered-variant eligibility and advisory boundary |
| F29 | src/features/local-model/local-model-installer.ts | 1451 | 8fedb6e4f9e9b0576f737d6eccd093fb37f1e669 | HOLD — trust/install/generation/cancel lifecycle |
| F30 | src/features/local-model/transformers-embeddinggemma2.ts | 1752 | c34da12c51938fa23fdad85c0b01082c2ff5dfb2 | HOLD — existing pure helpers and runtime lifetime guards |
| F32 | src/features/semantic-index/semantic-index-coordinator.ts | 2187 | 95a1549fbb1926aa84aa602a7256dbb86ab3db34 | HOLD — index admission, opt-in durability and invalidation/queue authority |
| F36 | src/server/siwc/siwc-runtime.ts | 1135 | 31449f4328dd36df42b2413db0d7a352406ccf78 | NEEDS EVIDENCE / HOLD implementation — protocol differences |
| F15 | src/features/enrichment/enrichment-controller.ts | 1016 | 72916e22706031de9cc9f7d3de741133cd01e42d | HOLD — existing shared backup/authorization mechanism |
| F17 | src/features/exchange/data-operations-controller.ts | 1537 | c3a6856cc68fe254f9b0c6497d8ada88d39718ad | HOLD — existing shared mechanism, distinct lifecycle |

Note F17's actual filename is data-operations-controller.ts, not the shorthand data-ops-controller.ts used in some older notes. Total eight candidate physical lines = 11,811. These are not new changes or a new implementation allowlist.

### 4.1 Retrieval and Phrasebank — preserve distinct eligibility (F06/F07)

F06 retrieveHybridMatches starts around 1101. Existing independent phases: query validation; eligible identity deduplication preserving true homonyms 1147–1161; compatible document scope; exact/lexical ranking across full eligible scope 1235–1347; fresh compatible dense rank and omissions 1348–1447; deterministic RRF and independent exact priority 1448 onward. F07 evaluatePhrasebankDurableDenseEligibility 540–624 excludes pending proposal/session-only/revision mismatch and mismatched durable space. retrievePhrasebankContextualMatches 648–915 additionally omits filtered-variant narrowed projections and stale durable vector records (~748–819) **before calling the existing shared retrieveHybridMatches (~821)**. These are not duplicate policies. Existing leaf functions evaluateExactMatchTier, computeDeterministicLexicalSimilarity, buildStructuredEmbeddingInputsFromCandidates and candidate builders already supply meaningful separation.

Existing tests: tests/unit/fc06-semantic-contract-and-retrieval.test.ts verifies strict space identity/task pairs, full-scope candidates, protected exact forms, RRF k=60/ties/partial coverage and no network; tests/unit/phrasebank-discovery.test.ts verifies exact EN/TR Unicode search vs folded advisory, filters/sort and bounded n-gram original spans; tests/unit/fc08b-phrasebank-studio-workflows.test.ts and existing mounted semantic interaction tests preserve contextual behavior. No independent current benchmark demonstrates a need to change rank computation, source filters or cache reuse. **Re-entry:** reproducible workload with candidate cardinality, lexical/dense admission and memory/latency profile; independent expected exact result/coverage/rank arrays for current protected/homonym/filtered variants; no scientific policy change. Do not bypass eligibility to improve speed or merge canonical and Phrasebank identity.

### 4.2 Install and inference — retain lifetime boundaries (F29/F30)

F29 initializeCheck (~641) validates manifest, increments sourceGeneration and checks freshness after local host/cache operations. installOrRepair (~738) is explicit user action with generation/abort and model-specific lock; installOrRepairManagedDisk (~1125) and downloadSingleEntry (~1157) have separate trust and resource semantics. Local directory, managed disk and browser cache are not interchangeable. F30 already exposes pure prompt mapping/formatting, token-safe batch partition, validated vector extraction, scoped paths/custom cache, and fail-closed offline env fetch. ensureLoaded (~1063) admits verified installed source and exact kind/generation, uses runtime epoch and abort checks before/after awaited load; embedTextBatch (~1458) captures expected epoch/source/backend and rejects stale outputs. Tensor disposal and noninterruptible inference lifetime are correctness, not duplication.

Existing tests: tests/unit/fc04-local-model-directory.test.ts covers loopback authority, blocked hosted filesystem, directory/traversal/symlink/file-swap checks, managed installation/cancel and stale reads; tests/unit/fc05-local-embedding-inference.test.ts covers pinned Transformers, same-origin ORT, exact task prompts, token limits/vector validation, offline asset resolution, source changes, delayed disposal and unsupported backends. These are synthetic/mocked as applicable; no fresh supported-device installation, WebGPU/WASM comparison or real model timing performed here. **Re-entry:** target supported-device trace with manifest/source/backend/revision, phase timing, memory/disposal and reproducible issue; preserve exact admitted assets, zero hidden download/egress and no paid fallback. Do not extract a general cache manager or centralize cancellation across differing owners.

### 4.3 Semantic index — no new durability abstraction (F32)

Current reconcileWithCanonical (~877) and runDurableIndexJob (~1370), not invented earlier method names. initialize/explicit setPersistenceEnabled (~511/551) enforce opt-in; resolveTargetSpace (~831) admits only unambiguous compatible space; reconcile uses authoritative canonical inventory, RAM records when persistence disabled, verified durable records when enabled, freshness and per-collection identity. Job budget (~1455), after-await stale epoch/source/canonical check (~1539), separate Discover session abort/controller and cross-tab invalidation maintain isolation. A generic queue/store wrapper would have to preserve all authority and disposal ordering; no evidenced benefit now.

Existing tests/unit/fc06-incremental-semantic-index.test.ts covers canonical serialization/digest, 320-item synthetic stress and full inventory, incremental changed-only inference and reload reuse, binary vector size/corrupt/quota handling, reset/restore/merge/archive/generation invalidation and RAM-only Discover/ephemeral query. Current production-performance.spec.ts observes bounded repeated synthetic extraction and explicitly has no latency threshold; its two native passes are not proof of real index speed or memory limits. **Re-entry:** repeatable incremental/reload/cancel/restore issue or measured unnecessary inference with exact inventory, generation and byte accounting. No new persistent raw source/query or schema.

### 4.4 SIWC transport — actual non-equivalent branches (F36)

invokeSiwcJson starts ~610. Explicit SSE reads MAX_SSE_RESPONSE_BYTES, calls parseSiwcSseText (~759), then checks current operation (~760). Explicit JSON reads MAX_JSON_RESPONSE_BYTES (~789), checks stale operation, validates envelope, and absent status OR incomplete status maps to RESPONSE_INCOMPLETE (~833–837). Missing content-type reads SSE bound (~866), checks stale first (~868), distinguishes SSE vs JSON, separately enforces JSON byte bound (~900), and only explicit incomplete status maps to RESPONSE_INCOMPLETE (~942–946); missing status may instead map to provider safe code or STREAM_NOT_COMPLETED. Unsupported content type SIWC_STREAM_REQUIRED. Existing domain helper extractJsonEnvelopeOutputText already shared where appropriate. A unified parser that collapses these distinctions would change current observable errors/order without approved protocol semantics.

Existing tests/unit/siwc-runtime.test.ts includes endpoint/account/store=false, terminal completion, scope/model rejection before network, consent identity after refresh, separate grant refresh, disconnect/account switch, stale refresh/callback, incomplete/usage-limit no retry, explicit/headerless nonterminal envelope rejection and strict fenced JSON. These tests do not establish all branch byte/stale/error precedence equivalence or live account entitlement. **Re-entry:** synthetic table-driven exact expected explicit/headerless JSON/SSE status/error/body-size/stale ordering before any extraction; if protocol behavior needs correction, independently reproduce and approve separately. No token scraping, endpoint changes, auth changes, unsupported consumer entitlement claims, automatic resend of unknown outcomes or secret persistence. No live provider test performed here.

### 4.5 Canonical backup and apply controllers — preserve existing reuse (F15/F17)

F15 imports createValidatedPreCommitBackupOffer and verifyPreCommitCommitAuthorization at 39–40 and uses them at ~735/~872; F17 imports same at 32–33 and uses at ~1076/~1242. The previously proposed common backup preparation is already shared. The enclosing controller operations have distinct staging/import/enrichment contexts, explicit human decisions, backup offers, exact authorized proposal identity and locked rechecks. No new wrapper justified. **Re-entry:** independently reproduced remaining defect or genuinely identical residual duplication with complete backup/digest/generation/revision/CAS and partial-batch/recovery parity. Existing real IDB/Web Locks tests and exact canonical approval constraints stay untouched.

## 5. Six-cycle W4 and closure reconciliation

| Cycle | Final decision |
|---|---|
| 1 — Intent | Structural maintainability campaign is not a requirement to edit all 37 historical candidates. W1–W3 completed; W4 was conditional. |
| 2 — Architecture | Retain current runtime/trust/transport/store authority. W1/W2 canonical and scientific boundaries and W3 controlled parent ownership preserved. |
| 3 — Evidence & reuse | Correct current paths and symbols, confirm existing shared retrieval, pure inference helpers and backup APIs. Existing tests and exact native qualification support preservation, not universal runtime equivalence. |
| 4 — Failure/integrity | No demonstrated runtime defect or measured benefit; known distinct SIWC branches and model/index epoch/eligibility make broad extraction unjustified. W1-N1 and W3-E1 remain disclosed. |
| 5 — Efficiency | No W4 product dispatch, no new Studio sync or extra CodeScene run. One docs-only closing commit. Future evidence work tied to a concrete problem, not forced numerical target. |
| 6 — Challenge/reconcile | System health improved, but hotspot score fell and total physical family increased. Keep useful bounded seams; do not conceal residual complexity or confuse a score with scientific integrity/release readiness. |

Alternatives: (a) split eight large files to improve apparent facade size, rejected for absent runtime evidence; (b) run a new general research wave, rejected because prior detailed research/synthesis and current source provide adequate admission decision, not a specific measurement plan; (c) evidence-triggered HOLD and preserve exact qualified product, selected. This is a final disposition of W4 for this campaign, not an assertion of runtime perfection. Reopen individual items only when their stated re-entry criteria are satisfied and a separately bounded implementation contract is authorized. No fresh W4 implementation plan needed.

## 6. Open evidence, technical debt and subsequent roadmap

| Item | Status / trigger |
|---|---|
| W1-E1 | ACCEPTED through independent source-derived expected-object payload/digest oracle in W2; no claimed historical execution. |
| W1-N1 | OPEN diagnostic debt, unchanged Lexicon PD substring test failed once then passed exact-source rerun, W2 and W3; preserve trace and diagnose if recurrence. Do not weaken tests. |
| W3-E1 | OPEN targeted test-evidence precision: new cases passed but not all named assertions independently measure exact run ID, request count, selection, pre-save isolation or completed advisory/receipt visibility. Pin missing assertions before dependent behavior changes. No extra structural wave solely for this gap; not a universal parity claim. |
| W4 F06/F07/F29/F30/F32/F36/F15/F17 | HOLD / NEEDS EVIDENCE; section 4 re-entry criteria. |
| Hotspot orchestration | Future narrowly scoped study only with specific maintenance/failure evidence; retain AiReviewPanel, ExtractionWorkspace reset differences, LibraryWorkspace conditional mounts, F35 and existing HOLDs; no generic lifecycle or stateful consent hook. |
| Independent equivalence / analyzer evidence | W2 whole-repo import graph not independently completed, W3 direct source screening not transitive AST proof, exact per-family CodeScene values and latest job SHA absent. Keep claims bounded. |
| Real-world product qualification | Separate from refactoring: real-data rights/privacy (G4), clinical/scientific accuracy (G5), release/Owner acceptance (G6), live-provider capability, DOCX/PDF and R4 remain outstanding as previously specified. |

Recommended next product decision: return to the existing qualification and product roadmap rather than another generic refactoring cycle. Prioritize reproducible user-facing AI/provider connectivity and supported-device local inference readiness under the existing consent, identity and entitlement boundaries; select concrete evidence before any changes. Real user data and live paid/provider actions require separate authorization. Do not assume that the Owner's runtime credentials, allowance, real-data consent or release approval were granted by this engineering decision.

## 7. Final gate ledger

- W1, W2, W3 exact-source publication and native engineering qualification: COMPLETE.
- W1-E1: ACCEPTED; W1-N1 and W3-E1 retained as explicit residual evidence debt.
- W1–W3 comparative CodeScene observations: RECORDED with measurement limits.
- W4 conditional assessment: COMPLETE — NO PRODUCTION IMPLEMENTATION AUTHORIZED.
- TF-CS-01-R2 structural-refactoring campaign: CLOSED at the qualified W3 product, with stated limitations; no further compulsory owner action.
- Scientific and release: G1 zero unconsented egress and DOCX/PDF unqualified; G4 real-data NOT READY; G5 scientific NOT ESTABLISHED; G6 release NOT APPROVED; live-provider/R4/Owner acceptance remain separate. Preserve canonical v2, exact notation and source spans, human propose→approve→apply with digest/generation/revision/CAS/backup/audit, <=250 actual operations per atomic batch, no hidden write/replay/merge, separate staging/Inbox/Phrasebank/temp/derived state, RAM default and explicit retention. Keep dependencies, lockfile, CI and schema frozen.

Prepared by the Architect using Brainstorming, Verification Before Completion, the existing reconciled research and Six-Cycle self-review under Owner delegation. Current review used six opened CodeScene tabs, targeted source inspection of all eight W4 candidates, existing focused test declarations and cumulative Git diff; no fresh runtime execution, live provider/model access, full independent AST proof, independent agent review, new CodeScene job, product/test changes or configuration changes. The previously verified exact native product remains the evidence anchor. This document and the W3 report addendum are documentation-only and do not claim their own subsequent CI has already passed.
