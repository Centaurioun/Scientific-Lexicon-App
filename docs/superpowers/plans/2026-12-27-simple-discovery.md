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
- [ ] Integration. Verify local review IDs, empty-filter retry, explicit all, manual approval and prior journeys. Run npm run typecheck, npm test, npm run build and native browser suite. Document any blocked checks and commit verified checkpoints.
- [ ] Expansion. Keep real file onboarding separate until G4 and parser admission. Preserve truthful messaging and existing import and recovery routes.

## Progress ledger, 2026-12-27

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
