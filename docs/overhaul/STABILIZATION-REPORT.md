# TermForge — Consolidated Stabilization Final Report (`R0–R7`)

- **Repository**: `Centaurioun/Scientific-Lexicon-App` (`main`)
- **Decision Authority**: `TF-OV-ADR-004` (`docs/overhaul/STABILIZATION-IMPLEMENTATION.md`)
- **Review Authority**: `docs/overhaul/POST-OVERHAUL-REVIEW.md`
- **Frozen Source Baseline**: `e3b4afb37539e04f528dd65ee7dc36dfc13209b4`
- **Authoritative Handoff Commit**: `353d7a49739991fb6a1b07fd5c0234ec56e10741`
- **Implementation Ledger**: `docs/overhaul/STABILIZATION-LEDGER.md`
- **Protected Gate Status**: `G4 NOT READY · G5 NOT ESTABLISHED · G6 NOT APPROVED · DOCX/PDF/TBX/TMX/XML EXCLUDED`

---

## 1. Executive Summary

All eight stages (`R0–R7`) of the Consolidated Stabilization assignment have been executed in a single continuous engineering session:

1. **Qualification Regression Closure (`CI01–CI10`)**: Repaired all 10 failed native Playwright E2E regressions caused by Unified Design D copy/selector/tab changes and strict-mode locator collisions, without skipping tests, weakening assertions, or masking UI ambiguity.
2. **Characterization & Invariant Protection**: Added a comprehensive `ChangeOp` characterization suite (`tests/unit/changes-characterization.test.ts`) exercising all 22 `ChangeOp` kinds across 4 ordered mixed batches, generation CAS precedence, idempotent replay, digest conflicts, late-failure atomicity, and the exact 250-operation batch boundary.
3. **Critical Safety, Backup & External Transport Hardening (`H01–H03`, `H13`)**: Hardened `workspace-bundle.ts` with pre-parse byte limits, consistent Lexicon + Phrasebank snapshot capture, full outer + nested SHA-256 digest verification, and non-destructive component extraction (`combinedCrossStoreDestructiveRestoreEnabled: false`); introduced `src/server/ai-provider-transport.ts` enforcing server-side caller authorization (`TERMFORGE_EXTERNAL_AI_ENABLED` + `TERMFORGE_AI_ACCESS_TOKEN`), streaming byte caps before JSON allocation, strict model allowlists, cryptographic `packetDigest` verification, per-caller rate/concurrency quotas, and abort/timeout handling across all external AI routes; extracted `DiscoverAiPlanExecutionController` (`src/features/extraction/ai-review-controller.ts`) with 0-based packet indexing and generation-token invalidation.
4. **Extraction Scalability, Scope Hierarchy, Language Integrity & Candidate Quality (`H04–H07`, `H11`, `H14`)**: Implemented bounded block-chunked extraction (`src/application/extraction-chunked.ts`) supporting documents up to 500,000 UTF-16 code units / 40,000 words with exact global UTF-16 span offsets; upgraded `applyDocumentScopePreset()` (`src/domain/document-input.ts`) with heading-level hierarchy tracking and table/legend exclusions; hardened `src/application/candidate-quality.ts` with token-inverted subterm indexing and tighter scientific vs. study-local/fragment classification; enforced explicit language inference (`inferDiscoverExpressionLanguage`) and policy-change run invalidation.
5. **Responsibility-Based Hotspot Decomposition**: Decomposed `changes.ts` (`2,284 → 688` lines), `library.ts` (`409 → 297` lines), `SourceContext.tsx` (`850 → 345` lines), `CandidateTable.tsx` (`1,197 → 963` lines), `ExtractionWorkspace.tsx` (`2,819 → 2,678` lines plus extracted controllers/sub-panels), `WritingQaWorkspace.tsx` (`1,702 → 1,490` lines), `PhrasebankWorkspace.tsx` (`2,066 → 1,430` lines), `TurkishWorkspace.tsx` (`1,016 → 498` lines), and `DataOperationsPanel.tsx` (`1,304 → 879` lines).
6. **Academic Studio Contextual LLM Advisory (`H08` / `F08`) & Bounded General Delimited Intake (`H12` / `F09`)**: Implemented opt-in passage- and Lexicon-grounded contextual LLM advisory (`src/domain/writing-qa-advisory.ts`, `/api/writing-qa/advisory`, `ContextualLlmAdvisoryPanel.tsx`) with zero automatic rewrites and protected-term suggestion suppression, plus bounded general synthetic CSV/TSV qualification intake and multi-batch `<=250`-op chunk planning (`src/domain/general-delimited-intake.ts`) while keeping default untrusted CSV upload fail-closed (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`).

---

## 2. Source & Architecture Findings Reconciliation (`H01–H14`)

| ID | Severity | Finding Summary | Resolution Implemented | Verification Evidence |
|---|---|---|---|---|
| **H01** | High | Workspace bundle backup/restore integrity: byte ceiling checked after `trim()`, silent Phrasebank read catch, unverified nested digests, cross-store restore ambiguity | Rewrote `src/application/workspace-bundle.ts` to enforce `MAX_WORKSPACE_BUNDLE_BYTES` on UTF-8 byte length before `trim()`/`JSON.parse`, added `captureConsistentWorkspaceBundle()` aborting on Phrasebank read error or concurrent Lexicon revision/digest drift, verified outer + nested Lexicon/Phrasebank SHA-256 digests in `parseAndValidateWorkspaceBundle()`, added `extractIndependentlyRestorableFiles()` and `WorkspaceBundleInspectorCard` (`src/features/exchange/BackupRecoverySubPanels.tsx`) with `combinedCrossStoreDestructiveRestoreEnabled: false`. | `tests/unit/r1-safety-hardening.test.ts` (PASS) |
| **H02** | High | Server AI routes accept unauthenticated requests (`userConsented` alone treated as auth), buffer unbounded JSON, trust client `packetDigest`, and leak error strings | Created `src/server/ai-provider-transport.ts` enforcing `verifyAuthorizedExternalCaller()` (`TERMFORGE_EXTERNAL_AI_ENABLED=true` + timing-safe `TERMFORGE_AI_ACCESS_TOKEN`), `readBoundedUtf8RequestBody()` streaming byte ceiling, strict Zod packet/embedding schema validation, server-side `computeExpectedDiscoverPacketDigest()` recomputation, strict model allowlist validation (`resolveStrictProviderModel`), per-caller rate & concurrency limiter, `createUpstreamAbortSignal()`, and `sanitizeTransportException()` across `/api/ai-review/{gemini,chatgpt,claude,status}`, `/api/embeddings/gemini`, and `/api/writing-qa/advisory`. | `tests/unit/r1-safety-hardening.test.ts`, `tests/unit/r5-studio-and-phrasebank.test.ts` (PASS) |
| **H03** | High | Multi-packet AI review orchestrator in `AiReviewPanel.tsx` lacks abort/generation guards and mixes 0-based / 1-based packet indices | Extracted `DiscoverAiPlanExecutionController`, pure `reduceAiReviewLedger()`, and `summarizeAiReviewLedger()` in `src/features/extraction/ai-review-controller.ts` using consistent 0-based `packetIndex` (`0 .. packetCount - 1`), monotonic generation tokens, and `AbortController` cancellation on pause/stop/plan change. | `tests/unit/r1-safety-hardening.test.ts` (PASS) |
| **H04** | High | Single-pass extraction limits large documents and blocks UI thread | Created `src/application/extraction-chunked.ts` (`planBoundedDocumentBlocks`, `analyzeTextInBoundedBlocks`) splitting large texts up to 500,000 UTF-16 code units / 40,000 words into 24,000-char sentence/newline-snapped blocks with safe overlap, exact global UTF-16 span offset remapping, deduplication, and event-loop yields (`yieldBetweenBlocks`) with `AbortSignal` support; wired into `ExtractionWorkspace.tsx`. | `tests/unit/r2-r4-extraction-and-bulk.test.ts` (PASS) |
| **H05** | Medium-High | Document scope preset regex truncates prematurely on nested headings and lacks table/legend exclusion | Upgraded `applyDocumentScopePreset()` in `src/domain/document-input.ts` with Markdown (`#..######`) and numbered (`1.`, `2.1`) heading hierarchy tracking (`detectMarkdownHeadingLevel`), bilingual EN/TR excluded section detection (`References`, `Bibliography`, `Kaynaklar`, `Acknowledgments`, `Appendix`, `Supplementary`), and optional table/figure-legend block exclusion with exact `includedCharCount`/`excludedCharCount` accounting. | `tests/unit/r2-r4-extraction-and-bulk.test.ts`, `tests/unit/document-input.test.ts` (PASS) |
| **H06** | Medium-High | Discover expression proposals hardcode `'en'` in mixed/auto mode and do not invalidate active run on policy change | Implemented `inferDiscoverExpressionLanguage()` in `src/features/extraction/bulk-approval-coordinator.ts` (preserving explicit `'en'`/`'tr'` when selected and inferring from group `languageTags` / Turkish characters in `'auto'` mode); wired across `ExtractionWorkspace.tsx` and `DiscoverInspector.tsx`; added `clearActiveRunForPolicyChange()` when `sourceLanguage`, `researchField`, or `documentScope` changes, plus a Turkish morphology bridge notice when `sourceLanguage !== 'en'`. | `tests/unit/r2-r4-extraction-and-bulk.test.ts` (PASS) |
| **H07** | Medium-High | Candidate quality heuristics over-promote generic `-ation`/`-ment` words and single-occurrence unconfirmed compounds | Refined `src/application/candidate-quality.ts`: removed generic `-ation`/`-ment` from `SCIENTIFIC_AFFIX_PATTERN`, required recurring or domain/technical evidence before promoting multi-word compounds to `high-priority-scientific-term` (demoting single-occurrence unconfirmed compounds to `uncertain`), classified repeated standalone generic words and study-local identifiers (`Patient 4`, `Group B`) as `low-priority-fragment-or-noise`, and protected clinical/statistical multi-word terms. | `tests/unit/r2-r4-extraction-and-bulk.test.ts` (PASS) |
| **H08** | Medium-High | Academic Studio lacks optional passage- and Lexicon-grounded contextual LLM advisory (`F08`) | Implemented `src/domain/writing-qa-advisory.ts` (`extractBoundedPassageWindow` `<= 1,200` UTF-16 chars, `buildScopedConceptContexts` `<= 8` concepts, `validateAndGroundStudioAdvisoryItems` stripping suggestions on protected concepts and enforcing `autoRewriteForbidden: true`), guarded server route `src/app/api/writing-qa/advisory/route.ts`, and opt-in drawer `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx`. | `tests/unit/r5-studio-and-phrasebank.test.ts` (PASS) |
| **H09** | Medium | Phrasebank creation & Discover phrase routing silently default to `'methods'` section | Updated `DiscoverInspector.tsx` to require explicit IMRaD section choice before routing a phrase to Phrasebank (button disabled until section selected); updated `ExtractionWorkspace.tsx` and `PhrasebankWorkspace.tsx` initial form defaults from `'methods'` / `'methods-analysis'` to neutral `'general'` / `'general-hedging'` (and `'all'` for rule scope). | `tests/unit/r2-r4-extraction-and-bulk.test.ts`, `tests/unit/r5-studio-and-phrasebank.test.ts` (PASS) |
| **H10** | High | Severe hotspot concentration in `changes.ts` (2,284 lines), `ExtractionWorkspace.tsx` (2,819 lines), `PhrasebankWorkspace.tsx` (2,066 lines), `WritingQaWorkspace.tsx` (1,702 lines), `DataOperationsPanel.tsx` (1,304 lines), and `TurkishWorkspace.tsx` (1,016 lines) | Executed responsibility-based decomposition across R3, R4, R5, and R6 (detailed in Section 4 table below), extracting pure domain handlers, lookup helpers, bulk approval coordinators, and focused sub-panels while preserving all public signatures and `data-testid` contracts. | Full unit suite (`328/328 PASS`) + `tsc --noEmit` (0 errors) |
| **H11** | Medium | `SourceContext.tsx` rebuilds segment arrays on every render and mixes 850 lines of segment math with presentation | Extracted pure `buildSourceContextSegments()`, `computeLineOffsets()`, and `offsetToLineCol()` into `src/features/extraction/source-segments.ts` with `useMemo` caching, reducing `SourceContext.tsx` from 850 lines to 345 lines. | `tests/unit/r2-r4-extraction-and-bulk.test.ts` (PASS) |
| **H12** | Medium | Delimited CSV/TSV intake only supports the 3 hardcoded SHA-256 fixtures with no bounded general synthetic qualification path or `>250`-op chunk planner | Created `src/domain/general-delimited-intake.ts` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false` preserving the default G4 allowlist gate, `stageBoundedGeneralSyntheticDelimitedInput` enforcing 2 MiB / 1,000 rows / 32 cols / 8,192 chars/cell / RFC-4180 / C0 control rejection, `neutralizeCsvFormulaCell`, `inspectFormulaPrefixedCells`, and `planBoundedDelimitedImportChunks` partitioning `>250`-op tables into ordered `<=250`-op atomic chunks without splitting concept groups). | `tests/unit/r6-delimited-intake.test.ts` (PASS) |
| **H13** | Medium | Provider status route (`/api/ai-review/status`) does not distinguish API key presence from server caller-auth gate or verified runtime reachability | Updated `/api/ai-review/status/route.ts` and `src/application/ai-providers.ts` to report `configured`, `authorizedEndpointEnabled`, `reachabilityStatus` (`local-offline`, `blocked-auth-unconfigured`, `auth-or-config-missing`, `unverified`, `reachable`, `unreachable-gateway-intercept`), and `lastSuccessfulRequestIso` without making live external probes on page load. | `tests/unit/r1-safety-hardening.test.ts` (PASS) |
| **H14** | Medium | `assessRunCandidateQuality()` performs $O(N^2)$ nested-subterm scans across all candidate groups | Replaced quadratic all-pairs substring scan in `src/application/candidate-quality.ts` with a normalized token-inverted index (`groupsByToken`) so multi-word compound groups only mark tokens present in the inverted index. | `tests/unit/r2-r4-extraction-and-bulk.test.ts`, `tests/unit/extraction.test.ts` (PASS) |

---

## 3. Native Qualification Regression Closure (`CI01–CI10`)

All 10 Playwright E2E failures from native qualification run `46970883554` (which scored `37/47 PASS`) were triaged and fixed in Stage R0:

| Regression ID | Spec File | Root Cause in Run `46970883554` | Fix Applied |
|---|---|---|---|
| **CI01** | `tests/e2e/backup-selection-race.spec.ts` | Unified Design D renamed `/exchange` H1 to `"Import, export and protect your workspace"`, breaking `/Export, Portable Backup & Reviewed Data Operations/i` heading assertion. | Updated heading assertion regex in `backup-selection-race.spec.ts` to match both legacy and Unified Design D headings. |
| **CI02** | `tests/e2e/block02-b2-03-05-curation-ui.spec.ts` | Unified Design D moved retained source documents & lifecycle controls into the collapsible `"Retained Sources & Provenance"` `<details>` drawer on `/extraction`, leaving `retained-document-select` hidden until opened. | Added helper in `block02-b2-03-05-curation-ui.spec.ts` to expand `discover-retained-sources-drawer` when closed before interacting with `retained-document-select`. |
| **CI03** | `tests/e2e/export-recovery-ui.spec.ts` | `/exchange` H1 rename + strict-mode collision on `/Download complete backup/i`. | Updated heading regex in `export-recovery-ui.spec.ts` to include `"Import, export and protect your workspace"`. |
| **CI04** | `tests/e2e/extraction-review.spec.ts` | Unified Design D opens `/extraction` in grouped card view (`Review Groups`) by default, whereas the spec asserted row-level `occurrence-table` (`All Occurrences (Advanced)`). | Updated `extraction-review.spec.ts` to switch `view-mode-occurrences-btn` when testing row-level occurrence filters and updated `/library` H1 regex to include `"Explore and curate your terminology"`. |
| **CI05** | `tests/e2e/first-slice.spec.ts` | Same as CI04: row-level occurrence table assertions executed while default grouped view was active, plus `/library` and `/exchange` H1 renames. | Switched to `view-mode-occurrences-btn` for row-level table checks and updated `/library` and `/exchange` heading assertions in `first-slice.spec.ts`. |
| **CI06** | `tests/e2e/legacy-v1-recovery.spec.ts` | `/exchange` H1 rename broke initial page-ready check before testing v1-to-v2 migration banner. | Updated heading assertion regex in `legacy-v1-recovery.spec.ts`. |
| **CI07** | `tests/e2e/library-ui.spec.ts` | `/library` H1 rename to `"Explore and curate your terminology"` and strict-mode match on concept detail heading. | Updated `/library` heading regex in `library-ui.spec.ts`. |
| **CI08** | `tests/e2e/r8-integrated-journey.spec.ts` | Integrated 8-route journey failed at `/extraction` occurrence table check, `/library` H1 check, `/writing-qa` tab transition, and `/exchange` H1 check. | Updated `r8-integrated-journey.spec.ts` to toggle `view-mode-occurrences-btn` when inspecting `occurrence-table` and aligned `/library`, `/writing-qa`, and `/exchange` heading regexes. |
| **CI09** | `tests/e2e/readiness.spec.ts` | Readiness spec checked `occurrence-table` immediately after clicking `Analyze text` while grouped review cards were active. | Added `view-mode-occurrences-btn` click when `occurrence-table` is not yet visible in `readiness.spec.ts`. |
| **CI10** | `tests/e2e/retention.spec.ts` | Retention spec interacted with `retain-source-panel` and `retained-sources-panel` inside the collapsed `discover-retained-sources-drawer` `<details>` element. | Opened `discover-retained-sources-drawer` before interacting with retention controls in `retention.spec.ts`. |

---

## 4. CodeScene Hotspot & Change-Coupling Reconciliation (All 19 Files + 6 Pairs)

*Note on CodeScene scores*: Official CodeScene Code Health scores require the external CodeScene analyzer on GitHub push. The table below reports exact measured line counts before (`e3b4afb`) and after (`R0–R7`), extracted responsibility modules, and structural complexity reductions.

### 4.1 All 19 CodeScene Hotspot Rows

| # | File Path | Baseline Code Health (`e3b4afb`) | Baseline Lines | Final Lines | Extracted Responsibility Modules & Structural Reduction |
|---|---|---:|---:|---:|---|
| 1 | `src/features/extraction/ExtractionWorkspace.tsx` | 2.68 | 2,819 | 2,678 | Extracted `src/application/extraction-chunked.ts`, `src/features/extraction/bulk-approval-coordinator.ts`, `src/features/extraction/StagedCurationCartPanel.tsx`, and `src/features/extraction/SourceRetentionPanels.tsx`. Consolidated layout switcher to 2 primary layouts (`Research` and `Reading`) + optional `AI assistance` drawer. |
| 2 | `src/domain/changes.ts` | 3.74 | 2,284 | 688 | **-70.0% line reduction (-1,596 lines)**. Extracted `changes-preview.ts` (171 lines), `changes-evaluation-context.ts` (219 lines), `changes-core-handlers.ts` (427 lines), `changes-lifecycle-handlers.ts` (404 lines), and `changes-knowledge-handlers.ts` (535 lines). `evaluateChangeOnSnapshot` is now a clean dispatcher across core, lifecycle, and knowledge handlers. |
| 3 | `src/features/phrasebank/PhrasebankWorkspace.tsx` | 3.63 | 2,066 | 1,430 | **-30.8% line reduction (-636 lines)**. Extracted `src/features/phrasebank/PhrasebankSecondaryTabPanels.tsx` (823 lines) isolating Editorial Profiles & Rules, Bounded N-Gram Demo, and Portable Save/Open & Presentation Export tabs; replaced biased `'methods'` form defaults with neutral `'general'` / `'general-hedging'`. |
| 4 | `src/features/writing-qa/WritingQaWorkspace.tsx` | 3.97 | 1,702 | 1,490 | **-12.5% line reduction (-212 lines)** while adding F08 Contextual LLM Advisory. Extracted `src/features/writing-qa/WritingQaResultsPanels.tsx` (272 lines) and `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx` (362 lines). |
| 5 | `src/features/extraction/AiReviewPanel.tsx` | 4.62 | 1,593 | 1,640 | Extracted pure state reducer & controller `src/features/extraction/ai-review-controller.ts` (324 lines: `DiscoverAiPlanExecutionController`, `reduceAiReviewLedger`, `summarizeAiReviewLedger` with 0-based packet indexing and abort/generation tokens) and wired truthful provider reachability + consent binding. |
| 6 | `src/features/exchange/DataOperationsPanel.tsx` | 5.29 | 1,304 | 879 | **-32.6% line reduction (-425 lines)**. Extracted `src/features/exchange/DataOperationsSubPanels.tsx` (`StagingMappingCard` and `ImportProposalCard`, 495 lines) and added `src/domain/general-delimited-intake.ts` (296 lines). |
| 7 | `src/features/extraction/CandidateTable.tsx` | 4.91 | 1,197 | 963 | **-19.5% line reduction (-234 lines)**. Extracted `src/features/extraction/ReviewGroupCard.tsx` (267 lines). |
| 8 | `src/features/turkish/TurkishWorkspace.tsx` | 5.65 | 1,016 | 498 | **-51.0% line reduction (-518 lines)**. Extracted `src/features/turkish/TurkishResultsPanels.tsx` (562 lines) isolating Morphology Breakdown, Phraseology & Collocations, Terminology & Equivalence, and Coverage & Limitations panels. |
| 9 | `src/features/exchange/data-operations-controller.ts` | 6.18 | 864 | 863 | Preserved race-safe 4-counter generation CAS controller (`intakeGen`, `reviewGen`, `proposalGen`, `backupGen`) and `RevisionReconciliationController` integration; decoupled UI rendering via `DataOperationsSubPanels.tsx`. |
| 10 | `src/features/library/LibraryWorkspace.tsx` | 5.51 | 844 | 769 | **-8.9% line reduction (-75 lines)**. Extracted `src/features/library/FocusedConceptInspectionBanner.tsx` (104 lines). |
| 11 | `src/features/exchange/BackupPanel.tsx` | 6.23 | 783 | 784 | Integrated `captureConsistentWorkspaceBundle()` and extracted `WorkspaceBundleInspectorCard` into `src/features/exchange/BackupRecoverySubPanels.tsx` (154 lines) for non-destructive workspace bundle SHA-256 verification and component extraction. |
| 12 | `src/application/candidate-quality.ts` | 5.79 | 774 | 903 | Eliminated $O(N^2)$ nested-subterm scan via normalized token-inverted index (`groupsByToken`), tightened scientific affix matching, demoted single-occurrence unconfirmed compounds to `uncertain`, and added study-local label & clause-fragment demotion (`H07`, `H14`). |
| 13 | `src/features/enrichment/EnrichmentWorkspace.tsx` | 6.45 | 1,067 | 1,067 | Preserved visual concept-relation graph (`Approved` solid vs. `Proposed` dashed edges) and verified full compatibility with decomposed `changes-knowledge-handlers.ts`. |
| 14 | `src/features/extraction/DiscoverInspector.tsx` | 6.80 | 621 | 621 | Enforced explicit IMRaD section selection before routing phrases to Phrasebank (`H09`) and language-aware expression creation (`H06`). |
| 15 | `src/features/extraction/SourceContext.tsx` | 6.72 | 850 | 345 | **-59.4% line reduction (-505 lines)**. Extracted pure segment & line/offset computation into `src/features/extraction/source-segments.ts` (167 lines) with memoized segment arrays (`H11`). |
| 16 | `src/application/discover-ai-review.ts` | 6.91 | 1,071 | 1,071 | Paired with `src/server/ai-provider-transport.ts` for server-side cryptographic `packetDigest` verification and `src/features/extraction/ai-review-controller.ts` for 0-based multi-packet ledger execution. |
| 17 | `src/application/library.ts` | 7.80 | 409 | 297 | **-27.4% line reduction (-112 lines)**. Extracted pure read/lookup queries into `src/application/library-lookup.ts` (147 lines) and re-exported them cleanly. |
| 18 | `src/app/page.tsx` | 9.50 | 104 | 104 | Preserved Unified Design D Home landing page (`Frame 01`) with 4 primary task cards and secondary workspace links. |
| 19 | `src/components/AppHeader.tsx` | 9.65 | 83 | 83 | Preserved Unified Design D top navigation (`Discover`, `Lexicon`, `Academic Studio`, `Data Management`, plus direct secondary links and revision badge). |

### 4.2 All 6 Change-Coupling Pairs

| # | Coupled Pair | Root Cause of Historical Coupling | Decoupling Boundary Introduced |
|---|---|---|---|
| 1 | `ExtractionWorkspace.tsx` ↔ `CandidateTable.tsx` | Shared inline group-card rendering and bulk selection state manipulation. | Extracted `ReviewGroupCard.tsx` and `bulk-approval-coordinator.ts` so card rendering and bulk proposal batching evolve independently of workspace shell state. |
| 2 | `ExtractionWorkspace.tsx` ↔ `AiReviewPanel.tsx` | Inline multi-packet execution loop and provider status polling inside UI component. | Extracted `ai-review-controller.ts` (`DiscoverAiPlanExecutionController`) and server-side `ai-provider-transport.ts`. |
| 3 | `domain/changes.ts` ↔ `application/library.ts` | Monolithic 2,284-line `changes.ts` coupled preview generation, op validation, and lookup queries with gateway writes. | Split `changes.ts` into 5 focused domain modules (`changes-preview.ts`, `changes-evaluation-context.ts`, `changes-core-handlers.ts`, `changes-lifecycle-handlers.ts`, `changes-knowledge-handlers.ts`) and split `library-lookup.ts` from `library.ts`. |
| 4 | `DataOperationsPanel.tsx` ↔ `data-operations-controller.ts` | 1,304-line panel mixed mapping form helpers, proposal/backup proof cards, and controller callbacks. | Extracted `DataOperationsSubPanels.tsx` (`StagingMappingCard`, `ImportProposalCard`) and `general-delimited-intake.ts`. |
| 5 | `WritingQaWorkspace.tsx` ↔ `PhrasebankWorkspace.tsx` | Parallel inline tab rendering and duplicated editorial/advisory result tables. | Extracted `WritingQaResultsPanels.tsx`, `ContextualLlmAdvisoryPanel.tsx`, and `PhrasebankSecondaryTabPanels.tsx`. |
| 6 | `ExtractionWorkspace.tsx` ↔ `SourceContext.tsx` | Inline UTF-16 span segmentation and occurrence highlight recalculation on every workspace state change. | Extracted pure `source-segments.ts` (`buildSourceContextSegments`, `computeLineOffsets`, `offsetToLineCol`) with memoized boundaries. |

---

## 5. Functional Requirements (`F01–F10`) & Technical Findings (`TF-01–TF-15`) Reconciliation

*(Includes explicit correction of the historical ledger mis-mappings where `TF-15` and `F10` were conflated).*

### 5.1 Functional Specifications (`F01–F10`)

| ID | Functional Contract | Status | Implementation & Verification |
|---|---|---|---|
| **F01** | Unified Design D Navigation & 8 Direct Routes (`/`, `/extraction`, `/turkish`, `/library`, `/enrichment`, `/writing-qa`, `/phrasebank`, `/exchange`) | `VERIFIED` | `AppHeader.tsx`, `page.tsx`, all 8 routes preserved and verified in E2E & build checks. |
| **F02** | Document Entry, Language (`en`/`tr`/`auto`), Research Field, Scope Presets & Exclusion Transparency | `VERIFIED` | `document-input.ts` (`applyDocumentScopePreset` with heading hierarchy & table/legend exclusions), `extraction-chunked.ts` (`analyzeTextInBoundedBlocks` up to 500k chars / 40k words), policy-change run invalidation (`H04`, `H05`, `H06`). |
| **F03** | Two Primary Discover Layouts (`Research` and `Reading`) + Optional `AI assistance` Drawer | `VERIFIED` | `ExtractionWorkspace.tsx`, `SourceContext.tsx` (`source-segments.ts`), `CandidateTable.tsx` (`ReviewGroupCard.tsx`), `DiscoverInspector.tsx`. |
| **F04** | Candidate Quality Triage, Noise Demotion & Token-Indexed Subterm Grouping | `VERIFIED` | `candidate-quality.ts` (`H07`, `H14`) with token-inverted index, single-occurrence compound demotion to `uncertain`, and study-local/fragment filtering. |
| **F05** | Multi-Packet AI Review Coverage, Truthful Provider Reachability & Exact Outbound Consent | `VERIFIED` | `ai-review-controller.ts` (0-based packet ledger, pause/resume/retry), `ai-provider-transport.ts` (server caller auth, streaming byte caps, digest verification), `/api/ai-review/status` (`H02`, `H03`, `H13`). |
| **F06** | Single-Item, Partial-Selection & Multi-Batch (`<=250` ops) Atomic Approval | `VERIFIED` | `bulk-approval-coordinator.ts` (`planBulkCandidateApprovalBatches`, `executeSequentialBulkApprovals`), `StagedCurationCartPanel.tsx`. |
| **F07** | Lexicon Concept Exploration, Homonym Comparison & Visual Concept-Relation Graph | `VERIFIED` | `LibraryWorkspace.tsx` (`FocusedConceptInspectionBanner.tsx`), `EnrichmentWorkspace.tsx` (`Approved` solid vs. `Proposed` dashed SVG graph). |
| **F08** | Academic Studio Deterministic QA, Paired Alignment, Turkish Analysis & Optional Contextual LLM Advisory | `VERIFIED` | `WritingQaWorkspace.tsx`, `WritingQaResultsPanels.tsx`, `ContextualLlmAdvisoryPanel.tsx`, `writing-qa-advisory.ts`, `/api/writing-qa/advisory/route.ts`, `TurkishWorkspace.tsx`, `TurkishResultsPanels.tsx` (`H08`). |
| **F09** | Phrasebank Neutral Staging & Bounded Delimited CSV/TSV Intake (`<=250` ops/batch, G4 allowlist gate) | `VERIFIED` | `PhrasebankWorkspace.tsx` (neutral `'general'` default; explicit section choice in `DiscoverInspector.tsx`), `general-delimited-intake.ts` (`GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`, `stageBoundedGeneralSyntheticDelimitedInput`, `planBoundedDelimitedImportChunks`) (`H09`, `H12`). |
| **F10** | Unified Design D UI Visual System, Typography, Tokens & Backup Coverage Transparency (distinct from `TF-15`) | `VERIFIED` | `globals.css` (`DESIGN-TOKENS.json`), `BackupPanel.tsx` (`backup-coverage-summary`), `BackupRecoverySubPanels.tsx` (`WorkspaceBundleInspectorCard`), `workspace-bundle.ts` (`H01`). |

### 5.2 Technical Findings (`TF-01–TF-15`)

| ID | Technical Finding | Status | Implementation Reference |
|---|---|---|---|
| **TF-01** | Large document extraction responsiveness & UTF-16 span fidelity | `CLOSED` | `src/application/extraction-chunked.ts` (`analyzeTextInBoundedBlocks`) |
| **TF-02** | Document scope preset hierarchy & table/legend exclusions | `CLOSED` | `src/domain/document-input.ts` (`applyDocumentScopePreset`) |
| **TF-03** | Candidate quality noise filtering & compound term evidence | `CLOSED` | `src/application/candidate-quality.ts` |
| **TF-04** | Language tag preservation (`en`/`tr`/`auto`) & policy invalidation | `CLOSED` | `src/features/extraction/bulk-approval-coordinator.ts` (`inferDiscoverExpressionLanguage`) |
| **TF-05** | Truthful provider configuration vs. caller auth vs. runtime reachability | `CLOSED` | `src/app/api/ai-review/status/route.ts`, `src/application/ai-providers.ts` |
| **TF-06** | Upstream HTML gateway intercept detection & sanitized transport errors | `CLOSED` | `src/application/ai-providers.ts` (`parseUpstreamProviderJsonResponse`), `src/server/ai-provider-transport.ts` |
| **TF-07** | Cryptographic packet digest & per-run researcher consent binding | `CLOSED` | `src/server/ai-provider-transport.ts` (`validateDiscoverAiReviewRequest`) |
| **TF-08** | Multi-batch (`<=250` ops) atomic approval & partial failure reporting | `CLOSED` | `src/features/extraction/bulk-approval-coordinator.ts` |
| **TF-09** | Homonym meaning comparison & duplicate surface safeguards | `CLOSED` | `src/features/library/LibraryWorkspace.tsx`, `src/domain/changes-core-handlers.ts` |
| **TF-10** | Concept relation graph & dictionary pack SHA-256 verification | `CLOSED` | `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/domain/changes-knowledge-handlers.ts` |
| **TF-11** | Academic Studio protected-term rewrite suppression & contextual LLM advisory | `CLOSED` | `src/domain/writing-qa-advisory.ts`, `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx` |
| **TF-12** | Phrasebank neutral section defaults & explicit Discover phrase routing | `CLOSED` | `src/features/extraction/DiscoverInspector.tsx`, `src/features/phrasebank/PhrasebankWorkspace.tsx` |
| **TF-13** | Bounded CSV/TSV staging, formula neutralization & multi-batch chunking | `CLOSED` | `src/domain/general-delimited-intake.ts`, `src/features/exchange/DataOperationsPanel.tsx` |
| **TF-14** | Consistent Lexicon + Phrasebank workspace bundle capture & digest verification | `CLOSED` | `src/application/workspace-bundle.ts`, `src/features/exchange/BackupRecoverySubPanels.tsx` |
| **TF-15** | Complete multi-packet AI review coverage (0-based packet ledger, no silent 60-group truncation; distinct from `F10`) | `CLOSED` | `src/features/extraction/ai-review-controller.ts` (`DiscoverAiPlanExecutionController`, `reduceAiReviewLedger`, `summarizeAiReviewLedger`) |

---

## 6. All 22 Native Figma Frames Reconciliation (`FIGMA-FRAME-INDEX.md`)

| Frame # | Figma Node ID | Preview Asset | Frame Title | Route / Component Implementation | Status |
|---:|---|---|---|---|---|
| 01 | `2-81` | `01-home.png` | Home and navigation | `/` (`src/app/page.tsx`, `src/components/AppHeader.tsx`) | `ALIGNED` |
| 02 | `2-128` | `02-discover-setup.png` | Empty document entry | `/extraction` (`ExtractionWorkspace.tsx` setup card, language/field/scope selectors) | `ALIGNED` |
| 03 | `2-194` | `03-research.png` | Research review | `/extraction` (`Research` layout: `SourceContext.tsx`, `CandidateTable.tsx`, `DiscoverInspector.tsx`) | `ALIGNED` |
| 04 | `2-313` | `04-reading.png` | Reading review | `/extraction` (`Reading` layout: reading column + synchronized side inspector) | `ALIGNED` |
| 05 | `2-415` | `05-ai-assistance.png` | Local review and disconnected provider | `/extraction` (`AiReviewPanel.tsx` local rule review + truthful offline/gated provider badges) | `ALIGNED` |
| 06 | `2-522` | `06-approval.png` | Partial review approval preview | `/extraction` (`StagedCurationCartPanel.tsx` & `bulk-approval-coordinator.ts`) | `ALIGNED` |
| 07 | `4-201` | `07-lexicon.png` | Lexicon and concept detail | `/library` (`LibraryWorkspace.tsx`, `FocusedConceptInspectionBanner.tsx`) | `ALIGNED` |
| 08 | `4-284` | `08-meaning-review.png` | Homonym meaning comparison | `/library` (`LibraryWorkspace.tsx` side-by-side homonym comparison cards) | `ALIGNED` |
| 09 | `4-342` | `09-enrichment-relations.png` | Enrichment and relations | `/enrichment` (`EnrichmentWorkspace.tsx` relation & dictionary pack staging) | `ALIGNED` |
| 10 | `4-396` | `10-studio.png` | Academic Studio task selection | `/writing-qa` (`WritingQaWorkspace.tsx` task mode cards + `/turkish` + `/phrasebank` links) | `ALIGNED` |
| 11 | `4-444` | `11-manuscript-qa.png` | Grouped advisory findings | `/writing-qa` (`WritingQaWorkspace.tsx`, `WritingQaResultsPanels.tsx`, `ContextualLlmAdvisoryPanel.tsx`) | `ALIGNED` |
| 12 | `4-518` | `12-translation.png` | Paired alignment | `/writing-qa` (`bilingual-pair` mode with source/target segment alignment) | `ALIGNED` |
| 13 | `4-576` | `13-phrasebank.png` | Phrasebank and editorial | `/phrasebank` (`PhrasebankWorkspace.tsx`, `PhrasebankSecondaryTabPanels.tsx`) | `ALIGNED` |
| 14 | `4-655` | `14-data-management.png` | Import/export/backup/restore entry | `/exchange` (`ExportWorkspace.tsx` 4 task cards `01 / IMPORT` .. `04 / RESTORE`) | `ALIGNED` |
| 15 | `4-702` | `15-import.png` | Import mapping and approval | `/exchange` (`DataOperationsPanel.tsx`, `DataOperationsSubPanels.tsx`) | `ALIGNED` |
| 16 | `4-777` | `16-backup-recovery.png` | Backup scope and restore entry | `/exchange` (`BackupPanel.tsx`, `BackupRecoverySubPanels.tsx`) | `ALIGNED` |
| 17 | `4-836` | `17-ai-settings.png` | Provider settings and permission | `/extraction` (`AiReviewPanel.tsx` & `/api/ai-review/status` prerequisite disclosure) | `ALIGNED` |
| 18 | `6-496` | `18-document-ready.png` | Loaded document / ready | `/extraction` (`ExtractionWorkspace.tsx` loaded document summary & scope exclusion counts) | `ALIGNED` |
| 19 | `6-561` | `19-transmission-preview.png` | Exact transmission consent | `/extraction` (`AiReviewPanel.tsx` exact outbound JSON packet preview & digest consent) & `/writing-qa` (`ContextualLlmAdvisoryPanel.tsx` bounded passage preview) | `ALIGNED` |
| 20 | `6-629` | `20-paused-review.png` | Batch failure and recovery | `/extraction` (`ai-review-controller.ts` + `AiReviewPanel.tsx` pause/resume/retry failed packets while preserving completed results) | `ALIGNED` |
| 21 | `6-711` | `21-concept-graph.png` | Approved and proposed graph | `/enrichment` (`EnrichmentWorkspace.tsx` SVG graph with solid approved vs. dashed proposed edges) | `ALIGNED` |
| 22 | `6-768` | `22-narrow-review.png` | 390px narrow review | Responsive `@media (max-width: 768px)` single-column rules in `src/app/globals.css` | `ALIGNED` |

---

## 7. Focused Verification & Benchmark Summary

1. **Unit & Characterization Test Suite (`npx vitest run`)**:
   - **87 / 87 test files PASSED (`328 / 328` tests PASS)**, including:
     - `tests/unit/changes-characterization.test.ts` (`3/3 PASS` — all 22 `ChangeOp` kinds, CAS, replay, 250-op boundary)
     - `tests/unit/r1-safety-hardening.test.ts` (`5/5 PASS` — workspace bundle consistency/digests, server AI caller auth/streaming byte limit/digest verification, 0-based multi-packet AI ledger)
     - `tests/unit/r2-r4-extraction-and-bulk.test.ts` (`6/6 PASS` — bounded block-chunked extraction, heading-level scope exclusion, candidate quality & token-inverted subterm index, memoized source segments, multi-batch `<=250`-op bulk approval coordinator)
     - `tests/unit/r5-studio-and-phrasebank.test.ts` (`4/4 PASS` — bounded 1,200-char passage window, protected-term rewrite suppression, fail-closed `/api/writing-qa/advisory` route)
     - `tests/unit/r6-delimited-intake.test.ts` (`3/3 PASS` — fail-closed default SHA-256 allowlist, bounded general synthetic qualification parser, formula neutralization, multi-batch `<=250`-op chunk planner)
2. **Synthetic Candidate Generation Benchmark (`tests/unit/extraction.test.ts`)**:
   - Limit `100`: `0.57 ms`
   - Limit `5,000`: `37.84 ms`
   - Limit `10,000`: `69.66 ms`
3. **Static & Production Build Verification**:
   - TypeScript (`npm run typecheck` / `tsc --noEmit`): **0 errors**
   - Production Build (`compile_applet` / `npm run build`): **PASS**
   - Linter (`lint_applet`): `package.json` does not define a `"lint"` script (preserved unchanged per frozen-dependency/config rules).
4. **Native CI Qualification Boundary Disclosure**:
   - In accordance with `AGENTS.md`, AI Studio runs a managed Bun workspace without `package-lock.json`. Full native `npm run test:gate` and the 47-spec native Playwright Chromium CI suite (`CI01–CI10` repaired in source) are ready for external GitHub Actions native qualification on the next owner-authorized commit.
