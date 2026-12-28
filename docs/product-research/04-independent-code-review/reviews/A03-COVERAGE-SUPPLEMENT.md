# A03 Coverage Supplement — scientific and linguistic paths

**Reviewed source:** `4fad756f14d5707373eb25423456544c89708982`

**Purpose:** expand the A03 source and test inventory. This supplement does not modify or supersede A03.

**Evidence boundary:** static source and test inspection only. No runtime reproduction, test execution, real manuscript, or live AI/provider access.

## Coverage approach

I used `trail ask` before source inspection and `trail skeleton` to inventory API surfaces in the scoped domain, application and adapter files. Core decision paths were then read at the relevant source ranges alongside associated synthetic unit tests. This is not a full line-by-line review of every feature UI or every caller. The inventories below distinguish substantive source review from API/structure skim so the coverage claim remains bounded.

### Substantive source review

| Area | Source inspection | Associated tests inspected |
|---|---|---|
| Canonical term identity, expression/assertion protection | `src/domain/schema.ts:632-832,1021-1032`; `src/application/writing-qa-terminology.ts:290-325,385-468,681-755` | `tests/unit/writing-qa-terminology.test.ts`; `tests/unit/writing-qa-oracle.test.ts`; `tests/unit/block01-b1-07-bilingual-and-abbreviations.test.ts` |
| Exact occurrence matching, homonym aggregation, boundaries, document eligibility | `src/adapters/matching/registered-matcher.ts:73-163,188-264`; `src/domain/extraction.ts:96-159`; `src/domain/document-input.ts:296-423` | `tests/unit/matcher.test.ts`; `tests/unit/extraction.test.ts`; `tests/e2e/matcher-browser.spec.ts` (test source only) |
| Markdown segmentation and exclusions | `src/adapters/documents/markdown.ts:422-602`; `src/domain/document-input.ts:362-423` | `tests/unit/block01-b1-09-academic-markdown.test.ts`; `tests/unit/document-input.test.ts`; `tests/unit/writing-qa-terminology.test.ts` |
| Bilingual writing QA (terminology, numbers, placeholders, Turkish lexical advisory) | `src/application/writing-qa-bilingual.ts:81-151,185-252,322-475,999-1085` | `tests/unit/writing-qa-bilingual.test.ts`; `tests/unit/bilingual-alignment.test.ts` |
| Turkish tokenization, exact matching, suffix hypotheses and unknown discovery | `src/application/turkish-tokenizer.ts:46-138`; `src/application/turkish-engine.ts:42-196`; `src/application/turkish-morphology.ts:1003-1170`; `src/application/turkish-discovery.ts:18-30,111-230` | `tests/unit/turkish-tokenizer.test.ts`; `tests/unit/turkish-engine.test.ts`; `tests/unit/turkish-morphology.test.ts`; `tests/unit/turkish-discovery.test.ts`; `tests/unit/block01-b1-05-turkish-morphology-v2.test.ts` |
| Candidate quality and ranking semantics | `src/application/candidate-quality.ts:357-365,372-717,724-830,961-979`; `src/application/ranking.ts:110-195` | `tests/unit/scientific-candidates.test.ts`; `tests/unit/tf-ou01-candidate-quality-copy.test.ts`; `tests/unit/ranking.test.ts` |
| Enrichment task selection and source evidence framing | `src/application/enrichment-tasks.ts:12-120`; `src/adapters/sources/synthetic-source-adapter.ts:36-64,202-344` | `tests/unit/enrichment-tasks.test.ts`; `tests/unit/enrichment-planner.test.ts` |
| Phrasebank lexical/dense retrieval and eligibility | `src/application/phrasebank-discovery.ts:540-623,648-913`; `src/application/semantic-similarity.ts:131-180` | `tests/unit/phrasebank-discovery.test.ts`; `tests/unit/fc06-semantic-contract-and-retrieval.test.ts`; `tests/unit/fc06-incremental-semantic-index.test.ts` |
| Writing QA policy/advisory orchestration and reporting boundaries | `src/application/writing-qa-engine.ts:60-529`; `src/application/writing-qa-editorial.ts:70-164,234-365,392-761`; `src/application/writing-qa-export.ts:35-69,71-291` | `tests/unit/writing-qa-engine.test.ts`; `tests/unit/writing-qa-editorial.test.ts`; `tests/unit/writing-qa-domain.test.ts`; `tests/unit/writing-qa-oracle.test.ts` |

### API/structure skim only

The following scoped files received Trail skeleton/API inventory and targeted cross-reference checks, not a comprehensive statement-by-statement review:

- Domain: `src/domain/candidate-evidence.ts`, `document-input.ts`, `extraction.ts`, `phrasebank.ts`, `phrasebank-persistence.ts`, `phrasebank-portable.ts`, `schema-v1.ts`, `semantic-embeddings.ts`, `source-registry.ts`, `turkish-analysis.ts`, `writing-qa.ts`, `writing-qa-advisory.ts`, and the synthetic phrasebank/Turkish/writing-QA fixture modules.
- Application: `src/application/concept-graph.ts`, `document-input.ts`, `document-session-context.ts`, `enrichment-planner.ts`, `extraction.ts`, `extraction-chunked.ts`, `phrasebank-export.ts`, `phrasebank-session.ts`, `scientific-candidates.ts`, `semantic-similarity.ts`, `shared-terminology-review.ts`, `saved-lexicon-review.ts`, `turkish-export.ts`, `writing-qa-context-retrieval.ts`, and `writing-qa-grouping.ts`.
- Adapters: `src/adapters/nlp/extraction.worker.ts`, `src/adapters/nlp/wink-core.ts`, `src/adapters/nlp/wink-engine.ts`, and `src/adapters/storage/derived-semantic-index.ts`.
- Feature ownership: `src/features/enrichment/EnrichmentWorkspace.tsx` and `enrichment-controller.ts`; extraction workspace, candidate and source panels/controllers; phrasebank workspace, panels and controller; Turkish workspace/controller/results; writing-QA workspace/controller/panels/advisory; semantic-index provider/coordinator/types. These were scoped from `rg --files` and feature-owned components in Trail results; only core flow definitions and scientifically material contracts were opened, not every UI branch.

Associated test inventory located by name included `tests/unit/{bilingual-alignment,block01-b1-05-turkish-morphology-v2,block01-b1-07-bilingual-and-abbreviations,block01-b1-08-locale-phrasebank-sections,block01-b1-09-academic-markdown,document-input,enrichment-planner,enrichment-tasks,extraction,fc06-incremental-semantic-index,fc06-semantic-contract-and-retrieval,fc08b-phrasebank-studio-workflows,fir-r6-semantics,matcher,phrasebank-discovery,phrasebank-domain,phrasebank-portable,phrasebank-session,r2-r4-extraction-and-bulk,r5-studio-and-phrasebank,scientific-candidates,tf-ou01-candidate-quality-copy,tf-ou01-phrasebank-ai-scope-copy,turkish-analysis-domain,turkish-discovery,turkish-engine,turkish-export-privacy,turkish-morphology,turkish-oracle,turkish-tokenizer,writing-qa-bilingual,writing-qa-controller,writing-qa-domain,writing-qa-editorial,writing-qa-engine,writing-qa-oracle,writing-qa-terminology}.test.ts` and E2E test source for matcher, extraction, enrichment, phrasebank, writing QA, Turkish and semantic interaction. Listing a test does not mean it was run or exhaustively read.

## Additional evidence and finding/refutation outcome

### Numeric bilingual QA: locale ambiguity confirmed as a bounded gap

`extractNumericTokens` receives only text, parsed document and placeholder spans (`src/application/writing-qa-bilingual.ts:113-141`); `normalizeNumericSurface` receives no language/locale and only rewrites commas to dots (`:105-110`). The paired pipeline then joins solely by normalized key (`:999-1022`). The public bilingual input does carry `sourceLanguage` and `targetLanguage` (interface at `:42-49`, processing at `:336-405`), but those language values are not supplied to numeric interpretation. The current synthetic positive covers EN `0.05` ↔ TR `0,05`, and the negative covers `42` ↔ `24` (`tests/unit/writing-qa-bilingual.test.ts:127-139,178-183,247-255`).

This supports only the corrected A03-1 concern: locale-dependent readings of an ambiguous identical spelling such as EN `1,000` vs TR `1,000` are not surfaced for review. The prior punctuation-swapped example EN `1,000` vs TR `1.000` was wrong for the stated conventional locales and is withdrawn. This is a source-inferred Medium concern; no test was executed and no runtime result is claimed. No additional numeric finding is added here.

### No additional High/Medium finding established in the expanded paths

- Registered matching keys patterns by exact source string and preserves distinct expression/concept IDs at one span; multiple concept IDs become an unresolved ambiguous occurrence, not an automatic merge (`src/adapters/matching/registered-matcher.ts:73-86,129-158`). Boundary checking and Markdown exclusions are applied before collection (`:227-246`). This refutes the concern that the inspected exact matcher silently case-folds gene/protein symbols or merges same-surface homonyms.
- Turkish morphology operates on selected canonical expressions and emits a separate hypothesis object. Symbol apostrophe forms are explicitly skipped; only lexical classes enter suffix evaluation (`src/application/turkish-morphology.ts:1111-1150`). The engine labels itself limited deterministic heuristic, not a complete analyzer, and lists expected false negatives (`src/application/turkish-engine.ts:42-47`). Existing boundedness/limitations are deliberate, not a defect claim.
- Unknown Turkish candidate discovery is capped by token n-gram width and scan operations and excludes cue words using a dedicated stop-cue inventory (`src/application/turkish-discovery.ts:18-81,111-230`). Since candidate discovery is a review aid rather than automatic canonical insertion, possible candidate precision/recall variation is not evidence of data corruption.
- Candidate quality emits positive/demoting signals but preserves candidate groups; its synthetic benchmark declares itself non-G5 evidence (`src/application/candidate-quality.ts:369-380,961-979`). No representative corpus or expert labels were encountered in the reviewed test names, so accuracy/recall is unestablished rather than inferred from synthetic examples.
- Phrasebank and terminology semantic retrieval enforce language/role filters on candidate expressions and condition dense retrieval on matching durable workspace identity/revision and embedding scope. The indexed vectors are model/task/scope constrained (`src/application/phrasebank-discovery.ts:540-623,648-913`; `src/application/semantic-similarity.ts:188-230`; `src/domain/semantic-embeddings.ts:11-27,112-149`). Semantic similarity is retrieval evidence, not identity or truth. No false canonical identity inference was found in these inspected contracts.
- Enrichment candidates retain target concept ID/revision, language gaps, protected state and synthetic-source evidence with `rightsVerified: false` and `synthetic-unverified` status (`src/application/enrichment-tasks.ts:24-38`; `src/adapters/sources/synthetic-source-adapter.ts:36-53`). This is a clear boundary; source candidates were not misread as validated scientific assertions.
- Markdown/parser offsets remain indices into original JavaScript strings; parser validates ordered spans, and math exclusions remain eligible for numeric QA while code/link destinations are not (`src/domain/document-input.ts:296-423`; `src/adapters/documents/markdown.ts:422-602`). Reviewed fixtures assert slice-exact offsets for emoji and notation. No new span corruption issue was established.

The existing composed/decomposed Turkish comparison-key gap remains A03-2, not a new supplement finding. It is derived from `turkishSurfaceLowercase` and its direct use in bilingual matching (A03 source cites exact spans); it was not runtime-tested in this supplement.

## Limits and omissions

- No tests or builds were run. Test names and test bodies inspected are source evidence only.
- No browser execution, NLP worker execution, local model inference, semantic-index corpus evaluation, live provider call, or scientific holdout evaluation was performed.
- No exhaustive code trace was performed through every extraction/UI caller, persistence route, assertion mutation, provenance lifecycle, AI recommendation transformation, feature state branch, or export path.
- The following are specifically not established: candidate quality on real scientific corpora; G5 scientific accuracy; completeness of Turkish morphology; correctness of external source evidence; AI recommendation accuracy; full bilingual equivalence; all Markdown edge cases; and durable production/user acceptance.
- The Trail call for Turkish morphology returned a failed command because an incorrect working-directory path was supplied; morphology was then inspected via the correctly rooted Trail result/API inventory and direct pinned source ranges.

## Six-Cycle reflection

1. **Intent and scope:** extended the scientific/linguistic correctness coverage without reopening product design or expanding implementation scope.
2. **Architecture and semantics:** exact identity remains string- and expression-ID-based in the matcher; locale interpretation and derived comparison keys are separate concerns. No case-folding defect in exact matching was found.
3. **Evidence and reuse:** used pinned source, Trail graph, synthetic oracle tests and test inventories. They support specific code contracts but not empirical scientific accuracy.
4. **Failure and integrity:** confirmed the narrow locale-ambiguity and Unicode-canonical-equivalence risks already documented in A03; no additional High/Medium defect or silent canonical-data corruption was established.
5. **Efficiency and delivery:** no product patch is proposed. Focused discriminating tests from A03 are the smallest useful next verification if later authorized.
6. **Challenge and reconcile:** explicitly withdrew the inaccurate punctuation-swapped numeric example and kept only same-surface locale ambiguity. Omitted paths and static-only evidence are disclosed above.
