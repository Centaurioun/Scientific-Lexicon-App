# TermForge — Post-TF-AI-01 Independent Full-Product Audit & Evolution Research (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Date:** `2026-12-08`
- **Target Application:** TermForge (`Centaurioun/Scientific-Lexicon-App`)
- **Boundary Compliance:** **STRICTLY DOCUMENTATION ONLY.** Zero application code, tests, fixtures, scripts, configs, `package.json`, `AGENTS.md`, root `README.md`, `RESEARCH-ASSIGNMENT.md`, or `ARCHITECT-RESEARCH-DESIGN.md` files were modified, created, or deleted. No build/test/format commands, external AI calls, or model downloads were executed.
- **Zero-Mutation Cryptographic Anchor (`CONFIRMED-SOURCE`):**
  - Pre-audit & post-audit non-report workspace (`718` first-party files outside the 9 new reports): `NON_REPORT_SHA256 = c06247533c79e58663b47e1b6e4dfc565decdf9b1e9688bd1ae253c68b3b4da9`
  - Audited codebase scale: **`251` files / `137,060` LOC** in `src/`; **`205` files / `49,361` LOC** (~`731` cases) in `tests/`; `.git` absent (`NO_GIT_DIR`).
  - Gate status unchanged: **`G1` (DOCX/PDF) UNQUALIFIED · `G4` (Real-Data Readiness) NOT READY · `G5` (Scientific Holdout Accuracy) NOT ESTABLISHED · `G6` (Release) NOT APPROVED.**

---

## 1. Executive Synthesis

TermForge has evolved into an ambitiously engineered, local-first bilingual (EN/TR) scientific terminology and academic writing workbench with genuine architectural strengths: a canonical v2 Lexicon gateway (`proposeChange` → `approveChange` → `applyChange`), `tr-morph-v2` Turkish nominal morphology, academic Markdown parsing (`md-academic-v1`), an opt-in local `EmbeddingGemma 2` hybrid RRF engine, a shared multi-provider AI review pipeline, an opt-in Review Inbox, and an independent G04/G05 Staging Collections & Selective Promotion workbench (`termforge-staging-v1`).

However, our independent six-cycle first-principles audit (`CONFIRMED-SOURCE`) uncovered **24 concrete defects (`TF2-F-001`–`TF2-F-024`)**, severe structural bloat (**42 files ≥ 1,000 LOC**, **3 duplicated AI review monoliths totaling 8,581 LOC**, and a **477 KB eager i18n catalog**), and **critical closure gaps across P0 SIWC OAuth, AI transport reliability, G05 selective promotion, multi-store IndexedDB concurrency, and scientific notation protection**.

Before adding new features or attempting Owner live acceptance, TermForge needs a focused **P0 Integrity & Closure Hardening** pass followed by **P1 Structural Consolidation** (merging the 3 AI panels, cleaning jargon, and unifying 9 routes into a 5-Hub Studio), after which **Direction B (End-to-End Bilingual Academic Manuscript & Terminology Studio)** offers the strongest scholarly differentiation.

---

## 2. Top Findings Requiring Immediate Attention (`P0`)

1. **G05 Selective Promotion Closure Defects (`TF2-F-007`, `TF2-F-008`, `TF2-F-017`):**
   - Rejecting or deferring an AI proposal in `resolveHumanSelectedFieldValue` (`staging-promotion.ts:248-250`) returns `null`, **silently wiping the user's Layer 2 imported/working field**.
   - `StagingPromotionAndAiPanel.tsx:1046-1058` omits `confirmBatchApproval`, falling back to silent auto-`approveChange(proposal)`, while `hasBackupProof` is an unverified self-attestation checkbox never enforced at execution.
   - Global `libraryRevision` invalidation (`staging-reconciliation.ts:820-825`) marks all remaining decided rows stale after Batch 1 commits AND **makes post-reload crash receipt recovery unreachable**.
   - Metadata-only promotions (`updateConceptMetadata`) and AI-accepted fields emit zero/incomplete provenance (`evidenceIds: []`), and 5 of 10 staging fields (`notes`, `sourceReference`, `'shared'` symbols) are dropped.
2. **SIWC OAuth Lockout, Callback Routing & Consented Model Drift (`TF2-F-001`, `TF2-F-002`, `TF2-F-003`, `TF2-F-012`):**
   - Abandoned OAuth attempts deadlock `/api/ai-auth/chatgpt/start` with HTTP `409` for up to 8 hours (no expiry check, no UI cancel while disconnected).
   - `/auth/callback` redirects to `/settings?chatgpt=...`, but `SettingsWorkspace` hardcodes `section = 'general'` where the feedback card is unmounted.
   - ChatGPT plan mode ignores `parsed.data.modelId`, `/api/ai-auth/chatgpt/test` mutates `selectedModelId` without bumping `credentialEpoch`, and `/api/ai-review/status` reports `configured: true` for placeholder `MY_GEMINI_API_KEY`.
3. **Provider Transport & Packet Reliability (`TF2-F-004`, `TF2-F-005`, `TF2-F-011`):**
   - Gemini silently salvages partial JSON on `MAX_TOKENS`/`SAFETY` truncation and returns HTTP `200 OK` with silently lost terms.
   - OpenAI API-key & Claude inherit 30s timeouts (vs 90s/180s), OpenAI API assumes `output[0]` is a message (breaking on reasoning blocks), Discover Packet 1 dumps 120 arbitrary Lexicon concepts (driving live timeouts) while Packets 2..N drop context, and Saved Lexicon AI is blind to sibling concepts.
4. **Multi-Store Concurrency & Shared Review Integrity (`TF2-F-006`, `TF2-F-010`, `TF2-F-013`):**
   - `shared-terminology-review.ts` fixed 250-op slicing splits `createConcept` from secondary `addExpression` across batches, and deterministic `op-meta-${conceptId}-${targetId}` collides on repeat edits.
   - Both `staging-collections-store.ts` (`SUG-02`) and `review-inbox-store.ts` execute 3 separate non-transactional reads before running corruption purges (cross-tab torn-read hazard), and `saveCollection()` rewrites all rows across all collections (`O(N_total)`).
5. **Scientific Notation & Non-Dental Generalizability (`TF2-F-015`, `TF2-F-016`):**
   - `candidate-quality.ts:558-563` demotes **`pH`, `pKa`, `kDa`** as noise; `verifyProtectedScientificNotation` guards only 4 hardcoded pairs (missing `pH/PH`, `mM/MM`, partial Greek loss `TNF-α + IL-1beta`, charge states `Ca²⁺→Ca2+`, Turkish `İ/I`); periodontology/dentistry stems are hardcoded into generic scoring and Turkish `.toLowerCase()` breaks `İçin` stopwords.

---

## 3. Mandatory Evaluation Summary: `SUG-01` & `SUG-02`

| Suggestion | Target File | Verdict | Recommended Action |
|---|---|---|---|
| **SUG-01** | `src/features/exchange/StagingCollectionsWorkspace.tsx` | **`EXISTING`** (3,669 LOC + 2,076-LOC G05 panel already present) | **DO NOT RECREATE.** Decompose into 5 sub-components in-place, fix cross-collection RAM AI state leak (`TF2-F-009`), eliminate render-loop `JSON.stringify` (`TF2-F-020`), scrub 29 jargon strings (`TF2-F-021`), and elevate to `/staging` (`TF2-I-003`, `TF2-I-011`). |
| **SUG-02** | `src/adapters/storage/staging-collections-store.ts` | **`EXISTING`** (2,834 LOC implementing `termforge-staging-v1` already present) | **DO NOT RECREATE.** Harden in-place: single-transaction `readAll()`, incremental `patchStagedRows()` (`O(1)` vs `O(N_total)`), and include `promotionReceipts` in 16 MiB quota (`TF2-F-013`, `TF2-I-012`). |

---

## 4. Top Existing Improvements (`TF2-I`) & New Opportunities (`TF2-N`)

- **Highest-ROI Consolidations & Fixes:** Unify the 3 AI Review monoliths (8,581 LOC) into one `<TerminologyAiReviewWorkbench>` (`TF2-I-001`); adopt the 5-Hub Studio IA (`TF2-I-003`); bridge `/turkish` to Discover Curation Cart (`TF2-I-004`); wire local hybrid RRF into per-packet Top-20 AI neighbor retrieval (`TF2-I-016`); split 477 KB `locale-catalog.ts` (`TF2-I-002`); replace 6 iframe-breaking `window.confirm` calls (`TF2-I-009`); finish Markdown IMRaD auto-segmentation (`TF2-I-017`).
- **Highest-Value New Opportunities (12 proposed in Report 07):**
  - `TF2-N-001` G1-qualified client-side DOCX & PDF scholarly extractor (preserving `Ca²⁺`, headings, de-hyphenation)
  - `TF2-N-002` Standards interchange: ISO 30042 TBX-Basic, TMX 1.4b, and LaTeX/Quarto glossaries
  - `TF2-N-003` Local Concept Provenance & KWIC Corpus Concordancer
  - `TF2-N-004` Modular Scientific Domain Profile Packs (neutral default + selectable Biomedical/Dental/Physics/Humanities packs)
  - `TF2-N-005` Web Worker `EmbeddingGemma 2` & background incremental semantic indexing
  - `TF2-N-006` Zero-dependency BibTeX / RIS / Zotero abstract corpus mining with DOI provenance
  - `TF2-N-009` Cross-Manuscript Terminology Drift Detector (multi-chapter thesis / journal consistency matrix)
  - `TF2-N-011` Signed Portable Lab Domain Packs & Peer-Review Diff Bundles (cloudless collaboration)
  - `TF2-N-012` Offline-First Installable PWA + Opt-In Local Folder Auto-Backup Mirror

---

## 5. Strategic Directions & Key Owner Decisions Needed

- **Direction A — Lean Local-First Scientific Terminology & Review Workbench *(Mandatory P0–P1 Foundation)*:** Fix all 24 defects, eliminate duplication/jargon, harden local storage & SIWC. Zero new dependencies.
- **Direction B — End-to-End Bilingual Academic Manuscript & Terminology Studio *(Recommended Primary Vision — P2)*:** Add BibTeX/RIS mining, TBX/TMX/LaTeX export, KWIC concordancing, Cross-Manuscript Drift Detection, Domain Packs, Gate G5 benchmark, and G1-qualified DOCX/PDF intake.
- **Direction C — Domain-Pack & Collaborative Lab-Grade Terminology Platform *(Optional P3 Expansion)*:** Add signed shareable Lab Domain Packs, Peer-Review Diff Bundles, PWA + local auto-backup mirror, and advisory Decision Memory (`AI-18`).

**Top Decisions for Owner (`TF2-D-001`–`TF2-D-010` in Report 08):** (1) Confirm Direction A→B sequence (`TF2-D-001`), (2) formally reject recreating `SUG-01`/`SUG-02` in favor of in-place refactoring (`TF2-D-002`), (3) require verified cryptographic backup receipts on large G05 promotions (`TF2-D-003`), (4) approve 5-Hub IA consolidation (`TF2-D-004`) and Neutral General Science default domain (`TF2-D-005`), and (5) stage Gate G4 (safe CSV/TSV quarantine) & Gate G1 (DOCX/PDF) authorization paths (`TF2-D-006`, `TF2-D-007`).

---

## 6. Complete Report Index (9 Deliverables)

| # | Report File | Contents |
|---:|---|---|
| **00** | **[README.md](./README.md)** *(this file)* | Executive synthesis, cryptographic baseline, top findings, `SUG-01`/`SUG-02` summary, strategic directions, decisions needed, limitations & index. |
| **01** | **[01-current-product-codebase-and-coverage.md](./01-current-product-codebase-and-coverage.md)** | Product purpose, JTBD, 9-route & API surface map, 5-store topology, top-12 monolith table, cryptographic baseline fingerprint, audit coverage & boundaries. |
| **02** | **[02-defects-root-causes-and-remediation.md](./02-defects-root-causes-and-remediation.md)** | Complete source-verified catalog of 24 defects (`TF2-F-001`–`TF2-F-024`), exact file:line traces, root causes, test blind spots, and conceptual remediations. |
| **03** | **[03-ux-ui-and-user-journeys.md](./03-ux-ui-and-user-journeys.md)** | End-to-end journeys (`TF2-J-001`–`TF2-J-008`), IA sprawl & 5-Hub consolidation, jargon/i18n/iframe/dark-mode/breakpoint audit, and conceptual wireframe. |
| **04** | **[04-architecture-performance-security-and-data-integrity.md](./04-architecture-performance-security-and-data-integrity.md)** | Monolith & 8,581-LOC duplication forensics, 5-store IndexedDB & `SUG-02` deep audit, scalability bottlenecks, SIWC/API security review, test-oracle forensics. |
| **05** | **[05-scientific-language-nlp-and-ai-quality.md](./05-scientific-language-nlp-and-ai-quality.md)** | Notation guard gaps (`pH`/`pKa`/`kDa`, partial Greek, charges), periodontology bias, Turkish NLP, AI packet/token economics, local RRF, and Gate G5 protocol. |
| **06** | **[06-existing-capability-improvements-and-consolidation.md](./06-existing-capability-improvements-and-consolidation.md)** | Formal `SUG-01` & `SUG-02` dispositions, Preserve/Simplify/Merge/Remove/Replace matrix, and 18 prioritized existing-capability improvements (`TF2-I-001`–`TF2-I-018`). |
| **07** | **[07-new-product-opportunities-and-alternatives.md](./07-new-product-opportunities-and-alternatives.md)** | Strategic Directions A/B/C, 12 new multi-disciplinary opportunities (`TF2-N-001`–`TF2-N-012`), and 8 explicitly rejected/deferred alternatives (`TF2-R-001`–`TF2-R-008`). |
| **08** | **[08-prioritized-roadmap-traceability-and-six-cycle-review.md](./08-prioritized-roadmap-traceability-and-six-cycle-review.md)** | Sequenced P0–P3 roadmap, `SUG-01`/`SUG-02` ledger, full crosswalks (`TF-RESEARCH-01`, `TF-AI-01`, `TF-OU-01`), Owner Decisions (`TF2-D-001`–`010`), and Six-Cycle Review. |

---

## 7. Explicit Limitations & Verification Record

- **Unexecuted runtime checks (`COVERAGE-GAP / NOT-RUN`):** Unit tests, E2E suites, TypeScript compilation, production builds, live ChatGPT/Gemini/Claude inference, and real local `EmbeddingGemma 2` ONNX runs were intentionally not executed in this documentation-only assignment. All findings are grounded in direct static inspection (`CONFIRMED-SOURCE`) and clearly distinguish historical reports (`HISTORICAL-REPORT`) and conceptual proposals (`CONCEPTUAL-PROPOSAL`).
- **Missing historical artifact noted:** `FINAL-INTEGRATED-DELIVERY-REPORT.md` is absent from the workspace and was not fabricated.
- **Zero-mutation integrity:** Verified post-write via full SHA-256 comparison confirming `NON_REPORT_SHA256 = c06247533c79e58663b47e1b6e4dfc565decdf9b1e9688bd1ae253c68b3b4da9` across all 718 non-report files and byte-exact preservation of `RESEARCH-ASSIGNMENT.md` and `ARCHITECT-RESEARCH-DESIGN.md`.
