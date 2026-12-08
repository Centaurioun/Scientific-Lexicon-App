# Annex 01 — Discover, Extraction, Candidate Ranking & Manual Curation

- **Specialist**: Specialist 1 (`discover-res`)
- **Workspace**: `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity` (pinned at `a679e7d9d2fe3840757f53520d4765db0b36d85c`)
- **Scope**: `src/app/extraction/page.tsx`, `src/features/extraction/*`, `src/application/extraction*.ts`, `src/application/ranking.ts`, `src/application/candidate-quality.ts`, `src/application/scientific-candidates.ts`, `src/application/curation-cart.ts`, `src/application/discover-ai-review.ts`, `src/domain/extraction.ts`, `src/domain/ranking.ts`, `src/domain/candidate-evidence.ts`, `src/domain/processing-limits.ts`, `src/domain/discover-ai-review.ts`, `src/adapters/nlp/*` (38 files, 20,867 total lines)

---

## 1. Architecture & Control-Flow Summary

1. **Domain & Contracts (`src/domain/`)**:
   - `extraction.ts` defines `NlpEngine`, `RegisteredMatcher`, `CandidateGenerator`, `ExtractionRun`, and `checkScientificBoundary` (`MATCH_BOUNDARY_POLICY = 's1-boundary-v1'`, `CANDIDATE_GRAMMAR_VERSION = 's1-grammar-1'`).
   - `processing-limits.ts` enforces bounded single-pass (`200,000` UTF-16 code units, `10,000` candidate occurrences) and chunked whole-document (`1,000,000` UTF-16 code units, `50,000` whole-run occurrences) limits via `OccurrenceLimitTracker` and `WholeRunOccurrenceLimitTracker`.
   - `discover-ai-review.ts` defines the provider-neutral `discover-ai-review.v1` packet/response contract (`256 KiB` cap).
2. **NLP Adapters (`src/adapters/nlp/`)**:
   - `BrowserLocalNlpEngine` (`wink-engine.ts`) delegates tokenization/POS tagging to a dedicated Web Worker (`extraction.worker.ts`) and fails closed with `WorkerUnavailableForLargeInputError` above `20,000` UTF-16 code units if no Worker is available.
   - `WinkNlpEngine` (`wink-core.ts`) wraps `wink-nlp` + `wink-eng-lite-web-model` and reconstructs exact half-open UTF-16 spans via `reconstructTokenSpans`.
3. **Application Pipeline (`src/application/`)**:
   - `extraction.ts` (`analyzeText`) runs registered matching first (short-circuiting NLP on match-limit overflow), then NLP analysis, then S1/S2 candidate generation, optional English advisory morphology, and optional dictionary pack lookup.
   - `extraction-chunked.ts` (`analyzeTextInBoundedBlocks`) partitions large documents into `<= 64` boundary-safe blocks with lexicon-derived overlap (`deriveSafeBlockOverlapChars`) and global span deduplication.
   - `ranking.ts` groups occurrences by exact case-sensitive surface + state + concept/expression IDs and computes bounded C-value scores (`MAX_CVALUE_WORK_UNITS = 10_000_000`, `MAX_CVALUE_INDEX_PROBES = 1_000_000`, `MAX_CVALUE_CONTAINER_EDGES = 250_000`).
   - `candidate-quality.ts` classifies groups into explanation-based priority tiers and applies post-ranking Top-N (`50 | 100 | 250 | 500 | 'all'`).
   - `curation-cart.ts` & `discover-ai-review.ts` manage staged `ChangeOp` batches (`MAX_CURATION_CART_OPS = 250`) and grounded AI review packets.
4. **Feature & UI Controllers (`src/features/extraction/`)**:
   - `concurrency-controller.ts`, `bulk-approval-coordinator.ts`, and `ai-review-controller.ts` enforce monotonic sequence/epoch guards, `AbortController` cancellation, atomic `<= 250`-op batch partitioning, and pure ledger state transitions.

---

## 2. Category A — Defects & Static Risks

### `TF2-AG-F-101` — Algorithm version fallback mismatch in chunked extraction
- **Evidence**: `CONFIRMED-SOURCE`
- **Location**: `src/application/extraction-chunked.ts:714` vs `src/application/extraction.ts:50`
- **Detail**: `analyzeTextInBoundedBlocks` falls back to `` `${options.grammarMode ?? 's1-grammar-1'}+exact-boundary-v1` `` if `algorithmVersion` is empty, whereas `EXTRACTION_ALGORITHM_VERSION` in `extraction.ts` is `${CANDIDATE_GRAMMAR_VERSION}+${MATCH_BOUNDARY_POLICY}` (`s1-grammar-1+s1-boundary-v1`).

### `TF2-AG-F-102` — English-only NLP model applied to Turkish/mixed-language inputs
- **Evidence**: `STATIC-RISK / HYPOTHESIS`
- **Location**: `src/adapters/nlp/wink-core.ts:2,147`; `src/features/extraction/bulk-approval-coordinator.ts:27,37-48`
- **Detail**: `WinkNlpEngine` unconditionally instantiates `winkNLP(model)` using `wink-eng-lite-web-model`, while `bulk-approval-coordinator.ts` supports `'en' | 'tr' | 'mixed'` source modes. Turkish or non-English POS tagging relies on English heuristics, which can degrade S1/S2 noun-phrase candidate generation on Turkish text.

### `TF2-AG-F-103` — Sentence-splitting heuristic gaps for lowercase Latin abbreviations
- **Evidence**: `STATIC-RISK / HYPOTHESIS`
- **Location**: `src/adapters/nlp/wink-core.ts:152-206`
- **Detail**: `NON_TERMINAL_ABBREVS` includes `al`, `vs`, `etc`, `approx`, `ed`, `eds`, `p`, `pp`, and single-letter uppercase initials (`prev.length === 1 && /^[A-Z]$/.test(prev)`), but lowercase abbreviations such as `e.g.` or `i.e.` followed by a capitalized token or number are not exempted and can trigger premature sentence splits.

### `TF2-AG-F-104` — Runtime test & UI execution not performed
- **Evidence**: `COVERAGE-GAP / NOT-RUN`
- **Location**: All owned modules under `src/app/extraction/`, `src/features/extraction/`, `src/application/`, `src/domain/`, `src/adapters/nlp/`
- **Detail**: All findings in this annex are derived from static source inspection. Unit, integration, and browser E2E suites were not executed in this pass.

---

## 3. Category B — Improvements

### `TF2-AG-I-101` — Decompose monolithic UI and application files
- **Evidence**: `CONFIRMED-SOURCE`
- **Location**: `src/features/extraction/AiReviewPanel.tsx` (3,991 lines), `src/features/extraction/ExtractionWorkspace.tsx` (2,638 lines), `src/application/discover-ai-review.ts` (1,933 lines), `src/application/curation-cart.ts` (1,088 lines), `src/application/candidate-quality.ts` (1,030 lines)
- **Proposal**: Split `AiReviewPanel.tsx` and `ExtractionWorkspace.tsx` into focused subcomponents (packet scope controls, ledger status view, grounding diff cards, curation cart drawer) and modularize `discover-ai-review.ts` into packet builder, context retriever, and response grounder modules.

### `TF2-AG-I-102` — Centralize `algorithmVersion` formatting
- **Evidence**: `CONFIRMED-SOURCE`
- **Location**: `src/application/extraction.ts:50,255-260`; `src/application/extraction-chunked.ts:714`
- **Proposal**: Extract a shared helper `formatExtractionAlgorithmVersion(grammarMode, enableEnglishAdvisoryMorphology)` so single-pass and chunked runs always emit identical version strings.

### `TF2-AG-I-103` — Expand `NON_TERMINAL_ABBREVS` for academic abbreviations
- **Evidence**: `CONFIRMED-SOURCE`
- **Location**: `src/adapters/nlp/wink-core.ts:152-174`
- **Proposal**: Add common lowercase/mixed academic abbreviations (e.g., `e.g`, `i.e`, `ca`, `resp`) to `NON_TERMINAL_ABBREVS` to reduce false sentence boundaries in scientific prose.

---

## 4. Category C — New Opportunities

### `TF2-AG-N-101` — Language-aware / pluggable `NlpEngine` routing
- **Evidence**: `CONCEPTUAL-PROPOSAL`
- **Location**: `src/domain/extraction.ts:33-35`; `src/adapters/nlp/wink-core.ts:208`
- **Proposal**: Because `NlpEngine` is already cleanly abstracted behind `analyze(text, signal?)`, introduce a language-aware router that selects a Turkish-capable or multilingual tokenizer/POS adapter when `sourceLanguage` is `'tr'` or `'mixed'`, without altering `analyzeText` or `analyzeTextInBoundedBlocks`.

### `TF2-AG-N-102` — Surface `ExtractionStageTimings` in Discover diagnostics
- **Evidence**: `CONCEPTUAL-PROPOSAL`
- **Location**: `src/application/extraction.ts:200-206,424-430`
- **Proposal**: `analyzeText` already computes and emits `matchMs`, `nlpMs`, `candidateGenMs`, `packLookupMs`, and `totalMs` via `onStageTimings`. Surfacing this breakdown in `DiscoverInspector` or `ProcessingLimitsPanel` would give users transparent performance diagnostics on large documents.

---

## 5. Rejected Options

### `TF2-AG-R-101` — Main-thread Wink NLP fallback for large browser inputs (`> 20,000` chars)
- **Evidence**: `INTENTIONAL-RESTRICTION`
- **Location**: `src/adapters/nlp/wink-engine.ts:25-39,152-155,252-254`
- **Reason**: Intentionally rejected via `WorkerUnavailableForLargeInputError` to prevent freezing the browser UI thread.

### `TF2-AG-R-102` — Auto-merging acronym-expansion hypotheses or case-folding candidate groups
- **Evidence**: `INTENTIONAL-RESTRICTION`
- **Location**: `src/domain/candidate-evidence.ts:21-22`; `src/application/ranking.ts:279-280`
- **Reason**: Intentionally rejected to preserve exact case-sensitive surface identity and human-in-the-loop curation authority.

### `TF2-AG-R-103` — Using Top-N recommendation limit as a pre-ranking processing cap
- **Evidence**: `INTENTIONAL-RESTRICTION`
- **Location**: `src/application/candidate-quality.ts:22-23`
- **Reason**: Intentionally rejected; Top-N (`50 | 100 | 250 | 500 | 'all'`) is strictly a post-ranking display slice.
