# Simple discovery implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** One admitted text journey from source to a reviewed list with exact AI scope.
**Architecture:** Keep existing run, dictionary, consent and transaction contracts. CandidateTable owns page identity, the workspace owns projection and the AI panel consumes explicit sets.
**Tech Stack:** Next.js, React, TypeScript, Vitest, Playwright.
**Spec:** [approved design](../specs/2026-12-27-simple-discovery-design.md)

## Global constraints
Synthetic data only. No change to real-data gates, remote consent, dependency lock or canonical writes. No merge. No other permanent mode.

- [x] Scope. Reproduce empty sets in tf-ai-01-g01 unit tests. In discover-ai-review/scope.ts remove widening fallbacks. Use rendered page keys in AiReviewPanel. Verify empty sets, page 2, rejected members and explicit all.
- [x] Eligibility. Test a projection over ReviewGroup and scientific quality in isolation. Partition by known, uncertain, excluded and new. Reuse bulk collision checks. Ensure recommendations use actionable IDs before limiting.
- [x] Interface. Exercise the audit text before/after in Chromium. In ExtractionWorkspace and styles prioritize the result list, collapse setup and expose evidence on demand. Keep advanced controls and existing review accessible.
- [x] Integration. Verify local review IDs, empty-filter retry, explicit all, manual approval and prior journeys. Run npm run typecheck, npm test, npm run build and native browser suite. Document any blocked checks and commit verified checkpoints.
- [ ] Expansion. Keep real file onboarding separate until G4 and parser admission. Preserve truthful messaging and existing import and recovery routes.

## Progress ledger, 2026-12-27

For the subsequent local-only implementation and verification on 2027-01-01, see the [candidate report](../../qualification/TERMFORGE-LOCAL-2027-01-01.md). File expansion remains deferred.

| Finding | Impact and remediation | Evidence and limits |
|---|---|---|
| High, confirmed scope defect | An empty filter could expand to all groups and page review used the first 20. Bind targets to actual page keys and prevent empty packets. | Chromium, synthetic symbols. All three rendered lists and local review surfaces matched the expected ordered 25, 25 and 3. Empty filter disabled review. |
| High, integrity risk | Saved and ambiguous groups could compete with new candidates. Use dictionary identity before recommendation limits. Prune rejected selections before preview. | Audit passage with one saved term produced 2 new, 1 saved and 10 excluded groups. Turkish rejection followed by select-all selected 2 of 3. No general scientific precision estimate. |
| Medium, usability | Replace narrow results column with collapsible context, search and explicit buckets. Localize status and counts. | At 1440 CSS pixels list width grew from 454 to 1140. Local production browser passed five focused tests. Timed user study and assistive technology review remain open. |

Check [PR 80](https://github.com/Centaurioun/Scientific-Lexicon-App/pull/80) for exact commit qualification. Next verify connected provider and save behavior with isolated fixtures. Real intake, PDF/DOCX, broader navigation and device qualification remain separate. No remote model or owner data used in this slice.

## Incremental PR 80 handoff

All checkpoints below are on ux/termforge-simple-discovery. The PR links the latest native run. Earlier pushes may have superseded workflow runs.

| Checkpoint | Reproduction and change | Local production evidence |
|---|---|---|
| 4191804 | Empty staging and retention forms competed with results. Show active batches and disclose optional storage. | Three synthetic terms approved once, reload, three known and zero new. |
| 4729b2f | High data loss risk. An invalid replacement erased the draft before validation. Commit replacement only after a current read succeeds. | Empty and malformed UTF-8 preserved text and selection. Valid Markdown replaced both. |
| 045272c | Make discovery primary on Home and expose dictionary coverage plus the gated import route before drafting. | Chromium navigation to Import with zero active forms. |
| 634823b | Turkish analysis could start before the initial database read and be invalidated. | Held IndexedDB success events reproduced premature enablement. Analysis now waits. |
| 975aca8 | Rejected items counted as selectable. Hidden selections could be included unintentionally. | Select-all count excludes rejected terms and removing filtered-out selections narrows preview. |
| 258648f, c4aa2d8 | Surface local rules first. Use one external consent path and clear consent on close. | 17 focused browser tests including isolated provider simulations. No live requests in the consent test. |
| Language filter | Changing UI language hid IL6+ for the English query il6. Match by document language, using both case mappings for mixed text. | Browser regression in simple-discovery.spec.ts. |

Resume from the PR head. Do not reuse synthetic fixtures as scientific evidence. Real data intake needs G4 qualification and PDF/DOCX need bounded parser admission. Verify local model assets and supported device runtimes, external provider behavior with an authorized account, and real bilingual retrieval quality separately. Repeat timed first-use and assistive technology checks before a usability or release claim. No schema, lockfile, deployment or real-data admission change.

### Follow-up on long result lists

- ab7d9a2 adds one-step undo for the last batch rejection. Earlier exclusions and manual selection remain independent.
- 3619dcd adds Shift-click ranges within the displayed page. Rejected groups are not selectable.
- b4f4ca3 adds a filter reset and keyboard access to inline term evidence.
- The bilingual evidence follow-up localizes occurrence state, association counts and candidate reasons while preserving original scientific forms. See the PR head for native verification. Focused regression cases live in tests/e2e/simple-discovery.spec.ts.

Remaining hands-on checks include keyboard and screen-reader use on large lists, real-paper intake after admission, local hardware and authorized provider verification.

### Review safety and selection follow-up

Staged edits now require confirmation before discard (e908b44). The Selected list joins pages without widening empty selections (59235d7). The bottom shortcut returns focus to results, and clearing the selection resets Shift-click (3ac77ad). The mobile bar measured 129.8 CSS pixels at 390 px before adjustment and now passes the 115 px upper bound in English and Turkish. These are synthetic Chromium checks. See PR 80 for the latest native workflow.

### Discover and Lexicon integration checkpoint

| Area and classification | Change and regression evidence |
|---|---|
| Input and interruption, confirmed defects | 0a77150 and fe719eb unify TXT/MD drop and selection, preserve the draft on invalid input, discard late reads and report completed blocks. Browser tests cancel a delayed file and interrupt a multi-block run before retry. |
| Candidate uncertainty, scientific integrity risk | cfd68e3 moves two uncertain fragments in the bilingual example out of the six recommendations. Four remain new and two stay available for review. No recall or precision claim. |
| Consent scope, high data integrity risk | 29d9529 closes the empty Lexicon filter fallback on both entry paths. Before the fix both defaulted to explicit-all. After the fix zero matches disable consent and local review. Switching to all and back clears consent. ce782f1 checks the actual Discover preview JSON candidate surfaces against the visible shortlist. Context may still contain known words. No live request was made. |
| Commit timing, high reliability risk | d114948 and 1ad8e31 warn during a write, wait for a committed revision before testing reload and open the approval dialog on the summary with exact term rows. Reload before completion had produced revision zero. A browser warning cannot guarantee writes after forced termination. |
| Register usability, evidence-supported improvement | ce782f1 clears search, role and language while preserving lookup mode. The register now uses the available width until a concept is opened or edited. The empty state links to Discover and controlled test import. Decision Memory remains accessible and opt-in. |

#### W1-N1 reproduction and correction

The original test passed twelve consecutive local production runs, then the same assertion failed with three cards and an empty input. An instrumented run reproduced one failure in 24 attempts. Its focus and mutation log showed search focus at 739.3 ms while approval was still open, a disabled input at 742.6 ms during refresh, beforeinput at 745.6 ms and focus loss without an input event. This explains the reproduced failure. The historical workflow trace was unavailable for attribution.

Block lookup while approval or apply is pending, continuing through snapshot loading. The regression asserts disabled controls during preview, exact PD input after save, revision four, two concept cards and two expression rows with unchanged timeouts. Reproduce with Playwright on library-ui.spec.ts using -g "duplicate PD" --repeat-each=24 --workers=3. The corrected production build passed all 24 repeats with tracing enabled and 13 related browser checks. See PR 80 for native candidate results.

#### Remaining qualification

Use the PR head and its linked native workflow as the integration record. Keep G1 parsing, G4 personal data, G5 scientific evaluation and G6 release approval separate. Next run a timed first-use task and keyboard and screen-reader checks on physical devices, verify model assets and offline inference, and use authorized provider fixtures only with explicit consent. No new package, model fallback, canonical schema change, deployment or merge.

Native run [52083699205](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/52083699205) on 056af01 passed 767 unit tests, both production probes and 159 of 160 Chromium tests. B07 expected a new card after saving all four scientific terms. Local reproduction showed zero new, four saved, three uncertain and five excluded. The revised test asserts zero new cards on that original fixture, then adds SYM7+ and requires that sole new row alongside four saved groups before the existing bilingual visual checks. Focused production Chromium passed. Final run and disposition are recorded on PR 80.

#### Integrated baseline and keyboard follow-up

[Native run 52085473066](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/52085473066) succeeded on b4ecfa4. This closes the integration checkbox for that baseline. File expansion remains gated.

Explicit page changes in both list modes now focus the top range. Tab continues to the first available navigation control. Filter and selection updates do not request focus. The bilingual 53-term regression covers bottom navigation and the last page. The 5,000-occurrence check covers raw view. Local Chromium was unavailable in this workspace. Use the new commit's push run for browser results. Physical screen reader and timed user evaluation remain open.

[Run 52128198249](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/52128198249) passed 161 Chromium tests and both production probes. One of 767 unit cases failed because the synthetic CAS race required A to win. A received stale revision 1 instead. Preserve free contention and exercise each ordering explicitly. Require one applied result, one stale result and identical snapshots with the winning concept and expression at revision 1. Ten local repeats passed all three schedules and the full suite passed 769 cases. Restore the baseline Next-generated declarations after local production build. No change to storage or G4 admission.
