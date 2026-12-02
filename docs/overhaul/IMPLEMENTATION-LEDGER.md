# TermForge — Consolidated Overhaul Implementation Ledger

- **Decision**: TF-OV-ADR-002 | 2026-12-02 | Continuous Consolidated Implementation Assignment (OP01a–OP08)
- **Authoritative Handoff Commit**: `31408c524bc11bf140201e18b10d5b21925330d0` (application source baseline `fc6d6cd13172ba62add39f385479a762562d4e91`)
- **Final Status**: **COMPLETE (AI Studio Workspace Build — Local Verification Passed; Independent Native CI Qualification Pending)**

---

## Stage Status Summary (OP01a–OP08)

| Stage | Name | Status | F01–F10 Contracts | TF-01–TF-15 Findings |
|---|---|---|---|---|
| OP01a | Shell and design tokens | VERIFIED_LOCAL | F01, F10 | TF-01, TF-14 |
| OP01b | Shared document session | VERIFIED_LOCAL | F01, F10 | TF-01, TF-05, TF-14 |
| OP02a | Discovery setup and coverage | VERIFIED_LOCAL | F02, F10 | TF-01, TF-07 |
| OP02b | Global analysis and relevance | VERIFIED_LOCAL | F02, F03 | TF-01, TF-08 |
| OP03 | Unified Research & Reading review + approval | VERIFIED_LOCAL | F03, F06, F10 | TF-08, TF-09, TF-14 |
| OP04a | Local review complete coverage | VERIFIED_LOCAL | F04, F05 | TF-02, TF-04 |
| OP04b | External transport & provider safeguards | VERIFIED_LOCAL | F04, F05 | TF-05, TF-06 |
| OP04c | External batching, consent & semantic embeddings | VERIFIED_LOCAL | F04, F05, F07 | TF-02, TF-03, TF-13 |
| OP05a | Lexicon & meaning comparison | VERIFIED_LOCAL | F06, F10 | TF-09 |
| OP05b | Enrichment & Concept Graph | VERIFIED_LOCAL | F06, F10 | TF-09, TF-13 |
| OP06a | Academic Studio & bilingual alignment | VERIFIED_LOCAL | F01, F07, F10 | TF-12 |
| OP06b | Phrasebank & contextual AI | VERIFIED_LOCAL | F04, F08, F10 | TF-11 |
| OP07a | Data entry & bounded CSV/TSV intake (G4 gated) | VERIFIED_LOCAL_GATED | F09, F10 | TF-10 |
| OP07b | Backup & recovery envelope (cross-store destructive restore gated) | VERIFIED_LOCAL_GATED | F09, F10 | TF-12 |
| OP08 | Final integrated source review, regression tests & delivery | VERIFIED_LOCAL | F01–F10 | TF-01–TF-15 |

---

## Detailed Stage Ledger

### OP01a — Shell and design tokens
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Applied Unified Design D tokens (`DESIGN-TOKENS.json` `D-v1`, `#F4F6F2` warm canvas, `#22634C` botanical primary, `#1E382F` ink, `#8A5A20` amber warning, `.sr-only`, `.stack-xs`, `.reading-passage`, `.d-session-strip`), unified 4-hub header (`Discover`, `Lexicon`, `Academic Studio`, `Data Management`) preserving all 8 direct routes, task-oriented Home overview (`Work with scientific language`), truthful local-default & synthetic limitation copy, and no spurious active hub highlight on `/`.
- **Changed Files**: `src/app/globals.css`, `src/components/AppHeader.tsx`, `src/app/page.tsx`.
- **Verification**: Visually verified at 1440×900 (`r2-home.png`), zero console errors, zero horizontal overflow.

### OP01b — Shared document session
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Extended `SharedDocumentSession` & `DiscoverSharedSessionState` (`DocumentContextProvider`, `session-run-store.ts`) to retain RAM-only session state (`layoutMode`, `selectedGroupKey`, `selectedOccurrenceId`, `selectedGroupKeys`, `topN`, `runId`, `libraryGeneration`, `libraryRevision`, `policyIdentity`, `sourceTitle`) across layout and hub transitions without invalidating active runs on layout/filter/paging changes; invalidates on source, policy, or library generation/revision changes; explicit Clear action.
- **Changed Files**: `src/application/document-session-context.ts`, `src/features/document-context/DocumentContextProvider.tsx`, `src/features/extraction/session-run-store.ts`.
- **Verification**: Existing `document-session-context.test.ts` + `pr02-stable-review-position.test.ts` passed.

### OP02a & OP02b — Discovery setup, processing capacity, scientific candidate intelligence, and Top-N
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Document-first setup controls (Language, Research field, Document scope preset, Top-N recommendation selector `50`/`100`/`250`/`500`/`all`, default `100`); `applyDocumentScopePreset` excludes References, Bibliography, Acknowledgements, Funding, Declarations, and Tables (for `main-text-and-methods`) while preserving exact global UTF-16 offsets and surfacing excluded section badges; scientific candidate quality categories (`domain-terminology`, `clinical-procedure`, `methods-or-statistics`, `abbreviation-or-symbol`, `academic-phraseology`, `study-local-label`, `nested-subterm`, `low-priority-fragment-or-noise`, `uncertain`) protecting `p53`/`P53`/`CD4+`/`CD4++`/`TNF-α`, preventing plain hyphens from being misclassified as formulas, demoting study-local labels (`Group A`, `Cohort 1`), and applying Top-N strictly AFTER full scope evaluation (`selectTopNRecommendedReviewGroups`).
- **Changed Files**: `src/domain/document-input.ts`, `src/application/candidate-quality.ts`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/CandidateTable.tsx`.
- **Verification**: `overhaul-regressions.test.ts` (OP02a & OP02b tests) + live Discover analysis verified in Chromium (`r1-discover-research.png`).

### OP03 — Unified Research & Reading review + approval
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Unified Discover view switcher (`Research`, `Reading`, `AI assistance`); `.reading-passage` editorial reading typography with section-jump dropdown (`DocumentSection.kind`/`label`) and occurrence prev/next navigation; contextual `DiscoverInspector` with human-readable suggestion rationale (`Local rule suggestion, not scientific verification`), homonym/duplicate preflight, and IMRaD Phrasebank routing (`ImradSection`); sticky bottom action bar; human-readable `ChangeApprovalDialog` displaying batch progress, partial-coverage confirmation gates, and mid-run conflict stopping.
- **Changed Files**: `src/features/extraction/SourceContext.tsx`, `src/features/extraction/DiscoverInspector.tsx`, `src/components/ChangeApprovalDialog.tsx`, `src/features/extraction/ExtractionWorkspace.tsx`.
- **Verification**: Visually verified in Chromium (`r2-discover-ai.png`) + `npm run typecheck` + `npm run test`.

### OP04a, OP04b & OP04c — Complete AI review coverage, provider safeguards, multi-packet batching, consent & embeddings
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**:
  - **OP04a**: `runCompleteLocalRuleReview` evaluates 100% of eligible candidate groups across automatic internal slices with zero 120-group truncation (tested on 433 synthetic groups); free-text instructions explicitly disclosed as external-provider-only; recommendations are never pre-checked by default after local review.
  - **OP04b**: `parseUpstreamProviderJsonResponse` intercepts HTML login/proxy/gateway payloads cleanly (`UPSTREAM_HTML_INTERCEPTED`) without JSON parse crashes or leaking raw HTML; explicit model allowlists (`isAllowedProviderModel`); honest provider configuration status (`Configured · Status unverified` vs `Not configured`) across `/api/ai-review/{status,gemini,chatgpt,claude}` and `/api/embeddings/gemini`.
  - **OP04c**: Multi-packet external batching (`buildDiscoverAiReviewPacketPlan`, `<= 120` groups and `<= 256 KiB` per packet); full-library relevant Lexicon retrieval (`retrieveRelevantLexiconContextForGroups`, verified retrieving concept `#165` out of 180 beyond the old 120 slice); per-run digest-bound consent; stale-plan invalidation on `libraryGeneration` / `libraryRevision` / `runId` / `providerId` / `refinementInstruction` changes (`isDiscoverAiPacketPlanFresh`); non-overlapping coverage accounting bar (`computeAiReviewCoverageSummary`: `reviewed + pending + failed + excluded/cancelled = total`); retry-failed-only and cancel-remaining controls.
- **Changed Files**: `src/application/discover-ai-review.ts`, `src/application/ai-providers.ts`, `src/app/api/ai-review/status/route.ts`, `src/app/api/ai-review/gemini/route.ts`, `src/app/api/ai-review/chatgpt/route.ts`, `src/app/api/ai-review/claude/route.ts`, `src/app/api/embeddings/gemini/route.ts`, `src/features/extraction/AiReviewPanel.tsx`.
- **Verification**: `overhaul-regressions.test.ts` (433-group local review, multi-packet partitioning, 180-concept retrieval, `libraryGeneration` invalidation, HTML gateway interception, allowlist) + live AI Assistance view in Chromium (`r2-discover-ai.png`). Live external AI API calls were intentionally NOT executed.

### OP05a & OP05b — Lexicon, meaning comparison, enrichment & Concept Graph
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Unified Design D Lexicon header (`Manage your terminology`) and metric strip; exact scientific vs ordinary-word search mode toggle; clean tab bar (`Concepts`, `Expressions`, `Duplicate Review`, `Concept Graph`); side-by-side meaning comparison in `DuplicateReviewPanel` preserving protected homonyms and explicit approval via master gateway; clean Enrichment workspace (`Source Enrichment`) and `ConceptGraphPanel` with readable relationship inspection and advisory proposal handling.
- **Changed Files**: `src/features/library/ExpressionList.tsx`, `src/features/library/LibraryWorkspace.tsx`, `src/features/library/DuplicateReviewPanel.tsx`, `src/features/library/ConceptGraphPanel.tsx`, `src/features/enrichment/EnrichmentWorkspace.tsx`.
- **Verification**: Visually verified at `/library` (`r2-lexicon.png`) + existing library/enrichment/duplicate tests passed.

### OP06a & OP06b — Academic Studio, manuscript QA, bilingual alignment & Phrasebank
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Unified Academic Studio entry cards (`01 / MANUSCRIPT QA`, `02 / EN–TR ALIGNMENT`, `03 / PHRASEBANK`), shared temporary document session strip (`documentContext.discoverSession.sourceTitle`), passage-level QA finding grouping (`src/application/writing-qa-grouping.ts`) preserving `PROTECTED` and `ambiguous-homonym` warnings and exact UTF-16 span navigation, clean bilingual alignment review (`BilingualAlignmentPanel`), and separated Phrasebank workspace (`PhrasebankWorkspace`) with IMRaD sections and clear Lexicon-separation messaging.
- **Changed Files**: `src/application/writing-qa-grouping.ts` (new), `src/features/writing-qa/WritingQaWorkspace.tsx`, `src/features/writing-qa/BilingualAlignmentPanel.tsx`, `src/features/phrasebank/PhrasebankWorkspace.tsx`.
- **Verification**: `overhaul-regressions.test.ts` (OP06a grouping test) + existing writing-qa/bilingual/phrasebank tests + live `/writing-qa` verified in Chromium (`r3-studio.png`).

### OP07a & OP07b — Data Management, bounded intake disclosure, backup & versioned workspace bundle
- **Status**: `VERIFIED_LOCAL_GATED`
- **Completed Obligations**: Unified Data Management hub (`Import, export and protect your workspace`) with 4 clear task cards (`01 / IMPORT`, `02 / EXPORT TABLES`, `03 / BACK UP`, `04 / RESTORE`), prominent G4 synthetic-only allowlist disclosure and bounded safety limits (`2 MiB`, `1000 rows`, `32 columns`, `8192 UTF-16 chars/cell`, `250 atomic ops`) in `DataOperationsPanel`, explicit backup coverage transparency in `BackupPanel`, and new versioned `termforge-workspace-bundle` v1 envelope (`src/application/workspace-bundle.ts`) combining validated canonical Lexicon backup + optional saved Phrasebank portable snapshot with independent SHA-256 digests (`digest()` over canonical JSON) and explicit `combinedCrossStoreDestructiveRestoreEnabled: false` safety policy.
- **Safely Gated**: General untrusted CSV/TSV spreadsheet import (blocked pending G4 real-data readiness & S3 intake clearance) and combined cross-store destructive restore (blocked pending atomic cross-store rollback qualification).
- **Changed Files**: `src/application/workspace-bundle.ts` (new), `src/features/exchange/ExportWorkspace.tsx`, `src/features/exchange/BackupPanel.tsx`, `src/features/exchange/DataOperationsPanel.tsx`.
- **Verification**: `overhaul-regressions.test.ts` (OP07b bundle test) + existing backup/export/intake tests + live `/exchange` verified in Chromium (`r3-exchange.png`).

### OP08 — Final integrated source review, regression tests & delivery
- **Status**: `VERIFIED_LOCAL`
- **Completed Obligations**: Authored comprehensive overhaul regression suite (`tests/unit/overhaul-regressions.test.ts`, 11 tests); updated intentional E2E shell & hub labels (`tests/e2e/shell.spec.ts`, `tests/e2e/hub-navigation.spec.ts`) without weakening functional invariants; resolved all TypeScript strict-check mismatches; verified full `tsc --noEmit`, `vitest run` (82/82 files, 307/307 tests), `next build`, and live headless Chromium inspection across all 5 primary routes (`/`, `/extraction`, `/library`, `/writing-qa`, `/exchange`), fixing 3 visual defects caught during browser inspection (`.sr-only` visibility on `/`, active Discover nav highlight on `/`, missing `.stack-xs` vertical flex layout on `/exchange` and `/writing-qa` task cards); completed `IMPLEMENTATION-LEDGER.md` and `IMPLEMENTATION-REPORT.md`.
- **Changed Files**: `tests/unit/overhaul-regressions.test.ts` (new), `tests/e2e/shell.spec.ts`, `tests/e2e/hub-navigation.spec.ts`, `docs/overhaul/IMPLEMENTATION-LEDGER.md`, `docs/overhaul/IMPLEMENTATION-REPORT.md` (new).

---

## Final Verification Evidence (Post-Final-Edit)

| Check | Command / Tool | Outcome | Notes |
|---|---|---|---|
| TypeScript check | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) | Run after final edit |
| Unit test suite | `npm run test` (`vitest run`) | **PASS** (82/82 files, 307/307 tests) | Includes 11 new tests in `overhaul-regressions.test.ts` |
| Production build | `compile_applet` (`next build`) | **PASS** | Compiled cleanly |
| ESLint script | `lint_applet` (`npm run lint`) | **NOT CONFIGURED** | `package.json` defines no `"lint"` script (preserved unmodified per policy) |
| Dependency lock gate | `npm run test:gate` | **PARTIAL (AI Studio container)** | Test 4/4 (runtime entry points resolve) PASSED; Tests 1–3 require `package-lock.json` absent in AI Studio Bun container (`package.json` & lockfiles unmodified) |
| Rendered browser check | `playwright-cli` (headless Chromium 1440×900) | **PASS** (0 console errors, 0 warnings) | Verified `/`, `/extraction` (synthetic analyze + AI Assistance local review), `/library`, `/writing-qa`, `/exchange` |
| Full Playwright E2E suite | `npm run test:e2e` | **DEFERRED TO NATIVE CI** | Deferred per consolidated assignment & `AGENTS.md` |
| Live external AI providers | Gemini / ChatGPT / Claude live calls | **NOT EXECUTED (BY POLICY)** | Prohibited during development; no credentials used |
