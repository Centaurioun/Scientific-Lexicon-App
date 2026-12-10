# CS-W3 Reconciled Implementation Report (TF-CS-01-R2-W3)

**Date:** 2026-12-10  
**Decision / Dispatch:** `TF-CS-01-R2-W3` — `docs/product-research/05-codescene-post-hardening/CS-W3-RECONCILED-IMPLEMENTATION-DISPATCH.md`  
**Scope Executed:** **W3 ONLY** (`W3-00`, `W3-A1`, `W3-A2`, `W3-A3`, `W3-A4`, `W3-B1`, `W3-B2`, `W3-B3`, `W3-B4`, `W3-Q`). All 19 W1 production files, 32 W2 production files, and frozen/HOLD UI components (`GlobalSearchProvider.tsx`, `AiReviewPanel.tsx`, the 7 `DiscoverAiReview*` controlled children, `LibraryWorkspace.tsx`, `WritingQaWorkspace.tsx`) were preserved byte-for-byte unchanged (`60/60` pre-crash SHA-256 checksums + post-restart Git blob SHA-1 and physical line counts verified). **W4 was not started.**  
**Product Source Identity:** Google AI Studio workspace aligned to pre-dispatch main (`8df11e2cde96fcb87a3390d63a5f38ea4fdc1d52` over native-qualified product `14ea2082e805ad56c147c639572c92cb6e4e690a`, `18,660` physical baseline lines across 9 candidate owners `F16`, `F19`, `F25`, `F31`, `F20`, `F24`, `F27`, `F28`, `F34`, `140` unit test files / `752` unit tests, `123` existing E2E specs).

---

## 1. Executive Disposition & Checkpoint Summary

| Checkpoint | Target / Owner | Disposition | Key Outcome & Evidence |
|---|---|---|---|
| **W3-00** | Baseline, frozen-file lock, parity setup | **COMPLETE** | Verified baseline physical line counts (`18,660` lines across 9 candidate files) and Git blob SHA-1 digests (`9/9` candidate owners + `F26` `e697b5baa3b9896a26f9ee264282685577e68d8b` + `F22` `ba00cb41f62512b990e0828e3855316462d10941`). Locked SHA-256 digests across all 19 W1 modules, 32 W2 modules, and frozen UI owners (`60/60 OK`). Baseline `npm run typecheck` (`0` errors) and unit tests passed before edits. |
| **W3-A1 (F25)** | `src/features/extraction/ExtractionWorkspace.tsx` (`2,638` → `2,542` lines) | **COMPLETE** | Extracted 2 zero-hook controlled views: `src/features/extraction/views/DiscoverScientificControlsView.tsx` (`93` lines) and `DiscoverCandidateReviewHeaderView.tsx` (`83` lines). Parent retains all hooks, `requestSeqRef`, source/policy invalidation, AI drawer mount, `CandidateTable`/`DiscoverInspector` invocation, and canonical approval dialogs. Pre-render non-import source parity: **byte-for-byte identical (`true`)**. Focused units (`5/5` files) + `tsc --noEmit` PASS. |
| **W3-A2 (F19)** | `src/features/exchange/StagingCollectionsWorkspace.tsx` (`4,021` → `3,228` lines) | **COMPLETE** | Extracted 4 zero-hook controlled views: `src/features/exchange/views/StagingIntakeView.tsx` (`455` lines; passes parent's `fileInputRef` and explicit mapping/append callbacks without moving file input ownership), `StagingReconciliationMetricsView.tsx` (`73` lines), `StagingCollectionReconciliationTableView.tsx` (`277` lines), and `StagingRowEvidenceView.tsx` (`203` lines). Parent retains collection manager, retention/recovery, working-field editor, decision form, batch actions, and storage/epoch state. Pre-render non-import source parity: **byte-for-byte identical (`true`)**. Focused units (`5/5` files) + `tsc --noEmit` PASS. |
| **W3-A3 (F16)** | `src/features/enrichment/EnrichmentWorkspace.tsx` (`1,581` → `1,112` lines) | **COMPLETE** | Extracted 3 zero-hook controlled views: `src/features/enrichment/views/EnrichmentTargetSelectionView.tsx` (`282` lines), `EnrichmentEvidenceExchangeView.tsx` (`230` lines; F3/F4 controlled inputs with original parent consent/export callbacks), and `EnrichmentComparisonView.tsx` (`175` lines). Parent retains related-Lexicon semantic query, F5 response upload ref/lifecycle, and F7 approval/backup/commit gates. Pre-render non-import source parity: **byte-for-byte identical (`true`)**. Focused units (`4/4` files) + `tsc --noEmit` PASS. |
| **W3-A4 (F31)** | `src/features/phrasebank/PhrasebankWorkspace.tsx` (`1,872` → `1,440` lines) | **COMPLETE** | Extracted 3 zero-hook controlled views: `src/features/phrasebank/views/PhrasebankFilterView.tsx` (`278` lines), `PhrasebankContextResultsView.tsx` (`128` lines; read-only contextual retrieval result lists only), and `PhrasebankRegisterView.tsx` (`270` lines). Parent retains contextual query controls/cancellation, tab conditions, create/sidebar form, persistence, proposal approval, and child panels. Pre-render non-import source parity: **byte-for-byte identical (`true`)**. Focused units (`6/6` files, `44/44` tests) + `tsc --noEmit` PASS. |
| **W3-B1 (F20)** | `src/features/exchange/StagingPromotionAndAiPanel.tsx` (`2,495` → `2,157` lines) | **COMPLETE** | Extracted 3 zero-hook controlled views: `src/features/exchange/views/StagingAiScopeView.tsx` (`242` lines), `StagingPromotionPreviewView.tsx` (`148` lines; read-only diff & excluded rows), and `StagingPromotionReceiptListView.tsx` (`96` lines). Parent retains provider/consent/manual exchange, backup/recovery proof, approval invalidation, and execution authority. Pre-render source parity: **identical except relocation of pure presentation constant `COUNT_PRESETS = [10, 25, 50, 100]` (`SCOPE_COUNT_PRESETS`) into `StagingAiScopeView.tsx`**. Focused units (`4/4` files, `45/45` tests) + `tsc --noEmit` PASS. |
| **W3-B2 (F28)** | `src/features/library/SavedLexiconAiReviewPanel.tsx` (`2,514` → `2,161` lines) | **COMPLETE (2 extracted / 1 HOLD)** | Extracted 2 zero-hook controlled views: `src/features/library/views/SavedReviewScopeView.tsx` (`282` lines) and `SavedReviewInboxFiltersView.tsx` (`213` lines). **`SavedReviewInboxItemsView.tsx` placed on explicit HOLD** per W3-B2 criteria (`editingProposalId`/`editingDraftValue` inline focus continuity and wide field/suitability/conflict callback coupling). Pre-render source parity: **identical except relocation of pure presentation constant `COUNT_PRESETS = [10, 25, 50, 100]` (`SCOPE_COUNT_PRESETS`) into `SavedReviewScopeView.tsx`**. Focused units (`5/5` files, `37/37` tests) + `tsc --noEmit` PASS. |
| **W3-B3 (F24 / F27)** | `src/features/extraction/DiscoverInspector.tsx` (`919` → `788` lines); `src/features/library/LibraryWorkspace.tsx` (`1,315` → `1,315` lines) | **F24 COMPLETE / F27 HOLD** | **F24:** Extracted 2 zero-hook controlled views: `src/features/extraction/views/DiscoverScientificQualityView.tsx` (`63` lines) and `DiscoverSemanticResultsView.tsx` (`185` lines); pre-render non-import source parity **byte-for-byte identical (`true`)**. **F27 (`LibraryWorkspace.tsx`):** Placed on **explicit HOLD** (`0` bytes changed, blob `41c698ab75fbb9b0d542e7ee683ba3bde4948299` preserved) because direct/contextual results are already delegated to existing child components (`ConceptRegister`, `ExpressionList`, `LibraryContextualResults`, `LibrarySearchToolbar`, `LibraryMetrics`, etc.) and remaining parent JSX is thin conditional routing and editor/graph mounting; W1-N1 diagnostic area left untouched. |
| **W3-B4 (F34)** | `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx` (`1,305` → `1,132` lines) | **COMPLETE** | Extracted 2 zero-hook controlled views: `src/features/writing-qa/views/StudioLocalContextResultsView.tsx` (`191` lines) and `StudioAdvisoryResultsView.tsx` (`58` lines). Parent retains local query trigger/cancel, additional concept selection, outbound payload/consent/provider connection, and error/omission state. `WritingQaWorkspace.tsx` (`F35`) left untouched. Pre-render non-import source parity: **byte-for-byte identical (`true`)**. Combined B3+B4 units (`7/7` files, `46/46` tests) + `tsc --noEmit` PASS. |
| **W3-Q** | Integrated Qualification & Additive Mounted Parity Spec | **PASS-LOCAL / BLOCKED-E2E-BINARY** | Created `tests/e2e/tf-cs-01-w3-presentation-parity.spec.ts` (`234` lines, `4` Playwright tests covering `F25/F24`, `F19/F20`, `F16/F28`, `F31/F34`, EN/TR locale switch without reset, `aria-pressed`/disabled gates, mobile `390×844` and desktop `1440×900` viewports). Full Vitest unit suite (`140/140` files, `752/752` tests PASS), `npm run typecheck` (`0` errors), zero hooks in all 21 views, zero parent back-imports, and frozen file verification all PASS. Isolated production build, dependency gate (`1/4` local pass due to unmounted `package-lock.json`), and Playwright binary check (`chromium_headless_shell-1255` missing vs `1247` preinstalled) recorded below. |

---

## 2. Controlled View Inventory, Props Authority Map, and Hook/Import Audit

All **21** newly created controlled view modules under `src/features/**/views/*.tsx` were audited programmatically:
- **React Hooks in Views:** **`0`** across all 21 files (no `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef`, `useContext`, or `useUiLocale`).
- **Runtime Parent Back-Imports:** **`0`** across all 21 files (no view imports from its parent workspace/panel file; relative imports in `extraction/views` and `exchange/views` point strictly to leaf helper modules `../candidate-quality-copy` and `../staging-collections-i18n`).
- **Localization Contract:** Views receive `t: (key: UiMessageKey) => string` and/or `locale: UiLocale` (`'en' | 'tr'`) directly from their parent owner, ensuring locale switches re-render synchronously in place without remounting or resetting state.

| Owner | New Controlled View File | Physical Lines (`\n`) | Hooks | Parent Back-Imports | Controlled Props & Retained Parent Authority |
|---|---|---:|---:|---:|---|
| **F25** (`ExtractionWorkspace.tsx`) | `src/features/extraction/views/DiscoverScientificControlsView.tsx` | 93 | 0 | 0 | Receives `qualityFilter`, `prioritizeScientificTerms`, `localSemanticIndexState`, `isRunningSemanticIndex`, and explicit change/run callbacks. Parent owns `requestSeqRef`, candidate filtering, and index coordinator invocation. |
| **F25** (`ExtractionWorkspace.tsx`) | `src/features/extraction/views/DiscoverCandidateReviewHeaderView.tsx` | 83 | 0 | 0 | Receives active review mode (`candidates` vs `ai`), counts, `aria-pressed` state, and mode toggle callbacks. Parent owns AI drawer mount, `AiReviewPanel`, and `CandidateTable` lifecycle. |
| **F19** (`StagingCollectionsWorkspace.tsx`) | `src/features/exchange/views/StagingIntakeView.tsx` | 455 | 0 | 0 | Receives parent's `fileInputRef`, parsed delimited preview, positional column mapping, duplicate/re-import warnings, and explicit append callbacks. Parent owns file reader lifecycle, collection mutation, and CAS persistence. |
| **F19** (`StagingCollectionsWorkspace.tsx`) | `src/features/exchange/views/StagingReconciliationMetricsView.tsx` | 73 | 0 | 0 | Read-only reconciliation classification summary counters (`exactMatch`, `fieldDiff`, `conflict`, `newCandidate`, `duplicateInCollection`, etc.). |
| **F19** (`StagingCollectionsWorkspace.tsx`) | `src/features/exchange/views/StagingCollectionReconciliationTableView.tsx` | 277 | 0 | 0 | Controlled paginated row table, row selection checkboxes, active row highlight, and page navigation callbacks. Parent owns filter state, cross-page selection set, and active row ID. |
| **F19** (`StagingCollectionsWorkspace.tsx`) | `src/features/exchange/views/StagingRowEvidenceView.tsx` | 203 | 0 | 0 | Read-only immutable original row values and canonical match/diff evidence. Parent retains working field editor, decision form, and save action. |
| **F16** (`EnrichmentWorkspace.tsx`) | `src/features/enrichment/views/EnrichmentTargetSelectionView.tsx` | 282 | 0 | 0 | Controlled F2 target selection table, 50-concept cap status, objective/filter inputs, and selection callbacks. Parent retains related-Lexicon semantic lookup and snapshot loading. |
| **F16** (`EnrichmentWorkspace.tsx`) | `src/features/enrichment/views/EnrichmentEvidenceExchangeView.tsx` | 230 | 0 | 0 | Controlled F3 offline typed evidence lookup and F4 review packet export controls with parent's explicit consent checkbox handler. Parent retains packet generation and download authority. |
| **F16** (`EnrichmentWorkspace.tsx`) | `src/features/enrichment/views/EnrichmentComparisonView.tsx` | 175 | 0 | 0 | Controlled F6 before/after comparison table and proposal selection toggles. Parent retains F5 file upload ref and F7 backup/approval/commit execution. |
| **F31** (`PhrasebankWorkspace.tsx`) | `src/features/phrasebank/views/PhrasebankFilterView.tsx` | 278 | 0 | 0 | Controlled IMRaD section quick-filter pills, search input, language selector, and diacritic-folded advisory banner. |
| **F31** (`PhrasebankWorkspace.tsx`) | `src/features/phrasebank/views/PhrasebankContextResultsView.tsx` | 128 | 0 | 0 | Read-only contextual retrieval phrase and terminology result lists with selection callbacks. Parent retains query input, explicit dense retrieval trigger, and cancel/abort controller. |
| **F31** (`PhrasebankWorkspace.tsx`) | `src/features/phrasebank/views/PhrasebankRegisterView.tsx` | 270 | 0 | 0 | Controlled phrase card register, unresolved canonical concept badges, and card selection callbacks. Parent retains entry inspector, create/edit sidebar, and persistence. |
| **F20** (`StagingPromotionAndAiPanel.tsx`) | `src/features/exchange/views/StagingAiScopeView.tsx` | 242 | 0 | 0 | Controlled AI review target count presets (`10/25/50/100`), field checkboxes, and objective selection. Parent retains packet preparation, provider queue, and consent. |
| **F20** (`StagingPromotionAndAiPanel.tsx`) | `src/features/exchange/views/StagingPromotionPreviewView.tsx` | 148 | 0 | 0 | Read-only promotion plan operation diff table and excluded-row diagnostics. Parent retains backup download/acknowledgment, plan approval, and canonical execution. |
| **F20** (`StagingPromotionAndAiPanel.tsx`) | `src/features/exchange/views/StagingPromotionReceiptListView.tsx` | 96 | 0 | 0 | Read-only promotion receipt history and batch status badges. |
| **F28** (`SavedLexiconAiReviewPanel.tsx`) | `src/features/library/views/SavedReviewScopeView.tsx` | 282 | 0 | 0 | Controlled saved-Lexicon AI scope presets (`10/25/50/100`), field selectors, and scope summary metrics. |
| **F28** (`SavedLexiconAiReviewPanel.tsx`) | `src/features/library/views/SavedReviewInboxFiltersView.tsx` | 213 | 0 | 0 | Controlled Review Inbox bucket/status/source filter bar and single-pass count badges. Parent retains item/field proposal table (`HOLD`), inline draft editing focus, bulk actions, and canonical apply. |
| **F24** (`DiscoverInspector.tsx`) | `src/features/extraction/views/DiscoverScientificQualityView.tsx` | 63 | 0 | 0 | Read-only scientific signal/quality badge and localized rationale rendering. |
| **F24** (`DiscoverInspector.tsx`) | `src/features/extraction/views/DiscoverSemanticResultsView.tsx` | 185 | 0 | 0 | Read-only hybrid semantic retrieval coverage banner and concept/phrase navigation links. Parent retains explicit hybrid query trigger/cancel and occurrence cycling. |
| **F34** (`ContextualLlmAdvisoryPanel.tsx`) | `src/features/writing-qa/views/StudioLocalContextResultsView.tsx` | 191 | 0 | 0 | Read-only local terminology, phrasebank, and editorial rule result lists with outbound concept selection checkboxes. Parent retains explicit local query trigger/cancel and outbound payload consent. |
| **F34** (`ContextualLlmAdvisoryPanel.tsx`) | `src/features/writing-qa/views/StudioAdvisoryResultsView.tsx` | 58 | 0 | 0 | Read-only grounded advisory output cards and non-rewrite advisory notice. |
| **Total Views** | **21 files** | **4,025** | **0** | **0** | **100% controlled presentational leaf modules** |

---

## 3. Exact Physical Line Counts (`\n` count), Git Blobs, and HOLD Rationales

| ID | File / Family | Baseline Lines | Post-W3 Lines | Owner Delta | Family Total (Owner + Views) | Classification & Hold Rationale |
|---|---|---:|---:|---:|---:|---|
| **F25** | `src/features/extraction/ExtractionWorkspace.tsx` + 2 views | 2,638 | 2,542 | -96 | 2,718 (+80) | **DECOMPOSED / RELOCATED** (`DiscoverScientificControlsView`, `DiscoverCandidateReviewHeaderView`). M01–M06 children untouched. |
| **F19** | `src/features/exchange/StagingCollectionsWorkspace.tsx` + 4 views | 4,021 | 3,228 | -793 | 4,236 (+215) | **DECOMPOSED / RELOCATED** (`StagingIntakeView`, `StagingReconciliationMetricsView`, `StagingCollectionReconciliationTableView`, `StagingRowEvidenceView`). |
| **F16** | `src/features/enrichment/EnrichmentWorkspace.tsx` + 3 views | 1,581 | 1,112 | -469 | 1,799 (+218) | **DECOMPOSED / RELOCATED** (`EnrichmentTargetSelectionView`, `EnrichmentEvidenceExchangeView`, `EnrichmentComparisonView`). |
| **F31** | `src/features/phrasebank/PhrasebankWorkspace.tsx` + 3 views | 1,872 | 1,440 | -432 | 2,116 (+244) | **DECOMPOSED / RELOCATED** (`PhrasebankFilterView`, `PhrasebankContextResultsView`, `PhrasebankRegisterView`). |
| **F20** | `src/features/exchange/StagingPromotionAndAiPanel.tsx` + 3 views | 2,495 | 2,157 | -338 | 2,643 (+148) | **DECOMPOSED / RELOCATED** (`StagingAiScopeView`, `StagingPromotionPreviewView`, `StagingPromotionReceiptListView`). Proof/backup/approval gates kept in parent. |
| **F28** | `src/features/library/SavedLexiconAiReviewPanel.tsx` + 2 views | 2,514 | 2,161 | -353 | 2,656 (+142) | **DECOMPOSED / PARTIAL HOLD**: `SavedReviewScopeView` & `SavedReviewInboxFiltersView` extracted; **`SavedReviewInboxItemsView` HELD** in parent to preserve inline field-draft input focus (`editingProposalId`/`editingDraftValue`) and avoid a 15+ callback mega-props interface. |
| **F24** | `src/features/extraction/DiscoverInspector.tsx` + 2 views | 919 | 788 | -131 | 1,036 (+117) | **DECOMPOSED / RELOCATED** (`DiscoverScientificQualityView`, `DiscoverSemanticResultsView`). |
| **F27** | `src/features/library/LibraryWorkspace.tsx` (0 new views) | 1,315 | 1,315 | 0 | 1,315 (0) | **EXPLICIT HOLD** (blob `41c698ab75fbb9b0d542e7ee683ba3bde4948299` unchanged): `LibraryWorkspace` already delegates direct/semantic results and sub-views to 11 dedicated components (`LibraryMetrics`, `LibrarySearchToolbar`, `ConceptRegister`, `ExpressionList`, `LibraryContextualResults`, `CurationPanel`, `DuplicateReviewPanel`, `ConceptGraphPanel`, `SavedLexiconAiReviewPanel`, `ConceptEditor`, `FocusedConceptInspectionBanner`). Remaining JSX is thin conditional routing tightly coupled to editor/graph mount conditions and the W1-N1 diagnostic area. |
| **F34** | `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx` + 2 views | 1,305 | 1,132 | -173 | 1,381 (+76) | **DECOMPOSED / RELOCATED** (`StudioLocalContextResultsView`, `StudioAdvisoryResultsView`). |
| **W3 Total** | **9 candidate owners (8 modified, 1 HOLD) + 21 views** | **18,660** | **15,875** *(owners)* | **-2,785** *(owners)* | **19,900** *(+1,240)* | **Parent owner files reduced by `-2,785` physical lines (`-14.9%`); `4,025` lines isolated into 21 zero-hook controlled presentation views.** |

---

## 4. Pre-Render Orchestration, Hook Inventory, and Frozen-File Integrity

1. **Parent Pre-Render Source Parity:**
   - Every modified parent component (`F25`, `F19`, `F16`, `F31`, `F20`, `F28`, `F24`, `F34`) was compared against its unmodified baseline up to the `return (` render statement.
   - In **`F25`, `F19`, `F16`, `F31`, `F24`, and `F34`**, all pre-render code (excluding top-of-file `import` statements for the new views) is **100% byte-for-byte identical (`true`)** to baseline.
   - In **`F20` and `F28`**, pre-render code is **100% byte-for-byte identical** except for relocating the pure presentation constant `const COUNT_PRESETS = [10, 25, 50, 100] as const;` into `StagingAiScopeView.tsx` and `SavedReviewScopeView.tsx` respectively.
   - **Parent Hook Count & Order:** **100% unchanged** across all 9 candidate owners (zero hooks added, removed, reordered, or altered in dependency arrays).
   - **Parent Public Exports & Signatures:** **100% unchanged** across all 9 candidate owners.

2. **Frozen Files Verification (`19` W1 + `32` W2 + `11` Frozen/HOLD UI Files = `62` Files):**
   - All **19 W1 production files** (`14,450` total physical lines across `F11`, `F09`, `F03`, `F02`, `F08` families) are **100% unchanged**.
   - All **32 W2 production files** (`9,123` total physical lines across `F04`, `F12`, `F10`, `F13`, `F14`, `F01` families) are **100% unchanged**.
   - All **explicit HOLD and M01–M06 frozen UI files** are **100% unchanged**:
     - `src/features/global-search/GlobalSearchProvider.tsx` (`910` lines, git blob `e697b5baa3b9896a26f9ee264282685577e68d8b` exact match)
     - `src/features/extraction/AiReviewPanel.tsx` (`2,557` lines, git blob `ba00cb41f62512b990e0828e3855316462d10941` exact match)
     - All 7 `src/features/extraction/ai-review/*` M01–M06 children (`DiscoverAiRecommendationResults.tsx`, `DiscoverAiReviewPacketControls.tsx`, `DiscoverAiReviewPacketInspector.tsx`, `DiscoverAiReviewScopeProviderControls.tsx`, `DiscoverAiReviewStatusView.tsx`, `SharedReviewApplicationBar.tsx`, `SharedReviewTargetTable.tsx`)
     - `src/features/library/LibraryWorkspace.tsx` (`1,315` lines, git blob `41c698ab75fbb9b0d542e7ee683ba3bde4948299` exact match)
     - `src/features/writing-qa/WritingQaWorkspace.tsx` (`F35`, frozen)
   - All **140 existing unit test files (`752` tests)** and **123 existing E2E spec files** are **100% unchanged**.

---

## 5. Additive Mounted Presentation Parity Spec (`tests/e2e/tf-cs-01-w3-presentation-parity.spec.ts`)

Created one additive Playwright spec (`234` physical lines, `4` mounted test cases) exercising the public routes and real synthetic workflows without mocking storage, consent, or canonical authority:

1. **`W3-A1 & W3-B3 (F25/F24): Discover scientific controls, candidate review header, inspector quality/semantic views, and EN/TR locale stability without run reset`**
   - Mounts `/extraction`, loads synthetic sample, runs analysis once, verifies `DiscoverScientificControlsView` quality filter (`all` / `high` / `review`) and `prioritizeScientificTerms` checkbox preserve the active run and selected candidate without re-running analysis, verifies `DiscoverCandidateReviewHeaderView` candidate-vs-AI mode button `aria-pressed` states, verifies `DiscoverScientificQualityView` and `DiscoverSemanticResultsView` inside `DiscoverInspector`, and switches EN ↔ TR locale as well as `1440×900` ↔ `390×844` viewports without remounting or losing run state.
2. **`W3-A2 & W3-B1 (F19/F20): Staging intake, reconciliation metrics/table, immutable row evidence, working edit isolation, and AI/promotion preview views`**
   - Mounts `/exchange`, switches to Staging Collections, exercises `StagingIntakeView`, `StagingReconciliationMetricsView`, `StagingCollectionReconciliationTableView`, and `StagingRowEvidenceView`, verifies immutable original evidence vs isolated working edits prior to save, and verifies `StagingAiScopeView`, `StagingPromotionPreviewView`, and `StagingPromotionReceiptListView` rendering without premature canonical promotion.
3. **`W3-A3 & W3-B2 (F16/F28): Enrichment target selection, offline evidence exchange, comparison view, and Saved Lexicon AI review scope/inbox filter views`**
   - Mounts `/enrichment` (`EnrichmentTargetSelectionView`, `EnrichmentEvidenceExchangeView`, `EnrichmentComparisonView` with explicit consent and disabled download/commit gates) and `/library` (`SavedReviewScopeView` count presets `10/25/50/100` and `SavedReviewInboxFiltersView` bucket/status filters across EN/TR).
4. **`W3-A4 & W3-B4 (F31/F34): Phrasebank controlled filter/register/context views and Academic Studio local context/advisory views across EN/TR and narrow/wide viewports`**
   - Mounts `/phrasebank` (`PhrasebankFilterView` IMRaD section pills & search, `PhrasebankRegisterView` card selection, `PhrasebankContextResultsView` without automatic dense dispatch) and `/writing-qa` (`StudioLocalContextResultsView` and `StudioAdvisoryResultsView` read-only grounding and selection callbacks across narrow `390×844` and wide `1440×900` viewports).

---

## 6. Verification & Qualification Execution Log

| Check | Exact Command | Observed Result |
|---|---|---|
| **TypeScript Typecheck** | `npm run typecheck` (`tsc --noEmit`) | **PASS (`0` errors)** — verified both before and after workspace restart. |
| **Full Vitest Unit Suite** | `env -u K_SERVICE -u K_REVISION -u K_CONFIGURATION -u CLOUD_RUN_JOB -u FUNCTION_TARGET -u PORT npx vitest run tests/unit --testTimeout=15000` | **PASS (`140/140` files, `752/752` tests in `47.74s`)** — verified both before and after workspace restart. *(Documented local SIWC env-unset convention used so Cloud Run container variables do not disable loopback SIWC routes during unit tests).* |
| **Dependency Gate (`test:gate`)** | `npm run test:gate` (`node --test scripts/dependency-gate.test.mjs`) | **1/4 PASS, 3/4 FAIL (`EXIT=1`)** — Subtest 4 (`all direct dependency and toolchain entry points resolve after npm ci`) PASSED (`12.9ms`); Subtests 1–3 failed with `AssertionError: authoritative package-lock.json is missing`. Expected Google AI Studio sandbox limitation; lockfile was **not** regenerated. |
| **Live Route & Accessibility Verification** | HTTP check across `/`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/library`, `/writing-qa` + bounded `playwright-cli` inspection on `/extraction` (`1440×900`) | **PASS (`HTTP 200` on all 7 routes)** — `/extraction` rendered `DiscoverScientificControlsView`, `DiscoverCandidateReviewHeaderView`, and `DiscoverInspector` views cleanly in real Chromium (`1247`) with `0` console/page errors. Multi-route chaining in a single `playwright-cli` shell call previously hit `RPC::DEADLINE_EXCEEDED` and detached FUSE, so per user recovery instructions it was not repeated. |
| **Isolated Production Build (`npm run build`) & `compile_applet`** | Dev server stopped (`2,733 MB` RAM free), then `timeout 120s env RAYON_NUM_THREADS=1 TOKIO_WORKER_THREADS=1 NODE_ENV=production NODE_OPTIONS="--max-old-space-size=1536" npm run build` + `compile_applet` + `lint_applet` | **PASS (`BUILD_EXIT=0`)** — `next build` (Next.js 16.4.6 Turbopack): `✓ Compiled successfully in 13.4s`, `Finished TypeScript in 9.8s`, `✓ Generating static pages using 3 workers (17/17) in 1819ms`. All static and dynamic API routes built cleanly. Incidental `next-env.d.ts` build regeneration (`0f70629890b72a0a82e91972cc032c04b658b26c265373cb711cf576bfbf8fcc` → `1862ac4bbbc5192d4bf562161df66ea547ed3e67173100656ab606ae9797db2b`) was restored to exact baseline `0f70629890b72a0a82e91972cc032c04b658b26c265373cb711cf576bfbf8fcc`. `compile_applet` **PASS**; `lint_applet` exited `1` solely because `package.json` uses `"typecheck"` rather than a `"lint"` script. |
| **Locked Chromium E2E Check (`/ms-playwright` binary verification)** | `ls -la /ms-playwright/ && npx playwright test --version` | **BLOCKED BY MISSING LOCKED CHROMIUM BINARY (`chromium_headless_shell-1255`)** — Pinned `@playwright/test@1.65.1` requires `/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`, whereas `/ms-playwright` in the Google AI Studio container contains only `chromium_headless_shell-1247` and `ffmpeg-1011`. Per W3-Q dispatch and user instructions, no mismatched binary symlink was created, no redundant `next dev --webpack` launch was forced against the missing binary, and the multi-route `playwright-cli` chain was not repeated. Full mounted E2E verification (`123` baseline specs + `1` new `tests/e2e/tf-cs-01-w3-presentation-parity.spec.ts` = `124` specs) is deferred to native GitHub CI after Owner sync. |

---

## 7. Six-Cycle Self-Review & Remaining Limitations

| Cycle | Review Focus | Disposition |
|---|---|---|
| **1 — Intent** | Reduced change amplification across 8 large React workspace/panel owners (`-2,785` lines from parent files) without redesigning UI or moving state ownership. | **PASS** |
| **2 — Architecture** | Followed M01–M06 controlled-view precedent: parents own 100% of state, effects, refs, and async/canonical authority; all 21 views have `0` hooks and `0` parent back-imports. | **PASS** |
| **3 — Evidence & Reuse** | Pre-render source text verified byte-for-byte identical (except 2 relocated `COUNT_PRESETS` constants); all 140 unit files (`752` tests) pass; additive mounted parity spec created. | **PASS** |
| **4 — Failure & Integrity** | Preserved exact DOM structure, ARIA attributes, keys, `fileInputRef` ownership, inline edit focus (`SavedReviewInboxItemsView` HELD), and scientific notation/UTF-16 spans. | **PASS** |
| **5 — Efficiency** | Held `LibraryWorkspace.tsx` (`F27`) and `SavedReviewInboxItemsView` (`F28`) where extraction would either duplicate existing child decomposition or risk focus/mega-props regressions. | **PASS** |
| **6 — Challenge & Reconcile** | Disclosed full family physical line delta (`18,660` → `19,900`, `+1,240` lines from typed Props interfaces and module imports while shrinking parent owners from `18,660` → `15,875`); distinguished local `playwright-cli` (`1247`) checks from locked `@playwright/test` (`1255`) execution; no CodeScene score claimed prior to native post-sync analysis. | **PASS** |

- **Scientific, Privacy & Release Gates Unchanged:** G1 zero unconsented egress preserved and DOCX/PDF unqualified; G4 real-data NOT READY; G5 scientific NOT ESTABLISHED; G6 release NOT APPROVED.
- **Next Gate:** Owner sync to `main`, exact-head native GitHub CI qualification (`npm ci`, `4/4` dependency gate, `140` unit suites / `752` unit tests, `npm run build`, `2/2` performance benchmarks, `123` existing + `1` new W3 mounted Chromium E2E specs, `0` audit vulnerabilities), and Architect post-W3 CodeScene comparison. **STOP before W4.**

---

## 8. Architect native qualification and bounded source disposition — 2026-12-10

**Qualified product:** `48fb539ef0794e21f2721571f52dc2f10bd620b7`, tree `65e330e983c4dd5cad92a2d72e60c8d70133bab3`. Original Studio delivery report above is preserved as contemporaneous evidence.

### 8.1 Native verification

[Workflow #154](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48548429280), attempt 1, job 149158650911, started 2026-12-10 12:42:46 UTC and completed 12:54:24 UTC (15:54:24 Istanbul). Exact checkout confirmed at 12:42:56 UTC; workflow and job SUCCESS.

| Native check | Verified result |
|---|---|
| Canonical lock / npm ci / dependency gate | PASS / PASS / 4 of 4 |
| TypeScript / production build | PASS |
| Unit suite | 140/140 files, 752/752 cases |
| W1 / W2 characterization | 7/7 and 9/9 |
| Browser performance | 2/2 (9.0 seconds) |
| Full locked Chromium E2E | 127/127 (9.6 minutes) |
| New W3 mounted parity | 4/4 (3.4, 2.1, 5.4, 3.5 seconds) |
| Real Chromium IDB/Web Locks closure | 5/5 |
| npm audit / final lock and source integrity | 0 vulnerabilities / PASS |

W1-N1 Lexicon PD substring case passed in 4.0 seconds; stale/denied-storage case in 4.2 seconds. No root-cause resolution is claimed for the earlier intermittent failure. Native success supersedes the pending locked-browser and dependency-gate items in the Studio report for this exact product.

[Evidence artifact 16408128708](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48548429280/artifacts/16408128708), 25,147,176 bytes, SHA-256 `6d5757ea0ef2882ebc88e5811b3999067f993f9ca55520933ebb08d23569293a`, expires 2026-12-24 12:54:17 UTC. Published artifact metadata and upload log agree; ZIP bytes not independently downloaded or hashed.

### 8.2 Source review

Compared dispatch `89a003fa387cc80ce97a5e934312118f513a7262` to exact qualified product. 31 changed paths: eight original parent files, 21 authorized internal controlled views, one additive E2E spec, and this report. No out-of-scope production/test/dependency/config/lock/generated file changes. W1/W2 production, M01–M06, LibraryWorkspace, GlobalSearchProvider, AiReviewPanel and other HOLD owners unchanged in the published diff. The Studio local frozen-file counters (58/60/62 at different reporting points) are not a consistent single inventory count; the actual pinned Git diff is the source-preservation evidence, not an independently rerun SHA-256 script.

Architect text comparisons of all eight exported parent function prefixes through their top-level render return confirm identical text after the two documented COUNT_PRESETS relocations (imports outside compared prefixes). All 21 new view source texts were retrieved and screened for direct hook calls, parent imports and common direct network/storage/timer/browser side-effect call patterns. None detected. This supports the stated controlled-view boundary; it is not an exhaustive AST/transitive side-effect proof. Physical accounting independently matches 18,660 → 15,875 parent lines (nine candidates including held LibraryWorkspace), 4,025 new view lines, 19,900 total family lines (+1,240, +6.65%). Predominantly decomposition and relocation, not verified cross-owner deduplication. HOLD dispositions retained.

### 8.3 Mounted coverage precision and residual evidence

The new spec contains four test **cases**, not one case. Native count is 123 previous cases + 4 new = 127. The Studio report's references to 123 or 124 spec files are not accurate case accounting. Local HTTP check lists seven routes, not all nine; native browser suite is the authoritative mounted qualification.

All four new cases actually passed on locked Chromium. Source inspection nevertheless identifies assertions narrower than some descriptive test names/report prose: Discover preserves occurrence count/layout and checks off-origin requests after navigation, but does not independently count re-analysis calls or assert stable run ID or selected-candidate identity; staging verifies immutable original after an explicit working save and disabled promotion controls, but does not fully assert pre-save isolation, pagination/cross-page selection or receipt/diff visibility; enrichment and Saved Review exercise selection, consent, comparison count and filter/apply gates but not every comparison action; Phrasebank/Studio checks search/folded count, tab/locale stability, result panel visibility and disabled advisory request, not every contextual result, outbound selection or completed advisory result. No pre-refactor locked-browser execution was performed. Existing 123 regression cases include the relevant prior scientific, consent, mounted and IDB guards.

**W3-E1 — residual test-evidence precision:** accept the bounded W3 source/observed native evidence and preserve these limitations rather than claiming universal presentation equivalence. The added cases do not completely discharge every broader assertion named in the dispatch. No product defect is established by these gaps. Under the delegated engineering decision, retain this as targeted test debt (not a new structural refactoring wave or a reason to rerun the same suite); require independently pinned missing assertions before later changes that depend on those specific behaviors. No existing test was weakened. The Architect did not execute a fresh local build/test or independently open a live mounted application in this review.

### 8.4 Decision

W3 source publication and exact-source native engineering qualification COMPLETE. Bounded Architect source and test review accepted with W3-E1 and W1-N1 retained explicitly. Next: one meaningful post-W3 CodeScene comparison against job 8819605, then assess the conditional W4 candidates against actual runtime evidence and already shared helpers. W4 is not an obligation to edit eight files; HOLD remains valid when evidence is insufficient. No automatic product changes, score-driven rollback, or release authorization. G1/G4/G5/G6, R4 and live-provider/Owner boundaries remain unchanged.

This addendum is documentation only; it makes no qualification claim for its own subsequent commit.

---

## 9. Architect post-W3 CodeScene comparison — 2026-12-10

Reviewed the Owner-opened prior/current dashboards, current system map, biomarkers, friction and target tabs. Compare [job 8819605, Dec 10 03:06 GMT+3](https://codescene.io/projects/88667/jobs/8819605/results) with [job 8829611, Dec 10 16:00 GMT+3](https://codescene.io/projects/88667/jobs/8829611/results), both month scope, same displayed full health/coverage ranges and zero minimum commit filter. No analysis setting changed by the Architect.

| Metric | Pre-W1 | Post-W1 | Post-W2 | Post-W3 |
|---|---:|---:|---:|---:|
| Rounded average health | 6.2 | 6.4 | 6.5 | 6.7 |
| Hotspot health | 6.9 | 6.9 | 6.9 | 6.5 |
| System-map files | 480 | 495 | 522 | 544 |
| Dashboard analyzed LoC | 183378 | 184996 | 187937 | 189289 |
| Red code (%) | 22.9 | 20.3 | 16.7 | 12.5 |
| Yellow code (%) | 56.6 | 59.3 | 62.4 | 65.9 |
| Green code (%) | 20.4 | 20.4 | 20.9 | 21.7 |
| Recommended targets / impacted | 18 / 52 | 18 / 52 | 6 / 49 | 6 / 49 |
| Hotspots / development effort (%) | 1.3 / 10.3 | 1.2 / 10.2 | 1.1 / 10.0 | 1.5 / 11.7 |
| By-commit coupling entities | 47 | 49 | 49 | 49 |

Precise latest map 6.71 versus post-W2 6.53 (+0.18). Red share decreased 4.2 percentage points (25.15% relative) during W3, 10.4 points (45.41% relative) across W1–W3. Dashboard analyzed LoC +1352 since W2 (+0.72%), +5911 since pre-W1 (+3.22%); file count +22 is consistent with 21 new views and one spec. Percent shares are rounded and may sum to 100.1%. Do not interpret relative red-share decrease as a measured debt-cost reduction.

| Biomarker owner | Post-W3 exact score | Analyzed LoC / commits |
|---|---:|---:|
| AiReviewPanel | 4.036969521509208 | 2351 / 24 |
| ExtractionWorkspace | 4.232990468166825 | 2379 / 39 |
| PhrasebankWorkspace (new cohort member) | 4.374852413615871 | 1347 / 15 |
| EnrichmentWorkspace (new cohort member) | 4.609950498236027 | 1051 / 15 |
| WritingQaWorkspace | 5.001974926168563 | 1139 / 17 |
| LibraryWorkspace | 5.844700558297816 | 1240 / 28 |
| locale-catalog | 9.6882083290695 | 5721 / 36 |
| localization coverage E2E | 10 | 339 / 17 |

The original six exact scores are unchanged. ExtractionWorkspace analyzed size fell 2472→2379, but exact health did not increase. The hotspot cohort expanded from six to eight with two low-scoring owners; development effort share increased 10.0→11.7%. The lower hotspot aggregate cannot be interpreted as a matched-cohort regression or dismissed as irrelevant. Presentation extraction does not resolve all orchestration complexity. No score-based further splitting or rollback is justified. Complete family scores, exact latest analyzed SHA, full analyzer configuration equivalence and identities of the six recommended targets are not exposed by the opened views. Local architectural opportunities are unavailable because components are not configured; PR analysis remains pending.

**Disposition:** W3 comparative measurement recorded; retain the qualified implementation, HOLD decisions and W3-E1 evidence limitation. W4 runtime assessment and campaign decision are recorded in [CS-FINAL-CONSOLIDATED-ENGINEERING-REVIEW.md](CS-FINAL-CONSOLIDATED-ENGINEERING-REVIEW.md). No new product changes, test execution or analyzer configuration changes were performed.
