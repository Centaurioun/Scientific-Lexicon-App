# Defects, Root Causes, and Remediation (Post-Verification Consolidated)

**Owner:** Specialist 8 (`eng-qa-res`) — Cycle 5/6 Consolidation  
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity`  
**Pinned Commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Verification Sources Applied:** `annex-06-technical-verification.md` (#21), `annex-07-scientific-ux-verification.md` (#20)

---

## 1. Consolidated Defect Register (`TF2-AG-F-*`)

| ID | Source Report | Summary | Adversarial Disposition | Severity / Priority |
| --- | --- | --- | --- | --- |
| `TF2-AG-F-101` | `annex-01` | Chunked extraction fallback `algorithmVersion` differs | **CONFIRMED (literal) / DOWNGRADED** — practically unreachable | Low |
| `TF2-AG-F-102` | `annex-01` | English-only `wink-eng-lite-web-model` on TR/mixed text | **NEEDS-EVIDENCE** — unverified hypothesis at runtime | Medium (open) |
| `TF2-AG-F-103` | `annex-01` | Sentence-splitting heuristic gaps (`e.g.`, `i.e.`) | **NEEDS-EVIDENCE** — tokenizer behavior unproven | Low (open) |
| `TF2-AG-F-104` | `annex-01` | Runtime test & UI execution not performed | **CONFIRMED** — coverage/execution statement, not a code defect | Info |
| `TF2-AG-F-201` | `annex-02` | Stale `hydratedGeneration` closure in `ReviewInboxProvider.persistIfOptedIn` on `EPOCH_CONFLICT` | **CONFIRMED / DOWNGRADED** — Low impact | Low |
| `TF2-AG-F-202` | `annex-02` | `EnrichmentWorkspace` disconnected from `ReviewInboxProvider` | **NEEDS-EVIDENCE** | Medium (open) |
| `TF2-AG-F-301` | `annex-03` | Turkish `İ`/`I`/`ı`/`i` case-folding mismatch in `staging-reconciliation.ts` | **CONFIRMED mechanism / DOWNGRADED** (advisory-only); **remedy UNSAFE as written** | Medium (caveated) |
| `TF2-AG-F-401` | `04` | Unchecked `.put()` on knowledge tables inside `dexie-library.ts` `apply()` | **DOWNGRADED** — not a reachable defect (rows existence-checked in-transaction + CAS); hardening only | Low / Hardening |
| `TF2-AG-F-402` | `04` | No cross-tab `BroadcastChannel` commit notification | **DOWNGRADED** — documented design boundary (`concurrency-controller.ts:138`) | Low / Improvement |
| `TF2-AG-F-601` | `05` | `DEFAULT_LIMITATIONS` in `writing-qa-engine.ts:55` claims Turkish morphology is deferred despite `enableTurkishMorphologyAdvisories` (`L43`) | **CONFIRMED** — minor documentation/copy drift | Low |
| `TF2-AG-F-701` | `03` | Missing skip-to-content link in `src/components/AppHeader.tsx` | **CONFIRMED** — keyboard accessibility gap | Medium |
| `TF2-AG-F-702` | `03` | Incomplete `hasUnsavedChanges` navigation guard across workspaces | **PARTLY FALSIFIED** — `PhrasebankWorkspace.tsx:246` *does* register `hasUnsavedChanges`; remaining gap is `ExportWorkspace.tsx`, `EnrichmentWorkspace.tsx`, `TurkishWorkspace.tsx` | Medium |
| `TF2-AG-F-801` | `01` | `src/domain/` outward imports into `@/application/` and `@/adapters/` | **CONFIRMED (count imprecise)** — 2 runtime `domain -> application` imports (`staging-collections.ts:26`, `duplicate-policy.ts:4`) + 2 `import type` (`review-exchange.ts:14`, `review-comparison.ts:1`) | Medium |
| `TF2-AG-F-802` | `01` | `src/application/curation-cart.ts:42` imports `RetainedRunMeta` from `@/features/extraction/concurrency-controller` | **CONFIRMED** (type-only upward dependency) | Low |
| `TF2-AG-F-803` | `01` | `vitest.config.ts` uses `environment: 'node'` while `tests/browser/` holds 8 DOM/browser harnesses | **DOWNGRADED** — config fact true; "defect" framing is an architectural choice | Info / Improvement |

---

## 2. New High-Priority Lead from Technical Verification (`annex-06`)

- **Unwritten `updatedAssertions` in `dexie-library.ts` (`NEEDS-EVIDENCE` — Highest-Priority Open Check):**
  - *Evidence:* `TransitionOutcome` defines `updatedAssertions`, but `dexie-library.ts` only writes `createdAssertions` (`:619`) and has no `updatedAssertions` write path.
  - *Risk:* Either no handler in `changes-lifecycle-handlers.ts` populates `updatedAssertions` (dead field) or an assertion update path silently drops writes.
  - *Remediation:* Inspect `changes-lifecycle-handlers.ts` to verify whether `updatedAssertions` is populated; if populated, implement the transactional write in `dexie-library.ts` with atomic rollback tests; if unused, remove the dead field from `TransitionOutcome`.

---

## 3. Root Causes & Safe Remediation Plans

### 3.1 `TF2-AG-F-301` — Turkish Case-Folding in Staging Reconciliation (With Remedy Caveat)
- **Root Cause:** `staging-reconciliation.ts` uses standard JS/ASCII case-folding instead of Turkish-aware folding for `İ`/`I`/`ı`/`i`.
- **Remedy Caveat (`annex-06`):** Do **not** blindly apply global Turkish case-folding to all advisory keys—`tr`-folding conflates distinct scientific symbols (`IL`/`il`, `pH`/`PH`), and the advisory key currently lacks a language parameter.
- **Safe Remediation:** Reuse the existing Turkish-aware folding in `duplicate-policy.ts` **only** when the entry/source language is explicitly Turkish (`tr`), preserving case-sensitive/ASCII-safe matching for scientific symbols and English/mixed terms.

### 3.2 `TF2-AG-F-701` & `TF2-AG-F-702` — Accessibility & Unsaved-Work Guards
- **Root Cause:** `AppHeader.tsx` omits a skip-to-main-content link; `ExportWorkspace.tsx`, `EnrichmentWorkspace.tsx`, and `TurkishWorkspace.tsx` omit `hasUnsavedChanges` registration (note: `PhrasebankWorkspace.tsx:246` already has it).
- **Safe Remediation:** Add a visually-hidden-until-focused skip link in `AppHeader.tsx` targeting `<main id="main-content">`. Register `hasUnsavedChanges` in `ExportWorkspace.tsx`, `EnrichmentWorkspace.tsx`, and `TurkishWorkspace.tsx` where dirty state exists.

### 3.3 `TF2-AG-F-801` & `TF2-AG-F-802` — Layer Boundary Inversions
- **Root Cause:** `src/domain/` has 2 runtime imports (`staging-collections.ts:26`, `duplicate-policy.ts:4`) and 2 type-only imports (`review-exchange.ts:14`, `review-comparison.ts:1`) pointing outward; `src/application/curation-cart.ts:42` has a type-only import from `@/features/`.
- **Safe Remediation:** Move shared pure types (`RetainedRunMeta`, `ValidatedEnrichmentSelection`, `SourceEvidenceCandidate` interface) and pure classification helpers (`classifyReviewGroupSurface`) into `src/domain/` or `src/application/ports/`, and add a static import-direction check to `scripts/`.

### 3.4 `TF2-AG-F-401` & `TF2-AG-F-402` — Downgraded Persistence Hardening
- **Root Cause:** `dexie-library.ts:670-673` uses `.put()` for knowledge tables (safe in-transaction due to snapshot read + `meta.libraryRevision` CAS), and `notifyRevisionCommitted` (`:363-367`) is in-instance only (documented in `concurrency-controller.ts:138`).
- **Safe Remediation:** If hardening `.put()` with `.modify()`, use `modify(fn)` replacing all fields (never `modify(obj)`, which leaves stale optional fields when keys are omitted). Treat `BroadcastChannel` cross-tab notification as an optional future enhancement.

### 3.5 `TF2-AG-F-601` & `TF2-AG-F-201` — Low-Severity Copy & Closure Fixes
- **Safe Remediation:**
  - `TF2-AG-F-601`: Gate the `DEFAULT_LIMITATIONS` Turkish-morphology string in `writing-qa-engine.ts:55` on `!enableTurkishMorphologyAdvisories`.
  - `TF2-AG-F-201`: Read `hydratedGeneration` from a ref or state updater inside `ReviewInboxProvider.persistIfOptedIn` on `EPOCH_CONFLICT`.

---

## 4. Missing Negative Tests & Verification Gaps (`annex-06`)

1. `updatedAssertions` write-path verification in `changes-lifecycle-handlers.ts` and `dexie-library.ts`.
2. Atomic rollback proof: mid-batch failure at op $K$ of $\le 250$ leaves tables, `batches`, and `meta.libraryRevision` untouched.
3. `.modify()` partial-field semantics (clearing optional fields such as `supersededById` on evidence/provenance).
4. Runtime execution of `npm run typecheck`, `npm test`, and `npm run test:e2e` in an environment with `node_modules` installed (resolving `TF2-AG-F-102`, `TF2-AG-F-103`, `TF2-AG-F-104`, `TF2-AG-F-202`).
