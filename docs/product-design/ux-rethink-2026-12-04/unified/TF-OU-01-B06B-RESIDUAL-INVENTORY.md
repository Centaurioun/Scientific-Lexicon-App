# TF-OU-01 B06B — Residual localization inventory (partial)

Audited baseline: `e0e0b9b4e5769a21e7764c903b23e787da6fbdf5`. All 65 src/**/*.tsx files fetched at this revision in four batches (17/16/16/16). One initial all-in-one scan exceeded connector call limits. Heuristic: literal aria-label/placeholder/title/alt attributes, capitalized JSX text and standalone English-like prose lines; excludes imports, declarations and comments. Candidate detector only, not AST or runtime translation coverage. Direct t/ui string literal references: zero missing keys in this scan. Dynamic references require union validation; previous 16-family check not exhaustive. Baseline: 134 matching lines across 20 files; 45 files had no hits. Includes technical literals, native language labels and false positives. No coverage claim for .ts producers or unknown dynamic messages.

| File (under src/) | Baseline hits | Disposition / residual evidence |
|---|---:|---|
| app/page.tsx | 1 | Product name TermForge, preserve |
| components/AppHeader.tsx | 2 | Brand and native English locale label, preserve |
| components/LocalModelInstallCard.tsx | 3 | Quota label and local install guidance pending |
| features/enrichment/EnrichmentWorkspace.tsx | 10 | Storage/action errors, related concept instructions, task metadata pending |
| features/exchange/BackupPanel.tsx | 7 | Migration and backup disclosure pending; exact contract tags preserve |
| features/exchange/DataOperationsPanel.tsx | 23 | This slice: freshness, delimiter, blank lines, formula disclosure, review counts and row decisions; synthetic fixture and dynamic reasons/raw errors pending |
| features/extraction/AiReviewPanel.tsx | 3 | Outbound scope and approval summary pending |
| features/extraction/CandidateTable.tsx | 2 | Link target and accessible display group pending |
| features/extraction/ExtractionWorkspace.tsx | 3 | Storage and revision-stale notices pending |
| features/extraction/SourceContext.tsx | 1 | Section jump label pending |
| features/extraction/StagedCurationCartPanel.tsx | 1 | Retained source link text pending; IDs preserve |
| features/library/ConceptEditor.tsx | 5 | Metadata classification disclosure, link target, example placeholders pending |
| features/library/CurationPanel.tsx | 2 | Source metadata guidance and false-positive markup pending |
| features/library/DuplicateReviewPanel.tsx | 12 | This slice: filter/focus, table headings, protected status and homonym rationale accessibility |
| features/library/LibraryWorkspace.tsx | 2 | Storage and rejected write notices pending |
| features/phrasebank/PhrasebankWorkspace.tsx | 44 | This slice: list/search/filter/authoring controls, typed section/function/register labels, record labels and empty state; contextual search, controller notices, actions and navigation detail strings pending |
| features/phrasebank/PhrasebankWorkspacePanels.tsx | 7 | Portable size limits, proposal preview and canonical lookup pending |
| features/settings/SettingsInformationPanel.tsx | 1 | Native English locale label, preserve |
| features/turkish/TurkishResultsPanels.tsx | 1 | UTF-16 technical notation, preserve |
| features/turkish/TurkishWorkspace.tsx | 4 | IndexedDB error, shared document controls and example placeholder pending |

## Current slice
- src/features/phrasebank/PhrasebankWorkspace.tsx: 44 → 0 candidate lines under same heuristic.
- src/features/exchange/DataOperationsPanel.tsx: 23 → 2 candidate lines under same heuristic.
- src/features/library/DuplicateReviewPanel.tsx: 12 → 0 candidate lines under same heuristic.

All other 45 TSX files had zero candidates under this limited heuristic, not proof of complete translation. Preserve exact IDs, raw user/source/scientific text, provider output, immutable export/backup tags and digests. Known residuals also include QA morphology/abbreviation/cross-segment rationale variants, unrecognized engine messages, controller error paths, and positive browser semantic opt-in/invalidation checks. Native verification and independent review NOT RUN. This inventory is a working audit, not a closure receipt.

## Slice 21 — remaining prioritized static presentation copy
Base 80c5e1baf5dab582681efff67cd9adf88aa6bbeb.
- src/components/LocalModelInstallCard.tsx: 3 → 0 candidate lines under same heuristic.
- src/features/exchange/BackupPanel.tsx: 7 → 0 candidate lines under same heuristic.
- src/features/extraction/CandidateTable.tsx: 2 → 0 candidate lines under same heuristic.
- src/features/extraction/SourceContext.tsx: 1 → 0 candidate lines under same heuristic.
- src/features/extraction/StagedCurationCartPanel.tsx: 1 → 0 candidate lines under same heuristic.
- src/features/enrichment/EnrichmentWorkspace.tsx: 10 → 0 candidate lines under same heuristic.
- src/features/extraction/ExtractionWorkspace.tsx: 3 → 0 candidate lines under same heuristic.
- src/features/library/LibraryWorkspace.tsx: 2 → 0 candidate lines under same heuristic.
- src/features/library/ConceptEditor.tsx: 5 → 0 candidate lines under same heuristic.
- src/features/library/CurationPanel.tsx: 2 → 0 candidate lines under same heuristic.
- src/features/turkish/TurkishWorkspace.tsx: 4 → 1 candidate lines under same heuristic.
- src/features/phrasebank/PhrasebankWorkspacePanels.tsx: 7 → 0 candidate lines under same heuristic.
- src/features/extraction/AiReviewPanel.tsx: 3 → 0 candidate lines under same heuristic.
Fixed labels and bounded numeric summaries in these files; exact backup contract tags, scientific sample literals, raw packet instructions, identifiers and state transitions preserved. Explicit residuals: dynamic error and controller notices (including migration blocking reason, enrichment action errors, storage errors); source section fallback labels; phrasebank contextual and focus metadata; data intake synthetic fixture disclosure; curation decision labels; QA rationale residual variants; full dynamic family audit and native event-driven tests. No closure claim.

## Slice 22 — recovery and bundle notices (source only)
Base 9e8a1abcc0835beb9e9cb771cc815f52b3b7610a. BackupPanel and BackupRecoverySubPanels now hold localized notice keys/parameters; known validation and repository failure classes have bounded copy, unknown raw error text is not rendered. Migration blocking reason, storage usage/quota, file-size rejection, download offer, recovery loss labels, restore/reset outcomes and current-proof labels localized. Exact typed confirmation, raw filename/digest/contract identifiers, proof and restore execution unchanged. Unknown detailed engine validation diagnosis remains a limitation. Native regression execution pending. Next: enrichment, extraction and Library action/status/storage/dictionary-pack notices, data intake row reasons and fixture disclosure, other remaining dynamic families and positive semantic interaction. B06B remains PARTIAL.

## Slice 23 — selected Discover, Lexicon and Terminology Review controller notices (source only)
Base b88965d1586772a2ac6e91f29cb283ff3e7e8f22. Added render-time storage/dictionary validation, selected fixed and revision-dependent Discover/Lexicon notices, review authorization and response admission/rejection presentation. Five TSX consumers and one shared presentation helper; no controller or producer mutation. Preserved exact byte limits, revisions, scientific draft, selection, synthetic-only gate and all existing execution guards. Unknown storage/review errors are bounded; remaining detailed response diagnosis and legacy English WP02 terminology are limitations. Unknown Discover/Lexicon mixed action/status strings deliberately remain raw pending classification (including proposal conflict reasons, file/analysis errors, batch counts, scientific candidate detail and pre-commit notices); Enrichment dynamic success/backup text remains pending. Other residuals: data intake, source section and curation, Phrasebank context, AI scope unknown counts, QA rationales, dynamic catalogue audit and semantic interaction. Native execution pending. B06B remains PARTIAL.

## Slice 24 — reviewed data intake dynamic presentation (source only)
Base a98a637ed570a7266913837b1c0fc01038979646. Added shared data-intake-copy and two TSX consumers. Known synthetic upload gate, size/UTF-8/delimiter/empty input errors, staged/verified/generated fixture and download notices, partial/final/single/replay/discard outcomes, backup offers, selected freshness/review/authorization/reconciliation errors, row issue reasons/labels, classification/conflict flags, batch statuses, known fixture names and pagination localized. Preserve canonical enums, literal scientific text, row decisions, digest/revision/count values, prior committed batches, approval and synthetic-only guard behavior. Unknown intake/planning error detail bounded; unknown success/status messages preserved. Row search still matches canonical classification/flag identifiers; no translated alias-search implementation. Other parser/plan reason variants, formula-preview metadata and remaining mixed dynamic families require final audit. Native tests and E2E remain pending. Next: remaining Enrichment/Discover/Lexicon dynamic success, approval and analysis notices, Phrasebank contextual notices and AI scope counters, QA variants, catalog audit and semantic interaction. B06B PARTIAL; B07 not started.

## Slice 25 — selected scientific workflow notice families (source only)
Base 74a0d7e535fec942f2d267c64cfcfdfcb32d8da1. Added 74 paired keys, shared scientific-workflow-copy and three consumer updates. Known Discover analysis/session/staging/bulk preview/Phrasebank routing, Enrichment synthetic evidence/packet/export/backup/proposal/commit and reconciliation outcome templates localized, preserving literal scientific text and machine values. Lexicon and Discover recognized status errors have TR bounded status copy; known authorization detail prioritized in Enrichment. Unknown mixed scientific messages preserved; unknown detailed errors and controller/producer template drift remain a limitation, not a claim of complete localization. Residual: remaining parser/curation/conflict detail, contextual metadata and Phrasebank notices, AI scope unknown counters, scientific QA rationale variants, dynamic catalogue coverage audit and positive/negative semantic interaction. Native execution pending. B06B PARTIAL; B07 not started.

## Slice 26 — Phrasebank and Discover AI scope (source only)
Base 40f705efce86ca414690e6cbcafd184c61e5a39f. Added 95 paired keys, phrasebank-copy and ai-scope-copy, and two TSX consumers. Known Phrasebank session, durable save, portable, proposal, context facet and dense-eligibility messages localized; legacy applied notice corrected to avoid claiming session-only regardless of actual durable saving. AI plan/context absent values distinct from computed zero; consent preview awaits plan and retains existing digest authority. AI coverage summary and packet labels localized. Unknown Phrasebank mixed errors and remaining contextual focus details, metadata and AI context retrieval/partial warning templates remain residual; no raw scientific evidence transformed. Unknown dense reasons bounded by existing retrieval fallback in TR. No native verification or provider invocation. Next: scientific QA rationale variants and remaining contextual/error variants, dynamic catalogue and nine-route coverage audit, positive/negative semantic interaction source tests and final B06B closure report. B06B remains PARTIAL; B07 not started.

## Slice 27 — selected QA rationale and result metadata (source only)
Base db0833be3fb8e9990cd71eb4283f676cdb3d316f. 38 additional paired keys; extended existing qa-finding-copy and qa-result-copy, coverage/export and incomplete-result UI. Known variant inconsistency, abbreviation, named editorial, inflected-target, morphology, conflict, coverage/guard/scan/budget and report offer templates translated with scientific values and source evidence preserved. Nested engine/user-authored rationale remains literal; unknown and contradictory variants remain raw rather than guessed. Scientific rules, protected spans, no-quality-score contract and export payload unchanged. Remaining: contextual metadata/AI context retrieval warning and other unknown error variants; dynamic catalogue audit including unused/drifted templates and route coverage; positive/negative semantic interaction source tests and B06B closure report. Native verification pending. B06B PARTIAL; B07 not started.

## Slice 28 — integrated source audit (partial)
Base 652efaac42ed5a17aacaf23be6dc3edef7f64935. All 65 TSX and 15 *copy.ts modules fetched; paired catalogue, direct call/prefix heuristic and candidate inventory recorded in TF-OU-01-B06B-INTEGRATED-LOCALIZATION-AUDIT.md. Fixed selected duplicate UI, Phrasebank focus/pagination and AI packet context/partial approval warnings; 25 new pairs, prior keys retained. Two superseded AI count keys remain candidates, not proven globally dead. Unknown messages and non-copy TS producers remain residual; dynamic prefix coverage is not typed union/runtime coverage. Native verification pending. Next: semantic positive/negative interaction source tests, remaining targeted residual evidence and source closure report. B06B PARTIAL; B07 not started.

## Slice 29 — semantic interaction readiness source evidence (partial)
Base 339e32eb70b7425b91ff9f85df4ee9ebe40d7426. Test-only mounted browser harness with actual provider, consumers and coordinator, synthetic runtime vectors and isolated in-memory stores. Two Playwright scenarios cover positive partial/full coverage, shared request state, actual retrieval mode, delayed query cancellation, incompatible query profile/backend, stale revision/generation/backend, disabled/read failure/clear/empty/unloaded states. Six settings/model/index typed-family contract sources added; existing 2792 EN/TR pairs unchanged. Remaining: mounted source-generation/real storage and runtime evidence, unrelated Phrasebank-only and corruption interactions, targeted residual producer classification and A–G closure receipt. Technical/source literals intentionally preserved; unknown mixed messages and controller error variants remain open, not a blanket localization pass. No native execution or independent review. B06B remains PARTIAL; B07 not started.

## Slice 30 — semantic integrity and localized live announcement (partial)
Base 6c81bb179f39dd01181df3e5b26294f43e9ba551. Removed obsolete unmatched English callback tail from GlobalSearchDialog; localized count now announces actual method with existing copy. Added live-region assertions and third mounted browser scenario for source-generation stale completion, explicit opt-in after synthetic reload, digest mismatch reconciliation, RAM membership mismatch, Phrasebank-only index, unavailable Lexicon. No production scope changes beyond live-region presentation/syntax. Remaining native-only evidence and residual producer classification/A–G source closure unresolved; no qualification claim. Catalogue unchanged (2792 pairs). B06B PARTIAL; B07 not started.

## Slice 31 — input error families and A–G source review (partial)
Base cbb543f58ddc8f19a3ac2dfb0ff1e3414bef7ceb. Discover now validates the three supported filename extensions before replacing the current source state. Nine verified input-error families localized; no change to parser, existing size/encoding controls or real-data authorization. Existing read-failure reset semantics not changed. Catalogue 2801 pairs; ten unit declarations and one E2E source added, native execution pending. See TF-OU-01-B06B-SOURCE-CLOSURE-REVIEW.md for A–G evidence and remaining producer-classification work. Unknown scientific/user-authored strings must remain literal, and generic UI-owned unknown diagnostics require producer-aware classification. B06B PARTIAL; B07 NOT STARTED.

## Slice 32 — bounded final producer classification
Base db2d65ed577f10cb0c445ff6f1718e27c7df1dbc. Known actionable cart/retention/freshness/duplicate/ranking and Phrasebank record/approval/digest/portable errors addressed; 37 pairs (2838 total). Unknown mixed user/scientific evidence and technical invariant/schema diagnostics retain literal meaning; no claim of exhaustive runtime translation, no removal of existing keys. Native discovered defects remain repairable in B07; source implementation closure for progression only. [Receipt](TF-OU-01-B06B-SOURCE-CLOSURE-RECEIPT.md). B07 NOT STARTED. Native and Owner validation pending.
