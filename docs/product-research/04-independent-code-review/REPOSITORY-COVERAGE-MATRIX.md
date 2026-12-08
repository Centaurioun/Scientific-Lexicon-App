# Repository coverage and ownership

## Inventory at pinned commit

`git ls-files` at `4fad756f14d5707373eb25423456544c89708982` lists **253** files under `src/`, **207** under `tests/`, **268** under `docs/`, plus the root files, three scripts, and one CI workflow. The production tree comprises 46 `src/domain`, 52 `src/application`, 12 `src/adapters`, 99 `src/features`, 29 `src/app`, eight `src/server`, six `src/components`, and one `src/types` file. Tests comprise 137 unit files, 58 E2E files, eight browser harness files, three fixture files, and one qualification file. Nine routes are `/`, `/extraction`, `/library`, `/enrichment`, `/exchange`, `/phrasebank`, `/writing-qa`, `/turkish`, and `/settings`.

This is a **tracked-file inventory**, not an assertion that every line was independently read. Each specialist report names the files and tests it inspected; the coverage classifications below are reconciled from those reports. The exact tracked inventory can be regenerated with `git ls-files src tests .github scripts` on the pinned commit.

| Major production module / test family | Primary reviewer | Secondary challenge | Coverage purpose |
|---|---|---|---|
| `src/domain/{schema,changes*,canonical-audit-ownership,backup,repository,staging*,review-inbox*,phrasebank-persistence*,migration}`; `src/adapters/storage/{dexie-library,staging*,review-inbox*,v1-migration*}` | A1 | C1 | Canonical identity, persistence, CAS, recovery, provenance |
| `src/application/{staging-promotion,review-inbox,import-planner,workspace-bundle,exchange,library}`; `src/features/exchange` persistence paths | A1 | A4/C1 | Transactions, restore, cross-store operation, receipts |
| Canonical, staging, restore, retention, backup and browser storage unit/E2E/harness families | A1 | B3/C1 | Actual mutation and recovery behavior |
| `src/app/api/**`, `src/app/auth/**`, `src/server/**`, `src/application/{ai-providers,ai-review-consent,discover-ai-review,saved-lexicon-review,staging-ai-review,review-response}` | A2 | B1/C1 | Provider admission, consent, session, transport and failure boundaries |
| `src/features/{ai-session,local-model,semantic-index,review-inbox}`, `src/adapters/storage/derived-semantic-index.ts`, AI and semantic unit/E2E families | A2 | B1/B3 | Local/external separation, retention, retrieval readiness |
| `src/domain` scientific/linguistic types, `src/application` extraction, terminology, Turkish, bilingual, writing QA, scientific candidates, evaluation | A3 | B3/C1 | Scientific identity, exactness, review and evaluation |
| `src/adapters/{matching,nlp,documents,sources}`, `src/features/{turkish,writing-qa,enrichment,phrasebank}` and associated science/QA tests | A3 | A4 | Matching, extraction and scientific workflow behavior |
| `src/app` route pages/layout, `src/components`, `src/features` workspace boundaries, UI locale, global search, settings; config and scripts | A4 | C1 | Nine routes, accessibility, state ownership, scale and operational checks |
| `src/features/extraction/AiReviewPanel.tsx`, `ai-review-controller.ts` and panel callers | B1/B2/B3 | C1 | Dedicated state, decomposition and behavior characterization |
| `src/application/discover-ai-review.ts` and `src/domain/discover-ai-review.ts` | B1/B2/B3 | A2 | Packet contracts, planning and lifecycle |
| Panel-related unit/E2E and browser tests | B3 | B1/B2/C1 | Differential behavior and migration gates |

The reviewer-specific documents are the evidence register for substantive inspection. Broad category assignment alone does not count as inspected. Detailed inventories and depth labels are in [A01 coverage supplement](reviews/A01-COVERAGE-SUPPLEMENT.md), [A02 coverage supplement](reviews/A02-COVERAGE-SUPPLEMENT.md), [A03 coverage supplement](reviews/A03-COVERAGE-SUPPLEMENT.md), and [A04 coverage supplement](reviews/A04-COVERAGE-SUPPLEMENT.md). These supplements preserve the original independent findings while expanding and qualifying the source survey.

## Depth by subsystem

| Subsystem | Substantive source paths | Skimmed / unexamined limits |
|---|---|---|
| Canonical and staging integrity | Canonical gateway, Dexie library transaction/restore, staging adapter/lock, plan/approval/execution/recovery, canonical audit ownership, backup validator | Individual change handlers, all migration/legacy adapters, all intake/export variants and full Phrasebank restore were only targeted or API-skimmed; see A01 supplement. |
| External AI and local runtime | Gemini/ChatGPT routes, shared transport/caller gate, SIWC metadata/session, local filesystem/loopback boundary, derived semantic storage | Claude and several auth routes received trust-boundary skims; the long SIWC runtime, model installer, local browser inference and semantic coordinator were not read end-to-end; hosted deployment/live providers not tested; see A02 supplement. |
| Scientific and linguistic behavior | Exact matcher, document/Markdown spans, bilingual number/lexical QA, Turkish tokenizer/morphology/discovery, writing QA, ranking and candidate quality contracts | Feature UI branches, NLP worker internals, every evaluation/export/caller and real scientific holdout not comprehensively reviewed; see A03 supplement. |
| Routes, shell, UI, configuration | All nine page routes and layout; header, key dialogs, global search initialization, locale provider, settings, test/build/CI configuration | Other large workspace/panel branches and 5,731-line translation catalog were API/contract skimmed, not string-by-string or line-by-line audited; see A04 supplement. |
| Dedicated Discover AI panel | B01–B03 each inspected the complete 3,991-line `AiReviewPanel.tsx`, controller, main caller and relevant tests | No mounted differential panel run or live provider behavior was exercised; independent reviewers did not exhaust every downstream callback consumer. |

## Explicit omissions and claim limit

All **253** tracked production files were included in the module inventory and assigned an owner. The source reviews substantively traced the principal safety and scientific flows and API-skimmed many adjacent files. They did **not** read every production file line by line or substantively examine every implementation branch. Particularly limited are the complete change-handler family, v1 migration details, every import/export format, Phrasebank persistence and crash recovery, local model installer/inference internals, semantic coordinator, large non-Discover workspace JSX, the full locale catalog and all test assertions outside focused families. The supplement inventories name additional exact files and indicate their depth.

The 207 tracked test files were inventoried; focused unit/E2E/browser test source was read for the examined contracts. Three existing unit files (11 tests) were run locally by the coordinator; the full suite and browser E2E were historical CI evidence only. No code coverage percentage, accessibility conformance result, real-data result, CodeScene rerun or exhaustive repository audit is claimed. This package is a comprehensive **cross-subsystem source review with declared depth limits**, not an exhaustive line-by-line certification of all 253 files.
