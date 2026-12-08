# UX/UI, Information Architecture, Accessibility, Localization & Academic User Journeys (Post-TF-AI-01)

**Specialist:** Specialist 7 — Product Strategy, UI/UX, Accessibility, Localization & Academic Workflows  
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity` (pinned at `a679e7d9d2fe3840757f53520d4765db0b36d85c`)  
**Owned Modules Reviewed:** `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/error.tsx`, `src/app/globals.css`, `src/components/AppHeader.tsx`, `src/components/ContextualHelp.tsx`, `src/features/global-search/*`, `src/features/document-context/*`, `src/features/ui-locale/*`, plus cross-workspace UX/IA/accessibility/localization review.

---

## 1. Executive Summary

TermForge has a strong architectural foundation for privacy-first, local-first academic terminology work:
- **Consistent shell & navigation:** `AppHeader.tsx` renders a unified navigation rail (`WORKSPACE_DESTINATIONS` in `src/features/ui-locale/locale-catalog.ts`) grouped into *Terminology* (`/extraction`, `/library`, `/enrichment`), *Academic tools* (`/writing-qa`, `/phrasebank`, `/turkish`), and *Workspace* (`/exchange`, `/settings`), with `Cmd/Ctrl+K` global terminology search (`GlobalSearchDialog.tsx`) and EN/TR UI locale switching (`UiLocaleProvider.tsx`).
- **Real unsaved-work protection:** `DirectNavigationConfirmation.tsx` and `GlobalSearchProvider.tsx` intercept in-app navigation when `LibraryWorkspace.tsx`, `WritingQaWorkspace.tsx`, or `ExtractionWorkspace.tsx` report `hasUnsavedChanges()`.
- **Accessible primitives:** Every workspace page renders a single `<h1>`, `ContextualHelp.tsx` supports hover, focus, click-pin, and `Escape` dismissal, and `globals.css` defines `:focus-visible` outlines across interactive controls.

However, the current UI exposes **high cognitive load for novices**, **missing navigation/accessibility shortcuts**, **incomplete dirty-state coverage**, and **friction at scale (2,310 candidates / 2,000-row imports)**.

---

## 2. End-to-End Academic User Journeys

### Journey 1: Novice Thesis Writer (First-Time EN/TR Manuscript Check)
1. **Entry (`src/app/page.tsx`):** Lands on Home (`/`). Sees 6 equal-weight cards (`overview-grid-d`): Discover, Lexicon, Terminology Review, Manuscript & Translation Review, Phrasebank, and Data Management.
2. **Friction:** There is no guided "Start here" onboarding path or empty-lexicon state indicator on Home. The footer states *"The production Lexicon starts empty. Test examples only — real-document readiness and unrestricted intake are not yet qualified"*, which can confuse a thesis writer into thinking the tool cannot be used on their draft.
3. **Transition to Discover (`/extraction`) or Writing QA (`/writing-qa`):** In Discover, the writer must choose between *Research* and *Reading* modes, source setup, and advanced analysis settings before seeing value.

### Journey 2: 2,310-Candidate Editor (High-Volume Extraction Review)
1. **Scale handling (`src/features/extraction/pagination.ts`):** `DEFAULT_CANDIDATE_PAGE_SIZE = 100` and `DEFAULT_GROUP_PAGE_SIZE = 25`. For 2,310 candidates, this produces 24 flat pages or 93 group pages.
2. **Friction:** While pagination prevents DOM collapse, reviewing 24–93 pages sequentially without a "jump to page", "filter by unreviewed/novel only" quick-chip bar, or keyboard-driven accept/reject (`j`/`k`/`a`/`r`) slows down high-volume curation.
3. **Safety:** `ExtractionWorkspace.tsx` registers `hasUnsavedChanges()` with `GlobalSearchProvider`, protecting staged curation cart items from accidental route changes.

### Journey 3: EN/TR Translator (Bilingual Passage & Morphology Review)
1. **Entry (`src/app/page.tsx` → `/writing-qa`):** Home's *Manuscript & Translation Review* card offers two direct buttons: `Check manuscript` (`single-document`) and `Compare translations` (`bilingual-pair`).
2. **UI Locale (`src/features/ui-locale/UiLocaleProvider.tsx`):** Switching EN/TR in `AppHeader.tsx` updates `document.documentElement.lang` and persists `termforge.ui-locale.v1` in `localStorage`.
3. **Friction:** Document language (EN, TR, or Mixed) is independent of UI locale (`ContextualHelp` on Home explains this), but translators frequently switch between `/writing-qa` (bilingual alignment) and `/turkish` (Turkish Word Analysis) without a persistent side-by-side bridge.

### Journey 4: 2,000-Row Curator (Bulk Import & Staging Collections)
1. **Entry (`/exchange` → `ExportWorkspace.tsx`):** Handles delimited intake, staging collections, quality inspection, and backup/recovery.
2. **Friction:** `ExportWorkspace.tsx` does **not** register a `hasUnsavedChanges()` guard with `GlobalSearchProvider`, meaning a curator who has staged or mapped a 2,000-row CSV/TSV in memory can accidentally lose their mapping state by clicking a nav link or `Cmd+K` result.

---

## 3. Information Architecture, Clutter & Progressive Disclosure

- **Top-level IA (`WORKSPACE_DESTINATIONS`):** 9 top-level routes (Home + 8 workspaces) are shown simultaneously in `AppHeader.tsx`. On desktop, this competes with the `Local workspace` status, `Model` status, `Runtime` status, `Default: exact + lexical` label, `Search terminology (⌘K / Ctrl+K)`, `English / Türkçe` toggle, and `Details` disclosure.
- **Progressive Disclosure:** `ContextualHelp.tsx` and `<details className="header-technical-details">` (for `Rev {revision}`) are good patterns, but `AppHeader.tsx` still surfaces technical runtime/model strings (`Model: Not installed`, `Runtime: Not loaded`) to every user on every page rather than collapsing them into a compact status indicator or Settings.

---

## 4. Accessibility (WCAG 2.1 AA) & Localization (EN/TR) Audit

- **Strengths:**
  - Single `<h1>` per page across all 9 routes.
  - `GlobalSearchDialog.tsx` implements modal focus trapping, `aria-modal="true"`, `role="combobox"`, and `Escape` handling (respecting IME `isComposing`).
  - `DirectNavigationConfirmation.tsx` uses native `<dialog>` with `aria-labelledby`, `aria-describedby`, and `onCancel`.
  - `UiLocaleProvider.tsx` updates `<html lang={locale}>` dynamically.
- **Gaps:**
  - **No Skip-to-Content link:** `AppHeader.tsx` lacks a `.skip-link` (`<a href="#main-content">Skip to main content</a>`) before the 9-link navigation rail, forcing keyboard-only users to tab through 14+ header controls on every page load.
  - **Locale-catalog scale:** `src/features/ui-locale/locale-catalog.ts` is 5,731 lines in a single file, making maintenance and missing-key audits error-prone.

---

## 5. Before / After Conceptual Wireframes

### 5.1 Shell Header (`AppHeader.tsx`)
**Before (Current):**
```text
[TermForge | Scientific workbench] [Home | Discover | Lexicon | Review | Writing | Phrasebank | Turkish | Data | Settings]
[Local workspace | Model: Not installed | Runtime: Not loaded | Default: exact + lexical]
------------------------------------------------------------------------------------------------
Workspace / Home          [⌕ Search terminology ⌘K/Ctrl+K] [English | Türkçe] [Local workspace] [▸ Details]
```

**After (Proposed):**
```text
[Skip to main content (sr-only, visible on focus)]
[TermForge] [Discover ▾] [Lexicon] [Writing & Translation ▾] [Data]   [⌕ Search ⌘K] [EN|TR] [● Local] [⚙]
```
*(Groups `Review` under `Discover`/`Lexicon` and `Phrasebank` + `Turkish` under `Writing & Translation`, and moves Model/Runtime/Revision details into the `● Local` popover or Settings.)*

### 5.2 Home Page (`src/app/page.tsx`)
**Before:** 6 equal-weight cards (`overview-grid-d`) with no primary workflow recommendation.  
**After:** A 2-tier layout: (1) **Quick Start Strip** ("Analyze a manuscript" / "Check EN–TR translation" / "Import glossary") + (2) **Workspace Hub Grid** with live counts (e.g., `0 terms in Lexicon`, `0 pending reviews`).

---

## 6. Findings Register

### Category A — Defects (`TF2-AG-F-7xx`)
- **TF2-AG-F-701 (Missing Skip-to-Content Link):** `src/components/AppHeader.tsx` has no skip-to-main-content link, requiring keyboard users to tab through the full navigation rail and utility controls on every route. *(Evidence: `src/components/AppHeader.tsx:68-154`, `src/app/globals.css` grep for `skip-link` returned 0 matches.)*
- **TF2-AG-F-702 (Incomplete Unsaved-Work Navigation Guard):** `ExportWorkspace.tsx` (Data Management / 2,000-row intake), `EnrichmentWorkspace.tsx`, `PhrasebankWorkspace.tsx`, and `TurkishWorkspace.tsx` do not register `hasUnsavedChanges` guards with `GlobalSearchProvider`, risking silent loss of in-progress mappings or drafts on in-app navigation. *(Evidence: `rg hasUnsavedChanges` matched only `LibraryWorkspace.tsx:312`, `WritingQaWorkspace.tsx:193`, `ExtractionWorkspace.tsx:918`.)*

### Category B — Improvements (`TF2-AG-I-7xx`)
- **TF2-AG-I-701 (Header Chrome & Status Consolidation):** `AppHeader.tsx` displays 9 nav links plus `Model`, `Runtime`, `Default: exact + lexical`, and `Local workspace` simultaneously. Consolidating status into a single compact indicator and grouping secondary tools reduces visual clutter. *(Evidence: `src/components/AppHeader.tsx:75-153`.)*
- **TF2-AG-I-702 (2,310-Candidate Pagination Ergonomics):** `DEFAULT_CANDIDATE_PAGE_SIZE = 100` (`src/features/extraction/pagination.ts:1`) protects DOM performance, but lacks jump-to-page and keyboard triage shortcuts for 24+ page sessions.
- **TF2-AG-I-703 (Locale Catalog Modularization):** `src/features/ui-locale/locale-catalog.ts` is 5,731 lines in a single file; splitting by feature domain (aligned with `ai-connection-copy.ts`, `retrieval-copy.ts`, etc.) improves maintainability. *(Evidence: `wc -l src/features/ui-locale/locale-catalog.ts` = 5,731.)*

### Category C — New Opportunities (`TF2-AG-N-7xx`)
- **TF2-AG-N-701 (Guided Novice Onboarding & Empty-State Strip on Home):** Add a role-aware Quick Start strip on `src/app/page.tsx` when the Lexicon is empty, guiding thesis writers directly to sample-text discovery or EN/TR manuscript checking.
- **TF2-AG-N-702 (Unified Document Context Banner):** Surface the active `DocumentContextProvider` document (`source` / `target` title and language) as a subtle, dismissible context pill when moving between `/extraction`, `/writing-qa`, and `/turkish`.

### Rejected Options (`TF2-AG-R-7xx`)
- **TF2-AG-R-701 (Removing `DirectNavigationConfirmation` in Favor of Auto-Save Everywhere):** Rejected because implicit auto-save of unreviewed 2,000-row mappings or unverified terminology edits violates the explicit-review and staged-write boundaries of the workspace.
- **TF2-AG-R-702 (Rendering All 2,310 Candidates in an Unpaginated Scroll List):** Rejected because unpaginated rendering degrades browser responsiveness and keyboard navigation; paginated/virtualized views with jump-to-page are preferred.
