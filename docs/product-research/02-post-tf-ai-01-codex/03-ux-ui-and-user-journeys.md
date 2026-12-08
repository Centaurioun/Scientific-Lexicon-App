# 03 — UX, UI and academic user journeys

**Evidence boundary:** source and authored-test inspection only. No preview, browser, viewport, accessibility tree or participant session was observed. Every “current” description below is source-derived; proposed journeys are conceptual.

## Current experience worth preserving

The product is already a workbench with distinct tasks, not a general chat screen. The root shell composes locale, document context, local model, semantic index, review continuity and global search providers ([`layout.tsx`](../../../src/app/layout.tsx#L17-L38)). The locale catalog exposes nine routes. Home gives six descriptive start cards; Writing has distinct single-text and bilingual-pair actions ([`page.tsx`](../../../src/app/page.tsx#L36-L107)). The shell routes navigation through an unsaved-work guard and exposes route focus/state intents ([`AppHeader.tsx`](../../../src/components/AppHeader.tsx#L25-L155)). Keep these distinctions, exact source evidence and explicit authority boundaries.

The header search is a terminology lookup over canonical Lexicon entries, with exact/lexical default and separately opted-in semantic retrieval. Although its provider has navigation intents for several other tasks, the result inventory is Lexicon-only ([`global-search-engine.ts`](../../../src/features/global-search/global-search-engine.ts#L82-L205)). The dialog has explicit saved-term language, exact-match tiers, keyboard operation and readiness/error copy. This is not a missing whole-app index. Whether users expect a separate command surface is a research question; first preserve the accurate Lexicon label.

On narrow screens, the shared rail collapses behind a menu below 1100px while Settings remains directly visible. The menu has `aria-expanded`/`aria-controls`; Escape closes it ([`AppHeader.tsx`](../../../src/components/AppHeader.tsx#L75-L110), [`globals.css`](../../../src/app/globals.css#L1637-L1663)). Existing E2E source includes 1440/1280/390 width scenarios, but they were not run. The asymmetry is an intentional responsive choice in source, not a defect finding. Actual route discovery, reflow, screen-reader use, touch hit areas, contrast, zoom and Turkish label wrapping remain unobserved.

## Journey analysis and alternatives

### Novice: passage to a curated bilingual term

**Source-derived current path:** Home → Discover card → local analysis and candidate review → a curation operation → Lexicon. Home offers source-language help; Discover has source span/context and distinct deterministic ranking/grouping. The full current path was not executed and no translation is asserted as correct.

**Conceptual alternative:**

```text
Start from a passage
  → show source lifetime and language
  → inspect candidate with exact excerpt + “why surfaced”
  → compare concept meaning and EN/TR forms
  → choose create / link / keep separate / defer
  → preview the exact canonical operations
  → approve through the existing gateway
  → return to the source run with its exact identity
```

This is a progressive handoff across current workspaces, not a proposal to merge their state. Before adding a provenance badge or another table column, inspect actual rendered Discover UI: `ReviewGroupCard`, `DiscoverInspector`, candidate quality copy, and field selection may already communicate enough. A01’s recommendation for language/method provenance was explicitly a static-risk hypothesis; no rendered omission was demonstrated.

### Expert editor: thousands of candidates and a selected review queue

The existing Discover code includes grouped and raw views, paging, stable source spans, ranking options and a curation cart. Replacing deterministic ranking with semantic similarity would conflate ordering with meaning and add index costs. A01’s task queue/resume concept is conditional: run/session lifetimes, privacy and cross-reload persistence need explicit ownership before proposing durable “resume” state. An expert could use `100–200` of `2,310` synthetic candidates, but no task completion time or repeat-work savings were measured.

**Near-term design alternative:** add no new queue until a walkthrough finds an actual failure. If context switching is observed, add validated “return to run” focus links with current run/document identity. A one-shot focus intent does not prove full workspace state is preserved. If a queue is later justified, show unresolved/ambiguous/selected states separately and clarify whether they survive route change, reload or browser closure.

### Translator: incomplete EN/TR library and next-day continuation

The shell exposes Lexicon, Terminology Review and locale selection. Source models field coverage, human decisions and canonical application as different statuses. A next-day task summary should only appear where the owning feature has a durable, opt-in retention contract; do not convert “no translation recorded” into “translation does not exist.” Example pairs such as `clinical attachment loss` / `clinical attachment level (CAL)` and `Klinik ataşman kaybı` / proposed `Klinik bağlantı kaybı` are synthetic challenges, not language/scientific judgments.

### Curator: staged collection to selected promotion

Staging already presents original, working, canonical comparison, AI proposal and final selected values as separate layers, and selected promotion uses the canonical gateway ([A03](agent-reports/A03-staging-promotion.md)). Avoid a universal “review” screen that hides which layer is authoritative. Improve copy only where the user cannot tell a source-provided value from a generated proposal or a canonical value. The reviewer found existing unit tests for selected-field and same-plan recovery; keep the changed-plan issue in the separate integrity report.

## UX finding register

### TF2-CODEX-A07-I-001 — Consider a source-owned “Continue work” area on Home

- **Category:** Improvement hypothesis, not a missing core capability or defect. **Confidence:** high that Home itself renders no continue panel; medium/low for unmet user need.
- `HomePage` renders six cards and a footer, not a recent/resumable state list ([`page.tsx`](../../../src/app/page.tsx#L36-L107)). Discover has same-session restoration/focus paths, but this does not prove cross-session safety. A return panel should only be added if each feature can provide accurate lifetime, freshness and privacy metadata. A shared browser may expose another person's text.
- **Options:** no change; opt-in/session-only task summaries; or durable named projects. Keep no-change as baseline, explore session summaries only after state-owner contracts, defer durable projects for separate identity/storage/backup decisions.
- **Future acceptance:** synthetic Discover run, pending Lexicon edit and Inbox task; stale/missing target, reload, shared-browser mode, no canonical revision change during resume, and clear lifetime labels. Not executed.

### TF2-CODEX-A07-I-002 — Validate mobile navigation asymmetry before changing it

- **Category:** Improvement/research question, not defect. Source confirms Settings is directly visible while other links are menu-hidden under 1100px. Existing E2E width coverage is a test design, not an observation.
- **Options:** preserve; add task shortcuts in the expanded menu only if discoverability testing supports them; avoid a nine-item bottom bar without evidence.
- **Future acceptance:** find all nine routes at 390px using touch, keyboard and screen reader in EN/TR, preserving active route and focus. Not executed.

### TF2-CODEX-A07-I-003 — Keep terminology search scope explicit

- **Category:** Improvement decision, low priority. Reviewer confirmed labels already state “Search terminology” / “saved scientific terms” and empty-copy distinctions are clear. Keep the current Lexicon-only search contract; do not add another palette or explanatory copy unless user expectation testing finds confusion. If Phrasebank search is desired, evaluate as a separate capability with its own searchable fields, ranking and authority labels.
- **Future acceptance:** synthetic tasks ask users to find a term, a Phrasebank entry and a route using current controls; record expectation errors before deciding. Not executed.

### TF2-CODEX-A07-I-004 — Preserve settings intent navigation; defer URL/history state

Settings currently keeps its selected section in local state, while global search intents can choose a section and focus its heading ([`SettingsWorkspace.tsx`](../../../src/features/settings/SettingsWorkspace.tsx#L19-L102)). Reviewer confirmed the contextual jump is already implemented. Bookmark/query/history behavior remains unproven and should not be added absent a task need. Test current keyboard semantics and search-to-section focus first.

### TF2-CODEX-A07-F-001 — Unverified touch-target hypothesis for search controls

This is a **static risk / evidence gap, not a reproduced defect**. Source shows a 1.65rem clear-control box and `btn-sm` close button; actual hit areas depend on rendered CSS and spacing ([`globals.css`](../../../src/app/globals.css#L1221), [`GlobalSearchDialog.tsx`](../../../src/features/global-search/GlobalSearchDialog.tsx#L247)). Severity is unassigned; user impact confidence is low. Measure computed hit areas and touch/focus behavior at narrow width before deciding whether to alter controls. No WCAG conclusion is made.

## Information architecture strategies

| Direction | Shape | Strength | Risk / cost | Disposition |
|---|---|---|---|---|
| A — Stabilize current workbenches | Preserve nine routes and six Home cards; repair only evidenced defects and improve copy | Lowest migration risk; clear data authorities | Some context switching remains | Recommended baseline |
| B — Selective convergence | Context strip and validated return links between source → candidate → approved term → manuscript QA | May reduce setup/repeated navigation while keeping stores separate | Needs stable identities/freshness and user evidence | Best future UX research slice |
| C — Document-centric project desk | Named document/project with extraction, lexicon, QA and phrase retrieval | Strong continuity for thesis/editor work | Major persistence, privacy, backup, multi-document and migration decisions | Research only; no implementation approval |

A unified screen is not automatically simpler. If it crowds the candidate table, merges AI/canonical states, implies durability that does not exist, or makes expert keyboard work slower, reject it. Preserve an explicit easy path between tools instead of moving all authority into one component.

## Accessibility and localization qualification plan

Source signals include semantic landmarks, `aria-current`, locale document-language updates, search focus handling, Escape navigation and some mobile target sizing. These do not establish WCAG conformance or actual VoiceOver/NVDA behavior. Future, separately authorized preview work should use isolated synthetic state at 1440/1280/390px and 200% zoom; keyboard and screen-reader traversal; focus/announcement checks; computed touch dimensions; EN/TR copy parity and Turkish `İ/I/ı/i` data preservation. No accessibility test was run here.

## Independent review changes

The fresh UX reviewer upheld I-001 only as a conditional opportunity; navigation asymmetry only as a usability question; and touch size only as an unverified hypothesis. It confirmed I-003’s search boundaries are already clear in copy, rejected redundant palette/copy work absent observed confusion, and narrowed I-004 because search-to-settings focus is already implemented. The experienced-editor “return to run” path is not established by one-shot focus intents and remains a future validation question. See reviewer outcomes in [report 08](08-prioritized-roadmap-traceability-and-six-cycle-review.md).
