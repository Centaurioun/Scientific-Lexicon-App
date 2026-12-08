# 01 — Current Product, Codebase Inventory, and Audit Coverage (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Target Application:** TermForge (`Centaurioun/Scientific-Lexicon-App`)
- **Methodology:** Independent, first-principles full-product static audit of the actual workspace snapshot (zero code/config/test mutations; zero live external AI calls; zero model downloads; zero private Owner data).
- **Primary Evidence Classes Used Here:** `CONFIRMED-SOURCE`, `HISTORICAL-REPORT`, `COVERAGE-GAP / NOT-RUN`, `INTENTIONAL-RESTRICTION`.

---

## 1. Executive Summary of What TermForge Currently Is

TermForge is a **local-first, bilingual (English/Turkish), concept-oriented scientific terminology and academic writing intelligence workbench** built on Next.js App Router (TypeScript + React) with client-side IndexedDB (Dexie) persistence, deterministic NLP/morphology engines, an opt-in local ONNX embedding runtime (`EmbeddingGemma 2`), and multi-provider generative AI review routes (`ChatGPT Sign-In / API`, `Gemini Studio / API`, `Claude API`, plus offline Manual Packet mode).

What began in WP01–WP07 as a 7-workspace deterministic terminology library has expanded across `UXP-00..07`, `FC01..10`, `TF-OU-01 (B01–B07)`, and `TF-AI-01 (P0, G01–G05)` into a **137,060-LOC TypeScript application across 251 source files and 205 test files (~49,361 LOC, ~731 test cases)**. That rapid vertical expansion delivered substantial genuine capability — canonical v2 concept lifecycle, `tr-morph-v2` Turkish nominal morphology, academic Markdown parsing (`md-academic-v1`), local hybrid RRF retrieval, global search (`Cmd/Ctrl+K`), a shared terminology AI review engine, an opt-in Review Inbox (`termforge-review-inbox-v1`), and an independent G04/G05 Staging Collections & Selective Promotion workbench (`termforge-staging-v1`).

Simultaneously, the product now exhibits **severe structural sprawl, duplicated UI monoliths, subtle cross-store & OAuth state defects, and researcher-hostile operational friction**:
1. **42 source files exceed 1,000 LOC** and **9 exceed 2,000 LOC**, led by a 5,732-LOC monolithic localization catalog (`477 KB`) and three duplicated AI review panels totaling **8,581 LOC**.
2. **Five separate IndexedDB databases** (`termforge-library-v1`, `termforge-phrasebank-v1`, `termforge-derived-semantic-v1`, `termforge-review-inbox-v1`, `termforge-staging-v1`) plus server-RAM OAuth sessions create complex cross-store revision/staleness interactions where several critical invariants silently break.
3. **Real-world academic friction remains acute:** DOCX and PDF manuscripts remain blocked/unsupported (`extraction.ts:240-242`), real-user CSV/TSV uploads fail closed via SHA-256 fixture allowlist (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`), Turkish analysis (`/turkish`) is a read-only silo with zero curation handoff, and periodontology/dentistry heuristics are hardcoded into the generic candidate scorer (`candidate-quality.ts:214-225, 311-312`).

---

## 2. Cryptographic Baseline Fingerprint of the Audited Workspace

Because `.git` is absent in this sandboxed Google AI Studio workspace (`NO_GIT_DIR`), exact source identity was captured cryptographically via deterministic SHA-256 hashing over all first-party files (excluding `node_modules`, `.next`, `.aistudio`, and generated caches) prior to authoring any report.

| Scope | File Count | Total LOC | SHA-256 Fingerprint (`CONFIRMED-SOURCE`) | Notes |
|---|---:|---:|---|---|
| **All first-party workspace files (baseline)** | **720** | — | `d1df3e2ab97c8c88341edb503b0518596875a113c1408dedcb95481af2224e62` | Includes pre-existing `RESEARCH-ASSIGNMENT.md` & `ARCHITECT-RESEARCH-DESIGN.md` |
| **All non-report files (zero-mutation anchor)** | **718** | — | `c06247533c79e58663b47e1b6e4dfc565decdf9b1e9688bd1ae253c68b3b4da9` | Must match identically before and after `TF-RESEARCH-02` |
| `src/` | 251 | 137,060 | `d6e783dac64bf74ea97a79f54defa94abaef4c33e248113cf0a4fc2f0591417c` | 42 files ≥ 1,000 LOC; 9 files ≥ 2,000 LOC |
| `tests/` | 205 | 49,361 | `2d1015dbb5c56384bf27c1d1e96d9c1cf6cc264338f55eb1f7e068e81a33f822` | 135 unit, 58 e2e, 8 browser, 1 qualification, 3 fixtures (~731 cases) |
| `scripts/` | 3 | — | `5fcfb955336b178bcc7b6ab877bb60452cfc86691a65f0f62cd91160ce1125ac` | `dependency-gate.test.mjs`, `dev.mjs`, `local-model-dev.mjs` |
| `.github/` | 1 | — | `506670b2a1157cb44a6f5cef4e4f82fd1a155310b7c54f6c054a7800c20c794b` | Native Linux qualification workflow |
| `docs/` (baseline) | 245 | — | `a768bf8a89b95ae7c92391283cea6681f3a5ae1873a624229104f66b9b41ec9d` | Includes `RESEARCH-ASSIGNMENT.md` (`b8aaad6c...`) & `ARCHITECT-RESEARCH-DESIGN.md` (`330a79d4...`) |
| Root config & manifests | 15 | — | Included in `NON_REPORT_SHA256` | `package.json`, `bun.lock` (no `package-lock.json`), `next.config.ts`, `tsconfig.json`, `AGENTS.md`, `README.md`, etc. |

**Historical reference comparison (`HISTORICAL-REPORT`):** The assignment brief references published G05 commit `68eed47ce406ea56b478a92948e5590624297053` and notes that `FINAL-INTEGRATED-DELIVERY-REPORT.md` might exist. Direct filesystem inspection (`CONFIRMED-SOURCE`) establishes that **`FINAL-INTEGRATED-DELIVERY-REPORT.md` does NOT exist in this workspace** (the closest historical files are `docs/evaluation/FINAL-INTEGRATED-REVIEW-REPORT.md` from WP07 and `docs/overhaul/FINAL-FUNCTIONAL-REPORT.md` from FC-B10). All G04 and G05 source modules (`staging-collections-store.ts`, `staging-reconciliation.ts`, `staging-ai-review.ts`, `staging-promotion.ts`, `StagingCollectionsWorkspace.tsx`, `StagingPromotionAndAiPanel.tsx`) **are present** in this workspace.

---

## 3. Product Purpose, Target Personas, and Jobs-to-be-Done (JTBD)

TermForge serves researchers, bilingual academic editors, and scientific translators working across English and Turkish scholarly literature (with biomedical/periodontology as initial validation fixtures, not an architectural ceiling).

| Job ID | Core Researcher Job-to-be-Done | Primary Current Route(s) | Current Maturity Assessment (`CONFIRMED-SOURCE`) |
|---|---|---|---|
| **JTBD-1** | **Discover terminology from manuscripts/corpora** without losing exact scientific notation (`p53`, `TNF-α`, `pH`, `Ca²⁺`) | `/extraction` | **Partial:** Strong S1/S2 extraction + Staged Cart + AI Review, but DOCX/PDF blocked, `pH`/`pKa`/`kDa` misclassified as noise, and dentistry bias baked into scoring. |
| **JTBD-2** | **Curate, evolve & audit a canonical bilingual Lexicon** with full provenance, safe rollback, and AI-assisted gap filling | `/library`, `/enrichment` | **Strong core, fragmented UX:** Canonical v2 + Review Inbox + Saved Lexicon AI work, but `/enrichment` duplicates `/library` AI review and `SavedLexicon` AI is blind to sibling concepts. |
| **JTBD-3** | **Prepare, reconcile & selectively promote external glossaries/tables** (up to 2,000+ rows) safely without corrupting the Lexicon | `/exchange` (Staging sub-tab) | **High capability, critical G05 closure defects:** Buried 2 tabs deep inside `/exchange`; real CSV/TSV uploads fail closed; AI rejection wipes Layer 2 working values; backup proof & per-batch approval bypassed. |
| **JTBD-4** | **Audit EN/TR manuscripts & translations** for terminology consistency, house-style rules, and rhetorical phrasing | `/writing-qa`, `/phrasebank` | **Strong foundation, UX friction:** Bilingual morphology bridge & `md-academic-v1` work, but whole-manuscript IMRaD auto-segmentation is still missing (`F-06`) and 6 `window.confirm` calls break iframes. |
| **JTBD-5** | **Analyze Turkish scientific morphology & inflected term coverage** | `/turkish` | **Read-only silo:** `tr-morph-v2` is strong, but zero handoff exists to curate/stage discovered Turkish terms into the Lexicon. |
| **JTBD-6** | **Connect personal AI accounts or local embeddings safely** with transparent consent, privacy, and zero silent billing | `/settings`, `/api/ai-*` | **High friction & subtle bugs:** SIWC OAuth pending-attempt deadlock (409), wrong post-OAuth tab landing, model-binding drift, Gemini silent truncation, placeholder API-key false-positive status. |

---

## 4. Complete Route, Navigation, and API Surface Map

### 4.1 User-Facing Routes (`src/app/**/page.tsx`, 9 Active Routes)

| Route | Workspace Component(s) | Top-Nav Visibility (`AppHeader.tsx`) | Primary Responsibility | Key Overlap / Friction |
|---|---|---|---|---|
| `/` | Home (`src/app/page.tsx`) | Brand link | Overview cards & workspace launchpad | Surfaces 6 primary hubs; hides `/turkish` & `/enrichment` depth |
| `/extraction` | `ExtractionWorkspace.tsx` (2,639 LOC) + `AiReviewPanel.tsx` (3,992 LOC) | Primary Hub ("Discover") | Document paste/MD/TXT intake, S1/S2 extraction, Staged Curation Cart, Discover AI Review | Monolith; DOCX/PDF blocked; dentistry default domain |
| `/library` | `LibraryWorkspace.tsx` + `SavedLexiconAiReviewPanel.tsx` (2,513 LOC) | Primary Hub ("Lexicon") | Canonical v2 CRUD, concept merge/archive, Saved Lexicon AI Review, Review Inbox | 3rd copy of AI Review UI; sibling-blind AI packets |
| `/writing-qa` | `WritingQaWorkspace.tsx` | Primary Hub ("Academic Studio") | Single-document & bilingual paired QA, editorial profiles, optional AI advisory | Hardcoded EN checkboxes; 4 `window.confirm` calls; no IMRaD auto-split |
| `/phrasebank` | `PhrasebankWorkspace.tsx` + `PhrasebankWorkspacePanels.tsx` | Primary Hub ("Phrasebank") | Academic phrasebank discovery, rhetorical move tagging, editorial rule management | Durable store exists, 1 `window.confirm`, isolated from Writing QA |
| `/exchange` | `ExportWorkspace.tsx` + `DataOperationsPanel.tsx` + `StagingCollectionsWorkspace.tsx` (3,669 LOC) + `StagingPromotionAndAiPanel.tsx` (2,076 LOC) + `BackupPanel.tsx` + `QualityInspectorPanel.tsx` | Primary Hub ("Data Management") | Import/export, Staging Collections (G04/G05), Canonical Backup/Restore, Quality Inspector | Eagerly mounts ALL hidden tabs (`display:none`); Staging buried 2 clicks deep; 29 internal jargon strings |
| `/settings` | `SettingsWorkspace.tsx` + `AiConnectionSettingsPanel.tsx` + `LocalChatgptConnectionCard.tsx` + Local Model panel | Primary Hub ("Settings") | UI language (EN/TR), AI provider setup (SIWC/API), local EmbeddingGemma 2 install/cache | Hardcodes `section = 'general'` on mount, hiding `?chatgpt=...` OAuth callback banners |
| `/turkish` | `TurkishWorkspace.tsx` | Secondary / indirect | Read-only Turkish morphology (`tr-morph-v2`) & exact lexicon match explorer | 100% read-only silo; brittle Turkish error string matching; 1 `window.confirm` |
| `/enrichment` | `EnrichmentWorkspace.tsx` | Secondary / legacy (WP04) | Gap-based enrichment tasks & legacy enrichment AI flow | Largely superseded by `/library` Saved Lexicon AI Review (G02) |

### 4.2 Server API Routes (`src/app/api/**` & `src/app/auth/**`)

| Endpoint | Purpose | Auth / Session Boundary | Confirmed Risks (See Report 02 & 04) |
|---|---|---|---|
| `GET /api/ai-review/status` | Reports provider availability, SIWC session status, caller-auth state | Server RAM + env inspection | Reports `configured: true` for placeholder `MY_GEMINI_API_KEY` (`TF2-F-012`) |
| `POST /api/ai-review/gemini` | Gemini Studio / Gemini API terminology review | Caller-auth header / server env | Silent partial-JSON salvage on `MAX_TOKENS`/`SAFETY` truncation (`TF2-F-004`) |
| `POST /api/ai-review/chatgpt` | ChatGPT SIWC (plan) or OpenAI API key terminology review | SIWC cookie + RAM session OR API key | Plan mode ignores `parsed.data.modelId` (`TF2-F-003`); API key uses 30s timeout & fragile `output[0].content[0].text` (`TF2-F-005`) |
| `POST /api/ai-review/claude` | Anthropic Claude API terminology review | API key header/session | Inherits 30s timeout vs 90s/180s (`TF2-F-005`) |
| `POST /api/writing-qa/advisory` | Generative AI advisory for Academic Studio | Multi-provider dispatch | Allows any catalog `payload.modelId` once any `selectedModelId` exists (`TF2-F-003`) |
| `POST /api/ai-auth/chatgpt/start` | Initiates local loopback ChatGPT OAuth (PKCE) | Local-only loopback + opt-in env flag | 409 deadlock when `pendingAuthorization` is abandoned (`TF2-F-001`) |
| `GET /auth/callback` | Completes OAuth code exchange & redirects to `/settings?chatgpt=...` | HttpOnly session cookie + state/PKCE | Redirect lands on `section='general'` where feedback card is unmounted (`TF2-F-002`) |
| `POST /api/ai-auth/chatgpt/test` | Synthetic live test & model selection | Local SIWC session | Mutates `selectedModelId` without bumping `credentialEpoch` (`TF2-F-003`) |
| `POST /api/ai-auth/chatgpt/disconnect`, `/models`, `/select-model` | Disconnect, refresh account catalog, pick model | Local SIWC session | `refreshModels()` omits `refreshProviderStatus()`; Disconnect hidden while pending (`TF2-F-001`, `TF2-F-012`) |
| `GET /api/local-model/*` | Loopback-only local ONNX asset bridge (`~/embeddinggemma-2-onnx`) | Loopback host check | Honest local-only isolation; main-thread single-threaded WASM fallback (`TF2-F-020`) |

---

## 5. Multi-Store Persistence Topology & Architectural Complexity

TermForge currently maintains **five independent IndexedDB databases** plus **server-side RAM OAuth state** and **browser session RAM**:

```text
+--------------------------------------------------------------------------------------------------+
|                                 TERMFORGE CLIENT & SERVER STATE                                  |
+--------------------------------------------------------------------------------------------------+
| [Browser IndexedDB — 5 Separate Databases]                                                       |
|   1. termforge-library-v1          (Dexie) Canonical v2 Lexicon (concepts, expressions, audit)   |
|   2. termforge-phrasebank-v1       (Dexie) Academic phrasebank & editorial profiles              |
|   3. termforge-derived-semantic-v1 (Dexie) Opt-in derived EmbeddingGemma 2 vector cache          |
|   4. termforge-review-inbox-v1     (Dexie) Opt-in AI Review Inbox receipts & coverage            |
|   5. termforge-staging-v1          (Dexie) Opt-in G04/G05 Staging Collections & rows (SUG-02)    |
|                                                                                                  |
| [Browser RAM / Ephemeral State]                                                                  |
|   - Active Extraction Run & Staged Curation Cart                                                 |
|   - Staging Layer 4 AI Proposals (`ramEvaluationsByRowId` — currently leaks across collections!) |
|   - AI Session Store (caller token, provider status badges, sessionEpoch)                        |
|                                                                                                  |
| [Next.js Server RAM (Local Loopback Only)]                                                       |
|   - SIWC OAuth sessions (`siwc-session-store.ts`): tokens, credentialEpoch, pendingAuthorization |
+--------------------------------------------------------------------------------------------------+
```

### Top 12 Largest Source Files (`CONFIRMED-SOURCE`, 31,676 LOC = 23.1% of all `src/`)

| Rank | File Path | LOC | Subsystem | Structural Diagnosis |
|---:|---|---:|---|---|
| 1 | `src/i18n/locale-catalog.ts` | 5,732 | i18n | Monolithic 477 KB bundle (2,843 EN / 2,843 TR keys) loaded eagerly; coexists with 2 other inline i18n systems |
| 2 | `src/features/extraction/AiReviewPanel.tsx` | 3,992 | Discover AI | Largest UI component; duplicates 70%+ of queue/consent/field-table logic with Saved Lexicon & Staging panels |
| 3 | `src/features/exchange/StagingCollectionsWorkspace.tsx` | 3,669 | Staging (`SUG-01`) | Mixes collection CRUD, intake fixtures, column mapping, reconciliation table, 5-layer inspector, and G05 host |
| 4 | `src/adapters/storage/staging-collections-store.ts` | 2,834 | Staging (`SUG-02`) | Sound allowlist/forbidden-key design, but non-transactional `readAll()` & `O(N_total)` write amplification |
| 5 | `src/features/extraction/ExtractionWorkspace.tsx` | 2,639 | Discover | Mixes document intake, S1/S2 results, Staged Cart, retained provenance, and AI host |
| 6 | `src/features/library/SavedLexiconAiReviewPanel.tsx` | 2,513 | Lexicon AI | 2nd duplicated AI review monolith |
| 7 | `src/application/shared-terminology-review.ts` | 2,408 | Shared AI | Core shared review engine; contains batch-split & `opId`-collision defects (`TF2-F-006`) |
| 8 | `src/features/exchange/StagingPromotionAndAiPanel.tsx` | 2,076 | Staging G05 | 3rd duplicated AI review monolith + selective promotion executor |
| 9 | `src/application/discover-ai-review.ts` | 2,000+ | Discover AI | Packet planner & coverage; `unknownCount` double-count & packet 2..N context loss (`TF2-F-011`) |
| 10 | `src/app/globals.css` | 1,822 | Styling | Zero dark mode; 21 inconsistent `@media` breakpoints |
| 11 | `src/application/staging-promotion.ts` | 1,618 | Staging G05 | Promotion planner & receipt recovery; AI-reject wipes working values; crash-recovery dead-end (`TF2-F-007`, `TF2-F-008`) |
| 12 | `src/application/staging-reconciliation.ts` | 1,553 | Staging G04 | Local matcher & stale detector; global `libraryRevision` cascade (`TF2-F-007`) & ID mismatch (`TF2-F-009`) |

---

## 6. Audit Coverage Matrix & Explicit Verification Boundaries

### 6.1 Codebase & Documentation Coverage Summary

| Area | Total Files | Inspection Method | Depth & Key Artifacts Examined |
|---|---:|---|---|
| **App Shell, Config & Routing** (`src/app/`, `src/components/`, `next.config.ts`) | 28 | Direct full read + programmatic scan | `AppHeader.tsx`, `SettingsWorkspace.tsx`, `globals.css`, `locale-catalog.ts` (full programmatic key audit), all `/api/*` & `/auth/callback` routes |
| **AI Providers, SIWC & Transport** (`src/server/siwc/`, `src/application/ai-*`, `src/app/api/ai-*`) | 24 | Direct full read | `siwc-core.ts`, `siwc-runtime.ts`, `siwc-session-store.ts`, `ai-provider-transport.ts`, `ai-session-store.ts`, all `ai-review/*` & `ai-auth/chatgpt/*` routes |
| **Shared Review, Inbox & Staging Core** (`src/application/*review*`, `*staging*`, `src/domain/*`) | 29 | Direct full read | `shared-terminology-review.ts`, `discover-ai-review.ts`, `saved-lexicon-review.ts`, `review-inbox.ts`, `staging-reconciliation.ts`, `staging-ai-review.ts`, `staging-promotion.ts`, `staging-collections.ts`, `duplicate-policy.ts`, `processing-limits.ts` |
| **Storage Adapters & Semantic Index** (`src/adapters/storage/`, `src/adapters/local-model/`) | 16 | Direct full read | `dexie-library.ts`, `review-inbox-store.ts`, `staging-collections-store.ts` (`SUG-02`), `derived-semantic-index.ts`, `transformers-embeddinggemma2.ts`, `hybrid-retrieval.ts`, `backup.ts` |
| **NLP, Morphology & Writing QA** (`src/application/extraction.ts`, `candidate-*`, `turkish-*`, `writing-qa-*`) | 22 | Direct full read | `extraction.ts`, `scientific-candidates.ts`, `candidate-quality.ts`, `turkish-morphology.ts`, `writing-qa-engine.ts`, `writing-qa-bilingual.ts`, `writing-qa-editorial.ts`, `markdown.ts` |
| **Feature Workspaces (UI/UX)** (`src/features/**`) | 98 | Direct read of all primary workspaces + programmatic audit across all 98 files | `ExtractionWorkspace.tsx`, `AiReviewPanel.tsx`, `LibraryWorkspace.tsx`, `SavedLexiconAiReviewPanel.tsx`, `StagingCollectionsWorkspace.tsx` (`SUG-01`), `StagingPromotionAndAiPanel.tsx`, `ExportWorkspace.tsx`, `WritingQaWorkspace.tsx`, `EnrichmentWorkspace.tsx`, `TurkishWorkspace.tsx`, `ReviewInboxProvider.tsx`, `AiConnectionSettingsPanel.tsx`, `LocalChatgptConnectionCard.tsx` + full scan for `window.confirm`, jargon, `localeCompare`, breakpoints |
| **Test Suite** (`tests/**`) | 205 | Full programmatic inventory + direct read of key suites | 135 unit, 58 e2e, 8 browser, 1 qualification, 3 fixtures (~731 cases); direct inspection of `siwc-runtime.test.ts`, `tf-ai-01-g04-staging-collections-idb.spec.ts`, and all 19 TF-AI-01/SIWC test filenames & patterns |
| **Historical Specs, Handoffs & Prior Research** (`docs/**`) | 245 | Direct read of authoritative baselines + programmatic ID extraction | `RESEARCH-ASSIGNMENT.md`, `ARCHITECT-RESEARCH-DESIGN.md`, `TF-RESEARCH-01` (`README`, Docs `02`, `05`, `06`), `OWNER-REQUIREMENTS.md`, `DELIVERY-REGISTER.md`, `P0-PARTIAL-HANDOFF-2026-12-08.md`, `G04-STAGING-STORAGE-CONTRACT.md`, `G05-STAGING-REVIEW-PROMOTION.md`, `CURRENT-STATE.md`, `OWNER-USABILITY-01.md` |

### 6.2 Explicit Verification Boundaries (`COVERAGE-GAP / NOT-RUN` & `INTENTIONAL-RESTRICTION`)

To uphold absolute evidentiary honesty under the documentation-only contract:
1. **No test suites or production builds were executed** (`npm test`, `npm run test:e2e`, `npm run build`, `npm run typecheck`) during this audit to avoid mutating build artifacts, lockfiles, or cache directories (`COVERAGE-GAP / NOT-RUN`). Any cited CI pass counts (e.g., 607 units / 105 E2E in TF-OU-01 or 29/29 SIWC unit tests in P0) are tagged `HISTORICAL-REPORT`.
2. **No live external AI provider calls, real ChatGPT OAuth flows, or real ONNX weight downloads** were executed (`INTENTIONAL-RESTRICTION`). Live Discover latency/timeout telemetry from P0 (e.g., 17.9s small run vs ~85s–150s failure on 120 groups) is tagged `HISTORICAL-REPORT` and paired with `CONFIRMED-SOURCE` transport/packet root-cause analysis.
3. **No real Owner manuscripts, glossaries, or private files** were inspected or touched (`INTENTIONAL-RESTRICTION`).
4. **Gate status unchanged:** `G1` (new file formats DOCX/PDF), `G4` (real-data readiness), `G5` (independent scientific holdout validation), and `G6` (release authorization) remain strictly **NOT PROMOTED / NOT AUTHORIZED** by this research.

---

*Next report:* [02 — Defects, Root Causes, and Concrete Remediation](./02-defects-root-causes-and-remediation.md)
