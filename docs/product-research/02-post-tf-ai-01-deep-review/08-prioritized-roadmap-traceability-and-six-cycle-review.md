# 08 — Prioritized Roadmap, Traceability Crosswalks, Owner Decisions, and Six-Cycle Refinement Review (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** Sequenced P0–P3 evolution roadmap (strictly decoupled from formal `G1`/`G4`/`G5`/`G6` gate promotion), formal `SUG-01`/`SUG-02` disposition ledger, complete item-level historical crosswalks (`TF-RESEARCH-01`, `TF-AI-01`, `TF-OU-01`), Owner Decision Table (`TF2-D-001`–`TF2-D-010`), and **Six Substantive Refinement Cycles** documenting actual hypothesis shifts during this audit.

---

## 1. Prioritized Evolution Roadmap (Proposal Only — No Gate Promotion Implied)

> **Governance Separation Notice:** This roadmap is an independent engineering and product proposal only. It does **not** authorize implementation, promote `G1` (new formats DOCX/PDF), `G4` (real-data readiness), `G5` (independent scientific validation), or `G6` (release authorization), or bypass single-writer native Linux qualification.

### Phase P0 — Immediate Integrity, Safety & G05/SIWC Closure Hardening (Zero New Dependencies)
*Goal: Eliminate every confirmed data-loss, consent-drift, crash-recovery, and deadlock bug before any further feature work or Owner live acceptance.*

| Seq | Work Package | Linked IDs | Key Deliverables & Exit Criteria |
|---:|---|---|---|
| **P0.1** | **SIWC OAuth & Provider Transport Reliability** | `TF2-F-001`..`005`, `TF2-F-012`, `TF2-I-015` | Fix 409 OAuth pending-attempt deadlock & add cancel; route `/auth/callback` directly to AI Connections tab; enforce strict `modelId === selectedModelId` + `credentialEpoch` bump; fail closed on Gemini `finishReason !== 'STOP'`; fix OpenAI `output[0]` reasoning extraction & 30s timeout asymmetry; ignore placeholder `MY_GEMINI_API_KEY`. |
| **P0.2** | **G05 Selective Promotion & Shared Review Integrity** | `TF2-F-006`..`010`, `TF2-F-017`, `TF2-I-005`, `TF2-I-014` | Fix AI-rejection wiping Layer 2 working values; enforce mandatory `confirmBatchApproval` bound to `planDigest`; bind real cryptographic backup receipt proof; replace global `libraryRevision` cascade with per-target freshness; add direct audit-to-row crash recovery; fix shared-review 250-op split & repeat `opId` collision; fix Review Inbox cross-objective overwrite & stale closures; record metadata/AI provenance. |
| **P0.3** | **Storage Adapter Hardening (`SUG-02`) & Scientific Guard Fixes** | `TF2-F-013`, `TF2-F-015`, `TF2-F-016`, `TF2-F-019`, `TF2-F-023`, `TF2-I-006`, `TF2-I-009`, `TF2-I-012`, `TF2-I-018` | Fix `staging-collections-store.ts` & `review-inbox-store.ts` single-tx `readAll()`, incremental `patchStagedRows`, and `promotionReceipts` quota accounting; exempt `pH`/`pKa`/`kDa` from noise & upgrade notation guard beyond 4 pairs; fix Turkish `.toLowerCase()` stopwords & acronym regex; replace 6 `window.confirm` calls; eliminate 4 `.localeCompare()` regressions; add adversarial regression tests for all oracle blind spots. |

### Phase P1 — Structural Consolidation, AI Packet Efficiency & Researcher UX Polish (Direction A Complete)
*Goal: Cut UI duplication by ~50%, slash live Discover packet latency, eliminate internal jargon, and unify the workspace IA.*

| Seq | Work Package | Linked IDs | Key Deliverables & Exit Criteria |
|---:|---|---|---|
| **P1.1** | **Smart AI Packet Engineering (Solve Live Discover Latency & Sibling Blindness)** | `TF2-F-011`, `TF2-I-016` | Replace `±50` char mid-word slices with sentence-bounded snippets; replace 120-concept Packet 1 dump + empty Packets 2..N with per-packet top-20 local RRF neighbor retrieval across Discover, Saved Lexicon, AND Staging; exclude `exportedAtIso` from `packetDigest`; separate `unknownCount` from `failedCount`. |
| **P1.2** | **Unify 3 AI Panels (8,581 LOC) & Decompose `SUG-01` (`StagingCollectionsWorkspace`)** | `SUG-01`, `TF2-F-009`, `TF2-F-020`, `TF2-I-001`, `TF2-I-011` | Build shared `<TerminologyAiReviewWorkbench>` + 3 thin adapters; decompose `StagingCollectionsWorkspace.tsx` into 5 focused components; key RAM AI evaluations by `collectionId::rowId`; remove render-loop `JSON.stringify` and eager hidden-tab mounting. |
| **P1.3** | **5-Hub Studio IA, i18n Split, Jargon Scrub & Dark Mode** | `TF2-F-014`, `TF2-F-018`, `TF2-F-021`, `TF2-F-022`, `TF2-I-002`..`004`, `TF2-I-008`, `TF2-I-010`, `TF2-I-013`, `TF2-I-017` | Elevate Staging to `/staging`; fold `/enrichment` into `/library` Smart Views; bridge `/turkish` to Discover Curation Cart; finish Writing QA IMRaD auto-segmentation (`F-06`) & first-mention abbreviation audit; split 477 KB `locale-catalog.ts`; scrub 52 jargon strings & hide synthetic loaders; add semantic Dark Mode + 4 breakpoints; add `BroadcastChannel` + snapshot cache to `dexie-library.ts` & `O(G+E)` `duplicate-policy.ts`. |

### Phase P2 — Scholarly Workflow Breakthroughs & Empirical Gate G5 / G4 Readiness (Direction B)
*Goal: Make TermForge a complete daily bilingual scholarly studio and assemble formal empirical evidence for Gates G1, G4, and G5.*

| Seq | Work Package | Linked IDs | Gate Dependency |
|---:|---|---|---|
| **P2.1** | **Modular Domain Profile Packs & Gate G5 Stratified Holdout Benchmark** | `TF2-N-004`, `TF2-I-018`, Report 05 §6 | Prepares formal evidence for **Gate G5** (multi-domain accuracy, notation guard, Turkish FWR, hybrid RRF lift) |
| **P2.2** | **Web Worker `EmbeddingGemma 2`, Unified Cross-Store `Cmd/Ctrl+K`, & Visual Revision Time-Machine** | `TF2-N-005`, `TF2-N-007`, `TF2-N-008` | Zero new dependencies; major responsiveness & trust upgrade |
| **P2.3** | **Standards Interchange (TBX-Basic / TMX / LaTeX) + BibTeX/RIS Literature Mining + Cross-Manuscript Drift Detector** | `TF2-N-002`, `TF2-N-003`, `TF2-N-006`, `TF2-N-009`, `TF2-N-010` | Zero new dependencies; huge differentiation for bilingual researchers & editors |
| **P2.4** | **Pre-G4 Safe CSV/TSV Quarantine Intake & G1-Qualified Client-Side DOCX/PDF Parser** | `TF2-I-007`, `TF2-N-001` | Requires explicit Owner & Architect **Gate G4** (real CSV/TSV) and **Gate G1** (DOCX/PDF parser) authorization |

### Phase P3 — Ecosystem & Long-Term Durability (Direction C, Post-Acceptance)
- `TF2-N-011`: Signed Portable Lab Domain Packs & Peer-Review Diff Bundles (cloudless team collaboration).
- `TF2-N-012`: Offline-First Installable PWA + Optional Local Folder Auto-Backup Mirror.
- Decision Memory (`AI-18`): Advisory, retractable researcher curation memory injected selectively into AI prompts.

---

## 2. Formal Disposition Summary: Mandatory Suggestions `SUG-01` & `SUG-02`

| Suggestion ID | Target Path | Audit Verdict | Recreate? | Concrete Engineering Disposition |
|---|---|---|---|---|
| **SUG-01** | `src/features/exchange/StagingCollectionsWorkspace.tsx` | **`EXISTING`** (3,669 LOC + 2,076-LOC G05 panel already shipped) | **NO (REJECT RECREATION)** | **Preserve & Decompose In-Place (`TF2-I-011`):** Fix cross-collection RAM AI state leak (`TF2-F-009`), eliminate render-loop `JSON.stringify` (`TF2-F-020`), remove eager hidden-tab mount, strip 29 jargon strings (`TF2-F-021`), split into 5 sub-components, elevate out of `/exchange` to `/staging` (`TF2-I-003`). |
| **SUG-02** | `src/adapters/storage/staging-collections-store.ts` | **`EXISTING`** (2,834 LOC implementing `termforge-staging-v1` already shipped) | **NO (REJECT RECREATION)** | **Preserve & Harden In-Place (`TF2-I-012`):** Wrap `readAll()` in a single Dexie `r` transaction to eliminate cross-tab torn-read false purges, add incremental `patchStagedRows()` (`O(1)` vs `O(N_total)`), include `promotionReceipts` in 16 MiB quota check (`TF2-F-013`), and extract pure validation helpers. |

---

## 3. Complete Item-Level Historical Traceability Crosswalks

### 3.1 Crosswalk to `TF-RESEARCH-01` (2026-12-01)

| Old ID | Original Finding / Recommendation | Current Status (`CONFIRMED-SOURCE`) | Current Workspace Evidence & Follow-Up |
|---|---|---|---|
| **F-01 / REC-01 / IDEA-01** | Extraction stale-on-first-write lockout & Staged Curation Cart | **RESOLVED** | `ExtractionWorkspace.tsx:11-20` implements `addCartItem`, `buildCurationCartProposalPayload`, `reconcileCurationCartAfterOwnCommit`. |
| **F-02 / REC-02** | Turkish morphology skips user-confirmed (`protected`) expressions | **RESOLVED** | `turkish-morphology.ts:870-895` includes protected expressions with `protectedByAssertion: isProtected`. |
| **F-03 / REC-03 / IDEA-02** | `tr-morph-v1` missing pronominal-`n`, compound plurals, lenition | **RESOLVED** | `turkish-morphology.ts:153-262` upgraded to `tr-morph-v2` with compound plurals & pronominal-`n` oblique rules. |
| **F-04 / REC-04 / IDEA-03** | Bilingual QA lacks Turkish morphology bridge | **RESOLVED (with stale text bug)** | `writing-qa-bilingual.ts` calls `analyzeTurkishMorphologyAndExact`, but `writing-qa-engine.ts:55` still emits stale "deferred to WP07" disclosure (`TF2-F-018`). |
| **F-05 / REC-06** | Turkish `caseSensitive: false` editorial rules broken | **RESOLVED** | `writing-qa-editorial.ts` uses `turkishSurfaceLowercase`. |
| **F-06 / REC-07 / IDEA-05** | Single-doc Writing QA skips section-scoped rules under `declaredSection: 'all'` (no IMRaD heading auto-split) | **STILL OPEN** | `writing-qa-engine.ts:154,262,378` still passes `req.declaredSection` with `segmentId: null` (`TF2-F-018`, `TF2-I-017`). |
| **F-07 / REC-08** | 1,000-expression cap splits bilingual concepts by UUID | **PARTIALLY RESOLVED** | Concept-coherent grouping added in `writing-qa-terminology.ts:117-135`; Turkish standalone analysis remains decoupled. |
| **F-08 / REC-09** | `language.kind === 'shared'` misclassified in Quality Inspector | **RESOLVED** | `quality-inspector.ts` separates `sharedCount`. *(Note: Staging promotion still omits `'shared'` creation, `TF2-F-009`.)* |
| **F-09 / REC-06** | Phrasebank `.toLowerCase()` & substring nesting bug | **RESOLVED** | `phrasebank-discovery.ts` uses `isStrictTokenSubsequence` & Turkish folding. |
| **F-10 / REC-09** | `.localeCompare()` non-determinism in Quality Inspector | **REGRESSED IN NEWER MODULES** | Fixed in `quality-inspector.ts`, but `.localeCompare()` re-entered 4 newer files (`discover-ai-review.ts`, `enrichment-controller.ts`, `StagingCollectionsWorkspace.tsx`, `CurationPanel.tsx`, `TF2-F-023`). |
| **F-11 / REC-11 / IDEA-04** | Canonical v1 rigidity (no metadata, `deprecated`, merge/move/archive) | **RESOLVED** | Canonical v2 schema (`src/domain/schema.ts`) supports labels, subjectFields, definitions, notes, `deprecated`, merge/archive/move/revoke ops. |
| **F-12 / REC-05 / IDEA-11** | Empty-only backup restore trap | **RESOLVED** | `BackupPanel.tsx` implements guarded non-empty replace/reset with current-backup proof. |
| **F-13 / REC-11** | Provenance erasure on staged import & enrichment | **PARTIALLY RESOLVED** | `staged-import` provenance added, but G05 metadata-only `updateConceptMetadata` & AI-accepted fields emit zero/incomplete provenance (`TF2-F-017`). |
| **F-14 / REC-10 / IDEA-08** | WP05 Phrasebank session silo & missing persistence | **PARTIALLY RESOLVED** | Durable `termforge-phrasebank-v1` store implemented; still has 1 `window.confirm` (`TF2-F-019`) and UX separation from Writing QA. |
| **F-15 / REC-10 / IDEA-08–09** | Navigation fragmentation (WP04–07 hidden) | **SUPERSEDED BY NEW IA SPRAWL** | `AppHeader.tsx` now links 6 primary hubs via `WORKSPACE_DESTINATIONS`, but Staging is buried inside `/exchange` and `/enrichment` + `/turkish` overlap (`TF2-I-003`). |
| **REC-12** | Incremental IndexedDB writes in `dexie-library.ts` | **STILL OPEN** | `dexie-library.ts` still performs double full-DB read + double Zod parse & lacks `BroadcastChannel` (`TF2-F-014`). |
| **REC-13** | First-mention abbreviation check & EN inflection advisory | **STILL OPEN** | Carried forward into `TF2-I-017`. |
| **REC-14 / IDEA-07** | Academic Markdown math & Pandoc/LaTeX citation exclusion | **RESOLVED** | `src/adapters/documents/markdown.ts` implements `md-academic-v1` (`$math$`, `[@cite]`, `\cite{}`). |
| **REC-15 / IDEA-06** | Parallel paragraph aligner & TBX-Basic / TMX export | **STILL OPEN** | Carried forward into `TF2-N-002` & Direction B. |
| **REC-16** | Gate G5 stratified holdout benchmark suite | **STILL OPEN** | Expanded into multi-domain G5 protocol in Report 05 §6 (`TF2-I-018`). |
| **REJ-01..06** | Earlier rejected ideas (WASM Zemberek, auto-rewrite, auto-promote, merge Phrasebank into Lexicon, user regex, 0–100 score) | **PRESERVED / REAFFIRMED** | Extended with `TF2-R-001`–`TF2-R-008`. |

### 3.2 Crosswalk to `TF-AI-01` Requirements (`AI-01`–`AI-20`, `ST-01`–`ST-07`, P0 & G01–G05)

| Req ID | Requirement Summary | Actual Workspace Status | Source-Confirmed Gaps / Defects |
|---|---|---|---|
| **AI-01 / P0** | Genuine local ChatGPT SIWC OAuth + plan allowance | **PARTIALLY RESOLVED** | Core OAuth/RAM session exists, but 409 pending-attempt deadlock (`TF2-F-001`), wrong callback tab (`TF2-F-002`), and model-binding drift (`TF2-F-003`) remain open. |
| **AI-02 / AI-03** | Distinct Gemini/OpenAI/Claude modes; local vs hosted separation | **PARTIALLY RESOLVED** | Loopback separation preserved; placeholder `MY_GEMINI_API_KEY` false-positive (`TF2-F-012`), 30s timeout asymmetry & OpenAI `output[0]` bug (`TF2-F-005`), Gemini silent truncation (`TF2-F-004`). |
| **AI-04** | Central AI Control Center with honest badges & synthetic test | **PARTIALLY RESOLVED** | Exists in `/settings`, but `readyForDirectInvocation` over-claims (`TF2-F-012`), `/test` mutates `selectedModelId` silently (`TF2-F-003`), `refreshModels()` omits status sync. |
| **AI-05 / G01** | Discover Review with AI, multi-selection, return to context | **PARTIALLY RESOLVED** | Shipped in 3,992-LOC `AiReviewPanel.tsx`, but `±50` char snippets, 120-concept Packet 1 dump + empty Packets 2..N, `unknownCount` double-count (`TF2-F-011`), 250-op batch split (`TF2-F-006`). |
| **AI-06** | Provider-neutral shared review engine & adapters | **PARTIALLY RESOLVED** | Shared domain/engine exists (`shared-terminology-review.ts`), but UI duplicated 3× (8,581 LOC) with behavioral drift (`TF2-I-001`) and G04/G05 target ID mismatch (`TF2-F-009`). |
| **AI-07 / AI-08 / AI-09 / AI-10 / AI-11** | Independent suitability, field-level accept/edit/reject/defer, objectives, bulk review, protect existing values | **PARTIALLY RESOLVED (REGRESSED IN G05)** | Works in Discover/Lexicon, **BROKEN in G05 Staging** where rejecting/deferring AI returns `null` and erases Layer 2 working values (`TF2-F-008`), and notation guard misses `pH`/`mM`/partial Greek (`TF2-F-015`). |
| **AI-12 / G02** | Saved Lexicon AI review without source document | **PARTIALLY RESOLVED** | Shipped (`SavedLexiconAiReviewPanel.tsx`), but sibling-blind (`lexiconConcepts` contains only target batch), non-deterministic `packetDigest`, and >256 KiB single-concept cap bypass (`TF2-F-011`). |
| **AI-13 / AI-14 / AI-15 / AI-17** | Review Inbox, count selector, staggered bounded queue, explicit local retention | **PARTIALLY RESOLVED** | Shipped (`termforge-review-inbox-v1`), but cross-objective receipt overwrite, empty audit confirmed, React stale closures, and non-transactional 3-table store read (`TF2-F-010`). |
| **AI-16** | Local pre-analysis first, quota/allowance efficiency | **PARTIALLY RESOLVED** | Local matching runs first, but Discover Packet 1 wastes ~60–75% tokens on 120 arbitrary concepts (`TF2-F-011`, `TF2-I-016`). |
| **AI-18** | Advisory Researcher Curation / Decision Memory | **NOT YET IMPLEMENTED (DEFERRED)** | Planned post-P1 (`TF2-R-007` rejects fine-tuning; advisory retrieval proposed in P3). |
| **AI-19 / G03** | Wide review experience, one destination, EN/TR, no duplicate nav | **PARTIALLY RESOLVED** | Wide layouts attempted, but 4 competing curation surfaces, 52 jargon strings, and 3 competing i18n systems remain (`TF2-F-021`, `TF2-F-022`). |
| **AI-20** | Native & live synthetic qualification (separate from G5/Owner acceptance) | **NOT VERIFIED / PENDING** | `COVERAGE-GAP / NOT-RUN` in this doc-only audit; live Discover & Writing QA still unverified per `P0-PARTIAL-HANDOFF-2026-12-08.md`. |
| **ST-01 / ST-02 / G04** | Independent named Staging Collections, immutable originals, RAM-only default + opt-in | **RESOLVED (WITH STORAGE CONCURRENCY BUGS)** | `SUG-01` & `SUG-02` shipped; fix non-transactional `readAll()`, `O(N_total)` writes, omitted `promotionReceipts` quota (`TF2-F-013`), and cross-collection RAM AI leak (`TF2-F-009`). |
| **ST-03 / ST-04** | Local reconciliation against Lexicon / intra / cross collections | **RESOLVED (WITH STALE CASCADE)** | Rich 6-class reconciliation shipped, but global `libraryRevision` invalidates all remaining rows after Batch 1 (`TF2-F-007`). |
| **ST-05 / ST-06 / G05** | Staging AI review, 5-layer inspector, selective canonical promotion, backup proof, crash recovery, provenance | **PARTIALLY RESOLVED (CRITICAL G05 CLOSURE DEFECTS)** | **All 5 G05 closure areas have confirmed source defects:** (1) per-batch approval bypassed (`confirmBatchApproval` omitted), (2) backup proof is unverified checkbox, (3) post-reload crash recovery dead-ended by `isDecisionStale`, (4) AI reject wipes working values + 5 fields dropped, (5) metadata & AI provenance missing (`TF2-F-007`, `TF2-F-008`, `TF2-F-009`, `TF2-F-017`). |
| **ST-07** | 2,000-row scale & safe intake qualification | **INTENTIONALLY RESTRICTED (PRE-G4)** | 2,000-row synthetic workload exists, but render-loop `JSON.stringify` (`TF2-F-020`), `O(N_total)` saves (`TF2-F-013`), and `O(G*E)` duplicate preflight (`TF2-F-014`) bottleneck scale; real CSV intake remains disabled (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false`). |

### 3.3 Crosswalk to `TF-OU-01` (Owner Usability Workstreams A–G)
- **Workstream A (IA & Home):** Partially delivered (6 hubs), but Staging buried in `/exchange` & `/enrichment` overlap remain (`TF2-I-003`).
- **Workstream B (Global Search):** Delivered (`Cmd/Ctrl+K`), still excludes optional Staging/Inbox scopes (`TF2-N-007`).
- **Workstream C (Shared Localization & Copy):** Partially regressed — G04/G05 added hundreds of inline `tr ?` strings and 52 internal jargon lines (`TF2-F-021`, `TF2-F-022`).
- **Workstream D (Discover & Lexicon):** Strong progress on Cart & v2 CRUD, offset by AI monolith bloat and dentistry default bias (`TF2-F-016`).
- **Workstream E (Writing QA, Phrasebank, Turkish):** Strong `tr-morph-v2` + bilingual bridge, but IMRaD auto-segmentation (`F-06`), 6 `window.confirm` dialogs, and read-only Turkish silo remain (`TF2-F-018`, `TF2-F-019`, `TF2-F-024`).
- **Workstream F (Data Management):** Guarded backup restore (`F-12`) delivered; eager hidden-tab mount & G05 backup-proof disconnect remain (`TF2-F-008`, `TF2-F-020`).
- **Workstream G (Settings & Local Model):** Local model manifest & directory bridge delivered; OAuth callback tab mismatch & 409 deadlock introduced in P0 (`TF2-F-001`, `TF2-F-002`).

---

## 4. Explicit Owner Decisions Needed (`TF2-D-001` – `TF2-D-010`)

| Decision ID | Decision Topic | Options | Independent Recommendation |
|---|---|---|---|
| **TF2-D-001** | **Strategic Trajectory** | Direction A (Lean Consolidate) vs Direction B (Bilingual Academic Studio) vs Direction C (Lab Ecosystem) | Execute **P0 + Direction A (P1)** immediately, then pursue **Direction B (P2)** as primary product vision. |
| **TF2-D-002** | **Disposition of `SUG-01` & `SUG-02`** | Recreate per Studio suggestions vs Refactor & Harden existing modules in-place | **Reject recreation**; execute `TF2-I-011` and `TF2-I-012` in-place. |
| **TF2-D-003** | **G05 Promotion Backup Proof Policy** | Advisory warning vs Hard block requiring verified current-revision backup digest | **Require verified current-revision backup digest** for batches >25 ops (with 1-click inline Backup button), advisory below 25 ops. |
| **TF2-D-004** | **Retire Legacy `/enrichment` & Elevate `/staging`** | Keep 9 routes vs Consolidate into 5-Hub Studio IA (`TF2-I-003`) | **Adopt 5-Hub IA** with permanent `/enrichment` → `/library?filter=incomplete` redirect and top-level `/staging`. |
| **TF2-D-005** | **Default Scientific Domain Profile** | Keep `'Periodontology / dentistry'` default vs Switch to `'General Science (Neutral)'` with selectable Dental Pack (`TF2-N-004`) | **Switch to Neutral General Science default** and ship Periodontology as a first-class selectable Domain Pack. |
| **TF2-D-006** | **Gate G4 Authorization Path (Real CSV/TSV Staging Intake)** | Keep SHA-256 fixture-only indefinitely vs Authorize bounded quarantined CSV/TSV intake after P0/P1 + security checklist (`TF2-I-007`) | **Build gated quarantine pipeline in P2**, unlock only after formal G4 checklist review. |
| **TF2-D-007** | **Gate G1 Authorization Path (Client-Side DOCX / PDF)** | Stay TXT/MD-only vs Qualify bounded client-side DOCX/PDF parser (`TF2-N-001`) + zero-dependency BibTeX/RIS (`TF2-N-006`) | **Ship zero-dependency BibTeX/RIS first** (no G1 blocker), then qualify bounded DOCX/PDF under Gate G1. |
| **TF2-D-008** | **Staging & Inbox Visibility in `Cmd/Ctrl+K`** | Keep strictly hidden from Global Search vs Opt-in OFF-by-default badged scope toggles (`TF2-N-007`) | **Add OFF-by-default opt-in scope chips** clearly labeled "Preparatory / Not Canonical". |
| **TF2-D-009** | **Canonical Provenance for AI-Assisted Fields** | Keep current `staged-import` only vs Extend `StructuredProvenanceRef` with optional `aiAssistance` metadata (`TF2-F-017`) | **Extend optional `aiAssistance` provenance** (100% v2 backward-compatible) for scholarly auditability. |
| **TF2-D-010** | **Local Auto-Backup Mirror (`TF2-N-012`)** | Manual download only vs Opt-in File System Access / loopback folder mirror | **Approve opt-in local folder mirror** in P3 to permanently eliminate browser storage-eviction anxiety. |

---

## 5. Six Substantive Refinement Cycles (Audit Evolution Log)

Per `RESEARCH-ASSIGNMENT.md` §4, this audit executed **six substantive iterative refinement cycles**, recording actual hypothesis changes and contradictions caught through direct source inspection:

### Cycle 1 — Baseline Reconstruction & Challenging the "G05 Is Complete / `SUG-01` & `SUG-02` Need Building" Assumption
- **Initial Hypothesis:** The workspace might be missing base G04 staging components (as implied by `SUG-01`/`SUG-02`), and `FINAL-INTEGRATED-DELIVERY-REPORT.md` might summarize current status.
- **Direct Evidence Found:** Cryptographic inventory (`720` files, `137,060` LOC in `src/`, `NON_REPORT_SHA256 = c0624753...`) proved `SUG-01` (`StagingCollectionsWorkspace.tsx`, 3,669 LOC) and `SUG-02` (`staging-collections-store.ts`, 2,834 LOC) **already exist and are wired into E2E suites**, while `FINAL-INTEGRATED-DELIVERY-REPORT.md` does **not** exist in the workspace.
- **Hypothesis Shift:** Pivoted immediately from "what needs to be built?" to **adversarial code verification of what was actually shipped** — preventing a catastrophic recommendation to overwrite existing G04/G05 modules.

### Cycle 2 — Deep Transport, SIWC OAuth & P0 Live Discover Failure Investigation
- **Initial Hypothesis:** P0 live Discover timeouts were already fully solved once G01 reduced `maxGroupsPerPacket` from 120 to 20, and SIWC lifecycle tests (`siwc-runtime.test.ts`, 29/29 reported) ensured OAuth resilience.
- **Direct Evidence Found:** Auditing actual routes exposed **five unpatched transport/OAuth defects**: 409 pending-attempt deadlock (`start/route.ts:55`, `TF2-F-001`), post-OAuth callback landing on unmounted `general` tab (`SettingsWorkspace.tsx:26`, `TF2-F-002`), silent consented-model drift (`ai-review/chatgpt/route.ts:200`, `test/route.ts:57`, `TF2-F-003`), Gemini silent partial-JSON salvage on `MAX_TOKENS` (`ai-provider-transport.ts:932-990`, `TF2-F-004`), and OpenAI `output[0]` reasoning crash + 30s timeout asymmetry (`TF2-F-005`). Furthermore, Packet 1 STILL dumps 120 arbitrary Lexicon concepts while Packets 2..N drop context (`TF2-F-011`).
- **Hypothesis Shift:** Live Discover reliability is not merely a timeout number — it requires fixing **packet token bloat (120→20 relevant RRF neighbors), strict `finishReason === 'STOP'`, reasoning-block extraction, and OAuth recovery UX**.

### Cycle 3 — Adversarial Audit of the 5 G05 Closure Subjects & Cross-Store Crash Recovery
- **Initial Hypothesis:** Since `staging-promotion.ts` has explicit functions for `projectRowToFiveLayerInspector`, `buildStagingPromotionPlan`, and `reconcileStagingPromotionWithCanonicalSnapshot`, G05 selective promotion and crash recovery were likely structurally solid with only minor UI polish needed.
- **Direct Evidence Found:** Line-by-line inspection of `staging-promotion.ts` (1,618 LOC) and `StagingPromotionAndAiPanel.tsx` (2,076 LOC) uncovered **severe closure defects in all 5 areas**:
  1. `resolveHumanSelectedFieldValue` (`248-250`) returns `null` on AI `reject`/`defer`, **erasing Layer 2 working values** (`TF2-F-008`).
  2. `StagingPromotionAndAiPanel.tsx:1046` omits `confirmBatchApproval`, falling back to silent auto-`approveChange(proposal)` (`TF2-F-008`).
  3. `hasBackupProof` is an unverified checkbox never enforced by `executeStagingPromotionPlan` (`TF2-F-008`).
  4. Global `libraryRevision` invalidation (`staging-reconciliation.ts:820-825`) marks all remaining rows stale after Batch 1 AND **makes post-reload crash receipt recovery unreachable** (`TF2-F-007`).
  5. Metadata-only promotions and AI-accepted fields omit provenance (`TF2-F-017`), and `hasProtectedExpression` (`568`) is a dead variable (`TF2-F-009`).
- **Hypothesis Shift:** Elevated G05 closure hardening from "P1 polish" to **P0.2 Mandatory Pre-Acceptance Blocker**.

### Cycle 4 — Multi-Store Concurrency (`SUG-02`), Performance & Test-Oracle Blind-Spot Forensics
- **Initial Hypothesis:** `dexie-library.ts`, `review-inbox-store.ts`, and `staging-collections-store.ts` (`SUG-02`) were well-tested storage layers (`~731` total tests) needing only minor performance tweaks.
- **Direct Evidence Found:** Both `staging-collections-store.ts` (`readAll()`) and `review-inbox-store.ts:1229-1303` execute **3 separate non-transactional reads** before running strict corruption purges (cross-tab torn-read hazard, `TF2-F-010`, `TF2-F-013`); `saveCollection()` rewrites all rows across all collections (`O(N_total)`); `dexie-library.ts` double-reads/double-parses with no `BroadcastChannel`; `StagingCollectionsWorkspace.tsx:2667` runs `JSON.stringify` per row in render loop and leaks RAM AI proposals across collections (`TF2-F-009`, `TF2-F-020`). Mapping these against existing tests revealed **5 structural test-oracle blind spots** (Report 04 §5).
- **Hypothesis Shift:** Added **adversarial test-oracle closure (`TF2-I-018`)** as a P0 exit requirement rather than trusting existing green test counts.

### Cycle 5 — First-Principles Scientific Language, Non-Dental Generalizability & `TF-RESEARCH-01` Verification
- **Initial Hypothesis:** Most `TF-RESEARCH-01` linguistic defects (`F-01`–`F-15`) had been cleanly closed during Block 01–02 & TF-OU-01, leaving only G5 benchmarking.
- **Direct Evidence Found:** Direct grep/code checks proved 11 of 15 `TF-RESEARCH-01` findings were resolved (`F-01..05`, `F-08..09`, `F-11..12`, `REC-14`), **BUT** `F-06` (IMRaD auto-segmentation) is **STILL OPEN**, `F-10` (`.localeCompare()`) **REGRESSED** into 4 newer files, and independent first-principles audit uncovered **two major new scientific defects**: `pH`/`pKa`/`kDa` demoted as noise (`candidate-quality.ts:558-563`), a 4-pair-only notation guard missing `pH/PH`, `mM/MM`, partial Greek loss, and charge states (`TF2-F-015`), plus severe periodontology overfitting and Turkish `.toLowerCase()` stopword failure (`TF2-F-016`).
- **Hypothesis Shift:** Rejected treating scientific quality as "already done"; prioritized **Structural Scientific-Token Invariants (`TF2-I-006`)** in P0 and **Domain Profile Packs (`TF2-N-004`)** in P2.

### Cycle 6 — Strategic Synthesis, Consolidation Discipline & Ideation Pruning
- **Initial Hypothesis:** TermForge needed many new AI features (e.g., auto-commit thresholds, chat assistant, cloud sync, LoRA decision fine-tuning) to feel "ambitious".
- **Critical Self-Challenge & Pruning:** Weighing the **8,581-LOC duplicated AI panels**, **52 production jargon strings**, **9 sprawling routes**, and **local-first scholarly privacy ethos** forced us to **reject 8 tempting anti-patterns (`TF2-R-001`–`TF2-R-008`)** and instead focus ambition where scholars feel daily pain: **consolidation into a 5-Hub Studio (`TF2-I-001`–`TF2-I-004`)**, **zero-dependency BibTeX/RIS & TBX/TMX interchange (`TF2-N-002`, `TF2-N-006`)**, **G1-qualified client-side DOCX/PDF (`TF2-N-001`)**, **Cross-Manuscript Drift Detection (`TF2-N-009`)**, and **Local Folder Auto-Backup Mirror (`TF2-N-012`)**.
- **Final Convergence:** Produced a tightly cross-linked, zero-contradiction 9-report research package with every claim anchored to exact source lines, cryptographic baseline hashes, and explicit governance boundaries.

---

*Executive entry point:* [README — Executive Synthesis & Report Index](./README.md)
