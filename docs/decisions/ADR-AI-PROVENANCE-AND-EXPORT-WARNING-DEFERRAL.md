# ADR: Keep Null-Source Canonical Commits and Current Session Evidence Export Warning

- **Status:** PROPOSED / PENDING OWNER ACKNOWLEDGMENT (Zero-Code-Churn Deferral)
- **Date:** `2026-12-24`
- **Baseline Commit:** `58a57195977c989a78fe4e169513c4ac6ae88771` (`main`)
- **Scope:** Canonical v2 provenance (`src/domain/schema.ts`), Shared AI Terminology Review (`src/application/shared-terminology-review/canonical-planning.ts`), Staging Promotion (`src/application/staging-promotion/row-selection.ts`), and Enrichment Session Evidence Export (`src/application/enrichment-planner.ts`, `src/features/enrichment/enrichment-controller.ts`)
- **Governance Gates:** `G1`/`G4`/`G5`/`G6` unchanged. Zero modifications to `src/`, `tests/`, `package.json`, `package-lock.json`, or `.github/workflows/`.

---

## 1. Context

An audit of canonical provenance persistence and session evidence exports at `58a57195977c989a78fe4e169513c4ac6ae88771` identified three auditability gaps and one disclosure contradiction:

1. **Shared AI Terminology Review writes `source: null` without `externalRef`:**
   - All three canonical commit paths in `src/application/shared-terminology-review/canonical-planning.ts` (`addExpression` on an existing concept at `L292-L301`, `createConcept` primary expression at `L660-L666`, and secondary `addExpression` at `L729-L735`) call `createProvenanceRecord` with `source: null` and omit `externalRef`.
   - Although `SharedReviewTargetEvaluation` carries `providerId`, `modelId`, `objective`, and `fieldProposals` (`src/domain/shared-terminology-review.ts:L191-L216`), canonical records persist only `kind: 'manual'` or `'reviewed-candidate'` with no durable AI attribution.
2. **Staging Promotion drops per-field AI attribution:**
   - In `src/application/staging-promotion/row-selection.ts:L323-L368`, `layer4AiProposals` keeps `providerId`, `modelId`, `objective`, and `proposalsByField` strictly in RAM (`ramOnly: true`).
   - `buildStagedImportProvenanceRef` (`L346-L368`, invoked by `src/application/staging-promotion/planning.ts` at `L509`, `L603`, and `L729`) records only `origin: 'staged-import'` with `fileDigest`, `mappingDigest`, and `rowIndex`, with no `fieldOrigin` discriminator distinguishing raw CSV/TSV cells from accepted AI proposals or manual edits.
3. **Contradictory `manual/source:null` warning in Enrichment Session Evidence Report:**
   - `buildEnrichmentProposalPlan` (`src/application/enrichment-planner.ts:L258-L273`) attaches `kind: 'reviewed-enrichment'` and a structured `externalRef` (`origin: 'reviewed-enrichment'`, `packetId`, `taskId`, `slotId`, `responseDigest`, `suggestionId`, `sourceLabel`), matching `ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE` (`L74-L75`, rendered in `src/features/enrichment/EnrichmentWorkspace.tsx:L997`).
   - However, `buildSessionEvidenceReport` (`src/application/enrichment-planner.ts:L335-L354`, exported via `downloadSessionEvidenceReport` in `src/features/enrichment/enrichment-controller.ts:L682-L700`) still emits at `L345`:
     > `'Non-canonical session evidence export only. NOT a portable TermForge backup and NOT durable canonical provenance. Approved terminology commits store only manual/source:null expressions.'`
4. **Canonical v2 schema scope:**
   - `StructuredProvenanceRefSchema` (`src/domain/schema.ts:L247-L294`) is a strict discriminated union on `origin` permitting only `'staged-import'` and `'reviewed-enrichment'`. Extending it for shared AI review or per-field staging origin requires a deliberate schema/policy decision for portable backups.

---

## 2. Decision

Preserve **zero runtime or schema code churn** and full Canonical Schema v2 stability until product policy on durable AI provenance in portable backups is finalized:

- **No changes** to `src/domain/schema.ts`, `src/application/shared-terminology-review/canonical-planning.ts`, `src/application/staging-promotion/row-selection.ts`, `src/application/enrichment-planner.ts`, `src/features/enrichment/enrichment-controller.ts`, or any file under `src/` or `tests/`.
- Retain current `source: null` provenance behavior (without `externalRef`) on Shared AI Terminology Review canonical commits.
- Retain current `staged-import` provenance refs (without `fieldOrigin`) on Staging Promotion canonical commits.
- Retain the existing `buildSessionEvidenceReport` warning string at `src/application/enrichment-planner.ts:L345` as a known, documented disclosure mismatch.

---

## 3. Documented Trade-Offs & Guardrails

- **Auditability trade-off:** Researchers cannot distinguish AI-assisted canonical expressions from manual entries or raw spreadsheet cells in portable backups (`termforge-backup` v2).
- **Disclosure inconsistency:** Downloaded enrichment session evidence reports (`termforge-non-canonical-evidence-*.json`) state that approved terminology commits store only `manual/source:null` expressions, which is factually inconsistent with `buildEnrichmentProposalPlan` (`reviewed-enrichment` structured `externalRef`) and the UI disclosure at `EnrichmentWorkspace.tsx:L997`.
- **Re-evaluation triggers:** Revisit this decision if:
  1. Product policy finalizes whether AI provider/model IDs or per-field origin markers should persist in portable backups.
  2. External scientific reproducibility standards or researcher feedback require durable AI attribution in canonical snapshots.
  3. Stakeholders prioritize aligning the session evidence export warning text with actual `reviewed-enrichment` structured provenance.

---

## 4. Baseline Regression Verification (`58a57195977c989a78fe4e169513c4ac6ae88771`)

All baseline checks were executed with zero modifications to `src/` or `tests/`:

| Check | Command | Result |
|---|---|---|
| Lockfile integrity | `sha256sum --check` on `package-lock.json` (`9b0a6e48...4d881a`) | PASS |
| Dependency gate | `npm run test:gate` | PASS (`4/4` subtests) |
| TypeScript | `npm run typecheck` | PASS (`0` errors) |
| Vitest unit suites | `npx vitest run tests/unit/enrichment-planner.test.ts tests/unit/tf-ai-01-g01-shared-review-discover.test.ts tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts tests/unit/backup.test.ts` | PASS (`4/4` files, `25/25` tests) |
| Playwright E2E suites | `npx playwright test tests/e2e/s4-enrichment-review.spec.ts tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts --timeout=120000` | PASS (`2/2` specs) |

---

## 5. Owner Acknowledgment

By approving and merging this record, product and engineering owners explicitly acknowledge:
- Missing durable AI attribution on Shared AI Terminology Review and Staging Promotion canonical commits.
- The contradictory `manual/source:null` warning at `src/application/enrichment-planner.ts:L345`.
- That no schema or runtime changes are authorized under this decision.
