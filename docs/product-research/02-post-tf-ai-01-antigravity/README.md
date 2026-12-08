# TermForge — Independent Multi-Agent Product Research & Adversarial Review (Antigravity)

**Assignment ID:** `TF-RESEARCH-02`
**Repository:** `https://github.com/Centaurioun/Scientific-Lexicon-App`
**Pinned Baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Research Branch:** `research/tf-research-02-antigravity`
**Execution Date:** `2026-12-08`
**Status:** `COMPLETE` (static source inspection + multi-agent adversarial verification; runtime tests `NOT-RUN` due to `node_modules` absence in isolated research worktree)

---

## Executive Synthesis

This independent research package evaluates the entire TermForge application from first principles at the pinned baseline `a679e7d9d2fe3840757f53520d4765db0b36d85c`, using an 8-specialist research swarm (`discover-res`, `lexicon-res`, `staging-res`, `canonical-res`, `ai-res`, `nlp-res`, `ux-res`, `eng-qa-res`) plus 2 independent adversarial verifiers (`tech-verifier`, `sci-ux-verifier`) running on a separate model family (`Claude Sonnet 5.5 (Medium)`).

### Strongest Verified Findings
1. **Turkish Case-Folding & Scientific Symbol Safety (`TF2-AG-F-301`, `TF2-AG-F-601`):** `staging-reconciliation.ts` uses standard `.toLowerCase()` instead of Turkish-aware folding for `İ/I/ı/i` (confirmed), though blind Turkish folding risks conflating `IL`/`il` and `pH`/`PH` unless keyed by language.
2. **Dead `updatedAssertions` Write Path (New Lead from `tech-verifier`):** `dexie-library.ts` `apply()` does not persist `updatedAssertions` in the canonical transaction.
3. **Chunked Extraction & English-Only POS (`TF2-AG-F-101..104`):** `extraction-chunked.ts` algorithm-version fallback mismatch and `wink-eng-lite-web-model` running on Turkish/mixed scientific inputs.
4. **SUG-01 & SUG-02 Dispositions (`EXISTING`):** Both `StagingCollectionsWorkspace.tsx` (`SUG-01`) and `staging-collections-store.ts` (`SUG-02`) already exist in the pinned baseline; recreating them would be redundant.
5. **Adversarial Corrections Applied:** Independent verification falsified `TF2-AG-I-302` (Select All Filtered already exists), partly falsified `TF2-AG-F-702` (Phrasebank already has the guard), and downgraded `TF2-AG-F-401` and `TF2-AG-F-402` (existence-checked in-transaction and documented design boundary, respectively).

---

## Deliverable Index

| Report | Scope |
|---|---|
| [01-current-product-codebase-and-coverage.md](./01-current-product-codebase-and-coverage.md) | Complete first-party file inventory (`251` `src/` files, `205` `tests/` files), route/workspace map, test-oracle quality |
| [02-defects-root-causes-and-remediation.md](./02-defects-root-causes-and-remediation.md) | Consolidated Category A defects (`TF2-AG-F-*`), adversarial dispositions, root causes, and future regression tests |
| [03-ux-ui-and-user-journeys.md](./03-ux-ui-and-user-journeys.md) | End-to-end academic journeys, IA, accessibility, localization, and before/after conceptual wireframes |
| [04-architecture-performance-security-and-data-integrity.md](./04-architecture-performance-security-and-data-integrity.md) | Canonical v2 architecture, persistence, provenance, backup/recovery, security, and scaling |
| [05-scientific-language-nlp-and-ai-quality.md](./05-scientific-language-nlp-and-ai-quality.md) | Terminology science, EN/TR morphology, Writing QA, Phrasebank, and AI vs deterministic value |
| [06-existing-capability-improvements-and-consolidation.md](./06-existing-capability-improvements-and-consolidation.md) | Category B improvements (`TF2-AG-I-*`), preserve/simplify/merge/remove comparisons, `SUG-01` & `SUG-02` |
| [07-new-product-opportunities-and-alternatives.md](./07-new-product-opportunities-and-alternatives.md) | Category C opportunities (`TF2-AG-N-*`), rejected/deferred options (`TF2-AG-R-*`), and 3 strategic directions |
| [08-prioritized-roadmap-traceability-and-six-cycle-review.md](./08-prioritized-roadmap-traceability-and-six-cycle-review.md) | Master recommendation register, historical crosswalk, phased roadmaps, 6-cycle changes of mind, and limitations |

### Specialist & Verifier Annexes
- [annex-01-discover-extraction-curation.md](./annex-01-discover-extraction-curation.md)
- [annex-02-lexicon-review-inbox.md](./annex-02-lexicon-review-inbox.md)
- [annex-03-staging-import-promotion.md](./annex-03-staging-import-promotion.md)
- [annex-05-ai-providers-consent-semantic.md](./annex-05-ai-providers-consent-semantic.md)
- [annex-06-technical-verification.md](./annex-06-technical-verification.md)
- [annex-07-scientific-ux-verification.md](./annex-07-scientific-ux-verification.md)
