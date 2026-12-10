# A04 Coverage Supplement — UI, Shell, and Qualification Surfaces

**Pinned source:** `4fad756f14d5707373eb25423456544c89708982`

**Purpose:** Expand and qualify the architecture review's UI, accessibility, startup/resource, and build/test coverage. This supplement is separate; the original A04 file was not edited.

## Review method and coverage accounting

Trail was queried before source inspection as required. Its broad results were unrelated P0 oracle snippets and were not used as evidence. I then inventoried the requested paths and read targeted implementation and test sections. SHA values below are Git blob IDs at the pinned checkout.

### Substantive source review

- All ten `src/app` page/layout files: `page.tsx`, `layout.tsx`, and the eight workspace route pages. I reviewed each route body and the shell/provider composition. The eight leaf pages are 5–12 lines and delegate to their named feature workspace; the root hub has its own navigation composition.
- `src/components/AppHeader.tsx` (186 lines), `ContextualHelp.tsx` (69), `ChangeApprovalDialog.tsx` (224), `DirectNavigationConfirmation.tsx` (46), `GlobalSearchDialog.tsx` (488), and `SettingsWorkspace.tsx` (114): reviewed relevant complete control/focus behavior and their route or dialog composition.
- `GlobalSearchProvider.tsx` (910): reviewed initialization, full source-refresh path, subscriptions, query opt-in/cancellation, navigation selection, validation and focus intent. The entire file was not reread linearly; the noted sections are directly checked.
- `UiLocaleProvider.tsx` and the locale catalog's contract/destination definitions; locale E2E coverage for initial default, persistence/reload and dynamic switching.
- `LocalModelProvider.tsx`, `SemanticIndexProvider.tsx`, and `ReviewInboxProvider.tsx`: reviewed their global initialization, storage/controller setup and side-effect sections relevant to cold-start behavior.
- `SettingsWorkspace.tsx` and `SemanticIndexSettingsPanel.tsx`: reviewed selection, focus intent and settings actions/readiness behavior.
- `tests/e2e/shell.spec.ts`, `hub-navigation.spec.ts`, `fc07-global-search.spec.ts`, `tf-ou01-locale-shell.spec.ts`, `tf-ou01-localization-coverage.spec.ts`, `tf-ou01-settings-readiness.spec.ts`, `uxp00-settings.spec.ts`, `uxp01-shell.spec.ts`, `uxp02-settings.spec.ts`, and `uxp07-integrated-layout.spec.ts`: reviewed test names and the relevant shell/search/locale/settings/viewports assertions. No tests were executed.
- `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, both Playwright configs, `package.json`, and `.github/workflows/termforge-native-qualification.yml`: read configuration/workflow bodies. Also checked the production performance qualification scenario and CI evidence upload/integrity steps.

### API/configuration skim (not full behavioral review)

The following requested UI source was inventoried by file, line count, imports and exported API; selected imports/accessibility/settings responsibilities were checked, but their full implementation was not line-by-line reviewed:

- `AiConnectionSettingsPanel.tsx`, `LocalChatgptConnectionCard.tsx`, `LocalModelInstallCard.tsx`.
- `GlobalSearchProvider.tsx` internals outside the specifically reviewed sections; `global-search-engine.ts`, `global-search-types.ts`, `terminology-search-copy.ts`, and `terminology-search-readiness.ts` beyond their public contracts and imports.
- `SettingsInformationPanel.tsx`, `settings-index-presentation.ts` beyond their public contracts.
- UI-locale copy presenters: `ai-connection-copy.ts`, `controller-notice-copy.ts`, `retrieval-copy.ts`, and `scientific-workflow-copy.ts` beyond their exported contracts. The 5,731-line locale catalog was checked for its EN/TR mapped-key type, route table and locale normalization, not translated string-by-string.
- The large product workspaces and presentation panels outside the earlier A04 samples were inventoried by exact path, size, exported component and direct adapter imports. They were not comprehensively reviewed line-by-line in this supplement. Relevant files include enrichment, extraction, library, phrasebank, exchange, Turkish and writing-QA workspaces and their feature-local panels/controllers.

The distinction matters: inventory and API skim can reveal composition and likely test seams, but cannot establish all component behavior or translation quality.

## Grounded findings and reconciliations

### A04-S1 — Global shell eagerly reads complete canonical data for search readiness

**Severity:** Low, conditional resource risk · **Confidence:** High that the read happens; low that it harms current users · **Class:** Performance measurement gap, not a proven performance defect.

`RootLayout` wraps every user-facing page in `GlobalSearchProvider` (`src/app/layout.tsx:17-37`, blob `8ff71753e4e252b066bb75fca0adca288bf396a4`). On provider mount, its effect subscribes to the library and phrasebank and calls `refresh()` even while the dialog is closed (`src/features/global-search/GlobalSearchProvider.tsx:254-278`, blob `e697b5baa3b9896a26f9ee264282685577e68d8b`). That refresh runs both `snapshot()` and `readPhrasebankWorkspace()` (`:202-215`). `snapshot()` reads the full canonical snapshot inside a read/write IndexedDB transaction (`src/adapters/storage/dexie-library.ts:543-557`, blob `f74b660ab1f0ceae78414be1156ef51f38406e18`). The implementation explicitly keeps this freshness for shared Settings readiness, so this is a product tradeoff, not an accidental external request or inference launch.

The production performance suite currently measures extraction analysis/rendering for synthetic 5k/10k occurrences and ranking changes (`tests/qualification/production-performance.spec.ts:42-80`, blob `933ba578e86de2a83f14061ff0a7c8dbdd3f4da4`). It does not record shell cold-start time or the cost of the global snapshot against a realistically populated dictionary. Approved gates keep real-data capacity under G4, so no capacity claim follows from existing synthetic profiling.

**Minimal follow-up:** When startup latency or larger local corpora become an acceptance concern, instrument cold route load and full-snapshot duration/size before changing readiness semantics. If costly, consider sharing a lazy freshness/readiness signal or providing a compact readiness query while retaining strict live revalidation at selection time.

**Discriminating evidence:** Profile hard navigation to `/settings` and `/` with empty, representative synthetic and near-G4-sized IndexedDB snapshots; record time to first interactive shell, snapshot duration/bytes and render stalls. Compare with dialog-closed behavior and ensure navigation target validation still rereads live state. Not run.

### A04-S2 — Existing tests establish eventual locale language, not restored-locale first paint

This strengthens the limit already recorded as A04-3; it does not establish an additional defect. The provider initializes English, reads localStorage in an effect, and writes `document.documentElement.lang` in a subsequent effect (`src/features/ui-locale/UiLocaleProvider.tsx:15-30`, blob `63ad183194478bbf9e0a86a29aac2dc20826fa62`; root HTML `src/app/layout.tsx:20`, blob `8ff71753e4e252b066bb75fca0adca288bf396a4`). `tf-ou01-locale-shell.spec.ts` checks English on first visit, then persists Turkish and checks `lang="tr"` after reload (`:4-20`, blob `f0fb83a5a4dcdb2afe5f43e0954703d451b39253`). Playwright's locator assertion waits for the condition; it does not capture the initial response markup or inspect language before effects. Other tests verify dynamic updates after user action and Turkish UI content preservation. No test here quantifies the duration or verifies whether assistive technology observes English metadata during that short interval. Thus the low-severity timing risk remains plausible but unconfirmed.

**Discriminating test:** With `tr` pre-seeded before navigation, capture the response HTML's `lang` and the hydrated DOM before allowing effects (or instrument lifecycle timing); separately verify the accessibility tree/screen reader's chosen language. A result showing the browser does not expose or use the initial English state would refute user-impact concern. Not run.

### A04-S3 — Modal keyboard behavior is implemented, but focus-trap coverage is thin

The search dialog focuses its input, loops Tab/Shift+Tab among visible controls, and handles Escape (`src/features/global-search/GlobalSearchDialog.tsx:13-25, 71-83, 105-144`, blob `d9a5d5ab9126b87d3474658ad543ced1748b10bb`). The approval dialog also restores focus, moves initial focus and traps Tab (`src/components/ChangeApprovalDialog.tsx:34-91`, blob `5cc9a3027b893de0f77a8734ab7a65ce18fb9ea6`). Direct-navigation confirmation uses native `<dialog>.showModal()` (`src/features/global-search/DirectNavigationConfirmation.tsx:12-32`, blob `303723ce7018bb37c168f8bf9bd4eebd3bc6a7df`). Existing search E2E checks opening, initial focus, Escape and focus restoration; shell E2E checks Escape on the compact nav and return focus. In the searched tests, no Tab/Shift+Tab loop assertion was found for search or change-approval dialogs. This is a specific accessibility test gap, not an observed trap defect. Automated checks and keyboard focus tests also do not replace screen-reader/manual WCAG review.

**Minimal follow-up:** Add a short keyboard test for each custom modal that starts at its first and last focusable element, uses Tab and Shift+Tab, and confirms focus stays inside; include the empty-results and confirmation state. Then manually review one representative flow with a screen reader. No new accessibility dependency is implied.

## Refutations and positive evidence

- The earlier A04 concern about a globally nested provider tree is supported as a composition fact, but not enough to claim unwanted automatic model work. `GlobalSearchProvider` runs local reads to maintain readiness; semantic embedding is gated on dialog open, explicit semantic opt-in, availability and non-empty query (`GlobalSearchProvider.tsx:448-480`). `LocalModelProvider` initializes state and defers controller creation/model inference behind operations; this review found no evidence that mounting the provider downloads or loads the model. Settings E2E tests explicitly assert no external/model requests in several flows.
- The current shell has substantive route and narrow-layout checks: UXP-01 tests all nine direct destinations, exact active route, Escape close/focus, and dirty-work guard (`tests/e2e/uxp01-shell.spec.ts:15-108`); UXP-07 checks all nine pages at 1440, 1280 and 390 CSS pixels and rejects page errors/external HTTP(S) requests (`tests/e2e/uxp07-integrated-layout.spec.ts:3-32`). Those tests provide useful containment evidence; they do not prove all nested controls/layouts are accessible or performant.
- Locale coverage is broader than a catalog-only check: dynamic locale switches preserve dirty drafts, a Turkish analysis, language modes and output state; the localization suite covers Discover, Lexicon, writing QA, Phrasebank, backup/recovery, intake and Turkish workflows. The remaining issue is first-paint timing, not absence of runtime translation behavior.
- Settings is a real standalone workspace with seven typed categories, direct focus intent handling, `aria-pressed` selection and locally rendered settings panels (`src/features/settings/SettingsWorkspace.tsx:17-114`, blob `3cc9192e7368519b665009b4d5a0e94787145d21`). E2E verifies category isolation and no model/provider calls in exercised paths. Search and settings routes share readiness state; that coupling explains part of the global snapshot behavior.
- `next.config.ts` keeps `allowedDevOrigins` explicitly development-only; CI pins npm lock integrity and action SHAs, serializes work per ref, runs typecheck, unit tests, build, two browser layers, audit and final tracked-source checks. These are positive reproducibility/operations controls. They are repository configuration observations, not a rerun or hosted qualification result.

## Source inventory reference

The requested UI inventory, after de-duplicating overlapping `find` results, was:

- `src/app`: root page/layout plus extraction, library, phrasebank, exchange, enrichment, Turkish, writing-QA and settings pages.
- `src/components`: `AiConnectionSettingsPanel`, `AppHeader`, `ChangeApprovalDialog`, `ContextualHelp`, `LocalChatgptConnectionCard`, `LocalModelInstallCard`.
- `src/features/ui-locale`: provider, catalog and four copy/presentation modules.
- `src/features/global-search`: `DirectNavigationConfirmation`, `GlobalSearchDialog`, `GlobalSearchProvider`, search engine/types, terminology copy/readiness.
- `src/features/settings`: `SemanticIndexSettingsPanel`, `SettingsInformationPanel`, `SettingsWorkspace`, settings index presentation.
- Related feature workspaces found under enrichment, exchange, extraction, library, phrasebank, Turkish, and writing-QA; the full paths and line-count review were enumerated in the working inventory, with the limitations above.

No test, build, lint, CI, browser, profiler, or manual screen-reader session was executed during this supplement. Historical CI/CodeScene claims remain historical. No product file was changed, and the original A04 was left untouched.
