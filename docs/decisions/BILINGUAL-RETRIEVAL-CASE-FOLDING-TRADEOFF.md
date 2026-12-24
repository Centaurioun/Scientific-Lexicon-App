# Historical Baseline Characterization: Bilingual Retrieval & Lookup Case Folding

- **ID / Audit Reference:** `DATA-09` (preliminary comparative audit `TF-INT-07`, 2026-12-25)
- **Status:** Historical baseline characterization — status-quo deferral **NOT approved**; superseded pending a qualified owner decision on PR `#55` / `#57`.
- **Approval & Authorization:** **No owner approval, merge approval, or implementation authorization is established** by this document or by the preliminary `TF-INT-07` static comparative audit (independent CI/test execution and full six-cycle audit remain pending).
- **Recorded date:** 2026-12-24 (revised 2026-12-25 following `TF-INT-07` preliminary comparative audit)
- **Baseline commit:** `58a57195977c989a78fe4e169513c4ac6ae88771` (`main`)
- **Scope:** Documentation only — zero runtime changes to retrieval, lookup, canonical schemas, persisted datasets, dependencies, or governance gates (`G1`, `G4`, `G5`, `G6`).

## 1. Context, Disposition, and Superseding Path

Bilingual concepts in TermForge (combining English and Turkish expressions, labels, or definitions) are classified as `language: 'mixed'` during hybrid retrieval candidate construction. Under the baseline implementation at `58a57195977c989a78fe4e169513c4ac6ae88771`, `'mixed'` candidates use Turkish locale lowercasing (`text.toLocaleLowerCase('tr')`), which folds ASCII capital `I` to dotless `ı` (`U+0131`). Separately, `case-insensitive-view` mode in library lookup skips Unicode NFC normalization and falls back to `.toLowerCase()` on `shared` and `undetermined` expressions, which expands dotted capital `İ` (`U+0130`) into two UTF-16 code units (`i\u0307`).

**Disposition:** This document preserves the verified defect characterization and reproducible diagnostic evidence at `58a57195977c989a78fe4e169513c4ac6ae88771` as a **historical baseline only**. It does **not** establish stakeholder sign-off or owner approval to accept the status quo. Deferral of these reproducible defects is **superseded** pending a qualified owner decision across the candidate remediation PRs:

- **PR `#55` (per-surface language metadata + NFC case folding):** Noted in the preliminary `TF-INT-07` static review as the preferred architectural direction over dual-key folding, subject to resolving open technical and contract verification items (multi-language surface ambiguity/provenance, NFC raw-vs-canonical lookup and `exact-case-unicode` tier contract, original matched surface, alias alignment, embedding digest parity, and independent CI/test execution plus full six-cycle audit).
- **PR `#57` (NFC normalization + dual-key mixed-candidate matching):** Explicitly accepts Turkish ASCII `I` matching dotted `i` via English folding as a precision tradeoff rather than full Turkish semantic preservation; useful biomarker and ranking regression cases should be evaluated without combining both folding implementations independently.

Neither this historical baseline record nor the preliminary `TF-INT-07` static audit grants approval or implementation authorization for `#55`, `#57`, or any runtime modification.

### Baseline runtime behavior (at `58a57195977c989a78fe4e169513c4ac6ae88771`)

1. **`foldScientificCaseForAdvisory` (`src/application/hybrid-retrieval.ts:L801-L809`)**: Uses `text.toLocaleLowerCase('tr')` when `languageHint === 'mixed'` (as well as `'tr'` or when `TURKISH_CHAR_RE` matches).
2. **`matchesQueryByMode` (`src/application/library-lookup.ts:L61-L66`)**: Omits `.normalize('NFC')` and Turkish-safe `İ` handling on `shared` and `undetermined` expressions.

## 2. Verified Root Causes and Historical Baseline Evidence

| Area | Source Reference | Observed Behavior |
|---|---|---|
| Bilingual `'mixed'` tagging | `src/application/hybrid-retrieval.ts:L78-L102`, `L466-L517`, `L568` | `resolveCollectionLanguage` returns `'mixed'` whenever a concept or phrasebank entry combines English and Turkish expressions, labels, or definitions. `buildRetrievalCandidatesFromLibrarySnapshot` and `buildRetrievalCandidatesFromPhrasebank` assign `'mixed'` to those candidates. |
| Turkish folding on `'mixed'` | `src/application/hybrid-retrieval.ts:L801-L809` | `foldScientificCaseForAdvisory` applies `text.toLocaleLowerCase('tr')` for `languageHint === 'mixed'`, folding ASCII `I` to `ı` (`U+0131`) without NFC normalization. |
| Exact-tier & lexical degradation | `src/application/hybrid-retrieval.ts:L840-L933` | `evaluateExactMatchTier` and `computeDeterministicLexicalSimilarity` both rely on `foldScientificCaseForAdvisory`. Lowercase English `i` queries fail exact-case and case-insensitive exact-tier matching against uppercase English `I` surfaces on `'mixed'` candidates, falling back to trigram similarity with degraded scores. |
| Short-symbol lexical omission | `src/application/hybrid-retrieval.ts:L1115`, `L1313-L1321` | `retrieveHybridMatches` excludes lexical candidates with `exact.tier === 'none'` and `bestLexScore < minLexicalSimilarity` (`0.2` default), dropping short symbols such as `ig` vs `Ig` (`0.1429 < 0.2`) from lexical retrieval. |
| Lookup `İ` expansion & NFD misses | `src/application/library-lookup.ts:L61-L66` | In `case-insensitive-view`, `matchesQueryByMode` does not call `.normalize('NFC')` and uses `.toLowerCase()` for `shared` and `undetermined` expressions. `'İ'.toLowerCase()` expands to `'i\u0307'`, causing `'İnsülin'.toLowerCase().includes('ins')` to return `false`, and NFD `'I\u0307nsülin'` fails to match NFC `'insülin'` under Turkish locale folding. |
| Existing reference pattern (not yet reused) | `src/application/turkish-tokenizer.ts:L105-L112` | `turkishComparisonKey` already applies `input.normalize('NFC')` before 1:1 UTF-16-safe `turkishSurfaceLowercase`, avoiding `U+0307` expansion and NFD mismatches, but `hybrid-retrieval.ts` and `library-lookup.ts` do not currently reuse this pattern. |

## 3. Known Baseline Limitations and Interim Workaround Boundaries

### Limitation A: Lowercase English `I` demotion on bilingual (`'mixed'`) concepts

- **Affected queries:** Lowercase English biomarker/term queries containing `i` against uppercase `I` terms on bilingual concepts (e.g., `il-6` vs `IL-6`, `igg` vs `IgG`, `ifn-γ` vs `IFN-γ`, `ic50` vs `IC50`, `insulin` vs `Insulin`).
- **Observed impact:**
  - `il-6` vs `IL-6` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.3333`** (`3/9` trigrams).
  - `igg` vs `IgG` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.2500`** (`2/8` trigrams).
- **Interim workaround & boundary:** Enter exact uppercase English casing (`IL-6`, `IgG`, `IFN-γ`, `IC50`, `Insulin`) for deterministic lexical matching under baseline code. **Dense semantic retrieval must not be treated as a guaranteed workaround:** local embeddings are optional, depend on model availability and indexing state, may be disabled or unindexed, and do not guarantee exact-symbol recall.

### Limitation B: Short English `I` symbol lexical omission (`Ig`)

- **Affected queries:** Short two-character symbols starting with `I` searched in lowercase on bilingual (`'mixed'`) concepts (e.g., `ig` vs `Ig`).
- **Observed impact:**
  - `ig` vs `Ig` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.1429`** (`1/7` trigrams), which falls below `minLexicalSimilarity = 0.2`, omitting the candidate from lexical retrieval results.
- **Interim workaround & boundary:** Enter exact uppercase `Ig` for deterministic lexical inclusion under baseline code. **Dense semantic retrieval is not a guaranteed workaround** for short-symbol omission (it may be unavailable, disabled, or unindexed, and cannot be relied upon to rescue two-character symbols such as `ig`).

### Limitation C: `shared`/`undetermined` `İ` and NFD Turkish clipboard lookup misses

- **Affected queries:** Searching `ins` against a `shared` or `undetermined` `İnsülin` expression in `case-insensitive-view` mode, or pasting NFD-decomposed Turkish text (`I\u0307nsülin`) into `case-insensitive-view` lookup against NFC `insülin` / `İnsülin`.
- **Observed impact:** `lookupExpressions(..., { mode: 'case-insensitive-view' })` returns no match because `'İ'.toLowerCase()` yields `'i\u0307'` (two UTF-16 code units) on `shared`/`undetermined` expressions and `.normalize('NFC')` is not applied before comparison.
- **Interim workaround & boundary:** Retype NFC-composed characters (`İ`, `i`) rather than pasting NFD clipboard text, or filter using exact case (`exact` / `substring` / `prefix` modes).

## 4. Constraints, Guardrails, and Remediation Governance

- **No production retrieval or lookup edits in this record:** `src/application/hybrid-retrieval.ts` and `src/application/library-lookup.ts` remain unmodified in this documentation PR.
- **No schema, dataset, dependency, or gate changes:** Canonical Schema v2, persisted datasets, `package.json`/`package-lock.json`, and governance gates (`G1`, `G4`, `G5`, `G6`) remain untouched.
- **Why passive user-report revisit triggers are insufficient:** TermForge is a local-first application with **no external analytics or telemetry**, and the retrieval/lookup defects in Sections 2–3 are **deterministically reproducible** against baseline `58a57195977c989a78fe4e169513c4ac6ae88771`. Deferring a known reproducible retrieval defect behind ad-hoc user reports is therefore insufficient.
- **Remediation governance:** Status-quo deferral is superseded by the qualified owner decision between PR `#55` and PR `#57` following independent CI/test verification and full six-cycle audit. This baseline record is informational only and does not authorize merging or implementing any runtime change.

## 5. Reproducible Baseline Diagnostic Cases

Existing baseline unit suites (`tests/unit/fc06-semantic-contract-and-retrieval.test.ts:L193-L250` and `tests/unit/s2-lookup.test.ts:L69-L97`) cover monolingual English, shared, and Turkish terms separately and continue to pass without modification at `58a57195977c989a78fe4e169513c4ac6ae88771`. Any qualified remediation (evaluated across `#55` / `#57`) should be verified against the following five reproducible baseline cases (in addition to multi-language provenance, NFC contract, and Turkish precision checks):

1. **Bilingual `'mixed'` `IL-6` vs `il-6`:** `evaluateExactMatchTier('il-6', ['IL-6'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('il-6', 'IL-6', 'mixed')` returns `1 / 3` (`0.3333`). Remediation expectation: `case-insensitive-scientific` exact tier and lexical similarity `1`.
2. **Bilingual `'mixed'` `IgG` vs `igg`:** `evaluateExactMatchTier('igg', ['IgG'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('igg', 'IgG', 'mixed')` returns `0.25`. Remediation expectation: `case-insensitive-scientific` exact tier and lexical similarity `1`.
3. **Bilingual `'mixed'` `Ig` vs `ig`:** `evaluateExactMatchTier('ig', ['Ig'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('ig', 'Ig', 'mixed')` returns `1 / 7` (`0.1429 < 0.2`), causing `retrieveHybridMatches` to omit the candidate lexically. Remediation expectation: `case-insensitive-scientific` exact tier and lexical inclusion.
4. **`shared` `İnsülin` vs `ins` in `case-insensitive-view`:** `lookupExpressions` with `{ query: 'ins', mode: 'case-insensitive-view' }` currently misses a `shared`-language expression `'İnsülin'` because `'İ'.toLowerCase()` produces `'i\u0307'`. Remediation expectation: matches `'İnsülin'` while preserving stored Unicode text.
5. **NFD `I\u0307nsülin` vs NFC `insülin` in `case-insensitive-view`:** `lookupExpressions` with `{ query: 'I\u0307nsülin', mode: 'case-insensitive-view', language: 'tr' }` (or NFD stored text queried with NFC `'insülin'`) currently misses due to absent `.normalize('NFC')`. Remediation expectation: matches across NFC/NFD canonical equivalents without mutating stored text (with explicit raw-vs-canonical contract verification for case-sensitive modes).
