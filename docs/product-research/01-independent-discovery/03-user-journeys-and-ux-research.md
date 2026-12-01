# 03 — User Journeys, Information Architecture, and UX Research (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Scope:** End-to-end user journeys across all 8 routes (`/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`), interaction friction, cognitive burden, accessibility, navigation critique, comparative evaluation of two distinct information architectures, before/after workflow diagrams, and conceptual Markdown wireframes.

---

## 1. End-to-End User Journeys Across the 8 Routes (`CONFIRMED-SOURCE`)

### 1.1 Journey Map & Step-by-Step Friction Audit

| Journey | Route Sequence Today | Steps & Clicks Required Today | Primary UX & Cognitive Friction Points (`CONFIRMED-SOURCE`) |
|---|---|---|---|
| **J1: Extract & Curate 5 Terms from an English Abstract** | `/` &rarr; `/extraction` &rarr; `/library` | **21+ clicks** (5× `[Analyze locally -> Select row -> Create concept -> Approve and save]`) | **Stale-on-First-Write Lockout (`F-01`):** Accepting candidate #1 increments `snapshot.libraryRevision`, which immediately marks the extraction run stale and disables all buttons for candidates #2–#5! The user must click `Analyze locally` after *every single concept creation*, losing their scroll context, session rejections, and resolved homographs each time. |
| **J2: Extract Terms from a Turkish or Mixed EN/TR Manuscript** | `/` &rarr; `/exchange` &rarr; `/turkish` &rarr; *(copy to clipboard)* &rarr; `/library` | **Manual copy-paste across routes** | **No Action Bridge from `/turkish` to `/library`:** Unlike `/extraction` (which is English-only via `wink-nlp` and has `Create concept` / `Link form` buttons), `/turkish` is strictly read-only. When `/turkish` discovers a new Turkish candidate or inflected surface, there is **no button** to stage or propose adding the observed surface (or its base form) to `/library`. The user must copy the string, navigate to `/library`, and manually type/paste it. |
| **J3: Link Extracted Terms to an Existing Concept** | `/extraction` &rarr; `CandidateTable` (`Link form` dropdown) | 4 clicks per candidate (blocked after 1st write by `F-01`) | **Raw UUID Concept Selectors (`F-11`):** In `CandidateTable.tsx:512-520`, the `Target concept` dropdown lists concepts as `${preferredText} (${c.id.slice(0, 8)})`. When concepts share similar expressions or lack a preferred form, users must distinguish 8-character hex UUID prefixes. |
| **J4: Author House-Style Rules & Audit a Manuscript** | `/` &rarr; `/exchange` &rarr; `/phrasebank` &rarr; *(Download Portable JSON)* &rarr; `/exchange` &rarr; `/writing-qa` &rarr; *(Check Consent & Upload Portable JSON)* | **12+ clicks + manual file download/re-upload** | **Session Wipe on Navigation (`F-14`):** `/phrasebank` is hidden inside `/exchange` (`F-15`). Worse, when the user authors rules in `/phrasebank` and clicks the link to `/writing-qa`, `PhrasebankWorkspace` unmounts and **wipes all in-memory WP05 state**! To test a newly created editorial rule in `/writing-qa`, the user must download a `.json` file to disk, navigate to `/writing-qa`, check the consent checkbox, and upload that `.json` file back into the same browser tab! |
| **J5: Audit a Bilingual EN/TR Manuscript & Resolve Findings** | `/` &rarr; `/exchange` &rarr; `/writing-qa` (`bilingual-pair` mode) | Manual segment-by-segment textarea creation (`+ Add Segment Pair`) | **Manual Segment Entry & False Inflection Warnings (`F-04`):** Users must manually add and paste each source/target paragraph pair one by one (no side-by-side Markdown/TSV paragraph auto-splitter), and inflected Turkish target terms trigger false `bilingual-missing-target-term` warnings. |
| **J6: Roll Back After an Unwanted Batch Import or Enrichment Commit** | `/exchange` (`DataOperationsPanel` -> `BackupPanel`) | **Blocked in UI (`F-12`)** | **Unrestorable Pre-Commit Backup (`F-12`):** WP03 and WP04 force the user to download a pre-commit backup JSON before committing. Yet if the user immediately goes to `BackupPanel` to restore that backup, `restoreEmpty` rejects it (`"Restore is only permitted into an empty library"`), and there is no button to clear/reset the local database! |

---

## 2. Navigation, Cognitive Load, Visual Hierarchy, and Accessibility Critique

### 2.1 Global Navigation Asymmetry (`F-15`, `CONFIRMED-SOURCE` & `OBSERVED-PREVIEW`)
- **The Frozen WP01 Header Problem:** `src/components/AppHeader.tsx:11-16` hardcodes:
  ```ts
  const NAV_ITEMS = [
    { href: '/', label: 'Overview' },
    { href: '/library', label: 'Library' },
    { href: '/extraction', label: 'Extraction' },
    { href: '/exchange', label: 'Export & Recovery' },
  ] as const;
  ```
- As WP04 (`/enrichment`), WP05 (`/phrasebank`), WP06 (`/writing-qa`), and WP07 (`/turkish`) were added in later work packages, they were **never added to `AppHeader.tsx` or `src/app/page.tsx`**. Instead, `/exchange` (`ExportWorkspace.tsx:111-125`) was turned into an ad-hoc link directory containing four navigation buttons (`Source Enrichment & AI Review (WP04)`, `Phrasebank & Editorial (WP05)`, `Scientific Writing QA (WP06)`, `Turkish & Mixed Analysis (WP07)`).
- **Impact:** A user on `/library` or `/extraction` has no idea that `/phrasebank`, `/writing-qa`, or `/turkish` even exist unless they click `Export & Recovery` (`/exchange`), and while active on `/phrasebank`, `/writing-qa`, or `/turkish`, **none of the top navbar tabs show an active state (`nav-link active`)**.

### 2.2 Cognitive Burden & Governance Banner Fatigue (`CONFIRMED-SOURCE` & `OBSERVED-PREVIEW`)
- Across `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, and `/turkish` (confirmed in historical visual screenshots `r7-exchange-desktop.png`, `r7-phrasebank-desktop.png`, `r7-writing-qa-desktop.png`, `r7-turkish-mobile.png`), **30% to 45% of initial above-the-fold vertical viewport space** is consumed by stacked governance banners (`G4 NOT READY`, `G5 NOT ESTABLISHED`, `DOCX Excluded`, `Session-only workspace`, `Zero canonical writes`), work-package codes (`WP03`, `WP04`, `WP05`, `WP06`, `WP07`, `S3`, `F1-F6`, `P3-P6`), and raw SHA-256 hex digests.
- **Internal Engineering Jargon Leaking into User Copy:** Headings and labels routinely expose internal work-package IDs (`"Optional WP05 Editorial Policy & Phrasebank"`, `"EXACT & MULTI-FACET DISCOVERY (P4)"`, `"DECLARATIVE LITERAL PROFILES (P5 — ZERO REGEX)"`, `"F3. APPROVED SOURCE LOOKUP"`). While helpful for engineering qualification checklists, these codes create high cognitive friction for scientific authors, translators, and editors.

### 2.3 Visual Design & Accessibility Strengths to Preserve (`CONFIRMED-SOURCE`)
- **High-Contrast Editorial Aesthetic (`src/app/globals.css`):** The custom CSS token palette (`--paper: #f4f6f2`, `--ink: #15201c`, `--accent: #166547` forest green, `--indigo: #284b7a`, `--amber: #8a5111`, `--danger: #a32929`) is clean, legible, and free of visual bloat.
- **Semantic HTML & Keyboard/Screen-Reader Foundations:** Proper `role="tablist"`, `role="tab"`, `aria-selected`, `role="dialog"`, `aria-modal="true"`, `role="alert"`, `role="status"`, explicit `<label htmlFor="...">` bindings on form controls, and `:focus-visible` outlines (`2px solid var(--accent)`).
- **Exact UTF-16 Span Highlighting (`SourceContext.tsx`, `HighlightedTextBox`, `HighlightedSourceBox`):** Clicking any occurrence or QA finding immediately highlights the exact `[start, end)` span in context with clear visual distinction between `occ-known` (indigo), `occ-new` (green), and `occ-ambiguous` (amber).

---

## 3. Comparative Evaluation of Two Distinct Information Architectures (`EXPLORATORY-PROPOSAL`)

We evaluate two distinct architectural approaches to resolving TermForge's workspace fragmentation and cross-tool friction:

### Option IA-1: **Refined Multi-Workspace Architecture with Shared Session Bus (Evolutionary)**
Retains the existing 8 discrete routes (`/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`) as specialized workbenches, while fixing their connectivity:
1. **Grouped Global Navigation Bar (`AppHeader`):** Exposes all 7 functional workspaces grouped into three clear domain clusters:
   - **Terminology Core:** `Library` (`/library`), `Enrichment` (`/enrichment`), `Import & Backup` (`/exchange`)
   - **Corpus Discovery:** `EN Extraction` (`/extraction`), `TR & Mixed Analysis` (`/turkish`)
   - **Academic Writing:** `Phrasebank & Style` (`/phrasebank`), `Manuscript QA` (`/writing-qa`)
2. **In-Memory Cross-Route Session Bus:** Hoists WP05 (`PhrasebankSessionController`), WP06 (`WritingQaSessionController`), and WP07 (`TurkishSessionController`) state into module-scoped session stores (like `session-run-store.ts` in `/extraction`) so switching tabs never wipes unsaved session work and `/writing-qa` can bind directly to the live in-memory WP05 phrasebank/profile without downloading and re-uploading a JSON file.
3. **Cross-Workspace Action Bridges:** Adds a `"Stage Candidate for Library Review"` button in `/turkish` that sends selected observed surfaces into a reviewed `/library` proposal dialog.

### Option IA-2: **Task-Oriented Unified Workbench with 4 Lifecycle Hubs (Transformative)**
Consolidates the 8 routes into **4 task-oriented hubs** aligned with how researchers and translators actually work, eliminating artificial work-package boundaries (`WP01` vs `WP04` vs `WP07`, `WP05` vs `WP06`):
1. **Hub 1 — Termbase & Enrichment (`/library`):** Combines canonical browsing/editing, inline Quality Inspector health badges, and 1-click gap enrichment (WP04) directly inside the concept detail drawer.
2. **Hub 2 — Bilingual Extraction & Discovery (`/extraction`):** Unifies English NLP extraction (WP01/WP02) and Turkish/Mixed morphological & candidate analysis (WP07) into a single **Language-Aware Extraction Workbench** (`Mode: English | Turkish | Mixed EN+TR`) with a **Multi-Candidate Staged Review Queue** (committing 10 accepted terms + optional source retention in a single batch approval).
3. **Hub 3 — Academic Writing & QA Studio (`/writing-qa` + `/phrasebank`):** Unifies the Phrasebank & Editorial Rule Authoring panel (WP05) with the Single-Document & Bilingual Manuscript QA Auditor (WP06) in a split-pane studio so authors can browse IMRaD phrases, toggle house-style profiles, and audit manuscripts in one place.
4. **Hub 4 — Data Operations & Recovery (`/exchange`):** Dedicated to CSV/TSV batch import (WP03), canonical backup/restore (with guarded non-empty DB reset/replace), and portable workspace exports.

### Structured Comparison Matrix: Option IA-1 vs. Option IA-2

| Evaluation Dimension | Option IA-1: Refined 8-Route Multi-Workspace + Shared Session Bus | Option IA-2: Consolidated 4-Hub Task-Oriented Workbench |
|---|---|---|
| **User Mental Model & Cognitive Load** | **Moderate:** Users still see 7 separate tools reflecting historical engineering work packages (e.g., separate `/extraction` for EN and `/turkish` for TR/Mixed), but every tool is visible and state persists across tabs. | **High Clarity:** Maps directly to user goals (*Manage Termbase*, *Extract from Text*, *Write & Audit Manuscript*, *Import/Export*). Eliminates the artificial split between EN extraction and TR extraction. |
| **Clicks to Complete Common Cross-Tool Tasks** | Reduces Phrasebank &rarr; Writing QA policy handoff from **12+ clicks + file round-trip to 1 click** (`Use Active Session Profile`). | Reduces both EN/TR extraction and Phrasebank/QA auditing to **in-place workflows within the same view**. |
| **Backward Compatibility with Existing 265 Native Tests** | **Very High:** Preserves all 8 existing URLs and page structures; requires only updating `tests/e2e/shell.spec.ts` if `AppHeader` links change (or using a secondary workspace bar). | **Moderate:** Requires URL redirects or compatibility wrappers on `/enrichment`, `/phrasebank`, `/turkish` so existing E2E specs continue to pass. |
| **Engineering Effort & Regression Risk** | **Small–Medium** (low regression risk; can be shipped incrementally). | **Medium–Large** (requires UI composition refactoring across 4 feature directories). |
| **Recommendation** | **Phase 1 Immediate Fix:** Implement IA-1's shared session bus, global workspace bar, and `/turkish` &rarr; `/library` bridge first. | **Phase 2 Strategic Target:** Offer the unified bilingual extraction and writing studio views while keeping route aliases intact. |

---

## 4. Before / After Workflow Comparisons (`CONFIRMED-SOURCE` vs. `EXPLORATORY-PROPOSAL`)

### 4.1 Workflow A: Retaining a Source Document & Curating 5 Extracted Terms (`/extraction`)

**BEFORE (Current Behavior — Broken by `F-01`):**
```
[Paste Abstract] -> [Click "Analyze locally"] (Rev 0)
  -> [Check Retention Consent & Click "Retain source locally"] -> [Approve & Save] (Rev 1)
  -> !! ALL "Create concept" & "Link form" BUTTONS ARE NOW DISABLED (runIsStale = true) !!
  -> [Forced to Click "Analyze locally" again] -> !! setRetainedRunLink(null) WIPES SOURCE LINK !!
  -> [Click "Create concept" on Term #1] -> [Approve & Save] (Rev 2, provenance.source = NULL!)
  -> !! ALL BUTTONS DISABLED AGAIN (runIsStale = true) !!
  -> [Must re-run "Analyze locally" 4 more times for Terms #2..#5, losing rejectedIds every time!]
```

**AFTER (Proposed Multi-Candidate Review Cart + Same-Session Revision Sync):**
```
[Paste Abstract] -> [Click "Analyze locally"] (Rev 0)
  -> [Click "+ Stage New Concept" on Terms #1, #2, #3]
  -> [Click "+ Stage Link to Concept" on Terms #4, #5]
  -> [Click "Reject" on noise candidates #6, #7 (preserved throughout session)]
  -> (Optional) [Toggle "Include local source retention with exact span provenance"]
  -> [Click "Review Staged Batch (6 ops)" -> 1 Modal Preview -> Click "Approve & Save"]
  -> Committed atomically in 1 transaction (Rev 0 -> Rev 1) with valid provenance.source pointers!
  -> In-memory run automatically syncs to Rev 1 and re-badges Terms #1..#5 as "Known Forms" in place!
```

### 4.2 Workflow B: Authoring an Editorial Rule in WP05 and Auditing a Manuscript in WP06

**BEFORE (Current Behavior — Broken by `F-14` & `F-06`):**
```
[/exchange] -> [Click "Phrasebank & Editorial (WP05)"]
  -> [Load Sample -> Propose Rule -> Approve & Apply to Session]
  -> [Switch to Portable Tab -> Click "Save portable workspace JSON" -> Download .json file to disk]
  -> [Navigate to /writing-qa -> WP05 in-memory session is DESTROYED on unmount!]
  -> [Check "Synthetic-only consent for portable WP05 JSON upload"]
  -> [Click "Upload WP05 Portable JSON" -> Select downloaded .json file from disk]
  -> [Paste full Markdown manuscript with # Introduction, # Methods, # Results]
  -> [Keep declaredSection = "All / Whole Manuscript" -> Click "Run Advisory QA"]
  -> !! 11 of 14 section-scoped rules are SILENTLY SKIPPED because declaredSection === 'all' (F-06) !!
```

**AFTER (Proposed Shared Session Store + Automatic Markdown IMRaD Section Segmentation):**
```
[Global Header: Click "Phrasebank & Style"]
  -> [Load Sample -> Propose Rule -> Approve & Apply to Shared Session Store (Rev 2)]
[Global Header: Click "Manuscript QA"]
  -> Active Session Policy "EN-US Biomedical House Style (Rev 2)" is ALREADY bound automatically!
  -> [Paste full Markdown manuscript with # Introduction, # Methods, # Results, # Discussion]
  -> [Format: Markdown (.md), Section Scope: "Auto-detect from Markdown IMRaD headings"]
  -> [Click "Run Advisory QA"]
  -> Evaluates Methods rules on # Methods spans, Results rules on # Results spans, and All-scoped
     rules everywhere, plus WP07 morphological matching on paired Turkish segments!
```

---

## 5. Conceptual Markdown Wireframes (`EXPLORATORY-PROPOSAL`)

### 5.1 Wireframe 1: Unified Global Header + Collapsible Governance Status Pill (`AppHeader`)
Replaces the frozen 4-link header and repetitive 5-line warning banners with a complete 7-workspace navigation bar and a compact, expandable governance status bar:

```
+--------------------------------------------------------------------------------------------------+
| TermForge  [BILINGUAL SCIENTIFIC WORKBENCH]               [G4: Synthetic Only | Local-Only] [v] |
|                                                                                                  |
| [Overview] | Termbase: [Library] [Enrichment] | Discovery: [EN Extraction] [TR & Mixed]          |
|            | Writing:  [Phrasebank & Style] [Manuscript QA] | [Import & Backup]     [Rev 4 | 18] |
+--------------------------------------------------------------------------------------------------+
```

### 5.2 Wireframe 2: Extraction Workbench with Staged Review Cart & Same-Session Sync (`/extraction`)

```
+--------------------------------------------------------------------------------------------------+
| EXTRACTION & CANDIDATE REVIEW                                                                    |
| Source: [Synthetic Cytokine Abstract.md]  Format: [Markdown]  Mode: [C-Value]   [Analyze locally]|
+-------------------------------------------------------+------------------------------------------+
| SOURCE CONTEXT (Exact UTF-16 Highlights)              | STAGED CURATION CART (4 ops ready)       |
|                                                       | ---------------------------------------- |
| # Methods                                             | 1. [NEW CONCEPT] "TNF-α" (shared, pref)  |
| Periodontal ligament stem cells express [TNF-α] and   |    + TR equiv: "tümör nekroz faktörü α"  |
| [CD4+] markers during [cytokine storm] induction.     | 2. [NEW CONCEPT] "CD4+" (shared, pref)   |
|                                                       | 3. [LINK FORM] "cytokine storm" (en)     |
|                                                       |    -> Concept: Sitokin Fırtınası         |
|                                                       | 4. [RETAIN SOURCE] "Cytokine Abstract"   |
|                                                       |    (links 3 exact UTF-16 span pointers)  |
|                                                       |                                          |
|                                                       | [Review & Approve Batch (4 ops)] [Clear] |
+-------------------------------------------------------+------------------------------------------+
| CANDIDATE OCCURRENCES (Showing 1-25 of 25)            | [All (25)] [New (12)] [Known (8)] [Amb]  |
| ------------------------------------------------------------------------------------------------ |
| Surface          | State    | Score | Dict Hint                  | Actions                       |
| ---------------- | -------- | ----- | -------------------------- | ----------------------------- |
| TNF-α            | [Staged] | 4.20  | TR: tümör nekroz faktörü α | [Staged #1] [Unstage]         |
| cytokine storm   | [Staged] | 3.50  | TR: sitokin fırtınası      | [Staged #3] [Unstage]         |
| stem cells       | [New]    | 2.00  | TR: kök hücreler           | [+ Stage Concept] [+ Link...] |
+--------------------------------------------------------------------------------------------------+
```

### 5.3 Wireframe 3: Concept-Oriented Library Card with Human Label, Domain Tag & Bilingual Pair View (`/library`)

```
+--------------------------------------------------------------------------------------------------+
| Concept: Cytokine Storm / Sitokin Fırtınası              [Domain: Immunology] [Rev 3] [ID: c-04] |
| Definition: Systemic hyperinflammatory response characterized by elevated pro-inflammatory...     |
+--------------------------------------------------------------------------------------------------+
| ENGLISH (en)                              | TURKISH (tr)                             | SHARED    |
| ----------------------------------------- | ---------------------------------------- | --------- |
| * cytokine storm [Preferred] [Confirmed]  | * sitokin fırtınası [Preferred] [Conf.]  | (none)    |
|   Provenance: Retained Doc "Abstract #1"  |   Inflected forms recognized in WP06/07: |           |
| * hypercytokinemia [Alternative]          |   -nda, -ndan, -na, -nı, -nın, -ları     |           |
|                                           |                                          |           |
| [+ Add EN Form]                           | [+ Add TR Form]                          | [+ Symbol]|
+--------------------------------------------------------------------------------------------------+
```
