# ADR: Preserve Null-Source AI Provenance Schema Policy and Extract Session Evidence Export Warning Correction

- **Status:** PROPOSED / PENDING OWNER ACKNOWLEDGMENT (Zero-Code-Churn Docs Record)
- **Date:** `2026-12-24` (revised following `TF-INT-08` / `DATA-12` preliminary comparative audit)
- **Baseline Commit:** `58a57195977c989a78fe4e169513c4ac6ae88771` (`main`)
- **Prior Draft Head:** `def028f4f717593a4ca493ec0d6e51b035204c56` (initially proposed deferring both schema policy and the false export warning; revised per `DATA-12` to preserve historical audit evidence while removing deferral of the false export disclosure)
- **Scope:** Canonical v2 provenance (`src/domain/schema.ts`), Shared AI Terminology Review (`src/application/shared-terminology-review/canonical-planning.ts`), Staging Promotion (`src/application/staging-promotion/row-selection.ts`), and Enrichment Session Evidence Export (`src/application/enrichment-planner.ts`, `src/features/enrichment/enrichment-controller.ts`)
- **Governance Gates:** `G1`/`G4`/`G5`/`G6` unchanged. Zero modifications to `src/`, `tests/`, `package.json`, `package-lock.json`, or `.github/workflows/`.

---

## 1. Historical Audit Context (Preserved Evidence at `58a57195977c989a78fe4e169513c4ac6ae88771`)

An audit of canonical provenance persistence and session evidence exports at `58a57195977c989a78fe4e169513c4ac6ae88771` identified three schema/provenance auditability gaps and one factual disclosure defect:

1. **Shared AI Terminology Review writes `source: null` without `externalRef`:**
   - All three canonical commit paths in `src/application/shared-terminology-review/canonical-planning.ts` (`addExpression` on an existing concept at `L292-L301`, `createConcept` primary expression at `L660-L666`, and secondary `addExpression` at `L729-L735`) call `createProvenanceRecord` with `source: null` and omit `externalRef`.
   - Although `SharedReviewTargetEvaluation` carries `providerId`, `modelId`, `objective`, and `fieldProposals` (`src/domain/shared-terminology-review.ts:L191-L216`), canonical records persist only `kind: 'manual'` or `'reviewed-candidate'` with no durable AI attribution.
2. **Staging Promotion drops per-field AI attribution:**
   - In `src/application/staging-promotion/row-selection.ts:L323-L368`, `layer4AiProposals` keeps `providerId`, `modelId`, `objective`, and `proposalsByField` strictly in RAM (`ramOnly: true`).
   - `buildStagedImportProvenanceRef` (`L346-L368`, invoked by `src/application/staging-promotion/planning.ts` at `L509`, `L603`, and `L729`) records only `origin: 'staged-import'` with `fileDigest`, `mappingDigest`, and `rowIndex`, with no `fieldOrigin` discriminator distinguishing raw CSV/TSV cells from accepted AI proposals or manual edits.
3. **Known false `manual/source:null` disclosure in Enrichment Session Evidence Report (Schema-Neutral Defect):**
   - `buildEnrichmentProposalPlan` (`src/application/enrichment-planner.ts:L258-L273`) attaches `kind: 'reviewed-enrichment'` and a structured `externalRef` (`origin: 'reviewed-enrichment'`, `packetId`, `taskId`, `slotId`, `responseDigest`, `suggestionId`, `sourceLabel`), matching `ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE` (`L74-L75`, rendered in `src/features/enrichment/EnrichmentWorkspace.tsx:L997`).
   - However, `buildSessionEvidenceReport` (`src/application/enrichment-planner.ts:L335-L354`, exported via `downloadSessionEvidenceReport` in `src/features/enrichment/enrichment-controller.ts:L682-L700`) still emits at `L345`:
     > `'Non-canonical session evidence export only. NOT a portable TermForge backup and NOT durable canonical provenance. Approved terminology commits store only manual/source:null expressions.'`
   - Correcting this warning string does **not** require changing Canonical Schema v2 (`StructuredProvenanceRefSchema`) or durable AI provenance policy.
4. **Canonical v2 schema scope:**
   - `StructuredProvenanceRefSchema` (`src/domain/schema.ts:L247-L294`) is a strict discriminated union on `origin` permitting only `'staged-import'` and `'reviewed-enrichment'`. Extending it for shared AI review or per-field staging origin requires a deliberate schema/policy decision for portable backups.

---

## 2. Decision

Separate **schema-policy deferral** from the **known false export disclosure**, while preserving **zero runtime or schema code changes** in this docs-only record:

### 2.1 Deferred Under Schema Policy (Pending Durable AI Provenance Policy)
Preserve full Canonical Schema v2 stability until product policy on durable AI provenance in portable backups is finalized:

- **No schema or runtime changes** to `src/domain/schema.ts`, `src/application/shared-terminology-review/canonical-planning.ts`, or `src/application/staging-promotion/row-selection.ts` under this decision.
- Retain current `source: null` provenance behavior (without `externalRef`) on Shared AI Terminology Review canonical commits.
- Retain current `staged-import` provenance refs (without `fieldOrigin`) on Staging Promotion canonical commits.

### 2.2 Extracted Independently of Schema Policy (Not Deferred)
- **Do not defer** correction of the known false `manual/source:null` warning in `buildSessionEvidenceReport` (`src/application/enrichment-planner.ts:L345`).
- Track and implement the warning text correction as a **separate, schema-neutral follow-up task** independent of Canonical Schema v2 / AI provenance policy, aligning the exported `warning` field with actual `reviewed-enrichment` structured `externalRef` behavior (`src/application/enrichment-planner.ts:L258-L273`) and `ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE` (`L74-L75`).
- No runtime or test files (`src/`, `tests/`) are modified in this PR because this record is docs-only and carries no implementation authorization.

---

## 3. Documented Trade-Offs & Guardrails

- **Auditability trade-off (schema policy deferral only):** Researchers cannot distinguish AI-assisted canonical expressions from manual entries or raw spreadsheet cells in portable backups (`termforge-backup` v2) while schema policy remains deferred.
- **Extracted disclosure defect (not accepted as permanent/deferred):** Downloaded enrichment session evidence reports (`termforge-non-canonical-evidence-*.json`) currently state that approved terminology commits store only `manual/source:null` expressions, which is factually inconsistent with `buildEnrichmentProposalPlan` (`reviewed-enrichment` structured `externalRef`) and the UI disclosure at `EnrichmentWorkspace.tsx:L997`. This defect is explicitly excluded from the schema-policy deferral and queued for an independent, authorized fix.
- **Re-evaluation triggers (for schema policy deferral):** Revisit Section 2.1 if:
  1. Product policy finalizes whether AI provider/model IDs or per-field origin markers should persist in portable backups.
  2. External scientific reproducibility standards or researcher feedback require durable AI attribution in canonical snapshots.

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

## 5. Owner Acknowledgment (Pending)

By approving and merging this record, product and engineering owners explicitly acknowledge:
- Historical audit evidence at `58a57195977c989a78fe4e169513c4ac6ae88771` is preserved.
- Missing durable AI attribution on Shared AI Terminology Review and Staging Promotion canonical commits remains deferred pending portable-backup schema policy.
- Correction of the known false `manual/source:null` export warning at `src/application/enrichment-planner.ts:L345` is **not** deferred under this ADR and is extracted for an independent, separately authorized follow-up change.
- No schema or runtime changes are authorized or performed under this docs-only record.
