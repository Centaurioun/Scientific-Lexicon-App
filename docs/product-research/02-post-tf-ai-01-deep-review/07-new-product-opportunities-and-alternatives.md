# 07 — New Product Opportunities, Strategic Directions, and Rejected Alternatives (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** Three distinct strategic evolution paths (**Directions A, B, and C**), **12 genuinely new product opportunities (`TF2-N-001` through `TF2-N-012`)** grounded in multi-disciplinary bilingual academic workflows, and **8 explicitly rejected or deferred alternatives (`TF2-R-001` through `TF2-R-008`)**.
- **Evidence Class:** All opportunities and strategic directions below are **`CONCEPTUAL-PROPOSAL`** grounded in `CONFIRMED-SOURCE` gaps and explicitly separate engineering feasibility from formal gate authorizations (`G1`, `G4`, `G5`, `G6`).

---

## 1. Three Distinct Strategic Product Directions

TermForge sits at an architectural inflection point: it has accumulated powerful primitives (canonical v2, `tr-morph-v2`, local EmbeddingGemma 2, multi-provider AI review, Review Inbox, and G04/G05 Staging) but risks collapsing under its own UI duplication and operational friction unless the Owner selects a coherent strategic trajectory.

| Strategic Dimension | **Direction A: Lean Local-First Scientific Terminology & Review Workbench** *(Consolidate & Perfect)* | **Direction B: End-to-End Bilingual Academic Manuscript & Terminology Studio** *(Scholar's Daily Workflow)* | **Direction C: Domain-Pack & Collaborative Lab-Grade Terminology Platform** *(Ecosystem & Multi-Researcher Scale)* |
|---|---|---|---|
| **Core Thesis** | Stop adding surface area. Fix every P0/G05/SIWC/storage defect, merge the 3 AI panels into one fast workbench, strip jargon, and deliver a rock-solid local terminology tool. | Make TermForge indispensable during *actual manuscript writing, reading, and translation* by adding G1-qualified DOCX/PDF scholarly intake, ISO TBX/TMX interchange, corpus concordancing, and cross-manuscript term-drift detection. | Evolve TermForge into a shareable, multi-disciplinary scholarly ecosystem with signed Domain Profile Packs, lab-shared git/snapshot diff bundles, citation-linked glossaries, and offline PWA / local companion sync. |
| **Primary User Benefit** | Immediate reliability, 2× faster UI, zero silent data/AI bugs, clean EN/TR UX, ready for Owner daily acceptance. | Eliminates copy-paste friction from Word/PDF papers; bridges Zotero/Overleaf/CAT tools; prevents terminology drift across multi-paper theses and journal revisions. | Lets research groups, translation teams, and journal editorial boards co-curate verified bilingual domain glossaries without vendor cloud lock-in. |
| **Included Opportunities** | Foundation fixes (`TF2-I-001`–`TF2-I-018`), `TF2-N-004` (Neutral Domain Profiles), `TF2-N-005` (Web Worker Embeddings), `TF2-N-007` (Unified Cross-Store Search), `TF2-N-008` (Visual Diff & Time-Machine). | Everything in **Direction A** + `TF2-N-001` (G1 DOCX/PDF Parser), `TF2-N-002` (TBX-Basic/TMX/CSL-JSON), `TF2-N-003` (Corpus Concordancer), `TF2-N-009` (Cross-Manuscript Drift Detector), `TF2-N-010` (Journal/Bilingual Style Packs). | Everything in **Direction B** + `TF2-N-006` (BibTeX/RIS Literature Glossary Linking), `TF2-N-011` (Signed Lab Domain Packs & Review Diff Export), `TF2-N-012` (Offline PWA + Optional Local Companion Folder Sync). |
| **Dependency & Gate Impact** | **Zero new npm dependencies**; preserves locked dependency gate; prepares directly for **G5** & **G4** readiness. | Requires **Gate G1** qualification for bounded DOCX/PDF parsers (1–2 audited client libraries); zero backend cloud lock-in. | Requires **Gate G1 + G4 + G5** plus formal rights/licensing policy for shared domain packs. |
| **Relative Effort & Risk** | **Medium (1–2 focused cycles) / Low Risk** — Highest near-term ROI. | **Medium–Large (3–4 cycles) / Moderate Risk** — Highest long-term individual researcher differentiation. | **Large (5+ cycles) / Higher Governance Complexity** — Best pursued *after* Direction B proves daily adoption. |
| **Independent Recommendation** | **Mandatory Phase 1 Foundation** regardless of long-term ambition. | **Recommended Primary Product Vision** for an academic editor & bilingual scientist. | **Optional Phase 3 Expansion** once Direction B achieves Owner acceptance and G4/G5 pass. |

---

## 2. Twelve Genuinely New Product Opportunities (`TF2-N-001` – `TF2-N-012`)

### `TF2-N-001` — Gate G1-Qualified Client-Side DOCX & PDF Scholarly Document Extractor
- **Problem Solved:** Real scientific manuscripts live in `.docx` (journal submissions, Track Changes) and `.pdf` (published papers). Today `extraction.ts:240-242` throws `RangeError` on DOCX and ignores PDF (`TF2-F-024`), forcing lossy manual copy-paste.
- **Concrete Concept:** A strictly client-side, bounded (e.g., `<= 10 MiB`, `<= 80` pages) scholarly document adapter that extracts structured prose spans **preserving IMRaD headings, table cells, footnotes, superscripts/subscripts (`Ca²⁺`, `H₂O₂`), and de-hyphenated PDF line breaks** (`in-\nflammation` → `inflammation`) without ever uploading files to a server.
- **Multi-Disciplinary Scenario:** An oncology editor drops a 22-page `.docx` clinical trial manuscript + 3 reference `.pdf` papers into Discover; TermForge preserves `BRCA1`, `p53`, `kDa`, `mM`, and IMRaD section boundaries in 1 click.
- **Prerequisites & Gates:** Requires formal **Gate G1** file-format security/determinism qualification (zip-bomb protection for DOCX XML, bounded PDF text-layer parser, zero external font/network fetches).

---

### `TF2-N-002` — Standards-Based ISO 30042 TBX-Basic, TMX 1.4b, and BibTeX/CSL-JSON Glossary Interchange
- **Problem Solved:** TermForge exports only proprietary JSON/CSV. Professional scientific translators (OmegaT, Trados, MemoQ) and LaTeX/Quarto authors (`glossaries` package) cannot interoperate with their curated canonical Lexicon.
- **Concrete Concept:** Pure local, deterministic exporters (and later gated staging importers) for:
  1. **TBX-Basic (ISO 30042 XML)** preserving concept IDs, EN/TR terms, `preferred`/`alternative`/`deprecated`/`abbreviation` roles, definitions, and subject fields.
  2. **TMX 1.4b** for verified bilingual paired segments from Academic Studio.
  3. **LaTeX `\newglossaryentry` / Quarto Glossary Markdown** snippets for direct manuscript inclusion.
- **Multi-Disciplinary Scenario:** A physics researcher curates 180 EN/TR condensed-matter terms in TermForge and exports a `.tex` glossary file for Overleaf and a `.tbx` file for their bilingual translator in 2 clicks.
- **Prerequisites:** Zero new dependencies (deterministic XML/TeX escaping); strictly read-only export requires no Gate G4 change.

---

### `TF2-N-003` — Local Concept Provenance & KWIC (Key-Word-In-Context) Corpus Concordancer
- **Problem Solved:** Researchers often forget *why* they approved a subtle Turkish translation (`ataşman` vs `bağlantı` vs `tutunma`) or *which* paper introduced a variant symbol. Currently, provenance stores bare span offsets or row numbers with no cross-document concordance view.
- **Concrete Concept:** An opt-in local KWIC concordancer attached to each Concept detail drawer in `/library` that indexes **only short sentence-bounded evidence citations** (never full copyrighted manuscripts unless explicitly retained) across retained runs and promoted staging receipts — showing side-by-side EN/TR real usage examples with year, discipline tag, and approval decision rationale.
- **Multi-Disciplinary Scenario:** A cardiology editor checks `"shear stress"` in `/library` and immediately sees 4 concise context sentences proving `"kayma gerilimi"` is standard in biomedical fluid mechanics whereas `"kesme gerilimi"` appears in structural materials engineering.

---

### `TF2-N-004` — Modular Scientific Domain Profile Packs (Replacing Hardcoded Periodontology)
- **Problem Solved:** `candidate-quality.ts:214-225` hardcodes periodontology/dentistry stems and `ExtractionWorkspace.tsx:199` defaults every session to `'Periodontology / dentistry'` (`TF2-F-016`).
- **Concrete Concept:** Decouple TermForge's candidate scorer, stopword filters, notation locks, and AI review prompts into pluggable, transparent JSON **Domain Profile Packs**:
  - `General Science (Neutral Default)`
  - `Biomedical, Molecular & Clinical Sciences`
  - `Dentistry & Periodontology`
  - `Physics, Chemistry & Materials Engineering`
  - `Social Sciences, Law & Humanities`
  - Plus **User Custom Domain Profiles** stored alongside preferences.
- **Value:** Makes TermForge genuinely multi-disciplinary while *improving* dental/periodontal precision when the dental pack is explicitly selected.

---

### `TF2-N-005` — Dedicated Web Worker Local `EmbeddingGemma 2` & Background Incremental Semantic Index
- **Problem Solved:** `transformers-embeddinggemma2.ts` runs single-threaded on the main UI thread (`wasm.proxy = false`, `TF2-F-020`), freezing clicks/typing on non-WebGPU laptops during index refreshes.
- **Concrete Concept:** Move ONNX/Transformers.js inference into a dedicated browser Web Worker with cancellable chunked job queues, progress bar in the header status popover, automatic idle-time incremental indexing when concepts change, AND wire the resulting hybrid RRF index directly into **Per-Packet AI Neighbor Selection** (`TF2-I-016`).
- **Value:** Turns local embeddings from an isolated technical demo into an always-smooth, invisible intelligence layer accelerating Global Search, Staging duplicate discovery, AND AI token efficiency simultaneously.

---

### `TF2-N-006` — Citation-Safe Literature Mining (BibTeX / RIS / Zotero Abstract Batch Intake)
- **Problem Solved:** Researchers manage hundreds of papers in Zotero/Mendeley/EndNote as `.bib` or `.ris` files containing structured titles, abstracts, DOIs, keywords, and publication years — none of which require fragile PDF parsing.
- **Concrete Concept:** A deterministic, zero-dependency local `.bib` / `.ris` parser in Discover that ingests a folder of 50–200 abstracts as a bounded corpus, extracts high-consensus multi-document terminology (ranking terms by **Document Frequency × C-Value** across papers), and attaches exact **DOI / BibTeX citekey provenance** to every discovered concept!
- **Multi-Disciplinary Scenario:** A materials scientist exports 80 Zotero entries on solid-state electrolytes (`.bib`), drops the file into Discover, and extracts a ranked bilingual candidate list with exact DOI provenance in <3 seconds — 100% locally.

---

### `TF2-N-007` — Unified Cross-Store Global Search (`Cmd/Ctrl+K`) with Scoped Filters & Smart Saved Views
- **Problem Solved:** `Cmd/Ctrl+K` currently searches only Canonical Lexicon & Phrasebank; users cannot jump directly to a term sitting in an active Staging Collection or awaiting approval in the Review Inbox (`TF2-J-007`).
- **Concrete Concept:** Add explicit, visually badged scope chips inside the `Cmd/Ctrl+K` command palette: `[Canonical Lexicon (default)]`, `[Phrasebank]`, `[+ Staging (Preparatory)]`, `[+ Review Inbox (Pending)]` — preserving strict non-authoritative visual separation (`ST-01`, `G04-STAGING-STORAGE-CONTRACT.md` §1: Staging stays OFF by default in canonical search and clearly labeled "Preparatory / Not Canonical" when toggled on). Pair with saved smart filter views in `/library` (e.g., `"Missing TR"`, `"Deprecated Terms"`, `"Unverified AI Proposals"`, `"Protected Symbols"`).

---

### `TF2-N-008` — Local-First Canonical Time-Machine: Visual Revision Diff & Guided Selective Rollback
- **Problem Solved:** Every canonical batch already writes immutable `snapshot.batches` and `snapshot.audit` entries, yet users can only inspect raw logs or perform an all-or-nothing full-database backup restore (`BackupPanel`).
- **Concrete Concept:** A **Revision History & Visual Diff Explorer** in `/library` / `/exchange` that lets a researcher inspect any past commit batch (`Rev 47 → Rev 48`), view added/modified expressions and metadata side-by-side, and generate a **safe inverse compensating `ChangePayload`** (routed through `proposeChange` → `ChangeApprovalDialog` → `applyChange`) to undo a single mistaken promotion batch without wiping later work!
- **Value:** Dramatically raises researcher confidence when running large AI or Staging promotions while preserving append-only audit integrity.

---

### `TF2-N-009` — Cross-Manuscript Terminology Drift Detector (Thesis / Multi-Paper Series Audit)
- **Problem Solved:** Academic editors, PhD candidates, and multi-paper research teams frequently translate or spell the same concept three different ways across Chapter 1, Chapter 3, and the Journal Abstract (`"inflamatuar"` vs `"enflamatuvar"` vs `"yangısal"`; `"flow cytometry"` vs `"akış sitometrisi"` vs `"akım sitometrisi"`).
- **Concrete Concept:** A **Multi-Document Consistency Matrix** inside Academic Studio (`/writing-qa`) that accepts 2–10 manuscript sections/chapters locally and outputs a concept-by-document grid highlighting **intra-project surface drift** (where the same canonical concept appears under conflicting preferred/alternative/deprecated surfaces across chapters), plus one-click export of a "Terminology Consistency Report (Markdown/CSV)" for co-authors or peer reviewers.

---

### `TF2-N-010` — Bilingual Academic Style & Journal Target Profile Packs (IMRaD + Reporting Guidelines)
- **Problem Solved:** Currently WP05 editorial rules are manually authored one-by-one. Academic editors repeatedly check the same journal/guideline conventions (AMA/APA/ICMJE/CONSORT/PRISMA/STROBE terminology hygiene, British vs American spelling consistency, Turkish TDK scientific spelling pitfalls such as `enflamasyon`/`inflamasyon`, `standart`/`standard`, `parametre`).
- **Concrete Concept:** Ship opt-in, inspectable, deterministic **Academic Editorial Profile Packs** (e.g., `Biomedical English — ICMJE / AMA Hygiene`, `Turkish Academic Scientific Orthography — EN/TR Calque Watch`, `Clinical Trial Reporting Terminology Checklist`) that plug directly into existing WP05/WP06 rules with zero AI calls and zero auto-rewriting (preserving `REJ-02`).

---

### `TF2-N-011` — Signed Portable Lab Domain Packs & Peer-Review Diff Bundles
- **Problem Solved:** A principal investigator or senior bilingual editor who spends 6 months curating 1,500 domain concepts has no safe way to share *just* the Oncology subset with a PhD student or receive proposed edits back without sharing their entire private backup.
- **Concrete Concept:** Export any filtered subset of `/library` as a **SHA-256-signed `termforge-domain-pack-v1.json`** (containing only canonical concepts, expressions, definitions, and non-private provenance — zero personal notes/backups/audit logs). A colleague imports the pack directly into **Staging Collections**, reconciles diffs against their own Lexicon, and returns a small signed **Peer Review Patch** (`termforge-review-diff-v1.json`) for human-approved selective merge.
- **Value:** Enables real multi-researcher scientific collaboration **without** requiring a centralized cloud server, user accounts, or database hosting!

---

### `TF2-N-012` — Offline-First Installable PWA + Optional Local Companion Folder Sync (File System Access API)
- **Problem Solved:** Browser IndexedDB can be evicted by OS storage pressure or accidental browser profile resets ("Clear site data"), creating persistent anxiety for researchers investing hundreds of hours in a canonical Lexicon (and echoing the historical suspected Owner storage loss noted in `CURRENT-STATE.md`).
- **Concrete Concept:**
  1. **Installable Offline PWA** (manifest + versioned static asset caching for offline reading/QA on flights/conferences — explicitly excluding external AI endpoints and auth tokens).
  2. **Opt-In Local Auto-Snapshot Mirror** using the browser File System Access API (on supported Chromium/Brave browsers) or the existing loopback local server (`scripts/dev.mjs`), allowing the user to pick a local folder (e.g., `~/TermForge-Backups/` synced via iCloud/Dropbox/Git) where every approved canonical commit automatically writes a verified SHA-256 `termforge-backup-revN.json` snapshot — eliminating browser-eviction data loss forever!

---

## 3. Explicitly Rejected & Deferred Ideas (`TF2-R-001` – `TF2-R-008`)

Discipline matters as much as creativity. The following superficially appealing ideas were evaluated and **explicitly rejected or deferred**:

| ID | Considered Idea | Disposition | Concrete Scientific / Engineering Rationale |
|---|---|---|---|
| **TF2-R-001** | **Recreate `StagingCollectionsWorkspace.tsx` (`SUG-01`) or `staging-collections-store.ts` (`SUG-02`) from Scratch** | **REJECTED** | Both already exist (3,669 LOC + 2,834 LOC) with passing G04/G05 test contracts. Rewriting from scratch wastes cycles and risks regressing forbidden-key guards, CAS, and E2E hooks; fix and decompose in-place instead. |
| **TF2-R-002** | **Confidence-Threshold Auto-Commit of AI Proposals (e.g., "Auto-accept ≥ 95% confidence")** | **REJECTED** | LLM self-reported confidence is poorly calibrated on specialized bilingual nomenclature (`p53/P53`, `pH/PH`, Turkish calques). Violates `AI-09`/`AI-11` and destroys canonical integrity. Use bulk human review tables + Decision Memory (`AI-18`) instead. |
| **TF2-R-003** | **Automatic One-Click Manuscript Auto-Rewrite ("Fix All" in Academic Studio)** | **REJECTED** *(Reaffirms `REJ-02`)* | Blind text replacement in agglutinative Turkish breaks vowel harmony, case suffixes, and syntactic agreement; in scientific English it risks corrupting statistical/clinical meaning. Advisory-only + copyable suggestion snippets remain essential. |
| **TF2-R-004** | **Hosted Multi-Tenant Cloud SaaS Backend / Mandatory Account Login** | **REJECTED (Near/Mid-Term)** | Undermines TermForge's core privacy promise (unpublished manuscripts & proprietary glossaries stay local), adds GDPR/HIPAA/IRB compliance burdens, and introduces server hosting costs. Signed Lab Domain Packs (`TF2-N-011`) + Local Folder Mirror (`TF2-N-012`) deliver 90% of collaboration/durability value at 0% cloud-privacy risk. |
| **TF2-R-005** | **Hosted Google AI Studio ChatGPT OAuth Proxy / Token Forwarding** | **REJECTED** | Violates OpenAI SIWC loopback/origin contract and `AI-03`/`P0` security boundaries. Local SIWC must remain strictly loopback-only (`http://127.0.0.1:3000`); hosted Studio uses separately authorized Gemini or offline Manual Packets. |
| **TF2-R-006** | **Merge All 5 IndexedDB Stores into One Monolithic Database** | **REJECTED** *(Extends `REJ-04`)* | Conflating canonical Lexicon with unverified Staging rows, ephemeral AI Inbox receipts, rhetorical Phrasebank, and derived Embedding vectors destroys canonical backup cleanliness and recovery isolation. Fix cross-store transaction/freshness mechanics instead (`TF2-I-005`, `TF2-I-012`). |
| **TF2-R-007** | **Fine-Tune Custom LoRA/SLM Model on Researcher Decisions (`AI-18`)** | **DEFERRED / REJECTED** | Heavyweight, non-deterministic, GPU-dependent, and impossible to audit or retract individual decisions. TermForge's planned **advisory Decision Memory** (structured retrieval of prior human accept/reject/edit rationales injected selectively into prompts) achieves superior auditability and instant retractability at zero training cost. |
| **TF2-R-008** | **Built-in "Ask AI" General Chatbot Sidebar Across All Pages** | **REJECTED** | Generic chat sidebars encourage hallucinated ad-hoc advice disconnected from structured provenance, consent digests, and field-level diffs. Keep AI strictly task-bound, inspectable, and grounded inside `<TerminologyAiReviewWorkbench>` and Writing QA Advisory. |

---

*Next report:* [08 — Prioritized Roadmap, Historical Traceability Crosswalks, Owner Decisions, and Six-Cycle Refinement Review](./08-prioritized-roadmap-traceability-and-six-cycle-review.md)
