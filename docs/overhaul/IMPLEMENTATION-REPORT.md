# TermForge — Consolidated Overhaul Implementation Report (OP01a–OP08)

- **Assignment**: Complete Consolidated TermForge Unified Design D & Functional Overhaul (`OP01a`–`OP08`)
- **Repository**: `Centaurioun/Scientific-Lexicon-App` (Branch: `main`)
- **Authoritative Handoff Commit**: `31408c524bc11bf140201e18b10d5b21925330d0` (Application source baseline: `fc6d6cd13172ba62add39f385479a762562d4e91`)
- **Design System Baseline**: Unified Design D (`DESIGN-TOKENS.json` `D-v1`, Figma `3oaIFibjUuWFi20ifpwWSx`, 22 preview frames)
- **Completion Date**: 2026-12-02
- **Gate Status**: Local AI Studio workspace build & verification **PASSED**. Independent native CI qualification (`npm ci`, `npm run test:gate`, full Playwright E2E) **PENDING**. **G4 NOT READY · G5 NOT ESTABLISHED · G6 NOT APPROVED · DOCX/PDF EXCLUDED**.

---

## 1. Executive Summary & All 15 Implementation Stages (OP01a–OP08)

All 15 internal stages defined in `docs/overhaul/CONSOLIDATED-IMPLEMENTATION.md` and `docs/overhaul/IMPLEMENTATION-ROADMAP.md` were implemented directly on the production TermForge codebase (no parallel demo app, no modified dependencies/lockfiles/CI workflows):

| Stage | Scope | Status | Key Outcome |
|---|---|---|---|
| **OP01a** | Shell & Design Tokens | Complete (Verified Locally) | Applied Unified Design D tokens (`#F4F6F2` warm canvas, `#22634C` botanical primary, `#1E382F` ink, `#8A5A20` warning), 4-hub header (`Discover`, `Lexicon`, `Academic Studio`, `Data Management`), task-oriented Home overview (`Work with scientific language`), and `.sr-only` / `.stack-xs` layout utilities. |
| **OP01b** | Shared Document Session | Complete (Verified Locally) | Extended RAM-only `DocumentContextProvider` & `session-run-store.ts` to share active document, layout mode (`research` / `reading` / `ai-assistance`), group/occurrence selection, Top-N choice, and library revision/generation across hubs without invalidating runs on layout/filter/paging changes. |
| **OP02a** | Discovery Setup & Coverage | Complete (Verified Locally) | Added document-first setup (Language, Research field, Document scope preset, Top-N selector) and `applyDocumentScopePreset()` excluding References, Bibliography, Funding, Declarations, Acknowledgements, and Tables while preserving exact global UTF-16 offsets. |
| **OP02b** | Global Analysis & Relevance | Complete (Verified Locally) | Implemented reversible scientific candidate categorization (`domain-terminology`, `clinical-procedure`, `methods-or-statistics`, `abbreviation-or-symbol`, `academic-phraseology`, `study-local-label`, `nested-subterm`, `low-priority-fragment-or-noise`, `uncertain`), symbol/case protection (`p53`/`P53`/`CD4+`/`CD4++`/`TNF-α`), study-label demotion (`Group A`, `Cohort 1`), and post-analysis Top-N recommendation slicing (`selectTopNRecommendedReviewGroups`). |
| **OP03** | Unified Research & Reading Review + Approval | Complete (Verified Locally) | Unified Discover switcher (`Research`, `Reading`, `AI assistance`), `.reading-passage` typography, section-jump & occurrence navigation, contextual `DiscoverInspector` with IMRaD Phrasebank routing and non-accuracy disclaimer, sticky bottom action bar, and human-readable `ChangeApprovalDialog` with batch progress and partial-coverage warnings. |
| **OP04a** | Local AI Review Complete Coverage | Complete (Verified Locally) | Removed silent 120-group truncation via `runCompleteLocalRuleReview()` evaluating 100% of eligible groups locally (verified on 433 synthetic groups); explicitly scoped free-text instructions to external providers; disabled default pre-checking of recommendations. |
| **OP04b** | External Transport & Provider Safeguards | Complete (Verified Locally) | Added `parseUpstreamProviderJsonResponse()` classifying unexpected HTML proxy/login responses as `UPSTREAM_HTML_INTERCEPTED` without JSON crashes or HTML leakage; enforced model allowlists (`isAllowedProviderModel`) and honest `Configured · Status unverified` vs `Not configured` reporting across Gemini, ChatGPT SIWC, Claude, and Gemini Embeddings routes. |
| **OP04c** | Multi-Packet Batching, Consent & Embeddings | Complete (Verified Locally) | Implemented `buildDiscoverAiReviewPacketPlan()` (`<= 120` groups & `<= 256 KiB` per packet), full-library relevant Lexicon retrieval (`retrieveRelevantLexiconContextForGroups`, no first-120 slice), digest-bound per-run consent, stale-plan invalidation (`isDiscoverAiPacketPlanFresh` checking `libraryGeneration` + `libraryRevision` + `runId` + provider/instruction), non-overlapping coverage bar (`computeAiReviewCoverageSummary`), retry-failed-only, and cancel-remaining controls. |
| **OP05a** | Lexicon & Meaning Comparison | Complete (Verified Locally) | Redesigned Lexicon (`Manage your terminology`) with exact scientific vs ordinary-word search toggle, tabbed navigation (`Concepts`, `Expressions`, `Duplicate Review`, `Concept Graph`), and side-by-side meaning comparison in `DuplicateReviewPanel` preserving homonym safety. |
| **OP05b** | Enrichment & Concept Graph | Complete (Verified Locally) | Aligned `EnrichmentWorkspace` and `ConceptGraphPanel` with Unified Design D clarity, explicit review previews, and safe advisory relation inspection. |
| **OP06a** | Academic Studio & Bilingual Alignment | Complete (Verified Locally) | Built Academic Studio 3-task entry (`Manuscript QA`, `EN–TR Alignment`, `Phrasebank`), shared temporary document session strip, passage-level QA finding grouping (`src/application/writing-qa-grouping.ts`) preserving `PROTECTED` and `ambiguous-homonym` alerts and UTF-16 highlighting, and clean `BilingualAlignmentPanel` review. |
| **OP06b** | Phrasebank & Contextual AI | Complete (Verified Locally) | Preserved strict Phrasebank vs Canonical Lexicon separation with IMRaD sections (`ImradSection`), Discover-to-Phrasebank routing, and truthful read-only/advisory disclosures. |
| **OP07a** | Data Entry & Bounded Intake | Complete (Safely Gated) | Unified Data Management entry (`01 / IMPORT` through `04 / RESTORE`), prominent G4 synthetic allowlist boundary & bounded limits (`2 MiB`, `1000 rows`, `32 columns`, `8192 UTF-16 chars/cell`, `250 atomic ops`), and formula-injection disclosure. General untrusted CSV/TSV import remains fail-closed gated pending G4/S3. |
| **OP07b** | Backup & Recovery Envelope | Complete (Safely Gated) | Added backup coverage transparency (explicitly listing included stores vs excluded session-only data) and versioned `termforge-workspace-bundle` v1 (`src/application/workspace-bundle.ts`) with independent SHA-256 digests for Lexicon and Phrasebank. Combined cross-store destructive restore remains safely gated. |
| **OP08** | Final Source Review & Regression Tests | Complete (Verified Locally) | Added 11 focused overhaul regression tests (`tests/unit/overhaul-regressions.test.ts`), synced shell/hub E2E labels, verified `tsc --noEmit`, `vitest run` (82/82 files, 307/307 tests), `next build`, and live Chromium inspection across all 5 hubs, fixing 3 visual defects found during inspection. |

---

## 2. Functional Contracts Coverage (F01–F10)

| Contract | Requirement Summary | Implementation Evidence |
|---|---|---|
| **F01** | Coherent 4-hub navigation, direct route reachability, shared temporary document session without unnecessary invalidation | `AppHeader.tsx`, `page.tsx`, `document-session-context.ts`, `DocumentContextProvider.tsx`, `session-run-store.ts`. All 8 routes (`/`, `/extraction`, `/turkish`, `/library`, `/enrichment`, `/writing-qa`, `/phrasebank`, `/exchange`) remain directly reachable. |
| **F02** | Document-first discovery setup, reversible scope exclusions preserving global UTF-16 offsets, strict capacity limits without silent truncation | `applyDocumentScopePreset()` in `src/domain/document-input.ts`, Discover setup panel in `ExtractionWorkspace.tsx`. Verified by OP02a regression test. |
| **F03** | Scientific candidate intelligence, protected symbols/case (`p53`/`P53`, `CD4+`/`CD4++`, `TNF-α`), study-label demotion, post-analysis Top-N shortlist (`50`/`100`/`250`/`500`/`all`, default `100`) | `src/application/candidate-quality.ts`, `CandidateTable.tsx`, `ExtractionWorkspace.tsx`. Verified by OP02b regression tests. |
| **F04** | Complete local rule review coverage across 100% of candidate groups (no 120 cap), clear separation of local rules vs external free-text prompt instructions, no unconsented pre-checks | `runCompleteLocalRuleReview()` in `src/application/discover-ai-review.ts`, `AiReviewPanel.tsx`. Verified on 433 synthetic groups in unit test and live in Chromium (`PRECHECKED: 0`). |
| **F05** | Safe external provider transport, HTML gateway interception handling, model allowlists, bounded multi-packet batching, full-library retrieval, per-run digest consent, stale invalidation, non-overlapping coverage accounting, retry/cancel | `src/application/ai-providers.ts`, `src/application/discover-ai-review.ts`, `src/app/api/ai-review/*/route.ts`, `src/app/api/embeddings/gemini/route.ts`, `AiReviewPanel.tsx`. Verified by OP04a–OP04c regression tests. |
| **F06** | Lexicon curation clarity, exact scientific vs ordinary-word search, side-by-side homonym/duplicate comparison, Concept Graph & Source Enrichment integration via explicit approval gateway | `LibraryWorkspace.tsx`, `ExpressionList.tsx`, `DuplicateReviewPanel.tsx`, `ConceptGraphPanel.tsx`, `EnrichmentWorkspace.tsx`, `ChangeApprovalDialog.tsx`. |
| **F07** | Academic Studio Manuscript QA with passage-level grouping preserving protected-expression & ambiguous-homonym alerts, exact UTF-16 span highlight, and EN–TR bilingual alignment | `src/application/writing-qa-grouping.ts`, `WritingQaWorkspace.tsx`, `BilingualAlignmentPanel.tsx`. Verified by OP06a unit test & existing QA suites. |
| **F08** | Separated Academic Phrasebank & Editorial rules with IMRaD sections (`ImradSection`) and explicit routing from Discover without polluting canonical Lexicon | `PhrasebankWorkspace.tsx`, `DiscoverInspector.tsx`, `ExtractionWorkspace.tsx` (`handleRoutePhrasesToPhrasebank`). |
| **F09** | Bounded CSV/TSV intake transparency (G4 synthetic allowlist preserved fail-closed), formula-safe presentation exports distinct from restorable backups | `DataOperationsPanel.tsx`, `ExportWorkspace.tsx`. |
| **F10** | Backup coverage transparency, versioned workspace bundle with independent store digests, gated combined destructive restore, truthful local/synthetic/pre-G5 disclosures | `src/application/workspace-bundle.ts`, `BackupPanel.tsx`, `AppHeader.tsx`, `page.tsx`. Verified by OP07b unit test. |

---

## 3. Audit Findings Coverage (TF-01–TF-15)

| Finding | Addressed In | Resolution Summary |
|---|---|---|
| **TF-01** | OP01a–OP02b | Replaced fragmented technical framing with Unified Design D 4-hub shell, task-oriented Home, document-first Discover setup, and shared session state. |
| **TF-02** | OP04a, OP04c | Eliminated silent 120-group truncation in local review (`runCompleteLocalRuleReview`) and introduced multi-packet external batching (`<= 120` groups / `<= 256 KiB` each) with exact non-overlapping coverage accounting. |
| **TF-03** | OP04c | Replaced first-120 Lexicon context slice with full-library relevance retrieval (`retrieveRelevantLexiconContextForGroups`, verified finding concept #165 of 180). |
| **TF-04** | OP04a | Separated deterministic local rules from external free-text refinement instructions with explicit UI copy; local rules no longer imply prompt interpretation. |
| **TF-05** | OP01b, OP04b | Replaced misleading "ready/connected" labels with honest `Configured · Status unverified` vs `Not configured` states; bound plan freshness to `libraryGeneration`, `libraryRevision`, and `runId`. |
| **TF-06** | OP04b | Added `parseUpstreamProviderJsonResponse` to catch upstream HTML proxy/gateway pages cleanly (`UPSTREAM_HTML_INTERCEPTED`) without uncaught JSON syntax errors or leaking HTML. |
| **TF-07** | OP02a | Added reversible section exclusions (`applyDocumentScopePreset`) with visible excluded-section tags while preserving exact global UTF-16 source offsets. |
| **TF-08** | OP02b, OP03 | Added scientific category intelligence, protected symbols/case (`p53`/`P53`, `CD4+`/`CD4++`), study-label demotion (`Group A`), plain-hyphen non-formula rule, and post-analysis Top-N shortlist. |
| **TF-09** | OP03, OP05a–OP05b | Clarified human-readable curation decisions, side-by-side homonym/duplicate comparison, and explicit batch/partial-coverage confirmation in `ChangeApprovalDialog`. |
| **TF-10** | OP07a | Surfaced bounded CSV/TSV limits, formula-injection handling, and G4 synthetic allowlist gating transparently in `DataOperationsPanel`. |
| **TF-11** | OP06b | Preserved strict separation between Academic Phrasebank (`ImradSection`) and canonical Lexicon with direct Discover routing. |
| **TF-12** | OP06a, OP07b | Added passage-level QA finding grouping, shared document session strip in Academic Studio, backup coverage transparency, and versioned workspace bundle with independent digests while keeping cross-store destructive restore safely gated. |
| **TF-13** | OP04c, OP05b | Maintained opt-in session-scoped Gemini Embeddings safeguards and transparent advisory Concept Graph relation handling. |
| **TF-14** | OP01a, OP01b, OP03 | Standardized Unified Design D calm academic editorial visual tokens, typography, and reading ergonomics across all hubs. |
| **TF-15** | OP08 | Added targeted overhaul regression tests (`tests/unit/overhaul-regressions.test.ts`), preserved all existing unit tests (307/307 passing), and documented verification boundaries honestly. |

---

## 4. Unified Design D Screen & Workflow Coverage (22 Figma Frames)

- **Frames 01–02 (Home Overview & Navigation Shell)**: Covered by `src/app/page.tsx`, `src/components/AppHeader.tsx`, `src/app/globals.css` (`r2-home.png`).
- **Frames 03–04 (Discover Setup, Research & Reading Modes, Inspector)**: Covered by `ExtractionWorkspace.tsx`, `CandidateTable.tsx`, `SourceContext.tsx`, `DiscoverInspector.tsx` (`r1-discover-research.png`).
- **Frames 05, 17, 19, 20 (AI Assistance, Coverage Bar, Pre-Transmission Preview, Connection Settings, Multi-Packet Partial/Retry/Cancel)**: Covered by `AiReviewPanel.tsx` (`r2-discover-ai.png`).
- **Frames 06–09 (Lexicon Search/Tabs, Side-by-Side Meaning Comparison, Enrichment, Concept Graph)**: Covered by `LibraryWorkspace.tsx`, `ExpressionList.tsx`, `DuplicateReviewPanel.tsx`, `EnrichmentWorkspace.tsx`, `ConceptGraphPanel.tsx` (`r2-lexicon.png`).
- **Frames 10–13, 18 (Academic Studio Tasks, Shared Temporary Session Strip, Manuscript QA Grouped Findings, Bilingual EN–TR Alignment, Phrasebank)**: Covered by `WritingQaWorkspace.tsx`, `BilingualAlignmentPanel.tsx`, `PhrasebankWorkspace.tsx` (`r3-studio.png`).
- **Frames 14–16, 21–22 (Data Management Tasks, Bounded Import Disclosure, Presentation Exports, Backup Coverage & Versioned Workspace Bundle, Safe Restore Flow & Human-Readable Approval Dialog)**: Covered by `ExportWorkspace.tsx`, `DataOperationsPanel.tsx`, `BackupPanel.tsx`, `ChangeApprovalDialog.tsx` (`r3-exchange.png`).

---

## 5. Actual Changed & Created Files and Key Architectural Decisions

### New Files Created
- `src/application/writing-qa-grouping.ts` — Pure deterministic UTF-16 span grouping for passage-level Manuscript QA findings.
- `src/application/workspace-bundle.ts` — Versioned `termforge-workspace-bundle` v1 archive builder reusing canonical domain `digest()`, `createBackup()`, and `serializePhraseEditorialPortableWorkspace()`.
- `tests/unit/overhaul-regressions.test.ts` — 11 synthetic unit regression tests covering OP02a, OP02b, OP04a–OP04c, OP06a, and OP07b.
- `docs/overhaul/IMPLEMENTATION-LEDGER.md` — Continuous stage-by-stage implementation ledger.
- `docs/overhaul/IMPLEMENTATION-REPORT.md` — This final delivery report.

### Modified Application & Test Files
- **Shell & Session**: `src/app/globals.css`, `src/app/page.tsx`, `src/components/AppHeader.tsx`, `src/application/document-session-context.ts`, `src/features/document-context/DocumentContextProvider.tsx`, `src/features/extraction/session-run-store.ts`.
- **Discover, Intelligence & Review**: `src/domain/document-input.ts`, `src/application/candidate-quality.ts`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/CandidateTable.tsx`, `src/features/extraction/SourceContext.tsx`, `src/features/extraction/DiscoverInspector.tsx`, `src/components/ChangeApprovalDialog.tsx`.
- **AI Review & Provider Transport**: `src/application/discover-ai-review.ts`, `src/application/ai-providers.ts`, `src/features/extraction/AiReviewPanel.tsx`, `src/app/api/ai-review/status/route.ts`, `src/app/api/ai-review/gemini/route.ts`, `src/app/api/ai-review/chatgpt/route.ts`, `src/app/api/ai-review/claude/route.ts`, `src/app/api/embeddings/gemini/route.ts`.
- **Lexicon, Enrichment & Graph**: `src/features/library/ExpressionList.tsx`, `src/features/library/LibraryWorkspace.tsx`, `src/features/library/DuplicateReviewPanel.tsx`, `src/features/library/ConceptGraphPanel.tsx`, `src/features/enrichment/EnrichmentWorkspace.tsx`.
- **Academic Studio & Phrasebank**: `src/features/writing-qa/WritingQaWorkspace.tsx`, `src/features/writing-qa/BilingualAlignmentPanel.tsx`, `src/features/phrasebank/PhrasebankWorkspace.tsx`.
- **Data Management**: `src/features/exchange/ExportWorkspace.tsx`, `src/features/exchange/BackupPanel.tsx`, `src/features/exchange/DataOperationsPanel.tsx`.
- **E2E Label Sync**: `tests/e2e/shell.spec.ts`, `tests/e2e/hub-navigation.spec.ts`.

### Key Architectural Decisions
1. **Zero Dependency & Schema Breakage**: Preserved `package.json`, `package-lock.json`, CI workflows, IndexedDB canonical v2 gateway, and legacy v1 readers completely unmodified.
2. **Projection Over Mutation**: Document scope exclusions, scientific candidate categorization, Top-N shortlists, and passage-level QA grouping operate as pure, reversible projections preserving exact global UTF-16 offsets and raw deterministic extraction evidence.
3. **Fail-Closed Stale & Transport Guards**: Multi-packet AI plans validate `runId`, `libraryGeneration`, `libraryRevision`, `providerId`, `modelId`, and `refinementInstruction` before every packet; upstream non-JSON/HTML payloads fail closed without leaking HTML.
4. **Independent Store Integrity**: `termforge-workspace-bundle` v1 packages Lexicon and Phrasebank with separate canonical SHA-256 digests and an explicit `combinedCrossStoreDestructiveRestoreEnabled: false` policy rather than risking partial cross-store corruption.

---

## 6. Verification Performed vs. Not Performed

### Performed (After Final Code Edit)
- **TypeScript Strict Typecheck (`npm run typecheck` / `tsc --noEmit`)**: **PASS** (0 errors across all `src/` and `tests/`).
- **Vitest Full Unit Suite (`npm run test` / `vitest run`)**: **PASS** — **82/82 test files passed, 307/307 tests passed** (including all 11 new tests in `tests/unit/overhaul-regressions.test.ts` and all prior Block 01/02/PR01–02 regressions).
- **Next.js Production Build (`compile_applet` / `next build`)**: **PASS** — clean production build with zero warnings/errors blocking compilation.
- **Rendered Live Browser Spot-Check (`playwright-cli` headless Chromium, 1440×900)**: **PASS** — inspected `/`, `/extraction` (ran synthetic markdown analysis with `TNF-α`, `CD4+`, `Group A`, `## References`; switched to `AI assistance` and ran Local Rule Review confirming 22/22 coverage and 0 pre-checked recommendations), `/library`, `/writing-qa`, and `/exchange`; **0 console errors, 0 console warnings**. Fixed 3 visual defects found during inspection (missing `.sr-only`, active Discover highlight on `/`, missing `.stack-xs` card stacking).

### Not Performed (And Why)
- **`npm run lint`**: `package.json` does not define a `"lint"` script, and `package.json` was intentionally left untouched.
- **Native `npm run test:gate` Lockfile Verification**: Executed inside AI Studio container; Test 4/4 (runtime entry points resolve) passed, while Tests 1–3 failed solely because `package-lock.json` is not present in the AI Studio Bun workspace container (as noted in `AGENTS.md`). Must be run in native npm CI.
- **Full Playwright E2E Suite (`npm run test:e2e`)**: Deferred to independent native CI qualification per consolidated execution rules and `AGENTS.md`.
- **Live External AI Provider Calls (Gemini / ChatGPT / Claude / Embeddings)**: Intentionally not executed — prohibited during development and requires explicit user credentials and consent outside synthetic verification.
- **Real-Data / Clinical Evaluation**: Prohibited (G4/G5 gates remain closed).

---

## 7. Remaining Blockers, Gated Functionality & Limitations

1. **General Untrusted CSV/TSV Import (Gated — G4 / S3)**: Only SHA-256 allowlisted synthetic fixtures pass staging in `DataOperationsPanel.tsx`. Arbitrary user spreadsheets fail closed until G4 real-data readiness and S3 intake safeguards are formally approved.
2. **Combined Cross-Store Destructive Restore (Gated)**: `WorkspaceBundleEnvelopeV1` exports both Lexicon and Phrasebank with independent digests, but combined destructive restore across both IndexedDB stores remains disabled (`combinedCrossStoreDestructiveRestoreEnabled: false`) until atomic cross-store rollback qualification is completed.
3. **DOCX & PDF Document Import (Excluded)**: Explicitly blocked pending separate G1 dependency qualification.
4. **Scientific Accuracy / Clinical Readiness (G4 / G5 / G6)**: All candidate intelligence, AI review recommendations, and Writing QA checks are advisory local/synthetic engineering tools (`G4 NOT READY · G5 NOT ESTABLISHED · G6 NOT APPROVED`).

---

## 8. Source Synchronization Status & Requirements for Independent Final Qualification

- **Source Synchronization**: All created and modified files are persisted in the AI Studio workspace snapshot. Because `.git` is not initialized inside the AI Studio container, no local git commit, merge, push, tag, or deployment was performed.
- **Requirements for Independent Native Qualification**:
  1. Synchronize the persisted workspace source onto a dedicated review branch based on `31408c524bc11bf140201e18b10d5b21925330d0` (preserving `package.json`, `package-lock.json`, and `.github/workflows/*`).
  2. Run native `npm ci`, `npm run test:gate` (4/4 pass against authoritative `package-lock.json`), `npm run typecheck`, `npm run test` (307/307), `npm run build`, and full `npm run test:e2e` across all Playwright specs (including updated `shell.spec.ts` and `hub-navigation.spec.ts`).
  3. Perform Architect code review and visual review against the 22 Figma reference frames in `docs/overhaul/figma-previews/` across desktop (`1440×900`, `1280×800`) and mobile (`390×844`).
  4. Keep G4 real-data readiness, G5 scientific validation, G6 release approval, general CSV/TSV intake activation, and cross-store destructive restore as separate gated decisions.
