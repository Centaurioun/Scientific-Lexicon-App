# TF-CH-01 — CodeScene milestone and bounded refactoring candidate
Status IMPLEMENTED_UNVERIFIED. Baseline `3bb20857ae778f9e62c703eb920d756a62bf6dfe` (PR #3 merged, exact candidate tree 60190985e1ba29a6afb785bfb43daa72a95c1eac, native main run 47424086735 success). Owner requests analyze CodeScene and try direct ChatGPT-first improvement, not endless score-chasing. Existing main backup preserved. New candidate refactor/tf-ch-01-workspace-panels, no main merge.
## Evidence
Read 20 open CodeScene tabs directly (dashboard, hotspot, two maps, 16 file X-rays) for analysis job 8745811, timestamp Dec 5 2026 00:04 GMT+3. [Dashboard](https://codescene.io/projects/88667/jobs/8745811/results) · [Hotspots](https://codescene.io/projects/88667/jobs/8745811/results/code/biomarkers) · [System map](https://codescene.io/projects/88667/jobs/8745811/results/code/technical-debt/system-map). New 351 files, 120438 LoC, system health 6.72 (dashboard rounded 6.7), hotspot 5.6, 4 prioritized targets, 45 impacted, red 13.4/yellow 66.5/green 20.1, hotspot effort 17.2%. Historical 3 Dec comparison 268 files, 76592 LoC, 7.11/5.5, 16 targets/40 impacted; different scope so causal comparison not valid. Exact CodeScene commit and analysis-scope page not opened, no claim scan restricted to exact main. No actual coverage percentage available in opened tabs, no mutation result. No architecture components configured. Four low-health hotspots plausibly correspond to targets, map text does not expose the selected names; avoid asserting exact map target identity.
| File | health | X-ray key finding | disposition |
|---|---:|---|---|
| PhrasebankWorkspace | 3.67 | 1975 LoC; monolithic function complexity 159, size, bumpy road | first bounded presentation split |
| WritingQaWorkspace | 4.31 | 1493 LoC; complexity 131 | findings rendering split |
| LibraryWorkspace | 4.65 | 1140 LoC; complexity 150 | UXP-03 co-refactor, keep CAS/guard |
| ExtractionWorkspace | 4.69 | 2620 LoC; analyze 17, approval 26, duplicated staging handlers | UXP-04 co-refactor; preserve session/approval |
| application/extraction.ts | 5.84 | analyzeText complexity 33, S1 generate 26 | defer until scientific characterization and profiling |
| DiscoverInspector | 5.90 | 860-line function complexity 102 | UXP-04 |
| CandidateTable | 7.12 | top-level 31, renderOccurrenceRow 30 | UXP-04 |
| AiReviewPanel | 7.55 | local context preparation 30 | UXP-04, consent and freshness |
| AppHeader | 8.12 | 128-line function complexity 28 | leave qualified shell |
| ExportWorkspace | 8.29 | 354-line function complexity 23 | UXP-06 |
| SourceContext | 8.44 | complexity 38 | UXP-04 |
| r8-integrated-journey.spec.ts | 8.56 | long journey, complexity 12 | keep end-to-end behavior |
| export-recovery-ui.spec.ts | 9.11 | long journey, complexity 9 | keep |
| domain/extraction.ts | 9.24 | boundary complexity 9 | preserve scientific identity |
| extraction-review.spec.ts | 10 | no structural recommendation | keep |
| layout.tsx | 10 | root complexity 1 | keep |
## Six-Cycle Iterative Refinement
1. Intent: deliver usable product efficiently, improve actual maintainability without chasing changing scores; native green baseline required.
2. Alternatives: whole-repo rewrite rejected (high regressions/quota/rework), pure defer all rejected (Owner requested try now), bounded presentation extraction selected plus defer co-refactor where next redesign touches code.
3. Evidence: read exact current source for seven hotspot files; X-ray scores above. Phrasebank already has secondary tab panels and controller. Writing QA already has result tab panels and controller; findings is self-contained view. Read existing s5/s6/fc08b/persistence E2E. No runtime bottleneck inferred from static complexity.
4. Adversarial: no controller/DB/approval semantics moved, no local state reset, no scientific meaning changes, preserve all data-testid inventory, role/labels and same DOM via fragments, consent and deletion confirm remain. Parent callbacks close over same controller, new panels have typed read-only inputs. Keep native existing tests; extend s6 to verify protected/homonym display and selected context across grouped/table.
5. Feasibility: Web direct GitHub edit works; local locked runtime unavailable, candidate native run needed. No deps/schema/lock/CI/gate changes. Use one verification batch, no separate new RED solely for behavior-preserving move; existing tests are characterization. CodeScene must rescan actual comparable source after merge, score gains not guaranteed. No independent reviewer/subagents or Product Design workflow claimed.
6. Reconcile: implement only initial panel split, prioritize future co-refactor in UXP-03/04/05, UXP-02 next after qualification. Later feature freeze coverage audit (line/branch/function/statement), targeted mutation testing on critical conditions, performance and G5 holdout; don't add tests by quota. Avoid changing CodeScene scope or excluding tests to inflate score.
## Implementation details
- src/features/phrasebank/PhrasebankWorkspace.tsx: 2085 → 1854 physical lines
- src/features/writing-qa/WritingQaWorkspace.tsx: 1571 → 1284 physical lines
- tests/e2e/s6-writing-qa.spec.ts: 158 → 168 physical lines
- src/features/phrasebank/PhrasebankWorkspacePanels.tsx: 0 → 329 physical lines
- src/features/writing-qa/WritingQaFindingsPanel.tsx: 0 → 335 physical lines
Mechanical extraction from exact source: Phrasebank persistence and session warning, metrics/budget, reviewed proposal preview, read-only canonical lookup moved to typed presentational panels. Writing QA findings panel moved with filters, grouping/table, paging and selection callbacks. Controller state/effects, derived query, canonical source and original limits remain parent-owned. All original testid occurrences preserved by programmatic multiset check (before vs parent+child). New test assertions add no test case count and no existing assertion removed. No expected runtime speedup asserted. Some complexity moves into separate cohesive panel; improvement not measured. Further split grouped/table and complex authoring form only if warranted by actual subsequent scan/UXP-05.
## Verification and next
Exact native workflow on candidate branch, target 425 units / 58 E2E / 2 perf / 4 gate or actual nonregression; inspect all steps and exact commit. If fail, debug and correct, no weakening. Merge via PR only after native green; compare main postmerge tree and CI, then run CodeScene with same scope and confirm commit. No requirement to reach arbitrary health number. If benefits weak, retain only justified separation or revert; resume UXP-02, not repeated all-file refactors. Prior GitHub backup branch preserves pre-UXP baseline; current main itself remains unchanged. This is code backup, not browser data backup.
