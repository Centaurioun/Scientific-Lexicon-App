# 03 — UX, UI, Accessibility, and End-to-End User Journeys (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** End-to-end academic user journeys (`TF2-J-001` through `TF2-J-008`), cognitive load and click-depth friction, information architecture (IA) sprawl, localization/jargon audit, accessibility and iframe compatibility, visual/CSS system assessment, and proposed unified wireframes (`CONCEPTUAL-PROPOSAL`).

---

## 1. End-to-End Academic User Journey Audits (`TF2-J-001` – `TF2-J-008`)

Every journey below was traced directly through actual route components, state stores, and API handlers (`CONFIRMED-SOURCE`).

### `TF2-J-001`: Discover Terminology from a Scientific Paper & Review with AI (`/extraction`)
- **Persona:** Academic researcher / bilingual editor importing a new paper to find missing EN/TR terms.
- **Current Flow:**
  1. Navigate to `/extraction`. Observe `researchField` pre-filled with `"Periodontology / dentistry"` (`ExtractionWorkspace.tsx:199`) even if the user works in oncology or materials science.
  2. Attempt to drop a `.docx` or `.pdf` manuscript → **Blocked** (`extraction.ts:240-242` throws `RangeError` on DOCX; PDF unsupported). User must manually convert/copy-paste into Markdown or TXT.
  3. Run analysis → valid scientific symbols `pH`, `pKa`, `kDa` are silently demoted into `low-priority-fragment-or-noise` ("Short Unconfirmed Token", `candidate-quality.ts:558-563`).
  4. Open **Review with AI** (`AiReviewPanel.tsx`, 3,992 LOC). Select 200 candidate groups, inspect consent packet, run external AI queue.
  5. **Friction & Defects Encountered:**
     - Packet 1 attaches up to 120 unrelated Lexicon concepts; Packets 2..N drop Lexicon context completely (`TF2-F-011`).
     - Each candidate shows only `±50` chars around its first hit — often truncated mid-word.
     - If Gemini hits `MAX_TOKENS`, truncated JSON is silently salvaged with HTTP 200 and trailing terms disappear (`TF2-F-004`).
     - If any packets finish as `unknown`, `computeAiReviewCoverageSummary` double-counts them inside `failedCount` (`TF2-F-011`).
     - When committing >250 operations (e.g., 100 new bilingual concepts × 3 ops = 300 ops), fixed-stride slicing splits `createConcept` from its secondary `addExpression` across Batch 1 and Batch 2 (`TF2-F-006`).
- **Verdict:** Core workflow exists and Staged Cart solved `F-01`, but real-paper intake, non-dentistry scoring, AI reliability, and batch atomicity remain serious friction points.

---

### `TF2-J-002`: Audit & Enrich Existing Saved Lexicon with AI (`/library` + Review Inbox)
- **Persona:** Terminology curator filling missing Turkish equivalents, abbreviations, and definitions across 500 saved concepts over several days.
- **Current Flow:**
  1. Open `/library`, switch to **Saved Lexicon AI Review** (`SavedLexiconAiReviewPanel.tsx`, 2,513 LOC — a visually similar but separate code copy of `AiReviewPanel.tsx`).
  2. Opt into persistent Review Inbox (`termforge-review-inbox-v1`) so progress resumes tomorrow (`AI-14`, `AI-17`).
  3. Select 200 concepts today (`Fill Missing Fields`), run AI, accept selected fields, commit.
  4. Next day, return to review 300 more concepts or switch objective to `Audit Existing Fields`.
- **Friction & Defects Encountered:**
  - **Sibling blindness (`TF2-F-011`):** `saved-lexicon-review.ts:650-696` sends ONLY the batch's own target concepts in `lexiconConcepts`, preventing AI from noticing duplicate/homonym concepts already elsewhere in the Lexicon.
  - **Cross-objective overwrite (`TF2-F-010`):** Running `Audit Existing Fields` after `Fill Missing Fields` on the same concept overwrites the prior receipt because `review-inbox.ts:437-442` compares `updatedAtIso` without keying by `reviewObjective`.
  - **Repeat metadata edit silently skipped (`TF2-F-006`):** Enriching Concept X's `subjectField` on Day 1 and `definition` on Day 2 generates the identical `opId = op-meta-${conceptId}-${targetId}`, causing `filterUncommittedSharedReviewBatches` to skip Day 2's edit!
  - **Duplicate legacy route:** `/enrichment` (`EnrichmentWorkspace.tsx`) still exists separately as a legacy WP04 gap-enrichment screen, confusing users about whether to enrich in `/library` or `/enrichment`.

---

### `TF2-J-003`: Import, Reconcile, AI-Review & Selectively Promote a 2,000-Row Staging Collection (`/exchange` → Staging, `SUG-01`)
- **Persona:** Bilingual editor reconciling an external 2,000-row specialist glossary against an active 1,000-concept canonical Lexicon.
- **Current Flow:**
  1. Click **Data Management** (`/exchange`). Staging Collections is **not** a top-level destination; user must switch to Import mode → click **Staging Collections (G04)** (`2+` clicks deep, while all 4 tabs were eagerly mounted in the DOM via `display:none`, `TF2-F-020`).
  2. User is greeted by dense internal jargon: `"G04"`, `"G05"`, `"WP03"`, `"G4 Not Ready"`, `"GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false"`, and prominent buttons for synthetic test fixtures (`Load G04 Cases A–F`, `Load 2,000-Row Scale Workload`, `TF2-F-021`).
  3. Attempt to upload a real `.csv`/`.tsv` file → **Fail-closed SHA-256 rejection** (`TF2-F-024`, `INTENTIONAL-RESTRICTION`).
  4. Using an allowed synthetic dataset: create Collection A, map columns, reconcile locally, inspect rows in the 5-layer inspector, and run RAM-only Staging AI Review (`StagingPromotionAndAiPanel.tsx`, 2,076 LOC).
  5. Switch to Collection B → **RAM AI proposals from Collection A bleed into Collection B** whenever row IDs overlap (`TF2-F-009`).
  6. Reject an AI audit suggestion on a row that already had a valid user-imported TR term → **Layer 5 wipes the user's Layer 2 TR term to `null`!** (`TF2-F-008`).
  7. Tick `"I have a current canonical backup / rollback plan"` (pure self-attestation, no real backup verification) and click **Promote**.
  8. Batch 1 commits (Lexicon `Rev N -> N+1`). Immediately, **every remaining decided row in the collection flips to `isDecisionStale = true`** due to global `libraryRevision` binding (`TF2-F-007`). If a crash occurred before Batch 1's staging receipt saved, reloading makes crash receipt recovery unreachable (`TF2-F-007`).
- **Verdict:** G04/G05 built an impressive conceptual model (immutable originals, 5-layer inspector, bounded promotion), but discoverability, jargon, performance (`JSON.stringify` per row in render loop), and closure defects (`TF2-F-007`, `TF2-F-008`, `TF2-F-009`, `TF2-F-013`) undermine daily usability.

---

### `TF2-J-004`: First-Time Local ChatGPT OAuth (SIWC) Setup (`/settings`)
- **Persona:** Researcher running TermForge locally (`http://127.0.0.1:3000`) connecting their personal ChatGPT account without paying for separate API billing.
- **Current Flow:**
  1. Navigate to `/settings`, click **AI Connections** tab, click **Sign in with ChatGPT**.
  2. Complete OAuth in OpenAI consent screen → browser redirects to `/settings?chatgpt=connected` (or `permission-needed` / `cancelled`).
  3. **UX Breakdown 1 (`TF2-F-002`):** `SettingsWorkspace.tsx:26` resets to `section = 'general'` (Language settings). The user sees zero feedback, assumes sign-in failed, and clicks AI Connections manually (by which time or unless URL is still intact, the experience feels broken).
  4. **UX Breakdown 2 (`TF2-F-001`):** If the user accidentally closed the OAuth tab or hit Back mid-flow and clicks **Sign in with ChatGPT** again, `/api/ai-auth/chatgpt/start` returns HTTP `409 SIGN_IN_ALREADY_IN_PROGRESS`. Because **Disconnect** only renders when `connected === true`, the user has **no way to cancel or reset** the stuck attempt for up to 8 hours without killing the Node server!
  5. **UX Breakdown 3 (`TF2-F-012`):** Clicking **Refresh Models** does not call `refreshProviderStatus()`, leaving header status badges stale.

---

### `TF2-J-005`: Bilingual Manuscript QA & Phrasebank Consultation (`/writing-qa` + `/phrasebank`)
- **Persona:** Author proofreading a full English/Turkish IMRaD Markdown manuscript against their canonical Lexicon and journal house style.
- **Current Flow:**
  1. Paste full Markdown manuscript into `/writing-qa` with `declaredSection: 'all'`.
  2. **Friction 1 (`TF2-F-018`):** Section-scoped editorial rules (e.g., Methods-only, Results-only) are silently skipped because Markdown IMRaD auto-segmentation (`F-06`) is still unimplemented.
  3. **Friction 2 (`TF2-F-018`):** Disclosure text claims Turkish morphology is deferred to WP07 even when `tr-morph-v2` advisories are enabled.
  4. **Friction 3 (`TF2-F-022`):** Filter checkboxes (`WritingQaWorkspace.tsx:45-69`) remain untranslated English in Turkish UI mode.
  5. **Friction 4 (`TF2-F-019`):** Clicking reset/delete triggers `window.confirm(...)` (4 locations in `WritingQaWorkspace.tsx`, 1 in `PhrasebankWorkspacePanels.tsx`), which silently fails inside sandboxed iframes.

---

### `TF2-J-006`: Turkish Morphological Analysis & Term Discovery (`/turkish`)
- **Persona:** Turkish-speaking researcher inspecting inflected domain terms in a Turkish clinical article.
- **Current Flow:**
  1. Navigate to `/turkish` (not promoted as a primary nav hub; reached indirectly).
  2. Paste Turkish text → `tr-morph-v2` accurately matches inflected canonical bases (including user-confirmed/protected terms, resolving `F-02`/`F-03`).
  3. **Dead-End (`TF2-F-024`):** Researcher spots 12 important unknown Turkish scientific terms in the text, but `/turkish` is **100% read-only** with zero "Send to Discover" or "Stage for Lexicon" button.
  4. Clear action uses `window.confirm(...)` (`TurkishWorkspace.tsx:288`, `TF2-F-019`), and error branches inspect translated Turkish text strings instead of error codes (`TF2-F-022`).

---

### `TF2-J-007`: Cross-Store Search & Multi-Tab Continuity (`Cmd/Ctrl+K` + Two Tabs)
- **Persona:** Editor working with `/library` open in Tab 1 and `/exchange` Staging open in Tab 2, pressing `Cmd/Ctrl+K` to jump to any term.
- **Friction & Defects Encountered:**
  - **Global Search gap:** `Cmd/Ctrl+K` searches canonical Lexicon & Phrasebank, but has **zero visibility** (not even an opt-in filter toggle) into active Staging Collections or pending Review Inbox items.
  - **Tab-sync asymmetry:** `termforge-staging-v1` and `termforge-review-inbox-v1` use `BroadcastChannel`, whereas canonical `termforge-library-v1` (`dexie-library.ts`) does **NOT** (`TF2-F-014`). Promoting terms in Tab 2 leaves Tab 1's `/library` list stale until manual reload.
  - **Torn-read hazard (`TF2-F-013`, `TF2-F-010`):** Non-transactional 3-table reads in `staging-collections-store.ts` and `review-inbox-store.ts` risk false corruption purges during rapid cross-tab edits.

---

### `TF2-J-008`: Backup, Recovery & Disaster Rollback (`/exchange` → Backup)
- **Persona:** Editor taking a canonical v2 backup before a large 300-term AI promotion and rolling back after discovering a domain mistake.
- **Current Flow:**
  - `BackupPanel.tsx` now supports guarded non-empty replace/reset (`F-12` resolved!) with current-backup proof verification.
  - **Remaining Friction:**
    - Backup download is disconnected from G05 Promotion (`StagingPromotionAndAiPanel.tsx` uses a fake self-attestation checkbox instead of reading the real backup proof receipt, `TF2-F-008`).
    - Backups are pretty-printed with 2-space indentation (`backup.ts:208`), adding ~30–40% file size bloat (`TF2-F-014`).
    - Users with data across Canonical Lexicon, Phrasebank, Review Inbox, and Staging must manage **4 separate export files** with no unified "Workspace Export Checklist" dashboard (while rightly keeping canonical restore non-destructive and separate).

---

## 2. Information Architecture (IA), Navigation Sprawl, and Duplication Audit

### 2.1 The "4 Curation Surfaces & 3 AI Panels" Problem
Today, a researcher trying to review and curate terminology faces **4 overlapping destinations** and **9 routes**:

| Surface | Route | What It Does | Redundancy Assessment |
|---|---|---|---|
| **Discover AI Review** | `/extraction` | Extract from text → AI Review (`AiReviewPanel.tsx`, 3,992 LOC) → Cart → Lexicon | Primary intake & discovery surface (KEEP, unify AI panel) |
| **Saved Lexicon AI Review** | `/library` | Select saved concepts → AI Review (`SavedLexiconAiReviewPanel.tsx`, 2,513 LOC) → Lexicon | Primary catalog curation surface (KEEP, unify AI panel) |
| **Legacy Enrichment** | `/enrichment` | Gap list + legacy WP04 enrichment (`EnrichmentWorkspace.tsx`) | **REDUNDANT:** ~85% overlapped by `/library` Saved Lexicon AI Review & Review Inbox; retire or fold into `/library` Saved Filters (`TF2-I-003`) |
| **Staging Collections** | `/exchange` (sub-tab) | External table import → Reconcile → AI Review (`StagingPromotionAndAiPanel.tsx`, 2,076 LOC) → Promote | **MISPLACED:** Core preparatory workflow buried 2 clicks inside Backup/Data Management (`TF2-I-003`) |
| **Turkish Analysis** | `/turkish` | Read-only `tr-morph-v2` explorer | **SILOED:** Should integrate as a Turkish Morphology mode/inspector inside Discover & Academic Studio with curation handoff (`TF2-I-004`) |

### 2.2 Proposed Consolidated 5-Hub Information Architecture (`CONCEPTUAL-PROPOSAL`)

```text
+==================================================================================================+
|  TERMFORGE  |  [1] Discover  |  [2] Lexicon  |  [3] Staging  |  [4] Studio  |  [5] Data & Setup  |
|             |  (EN/TR/Docs)  | (+Inbox/Gaps) | (Reconcile/AI)| (QA+Phrases) | (Backup/AI/Models) |
|             |                                                [Cmd+K Global Search]  [EN|TR] [☀/☾]|
+==================================================================================================+
```

| Proposed Hub | Absorbs Current Routes | Researcher Mental Model |
|---|---|---|
| **1. Discover** (`/extraction`) | `/extraction` + `/turkish` (Turkish Morphology tab with "Stage to Cart") | *"Analyze any English, Turkish, or bilingual manuscript and discover candidate terms."* |
| **2. Lexicon** (`/library`) | `/library` + `/enrichment` (folded into "Incomplete / Needs Audit" preset filters + Review Inbox) | *"Browse, edit, audit, and AI-enrich my authoritative canonical terminology."* |
| **3. Staging** (`/staging`, alias from `/exchange`) | `StagingCollectionsWorkspace` + `StagingPromotionAndAiPanel` (elevated out of `/exchange`) | *"Import external glossaries, compare against my Lexicon, review with AI, and selectively promote."* |
| **4. Academic Studio** (`/writing-qa`) | `/writing-qa` + `/phrasebank` (side-by-side drawer or tabbed pair) | *"Audit my manuscript or EN/TR translation with terminology, style rules, and academic phrases."* |
| **5. Data & Settings** (`/exchange`, `/settings`) | Canonical Backup/Restore, Quality Inspector, AI Connections (SIWC/API), Local Embedding Model | *"Protect my data, inspect integrity, and configure AI or local models."* |

---

## 3. Visual Design System, CSS, Accessibility & Localization Audit

| Audit Dimension | Source-Confirmed Evidence (`CONFIRMED-SOURCE`) | Impact on Researchers | Recommended Fix |
|---|---|---|---|
| **Engineering Jargon in UI** | **52 lines across 7 TSX files** (29 in `StagingCollectionsWorkspace.tsx`): `G04`, `G05`, `WP03`, `WP05`, `FC-B09`, `G4 Not Ready`, `SIWC`, `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false` | Erodes scholarly trust; makes production app feel like an internal QA harness | Plain EN/TR terminology; hide synthetic fixtures behind a Diagnostics toggle (`TF2-I-008`) |
| **i18n Fragmentation** | 3 competing systems: `locale-catalog.ts` (5,732 LOC, 477 KB, 2,843 keys), inline `tr ? ... : ...` ternaries, local `COPY` + Turkish error-string matching; untranslated EN checkboxes (`WritingQaWorkspace.tsx:45-69`) | Slow bundle parse; inconsistent Turkish terminology across tabs; broken error handling | Split `locale-catalog.ts` into lazy route namespaces; eliminate inline ternaries (`TF2-I-002`) |
| **Iframe Safety (`window.confirm`)** | **6 `window.confirm()` calls** (`WritingQaWorkspace.tsx:232,236,441,559`, `PhrasebankWorkspacePanels.tsx:87`, `TurkishWorkspace.tsx:288`) | Delete/clear buttons silently fail inside Google AI Studio or embedded web portals | Replace all 6 with shared accessible `<ConfirmDialog>` (`TF2-I-009`) |
| **Dark Mode & Theme System** | `src/app/globals.css` (1,822 LOC) has **0 dark mode** tokens (`prefers-color-scheme: dark` absent) | Eye strain during multi-hour academic manuscript editing and evening research | Introduce semantic CSS custom properties with Light / Dark / System toggle (`TF2-I-010`) |
| **Responsive Layout Breakpoints** | `src/app/globals.css` defines **21 inconsistent `@media` breakpoints** across arbitrary pixel widths | Unpredictable wrapping on 1280px laptops, split-screen dual-monitor workflows, and tablets | Standardize on 4 clean breakpoints (`640px`, `900px`, `1200px`, `1440px`) (`TF2-I-010`) |
| **Review Workspace Ergonomics** | 3 separate monolithic AI panels (2,076–3,992 LOC each) with tall stacked setup cards above the actual review table | Researchers scroll past 1.5–2 screens of provider/consent chrome before reaching term decisions | Collapsible top "Run Summary Bar" + wide master-detail split table (`TF2-I-001`) |

---

## 4. Conceptual Wireframe: Unified Terminology Review & Staging Workbench (`CONCEPTUAL-PROPOSAL`)

*(Proposed visual layout only — NOT implemented.)*

```text
+---------------------------------------------------------------------------------------------------+
|  STAGING: "2026 Cardiology Bilingual Glossary" (1,840 rows)    [Storage: Saved Locally ▾] [Export]|
|  [Run Summary: 412 Exact | 290 Complementary | 64 Conflicts | 1,074 New]   [AI Review] [Promote ▾]|
+---------------------------------------------------------------------------------------------------+
| FILTER RAIL (240px)       | DECISION TABLE (flex-1)                   | 5-LAYER INSPECTOR (400px) |
|---------------------------|-------------------------------------------|---------------------------|
| Search rows...            | [x] Row | EN Term         | TR Term | Cat | Row #42: "Shear stress"   |
|                           | [x] #41 | Endothelial...  | Endotel.| NEW |---------------------------|
| Status:                   | [>] #42 | Shear stress    | Kayma.. | CMP | 1. Original (Immutable):  |
|  ( ) All (1,840)          | [ ] #43 | Nitric oxide    | Nitrik. | EXA |    EN: Shear stress       |
|  (•) Needs Decision (354) | [ ] #44 | pH              | pH      | NEW |    TR: Kayma gerilimi     |
|  ( ) Conflicts (64)       |                                           | 2. Working (Editable):    |
|  ( ) AI Proposals (180)   | [Bulk Bar: 2 selected]                    |    TR: [Kayma gerilimi  ] |
|  ( ) Ready to Promote(95) | [Accept AI Missing] [Skip Exact] [Defer]  | 3. Lexicon Match (Rev 12):|
|  ( ) Promoted (120)       |                                           |    #c891 "Shear stress"   |
|                           |                                           |    Missing: TR, Def       |
|                           |                                           | 4. AI Proposal (RAM):     |
|                           |                                           |    Def: "Tangential..."   |
|                           |                                           |    [Accept] [Edit] [Keep  |
|                           |                                           |     Working Value]        |
|                           |                                           | 5. Final Promotion Diff:  |
|                           |                                           |    +TR: Kayma gerilimi    |
|                           |                                           |    +Def: Tangential...    |
+---------------------------------------------------------------------------------------------------+
| PROMOTION GATE BAR: Backup Receipt Verified (Rev 48, sha256:9f3a...) | 95 rows -> 1 batch (142 ops)|
| [Preview Exact Canonical Diff & Per-Batch Approval Dialog ->]                                      |
+---------------------------------------------------------------------------------------------------+
```

**Why this layout outperforms the current stacked panels:**
1. Researchers spend **80% of viewport area on actual terminology comparison**, not provider configuration banners.
2. **Layer 4 AI rejection explicitly reads "Keep Working Value"** — visually reinforcing the fix to `TF2-F-008` so users never fear losing imported data.
3. **Backup proof is a live cryptographic badge** linked to the actual Rev 48 backup download (with a 1-click "Download Rev 48 Backup" button when unverified), eliminating the fake checkbox.

---

*Next report:* [04 — Architecture, Performance, Security, and Data Integrity](./04-architecture-performance-security-and-data-integrity.md)
