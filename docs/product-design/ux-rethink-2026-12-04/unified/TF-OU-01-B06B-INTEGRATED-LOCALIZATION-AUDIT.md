# TF-OU-01 B06B — Integrated localization coverage audit (Slice 28)

Status: SOURCE AUDIT / PARTIAL. Audited exact baseline 652efaac42ed5a17aacaf23be6dc3edef7f64935, tree f12ae81ee584813fb644636f81c3d253fe359380. This is not native qualification or a claim of 100% translation. Main untouched. B07 not started.

## Method and scope

Retrieved every src/**/*.tsx (65) and every src/features/**/*copy.ts (15) at the pinned baseline: 80 distinct files. Initial large request exceeded connector limits; subsequent bounded batches completed. Recursive Git tree response was not truncated. Scanned quoted dotted key-like references, simple literal t/translate call sites, template literal t/translate expressions and a deliberately narrow standalone JSX prose/attribute heuristic. This is not an AST, reachability, runtime or exhaustive producer analysis; candidate counts are not a translation percentage. Scanned both full catalogues for nonempty paired values and multiset parity of named placeholders; regex JSON extraction is not a TypeScript compiler check.

## Baseline results

| Metric | Count |
|---|---:|
| EN/TR pairs | 2767 |
| Missing/blank TR values | 0 |
| Named-placeholder multiset mismatches | 0 |
| Keys seen as quoted literals | 2469 |
| Dynamic template expressions (distinct) | 74 |
| Observed direct dynamic prefixes | 44 |
| Keys covered by literal or prefix heuristic | 2724 |
| Initially unmatched keys | 43 |
| Standalone English-like JSX candidates | 5 |

Literal-call scan flagged en/tr as false positives from locale argument parsing; these are not message keys. No missing literal message-key candidates were identified by that heuristic. Every observed direct dynamic prefix has catalogue entries; this does not establish that every possible runtime union value resolves. The direct call scanner misses computed keys passed through helpers, mappings and indirect calls. All 43 unmatched candidates were retained. Follow-up established 30 candidateSignal keys via candidate-quality-copy label/body computed keys, seven studio.error keys via studioErrorKey, and four nav keys via WORKSPACE_DESTINATIONS in locale-catalog (including group descriptors, not necessarily visibly rendered). The remaining two superseded AI count keys are removal candidates only: closure.ai.groupCounts and closure.ai.lexiconCounts. No global dead-code proof; no deletion authorized by this audit.

## Nine-route source review

| Route | Primary source surface | Disposition |
|---|---|---|
| / | Home and navigation | Included in TSX scan |
| /extraction | Discover, source, curation, AI review | Packet context and partial coverage presentation fixed; raw mixed residual reasons remain |
| /library | Lexicon, graph, duplicate review | Cluster labels/filter/recorded badge and key label fixed |
| /enrichment | Terminology Review | Included; previously localized guards retained; residual unknown producers not proven closed |
| /writing-qa | Academic Studio, QA, alignment | Included; prior QA coverage templates spot-checked against actual producer strings |
| /phrasebank | Phrasebank, contextual and editorial | Focus warnings, focus metadata and pagination fixed |
| /turkish | Turkish analysis | Included; source and technical evidence retained |
| /exchange | Data Management and Recovery | Included; no change to data operations or recovery guards |
| /settings | Search, models and connections | Included; no change to runtime/provider settings |

## Dynamic-prefix inventory (baseline)

- aiReview.packetStatus. — 5 catalogue entries
- alignment.status. — 5 catalogue entries
- candidateCategory. — 9 catalogue entries
- candidatePriority. — 3 catalogue entries
- data.task. — 5 catalogue entries
- index.status. — 8 catalogue entries
- install. — 10 catalogue entries
- intake.dynamic.class. — 4 catalogue entries
- intake.dynamic.flag. — 9 catalogue entries
- intake.dynamic.issue. — 14 catalogue entries
- intake.dynamic.issueLabel. — 11 catalogue entries
- intake.dynamic.status. — 4 catalogue entries
- lifecycle. — 4 catalogue entries
- model.source. — 5 catalogue entries
- occurrence. — 4 catalogue entries
- pb.equivalenceLabel. — 3 catalogue entries
- pb.registerLabel. — 4 catalogue entries
- pb.ruleKind. — 4 catalogue entries
- pb.ruleOption. — 4 catalogue entries
- pb.section. — 8 catalogue entries
- preflight. — 7 catalogue entries
- provenance. — 5 catalogue entries
- qa.category. — 5 catalogue entries
- qa.check. — 6 catalogue entries
- qa.coverageStatus. — 4 catalogue entries
- qa.kind. — 22 catalogue entries
- qa.rationaleCoverage. — 3 catalogue entries
- qa.resultLanguage. — 3 catalogue entries
- qa.sectionLabel. — 11 catalogue entries
- qa.severity. — 3 catalogue entries
- quality.flag. — 9 catalogue entries
- relation. — 2 catalogue entries
- retrieval.fieldLabel. — 5 catalogue entries
- retrieval.tier. — 6 catalogue entries
- runtime. — 7 catalogue entries
- settings.description. — 7 catalogue entries
- settings.section. — 7 catalogue entries
- studio.itemStatus. — 5 catalogue entries
- studio.rhetorical. — 10 catalogue entries
- termRole. — 9 catalogue entries
- trResult.harmony. — 2 catalogue entries
- trResult.notice. — 8 catalogue entries
- trResult.stage. — 4 catalogue entries
- trResult.status. — 4 catalogue entries

Additional indirect families: candidateSignal.*.label/body, studio.error.*, navigation descriptor keys. The prefix counts are broad and can include fixed sibling keys. Native compilation and focused runtime checks are still required.

## Specific source gaps and repairs

- src/features/library/DuplicateReviewPanel.tsx:805 — Reviewed Homonym Decision Recorded
- src/features/phrasebank/PhrasebankWorkspace.tsx:854 — Dismiss
- src/features/phrasebank/PhrasebankWorkspace.tsx:880 — Clear highlight
- src/features/phrasebank/PhrasebankWorkspace.tsx:1590 — Previous page
- src/features/phrasebank/PhrasebankWorkspace.tsx:1601 — Next page

The narrow prose heuristic missed inline JSX and stored English metadata: additional source inspection found English duplicate kind filters and badges; Phrasebank focus detail/warnings/pagination; AI context retrieval summary and partial coverage approval warning. Added 25 paired keys; reused existing pagination/dismiss/clear keys. Phrasebank focus metadata now stores typed presentation metadata rather than preformatted localized strings; replacement/record labels remain literal. Focus warnings store catalogue keys, without changing navigation decisions. Context summary renders from structured packet counts and actual mode; no extra AI invocation or payload changes. Recognized generation/task-profile/space fallback reasons and bounded generic fallback preserve exact/lexical availability without exposing arbitrary exception text (including English, a deliberate diagnostic detail reduction). Partial coverage warning translated only at display, so original approval dependency/confirm guard remains unchanged. All previous 2767 catalog entries preserved. QA protected coverage unavailable/budget/span and variant/abbreviation/profile templates spot-checked against actual writing-qa-terminology/engine producer statements; no mismatch in those checked literals. Not an exhaustive audit of all 221 TS/TSX producer modules or all anchored templates.

## Verification and next gate

Candidate readback: 2792/2792 nonempty paired entries, all placeholder parity, 25/25 new keys referenced. Five actual candidate regex probes (partial coverage and four known fallback cases) passed synthetic input/capture checks; no runtime test claim. Four unit regression cases authored before implementation; existing Lexicon E2E expanded to preserve duplicate filter and revision across locale switch. NOT RUN. No native checkout; current environment github.com DNS resolution returned no address. No native RED/GREEN, TypeScript, Vitest, Playwright, build or independent review. No dependency, canonical schema, domain/application/adapter/controller, CI or main changes. Next: semantic positive/negative browser interaction source tests, targeted residual producer and route-specific evidence review and B06B source closure report; integrated native qualification remains a separate gate. Do not equate a clean heuristic with full localization.

## Scanned file inventory

- src/app/enrichment/page.tsx
- src/app/error.tsx
- src/app/exchange/page.tsx
- src/app/extraction/page.tsx
- src/app/layout.tsx
- src/app/library/page.tsx
- src/app/page.tsx
- src/app/phrasebank/page.tsx
- src/app/settings/page.tsx
- src/app/turkish/page.tsx
- src/app/writing-qa/page.tsx
- src/components/AiConnectionSettingsPanel.tsx
- src/components/AppHeader.tsx
- src/components/ChangeApprovalDialog.tsx
- src/components/ContextualHelp.tsx
- src/components/LocalModelInstallCard.tsx
- src/features/ai-session/AiSessionProvider.tsx
- src/features/document-context/DocumentContextProvider.tsx
- src/features/enrichment/EnrichmentWorkspace.tsx
- src/features/exchange/BackupPanel.tsx
- src/features/exchange/BackupRecoverySubPanels.tsx
- src/features/exchange/DataOperationsPanel.tsx
- src/features/exchange/DataOperationsSubPanels.tsx
- src/features/exchange/ExportWorkspace.tsx
- src/features/exchange/QualityInspectorPanel.tsx
- src/features/exchange/data-intake-copy.ts
- src/features/exchange/quality-inspector-copy.ts
- src/features/exchange/recovery-copy.ts
- src/features/extraction/AiReviewPanel.tsx
- src/features/extraction/CandidateTable.tsx
- src/features/extraction/DiscoverInspector.tsx
- src/features/extraction/DiscoverWorkspacePanels.tsx
- src/features/extraction/ExtractionWorkspace.tsx
- src/features/extraction/ProcessingLimitsPanel.tsx
- src/features/extraction/RankingControls.tsx
- src/features/extraction/ReviewGroupCard.tsx
- src/features/extraction/SourceContext.tsx
- src/features/extraction/SourceRetentionPanels.tsx
- src/features/extraction/StagedCurationCartPanel.tsx
- src/features/extraction/ai-review-copy.ts
- src/features/extraction/ai-scope-copy.ts
- src/features/extraction/candidate-quality-copy.ts
- src/features/global-search/DirectNavigationConfirmation.tsx
- src/features/global-search/GlobalSearchDialog.tsx
- src/features/global-search/GlobalSearchProvider.tsx
- src/features/global-search/terminology-search-copy.ts
- src/features/library/ConceptEditor.tsx
- src/features/library/ConceptGraphPanel.tsx
- src/features/library/ConceptRegister.tsx
- src/features/library/CurationPanel.tsx
- src/features/library/DuplicateReviewPanel.tsx
- src/features/library/ExpressionList.tsx
- src/features/library/FocusedConceptInspectionBanner.tsx
- src/features/library/LibraryWorkspace.tsx
- src/features/library/LibraryWorkspacePanels.tsx
- src/features/local-model/LocalModelProvider.tsx
- src/features/phrasebank/PhrasebankSecondaryTabPanels.tsx
- src/features/phrasebank/PhrasebankWorkspace.tsx
- src/features/phrasebank/PhrasebankWorkspacePanels.tsx
- src/features/phrasebank/phrasebank-copy.ts
- src/features/semantic-index/SemanticIndexProvider.tsx
- src/features/settings/SemanticIndexSettingsPanel.tsx
- src/features/settings/SettingsInformationPanel.tsx
- src/features/settings/SettingsWorkspace.tsx
- src/features/turkish/TurkishResultsPanels.tsx
- src/features/turkish/TurkishWorkspace.tsx
- src/features/turkish/turkish-result-copy.ts
- src/features/ui-locale/UiLocaleProvider.tsx
- src/features/ui-locale/ai-connection-copy.ts
- src/features/ui-locale/controller-notice-copy.ts
- src/features/ui-locale/retrieval-copy.ts
- src/features/ui-locale/scientific-workflow-copy.ts
- src/features/writing-qa/BilingualAlignmentPanel.tsx
- src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx
- src/features/writing-qa/QaTestFileInput.tsx
- src/features/writing-qa/WritingQaFindingsPanel.tsx
- src/features/writing-qa/WritingQaResultsPanels.tsx
- src/features/writing-qa/WritingQaWorkspace.tsx
- src/features/writing-qa/qa-finding-copy.ts
- src/features/writing-qa/qa-result-copy.ts
