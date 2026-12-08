# 01 — Current product, architecture, and coverage

**Baseline:** [a679e7d9d2fe3840757f53520d4765db0b36d85c](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/README.md)  
**Evidence convention:** source link = pinned source; source claims describe code, not runtime behavior.

## 1. Product and route map

README presents TermForge as a browser-first scientific terminology workspace with a local canonical IndexedDB lexicon, generation-aware revision/transaction checks, session-only document context, heuristic paragraph alignment, local phrase/editorial storage only by opt-in, guarded canonical restore, and format limitations. It describes synthetic-only scope and says G4 NOT READY, G5 NOT ESTABLISHED, G6 NOT APPROVED. See [README](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/README.md).

The exact route allowlist contains nine routes: /, /extraction, /library, /enrichment, /phrasebank, /writing-qa, /turkish, /exchange, and /settings. See [global-search-types.ts lines 14–24](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/global-search/global-search-types.ts#LL14-L24). README calls these “eight routes” but omits Settings. Settings exists as a route and contains AI connection, local model, semantic index, search, privacy and diagnostics sections. This is a documentation-map mismatch, not evidence that Settings is inaccessible.

The home page arranges six task hubs: Discover, Lexicon, Review, Writing, Phrasebank, and Data. It exposes two Writing QA modes. The app shell wraps locale, AI session, local model, document context, semantic index, review inbox, and global search providers. References: [home page](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/app/page.tsx), [layout](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/app/layout.tsx), [settings workspace](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/settings/SettingsWorkspace.tsx).

| Route/workspace | Source reviewed | Static status and evidence boundary |
|---|---|---|
| Overview / shell | app/page.tsx, app/layout.tsx, AppHeader.tsx | Six task hubs and shared providers found; no live navigation/accessibility inspection |
| Discover | ExtractionWorkspace.tsx, selected extraction, candidate, session and review modules | Large local extraction and curated review flow present; no full component trace or reproduction |
| Lexicon | LibraryWorkspace.tsx and selected library/domain modules | Concept/expression curation and navigation hooks present; detailed lifecycle coverage incomplete |
| Terminology Review | EnrichmentWorkspace.tsx, review-inbox provider and selected shared review modules | Separate enrichment and shared review mechanisms present; queue persistence/live completion not qualified |
| Data & Recovery | StagingCollectionsWorkspace.tsx, promotion panel, staging store and promotion/reconciliation modules | Staging, preview, and selective promotion source exists; no runtime/IndexedDB qualification by this stream |
| Phrasebank | PhrasebankWorkspace.tsx, phrasebank session/discovery modules | Local search and editorial/phrase records exist; persistence and full UX path not exhaustively audited |
| Writing QA | WritingQaWorkspace.tsx and selected domain/application code | Single and paired modes, exact-span findings, scoped glossary and optional advice present; source-level locale gaps found |
| Turkish analysis | TurkishWorkspace.tsx, tokenizer/morphology modules | Versioned bounded rule-based analysis exists; expert linguistic qualification absent |
| Settings | SettingsWorkspace.tsx, model and provider slices | Connection/runtime/index settings exist; account entitlements and real provider behavior unobserved |
| Additional API/auth surfaces | selected API routes and transport/session modules | Guarded routes exist; not every route and credential lifecycle was reviewed |

## 2. Architecture and data boundaries

The source shows a Next.js app with route pages, feature workspaces/controllers, application-level planning and analysis, domain contracts, storage adapters and server-only transport/auth modules. The root layout composes cross-cutting React providers; global search explicitly targets canonical terminology rather than all workspace content. This separation is intentional and should not be collapsed into one ambiguous search result set.

The system distinguishes:
- canonical library in termforge-library-v1;
- non-authoritative staging collections in termforge-staging-v1;
- opt-in review-inbox persistence;
- session-only document and QA state;
- separate Phrasebank/editorial workspace persistence;
- optional semantic index partitioned by embedding-space/task scope;
- external provider transport and local-loopback account connection.

G04 contract says staging defaults to RAM-only, does not retain raw files, and separates original from working values. Its approved synthetic engineering contract caps collections/rows/bytes and excludes general untrusted CSV intake. This is a contract claim; no live storage mode was activated here. G05 source code exists at this baseline despite the G05 design document still saying QUEUED/NOT DISPATCHED. Code presence is not G05 acceptance.

## 3. Inventory and file-level coverage ledger

Pinned tree inventory: 720 blobs total; src/ 251, tests/ 205 (135 unit and 58 E2E in named subdirectories; other test files make up the remainder), docs/ 245, scripts/ 3. package.json, root configs, lockfile, fixtures, generated/vendor files and binary assets were not reviewed line-by-line. No local repository status/digests for the product repository were available; the pinned commit/tree identity is the reproducible evidence.

**Inspected source slices (not exhaustive):**
- App shell/routes: src/app/layout.tsx, page.tsx, extraction/page.tsx, library/page.tsx, enrichment/page.tsx, exchange/page.tsx, writing-qa/page.tsx; AppHeader.tsx; global-search types/provider/dialog/engine slices; SettingsWorkspace.tsx.
- Discover/extraction: ExtractionWorkspace.tsx beginning and selected flow slices; extraction, extraction-chunked, ranking, candidate generation, curation/revision/session, source context and selected AI review components.
- Lexicon/review: LibraryWorkspace.tsx slice; enrichment workspace slice; shared terminology-review, consent and selected saved-review modules.
- Staging/data: StagingCollectionsWorkspace.tsx, StagingPromotionAndAiPanel.tsx, staging-collections-store.ts validation slices, staging-promotion.ts plan/recovery slices, staging-reconciliation.ts, staging-ai-review.ts, canonical Dexie transaction and bundle helper slices.
- Language and scholarly work: Turkish tokenizer/morphology, writing QA domain/engine/bilingual/terminology/editorial slices; phrasebank session/discovery and hybrid retrieval slices.
- Provider/security: selected ChatGPT/Gemini/Claude routes, transport, SIWC runtime/session/core, loopback guard and provider declarations.
- Tests: selected G05 promotion, language/phrasebank tests and E2E descriptions were inspected through repository records by bounded reviewers; no tests were executed.

**Not inspected comprehensively:** remaining source files and callers; every page/component and API endpoint; all 205 tests and their assertion oracles; local-model installation/filesystem and all key registration/delete paths; complete storage implementations; all 245 historical/architecture docs; all responsive styles and accessibility semantics; UI in a browser; runtime state, actual database contents, cross-tab behavior, synthetic large-scale workload and live providers. These gaps prevent a 100% coverage claim.

## 4. Existing evidence and status

GitHub’s exact commit metadata identifies a679e7d9… as the research-dispatch commit with parent 68eed47c… and tree 20754a44…. The exact-head Actions run 48018745985 completed successfully. This supports current-source CI status only. The earlier final native report is for a different source SHA (1a141d8…) and must not be presented as validation of this commit.

Historical repository docs include earlier research TF-RESEARCH-01, Owner requirements AI-01–20 and ST-01–07, G04/G05 contracts, P0 partial live-connectivity handoff, and engineering/release constraints. Their detailed traceability and mismatches are in report 08.

## 5. Audience/jobs considered

- Thesis writer: analyze a bounded passage, understand candidates, create bilingual concepts with evidence.
- Biomedical/dental editor: triage thousands of candidates, inspect a 100–200 item slice, retain progress and avoid repeated AI work.
- Translator: reconcile incomplete bilingual concepts, choose per-field proposals, preserve ambiguity, resume later.
- Data curator: map and reconcile staged rows, compare original/working/AI/canonical/final values and promote only selected changes.
- Scholarly author: retrieve terminology and phrases, check a manuscript or manually paired segments, interpret advisory warnings.
- Terminologist: maintain preferred/alternative expressions, abbreviations, subject scope, assertions and provenance over time.

These are conceptual job frames from the assignment, not observed participants or validated personas.