# TF-CS-01 — Independent, evidence-led refactoring research assignment

Date: 2026-12-09
Status: Research-only assignment proposed by the Architect following the Owner's request for an independent Google AI Studio technical assessment before implementation.
Repository: Centaurioun/Scientific-Lexicon-App
Qualified product source: c4596377257f7ee20bae2d302445a5619e1f941b (native #138)
Latest measured source: aad6b6a39e3e02720b141651977bada038de66d4
Pre-assignment main: 7dd0ddd8d8c62447fd5cf39a6d03e791d40f4a10
Deliverable: `docs/product-research/05-codescene-post-hardening/CS-INDEPENDENT-REFACTORING-RESEARCH-REPORT.md`

## 1. Assignment and authority

Act as an independent technical researcher and architecture reviewer, not an implementation agent. The Owner wants your own evidence-based refactoring proposals for the specifically observed files and their directly relevant relationships. Analyze why the technical-debt signals exist, which complexity is essential, which is accidental, and which changes would genuinely improve maintainability without changing established behavior or undermining the scientific and canonical safeguards.

**Do not write or modify product code.** Do not add or modify tests, dependencies, configurations, package lock, schema, UI, generated artifacts or CI. Do not install tools, perform migrations, invoke live providers or process real user data. Do not implement a refactor, create a second implementation, start W1 or expand into a new full-repository research campaign. Your only intended workspace write is the English research report at the specified path. Read-only inspection of directly relevant source, types, callers, consumers, existing fixtures and tests is encouraged. Existing non-mutating checks may be used when necessary and genuinely supported; distinguish actual execution from inspection. No full suite rerun is required for this research. Do not claim native CI, Git access, independent agents or CodeScene access if unavailable.

The previously published W1 implementation dispatch and historical roadmap remain archival inputs, not instructions to execute in this research task. If implementation has not started, do not start it before the subsequent reconciled plan is explicitly dispatched by the Owner. If an earlier implementation session is already active, do not start a competing writer or overwrite uncommitted work: preserve the workspace and identify the actual state to the Owner before proceeding against a stable baseline.

The only implementation authority will be a later, separately reviewed and Owner-dispatched plan. Suggestions in your report are not authorization.

## 2. Independence and common baseline

1. First verify that the workspace contains the qualified product source (CS-A1a refactor present) and this assignment. AI Studio may not expose Git or SHA inspection; report the observable identity and any uncertainty rather than fabricating a SHA. If material product divergence exists, identify it and mark affected evidence stale; do not silently combine metrics from different versions.
2. Read AGENTS.md and the binding engineering, architecture and integrity contracts directly relevant to the selected source. Read `docs/decisions/ENGINEERING-DECISION-WORKFLOW.md`. Historical product decisions and mandatory invariants remain authoritative.
3. Use the neutral observations below as the common evidence packet. **During the independent first pass, do not deliberately consult or follow the Architect's proposed decomposition, priorities or W1 tasks in ANALYSIS-AND-REFINEMENT-ROADMAP.md or CS-W1-CANONICAL-PLANNING-AND-VALIDATION-DISPATCH.md.** Those documents are reserved for later comparison. If you have already seen them through prior context, disclose that exposure; independence is then best-effort, not blind. Do not ignore established safety decisions just to avoid anchoring.
4. Develop, challenge and record your own findings and proposals. Do not infer that the existing plan is right or wrong simply because it exists. Preserve the original independent report so the Architect can compare it with the earlier proposal. The next interaction will provide a separate synthesis/adjudication record.
5. Use relevant available Superpowers skills for brainstorming, architecture research, review and verification; apply the project's explicit Six-Cycle Iterative Refinement method. If skills or separate agents are not available, follow their equivalent reasoning procedure and state the limitation. Internal critique or multiple reasoning perspectives are useful, but are not independent agents or empirical validation.

This is targeted research of all 37 observed files. You may organize analysis into cohesive clusters and inspect nearby files only to establish actual relationships or constraints. Do not treat the cohort as an exhaustive defect inventory or turn neighboring dependency inspection into unbounded repository review.

## 3. Common CodeScene evidence — observation, not prescription

### 3.1 Measurement history and provenance

The Architect inspected 58 Owner-opened CodeScene tabs (43 distinct URLs after deduplication) for the initial investigation, including 37 distinct X-Ray file pages. Analysis job 8811443 was captured at 17:15 Europe/Istanbul on 2026-12-09. The selected file cohort has 61,134 reported CodeScene LoC. Eight files display integer scores 1 or 2 (19,689 LoC). This is a selected cohort, **not** an unbiased system sample, not the exact list of 18 recommended targets, and not evidence of a runtime defect in every file.

The second measurement compared ten opened views of jobs 8811443 and 8815675 at the same displayed health/coverage/filter ranges. Source links on the selected staging-promotion file pinned aece0d7ed90f06ac94c287868675de56ee156ff3 and aad6b6a39e3e02720b141651977bada038de66d4 respectively. The former is the pre-CS-A1a source; the latter includes the qualified CS-A1a product source and report reconciliation. Current research assignment changes documentation only.

| Metric | Before pilot (8811443, 17:15) | After pilot (8815675, 20:48) |
|---|---:|---:|
| System-map health | 6.26 | 6.23 |
| Rounded dashboard health | 6.2 | 6.2 |
| Hotspot health | 6.9 | 6.9 |
| Files analyzed | 480 | 480 |
| Dashboard analyzed LoC | 182,635 | 183,378 |
| Recommended targets | 18 | 18 |
| Impacted files | 52 | 52 |
| Red/yellow/green code (%) | 22.8 / 56.6 / 20.5 | 22.9 / 56.6 / 20.4 |
| Hotspot share/development effort (%) | 1.3 / 10.3 | 1.3 / 10.3 |
| File-level temporal coupling entities | 47 | 47 |
| staging-promotion.ts health (map) | 1.55 | 1.11 |
| staging-promotion.ts analyzed LoC | 4,259 | 4,600 |
| staging-promotion.ts friction | 11% | 14% |
| staging-promotion.ts commits in displayed window | 5 | 6 |

Links:
- https://codescene.io/projects/88667/jobs/8811443/results
- https://codescene.io/projects/88667/jobs/8815675/results
- https://codescene.io/projects/88667/jobs/8811443/results/code/biomarkers
- https://codescene.io/projects/88667/jobs/8815675/results/code/biomarkers

No direct CodeScene connection is required in Studio. The packet supplies the observed values; do not pretend to retrieve current proprietary data or predict exact new scores.

### 3.2 Selected 37-file register (job 8811443, historical)

The rows below are the complete observed selected cohort, transcribed from the preserved X-Ray evidence register with the prior proposed work-package column removed. X-Ray text frequently displays integer scores even when the map/biomarker page exposes a different precise decimal. Preserve these display distinctions. Function tuple = analyzer-reported LoC / complexity / displayed change frequency. These are selected high-impact rows, not a complete function listing. Component aggregates and top-level-context rows are analyzer constructs, not single semantic functions or additive counts. Zero displayed changes does not prove no history. Historical LoC is analyzer LoC, not physical source lines. The current source must be inspected independently.

| ID | File (X-Ray link) | Score as exposed | File LoC | Selected function evidence |
|---|---|---:|---:|---|
| F01 | [src/adapters/documents/markdown.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fadapters%2Fdocuments%2Fmarkdown.ts) | 3 | 532 | scanInlineExclusions 305/86/2; parseMarkdownDocument 181/34/2 |
| F02 | [src/adapters/storage/review-inbox-store.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fadapters%2Fstorage%2Freview-inbox-store.ts) | 1 | 1,656 | isPendingRowValid 64/50/1; isReceiptValid 73/46/1; validateAndBuildPersistedSavedEvaluation 203/37/0; isBatchReceiptValid 31/28/1; DexieReviewInboxStore.writeReceiptsAndProposals 185/26/1; InMemoryReviewInboxStore.writeReceiptsAndProposals 143/20/1; DexieReviewInboxStore.read 118/21/1 |
| F03 | [src/adapters/storage/staging-collections-store.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fadapters%2Fstorage%2Fstaging-collections-store.ts) | 1 | 3,241 | validateAndBuildAllowlistedCollection 634/162/2; validateSourceReceiptAllowlist 231/77/1; DexieStagingCollectionsStore.readAll 242/66/2; validateDecisionAllowlist 229/58/1; DexieStagingCollectionsStore.saveCollection 196/23/3; DexieStagingCollectionsStore.restoreCollections 168/22/3; InMemoryStagingCollectionsStore.enableSavedModeWithCollections 72/10/3 |
| F04 | [src/application/discover-ai-review.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fdiscover-ai-review.ts) | 3 | 1,691 | retrieveRelevantLexiconContextForGroupsWithSummary (top-level context) 146/34/1; scored 108/27/0; resolveDiscoverAiReviewScope 100/24/1; mergeEvaluatedDiscoverAiReviews 43/18/0; buildDiscoverAiReviewPacketPlan 134/14/3; computeAiReviewCoverageSummary 107/16/3; buildLocalHeuristicAiReviewResponse 96/10/2 |
| F05 | [src/application/extraction.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fextraction.ts) | 5 | 405 | analyzeText 214/30/8; S1CandidateGenerator.generate 100/26/3 |
| F06 | [src/application/hybrid-retrieval.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fhybrid-retrieval.ts) | 3 | 1,349 | retrieveHybridMatches 445/87/1; buildRetrievalCandidatesFromLibrarySnapshot 114/25/0; buildRetrievalCandidatesFromPhrasebank 98/24/1; buildStructuredEmbeddingInputsFromCandidates 89/23/1 |
| F07 | [src/application/phrasebank-discovery.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fphrasebank-discovery.ts) | 3 | 1,031 | buildFilteredPhrasebankCandidates 181/61/0; retrievePhrasebankContextualMatches 266/49/0; searchPhrasebank 103/41/1; extractBoundedLocalNgramCandidates 153/29/1 |
| F08 | [src/application/review-inbox.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Freview-inbox.ts) | 3 | 962 | projectSharedReviewInbox 298/92/1; filterSharedReviewInboxItems 61/48/0; reconcileInboxReceiptsWithSnapshot 175/41/3; applyCommittedBatchToReceipt 113/23/1 |
| F09 | [src/application/shared-terminology-review.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fshared-terminology-review.ts) | 1 | 2,265 | planSharedReviewCanonicalApplication 816/111/3; makeProposal 288/61/1; verifyProtectedScientificNotation 95/35/1; matchDecisionMemoryAdvisory 53/26/0 |
| F10 | [src/application/staging-ai-review.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fstaging-ai-review.ts) | 2 | 1,512 | buildSharedReviewEvaluationsFromStagingReview.addFieldProposal 211/75/1; selectStagingAiReviewScope 174/33/1; buildStagingAiReviewPacketPlan 261/27/0; buildSharedReviewEvaluationsFromStagingReview (top-level context) 87/24/1 |
| F11 | [src/application/staging-promotion.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fstaging-promotion.ts) | 1 (map 1.55) | 4,259 | buildStagingPromotionPlan 863/95/3; verifyStagingPromotionPlanApproval 231/57/1; isExistingStagingReceiptFullyVerified 99/25/1; resolveHumanSelectedFieldValue 60/23/2; reconcileStagingPromotionWithCanonicalSnapshot 126/13/4; recoverPendingPromotionManifestFromSnapshot 128/18/2; commitAuthorizedProposalUnderLock 180/20/1; prepareBatchProposalUnderLock 149/14/0; verifyRecordedStagingPromotionStatusAgainstSnapshot 90/23/0; validateLiveAuthoritativeCollection 105/23/1; approveStagingPromotionPlan 94/12/1; isStagingBackupProofValidForPlan 39/17/1 |
| F12 | [src/application/staging-reconciliation.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fstaging-reconciliation.ts) | 3 | 1,362 | reconcileStagingCollection 674/162/1; buildFieldDiffsForConcept 235/58/0; projectStagedRowToSharedReviewTarget 120/16/1; getRowMatchKeys 14/10/0 |
| F13 | [src/application/writing-qa-bilingual.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fwriting-qa-bilingual.ts) | 3 | 1,218 | runBilingualConsistencyQaCheck 991/133/4; findTurkishCaseInsensitiveLexicalMatches 68/18/1; normalizeNumericSurface 67/18/1; extractNumericTokens 41/16/2 |
| F14 | [src/application/writing-qa-editorial.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fwriting-qa-editorial.ts) | 3 | 693 | runEditorialAndPhraseQaCheck 370/94/1; mapHeadingTextToSectionScope 95/51/0; loadWp06PolicyFromWorkspace 89/7/0 |
| F15 | [src/features/enrichment/enrichment-controller.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fenrichment%2Fenrichment-controller.ts) | 3 | 933 | EnrichmentSessionController.approveAndApplyCommit 234/59/1; offerPreCommitBackup 67/20/0; uploadSyntheticResponseFile 61/12/1; simulateResponses 56/12/1 |
| F16 | [src/features/enrichment/EnrichmentWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fenrichment%2FEnrichmentWorkspace.tsx) | 3 | 1,500 | EnrichmentWorkspace 1520/146/13 (component aggregate) |
| F17 | [src/features/exchange/data-operations-controller.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fexchange%2Fdata-operations-controller.ts) | 2 | 1,396 | DataOperationsSessionController.approveAndApply 400/78/2; buildProposal 256/63/2; offerPreCommitBackup 130/33/1; stageUploadedFile 62/20/2 |
| F18 | [src/features/exchange/DataOperationsPanel.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fexchange%2FDataOperationsPanel.tsx) | 5 | 1,009 | DataOperationsPanel 970/136/8; decodeLanguageUseOption 8/7/0 |
| F19 | [src/features/exchange/StagingCollectionsWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fexchange%2FStagingCollectionsWorkspace.tsx) | 2 | 3,829 | StagingCollectionsWorkspace 3841/610/0 (component aggregate; analyzer attribution limitation) |
| F20 | [src/features/exchange/StagingPromotionAndAiPanel.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fexchange%2FStagingPromotionAndAiPanel.tsx) | 3 | 2,367 | StagingPromotionAndAiPanel 2342/381/4 (component aggregate) |
| F21 | [src/features/extraction/ai-review-controller.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fextraction%2Fai-review-controller.ts) | 6 (map 6.04) | 809 | DiscoverAiPlanExecutionController.execute 423/66/8; reduceAiReviewLedger 104/21/2; summarizeAiReviewLedger 61/16/1; isExecutionStillValid 42/12/3 |
| F22 | [src/features/extraction/AiReviewPanel.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fextraction%2FAiReviewPanel.tsx) | 4 (biomarker 4.036969521509208) | 2,351 | runControlledExternalPlan 186/42/2; handleImportResponseJson 158/30/6; handlePrepareLocalSemanticContext 94/29/1; handleRunLocalPrioritizer 90/14/7; handleCopyProviderPrompt 15/10/3 |
| F23 | [src/features/extraction/CandidateTable.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fextraction%2FCandidateTable.tsx) | 7 | 908 | CandidateTable (top-level context) 249/31/9; CandidateTable.renderOccurrenceRow 250/30/4 |
| F24 | [src/features/extraction/DiscoverInspector.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fextraction%2FDiscoverInspector.tsx) | 5 | 875 | DiscoverInspector 858/105/10 |
| F25 | [src/features/extraction/ExtractionWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fextraction%2FExtractionWorkspace.tsx) | 4 (biomarker 4.232990468166825) | 2,472 | ExtractionWorkspace.handleApproveAndSave 180/31/8; handleAnalyze 100/17/10; top-level context 185/16/33; handleFileChange 52/13/10 |
| F26 | [src/features/global-search/GlobalSearchProvider.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fglobal-search%2FGlobalSearchProvider.tsx) | 3 | 820 | GlobalSearchProvider 782/160/7 (component aggregate) |
| F27 | [src/features/library/LibraryWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Flibrary%2FLibraryWorkspace.tsx) | 5 (biomarker 5.844700558297816) | 1,240 | LibraryWorkspace.handleApproveAndSave 201/36/3; handleRunLexiconSemanticSearch 61/17/0; top-level context 153/15/1; handleProposeCanonicalBatches 34/6/2 |
| F28 | [src/features/library/SavedLexiconAiReviewPanel.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Flibrary%2FSavedLexiconAiReviewPanel.tsx) | 3 | 2,384 | SavedLexiconAiReviewPanel 2374/384/1 (component aggregate) |
| F29 | [src/features/local-model/local-model-installer.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Flocal-model%2Flocal-model-installer.ts) | 3 | 1,301 | LocalModelInstallationController.installOrRepair 382/69/1; downloadSingleEntry 120/36/0; cancelActiveOperation 83/30/2; initializeCheck 84/16/1; buildBaseState 65/13/2; describeInstallStatusLabel 34/14/2 |
| F30 | [src/features/local-model/transformers-embeddinggemma2.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Flocal-model%2Ftransformers-embeddinggemma2.ts) | 2 | 1,531 | LocalModelInferenceController.ensureLoaded 389/81/0; embedTextBatch 204/41/0; partitionPromptsIntoTokenSafeBatches 85/19/0; formatEmbeddingPrompt 54/16/0; validateModelInstanceWithProbe 86/11/0 |
| F31 | [src/features/phrasebank/PhrasebankWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fphrasebank%2FPhrasebankWorkspace.tsx) | 3 | 1,763 | PhrasebankWorkspace 1760/132/13; parseLanguageOption 8/7/0 |
| F32 | [src/features/semantic-index/semantic-index-coordinator.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fsemantic-index%2Fsemantic-index-coordinator.ts) | 3 | 1,945 | SemanticIndexCoordinator.reconcileWithCanonical 450/90/1; indexDiscoverSessionGroups 207/38/0; buildBoundedStsVectorsForConcepts 158/22/0; buildCollectionCountsFromMap 53/9/0 |
| F33 | [src/features/ui-locale/locale-catalog.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fui-locale%2Flocale-catalog.ts) | 9 (biomarker 9.6882083290695) | 5,721 | getWorkspaceDestination / translate / normalizeUiLocale are tiny; Excess Data Declarations at file level |
| F34 | [src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fwriting-qa%2FContextualLlmAdvisoryPanel.tsx) | 4 | 1,237 | ContextualLlmAdvisoryPanel 1203/215/9 (component aggregate) |
| F35 | [src/features/writing-qa/WritingQaWorkspace.tsx](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Ffeatures%2Fwriting-qa%2FWritingQaWorkspace.tsx) | 5 (biomarker 5.001974926168563) | 1,139 | WritingQaWorkspace 1090/117/16; HighlightedTextBox 39/6/1 |
| F36 | [src/server/siwc/siwc-runtime.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fserver%2Fsiwc%2Fsiwc-runtime.ts) | 4 | 1,089 | validateIdToken 50/34/0; ensureFreshSiwcCredentials 75/23/2; tokenValues 23/20/0; finishSiwcAuthorization 97/16/3; fetchSiwcModels 34/9/2 |
| F37 | [tests/e2e/tf-ou01-localization-coverage.spec.ts](https://codescene.io/projects/88667/jobs/8811443/results/files/hotspots?file-name=Scientific-Lexicon-App%2Ftests%2Fe2e%2Ftf-ou01-localization-coverage.spec.ts) | 10 (biomarker 10.0) | 339 | Low Overall Code Complexity; localization and scientific identity coverage; no target smell identified |

The staging-promotion row above is intentionally historical. For the post-pilot comparison use §3.1 and §3.3. The other files' individual latest X-Ray pages were not all reopened after the pilot; do not manufacture updated values. The six matched biomarker files retain the same scores and LoC in the latest comparison: AiReviewPanel 4.036969521509208 / 2351; ExtractionWorkspace 4.232990468166825 / 2472; WritingQaWorkspace 5.001974926168563 / 1139; LibraryWorkspace 5.844700558297816 / 1240; locale-catalog 9.6882083290695 / 5721; localization E2E 10 / 339.

Additional observations:
- ai-review-controller.ts map: 6.04, 809 LoC, 11 commits/year, 12% friction (initial analysis).
- ExtractionWorkspace: internal temporal coupling between top-level context and handleAnalyze reported 46%, average revisions 2, similarity 20%, logical proximity 12. The other selected X-Ray pages displayed no significant internal temporal coupling/structural recommendation; that does not establish absence of functional coupling.
- Architecture components were not configured; component local opportunities were not enabled. The displayed full-health/full-coverage filters are not measurements of actual coverage. The complete 18-file recommendation roster, per-view M01–M06 scores, exact analyzer configuration/version parity, actual monetary cost and coverage were not available. Do not infer them.

### 3.3 CS-A1a pilot and the unresolved question

In the qualified source, verifyAndDeriveCanonicalStagingBatchAttribution went from 882 physical lines to a 40-line orchestrator with 18 private helpers. Total physical file length went from 4600 to 4974. Native qualification #138 on c4596377257f7ee20bae2d302445a5619e1f941b passed 138/138 unit files, 736/736 unit tests, 123/123 E2E tests, 4/4 dependency gates, 2/2 performance cases, typecheck, build, audit and lock/source integrity. These are historical verified synthetic qualification results, not an all-input equivalence proof or current Studio execution.

The new X-Ray lists the orchestrator as LoC 40, complexity 2, displayed changes 0. The old X-Ray did not separately list this function; no numeric baseline complexity delta can be claimed. The new X-Ray also shows:

| Function | Reported LoC / complexity / changes |
|---|---|
| finalizeCanonicalStagingAttribution | 148 / 36 / 0 |
| verifyCreatedStagedRowAgainstTrustedPayload | 89 / 36 / 0 |
| verifyCreatedStagedRowAgainstImmutableSnapshot | 82 / 29 / 0 |
| verifyEnrichedStagedRowAgainstTrustedPayload | 51 / 26 / 0 |
| deriveAddExpressionOpAttribution | 90 / 21 / 0 |
| verifyDerivedStagingRowsHistoricalProof | 74 / 20 / 0 |
| verifyEnrichedStagedRowHistoricalContent | 59 / 20 / 0 |
| prepareCanonicalStagingAttributionEvidence | 70 / 13 / 0 |
| deriveHomonymCurationDecisionOpAttribution | 42 / 13 / 0 |
| deriveCreateConceptOpAttribution | 54 / 12 / 0 |
| verifyEnrichedStagedRowAgainstImmutableSnapshot | 29 / 11 / 0 |
| verifyCreatedStagedRowHistoricalContent | 54 / 10 / 0 |
| deriveUpdateConceptMetadataOpAttribution | 46 / 8 / 0 |
| aggregateDerivedAttributionsByRow | 28 / 6 / 0 |
| buildStagingPromotionPlan | 863 / 95 / 3 |
| verifyStagingPromotionPlanApproval | 231 / 57 / 1 |
| isExistingStagingReceiptFullyVerified | 99 / 25 / 1 |
| resolveHumanSelectedFieldValue | 60 / 23 / 2 |
| reconcileStagingPromotionWithCanonicalSnapshot | 126 / 13 / 4 |
| recoverPendingPromotionManifestFromSnapshot | 128 / 18 / 2 |
| commitAuthorizedProposalUnderLock | 180 / 20 / 1 |
| prepareBatchProposalUnderLock | 149 / 14 / 0 |

Links:
- https://codescene.io/projects/88667/jobs/8815675/results/files/hotspots?file-name=Scientific-Lexicon-App%2Fsrc%2Fapplication%2Fstaging-promotion.ts
- https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48356451719

Function-level concentration decreased in the extracted orchestrator while file-level health fell 1.55 → 1.11 and friction rose. The causal contribution of added code, remaining complexity, analyzer behavior and history is unproven. Consider multiple explanations, inspect the actual implementation, and distinguish testability/auditability improvements from measured CodeScene improvement. Do not undo a qualified refactor solely to recover a metric. Equally, do not prescribe more helper extraction or file moves solely because the pilot passed tests.

## 4. Required research questions

For every F01–F37, inspect the relevant source and explain what responsibility it owns, how it relates to neighboring modules, why the observed smell might occur, and whether action is justified. Distinguish a true defect (requires evidence/reproduction), intentional essential complexity, accidental control/data complexity, design/dependency problem, low-risk maintainability issue, measurement limitation, and justified no-change. High scores and high line counts alone are not grounds for change.

Investigate across files, not merely within them:
- Draw a source-grounded dependency/authority map: imports, call direction, data ownership, state transitions, persistence boundaries, consumers of public exports and actual shared helpers. Distinguish static dependency, semantic contract, runtime coordination and observed temporal coupling. Do not invent co-change percentages.
- Identify patterns repeated in multiple files. For each proposed reuse, compare preconditions, ordering, null/omitted semantics, authority, side effects, data provenance, failure policy and revision/digest constraints. Superficially similar code can implement different security or scientific contracts. State when **not** to unify.
- Identify concrete simplification opportunities: redundant passes/conditions, avoidable nesting, mixed responsibilities, excessively wide input contracts, mutable context or data flow, repeat construction/validation, inappropriate side-effect placement, unclear types, hidden control transitions and actual coupling. Distinguish conceptual simplification from merely transferring complexity.
- For the staging promotion family, explicitly assess the qualified CS-A1a design, planner, approval verifier, attribution, receipt recovery and executor boundaries. Assess which proof and validation stages can be independent, without prescribing that any particular module must be split.
- For storage and Inbox, trace validation/reconstruction and retention/recovery contracts, including Dexie vs RAM. For scientific QA, preserve span/notation identity and failure order. For workspace/controller files, evaluate state ownership and rendering/side-effect boundaries. For retrieval and local/provider runtime, consider ordering, coverage, model identity, consent, failure and security.
- Compare alternatives for each consequential recommendation: leave as-is, local simplification, cohesive decomposition, reuse of an existing helper/contract or another evidenced design. A complete rewrite is not a default option; justify it against safer alternatives if proposed. No new dependency, schema or policy is authorized.
- Identify cases where a CodeScene score might improve while real complexity or regression risk grows, and cases where an intentional safety check should remain despite a smell. Propose measurable acceptance beyond Code Health.

Read direct related tests and contracts before proposing edits. Cite exact source paths, symbols and current line ranges or another unambiguous locator. Record whether each claim is confirmed by source, supported hypothesis, metric observation only, or unverified. For significant risks identify existing discriminating tests and missing characterization cases. Do not write the tests now.

## 5. Non-negotiable boundaries

These are established product constraints, not proposed refactoring solutions. Verify their actual application in relevant source:
- TermForge is a local-first bilingual scientific terminology and academic writing workbench. Preserve canonical v2 authority, frozen legacy reader/recovery, explicit human change approval, exact payload/digest/generation/revision, CAS/locks, genuine backup proof, audit and provenance. All canonical writes use proposeChange → approveChange → applyChange. Preserve operation ordering and <=250 actual operations per atomic batch, dependency bundles, partial outcomes and unresolved states. No unconsented replay, auto-link, auto-apply, silent fallback, hidden write or global atomicity claim.
- Keep canonical, staging, Review Inbox, Phrasebank, temporary and derived stores separate. Preserve staging's five layers, immutable original and approved final distinction, RAM-only defaults, opt-in persistence, retention limits, actual backup/recovery and stale/unknown behavior. No raw provider prompt/response/token/manuscript/query-vector persistence or new telemetry.
- Preserve original scientific strings, Unicode, case and original half-open UTF-16 spans (e.g. p53/P53, Co/CO, CD4+/CD4++, TNF-α, mRNA/MRNA, pH/Ph, Fe2+/Fe3+, İ/I/ı/i). Similarity, advisory QA and AI output are not scientific truth. No unapproved content normalization or automatic correction.
- Preserve route behavior, EN/TR locales and separate scientific input semantics, consent and provider lifecycle, cancellation, coverage, retry/unknown outcomes, local model identity and explicit installation, existing dependency/version/schema constraints.
- No G1 DOCX/PDF qualification, real-data G4 readiness, scientific G5 establishment, release G6 approval, live-provider success or R4 authorization may be inferred from refactoring or synthetic tests. No scope expansion, new provider use, or production changes in this research.

A recommendation that would alter these boundaries must be identified as a separate material design change requiring explicit Owner authority, not included in a behavior-preserving refactor.

## 6. Report structure and acceptance

Create the single English Markdown deliverable named in the header. Preserve it as the independent first-pass record. Include:

1. **Executive assessment:** root-cause synthesis, strongest proposals, justified no-change items, major uncertainty and priority. Explicitly state your assessment of the pilot and whether its remaining problem is local, file-wide, architectural, measurement-related or mixed. Distinguish confirmed facts from hypotheses.
2. **Evidence and method:** inspected source identity; all relevant skills actually available/used; data sources, analysis gaps, prior exposure to Architect proposals, tools actually executed, and actual limits. Report any incomplete inspection instead of claiming completeness.
3. **File coverage matrix F01–F37:** path, observed baseline metric, inspected symbols/relationships, finding IDs, current assessment, priority, evidence confidence, recommended action or no-change and reason. Mark each INSPECTED / PARTIAL / BLOCKED. Do not confuse "observed in CodeScene" with "inspected current source." Account for all 37 IDs, including healthy files and test files.
4. **Cross-file analysis:** cohesive responsibility clusters, actual dependency/ownership map, duplicate-vs-distinct policy comparison, cycles or coupling supported by source, and potential impact of changing shared interfaces. Each link to a non-cohort file must have a direct reason and source locator. Identify reusable existing mechanisms; do not propose a universal abstraction by default.
5. **Prioritized proposals:** stable IDs STUDIO-RF-001 onward. Each substantial proposal must provide:
   - problem and exact evidence (file/symbol/lines; historical metric labeled separately);
   - alternatives, including no change, and rationale;
   - proposed boundaries, affected files/interfaces/dependencies and concrete logic simplification (conceptual only; no implementation patch);
   - invariants, risks, likely failure modes, protected operations, rollback/stop conditions;
   - existing regression coverage plus missing characterization cases with exact test path where identified;
   - expected qualitative impact on readability, decision complexity, module cohesion, change amplification, and maintainability; measurable acceptance criteria (exact payload/receipt/order parity where applicable), possible score tradeoffs, qualitative effort S/M/L and confidence. Do not claim measured savings, exact future complexity, future CodeScene score or guaranteed improvement without evidence.
6. **Independent execution recommendation:** order and group accepted candidate proposals into a finite number of coherent waves with dependencies, independently testable internal checkpoints and one cumulative handoff per wave. Recommend what to hold/defer, including stable or sensitive code. The Owner does not want to manually select files or re-run CodeScene after each checkpoint. No execution authorization.
7. **Six-Cycle challenge:** document concrete findings/changed decisions for intent/scope, architecture/semantics, evidence/reuse, failure/integrity, efficiency/delivery, challenge/reconcile. Actively challenge at least the assumptions that a large file is necessarily a problem, similarity implies safe reuse, small helpers guarantee improved maintainability, and a lower score proves a defect. Reconcile contradictions and note issues that require Owner decisions. Self-critique is not a claim of independent subagents.
8. **Completion manifest:** report path, inspected/partial/blocked counts, proposal counts, covered and deferred scope, exact workspace changes (research Markdown only), uncertainties, and clear research-only status.

Work through the selected clusters without asking the Owner to approve each file. If the environment or context limit prevents complete coverage, persist actual completed findings and the precise remaining scope in the report; never invent inspection. Stop after research. Do not implement anything or start another wave.

## 7. Subsequent review protocol (informational, not part of this task)

After the Owner syncs the research report, the Architect will verify the source, claims and scope, retain the original Studio report, and write a separate synthesis/adjudication record. It will compare Studio's independently developed proposals against the historical Architect proposals and test evidence, with explicit ACCEPT / ADAPT / REJECT / HOLD / NEEDS-EVIDENCE dispositions. Neither model's opinion is automatically privileged; agreement is not proof, disagreement is not a voting problem. New behavior changes require separate authorization.

Only after reconciliation and Owner approval will the Architect prepare a revised finite implementation dispatch. In that later session Studio will read its own preserved report, the synthesis and approved tasks, challenge any unresolved technical contradiction before implementation, and execute only authorized work. Do not repeatedly re-research the whole cohort between waves. Preserve one writer, independent local checkpoints, native exact-head qualification and sparse meaningful CodeScene comparisons.

The earlier W1 proposal is paused for new dispatches pending this research/reconciliation; this document is not a command to cancel any already-running workspace operation or alter source. No automatic approval of W1–W4.

## 8. Provenance and limits of this assignment

Prepared from the existing preserved 37-file X-Ray register, the latest paired 10-tab comparison and the qualified CS-A1a source/reports. The numeric rows are observations, not remeasured here. Previous roadmap classifications are intentionally excluded from the independent first-pass register; prior documents remain preserved. The Architect has not performed new product implementation, test execution, new CodeScene measurement or independent agent dispatch in preparing this assignment. The new docs-only commit may supersede a redundant docs-only CI run through the existing workflow; the exact product qualification remains #138, not a claim of a new run passing.
