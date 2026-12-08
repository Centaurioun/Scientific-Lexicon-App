# New Product Opportunities, Rejected Options & Strategic Directions (Post-TF-AI-01)

**Author:** Specialist 7 (`ux-res`)  
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity` (pinned at `a679e7d9d2fe3840757f53520d4765db0b36d85c`)  
**Scope:** Consolidation of all Category C opportunities (`TF2-AG-N-*`), rejected/deferred options (`TF2-AG-R-*`), and three distinct product directions (A: Stabilize, B: Selective Convergence, C: Substantial Evolution), incorporating Cycle 4 adversarial verification dispositions from `annex-07-scientific-ux-verification.md` (#20).

---

## 1. Consolidated Category C Opportunities (`TF2-AG-N-*`)

| ID | Title | Source Report | `annex-07` Disposition | Summary & Scope |
| :--- | :--- | :--- | :--- | :--- |
| `TF2-AG-N-101` | Language-aware / pluggable `NlpEngine` routing | `annex-01` | **DOWNGRADED** | Sound abstraction, but no Turkish-capable adapter is identified, evaluated, or license-checked. Treat as research, not backlog. |
| `TF2-AG-N-102` | Surface `ExtractionStageTimings` in Discover diagnostics | `annex-01` | *Unchallenged* | Expose stage timing telemetry in Discover diagnostics for performance visibility. |
| `TF2-AG-N-201` | Cross-surface Review Inbox Drawer / Global Queue | `annex-02` | **DOWNGRADED** | Overly complex UX; adds a persistent cross-workspace surface to an already dense header. |
| `TF2-AG-N-301` | Incremental / delta-aware staging reconciliation | `annex-03` | *Unchallenged* | Reconcile only changed/new rows in large staging collections rather than full-set re-evaluation. |
| `TF2-AG-N-302` | Pre-flight bilingual & abbreviation-collision summary | `annex-03` | **DOWNGRADED** | Overlaps with existing `ambiguous-homonym` detection and duplicate-policy domain; needs a differentiating spec. |
| `TF2-AG-N-401` | Cross-Tab `BroadcastChannel` Revision Sync | `04` | *Unchallenged* | Notify open tabs of `LibraryRepository` commits to prevent stale-snapshot confusion. |
| `TF2-AG-N-402` | Incremental / Chunked Backup Streaming for Large Libraries | `04` | *Unchallenged* | Stream large library exports/backups in chunks to avoid main-thread memory spikes. |
| `TF2-AG-N-601` | Lexicon-free undefined-acronym detection | `05` | **DOWNGRADED** | Partly exists (`abbreviation-used-before-expansion` in `writing-qa-terminology.ts:682-753`, lexicon-driven). Reframe strictly as *lexicon-free* undefined-acronym detection, guarding against gene symbols, units, and Roman numerals. |
| `TF2-AG-N-602` | Turkish-English False-Friend / Unit-Style Linting | `05` | *Unchallenged* | Deterministic checks in `writing-qa-editorial.ts` for EN/TR unit spacing (`10 mg`), range dashes, and *p*-value casing. |
| `TF2-AG-N-701` | Guided Novice Onboarding & Empty-State Strip on Home | `03` | **DOWNGRADED** | Reasonable, but must not contradict Gate G4/S3 qualification boundaries ("real-document readiness … not yet qualified"). Requires Owner decision. |
| `TF2-AG-N-702` | Unified Document Context Banner | `03` | *Unchallenged* | Subtle, dismissible context pill showing active `DocumentContextProvider` document (`source`/`target` title & language) across `/extraction`, `/writing-qa`, and `/turkish`. |
| `TF2-AG-N-801` | Parallelizable E2E Sharding | `01` | *Unchallenged* | Shard Playwright/E2E suites for faster CI feedback (`NEEDS-EVIDENCE` per `annex-06`). |

---

## 2. Consolidated Rejected & Deferred Options (`TF2-AG-R-*`)

| ID | Option | Source | Disposition & Rationale |
| :--- | :--- | :--- | :--- |
| `TF2-AG-R-101` | Main-thread Wink NLP fallback for large inputs (`> 20,000` chars) | `annex-01` | **Rejected.** Would freeze the UI thread on large manuscripts; worker execution must remain mandatory. |
| `TF2-AG-R-102` | Auto-merging acronym-expansion hypotheses or case-folding candidate groups | `annex-01` | **Rejected.** Risks conflating distinct scientific symbols (`p53`/`P53`, `CAL`, `CO`/`Co`). |
| `TF2-AG-R-103` | Using Top-N recommendation limit as a pre-ranking processing cap | `annex-01` | **Rejected.** Would silently drop high-value candidates before ranking. |
| `TF2-AG-R-201` | Auto-enabling IndexedDB persistence or silent truncation for Review Inbox | `annex-02` | **Intentional Restriction.** `ram-only` default and `OVERSIZED_VALUE` rejection protect privacy and data integrity. |
| `TF2-AG-R-202` | Auto-committing `SavedLexiconAiReviewPanel` proposals | `annex-02` | **Rejected.** Bypasses `ReviewGuard` human approval and pre-commit freshness checks. |
| `TF2-AG-R-301` | Recreating `StagingCollectionsWorkspace.tsx` or `staging-collections-store.ts` (`SUG-01`/`SUG-02`) | `annex-03` | **Rejected.** Both already exist with validation, CAS concurrency, and RAM-only defaults. |
| `TF2-AG-R-302` | Enabling `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = true` in default UI | `annex-03` | **Deferred (`INTENTIONAL-RESTRICTION`).** Kept fail-closed behind SHA-256 fixture allowlist until Gate G4 and S3 qualification. |
| `TF2-AG-R-401` | Bypassing `LibraryRepository.apply()` for bulk knowledge/UI edits | `04` | **Rejected.** Breaks canonical transaction, audit, and revision guarantees. |
| `TF2-AG-R-402` | Storing derived semantic vectors inside canonical `LibrarySnapshot` | `04` | **Rejected.** Bloats canonical snapshots and couples derived embeddings to core lexicon schema. |
| `TF2-AG-R-601` | Replacing deterministic terminology/morphology with LLM-based matching | `05` | **Rejected.** Introduces non-determinism, latency, and risk of altering case-sensitive symbols or Turkish `I/İ/ı/i`. |
| `TF2-AG-R-602` | Unbounded case-insensitive folding | `05` | **Rejected.** Causes false positives on short acronyms and gene/protein symbols. |
| `TF2-AG-R-701` | Removing `DirectNavigationConfirmation` in favor of auto-save everywhere | `03` | **Rejected.** Violates explicit-review and staged-write boundaries. |
| `TF2-AG-R-702` | Rendering all 2,310 candidates in an unpaginated scroll list | `03` | **Rejected.** Degrades browser responsiveness and keyboard navigation. |
| `TF2-AG-R-801` | Modifying application/test code during audit | `01` | **Rejected.** Violates read-only research-stage rules. |

---

## 3. Three Distinct Product Directions

### Direction A: Stabilize & Harden (Low Risk, High Integrity)
- **Focus:** Fix confirmed defects (`F-301` Turkish `İ/I` advisory fold, `F-701` skip-to-content link, `F-702` unsaved-work guards in Exchange/Enrichment/Turkish, `updatedAssertions` write gap) and complete Gate G4/S3 qualification.
- **Opportunities included:** `N-102` (stage timings), `N-401` (cross-tab revision sync), `N-602` (deterministic EN/TR unit/style linting).
- **Trade-off:** Preserves current 9-route IA and conservative onboarding; minimal disruption, fastest path to production-safe reliability.

### Direction B: Selective Convergence (Balanced UX & Workflow Polish)
- **Focus:** Everything in Direction A, plus targeted workflow convergence without architectural rewrites.
- **Opportunities included:** `N-702` (unified `DocumentContextProvider` banner across Discover, Writing QA, and Turkish), `N-301` (incremental staging reconciliation), `N-402` (chunked backup streaming), `N-601` (lexicon-free undefined-acronym detection), and collapsing the header's Model/Runtime/Default status strip.
- **Trade-off:** Improves cross-workspace continuity for EN/TR translators and 2,000-row curators while keeping `ram-only` privacy defaults and explicit-review gates intact.

### Direction C: Substantial Evolution (Research-Dependent, Owner-Gated)
- **Focus:** Broader product evolution contingent on Owner decisions, qualification gates, and third-party evaluation.
- **Opportunities included:** `N-101` (language-aware Turkish NLP adapter after license/accuracy evaluation), `N-701` (guided novice onboarding on Home once G4/S3 gates are passed), and `N-801` (E2E sharding).
- **Trade-off:** Highest potential value for Turkish scientific workflows and novice thesis writers, but requires explicit Owner sign-off and empirical validation before implementation.
