# TermForge local verification, 2027-01-01

The owner chose a local branch only. The base is `d17d0f95b967922d16ca72f1acaa48c5eb29c988` from the existing Discover draft. No push, hosted run, merge or deployment was requested for this candidate. The [approved Discover design](../superpowers/specs/2026-12-27-simple-discovery-design.md) and [implementation plan](../superpowers/plans/2026-12-27-simple-discovery.md) define the work.

## Try the local build

Start [TermForge.command](../../scripts/TermForge.command) on macOS after building. Open [Discover](http://127.0.0.1:3379/extraction). The launcher uses the existing build on loopback only. It installs nothing. Browser data belongs to the profile and origin, including the port. Use synthetic data only.

Paste `TNF-α. CD4+. IL-6.` and analyze locally. Select CD4+ and preview. Only CD4+ should appear in the dialog. Approve once and open the Lexicon. In two fresh Chromium contexts the Turkish 390-pixel and English 1366-pixel layouts each produced three groups, one approved term and revision 1 after navigation. Automated keyboard activation produced no page errors, external requests or POSTs. This check does not measure human task time.

## Changes and evidence

| Area | Observed behavior and coverage |
| --- | --- |
| Discover | Analysis moves focus to mounted results. Narrow screens keep terms, evidence and controls accessible. Escape preserves selected groups across pages. Saving 250 of 251 terms offers the final term separately. Cancelling returns focus to preview and leaves one selection. Approving the remainder produces revision 2. See [Discover](../../tests/e2e/simple-discovery.spec.ts) and [reflow](../../tests/e2e/discover-reflow.spec.ts). |
| Review integrity | The successful preview owns its batch identifiers and continuation. Only committed source groups leave the selection. A different generation or revision on reload stops advancement even before a second tab notifies the first. [Concurrency checks](../../tests/unit/ui-concurrency.test.ts) cover both cases. Independent review prompted these corrections and an additional focus assertion. |
| Matching and writing | An opted-in English inflection stays linked after a save. A new exact match takes precedence. Inactive or obsolete resolutions no longer label the new result. Single and bilingual QA reuse per-scan assertion indexes with the same protection rule. A synthetic 5,000-expression comparison produced identical output in the isolated before/after check. |
| Repeated reads | The semantic index now subscribes on initialization. With the Discover script delayed 550 ms, one synthetic 250-term save went from 2,654 database opens, 5,306 transactions and 39,802 bulk reads to 8, 17 and 139 in the instrumented local runs. Counts are workload observations. The saved-review inbox loads once for an unchanged snapshot in the integrated [G03 check](../../tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts). |
| Optional AI | Closing the drawer or revoking consent stops subsequent packets. An uncertain result requires fresh retry approval. Acknowledgment for one attempt cannot authorize another. [Writing QA](../../tests/e2e/w3-e1-writing-advisory.spec.ts) verifies the 1,200-character excerpt, selected terminology, revoked consent on changes and read-only result with intercepted requests. No live provider was used. |
| Recovery | A combined file that would exceed inspection or extraction limits is blocked before download with instructions for separate backups. Sample and imported Phrasebank sessions detach from saved workspaces. File and session changes clear obsolete permissions. The [persistent profile test](../../tests/qualification/persistent-profile-recovery.spec.ts) checks exact validated backups across Chromium restarts and a restore in a clean profile with a new generation, revision 3 and the original digest in its recovery event. |

## Local verification

The tested Git subtrees are `fc5b6162ec0cc9bebdb0aa1a99266320f6b2661a` for src, `d4efaa48c947b6f52eae8b4aa9e41dcb4b2728c4` for tests and `679fd105b34401c6c7a33b63af157940739b19e1` for scripts. Inspect them with `git ls-tree HEAD -- src tests scripts` on the local branch.

| Check | Local result |
| --- | --- |
| Dependency installation and checks | Offline installation from the pinned lock with lifecycle scripts disabled. Four dependency checks passed. The npm audit reported zero findings. The lock SHA-256 remained `9b0a6e48f5447d363465f85dcd547da8c6bbfec05e9a75d3866d654ecb4d881a`. |
| Node 24.22.1 | TypeScript passed. Vitest passed 792 tests in 141 files with two workers. |
| Next.js 16.4.6 | Production build passed. Turbopack warns about broad file tracing at the dynamic open in `src/server/local-model/local-model-filesystem.ts`. No change to that filesystem boundary. |
| Playwright 1.65.1, pinned Chromium 159 | All 3 production probes passed, including paginated 5,000 and 10,000 occurrences. All 174 browser cases passed against the production build with three workers. No skipped, flaky or unexpected cases. The temporary configurations used loopback ports 3200 and 3100 and separate output directories. |
| Development browser suite | After four timeouts in an early, interrupted development run, the final run precompiled all eight workspace routes on loopback and used two workers. Playwright reported 174 passed with zero skipped, flaky or unexpected cases in both the list and JSON reports. The temporary zsh wrapper exited with an error after report generation because it assigned to the reserved variable `status`. A separate check validated every recorded result. |

The first production browser pass finished 173 of 174 successfully. A fast worker completed before the cancellation click. The regression now withholds the first reply, requires termination of the real worker and checks a subsequent analysis. Both that scenario and the two-batch keyboard check passed four consecutive repeats before the complete rerun. No timeout was extended.

## Local model and remaining boundaries

The system used the existing pinned Q4 assets on an Apple M5 Pro. All nine files verified before and after the probes. Chrome 158 with the local development model launcher produced two 768-dimensional vectors with norms 1.000 and 1.000. The diagnostic reported 46 ms of inference and 8.998 s including loading. Unloading succeeded. Two later display-only edits localized the failure guidance. The WebGPU measurement precedes those edits.

Chromium 159 Headless Shell had no usable WebGPU adapter. WebAssembly session initialization failed with ONNX Runtime error 9 for `GatherBlockQuantized(1)`. The updated guidance appeared on the final source. Discover then found the synthetic TNF-α group without reloading, another model request or a library write. The model probes blocked two unrelated local provider status endpoints, producing expected console errors. No external model requests occurred. The standard preview launcher does not enable the development model bridge.

Real file intake, PDF/DOCX support, live provider acceptance, browser storage under disk pressure, physical screen-reader testing, scientific accuracy and release approval remain outside this evidence. No G1 expansion, G4 real-data admission, G5 quality certification or G6 release decision was made. The Trail CLI was unavailable in this checkout.
