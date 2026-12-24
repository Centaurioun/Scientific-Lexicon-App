# Decision Record: Retain Current Turkish Locale Folding on Mixed Candidates

- **Status:** Accepted status-quo tradeoff (pending explicit stakeholder sign-off / future prioritization)
- **Recorded date:** 2026-12-24
- **Baseline commit:** `58a57195977c989a78fe4e169513c4ac6ae88771` (`main`)
- **Scope:** Documentation only — zero runtime changes to retrieval, lookup, canonical schemas, persisted datasets, dependencies, or governance gates (`G1`, `G4`, `G5`, `G6`).

## 1. Context and Decision

Bilingual concepts in TermForge (combining English and Turkish expressions, labels, or definitions) are classified as `language: 'mixed'` during hybrid retrieval candidate construction. Under the current implementation, `'mixed'` candidates use Turkish locale lowercasing (`text.toLocaleLowerCase('tr')`), which folds ASCII capital `I` to dotless `ı` (`U+0131`). Separately, `case-insensitive-view` mode in library lookup skips Unicode NFC normalization and falls back to `.toLowerCase()` on `shared` and `undetermined` expressions, which expands dotted capital `İ` (`U+0130`) into two UTF-16 code units (`i\u0307`).

**Decision:** Retain the current runtime behavior in both `src/application/hybrid-retrieval.ts` and `src/application/library-lookup.ts` without modifying production code, frozen schemas, persisted datasets, or governance gates, and explicitly document the known limitations, workarounds, and revisit triggers until the team prioritizes a dedicated fix.

### Retained runtime behavior

1. **`foldScientificCaseForAdvisory` (`src/application/hybrid-retrieval.ts:L801-L809`)**: Retained using `text.toLocaleLowerCase('tr')` when `languageHint === 'mixed'` (as well as `'tr'` or when `TURKISH_CHAR_RE` matches).
2. **`matchesQueryByMode` (`src/application/library-lookup.ts:L61-L66`)**: Retained without `.normalize('NFC')` and without Turkish-safe `İ` handling on `shared` and `undetermined` expressions.

## 2. Verified Root Causes and Evidence

| Area | Source Reference | Observed Behavior |
|---|---|---|
| Bilingual `'mixed'` tagging | `src/application/hybrid-retrieval.ts:L78-L102`, `L466-L517`, `L568` | `resolveCollectionLanguage` returns `'mixed'` whenever a concept or phrasebank entry combines English and Turkish expressions, labels, or definitions. `buildRetrievalCandidatesFromLibrarySnapshot` and `buildRetrievalCandidatesFromPhrasebank` assign `'mixed'` to those candidates. |
| Turkish folding on `'mixed'` | `src/application/hybrid-retrieval.ts:L801-L809` | `foldScientificCaseForAdvisory` applies `text.toLocaleLowerCase('tr')` for `languageHint === 'mixed'`, folding ASCII `I` to `ı` (`U+0131`) without NFC normalization. |
| Exact-tier & lexical degradation | `src/application/hybrid-retrieval.ts:L840-L933` | `evaluateExactMatchTier` and `computeDeterministicLexicalSimilarity` both rely on `foldScientificCaseForAdvisory`. Lowercase English `i` queries fail exact-case and case-insensitive exact-tier matching against uppercase English `I` surfaces on `'mixed'` candidates, falling back to trigram similarity with degraded scores. |
| Short-symbol lexical omission | `src/application/hybrid-retrieval.ts:L1115`, `L1313-L1321` | `retrieveHybridMatches` excludes lexical candidates with `exact.tier === 'none'` and `bestLexScore < minLexicalSimilarity` (`0.2` default), dropping short symbols such as `ig` vs `Ig` (`0.1429 < 0.2`) when no dense vector rescues them. |
| Lookup `İ` expansion & NFD misses | `src/application/library-lookup.ts:L61-L66` | In `case-insensitive-view`, `matchesQueryByMode` does not call `.normalize('NFC')` and uses `.toLowerCase()` for `shared` and `undetermined` expressions. `'İ'.toLowerCase()` expands to `'i\u0307'`, causing `'İnsülin'.toLowerCase().includes('ins')` to return `false`, and NFD `'I\u0307nsülin'` fails to match NFC `'insülin'` under Turkish locale folding. |
| Existing reference pattern (not yet reused) | `src/application/turkish-tokenizer.ts:L105-L112` | `turkishComparisonKey` already applies `input.normalize('NFC')` before 1:1 UTF-16-safe `turkishSurfaceLowercase`, avoiding `U+0307` expansion and NFD mismatches, but `hybrid-retrieval.ts` and `library-lookup.ts` do not currently reuse this pattern. |

## 3. Known Limitations and User Workarounds

### Limitation A: Lowercase English `I` demotion on bilingual (`'mixed'`) concepts

- **Affected queries:** Lowercase English biomarker/term queries containing `i` against uppercase `I` terms on bilingual concepts (e.g., `il-6` vs `IL-6`, `igg` vs `IgG`, `ifn-γ` vs `IFN-γ`, `ic50` vs `IC50`, `insulin` vs `Insulin`).
- **Observed impact:**
  - `il-6` vs `IL-6` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.3333`** (`3/9` trigrams).
  - `igg` vs `IgG` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.2500`** (`2/8` trigrams).
- **User workaround:** Enter the exact uppercase English casing (`IL-6`, `IgG`, `IFN-γ`, `IC50`, `Insulin`) or rely on local dense embeddings when indexed and active.

### Limitation B: Short English `I` symbol lexical omission (`Ig`)

- **Affected queries:** Short two-character symbols starting with `I` searched in lowercase on bilingual (`'mixed'`) concepts (e.g., `ig` vs `Ig`).
- **Observed impact:**
  - `ig` vs `Ig` on `'mixed'`: exact tier `'none'`; lexical similarity drops to **`0.1429`** (`1/7` trigrams), which falls below `minLexicalSimilarity = 0.2`, omitting the candidate from lexical retrieval results.
- **User workaround:** Enter exact uppercase `Ig` or use indexed dense semantic retrieval where available.

### Limitation C: `shared`/`undetermined` `İ` and NFD Turkish clipboard lookup misses

- **Affected queries:** Searching `ins` against a `shared` or `undetermined` `İnsülin` expression in `case-insensitive-view` mode, or pasting NFD-decomposed Turkish text (`I\u0307nsülin`) into `case-insensitive-view` lookup against NFC `insülin` / `İnsülin`.
- **Observed impact:** `lookupExpressions(..., { mode: 'case-insensitive-view' })` returns no match because `'İ'.toLowerCase()` yields `'i\u0307'` (two UTF-16 code units) on `shared`/`undetermined` expressions and `.normalize('NFC')` is not applied before comparison.
- **User workaround:** Retype NFC-composed characters (`İ`, `i`) rather than pasting NFD clipboard text, or filter using exact case (`exact` / `substring` / `prefix` modes).

## 4. Constraints, Guardrails, and Revisit Triggers

- **No production retrieval or lookup edits:** `src/application/hybrid-retrieval.ts` and `src/application/library-lookup.ts` remain unmodified.
- **No schema, dataset, dependency, or gate changes:** Canonical Schema v2, persisted datasets, `package.json`/`package-lock.json`, and governance gates (`G1`, `G4`, `G5`, `G6`) remain untouched.
- **Revisit triggers:** Reopen and prioritize a code fix if users report missed or misranked bilingual biomarkers (`IL-6`, `IgG`, `Ig`, `IFN-γ`, `IC50`, `Insulin`) in:
  - Global Search (`Cmd/Ctrl+K`),
  - Semantic similarity / hybrid retrieval views, or
  - AI review context assembly,
  or if NFD clipboard / `shared`-language `İ` lookup misses impede curation workflows.

## 5. Documented Diagnostic Cases for Future Remediation

Existing unit suites (`tests/unit/fc06-semantic-contract-and-retrieval.test.ts:L193-L250` and `tests/unit/s2-lookup.test.ts:L69-L97`) cover monolingual English, shared, and Turkish terms separately and continue to pass without modification. When a fix is scheduled, add targeted regression coverage for the following five cases:

1. **Bilingual `'mixed'` `IL-6` vs `il-6`:** `evaluateExactMatchTier('il-6', ['IL-6'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('il-6', 'IL-6', 'mixed')` returns `1 / 3` (`0.3333`). Future fix expectation: `case-insensitive-scientific` exact tier and lexical similarity `1`.
2. **Bilingual `'mixed'` `IgG` vs `igg`:** `evaluateExactMatchTier('igg', ['IgG'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('igg', 'IgG', 'mixed')` returns `0.25`. Future fix expectation: `case-insensitive-scientific` exact tier and lexical similarity `1`.
3. **Bilingual `'mixed'` `Ig` vs `ig`:** `evaluateExactMatchTier('ig', ['Ig'], 'mixed')` currently returns `tier: 'none'` and `computeDeterministicLexicalSimilarity('ig', 'Ig', 'mixed')` returns `1 / 7` (`0.1429 < 0.2`), causing `retrieveHybridMatches` to omit the candidate lexically. Future fix expectation: `case-insensitive-scientific` exact tier and lexical inclusion.
4. **`shared` `İnsülin` vs `ins` in `case-insensitive-view`:** `lookupExpressions` with `{ query: 'ins', mode: 'case-insensitive-view' }` currently misses a `shared`-language expression `'İnsülin'` because `'İ'.toLowerCase()` produces `'i\u0307'`. Future fix expectation: matches `'İnsülin'` while preserving stored Unicode text.
5. **NFD `I\u0307nsülin` vs NFC `insülin` in `case-insensitive-view`:** `lookupExpressions` with `{ query: 'I\u0307nsülin', mode: 'case-insensitive-view', language: 'tr' }` (or NFD stored text queried with NFC `'insülin'`) currently misses due to absent `.normalize('NFC')`. Future fix expectation: matches across NFC/NFD canonical equivalents without mutating stored text.
