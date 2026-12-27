# Simple discovery implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** One admitted text journey from source to a reviewed list with exact AI scope.
**Architecture:** Keep existing run, dictionary, consent and transaction contracts. CandidateTable owns page identity, the workspace owns projection and the AI panel consumes explicit sets.
**Tech Stack:** Next.js, React, TypeScript, Vitest, Playwright.
**Spec:** [approved design](../specs/2026-12-27-simple-discovery-design.md)

## Global constraints
Synthetic data only. No change to real-data gates, remote consent, dependency lock or canonical writes. No merge. No other permanent mode.

- [ ] Scope. Reproduce empty sets in tf-ai-01-g01 unit tests. In discover-ai-review/scope.ts remove widening fallbacks. Use rendered page keys in AiReviewPanel. Verify empty sets, page 2, rejected members and explicit all.
- [ ] Eligibility. Test a projection over ReviewGroup and scientific quality in isolation. Partition by known, uncertain, excluded and new. Reuse bulk collision checks. Ensure recommendations use actionable IDs before limiting.
- [ ] Interface. Exercise the audit text before/after in Chromium. In ExtractionWorkspace and styles prioritize the result list, collapse setup and expose evidence on demand. Keep advanced controls and existing review accessible.
- [ ] Integration. Verify local review IDs, empty-filter retry, explicit all, manual approval and prior journeys. Run npm run typecheck, npm test, npm run build and native browser suite. Document any blocked checks and commit verified checkpoints.
- [ ] Expansion. Keep real file onboarding separate until G4 and parser admission. Preserve truthful messaging and existing import and recovery routes.
