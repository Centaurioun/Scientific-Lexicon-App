# WP07 Turkish & Advanced Features (`U1`–`U9`) — Implementation Ledger

- **Date:** 2026-12-01
- **Starting Baseline:** WP01–WP06 bounded synthetic acceptance (`369c5ac7d013fa9932148d5eb8f75cc42a2eb42e`, GitHub Actions run `46539954114`, `235/235` native PASS)
- **Status:** `IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`

## Added Files

### Domain & Synthetic Fixtures
- `src/domain/turkish-analysis.ts` — U1 strict versioned immutable contracts (`TURKISH_ANALYSIS_SCHEMA_VERSION = 1`, `TURKISH_ANALYSIS_ENGINE_VERSION = 'turkish-analysis-v1'`, `TURKISH_MORPHOLOGY_POLICY_VERSION = 'tr-morph-v1'`, `TURKISH_DISCOVERY_POLICY_VERSION = 'tr-surface-ngram-v1'`, `TURKISH_REPORT_FORMAT = 'termforge-turkish-analysis-report'`, `TURKISH_LIMITS`), UTF-16 & split-surrogate span invariants (`isSplitSurrogateSpan`), `computeTurkishInputDigest`, `compareTurkishSpans`, and request/result `.strict()` parsers.
- `src/domain/synthetic-turkish-fixtures.ts` — U8 project-owned synthetic Turkish/mixed canonical termbase (`12` expressions, `10` concepts, including homonym `yüz` and protected `p53`), representative Markdown fixture (`582` UTF-16 code units with `#`, `🧬` surrogate emoji, inline code, URL link, code fence, `I/İ/ı`, `p53`/`P53`, `CD4+`, `HLA-B27`, `p53'ün`, inflected `periodontal bağın`/`periodontal bağlarda`/`kök hücrelerin`, near-miss `bağler` & `periodontal bağmış`), deterministic oracle expectations, and explicit G5 separation notice.

### Application Services (Read-Only / Session-Only)
- `src/application/turkish-tokenizer.ts` — U2 bounded Unicode lexical/symbol scanner preserving original UTF-16 offsets, conservative Markdown/TXT boundary exclusion (`parseMarkdownDocument`, `validateParsedDocument`), 1:1 UTF-16 `turkishSurfaceLowercase` (`I→ı`, `İ→i` without U+0307 expansion), combining marks, surrogate emoji, scientific symbol tokens (`p53`, `P53`, `CD4+`, `CD4++`, `HLA-B27`, Greek `TNF-α`), apostrophe subclassification (`lexical-apostrophe` vs `symbol-apostrophe`), decimals (`0.05`, `0,05`), abbreviations (`Dr.`, `Prof.`, `vb.`), and `maxTokens` overflow handling (`incomplete: true`).
- `src/application/turkish-morphology.ts` — U3 independent exact registered pass (`AhoCorasickRegisteredMatcher` over `tr` + `shared` + optional `en` in `mixed` mode) plus closed 40-rule nominal inflection table (`TR_MORPH_RULES`, at most 1 plural + 1 case suffix chain) over unprotected `tr`-tagged pure lexical bases with strict vowel harmony/voiceless assimilation/buffer checks, preserved homonym ambiguity, exact-overlap tagging (`exactRegisteredOverlap`), `I/İ` separation, and explicit `symbol-or-numeric-apostrophe` notices without stripping.
- `src/application/turkish-discovery.ts` — U4 empty-lexicon compatible bounded surface n-gram discovery (`1..5` contiguous tokens within same section/sentence, whitespace-gap bounded, stop-cue filtered, symbol-aware, nested spans preserved, descriptive frequency/offset ranking) and `combineAndRankTurkishSpans` deduplicated merge.
- `src/application/turkish-engine.ts` — U5 integrated session-only orchestration (`runTurkishAnalysis`, `compareExactVsMorphologyOnFixture`), shared `OccurrenceLimitTracker` budget caps (`incomplete: true`), and `AbortSignal` cancellation.
- `src/application/turkish-export.ts` — U7 deterministic JSON/CSV/Markdown/TXT advisory report exporter (`termforge-turkish-analysis-report` v1) refusing `incomplete: true` results, omitting full raw input text by default, gating `±48` char excerpts on explicit synthetic consent, escaping CSV formula prefixes RFC-4180 safely, and remaining incompatible with canonical/WP05 backups.

### UI & Route
- `src/features/turkish/turkish-controller.ts` — Session-only state controller with immediate stale invalidation on text/mode/format/toggle/snapshot changes, `AbortController` cancellation, React StrictMode `activate()`/`dispose()` lifecycle, read-only session demo termbase toggle, and `buildExport` stale guard.
- `src/features/turkish/TurkishWorkspace.tsx` — Turkish-default `/turkish` workspace with in-workspace `TR / EN` toggle, prominent session-only/G4/G5/DOCX boundary banner, read-only canonical IndexedDB load, optional session demo termbase + synthetic fixture loader, `tr`/`mixed` & Markdown/TXT selectors, exact UTF-16 `<mark data-testid="tr-highlighted-span">` viewer, `25/page` pagination, layered tabs (`Combined`, `Exact`, `Morphology`, `Unknown`, `Glossary`, `Coverage & Limits`, `Export Report`), and explicit manual-curation `/library` link.
- `src/app/turkish/page.tsx` — Next.js App Router entry point for `/turkish`.

### Tests & Review Register
- `tests/unit/turkish-analysis-domain.test.ts` — U1 schema strictness, UTF-16 emoji & split-surrogate validation, digest & ordering tests.
- `tests/unit/turkish-tokenizer.test.ts` — U2 UTF-16 slice alignment, Markdown exclusions, `I/İ/ı`, emoji, symbols, apostrophes, and `maxTokens` overflow tests.
- `tests/unit/turkish-morphology.test.ts` — U3 40-rule harmony/assimilation enforcement, `bağler`/`bağmış`/`İside` rejections, `yüzler` homonym ambiguity, `p53'ün` symbol protection, exact overlap separation, and English-tag exclusion tests.
- `tests/unit/turkish-discovery.test.ts` — U4 empty-lexicon discovery, multi-token `≤5` bounds, sentence/section breaks, stop-cue filtering, nested preservation, and merged ranking tests.
- `tests/unit/turkish-engine.test.ts` — U5 engine integration, exact-only vs exact+morphology parity comparison, `AbortSignal`, shared caps, and WP06 opt-in `turkish-morphology-advisory` hook tests.
- `tests/unit/turkish-export-privacy.test.ts` — U7 export refusal on `incomplete`/unconsented excerpts, default raw-text omission, RFC-4180 formula-safe CSV escaping, backup parser incompatibility, stale invalidation, zero-fetch privacy, and `50k`-char/`500`-expr scale drill.
- `tests/unit/turkish-oracle.test.ts` — U8 synthetic Turkish/mixed fixture oracle & deterministic `canonicalJson` parity tests.
- `tests/e2e/s7-turkish-advanced.spec.ts` — Live Chromium E2E covering `/exchange` -> `/turkish`, `TR/EN` toggle, empty-lexicon discovery, synthetic TR/mixed analysis, UTF-16 span highlight, morphology & coverage tabs, sentinel-excluded JSON download, edit invalidation, reload clearing, `Rev 0` isolation, and `0` external requests.
- `docs/evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md` — Consolidated WP01–WP07 non-blocking residual & governance register (`FIR-01`..`FIR-11`) for the future post-WP07 Final Integrated Review.
- `docs/evaluation/WP07-ACCEPTANCE.md` — U1–U9 bounded acceptance and verification report.
- `docs/handoffs/WP07-IMPLEMENTATION-LEDGER.md` — This ledger.

## Modified Files
- `src/domain/writing-qa.ts` — Additive opt-in `'turkish-morphology-advisory'` `QaFindingKind` included in `NO_SUGGESTION_KINDS` (`suggestedForm: null` enforced).
- `src/application/writing-qa-engine.ts` — Optional `enableTurkishMorphologyAdvisories?: boolean` (defaults to `false`; zero change to default WP06 behavior).
- `src/features/exchange/ExportWorkspace.tsx` — Added secondary `<Link href="/turkish" data-testid="nav-turkish-link">Turkish Analysis (TR)</Link>` next to `Scientific Writing QA` (preserving `AppHeader.tsx` and `/` 4-link shell invariant).
- `docs/handoffs/CURRENT-STATE.md` — Appended non-destructive WP07 implementation checkpoint.
- `docs/README.md` — Appended non-destructive WP07 documentation checkpoint.

## Unmodified Protected Baseline Files
- `package.json` (`15` exact direct dependencies), `package-lock.json` (authoritative on GitHub), `src/domain/schema.ts` (v1), `src/domain/backup.ts` (v1), `src/adapters/storage/dexie-library.ts`, `src/components/AppHeader.tsx`, `scripts/dev.mjs`, `next.config.ts`, `playwright.config.ts`, `.github/workflows/termforge-native-qualification.yml`.
