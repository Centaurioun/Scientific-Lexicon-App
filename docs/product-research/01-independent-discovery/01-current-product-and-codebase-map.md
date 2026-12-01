# 01 — Current Product and Codebase Map (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Repository Baseline Commit (from Governance Handoffs):** `1a141d8` (Final Native Engineering Qualification: 265/265 native PASS; WP01–WP07 + Final Integrated Review R1–R10 complete)
- **Scope:** Strictly read-only, documentation-only independent discovery of the complete TermForge first-party codebase (`src/`, `tests/`, `scripts/`, `.github/`, `docs/`, and root configuration).

---

## 1. Product Purpose, Target Audiences, and Jobs-to-Be-Done

### 1.1 What TermForge Is (`CONFIRMED-SOURCE`)
TermForge is a **browser-local, human-reviewed English/Turkish scientific terminology, lexicography, and academic writing workbench** built on Next.js 16.4.6 / React 19.3.1 / TypeScript 7.0.2 with local IndexedDB persistence (Dexie 4.4.7), deterministic rule-based NLP (`wink-nlp` 2.4.0 + `wink-eng-lite-web-model` 1.8.1), exact Aho-Corasick surface matching (`ahocorasick` 1.0.2), and runtime schema validation (`zod` 4.6.7).

Every operation runs **100% locally in the user's browser**:
- Zero server-side application routes (`src/app/api` does not exist), zero Server Actions, zero cloud databases, zero authentication/telemetry, and zero external network requests.
- Canonical mutations to the persistent IndexedDB terminology library (`termforge-library-v1`) pass through a single fail-closed transactional gateway (`DexieLibraryRepository.applyChange` / `restoreEmpty` in `src/adapters/storage/dexie-library.ts`) requiring explicit human preview and cryptographic SHA-256 digest approval (`src/domain/changes.ts`).

### 1.2 Target Audiences and Primary Jobs-to-Be-Done (`CONFIRMED-SOURCE`)

| Target Persona / Audience | Core Jobs-to-Be-Done (JTBD) | Current TermForge Workspaces Used | How Well Served Today (`CONFIRMED-SOURCE`) |
|---|---|---|---|
| **Bilingual Scientific Researcher / Author (EN/TR)** | Maintain a personal bilingual glossary of domain concepts, symbols (`p53`, `CD4+`, `TNF-α`), preferred/alternative terms, and reusable academic IMRaD phrasing while drafting manuscripts in English and Turkish. | `/library`, `/extraction`, `/phrasebank`, `/writing-qa`, `/turkish` | Strong exact orthography and safety guarantees, but hindered by fragmented 8-route navigation, single-candidate stale locks in `/extraction`, session-only phrasebank silos, and lack of human-readable concept names/definitions. |
| **Biomedical / Technical Translator & Terminologist (EN↔TR)** | Extract terminology from source texts, align English and Turkish equivalents under shared concept IDs, import existing CSV/TSV glossaries, and verify bilingual segment consistency. | `/extraction`, `/library`, `/exchange`, `/writing-qa`, `/turkish` | Deterministic span alignment and CSV/TSV staging are well-engineered, but bilingual QA (`/writing-qa`) lacks Turkish morphological awareness (false warnings on inflected Turkish targets) and compound Turkish terms miss pronominal-`n` case inflections. |
| **Academic Journal / Institutional Copyeditor** | Define declarative house-style rules (preferred/avoid/disallowed forms, section restrictions), audit manuscripts for terminology and style consistency, and export structured QA findings. | `/phrasebank`, `/writing-qa` | Declarative literal rules and conflict detection prevent silent corruption, but single-document QA lacks automatic Markdown heading section segmentation and Turkish case-insensitive rules silently revert to case-sensitive matching. |
| **Terminology Curator / Lexicographic Reviewer** | Audit termbase completeness (missing EN/TR translations, orphan concepts, unconfirmed assertions, collisions), generate offline review packets for external/AI review, and compare responses before committing. | `/exchange` (Quality Inspector & Staged Import), `/enrichment`, `/library` | Fail-closed transactional integrity and pre-commit backup gates are exemplary, but irreversible assertions (no delete/move/merge/revoke operations) and loss of external provenance on commit limit real-world curation lifecycles. |

---

## 2. Complete Route and Work-Package Inventory (WP01–WP07)

### 2.1 Application Routes (`src/app/**` — 8 Routes) (`CONFIRMED-SOURCE`)

| Route | Entry Component | Work Package | Persistence Model | Canonical Writes Allowed? | Navigable from `AppHeader`? | Navigable from `/` Home? |
|---|---|---|---|---|---|---|
| `/` | `src/app/page.tsx` | WP01 | Read-only status (`listLibrary`) | No | Yes (`TermForge` brand link + `Overview`) | N/A (is Home) |
| `/library` | `src/features/library/LibraryWorkspace.tsx` | WP01 (link to WP04 added) | IndexedDB (`termforge-library-v1`) | **Yes** (`createConcept`, `addExpression`, `updateExpression`, `assertValue`) | Yes (`Library`) | Yes (Card 1) |
| `/extraction` | `src/features/extraction/ExtractionWorkspace.tsx` | WP01 + WP02 | Session RAM (`session-run-store`, `dictionary-pack-store`), `localStorage` (`processing-limits-store`), IndexedDB | **Yes** (`createConcept`, `addExpression`, `retainDocument`, `deleteRetainedDocument`) | Yes (`Extraction`) | Yes (Card 2) |
| `/exchange` | `src/features/exchange/ExportWorkspace.tsx` | WP01 + WP03 (+ links to WP04–WP07) | IndexedDB + browser file downloads/uploads | **Yes** (`restoreEmpty` via `BackupPanel`; additive batch `applyChange` via `DataOperationsPanel`) | Yes (`Export & Recovery`) | Yes (Card 3) |
| `/enrichment` | `src/features/enrichment/EnrichmentWorkspace.tsx` | WP04 | Session RAM + IndexedDB | **Yes** (additive `addExpression` via `applyChange` with mandatory pre-commit backup gate) | **No** (hidden from global header) | **No** (hidden from home page) |
| `/phrasebank` | `src/features/phrasebank/PhrasebankWorkspace.tsx` | WP05 | Session RAM + separate portable JSON file (`termforge-phrase-editorial-workspace` v1) | **No** (strictly isolated from canonical IndexedDB) | **No** (hidden from global header) | **No** (hidden from home page) |
| `/writing-qa` | `src/features/writing-qa/WritingQaWorkspace.tsx` | WP06 | Session RAM + read-only IndexedDB + read-only WP05 portable JSON + report downloads | **No** (read-only advisory workspace) | **No** (hidden from global header) | **No** (hidden from home page) |
| `/turkish` | `src/features/turkish/TurkishWorkspace.tsx` | WP07 | Session RAM + read-only IndexedDB + report downloads | **No** (read-only advisory workspace) | **No** (hidden from global header) | **No** (hidden from home page) |

### 2.2 Work-Package Capability Matrix (WP01–WP07) (`CONFIRMED-SOURCE`)

1. **WP01 — Complete Core Application (`S1A` Foundation/Library, `S1B` Extraction/Review, `S1C` Export/Recovery):**
   - Concept-oriented canonical schema v1 (`Concept`, `Expression`, `Assertion`, `Provenance`, `SourceDocument`, `ExtractionRun`, `ChangeBatch`, `AuditEntry`).
   - Reviewed transactional change gateway (`proposeChange` -> `approveChange` -> `applyChange`) with optimistic concurrency (`baseLibraryRevision`, `expectedRevision`), idempotent batch replay, and fail-closed validation.
   - Exact registered surface matcher (`AhoCorasickRegisteredMatcher`) with boundary classification (`valid`, `glued`, `hyphen-attached`, `slash-attached`, `apostrophe-attached`) + Web Worker / fallback rule-based English candidate extractor (`wink-nlp` POS patterns `ADJ* NOUN+`, scientific symbol/Greek/digit tokens).
   - Export (`CSV`, `Markdown`, `JSON Backup`) with spreadsheet formula neutralization (`'` prefix before `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, including after leading spaces) and empty-library atomic backup restore (`restoreEmpty`).
2. **WP02 — Scientific Intelligence (`S2`):**
   - Multi-mode candidate ranking (`frequency`, `c-value` nested collocation scoring, `specificity` length+symbol bonus) with configurable filters (min length, min frequency, max tokens, stoplist, symbol toggle, nested collocation toggle).
   - Markdown structure-aware prose extraction (`extractMarkdownProseSpans` excluding fenced/inline code, link URLs, reference definitions, HTML comments while preserving exact raw UTF-16 offsets) and `.txt`/`.md` file upload (DOCX explicitly excluded at G1/WP02).
   - Read-only session dictionary packs (`termforge-dictionary-pack` v1, SHA-256 verified, built-in synthetic EN/TR pack + custom JSON pack upload) with exact UTF-16 lookup and advisory ASCII case-folded lookup.
   - Local evaluation harness (`evaluateExtraction`, `compareExtractionMethods`) with bootstrap 95% confidence intervals and paired sign tests.
3. **WP03 — Data Operations (`S3`):**
   - RFC 4180 CSV/TSV parser (`parseDelimitedText`) with BOM stripping, 2 MiB / 5,000-row / 32-column bounds, and explicit structural error reporting.
   - Schema mapping & cell-level normalization (`normalizeAndValidateRows`) with whitespace/NFC change tracking and formula trigger detection.
   - Deterministic row classification against canonical snapshot (`classifyStagedRows`: `exact-duplicate`, `case-collision`, `ambiguous-existing`, `attach-to-concept`, `new-concept`, `invalid-row`).
   - Read-only Library Quality Inspector (`inspectLibraryQuality`: missing EN/TR expressions, orphan concepts, multiple preferred forms, unconfirmed expressions, case/normalization collisions, formula triggers).
   - Mandatory pre-commit backup gate (revision-bound token + fresh download + explicit acknowledgment checkbox) before additive import commit.
4. **WP04 — Source Enrichment & Offline AI Review (`S4`):**
   - Gap discovery (`discoverEnrichmentTasks`: `missing-tr`, `missing-en`, `missing-preferred`, `unconfirmed-expression`, `ambiguous-homograph`).
   - Approved source registry (`src/domain/source-registry.ts`) with only `synthetic-biomedical- pack-v1` enabled and all live/external sources (`live-external-dictionary-api`, `unapproved-remote-llm-endpoint`) hard-blocked (`status: 'disabled-by-policy'`).
   - Deterministic offline review packet generator (`termforge-review-packet` v1) and untrusted response parser (`termforge-review-response` v1) with prompt-injection / HTML / script / Markdown link / control-character quarantine (`src/domain/review-guard.ts`).
   - Side-by-side multi-source agreement/conflict comparator (`compareSourceProposals`) and additive enrichment commit planner (`buildEnrichmentCommitProposal`) guarded by a pre-commit backup token.
5. **WP05 — Academic Phrasebank & Editorial Guidance (`S5`):**
   - Session-only workspace (`PhraseEditorialWorkspaceSnapshot`, schema v1) for reusable IMRaD phrases, collocations, variants (`en`, `en-US`, `en-GB`, `tr`, `shared`), declarative literal editorial rules (`preferred-form`, `avoid-form`, `disallowed-pattern`, `section-restriction`, `register-note`), and profiles.
   - Reviewed session proposal workflow (`proposePhraseEditorialChange` -> `approvePhraseEditorialChange` -> `applyPhraseEditorialChange`).
   - Advisory editorial rule conflict detector (`detectEditorialRuleConflicts`: duplicate target, contradictory replacement, target-is-replacement chain, disallow-vs-prefer).
   - Bounded local 2–5 token n-gram frequency demo (`extractBoundedLocalNgramCandidates`).
   - Separate portable workspace save/reopen (`termforge-phrase-editorial-workspace` v1, capped at 200,000 UTF-16 chars / 2 MiB) and flat CSV/Markdown/TXT presentation exports with explicit loss reports.
6. **WP06 — Scientific Writing & Translation QA (`S6`):**
   - Session-only read-only advisory QA engine (`runScientificWritingQaAudit`) supporting `single-document` and manually paired `bilingual-pair` (EN↔TR) modes on `.md` and `.txt`.
   - Checks: canonical terminology occurrences & protected spans, intra-document variant consistency, ASCII case-variation advisories (`en` only), WP05 literal editorial policy checks (suppressing replacements on protected canonical overlaps), phrasebank exact repetition (`>=3` times), paired bilingual missing/ambiguous/non-preferred target terms, and surface numeric/percentage/placeholder parity.
   - Privacy-first advisory report exports (`termforge-writing-qa-report` v1 in JSON, Markdown, CSV) omitting raw source text by default and gating bounded `±48` char excerpts behind explicit synthetic-data consent.
7. **WP07 — Turkish & Mixed Terminology Analysis (`S7`):**
   - Turkish-aware tokenizer (`src/application/turkish-tokenizer.ts`) preserving `Ç, Ğ, İ, I, Ö, Ş, Ü, ç, ğ, ı, i, ö, ş, ü`, internal apostrophes (`p53'ün`, `TNF-α'nın`), scientific symbols (`TNF-α`, `CD4+`, `IL-1β`, `SARS-CoV-2`), and Markdown prose spans.
   - Three separated evidence tiers:
     1. `exact-registered`: Exact Aho-Corasick canonical matches.
     2. `morphology-hypothesis`: Bounded deterministic suffix stripping (`tr-morph-v1`, 30 rules across plural, locative, ablative, dative, accusative, genitive, and plural+case chains) with front/back and rounded/unrounded vowel harmony plus consonant assimilation verification against registered Turkish base forms (`stemLength >= 2`, apostrophe-free).
     3. `unknown-surface-candidate`: Bounded 1–5 token surface discovery with Turkish stopword boundary filtering (works even when the canonical library is empty at `Rev 0`).
   - Bilingual UI toggle (`tr` / `en`) and privacy-first report exports (`termforge-turkish-analysis-report` v1 in JSON, CSV, Markdown, TXT).

---

## 3. Complete First-Party Source & Test Coverage Matrix (`CONFIRMED-SOURCE`)

All **95 first-party TypeScript/CSS/MJS files** under `src/` and `scripts/`, all **88 test files** under `tests/`, and all root configs/workflows were directly inspected during `TF-RESEARCH-01`.

### 3.1 Domain Layer (`src/domain/*` — 26 Files)

| File Path | Lines | Primary Responsibility & Key Exports | Inspected Status |
|---|---:|---|---|
| `src/domain/schema.ts` | 308 | Canonical schema v1 (`Concept`, `Expression`, `Assertion`, `Provenance`, `SourceDocument`, `ExtractionRun`, `ChangeBatch`, `AuditEntry`, `LibrarySnapshot`), `LanguageUse`, `compareCodeUnits`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/changes.ts` | 538 | Atomic `ChangeOp` union (6 ops), `ChangePayload`, deterministic JSON serialization, Web Crypto SHA-256 `digest`, `buildChangePreview`, `evaluateChangeOnSnapshot`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/repository.ts` | 29 | `LibraryRepository` port interface (`getSnapshot`, `proposeChange`, `approveChange`, `applyChange`, `restoreEmpty`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/backup.ts` | 265 | `BackupEnvelopeSchema` (`termforge-backup` v1), `createBackupEnvelope`, `parseBackupEnvelope`, `validateSnapshotIntegrity` (referential & span checks). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/extraction.ts` | 73 | `CandidateSpan`, `BoundaryKind`, `RegisteredMatch`, `ExtractedOccurrence`, `ExtractionAnalysisResult`, `RegisteredSurfaceMatcher`, `CandidateExtractor`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/ranking.ts` | 81 | `RankingMode` (`frequency`, `c-value`, `specificity`), `CandidateFilterConfig`, `RankedCandidateGroup`, `DEFAULT_ENGLISH_STOPLIST`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/candidate-evidence.ts` | 48 | `CandidateEvidenceCard` (rule ID, token POS tags, boundary notes, ranking explanation). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/dictionary-pack.ts` | 150 | `DictionaryPackEnvelopeSchema` (`termforge-dictionary-pack` v1), `computeDictionaryPackDigest`, `verifyDictionaryPackEnvelope`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/processing-limits.ts` | 61 | `ProcessingLimits` (`maxDocumentChars: 100_000`, `maxOccurrences: 5_000` default; configurable up to `250_000` / `15_000`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/document-input.ts` | 59 | `SupportedDocumentFormat` (`txt`, `markdown`), `ProseSpan`, `ParsedDocumentInput`, `EXCLUDED_DOCUMENT_FORMATS` (`docx`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/delimited-intake.ts` | 200 | WP03 CSV/TSV limits (`2 MiB`, `5,000` rows, `32` cols) and `APPROVED_SYNTHETIC_IMPORT_FIXTURES`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/staging-mapping.ts` | 247 | WP03 column mapping, `normalizeCellText` (trim, collapse whitespace, NFC), `detectFormulaTrigger`, `normalizeAndValidateRows`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/staging-review.ts` | 140 | WP03 row classification types, `QualityFinding`, `PreCommitBackupGateState`, `canUnlockImportCommit`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/review-guard.ts` | 189 | WP04 `inspectUntrustedText` (control chars, HTML/script tags, Markdown links, prompt-injection directives, formula triggers), `validateGuardOnRecord`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/source-registry.ts` | 129 | WP04 `APPROVED_SOURCE_REGISTRY` (`synthetic-biomedical-pack-v1` enabled; external APIs disabled by policy). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/review-exchange.ts` | 280 | WP04 `ReviewPacketEnvelope` (`termforge-review-packet` v1) & `ReviewResponseEnvelope` (`termforge-review-response` v1) with SHA-256 verification. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/review-comparison.ts` | 132 | WP04 `ComparisonCandidate`, `TaskComparisonGroup`, `AgreementStatus`, `EnrichmentPreCommitBackupGate`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/phrasebank.ts` | 396 | WP05 `PhraseEntry`, `PhraseVariant`, `EditorialRule`, `EditorialProfile`, `PhraseEditorialWorkspaceSnapshot`, `PHRASEBANK_LIMITS`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/phrasebank-portable.ts` | 347 | WP05 `PhraseEditorialPortableEnvelope` (`termforge-phrase-editorial-workspace` v1), 200k char / 2 MiB budget guard (`FIR-04`), SHA-256 verification. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/writing-qa.ts` | 293 | WP06 `QaCheckId`, `QaFindingKind`, `QaAuditRequest`, `QaAuditResult`, `WRITING_QA_LIMITS`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/turkish-analysis.ts` | 308 | WP07 `TurkishAnalysisRequest`, `TurkishAnalysisResult`, `TurkishMorphologyHypothesisItem`, `TurkishUnknownCandidateItem`, `TURKISH_LIMITS`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/evaluation.ts` | 100 | WP02 `GoldSpan`, `DocumentEvaluationMetrics`, `AggregateEvaluationMetrics`, `BootstrapConfidenceInterval`, `PairedMethodComparison`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/synthetic-dictionary-manifest.ts` | 173 | Built-in 12-entry synthetic EN/TR scientific dictionary pack (`p53`, `TNF-α`, `CD4+`, `IL-6`, `CRISPR-Cas9`, etc.). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/synthetic-phrasebank-sample.ts` | 531 | Built-in WP05 synthetic EN/TR IMRaD phrasebank (18 phrases, 26 variants, 14 literal rules, 3 profiles) + demo text. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/synthetic-writing-qa-fixtures.ts` | 291 | Built-in WP06 synthetic termbase, single-document Markdown fixture, paired EN/TR fixture, and oracle expectations. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/domain/synthetic-turkish-fixtures.ts` | 282 | Built-in WP07 synthetic Turkish/mixed termbase, Markdown fixture, and oracle expectations. | 100% Read (`CONFIRMED-SOURCE`) |

### 3.2 Application Layer (`src/application/*` — 29 Files)

| File Path | Lines | Primary Responsibility & Key Exports | Inspected Status |
|---|---:|---|---|
| `src/application/library.ts` | 316 | Use cases: `listLibrary`, `proposeCreateConcept`, `proposeAddExpression`, `proposeUpdateExpression`, `proposeConfirmExpression`, `proposeRetainSourceDocument`, `proposeDeleteRetainedDocument`, `commitChange`, `findCaseInsensitiveMatches`, `findSameConceptExactDuplicate`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/extraction.ts` | 296 | `analyzeDocumentText` (registered matching + candidate extraction + overlap resolution + ambiguity & boundary checks), `validateProcessingLimits`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/scientific-candidates.ts` | 178 | `extractScientificAndSymbolCandidates`, `buildEvidenceCard`, symbol/Greek/hyphen/digit token patterns. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/ranking.ts` | 186 | `rankAndFilterCandidates` (C-Value nested collocation formula, specificity, frequency, filtering, deterministic UTF-16 tie-breaks). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/dictionary-lookup.ts` | 191 | `lookupSurfaceInPacks`, `lookupOccurrencesInPacks`, `searchDictionaryPacks` (exact UTF-16 + advisory ASCII case-folded lookup; Turkish `İ/I/ı` protection). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/dictionary-pack-file.ts` | 60 | `parseAndVerifyDictionaryPackText` (1 MiB byte cap + JSON/Zod/SHA-256 verification). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/document-input.ts` | 97 | `prepareDocumentInput`, `assertSupportedDocumentFilename` (rejects `.docx`/`.doc`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/delimited-file.ts` | 258 | `parseDelimitedText` (RFC 4180 CSV/TSV parser, BOM strip, quote validation, 2 MiB / 5,000-row cap). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/import-planner.ts` | 311 | `classifyStagedRows`, `buildImportCommitProposal` (additive-only `createConcept` + `addExpression` batch builder). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/quality-inspector.ts` | 331 | `inspectLibraryQuality` (read-only termbase audit across 8 defect categories). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/exchange.ts` | 274 | `exportBackupJson`, `exportLibraryCsv` (RFC 4180 + formula neutralization), `exportLibraryMarkdown`, `stageAndValidateBackup`, `executeAtomicRestore`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/evaluation.ts` | 266 | `evaluateDocumentSpans`, `evaluateExtraction`, `compareExtractionMethods` (paired sign test + deterministic PRNG bootstrap CI). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/enrichment-tasks.ts` | 238 | `discoverEnrichmentTasks` (identifies concepts/expressions needing EN/TR translation, preferred role, confirmation, or homograph review). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/enrichment-planner.ts` | 314 | `compareSourceProposals` (multi-source agreement/conflict), `buildEnrichmentCommitProposal` (additive `addExpression` batch builder). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/review-response.ts` | 246 | `parseAndValidateReviewResponseText`, `buildSyntheticSimulatedReviewResponseText`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/phrasebank-session.ts` | 538 | `proposePhraseEditorialChange`, `approvePhraseEditorialChange`, `applyPhraseEditorialChange` (session-only transactional state machine). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/phrasebank-discovery.ts` | 388 | `searchPhrasebank` (multi-facet filter + sort), `extractBoundedLocalNgramCandidates` (2–5 token IMRaD sentence-bounded n-gram extractor). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/editorial-profiles.ts` | 275 | `detectEditorialRuleConflicts`, `inspectEditorialProfile`, `buildWp06EditorialQaPolicy`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/phrasebank-export.ts` | 222 | `exportPhrasebankPresentation` (CSV/Markdown/TXT with formula neutralization and `PhrasebankExportLossReport`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/writing-qa-engine.ts` | 396 | `runScientificWritingQaAudit` (orchestrates single-document and paired bilingual QA checks with `AbortSignal` support). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/writing-qa-terminology.ts` | 482 | `selectScopedCanonicalExpressions`, `runTerminologyQaCheck`, `buildScopedGlossary` (protected span index, variant inconsistency, ASCII case variation). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/writing-qa-editorial.ts` | 491 | `loadWp06PolicyFromWorkspace`, `runEditorialAndPhraseQaCheck` (literal rule scanning, protected-span suppression, phrase repetition `>=3x`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/writing-qa-bilingual.ts` | 557 | `runBilingualConsistencyQaCheck` (paired EN/TR terminology check + numeric, percentage, and placeholder parity). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/writing-qa-export.ts` | 328 | `exportWritingQaReport` (privacy-first JSON/Markdown/CSV report builder with opt-in `±48` char excerpts). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/turkish-tokenizer.ts` | 289 | `parseTurkishDocument`, `tokenizeTurkishDocument`, `turkishSurfaceLowercase` (`İ->i`, `I->ı`), Turkish vowel/consonant classification. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/turkish-morphology.ts` | 817 | `TR_MORPH_RULES` (30 suffix rules), `buildMorphologyIndex`, `analyzeTurkishMorphologyAndExact` (exact Aho-Corasick + conservative suffix hypotheses). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/turkish-discovery.ts` | 246 | `discoverUnknownTurkishSurfaceCandidates` (1–5 token unknown candidate extraction with `TR_STOPWORDS` boundary filtering). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/turkish-engine.ts` | 540 | `runTurkishAnalysis`, `compareExactVsMorphologyOnFixture` (orchestrates WP07 pipeline, combined span view, scoped glossary, coverage). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/application/turkish-export.ts` | 308 | `exportTurkishAnalysisReport` (privacy-first JSON/CSV/Markdown/TXT report builder). | 100% Read (`CONFIRMED-SOURCE`) |

### 3.3 Adapters, Features, Components, App Shell, and Scripts (`src/adapters/*`, `src/features/*`, `src/components/*`, `src/app/*`, `scripts/*` — 40 Files)

| Module / Directory | Files | Lines | Key Responsibilities & State Management | Inspected Status |
|---|---:|---:|---|---|
| `src/adapters/documents/markdown.ts` | 1 | 216 | Deterministic state-machine parser extracting Markdown prose spans while excluding fenced/inline code, link URLs, reference definitions, and HTML comments. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/adapters/matching/registered-matcher.ts` | 1 | 150 | `AhoCorasickRegisteredMatcher` — exact UTF-16 multi-pattern matcher with character boundary classification (`valid`, `glued`, `hyphen-attached`, `slash-attached`, `apostrophe-attached`). | 100% Read (`CONFIRMED-SOURCE`) |
| `src/adapters/nlp/*` (`wink-core.ts`, `wink-engine.ts`, `extraction.worker.ts`) | 3 | 302 | Lazy-loaded `wink-nlp` singleton (`wink-eng-lite-web-model`), POS-based `ADJ* NOUN+` + scientific symbol candidate extractor, and cancellable Web Worker wrapper with main-thread fallback. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/adapters/sources/synthetic-source-adapter.ts` | 1 | 159 | Offline adapter querying the built-in synthetic EN/TR dictionary pack for WP04 enrichment tasks while enforcing `assertSourceQueryable` fail-closed policy. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/adapters/storage/dexie-library.ts` | 1 | 545 | `TermForgeDexieDatabase` (`termforge-library-v1`, 9 object stores) and `DexieLibraryRepository` implementing single-transaction atomic `applyChange` and empty-only `restoreEmpty`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/components/*` (`AppHeader.tsx`, `ChangeApprovalDialog.tsx`) | 2 | 124 | Sticky top navbar (showing only 4 links: `/`, `/library`, `/extraction`, `/exchange` + `Rev N` badge) and modal SHA-256 batch approval dialog. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/library/*` (`LibraryWorkspace.tsx`, `ConceptEditor.tsx`, `ExpressionList.tsx`, `library-guards.ts`) | 4 | 831 | Canonical library browser (` expressions` vs `concepts` view, case-sensitive search, language filter), concept/expression creation & editing, `user-confirmed` assertion button, race-hardened `LibraryOperationController`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/extraction/*` (11 files) | 11 | 2,175 | Extraction workbench (`ExtractionWorkspace.tsx`), `CandidateTable.tsx` (100-row pagination), `SourceContext.tsx` (250-segment highlight pagination), `RankingControls.tsx`, `ProcessingLimitsPanel.tsx`, `ExtractionConcurrencyController`, and session/localStorage stores. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/exchange/*` (5 files) | 5 | 1,636 | `ExportWorkspace.tsx` (CSV/MD/JSON exports + navigation hub for WP04–WP07), `BackupPanel.tsx` (atomic restore into empty DB), `DataOperationsPanel.tsx` (WP03 staged CSV/TSV import), `QualityInspectorPanel.tsx`, `DataOperationsController`. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/enrichment/*` (2 files) | 2 | 1,288 | `EnrichmentWorkspace.tsx` and `EnrichmentSessionController` implementing the 6-step WP04 gap discovery -> source lookup -> review packet/response -> comparison -> pre-commit backup -> commit pipeline. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/phrasebank/*` (2 files) | 2 | 2,700 | `PhrasebankWorkspace.tsx` and `PhrasebankSessionController` implementing WP05 session-only phrases, editorial rules/profiles, conflict inspector, n-gram demo, portable JSON save/reopen, and presentation exports. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/writing-qa/*` (2 files) | 2 | 1,879 | `WritingQaWorkspace.tsx` and `WritingQaSessionController` implementing WP06 single-document and paired EN/TR advisory QA audits, context span viewer, scoped glossary, and privacy-first exports. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/features/turkish/*` (2 files) | 2 | 1,299 | `TurkishWorkspace.tsx` and `TurkishSessionController` implementing WP07 Turkish/mixed exact + morphology hypothesis + unknown discovery workbench with TR/EN UI locale toggle. | 100% Read (`CONFIRMED-SOURCE`) |
| `src/app/*` (`layout.tsx`, `page.tsx`, `error.tsx`, `globals.css`, + 7 route `page.tsx` wrappers) | 11 | 995 | Root layout, overview home page, error boundary, 825-line custom CSS design system (`globals.css`), and thin route wrappers. | 100% Read (`CONFIRMED-SOURCE`) |
| `scripts/*` (`dev-launcher.mjs`, `dependency-gate.test.mjs`) | 2 | 112 | Loopback dev server launcher (`127.0.0.1:3000`) and Node test gate verifying exact locked npm dependency versions and SRI hashes. | 100% Read (`CONFIRMED-SOURCE`) |

### 3.4 Test Suite Inventory (`tests/**` — 88 Files, 265 Native Tests) (`CONFIRMED-SOURCE` / `HISTORICAL-REPORT`)

| Test Tier | Directory | Files | Native Qualified Count (`1a141d8`) | What It Verifies & Key Coverage |
|---|---|---:|---:|---|
| **Dependency Gate** | `scripts/dependency-gate.test.mjs` | 1 | 4 tests (`node --test`) | Exact versions of 5 runtime + 10 toolchain packages in `package-lock.json`, absence of excluded `@jimtkelly/aho-corasick`, presence of SRI hashes, and `require.resolve` entry points. |
| **Unit & Integration** | `tests/unit/*.test.ts` | 63 | 220 tests (`vitest run`) | Domain schemas, SHA-256 digests, transactional invariants, Aho-Corasick boundaries, `wink-nlp` extraction, C-Value ranking, Markdown prose spans, dictionary packs, RFC 4180 CSV/TSV intake, staging planner, quality inspector, review guard quarantine, phrasebank session/portable/discovery, writing QA single/bilingual/editorial/oracle, Turkish tokenizer/morphology/discovery/oracle, and Final Integrated Review R2/R3/R5/R6 concurrency/privacy/pagination/semantics. |
| **End-to-End Browser** | `tests/e2e/*.spec.ts` | 24 | 39 tests (`playwright test`) | Full browser flows across `/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`, plus `r8-integrated-journey.spec.ts` (full 9-step cross-workspace journey + isolated-context atomic restore). |
| **Production Qualification** | `tests/qualification/production-performance.spec.ts` | 1 | 2 tests (`playwright.qualification.config.ts`) | Production build (`next start`) responsiveness and memory profiling under 5,000 and 10,000 repeated `CD4+. ` synthetic spans with 100-row pagination and C-Value re-ranking. |

---

## 4. Architecture, Dependency Graph, and State-Flow Overview

### 4.1 Clean Layered Dependency Architecture (`CONFIRMED-SOURCE`)

```
+-----------------------------------------------------------------------------------+
| Presentation & Routing Layer (src/app/*, src/features/*, src/components/*)        |
| - 8 Next.js App Router pages (Client Components for interactive workspaces)       |
| - 7 Race-Hardened Controllers (Library, Extraction, DataOps, Enrichment,          |
|   Phrasebank, WritingQa, Turkish) using monotonic epoch/generation tokens         |
+-----------------------------------------+-----------------------------------------+
                                          | calls pure use-cases & ports
                                          v
+-----------------------------------------------------------------------------------+
| Application Layer (src/application/* — 29 modules)                                |
| - Orchestrates extraction, ranking, dictionary lookup, CSV staging, enrichment,   |
|   phrasebank session mutations, writing QA audits, Turkish morphology, exports    |
| - Pure TypeScript functions + async Web Crypto SHA-256 digest verification        |
+--------------------+-----------------------------------------+--------------------+
                     | implements/calls                        | depends on
                     v                                         v
+-----------------------------------------+ +---------------------------------------+
| Adapters Layer (src/adapters/*)         | | Domain Layer (src/domain/* — 26 files)|
| - DexieLibraryRepository (IndexedDB)    | | - Zod v4 schemas & type contracts     |
| - AhoCorasickRegisteredMatcher          | | - Transactional ChangeOp evaluator    |
| - WinkCandidateExtractor + Web Worker   | | - Backup / Portable / Packet envelopes|
| - Markdown prose state machine          | | - ReviewGuard quarantine engine       |
| - SyntheticBiomedicalSourceAdapter      | | - Built-in synthetic fixtures/oracles |
+-----------------------------------------+ +---------------------------------------+
```

### 4.2 Persistence and Data-Flow Boundaries (`CONFIRMED-SOURCE`)

TermForge partitions user data into **four strictly separated storage tiers**:

1. **Canonical Persistent Store (`IndexedDB: termforge-library-v1`):**
   - Managed exclusively by `DexieLibraryRepository` (`src/adapters/storage/dexie-library.ts`).
   - Stores `meta` (`libraryRevision`), `concepts`, `expressions`, `assertions`, `provenance`, `documents` (only when explicitly consented via `retainDocument`), `runs`, `batches`, and `audit`.
   - Written **only** by `/library`, `/extraction`, `/exchange` (restore & staged import), and `/enrichment` (staged additive commit) after human approval.
   - Read-only in `/`, `/phrasebank`, `/writing-qa`, and `/turkish`.
2. **Non-Sensitive User Preference Store (`localStorage`):**
   - Stores only `termforge.processingLimits.v1` (`{ maxDocumentChars, maxOccurrences }`) via `src/features/extraction/processing-limits-store.ts`. Never stores source text or terminology.
3. **In-Memory Session Stores (Module-Scoped / Controller RAM — cleared on page reload):**
   - `session-run-store.ts`: Holds the active `/extraction` source text, title, analysis run, rejected occurrence IDs, session-resolved ambiguous occurrence map, and retained run link across client-side route transitions within the same tab session.
   - `dictionary-pack-store.ts`: Holds enabled read-only dictionary packs in `/extraction`.
   - Feature controllers (`DataOperationsController`, `EnrichmentSessionController`, `PhrasebankSessionController`, `WritingQaSessionController`, `TurkishSessionController`): Hold staged CSV rows, enrichment packets/responses, phrasebank/editorial state, QA manuscripts/findings, and Turkish analysis results exclusively in component-scoped memory (wiped on unmount or reload).
4. **Explicit Portable / Interchange File Envelopes (Browser File Download & Upload):**
   - `termforge-backup` (v1): Complete canonical `LibrarySnapshot` + SHA-256 digest. Restorable only into an empty (`Rev 0`) IndexedDB database.
   - `termforge-dictionary-pack` (v1): Read-only reference dictionary pack + SHA-256 digest (max 1 MiB).
   - `termforge-review-packet` / `termforge-review-response` (v1): Offline enrichment review tasks and quarantined candidate responses + SHA-256 digests (max 2 MiB).
   - `termforge-phrase-editorial-workspace` (v1): Separate portable save/reopen file for WP05 phrasebank and editorial profiles + SHA-256 digest (max 200,000 UTF-16 chars / 2 MiB).
   - Advisory / Presentation Exports (non-restorable): Canonical CSV & Markdown exports (`/exchange`), Phrasebank CSV/MD/TXT presentation exports (`/phrasebank`), Writing QA JSON/MD/CSV reports (`/writing-qa`), and Turkish Analysis JSON/CSV/MD/TXT reports (`/turkish`).

---

## 5. Evidence Boundaries and Governance Status (`CONFIRMED-SOURCE` / `HISTORICAL-REPORT`)

1. **What Was Directly Inspected (`CONFIRMED-SOURCE`):**
   - 100% of `src/**` (93 files), `scripts/**` (2 files), `.github/workflows/termforge-native-qualification.yml` (1 file), root configuration files (`package.json`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `playwright.qualification.config.ts`), governance/evaluation documents (`docs/**`), and unit/E2E/qualification test suites (`tests/**`).
2. **What Comes from Historical Native Qualification Reports (`HISTORICAL-REPORT`):**
   - The 265/265 native pass count (`4` node gate + `220` Vitest + `39` Playwright E2E + `2` production perf observations, 0 moderate+ `npm audit` vulnerabilities) recorded on Ubuntu 24.04 / Node v24.14.1 / npm 11.11.0 at commit `1a141d8` in `docs/evaluation/FINAL-NATIVE-ENGINEERING-QUALIFICATION.md`.
   - As required by `AGENTS.md` and `RESEARCH-ASSIGNMENT.md`, AI Studio's workspace environment is a separately recorded development environment without a `.git` metadata directory; native npm / Playwright CI gate passes are cited as `HISTORICAL-REPORT` and are not re-claimed as native CI runs inside this environment.
3. **Qualification Gate Status (`INTENTIONAL-LIMITATION`):**
   - **G1 / S0 / G2 / WP01–WP07 / Final Integrated Review R1–R10:** Completed within bounded synthetic scope (`DOCX` excluded).
   - **G4 (Real-Data Readiness):** `NOT READY` — all features operate strictly under synthetic-only governance guards.
   - **G5 (Scientific & Linguistic Accuracy Holdout Protocol):** `NOT ESTABLISHED` — synthetic test oracles verify deterministic engineering parity only, not expert-annotated scientific precision/recall or reviewer workload reduction.
   - **Release Approval:** `NOT APPROVED`.
