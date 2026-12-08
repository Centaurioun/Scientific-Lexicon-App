# A01 Coverage Supplement — Domain, Persistence, Staging, Recovery and Exchange

**Pinned source:** `4fad756f14d5707373eb25423456544c89708982`

**Companion review:** [A01-CANONICAL-INTEGRITY.md](A01-CANONICAL-INTEGRITY.md), read-only during this supplement.

**Scope of this supplement:** expand the inventory and source coverage for canonical domain/storage/persistence, staging, backup/recovery, and exchange/import/export. No product files changed; no tests executed.

## Disposition

The expanded pass did not refute or materially change A01-1 through A01-3. It found no additional High or Medium issue with enough source evidence to add as a finding. It strengthens these distinctions:

- Canonical library backup/restore is guarded by validated digests, exact recovery approval, and IndexedDB read/write transactions. This is separate from the staging-collection bundle restore path discussed under FC-R02.
- Staging bundle `restoreCollections` does not enter the shared staging coordination lock. Its in-transaction `expectedStoreEpoch` check and atomic transaction appear to preserve stale-write conflict safety, but do not satisfy the cooperative lock contract.
- The canonical digest/audit verifier checks the digest supplied by the caller. The remaining FC-R03 question is whether the human-approved planned payload is necessarily identical to the execution-time payload after multi-batch reconciliation; source permits a divergence and auto-approves the derived proposal in the normal UI path.
- Pending-manifest recovery proves a canonical batch and its operation audit, but reconstructed row outcomes remain separate persisted claims. The broader storage/import/export inspection did not reveal an independent proof that authenticates those row-to-operation claims.

These are source-contract conclusions. They are not cross-tab or browser reproductions.

## Inspection depth legend

- **Substantive source review:** opened the relevant implementation bodies and followed their inputs/outputs across the immediate call path. This does not mean every line or every caller in the file was audited.
- **Targeted source review:** opened the relevant function/interface and nearby validation or caller logic; unrelated portions were not audited.
- **API/symbol skim:** used `trail skeleton` and/or ranked Trail source excerpts to identify definitions, boundaries, and likely callers; did not read the implementation end-to-end.
- **Not examined:** no source review in this supplement. Existence in a search inventory is not evidence of review.

## Source inventory

### Substantive source review

| Pinned file | Depth and review focus |
|---|---|
| `src/adapters/storage/dexie-library.ts` | Substantive: canonical snapshot reads, `apply`, digest and replay path, atomic operation writes, `restoreEmpty`, guarded replace/reset and transactional snapshot replacement. |
| `src/adapters/storage/staging-collections-store.ts` | Substantive: `runUnderLock` and adjacent mutations, `restoreCollections`, store-epoch checks, atomic row/header replacement, pending-manifest and expected-op validation, collection integrity checks. |
| `src/adapters/storage/staging-coordination-lock.ts` | Substantive: Web Locks/in-process queue and documented lock scope. |
| `src/application/library.ts` | Substantive: canonical `proposeChange` / `applyChange` gateway, payload re-digest and approval binding; restore gateway entry point. |
| `src/application/staging-promotion.ts` | Substantive: plan digest/approval, manifest generation and recovery, canonical ownership reconciliation, per-batch recheck/reconciliation/proposal/approval/apply/receipt flow. |
| `src/application/shared-terminology-review.ts` | Targeted: `reconcileSharedReviewBatchAgainstSnapshot`, especially base revision, expected revisions, and merged metadata behavior. |
| `src/application/review-inbox.ts` | Targeted: per-target receipt verification and canonical batch ownership paths; not every inbox presentation/review behavior. |
| `src/domain/canonical-audit-ownership.ts` | Substantive: exact digest/generation/revision checks, full-batch versus target-subset audit membership, duplicate/missing/mismatched operation rejection. |
| `src/domain/backup.ts` | Substantive: bounded JSON validation, v2 digest validation, v1/v2 dispatch, serialization size guard, restore approval schema. |
| `src/application/import-planner.ts` | Targeted: additive-only import contract, stale snapshot checks, batching/provenance boundary and canonical proposal creation. |
| `src/application/exchange.ts` | Targeted: exported canonical snapshot/backup gateway surface. |
| `src/domain/review-exchange.ts` | Targeted: review-intent and pre-commit proof data shapes and canonical intent construction. |
| `src/domain/review-guard.ts` | Targeted: exact proposal/intent/snapshot/backup proof authorization contract. |
| `src/application/workspace-bundle.ts` | Targeted: independent Lexicon and Phrasebank digests, bounded bundle parsing and disabled combined destructive restore policy. |
| `src/domain/staging-collections.ts` | Targeted: pending-manifest/receipt types, content and row digests, staged mapping entry points, manifest attachment and receipt application. |

### API/symbol skim or bounded excerpt only

These files were inventoried with Trail skeletons and relevant ranked excerpts. Their implementations were not read end-to-end; no claim of exhaustive behavior review is made.

| Pinned files | Depth |
|---|---|
| `src/adapters/storage/review-inbox-store.ts`, `src/adapters/storage/v1-migration-storage.ts` | API/symbol skim. Review Inbox store persistence has strict validators and epoch operations; migration adapter internals were not comprehensively followed. |
| `src/adapters/storage/derived-semantic-index.ts` | API/symbol skim. Derived cache only; not canonical authority. Validation and transaction path not exhaustively reviewed. |
| `src/domain/changes.ts`, `src/domain/changes-core-handlers.ts`, `src/domain/changes-evaluation-context.ts`, `src/domain/changes-knowledge-handlers.ts`, `src/domain/changes-lifecycle-handlers.ts`, `src/domain/changes-preview.ts` | API/symbol skim plus canonical gateway call sites. Evaluation semantics, every operation handler and historical mutation edge are not fully audited here. |
| `src/domain/schema.ts`, `src/domain/schema-v1.ts`, `src/domain/migration.ts`, `src/domain/repository.ts` | API/symbol and validator excerpts. Full schema completeness, all migration fields and all repository adapters were not audited. |
| `src/domain/delimited-intake.ts`, `src/domain/general-delimited-intake.ts`, `src/application/delimited-file.ts`, `src/domain/staging-mapping.ts`, `src/domain/staging-review.ts` | API/symbol skim and intake excerpts. Bounded decoding, fixture allowlist, formula findings, mapping and review types were inventoried; parser conformance was not exhaustively checked. |
| `src/domain/review-inbox-persistence.ts` | API/symbol skim. Persisted receipt/evaluation shapes inspected at the type level; validator/provider implementation not fully traced. |
| `src/domain/phrasebank-persistence.ts`, `src/domain/phrasebank-portable.ts` | API/symbol skim. Phrasebank remains an independent persistence/export boundary; no full crash/restore review. |
| `src/application/staging-ai-review.ts`, `src/application/staging-reconciliation.ts` | API/symbol skim. Scope keys and reconciliation surfaces inventoried; scientific reconciliation outcomes not exhaustively re-reviewed. |
| `src/application/phrasebank-export.ts`, `src/application/turkish-export.ts`, `src/application/writing-qa-export.ts` | API/symbol skim only; not canonical restore paths. |
| `src/features/exchange/BackupPanel.tsx`, `src/features/exchange/BackupRecoverySubPanels.tsx`, `src/features/exchange/DataOperationsPanel.tsx`, `src/features/exchange/DataOperationsSubPanels.tsx`, `src/features/exchange/ExportWorkspace.tsx`, `src/features/exchange/QualityInspectorPanel.tsx`, `src/features/exchange/StagingCollectionsWorkspace.tsx`, `src/features/exchange/StagingPromotionAndAiPanel.tsx`, `src/features/exchange/data-operations-controller.ts`, `src/features/review-inbox/ReviewInboxProvider.tsx` | API/symbol skim. Relevant event handlers and UI call sites were followed only where they establish the reports’ restore/approval/export boundary; visual and complete interaction coverage was not done. |

## Test and browser evidence inventory

Test files were searched for scenario titles and relevant test regions. This was a source inventory only; nothing was executed.

| Test/evidence files | Existing coverage identified; limits |
|---|---|
| `tests/unit/tf-research-03-final-corrections.test.ts` | Canonical digest/generation/revision/audit mismatch, recovery manifest, backup proof, freshness and serialization cases. Does not test a valid canonical batch with altered row-outcome attribution; restoreCollections lock participation or plan-approved versus reconciled final digest equality are also not asserted. |
| `tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts` | Staging promotion semantics, multi-batch atomic bound, partial failure/recovery, final correction integration and notes reconciliation. No focused final proposal digest comparison to human-approved plan digest was located. |
| `tests/unit/tf-ai-01-g04-staging-collections-reconciliation.test.ts` | Synthetic collection persistence, validation, quota, CAS, reimport and recovery coverage, including malformed/tampered content cases. Does not establish lock ordering for the Dexie restore path under real two-tab contention. |
| `tests/unit/backup.test.ts`, `tests/unit/restore-gateway.test.ts`, `tests/unit/wp03-recovery-privacy.test.ts`, `tests/unit/wp04-privacy-recovery.test.ts`, `tests/unit/block02-b2-02-canonical-v2-migration.test.ts` | Backup roundtrip, digest rejection, approval gateway, rollback, empty-target restore, migration and generation behavior are present. These test sources were indexed by scenario name; full individual assertions were not audited here. |
| `tests/unit/import-planner.test.ts`, `tests/unit/staging-mapping.test.ts`, `tests/unit/export.test.ts`, `tests/unit/tf-ou01-recovery-copy.test.ts` | Additive import, mapping constraints, formula-safe presentation export and bounded recovery notices appear covered. Full assertion review not performed. |
| `tests/e2e/backup-selection-race.spec.ts`, `tests/e2e/export-recovery-ui.spec.ts`, `tests/e2e/legacy-v1-recovery.spec.ts`, `tests/e2e/library-storage.spec.ts`, `tests/e2e/restore.spec.ts`, `tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts`, `tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts` | Browser scenarios exist for canonical recovery, migration, real IndexedDB staging, promotion and cross-tab synchronization. They were not executed or reviewed assertion-by-assertion in this supplement. |
| `tests/browser/restore-harness.ts`, `tests/browser/storage-harness.ts`, `tests/browser/block02-active-storage-harness.ts` | Browser harnesses exist for canonical restore/storage/migration invariants; source bodies not comprehensively audited in this expansion. |

## Files in adjacent domains not examined

The inventory intentionally did not expand into unrelated feature behavior merely because it lives in `src/domain` or `src/application`. These files were not substantively examined for this supplement:

- Domain: `block01-synthetic-challenge-fixtures.ts`, `block02-legacy-v1-fixtures.ts`, `candidate-evidence.ts`, `candidate-quality.ts` (application only), `dictionary-pack.ts`, `discover-ai-review.ts`, `document-input.ts`, `duplicate-policy.ts`, `evaluation.ts`, `extraction.ts`, `local-model-manifest.ts`, `processing-limits.ts`, `ranking.ts`, `semantic-embeddings.ts`, `source-registry.ts`, `synthetic-dictionary-manifest.ts`, `synthetic-phrasebank-sample.ts`, `synthetic-turkish-fixtures.ts`, `synthetic-writing-qa-fixtures.ts`, `turkish-analysis.ts`, `writing-qa-advisory.ts`, `writing-qa.ts`, and unrelated Phrasebank/Turkish/writing-QA domain logic.
- Application: `ai-providers.ts`, `ai-review-consent.ts`, `bilingual-alignment.ts`, `candidate-quality.ts`, `concept-graph.ts`, `curation-cart.ts`, `dictionary-lookup.ts`, `dictionary-pack-file.ts`, `discover-ai-review.ts`, `document-input.ts`, `document-session-context.ts`, `editorial-profiles.ts`, `english-advisory-morphology.ts`, `enrichment-planner.ts`, `enrichment-tasks.ts`, `evaluation.ts`, `extraction-chunked.ts`, `extraction.ts`, `hybrid-retrieval.ts`, `library-lookup.ts`, `phrasebank-discovery.ts`, `phrasebank-session.ts`, `quality-inspector.ts`, `ranking.ts`, `review-groups.ts`, `review-response.ts`, `saved-lexicon-review.ts`, `scientific-candidates.ts`, `semantic-similarity.ts`, `turkish-discovery.ts`, `turkish-engine.ts`, `turkish-morphology.ts`, `turkish-tokenizer.ts`, and non-export writing-QA modules.
- `src/features/exchange/data-intake-copy.ts`, `src/features/exchange/quality-inspector-copy.ts`, `src/features/exchange/recovery-copy.ts`, `src/features/exchange/staging-collections-i18n.ts`; these are presentation-copy helpers outside the integrity path.
- Feature/component source outside the listed exchange and Review Inbox surfaces, all package/config/workflow files, and all other tests not named above.

## Limits

The file inventory was generated from the pinned checkout, then narrowed to the named storage/persistence/import/export/staging ownership. Trail skeletons are orientation evidence, not proof of code execution. Targeted excerpts do not certify uninspected callers. No tests, browser runs, typecheck, build, lock-integrity gate, native CI, multi-tab race, real data, or live AI/provider interaction were performed in this supplement. The existing A01 report remains the finding record; this supplement adds coverage and limits only.

Trail estimates for this supplement: approximately 266,756 tokens saved in the Trail savings lines visible in this turn (rough estimate; additional per-file lines may be hidden because skeleton output was truncated).
