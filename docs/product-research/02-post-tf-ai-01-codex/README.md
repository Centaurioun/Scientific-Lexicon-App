# TermForge — Independent Codex research synthesis

**Status: COMPLETE static research; no product implementation.**
**Baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Research branch:** `research/tf-research-02-codex`
**Date:** 2026-12-08

## Executive synthesis

TermForge is already a broad local-first scientific language workbench. Its route shell, canonical terminology gateway, staging collections, shared AI review, phrasebank, manuscript QA and Turkish analysis are substantial existing capabilities. The investigation found no basis to recreate staging components or replace the product architecture wholesale. Its strongest design asset is separation of canonical, staged, editorial and advisory authority, paired with explicit human approval.

Three source-confirmed issues merit focused follow-up: changed-plan promotion receipt recovery may attribute a prior audit to a different staged value; inactive expressions may incorrectly satisfy active-concept language coverage; and Phrasebank folded search uses default Unicode lowercasing despite Turkish-language use. A separate Unicode canonical-equivalence edge has narrower, caller-dependent impact. All are static source findings, not reproduced runtime incidents. The research did not run tests, use provider accounts, or inspect real user data.

The best next research decision is to confirm the exact recovery invariant in the promotion flow, then define and test enrichment lifecycle and Phrasebank casing semantics. Only after those are clear should the Owner consider a modest evidence/decision continuity surface or broader task-oriented convergence. No implementation or release authorization is implied.

## Principal findings and opportunities

- **Integrity:** [A04-F-001](02-defects-root-causes-and-remediation.md) traces a reachable cross-store recovery sequence where the planned value changes but stable operation IDs can still match the existing audit. Require batch/generation/content identity to agree before recovery.
- **Enrichment coverage:** [A02-F-001](02-defects-root-causes-and-remediation.md) notes that inactive expressions can count toward active concept language coverage and suppress a needed task.
- **Turkish retrieval:** [A06-F-002](05-scientific-language-nlp-and-ai-quality.md) finds default `.toLowerCase()` in Phrasebank folded search; the same search helper is used by export. Specify expected Turkish matching and UI/export parity.
- **Unicode equivalence:** [A06-F-001](05-scientific-language-nlp-and-ai-quality.md) narrows a key mismatch for precomposed `İ` versus decomposed `I + U+0307` to callers that do not normalize first. Source spans were not shown corrupted.
- **Continuity:** A possible source-to-decision-to-provenance view could help researchers resume complex curation, but it overlaps existing Inbox, Decision Memory and provenance. Validate retention, deletion, and actual user need before adding it.
- **Existing feature protection:** Both supplied staging suggestions already exist. Staging import, five-layer inspection and exact selected-field promotion are present; same-plan recovery and selected-field tests already cover important paths. Avoid duplicate components and databases.

## Report index

1. [Current product, codebase and coverage](01-current-product-codebase-and-coverage.md)
2. [Defects, root causes and remediation proposals](02-defects-root-causes-and-remediation.md)
3. [UX, UI and user journeys](03-ux-ui-and-user-journeys.md)
4. [Architecture, performance, security and data integrity](04-architecture-performance-security-and-data-integrity.md)
5. [Scientific language, NLP and AI quality](05-scientific-language-nlp-and-ai-quality.md)
6. [Existing capability improvements and consolidation](06-existing-capability-improvements-and-consolidation.md)
7. [New product opportunities and alternatives](07-new-product-opportunities-and-alternatives.md)
8. [Prioritized roadmap, traceability and six-cycle review](08-prioritized-roadmap-traceability-and-six-cycle-review.md)

Detailed lane evidence, inspected paths, tests, omissions and critical corrections are in [specialist annexes](agent-reports/). The pinned 720-path inventory is [here](agent-reports/00-pinned-file-inventory.md).

## Boundaries and limitations

The repository was inspected in an isolated checkout at the exact pinned commit; the active `Scientific-Lexicon-Lab` checkout had unrelated pre-existing dirty/untracked files and was not modified. The target application tree was clean before reports were written. Eight specialist lanes and five independent reviewer lanes were used. The complete path inventory does not mean every source file or test was read line by line; per-lane coverage is explicit.

No tests, build, typecheck, benchmark, browser session, accessibility audit, live provider call, external corpus, private library, manuscript or credential was used. Source presence and authored tests do not establish current live behavior, scientific validation, provider entitlement, production security, WCAG conformance or performance. Every proposed acceptance test is future work. Six substantive research cycles and the historical/Owner requirement crosswalk are documented in report 08.

The reports are decision support, not implementation instructions. Separate Owner approval and scientific/privacy qualification would be required for any future code, data migration, external provider, corpus or release work.
