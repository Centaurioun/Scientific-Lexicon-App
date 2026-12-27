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
