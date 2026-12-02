# D — UI/UX specification and component mapping
Use FUNCTIONAL-SPECIFICATION.md as behavior authority; FIGMA-FRAME-INDEX.md for exact visual references; DESIGN-TOKENS.json for values. This document is a migration map, not permission to rewrite these components simultaneously.
| Design surface | Existing source | Implementation approach |
|---|---|---|
| Four hubs / home | src/components/AppHeader.tsx, src/app/page.tsx, src/app/globals.css, src/app/layout.tsx | Retain routeMatchesHub, active semantics, direct links; wide shell, clear hierarchy, one navigation; preserve revision diagnostics and provider wrapper |
| Discover setup | ExtractionWorkspace.tsx, ProcessingLimitsPanel.tsx, RankingControls.tsx | Input first; advanced collapsed; future scope/Top-N only once functional support exists |
| Research/Reading | CandidateTable.tsx, SourceContext.tsx, DiscoverInspector.tsx, pagination.ts | Same group/run/selection model, responsive panels, exact source navigation |
| AI assistance | AiReviewPanel.tsx, discover-ai-review.ts, ai-providers.ts | Shared list; mode, coverage, consent, provider status/error; transport separate |
| Approval | curation-cart.ts, library.ts, existing preview/gateway | Human term labels and impact, explicit bounded batch receipt, no direct writes |
| Lexicon | LibraryWorkspace.tsx, ConceptEditor.tsx, ExpressionList.tsx | Preferred label, forms, domain, provenance; keep IDs in details |
| Meanings/relations | DuplicateReviewPanel.tsx, ConceptGraphPanel.tsx, DiscoverInspector.tsx | Neutral meaning decisions; no auto-merge; proposed vs approved |
| Enrichment | EnrichmentWorkspace.tsx, enrichment-planner.ts | Evidence-first proposals; offline state |
| Studio | WritingQaWorkspace.tsx, BilingualAlignmentPanel.tsx, writing-qa-controller.ts | Task-oriented, exact passage groups, accepted pair handoff |
| Phrasebank | PhrasebankWorkspace.tsx | Category and separate persistence explicit |
| Data | ExportWorkspace.tsx, DataOperationsPanel.tsx, BackupPanel.tsx, QualityInspectorPanel.tsx | Task entry and preview; preserve recovery gates |
Paths above refer to existing src/features and src/application directories; inspect actual tree before any edits.
## Cross-cutting details
Common presentation primitives: primary/secondary/disabled actions, task heading, clear status and caution, list rows, evidence panel, temporary source strip, bottom approval bar. One shared token system, no three parallel visual implementations. Preserve old test IDs, labels used by tests where possible; where renamed, update relevant assertions with clear intent (no weakening). Use actual CSS responsive layout; 1440/900 and 390/844 are references, not fixed page bounds. No scroll overlap, clipping, hidden main action, sticky panel extending beyond its column, or body-level horizontal overflow. At narrow widths use stacked/list-to-detail view or labelled scrolling for necessary tables; do not create a separate session. Maintain semantic headings, labels, keyboard order and focus-visible. No new UI library required.
Microcopy: "candidate groups" != "occurrences" != "reviewed" != "recommended" != "selected"; "Add term" vs "Add translation or variant"; "local rule review" vs "external model"; "keep separate meanings" vs "merge"; "download table" vs "restorable backup". No numeric scientific correctness score. EN/TR language support target, with English master copy and Turkish glossary/locale later in relevant package; do not show a nonfunctional language toggle. In OP01a local status should be truthful and synthetic limitation visible. Advanced details retain technical evidence without making it the primary task.
