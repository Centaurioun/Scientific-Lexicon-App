# A07 — Product UX and journey research

**Assignment lane:** independent UX/UI, information architecture and user-journey review
**Source baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c` (`main`)
**Evidence boundary:** static source and existing test-spec inspection only. No application was launched, no test was run, and no interaction or viewport was observed. Descriptions of the present experience below are source-grounded inferences. Tests are cited as authored scenarios, not as current passing evidence. All redesigns are conceptual proposals.

## Scope and evidence method

This lane examined the root shell and home route; all nine route destinations in the locale catalog; `AppHeader`; global-search provider, dialog, navigation confirmation and readiness copy; locale provider/catalog; settings workspace and panels; responsive CSS; and selected existing E2E specs for shell, settings, layout and localization. It sampled Discover, Lexicon, Writing QA and Phrasebank component headers and existing focus-intent integration to understand cross-workspace handoffs. It did not audit every control or every route workspace internally; A01/A02 and the other assigned lanes own deeper feature workflows. Responsive behavior, screen-reader behavior, color contrast, live UI, and the 1440/1280/390 layouts remain **NOT OBSERVED**. Existing E2E files mention those widths but were not run here.

The source supports a coherent baseline: a persistent shared shell; task-oriented home cards; global exact/lexical search with optional semantic mode; guarded navigation for unsaved work; English/Turkish UI selection; seven settings sections; responsive navigation/workbench CSS; and multiple contextual focus intents. This is a substantive product foundation. The opportunities below are about making the large surface easier to learn and retain context within, not adding a chat layer or weakening approval boundaries.

## Current product map as experienced from source

The locale catalog defines nine destinations: Home, Discover, Lexicon, Terminology Review, Manuscript & Translation Review, Phrasebank, Turkish Word Analysis, Data Management and Settings. The first six cards on Home explain entry points for Discover, Lexicon, Review, Writing, Phrasebank and Data Management; Turkish Analysis and Settings are discoverable through navigation rather than a home task card. The home page’s Discover action is primary, and Writing offers two explicit actions for single-document and bilingual-pair mode. This creates a useful novice start and distinguishes the two writing jobs. It also makes the home page a launch board rather than a picture of ongoing work: no active-document, interrupted-run, pending-review, or return-to-task state is rendered in `HomePage`.

At desktop breakpoints, the shared rail is fixed at 212px and groups destinations under Terminology, Academic tools and Workspace. A top bar repeats the current destination as a breadcrumb and exposes global search, EN/TR choice, local-workspace status, and optionally a revision detail. At widths below 1100px, the rail becomes a menu: all entries except Settings are hidden while closed. Settings therefore stays a visible quick destination while the other seven routes sit behind the menu. Route navigation in the shell and home cards goes through `navigateFromShell`, which is important because it makes the unsaved-work guard a shell-wide concern rather than a search-only feature.

Global search is a command-palette-shaped entry point that currently retrieves saved Lexicon concepts/expressions only. The provider also carries typed Phrasebank, Discover, document and route intents for guarded navigation, but the retrieval engine explicitly limits result candidates to Lexicon; a broad intent type is not evidence of a broad search index (`global-search-engine.ts`, lines 82–119; `global-search-types.ts`, lines 47–119). The dialog starts without recent query history, separates exact/lexical from requested semantic mode, exposes readiness and fallback, and offers archived inclusion. Its useful power-user path is visible in source: `Cmd/Ctrl+K`, arrow selection, Enter, Escape, focus return, and `aria-activedescendant`. Rich result options show record kind, language, archive/protection and match details. Search does not retrieve Phrasebank records, manuscript text, review queue tasks, staged collections, or Discover groups even though some of those can be navigation destinations through other flows.

EN/TR is an application-wide preference. `UiLocaleProvider` reads/writes an allowlisted browser key, keeps a session value if storage is unavailable, and updates the document `lang`. Source also shows locale-specific UI copy, while user-authored scientific text and current draft values are intended to remain data rather than being translated. Settings separates general, local-model, semantic-index, AI-connection, search-preference, privacy/storage and advanced-diagnostic concerns. Search intents can open a specific settings section and move focus to its heading. The seven section choices are local component state, not route/query state.

## Findings and recommendations

### TF2-CODEX-A07-I-001 — Keep the shell, add a visible “continue work” layer

- **Type:** Improvement; **priority:** high-value UX, medium urgency; **severity:** medium workflow friction; **confidence:** high for the missing UI state in the cited component, medium for user impact; **evidence:** CONFIRMED-SOURCE for what Home renders; CONCEPTUAL-PROPOSAL for impact/design.
- **Affected job:** a novice thesis writer returning to an interrupted extraction; an editor revisiting a partially reviewed document or queue; a translator resuming next day.
- **Expected:** after opening the app, the user can distinguish “start something new” from “resume this piece of work,” see the artifact and its state, and choose to resume safely.
- **Actual source:** Home renders six descriptive cards and privacy/test-boundary footer, with no active/recent work summary (`src/app/page.tsx`, `HomePage`, lines 36–107). The app has session document/run context and retained Discover source state in feature providers, and the navigation/search system already coordinates destination focus, but those facts are not presented as a resumable Home model in this file. Current state is cross-feature, so do not infer it is all durable or safe to resume merely because a screen could display it.
- **Counterexample:** a user who has one live document and no interruption may prefer the current clean launch board. Multiple reviewers on a shared browser may not want a home screen that exposes another person’s document title. A resumability card must not imply that an ephemeral draft is backed up or that a staged/AI proposal is approved.
- **Minimal proposal:** retain all six cards; add a compact, opt-in “Continue” section only when the owning feature can produce an accurate, privacy-reviewed summary. Each entry must label persistence and authority plainly (for example, “Discover session · this tab/browser session” or “Saved Lexicon review · 12 selected”), identify the originating workspace, and return only to a valid focus target. An unavailable state should say why and offer the original workspace, not silently disappear or invent a count.
- **Alternatives:** (A) do nothing and rely on route navigation, least cost and least privacy exposure; (B) a “recent tasks” session list, easier to implement but risks surfacing stale/ephemeral state; (C) durable named projects/documents, strongest continuity but introduces identity, storage, backup, deletion and data-separation decisions. Recommend A now, then a narrowly scoped B only after each state owner defines freshness, privacy and resume contract. Defer C pending separate product and data architecture decision.
- **Preserved/lost:** preserve fast task entry and privacy-first sparse Home; if B is adopted, do not show history by default if the browser may be shared. Do not merge candidate, canonical, Inbox and staging state into one misleading “in progress” count.
- **Acceptance proposal:** using isolated synthetic sessions, create a Discover run, a pending Lexicon edit and an Inbox task; verify Home distinguishes resumable from non-resumable state, labels lifetime and authority, resumes the exact matching item without changing canonical revision, handles a stale/missing target with a recovery route, and leaks no private text in a shared-browser-safe mode. Include next-day reload separately to prove only truly durable state offers cross-session return. **Not executed.**

### TF2-CODEX-A07-I-002 — Reduce mobile navigation asymmetry and teach the menu

- **Type:** Improvement; **priority:** medium; **severity:** low-to-medium discoverability cost; **confidence:** high for CSS/source behavior, medium for task impact; **evidence:** CONFIRMED-SOURCE plus existing E2E scenario (not run).
- **Affected job:** any narrow-screen user moving between Discover, Lexicon, Writing QA and Data Management.
- **Expected:** users can identify the current route and reach all core workspaces with a consistent navigation model.
- **Actual source:** `AppHeader` places every destination in one nav, but CSS below 1100px hides each entry except Settings until `menuOpen` is true (`src/components/AppHeader.tsx`, lines 75–110; `src/app/globals.css`, lines 1637–1662). The menu toggle is a button with `aria-expanded` and `aria-controls`; Escape closes the menu. The Home and route pages retain a breadcrumb/active route. E2E source checks route/main containment at 1440/1280/390 and the unsaved guard, but those assertions are not this lane’s executed observations (`tests/e2e/uxp07-integrated-layout.spec.ts`, lines 3–30; `tests/e2e/uxp01-shell.spec.ts`, lines 80–108).
- **Reasonable interpretation:** this is intentional space-saving responsive behavior, not a defect. The asymmetry—Settings remains directly visible while other destinations disappear—is a product decision likely to privilege configuration over core work.
- **Proposal:** keep the collapsed menu; make the closed control announce the number/availability of routes in help text if usability research confirms discoverability trouble, and consider a small set of task-based “switch to…” shortcuts inside the open menu (Discover, Lexicon, Review, Writing) while leaving Turkish/Data/Settings under labeled groups. A persistent active-work breadcrumb or current task label may be more valuable than showing every link at 390px.
- **Alternatives:** retain exactly as-is (valid minimal option); a bottom navigation bar (poor fit for nine destinations and dense scientific tables); a compact switcher/select (less vertical height but weaker spatial memory); or fully expanded accordion groups (visible hierarchy, more scrolling). Recommend measure before rework; preserve direct Settings access unless Owner research says otherwise.
- **Acceptance proposal:** at 390px and 1280px, keyboard-only, screen reader and touch participants must find all nine routes without guessing, preserve current route indication, keep menu state/focus coherent across route changes, and pass the existing synthetic dirty-edit navigation case. Include Turkish labels because longer strings affect wrapping. **Not executed.**

### TF2-CODEX-A07-I-003 — Decide whether “Search” means Lexicon lookup or product command palette

- **Type:** Improvement; **priority:** medium; **severity:** medium cognitive/discovery cost; **confidence:** high for present search sources/empty behavior, medium for unmet demand; **evidence:** CONFIRMED-SOURCE and CONCEPTUAL-PROPOSAL.
- **Affected job:** researcher using the header shortcut to find a saved term, a phrase, a current Discover group or a workspace action.
- **Expected:** the user should know whether the feature is deliberately a scientific terminology lookup or a general command palette, and should not infer scope from navigation types that are not searchable.
- **Actual source:** dialog labels are clear that it searches “terminology” and “saved scientific terms, translations or abbreviations,” with “No matching saved terms” messaging; its controls report exact/lexical/semantic modes and readiness (`terminology-search-copy.ts`, lines 3–49; `GlobalSearchDialog.tsx`, lines 272–303, 381–459). The engine comments that the header search is exclusively saved Lexicon terminology and explicitly returns only Lexicon concept/expression candidates (`global-search-engine.ts`, lines 82–119, 197–205). The wider intent union separately supports Phrasebank, Discover groups, documents, workspace routes and settings panels (`global-search-types.ts`, lines 47–119), which are not themselves retrieval candidates. So the current dialog’s narrower scope is intentional source behavior, not a missing index proven to be defective.
- **Proposal:** preserve the dedicated fast Lexicon lookup as the default. Decide whether users need a separate “Open…” command surface for route/task navigation, or whether the existing nav and contextual handoffs are clearer. Do not expand the Lexicon search result set just to make the palette feel universal. If the Owner wants saved Phrasebank retrieval in this shortcut, assess its own text fields, authority/status, ranking and empty/error states first; keep that as an independently approved capability.
- **Counterexample:** adding a second palette can clutter a reliable shortcut; merging arbitrary workspace actions with scientific terms can make exact lookup noisier. The current title/body may already communicate its scope well enough; user evidence is absent.
- **Acceptance proposal:** synthetic usability scenarios ask participants to find a saved term, phrasebank entry and route action using only the current labels; record expectation errors. If keeping the Lexicon-only design, every UI state should avoid promising broader retrieval and out-of-scope searches should not masquerade as an empty Lexicon. If expanding, separately verify every source’s exact searchable fields, locale behavior, archive semantics and authority label. **Not executed.**

### TF2-CODEX-A07-I-004 — Surface settings state in navigable, user-language terms

- **Type:** Improvement; **priority:** medium; **severity:** low-to-medium repeat-navigation burden; **confidence:** high that section state is local and seven sections exist, medium that deep linking is needed; **evidence:** CONFIRMED-SOURCE and CONCEPTUAL-PROPOSAL.
- **Affected job:** user following a search result/readiness message into a particular setting, then sharing or returning to that state.
- **Expected:** a settings destination should be bookmarkable and Back/Forward should not unexpectedly reset a long settings tour.
- **Actual source:** `SettingsWorkspace` stores section in `useState('general')` and maps seven buttons using `aria-pressed`; a pending global-search intent can select a section and move focus to its heading (`src/features/settings/SettingsWorkspace.tsx`, lines 19–42, 53–97). Mobile CSS makes the sections a two-column button grid (`globals.css`, lines 1676–1681). Navigation intent therefore works for the supplied path, but section persistence and browser history are not evidenced in this component.
- **Proposal:** use an optional `?section=` value or hash for the selected panel, preserve existing `/settings` default, and update history only when the user intentionally selects a section. Use accessible navigation links for real destinations, or implement full tabs keyboard semantics if buttons remain tabs; do not mix the two patterns. Settings content should distinguish user action (“Search uses exact + lexical by default”) from engineering status (“index version, quarantined rows”) and keep diagnostics progressive.
- **Alternatives:** leave panel state local (lowest complexity); encode in query (shareable and back/forward, but URL churn); separate settings routes (more direct links but route and shell complexity). Recommend local state until owner confirms repeated deep-link task, while ensuring current search intent integration remains supported.
- **Acceptance proposal:** open semantic-index section from global search, switch sections, use Back/Forward, reload and restore route; verify intended behavior is documented, section headings receive focus once, locale switch does not reset selection, and keyboard semantics match the chosen component pattern. **Not executed.**

### TF2-CODEX-A07-F-001 — Unverified touch-target hypothesis (not a reproduced defect)

- **Type/status:** Evidence gap and static-risk hypothesis; **not an established or reproduced defect**. Retain the source finding ID for tracking, but do not count or report it as a confirmed defect. **Severity:** unassigned pending verification (potentially low if a real touch barrier is observed); **confidence:** medium that the source dimensions merit checking, low that users are actually blocked; **evidence:** STATIC-RISK, not a WCAG determination.
- **Affected job:** touch user clearing a query or dismissing the palette on a narrow viewport.
- **Expected:** interactive targets are comfortably reachable without precise taps.
- **Actual source:** search clear button is styled at 1.65rem square (about 26px at default 16px), and the dedicated close button uses `btn-sm`; on narrow screens the panel remains a near-full-screen modal and only shortcut hints disappear (`src/app/globals.css`, lines 1221–1233, 1469–1485; `GlobalSearchDialog.tsx`, lines 247–269). The stylesheet separately elevates the shell search trigger and locale buttons to 44px under 1100px. No computed rendering or touch test was performed, and `btn-sm` may have global constraints not inspected in this lane.
- **Conditional recommendation only:** if browser inspection confirms the actual target is too small or difficult to activate, consider expanding the hit area to the project’s own 44px mobile convention while keeping the glyph small, or add padding. Keep Escape/backdrop and the close button unless usability evidence supports a different arrangement. Make no change based on this static-risk hypothesis alone.
- **Acceptance proposal:** inspect computed boxes at 390px, confirm adequate target size/spacing without clipping; test touch, keyboard and screen-reader names; confirm clearing restores input focus and closing restores the original invoker. **Not executed.**

## Conceptual journeys

These sequences are proposals for evaluation; they are not recorded user sessions.

### Novice: read a short passage and build a bilingual term record

**Source-based present route:** Home → Discover card → analyze and inspect candidates → use an available curation/approval action → Lexicon. Home gives the task an explanation, primary start button, and contextual source-language help; the route accepts English/Turkish/mixed context in its workspace. The extent to which user intent and chosen record focus follow the cross-route step was not fully traced in this lane.

**Suggested after journey:** Home “Start from a passage” → explicit “temporary source text / language / field” setup → local candidate review with source excerpt adjacent to candidate and status “suggestion” → inspect meaning and EN/TR forms → preview exact per-field change → approve → show saved canonical record with provenance and a clear next action “review another term” or “check in manuscript.” Never silently treat translation suggestions as validated equivalence.

```text
┌ Continue work (only if its owner can prove it is resumable) ─────────┐
│ [Discover session · this browser]  12 groups left   Resume          │
└─────────────────────────────────────────────────────────────────────┘
┌ Start with a job ───────────────────────────────────────────────────┐
│ Discover terms  → extract candidates from a passage                 │
│ Build / inspect Lexicon  → compare approved concepts and forms       │
│ Review terminology  → reconcile existing or queued suggestions       │
│ Check a manuscript  → single text or EN/TR pair                       │
│ Find academic phrases  → purpose, context and examples                │
│ Manage local data  → import, backup, recovery                         │
└─────────────────────────────────────────────────────────────────────┘
```

This version reframes existing routes by job while keeping each destination and scientific authority distinct. It should not replace current descriptive copy until novice research establishes whether task labels or feature names are clearer.

### Experienced editor: switch between candidate review and canonical decisions

For a hypothetical 2,310-candidate case, avoid using global search as a task queue. Keep the specialist Discover table and selection/filters in place; add a stable return breadcrumb/context when jumping into Lexicon or Review, and provide an explicit “Back to run” that validates the same run/document identity. The current search provider already holds session Discover run/group source data and the header route supports focus intents, suggesting reusable handoff infrastructure (`GlobalSearchProvider.tsx`, lines 280–315; task-level intent consumers in `ExtractionWorkspace.tsx` and `LibraryWorkspace.tsx`). A future design should validate this same-run return path and avoid overstating what survives reload or tab closure. It must preserve per-item unresolved/ambiguous states and make decision authority explicit.

### Translator: resume a partially complete bilingual lexicon

For a synthetic 600-concept lexicon with incomplete EN/TR fields, the current shell provides direct access to Lexicon and Terminology Review; settings/locale are globally reachable. A better task surface would present **review coverage by language and field** only when backed by the relevant feature, permit “continue tomorrow” only for the persistence layer that actually stores it, and keep source language, target language and preferred-form decision distinct. Do not translate surface forms when changing the UI language. For an example like `clinical attachment loss` vs `clinical attachment level (CAL)`, the screen should present competing meanings and their provenance, not merely suggest one bilingual pair. This lane has not inspected the relevant scientific adjudication sources and makes no claim that either translation is correct.

## Information architecture alternatives

| Direction | Shape | Strength | Cost / risk | Disposition |
|---|---|---|---|---|
| A. Stabilize current workspaces | Keep nine routes, shell, six Home cards; improve mobile discoverability, scope labels and safe resume links | Lowest migration risk; preserves clear data authority and users’ learned routes | Cross-workspace context remains fragmented; Home remains a launch board | Recommended baseline |
| B. Selective convergence | Keep routes as workbenches but add an optional task strip/context trail connecting reading → candidates → reviewed Lexicon → manuscript QA; use a resumability contract per feature | Reduces repeated setup and loss of place without merging stores or scientific states | Shared task model can grow into a hidden orchestration layer; requires stable identity and freshness | Best future UX investment after source/intent contracts and user testing |
| C. Document-centric project desk | Named project/document with tabs for term extraction, bilingual Lexicon review, QA and phrase reuse, backed by explicit project-local context | Strong continuity for thesis/editor cases; naturally connects reading and writing | Major persistence/privacy/backup/multi-document scope, migrations, cross-tab semantics; risks implying all work belongs to one authority | Explore with prototype/research only; no implementation authorization |

### Conceptual converged workspace (B)

```text
┌ TermForge / Current task: “Methods draft” [local · unsaved source] ─┐
│ Find saved term or phrase…                 EN | TR                 │
├ Discover ─── Review suggestions ─── Canonical Lexicon ─── QA ──────┤
│ Source excerpt                 Candidate / meaning          Inspector│
│ “...clinical attachment...”    clinical attachment loss    Evidence │
│                               [new] [ambiguous]              EN / TR  │
│                               [select / defer]               Status  │
├─────────────────────────────────────────────────────────────────────┤
│ 18 pending in this source session · 4 decisions saved · 2 unresolved │
│ Save/approve only after preview; source/session and canonical states │
│ remain separately labeled.                                          │
└─────────────────────────────────────────────────────────────────────┘
```

This is a mental model, not a proposed single giant page. It can be realized as route-level context strips and validated focus links. Keep domain-specific views (dense candidate reconciliation, concept graph/duplicate review, QA findings, staging inspector) as separate workbenches. If a unified page forces all state into one shell component or loses room for dense tables, reject it.

## Accessibility, localization and responsive review

**Positive source signals:** root focus-visible outline and screen-reader-only helper class; semantic header/main/nav; active route `aria-current`; mobile menu `aria-expanded`/`aria-controls`; 44px mobile shell menu, nav and search trigger, plus 44px locale buttons; settings section `aria-pressed`; EN/TR document language update; search dialog `aria-modal`, focus trap and restoration, combobox/listbox state, polite live status, composition-aware keyboard handling, and unsaved navigation confirmation using native `<dialog>` with safe default focus on “stay.” CSS collapses workbench grids below 640px, and has width-aware Discover/lexicon layout changes.

**Limits and unresolved checks:** source intent does not certify WCAG or screen-reader behavior. The global search’s option rows are non-focusable `div role=option` activated through the focused combobox, a valid interaction pattern only if tested with actual assistive tech. E2E tests are a useful authored safety net but neither substitute for manual assistive-technology tests nor prove current behavior without execution. The fixed rail’s 212px plus content width rules, search modal at 390px, settings 2-column mobile nav with seven items, long Turkish labels, dynamic wrapping and zoom/reflow were not visually measured. Translation completeness/terminology quality is not proven by the `Record<UiMessageKey,string>` type; verify key parity, language changes during unsaved edits, and scientific text/Unicode preservation using the locale E2E scenarios, but treat those scenarios as unrun. Color contrast and reduced-motion preferences were not audited.

**Suggested validation sequence:** use a synthetic-only browser profile and fixtures; inspect 1440, 1280 and 390 widths with text zoom and 200% zoom; traverse shell, palette, settings and an approval preview with keyboard; verify VoiceOver/NVDA announcement, focus containment/restoration, live result count and error; check 44px touch targets; switch EN/TR during unsaved Discover, Lexicon and QA work; validate Turkish dotted/dotless I and non-Latin scientific symbols remain intact. Record actual observed evidence separately from source assertions.

## Six substantive refinement cycles

1. **Discover/frame:** initially framed the nine destinations as a potentially crowded nav. Source mapping changed this: the information architecture is grouped and the Home cards orient a novice. Stronger concern became Home’s lack of resumable-work distinction and mobile nav’s Settings exception.
2. **Investigate/source semantics:** component traces showed navigation is guarded at shell entry, while search retrieval is deliberately Lexicon-only even though the provider and intent union support navigation/focus targets for several other record types. This rejected the initial assumption that typed navigation variants meant those sources were searchable; the current narrow scope is evidence-backed and the remaining question is user expectation, not engine omission.
3. **Diverge/alternatives:** compared an all-in-one task dashboard, simple resumable section, route labels/shortcuts, and document-centric architecture. Dropped the giant dashboard as default because it may conflate ephemeral, staged, Inbox and canonical authority. Retained selective convergence as contextual links, not shared state.
4. **Challenge/counterexamples:** tested conceptually against shared-browser privacy, no durable source, stale run IDs, Turkish label length, lengthy 600-item work and expert keyboard use. Narrowed “recent tasks” to opt-in/source-owned resumability; kept the existing Home launch board as the no-change choice.
5. **Refine/effort:** prioritized precise scope language and targeted mobile/control validation ahead of a broad shell redesign. Reduced settings deep-linking from a recommendation to a question/low-cost option because source already supports search intents and no user evidence establishes browser-history demand.
6. **Synthesize/self-challenge:** retained navigation and search strengths; recorded the mobile asymmetric nav and potential touch-target issue with different confidence/severity. With no runtime, assistive technology or user research evidence, reclassified them as improvement/static-risk rather than reproduced defects. Direction A remains the safe near-term default; B is conditional on explicit state-lifetime contracts; C remains discovery only.

## Skeptical self-review and limitations

- Could the Home cards already be sufficient? Yes. There is no user research here to prove a continuation section is desired; it is a testable opportunity, not a defect.
- Is the mobile Settings shortcut necessarily harmful? No. It may be intentional quick access. The actual issue is asymmetrical learning/discoverability, whose impact needs participant evidence.
- Does global search promise a whole-app search? Its generic header label could suggest that, but dialog behavior is deliberately terminology-oriented. Improve scope disclosure only if first-use testing finds confusion.
- Are 26px search icon controls noncompliant? This source-only read cannot establish a formal WCAG failure; CSS defaults, target spacing and browser rendering need inspection. Keep F-001 as a static risk.
- Do tests prove the shell works? No. The tests are valuable specifications with synthetic data and viewport assertions, but this lane did not run them and they do not certify accessibility or perceived hierarchy.
- Did the UX audit cover every route end-to-end? No. Full source for all feature workspaces, status/empty/error states, AI review, phrase workflows and staging data management belongs to other lanes; this report samples integration surfaces only. No UI, browser or assistive technology was available/used.

## Handoff to synthesis


## Source locator index

- [`HomePage`](../../../../src/app/page.tsx#L36-L107), [`RootLayout`](../../../../src/app/layout.tsx#L17-L38), and [the route catalog](../../../../src/features/ui-locale/locale-catalog.ts#L5718-L5726).
- [`AppHeader`](../../../../src/components/AppHeader.tsx#L25-L155); [responsive shell rules](../../../../src/app/globals.css#L1523-L1663); [mobile settings and workspace rules](../../../../src/app/globals.css#L1665-L1681).
- [`GlobalSearchDialog`](../../../../src/features/global-search/GlobalSearchDialog.tsx#L43-L145) and [rendered search controls/results](../../../../src/features/global-search/GlobalSearchDialog.tsx#L189-L303); [search engine scope](../../../../src/features/global-search/global-search-engine.ts#L82-L205); [navigation intent variants](../../../../src/features/global-search/global-search-types.ts#L47-L125).
- [`GlobalSearchProvider`](../../../../src/features/global-search/GlobalSearchProvider.tsx#L117-L183), [canonical and session refresh](../../../../src/features/global-search/GlobalSearchProvider.tsx#L254-L315), [search inventory assembly](../../../../src/features/global-search/GlobalSearchProvider.tsx#L484-L517), and [shortcut registration](../../../../src/features/global-search/GlobalSearchProvider.tsx#L382-L410).
- [`UiLocaleProvider`](../../../../src/features/ui-locale/UiLocaleProvider.tsx#L14-L46), [`SettingsWorkspace`](../../../../src/features/settings/SettingsWorkspace.tsx#L19-L102), [`SettingsInformationPanel`](../../../../src/features/settings/SettingsInformationPanel.tsx#L13-L76), and [search copy](../../../../src/features/global-search/terminology-search-copy.ts#L3-L90).
- [Existing authored E2E scenarios, not run](../../../../tests/e2e/uxp01-shell.spec.ts#L80-L108), [responsive route containment, not run](../../../../tests/e2e/uxp07-integrated-layout.spec.ts#L3-L30), [settings behavior, not run](../../../../tests/e2e/uxp02-settings.spec.ts#L3-L46), and [locale-preservation scenarios, not run](../../../../tests/e2e/tf-ou01-localization-coverage.spec.ts#L3-L22).

Carry forward **A07-I-001** (resume only when feature-owned persistence is explicit), **A07-I-002** (validate responsive navigation asymmetry), **A07-I-003** (decide whether header search should remain terminology-only or gain a separate command surface), **A07-I-004** (keep settings intent navigation; decide whether share/history state is valuable), and **A07-F-001** (verify touch dimensions before calling a defect). Preferred direction: stabilize the current route architecture first; selectively converge using validated context and focus links; research document-centric project identity only as a separate concept. No code, tests, configuration, provider calls, or application state was changed by this lane. This report is the sole file written by this agent.
