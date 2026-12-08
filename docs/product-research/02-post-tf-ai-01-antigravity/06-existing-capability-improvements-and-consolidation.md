# 06 — Existing Capability Improvements and Consolidation (Cycle 5/6)

**Author:** Specialist 3 (`staging-res`)  
**Pinned Baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Date:** 2026-12-08  
**Scope:** Consolidated Category B improvements (`TF2-AG-I-*`) across all Cycle 1–3 reports, reconciled with Cycle 4 adversarial verification (`annex-06-technical-verification.md` and `annex-07-scientific-ux-verification.md`), plus `SUG-01` & `SUG-02` dispositions.

---

## 1. Studio Suggestion Dispositions (`SUG-01` & `SUG-02`)

| Suggestion | Target | Disposition | Evidence & Rationale | Action |
| :--- | :--- | :--- | :--- | :--- |
| **SUG-01** | `src/features/exchange/StagingCollectionsWorkspace.tsx` | **EXISTING** (Reject suggestion) | Already implemented (3,668 lines), mounted in `ExportWorkspace.tsx:22,270` with collection CRUD, RAM-only default, `BroadcastChannel` sync, 2,000-row reconciliation, and `StagingPromotionAndAiPanel`. Recreating risks overwriting CAS/epoch guards. | **Preserve**; consider incremental decomposition (`TF2-AG-I-301`). |
| **SUG-02** | `src/adapters/storage/staging-collections-store.ts` | **EXISTING** (Reject suggestion) | Already implemented (2,833 lines) with `TermForgeStagingDexie` (`termforge-staging-v1`), `ram-only` default, `FORBIDDEN_STAGING_KEYS` allowlist, CAS epoch/revision guards, and `InMemoryStagingCollectionsStore`. | **Preserve** as-is. |

---

## 2. Consolidated Category B Improvements (`TF2-AG-I-*`)

### 2.1 Verified / High-Value Improvements

| ID | Title | Source Report | Adversarial Disposition (`annex-06` / `annex-07`) | Strategy (Preserve / Simplify / Merge / Replace) |
| :--- | :--- | :--- | :--- | :--- |
| **`TF2-AG-I-102`** | Centralize `algorithmVersion` formatting | `annex-01` | **CONFIRMED** (`annex-06`) | **Simplify:** Single shared helper for version formatting across extraction & chunked fallback. |
| **`TF2-AG-I-202`** | Surface clearer opt-in persistence affordance for `ram-only` default | `annex-02` | **CONFIRMED** as UX-only (`annex-06`) | **Improve:** Clarify opt-in persistence state without altering `ram-only` default safety. |
| **`TF2-AG-I-402`** | Consistent row-level existence/revision guards for knowledge tables | `04-architecture` | **CONFIRMED** as hardening (`annex-06`; note remedy trap) | **Improve:** Harden knowledge-table writes in `dexie-library` while avoiding stale-revision false conflicts. |
| **`TF2-AG-I-601`** | English irregular scientific plurals (`Map<string, string>`) | `05-nlp` | Uncontested | **Improve:** Add small frozen closed-list irregular scientific lemma map (*analyses/analysis*, *criteria/criterion*, *data/datum*). |
| **`TF2-AG-I-602`** | Hyphenated compound inflection in EN (ASCII-only tail-token) | `05-nlp` | Uncontested | **Improve:** Support tail-token pluralization on ASCII-only hyphenated compounds while excluding Greek/digit tokens (`TNF-α`, `HLA-B27`). |
| **`TF2-AG-I-603`** | Dynamic limitation disclosure in Writing QA | `05-nlp` | Uncontested | **Simplify:** Parameterize `DEFAULT_LIMITATIONS` in `writing-qa-engine.ts` based on active morphology flags. |
| **`TF2-AG-I-701`** | Header chrome & status consolidation (`AppHeader.tsx`) | `03-ux-ui` | Uncontested | **Simplify / Consolidate:** Group secondary tools and compact status indicators (`Model`, `Runtime`, `Default: exact + lexical`, `Local workspace`). |
| **`TF2-AG-I-702`** | 2,310-candidate pagination ergonomics (jump-to-page, keyboard triage) | `03-ux-ui` | Uncontested | **Improve:** Preserve `DEFAULT_CANDIDATE_PAGE_SIZE = 100` DOM protection; add jump-to-page & keyboard shortcuts. |
| **`TF2-AG-I-703`** | Locale catalog modularization (`locale-catalog.ts`, 5,731 lines) | `03-ux-ui` | Uncontested | **Simplify:** Split by feature domain aligned with `*-copy.ts` modules. |
| **`TF2-AG-I-802`** | Automated architecture boundary gate | `01-codebase` | **CONFIRMED** valuable (`annex-06`) | **Improve:** Enforce `domain` → `application` → `adapters` dependency direction in CI. |

### 2.2 Conditionally Scoped / Needs-Evidence / Product-Decision Improvements

| ID | Title | Source Report | Adversarial Disposition (`annex-06` / `annex-07`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`TF2-AG-I-101`** | Decompose monolithic UI and application files (`AiReviewPanel.tsx`, `ExtractionWorkspace.tsx`, `discover-ai-review.ts`) | `annex-01` | Not a technical defect (`annex-06`) | Maintainability-only; defer unless feature churn warrants it. |
| **`TF2-AG-I-103`** | Expand `NON_TERMINAL_ABBREVS` for academic abbreviations | `annex-01` | **NEEDS-EVIDENCE** (`annex-06`, depends on `F-103`) | Validate against real academic corpora before expanding. |
| **`TF2-AG-I-201`** | Consolidate `/enrichment` (WP04) and `/library` Saved Lexicon AI Review (G02) | `annex-02` | Product decision, risky (`annex-06`) | **Merge vs Preserve:** Consolidating reduces dual entry points, but requires preserving WP04 coverage/receipt semantics. |
| **`TF2-AG-I-301`** | Decompose `StagingCollectionsWorkspace.tsx` (3,668 lines) by responsibility | `annex-03` | Maintainability-only | Optional incremental refactor; preserve `StagingCollectionsStorePort` and all CAS/epoch guards. |
| **`TF2-AG-I-303`** | Context-aware capability inventory to prevent redundant suggestions | `annex-03` | Uncontested | Surface `.trail/`-backed inventory to external suggestion tools. |
| **`TF2-AG-I-401`** | `O(N)` full-snapshot read & `O(A)` audit scan on every `apply()` | `04-architecture` | **NEEDS-EVIDENCE** (`annex-06`, no benchmark; remedy risky) | Measure at representative scale before changing `apply()` read path. |
| **`TF2-AG-I-801`** | Invert application-to-adapter dependencies via ports | `01-codebase` | **Over-scoped** (`annex-06`; only 2 runtime `domain→application` imports) | Target only the 2 actual boundary violations rather than broad port rewrites. |

### 2.3 Falsified Improvements (Removed from Actionable Backlog)

| ID | Title | Source Report | Adversarial Disposition | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **`TF2-AG-I-302`** | Cross-page / filtered bulk selection for large staging workloads | `annex-03` | **FALSIFIED** (`annex-07`, `annex-06` §5) | `StagingCollectionsWorkspace.tsx:2570-2595` already implements `"Select Page"`, `"Select All Filtered"` (`data-testid="staging-select-all-filtered-btn"`), and `"Clear Selection"`, localized in EN/TR. |
