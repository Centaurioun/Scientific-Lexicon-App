# TermForge — Consolidated Overhaul Implementation Ledger
Decision: TF-OV-ADR-002 | 2026-12-02 | Continuous Consolidated Implementation Assignment (OP01a–OP08)
Baseline Commit: `31408c524bc11bf140201e18b10d5b21925330d0` (application source baseline `fc6d6cd13172ba62add39f385479a762562d4e91`)

## Stage Status Summary

| Stage | Name | Status | F01–F10 Contracts | TF-01–TF-15 Findings |
|---|---|---|---|---|
| OP01a | Shell and design tokens | IMPLEMENTED_UNVERIFIED | F01, F10 | TF-01, TF-14 |
| OP01b | Shared document session | IMPLEMENTED_UNVERIFIED | F01, F10 | TF-01, TF-05, TF-14 |
| OP02a | Discovery setup and coverage | IMPLEMENTED_UNVERIFIED | F02, F10 | TF-01, TF-07 |
| OP02b | Global analysis and relevance | IMPLEMENTED_UNVERIFIED | F02, F03 | TF-01, TF-08 |
| OP03 | Unified Research & Reading review + approval | IMPLEMENTED_UNVERIFIED | F03, F06, F10 | TF-08, TF-09, TF-14 |
| OP04a | Local review complete coverage | IMPLEMENTED_UNVERIFIED | F04, F05 | TF-02, TF-04 |
| OP04b | External transport & provider safeguards | IMPLEMENTED_UNVERIFIED | F04, F05 | TF-05, TF-06 |
| OP04c | External batching, consent & semantic embeddings | IMPLEMENTED_UNVERIFIED | F04, F05, F07 | TF-02, TF-03, TF-13 |
| OP05a | Lexicon & meaning comparison | IN_PROGRESS | F06, F10 | TF-09 |
| OP05b | Enrichment & Concept Graph | IN_PROGRESS | F06, F10 | TF-09, TF-13 |
| OP06a | Academic Studio & bilingual alignment | PENDING | F01, F07, F10 | TF-12 |
| OP06b | Phrasebank & contextual AI | PENDING | F04, F08, F10 | TF-11 |
| OP07a | Data entry & general bounded CSV/TSV intake | PENDING | F09, F10 | TF-10 |
| OP07b | Backup & recovery envelope | PENDING | F09, F10 | TF-12 |
| OP08 | Final integrated source review & regression tests | PENDING | F01–F10 | TF-01–TF-15 |

## Stage Details

### OP01a — Shell and design tokens
- **Status**: IMPLEMENTED_UNVERIFIED
- **Obligations**: F01, F10; four hubs (`Discover`, `Lexicon`, `Academic Studio`, `Data Management`), one coherent navigation, 8 direct routes reachable, Unified Design D tokens (`DESIGN-TOKENS.json`), task-oriented home cards, truthful local/default & synthetic limitation notice, responsive reflow at 1440/1280 and 390px without body horizontal overflow.
- **Changed Files**: `src/app/globals.css`, `src/components/AppHeader.tsx`, `src/app/page.tsx`.

### OP01b — Shared document session
- **Status**: IMPLEMENTED_UNVERIFIED
- **Obligations**: F01, F10; reuse `document-session-context` and `DocumentContextProvider`; preserve canonical source/target identity + epoch, document revision, run id, library generation/revision, policy/profile; persist Discover layout mode (`research` / `reading` / `ai-assistance`), group selection, and source anchor across layout and hub transitions without invalidating run on layout/filter/paging change; invalidate on source/policy/library change; explicit clear.
- **Changed Files**: `src/application/document-session-context.ts`, `src/features/document-context/DocumentContextProvider.tsx`, `src/features/extraction/session-run-store.ts`.

### OP02a & OP02b — Discovery setup, processing capacity, scientific candidate intelligence, and Top-N
- **Status**: IMPLEMENTED_UNVERIFIED
- **Obligations**: F02, F03, F10; document-first setup, section exclusions (`applyDocumentScopePreset`), exact global UTF-16 offsets, scientific categories (`domain-term`, `clinical-procedure`, `methods-or-statistics`, `abbreviation-or-formula`, `academic-phraseology`, `study-local-label`, `general-noise`, `uncertain`), Top-N (`50`/`100`/`250`/`500`/`all`, default `100`) as recommendation slice after full eligible scope evaluation (`selectTopNRecommendedReviewGroups`).
- **Changed Files**: `src/domain/document-input.ts`, `src/application/candidate-quality.ts`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/CandidateTable.tsx`.

### OP03 — Unified Research & Reading review + approval
- **Status**: IMPLEMENTED_UNVERIFIED
- **Obligations**: F03, F06, F10; unified view switcher (`Research`, `Reading`, `AI assistance`), reading typography (`.reading-passage`), section jump and occurrence navigation, inspector with human-readable explanations (`Local rule suggestion, not scientific verification`), sticky bottom action bar, and human-readable `ChangeApprovalDialog` with batch progress, partial-coverage confirmation gate, and mid-run conflict stopping.
- **Changed Files**: `src/features/extraction/SourceContext.tsx`, `src/features/extraction/DiscoverInspector.tsx`, `src/components/ChangeApprovalDialog.tsx`, `src/features/extraction/ExtractionWorkspace.tsx`.

### OP04a, OP04b & OP04c — Complete AI review coverage, provider safeguards, multi-packet batching, consent & embeddings
- **Status**: IMPLEMENTED_UNVERIFIED
- **Obligations**: F04, F05; 100% local rule coverage across all candidate groups (`runCompleteLocalRuleReview`, zero 120-group truncation — TF-02, TF-04); full-library relevant Lexicon retrieval (`retrieveRelevantLexiconContextForGroups`, no first-120 slice — TF-03); multi-packet external batching (`buildDiscoverAiReviewPacketPlan`, `<= 120` groups & `<= 256 KiB` per packet); stale-plan invalidation on `libraryGeneration` / `libraryRevision` / `runId` change (`isDiscoverAiPacketPlanFresh`); non-overlapping coverage accounting (`computeAiReviewCoverageSummary`); honest provider status and upstream HTML interception handling (`parseUpstreamProviderJsonResponse` returning `UPSTREAM_HTML_INTERCEPTED` — TF-05, TF-06); retry-failed-only and cancel-remaining controls.
- **Changed Files**: `src/application/discover-ai-review.ts`, `src/application/ai-providers.ts`, `src/app/api/ai-review/status/route.ts`, `src/app/api/ai-review/gemini/route.ts`, `src/app/api/ai-review/chatgpt/route.ts`, `src/app/api/ai-review/claude/route.ts`, `src/app/api/embeddings/gemini/route.ts`, `src/features/extraction/AiReviewPanel.tsx`.
