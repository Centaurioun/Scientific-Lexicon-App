# Prioritized Roadmap, Traceability, and Six-Cycle Review

**Owner:** `@canonical-res` (Cycle 5/6 Synthesis)  
**Pinned Commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Verification Basis:** Static code inspection across `src/` and `tests/` (`node_modules` absent in research workspace; runtime test suite `NOT-RUN`).

---

## 1. Master Recommendation Register

| ID | Category | Disposition (Post-Cycle 4) | Summary | Target Area |
| :--- | :--- | :--- | :--- | :--- |
| `TF2-AG-F-301` | Defect | **CONFIRMED** (advisory-only; remedy caveat) | Turkish `İ/I/ı/i` case-folding mismatch in `staging-reconciliation.ts`; naive tr-folding would conflate `IL`/`il` and `pH`/`PH` without language parameter | Staging / EN-TR NLP |
| `TF2-AG-F-201` | Defect | **CONFIRMED** (Low impact) | Lexicon / Review Inbox defect (`annex-02`) | Lexicon / Review Inbox |
| `TF2-AG-F-702` | Defect | **PARTLY FALSIFIED** | Phrasebank already has the guard (`PhrasebankWorkspace.tsx:246`); remaining scope limited to non-Phrasebank paths | UX / Phrasebank |
| `TF2-AG-F-401` | Defect | **DOWNGRADED** | Unchecked `.put()` on knowledge tables in `dexie-library.ts:670-673` is not reachable as a defect because rows are existence-checked in-transaction | Persistence |
| `TF2-AG-F-402` | Defect | **DOWNGRADED** | Missing cross-tab `BroadcastChannel` in `dexie-library.ts` is a documented design boundary (`concurrency-controller.ts:138`) | Persistence / Concurrency |
| `TF2-AG-F-801` | Defect | **DOWNGRADED** (count imprecise) | Domain→application dependency direction: only 2 runtime `domain→application` imports | Architecture |
| `TF2-AG-F-102`, `F-103`, `F-202` | Defect | **NEEDS-EVIDENCE** | Require runtime/corpus evidence before remediation (`annex-06`, `annex-07`) | Discover / Lexicon |
| `TF2-AG-F-NEW-1` | Defect (Lead) | **CONFIRMED** (new lead from `annex-06`) | `updatedAssertions` is never written by `DexieLibraryRepository.apply()` | Persistence |
| `TF2-AG-I-302` | Improvement | **FALSIFIED** | "Select All Filtered" already exists (`StagingCollectionsWorkspace.tsx:2583`) | Staging |
| `TF2-AG-I-401` | Improvement | **NEEDS-EVIDENCE** | O(N) full-snapshot read & O(A) audit scan per `apply()` (`dexie-library.ts:601`, `changes.ts:623`) | Persistence Performance |
| `TF2-AG-I-402` | Improvement | **CONFIRMED** | Align knowledge-table updates in `apply()` with row-level `.where('id').equals(...).modify(...)` assertions | Persistence |
| `TF2-AG-N-601` | Opportunity | **PARTLY EXISTS** | Abbreviation-used-before-expansion already partially implemented | Writing QA / NLP |
| `TF2-AG-N-401` | Opportunity | **CONFIRMED** | Optional `BroadcastChannel` revision sync for proactive multi-tab UI refresh | Persistence / UX |
| `TF2-AG-N-402` | Opportunity | **CONFIRMED** | Streaming/compressed backup envelopes beyond `MAX_BACKUP_FILE_BYTES` | Backup / Recovery |
| `TF2-AG-R-401`, `R-402` | Rejected | **CONFIRMED** | Reject bypassing `LibraryRepository.apply()` and reject storing derived vectors in `LibrarySnapshot` | Architecture |

---

## 2. Historical & Owner Crosswalk (`TF-RESEARCH-01`, `TF-AI-01`, `P0/G01-G05`)

- **Canonical Gateway & Provenance (`P0` / `G01`):** Preserved. `LibraryRepository.apply()` remains the sole canonical write gateway with `libraryGeneration` + `baseLibraryRevision` CAS, 250-op atomic batches, and SHA-256 `batches` idempotency. New lead: verify `updatedAssertions` persistence path.
- **v1 → v2 Migration & Backup (`G02`):** Preserved. `validateAnyBackup` + `MigrationConsent` + `ReplaceLibraryApproval` gates are intact.
- **Derived Semantic Isolation (`G03`):** Preserved. `DexieDerivedSemanticIndexStore` remains isolated from canonical `LibrarySnapshot`.
- **Staging & AI Review (`TF-AI-01` / `SUG-01`, `SUG-02`):** `StagingCollectionsWorkspace.tsx` (`SUG-01`) and `staging-collections-store.ts` (`SUG-02`) already exist; redundant Studio suggestions are rejected.
- **EN/TR Scientific Language Safety (`G04`/`G05`):** Case-folding and morphology rules must be language-parameterized to avoid conflating scientific symbols (`IL`/`il`, `pH`/`PH`, `p53`/`P53`).

---

## 3. Alternative Phased Roadmaps

### Option A: Stabilize & Harden (Minimal Risk)
- **Phase 1:** Fix `updatedAssertions` persistence gap in `DexieLibraryRepository.apply()`; add language-parameterized case-folding in `staging-reconciliation.ts` (`TF2-AG-F-301`); resolve `F-201`.
- **Phase 2:** Align knowledge-table updates with `.modify()` assertions (`TF2-AG-I-402`); run full Vitest/Playwright suite in an environment with `node_modules`.

### Option B: Selective Convergence (Recommended)
- **Phase 1:** Execute Option A Phase 1.
- **Phase 2:** Add `BroadcastChannel` revision sync (`TF2-AG-N-401`) and decompose oversized UI workspaces (`AiReviewPanel.tsx`, `ExtractionWorkspace.tsx`, `StagingCollectionsWorkspace.tsx`).
- **Phase 3:** Benchmark `apply()` on large libraries (`TF2-AG-I-401`) and optimize `audit` / snapshot reads only if latency thresholds are exceeded.

### Option C: Substantial Evolution
- **Phase 1–2:** Execute Option B.
- **Phase 3:** Introduce streaming/compressed backup envelopes (`TF2-AG-N-402`), incremental staging reconciliation (`TF2-AG-N-301`), and expanded EN/TR NLP pipelines.

---

## 4. Owner Decision Agenda

1. **Confirm `updatedAssertions` fix scope:** Verify whether `updatedAssertions` is intentionally unused or a missing write path in `DexieLibraryRepository.apply()`.
2. **Approve `TF2-AG-F-301` language-parameterized fix:** Confirm adding explicit language tagging to staging reconciliation keys rather than global Turkish folding.
3. **Select Roadmap Direction (A, B, or C):** Decide whether `BroadcastChannel` multi-tab sync (`TF2-AG-N-401`) and large-library `apply()` optimization (`TF2-AG-I-401`) enter the next milestone.

---

## 5. Six-Cycle Changes of Mind (Adversarial Verification Impact)

Adversarial verification in Cycle 4 (`annex-06-technical-verification.md` and `annex-07-scientific-ux-verification.md`) materially reshaped the final register:
- **Falsifications:** `TF2-AG-F-702` was partly falsified (`PhrasebankWorkspace.tsx:246` already has the guard); `TF2-AG-I-302` was falsified (`StagingCollectionsWorkspace.tsx:2583` already has Select All Filtered).
- **Downgrades:** `TF2-AG-F-401` was downgraded from Defect to non-reachable (rows are existence-checked in-transaction); `TF2-AG-F-402` was downgraded to a documented design boundary (`concurrency-controller.ts:138`); `TF2-AG-F-801` was downgraded for imprecise import count (only 2 runtime `domain→application` imports); over-complex UX proposals were downgraded.
- **Remedy Caveat:** `TF2-AG-F-301` was confirmed, but its naive Turkish-folding remedy was flagged as unsafe without a language parameter (`IL`/`il`, `pH`/`PH`).
- **New Lead:** `annex-06` uncovered that `updatedAssertions` is never written by `DexieLibraryRepository.apply()`.

---

## 6. Agent Execution Register

| Agent | Role | Primary Output |
| :--- | :--- | :--- |
| `eng-qa-res` | Specialist 8 (Codebase & Coverage) + Cycle 5 Defects | `01-current-product-codebase-and-coverage.md`, `02-defects-root-causes-and-remediation.md` |
| `ux-res` | Specialist 7 (UX/UI) + Cycle 5 Opportunities | `03-ux-ui-and-user-journeys.md`, `07-new-product-opportunities-and-alternatives.md` |
| `canonical-res` | Specialist 4 (Canonical Persistence) + Cycle 5 Roadmap | `04-architecture-performance-security-and-data-integrity.md`, `08-prioritized-roadmap-traceability-and-six-cycle-review.md` |
| `nlp-res` | Specialist 6 (Scientific Language & NLP) | `05-scientific-language-nlp-and-ai-quality.md` |
| `discover-res` | Specialist 1 (Discover & Extraction) | `annex-01-discover-extraction-curation.md` |
| `lexicon-res` | Specialist 2 (Lexicon & Review Inbox) | `annex-02-lexicon-review-inbox.md` |
| `staging-res` | Specialist 3 (Staging) + Cycle 5 Improvements | `annex-03-staging-import-promotion.md`, `06-existing-capability-improvements-and-consolidation.md` |
| `ai-res` | Specialist 5 (AI Providers & Semantic Index) | `annex-05-ai-providers-consent-semantic.md` |
| `tech-verifier` | Cycle 4 Technical Adversarial Verifier | `annex-06-technical-verification.md` |
| `sci-ux-verifier` | Cycle 4 Scientific/UX Adversarial Verifier | `annex-07-scientific-ux-verification.md` |

---

## 7. Limitations

- **Static Analysis Only:** `node_modules` is absent in the research workspace; unit, integration, and E2E tests were not executed (`COVERAGE-GAP / NOT-RUN`).
- **Benchmarking:** Performance findings (`TF2-AG-I-401`) are based on algorithmic complexity inspection rather than runtime profiling on large datasets.
