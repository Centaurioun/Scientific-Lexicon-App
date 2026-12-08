# A04 — Architecture and Maintainability Review

**Disposition:** No confirmed high-severity architecture defect in this static review. Record two bounded maintainability findings and one low-confidence accessibility timing risk. The architecture has meaningful domain/application/storage separation and a large synthetic test suite, but UI and feature composition still reaches infrastructure directly and several central React workspaces have grown very large.

## Scope and evidence

- Pinned source: `4fad756f14d5707373eb25423456544c89708982`.
- Review tree was clean except for the shared, untracked review directory; no product files were changed.
- Trail was queried first as directed. The index returned unrelated P0 oracle nodes for broad architecture terms, so subsequent claims below were checked against the pinned files directly. Trail is treated as navigation, not evidence.
- Current handoff, root and approved AGENTS guidance, decision workflow, approved Master Design Baseline, TF-HARDEN-01 final-correction dispatch and final correction report were read. This review does not reopen the approved architecture or authorize implementation.
- No tests, build, CI, profiler, axe, or CodeScene run was performed. CI facts quoted in repository methodology and supplied CodeScene values are historical signals only, not measurements made at this pinned source.

## Findings

### A04-1 — Feature workspaces instantiate browser adapters directly

**Severity:** Low (architecture/maintenance) · **Confidence:** High · **Class:** Maintainability opportunity / approved-boundary deviation; no runtime failure established.

The approved baseline calls for UI → use cases → domain/narrow ports → infrastructure adapters. Several large client workspaces import the IndexedDB implementation directly, then pass the repository to application functions. Examples at this revision:

- `src/features/extraction/ExtractionWorkspace.tsx:7-9` imports matching, NLP and Dexie implementations.
- `src/features/library/LibraryWorkspace.tsx:10` imports the Dexie repository.
- `src/features/exchange/StagingPromotionAndAiPanel.tsx:4` imports it in a UI panel.
- Similar direct construction exists in Turkish, enrichment, exchange, and writing-QA workspaces; the pattern is not isolated.

The `LibraryRepository` port itself is narrow and well-defined at `src/domain/repository.ts:37-50`. The current arrangement therefore retains a seam at the application API, but makes the feature layer choose the concrete browser adapter. This increases coupling in component tests and makes alternate storage/runtime construction harder; the review found no evidence this has caused incorrect persistence.

**Minimal correction:** As each affected workflow is next changed, move browser repository acquisition behind a feature/application composition boundary (or an injected client-side repository provider). Keep the domain port and current Dexie behavior; avoid a repository-wide rewrite.

**Discriminating test:** Render a representative workspace against an injected in-memory `LibraryRepository` with no IndexedDB global and exercise load plus one approved operation. Assert that application behavior is identical and the feature no longer requires `getBrowserLibraryRepository`. Repeat for one feature only before deciding whether a shared provider is worthwhile. Not run in this review.

### A04-2 — Core workspace and review components are unusually large change units

**Severity:** Low (maintainability) · **Confidence:** High · **Class:** Maintainability opportunity; no specific behavioral defect established.

At the pinned checkout, a few central client components combine substantial orchestration and presentation: `ExtractionWorkspace.tsx` is 2,638 lines, `AiReviewPanel.tsx` 3,991 lines, `StagingCollectionsWorkspace.tsx` 3,905 lines, and `StagingPromotionAndAiPanel.tsx` 2,356 lines. This is a reviewability and change-isolation signal, not a defect inferred from size alone. Neighboring modules show that some extraction has already happened (controllers, copy modules, panels and domain planners exist), so broad restructuring is not justified by this static observation.

**Minimal correction:** For future substantive changes, extract one cohesive stateful workflow or view at a time into already-established feature-local controllers/panels, retaining public behavior and current persistence boundaries. Do not split merely to meet a line-count target.

**Discriminating test:** Before and after a candidate extraction, run the smallest existing feature unit/E2E tests plus typecheck; add a focused test only where the extracted boundary introduces a behavior-bearing contract. Capture whether changed workflows can be tested without rendering unrelated panel sections. Not run in this review.

## Architecture observations

### Routes and composition

The nine user-facing page routes are thin Next App Router entry points: `/`, `/extraction`, `/library`, `/phrasebank`, `/exchange`, `/enrichment`, `/turkish`, `/writing-qa`, and `/settings`. With the exception of the home hub, each delegates directly to one feature workspace. This is a clean route-to-feature mapping and keeps route files from becoming the main product logic layer. API routes are a separate server-side area for provider/model operations.

The root layout composes locale, AI session, local model, document context, semantic index, review inbox and global search providers in one nested tree (`src/app/layout.tsx:17-37`, blob `8ff71753e4e252b066bb75fca0adca288bf396a4`). This gives cross-route state a clear owner and avoids duplicated provider setup. It also means every route mounts under all global providers; the source alone does not prove costly work occurs on every route. If initial-load or navigation performance becomes a reported issue, profile provider effects and chunk loading before moving providers to route groups.

### Domain, application, adapters, and orchestration

There is a recognizable domain/application/infrastructure split. `LibraryRepository` is a small domain port; `dexie-library.ts` is its browser adapter; application use cases receive the port; canonical changes route through the proposal/approval/apply path. The staging promotion module documents and implements a multi-step coordinator while delegating core policy to domain helpers, with bounded batches and explicit recovery state. The final correction report's risks are materially consistent with a two-database boundary: canonical and staging storage cannot share one native IDB transaction, so recovery is part of the design rather than a hidden atomicity guarantee.

Some feature components combine UI state, orchestration, and adapter selection (A04-1), while standalone controllers and domain planners supply seams elsewhere. No evidence here supports calling all orchestration “god object” behavior or alleging a broken domain boundary. A lightweight automated import-boundary rule could prevent new `features -> adapters` imports, but the existing code should be migrated incrementally and only if the team wants that rule enforced.

### Locale and accessibility

`UiLocaleProvider` persists only the allowlisted locale and updates `document.documentElement.lang` when state changes (`src/features/ui-locale/UiLocaleProvider.tsx:14-44`). The root HTML starts as `lang="en"` (`src/app/layout.tsx:20`). On a returning Turkish user, localStorage is read in an effect and then the document language changes in a second effect. That creates a short server/initial-render interval where Turkish UI content may be announced under English language metadata.

**A04-3 — Initial document language follows English until locale effects run.** Severity: Low · Confidence: Medium · Class: Plausible accessibility timing risk, not confirmed user impact. The source establishes the timing, not whether assistive technology observes it in practice. Minimal correction, if validated, is to derive an initial locale before the first meaningful client render where the hosting constraints allow it, or set the document language synchronously in the locale bootstrap path. Discriminating test: persist `tr`, load each shell entry route in a fresh browser context, and assert `document.documentElement.lang === 'tr'` before interacting and after hydration; then check a screen reader/browser accessibility tree. Not run here. This is not a claim that dynamic locale switching is absent; it is implemented.

The shell includes a skip-to-main link, semantic header/nav/main landmarks, active-route `aria-current`, labeled language controls and keyboard close behavior (`src/components/AppHeader.tsx:41-62, 89-140, 167-172`). Locale-focused unit/E2E files are present. Their presence is not a WCAG conformance result; this review did not run assistive technology, automated accessibility tooling, keyboard-only flows or visual contrast checks. Some user-facing copy is also selected inline in components rather than uniformly through the catalog; this is a consistency and translation-maintenance concern, not evidence that a specific locale is broken.

### Performance and resources

The codebase has explicit processing caps, cancellation paths, chunked extraction, a worker-backed NLP engine, bounded semantic-index behavior, paginated UI and performance qualification specs. These are positive resource controls. No profiler or performance test was run. The global provider tree and large feature bundles are candidates for measurement, not established performance faults. The approved design correctly separates bounded synthetic performance checks from G4-scale, real-data qualification and G5 scientific quality.

### CI, test architecture, dependencies, and operations

The repository has separate Vitest unit, Playwright browser/E2E, production-performance, typecheck/build and dependency-gate scripts. There are 207 files under `tests/` at this checkout, including route journeys, storage/migration/recovery cases, concurrency, privacy, localization, accessibility-oriented shell checks and explicit TF-HARDEN-01 correction coverage. Test inventory is broad, but count is not behavioral coverage. There is no configured coverage threshold/coverage script in `package.json` or `vitest.config.ts`; consequently untested branches and UI states are not summarized by a percentage. This review did not rerun the reported exact-head hosted qualification.

`package.json` pins direct dependencies and separates runtime from dev tooling. No dependency change is proposed. The native qualification workflow records gate, typecheck, unit, build, performance, browser, audit and lock/source checks. Operational instructions and the current handoff clearly separate publication, qualification, provider access, G4, G5, G6 and release decisions. No operations-document contradiction material to this architecture assessment was found.

## Coverage strengths and omissions

Strengths evidenced by the tree and reviewed source: nine route entrypoints have dedicated feature journeys; domain handlers and storage adapters have unit-level suites; browser tests cover indexed storage, reload/restore, migrations, retention and selected races; correction-specific tests exist for recently fixed defects; localization and shell tests exist; native CI is intended to run both unit and production browser checks.

Omissions or limits evidenced in this review: no coverage threshold is configured; no automated static rule guards `features -> adapters`; exact initial localized `lang` timing is not directly established by source-tree inventory as covered; no evidence of routine component-injected repository tests across the major workspaces; broad feature size makes exhaustive UI-state coverage difficult to infer; exact hosted CI is historical and was not rerun. These are testability/coverage gaps, not proof that behavior fails.

## Six-Cycle assessment

1. **Intent and scope:** Bounded to the pinned architecture and maintainability, not a design restart or code change.
2. **Architecture and semantics:** Recognized real route/feature mapping, domain port and canonical mutation/recovery contracts; identified direct adapter construction in the feature layer as the clearest boundary seam.
3. **Evidence and reuse:** Used approved baseline and correction records, checked current pinned source and test/config inventory; treated Trail and historical CodeScene/CI as navigation/context only.
4. **Failure and integrity:** Did not infer that large components or a provider tree cause runtime defects. Flagged only the testable initial `lang` timing possibility and kept storage recovery semantics explicit.
5. **Efficiency and delivery:** Prefer incremental extraction and dependency injection when touched; no broad refactor, framework, dependency, or gate change is recommended.
6. **Challenge and reconcile:** Findings distinguish demonstrated structure from untested impact; each actionable item includes a minimal correction and a test that would discriminate the concern. No independent runtime or tests were performed by this reviewer.

## Recommendation

**Architecture disposition: acceptable for continued scoped product work, with maintainability follow-ups.** The primary opportunity is to stop new feature-to-adapter coupling and gradually make infrastructure construction injectable. Break up large workspaces only along behavior-bearing seams. Validate the locale boot timing if accessibility qualification requires first-paint language correctness. No application implementation should be inferred from or authorized by this report.
