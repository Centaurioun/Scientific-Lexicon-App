# A03 — Independent scientific correctness review

**Disposition: NEEDS WORK (bounded corrections).**

**Reviewed source:** `4fad756f14d5707373eb25423456544c89708982`

**Method:** static source and test inspection only; no tests executed, no live AI/provider use, and no real manuscript or private data accessed.

**Scope:** concept/expression identity; scientific notation and Unicode; Turkish/bilingual handling; extraction and semantic candidates; writing QA, definitions and abbreviation checks; assertions/provenance and human review; synthetic evaluations; likely false positives, false negatives and silent corruption.

## Findings

### A03-1 — Same numeric surface can conceal locale-dependent magnitude

**Severity:** Medium

**Confidence:** High

**Evidence class:** direct source trace and locale semantics; counterexample inferred from code, not executed.

`normalizeNumericSurface` replaces every decimal comma with a dot (`src/application/writing-qa-bilingual.ts:105-110`), and the resulting keys are joined across source and target tokens (`:999-1022`). More precisely, EN `1,000` conventionally denotes one thousand, while TR `1,000` conventionally denotes one with three decimal places. Since the surfaces are identical, the current comparator accepts them without a finding; the language-specific interpretation is never consulted by numeric extraction/normalization. This is a genuine locale-dependent magnitude false negative for an ambiguous grouped/decimal form. The previous example EN `1,000` vs TR `1.000` was incorrect: those conventional forms both denote one thousand. The existing positive test covers `0.05` ↔ `0,05` and percentages; its negative control checks `42` ↔ `24`, not ambiguous grouping (`tests/unit/writing-qa-bilingual.test.ts:127-139,178-183,247-255`).

**Minimal correction:** retain source and target language/locale context when interpreting numeric tokens. For ambiguous grouping/decimal shapes, emit an ambiguity/review finding (or otherwise avoid claiming numeric equivalence), rather than assuming identical text means identical value. Preserve the tested localized decimal case `0.05` ↔ `0,05`; keep `%45`/`45%` as a separately tested formatting rule.

**Discriminating synthetic tests:** (1) EN `0.05` vs TR `0,05` remains equivalent; (2) EN `1,000` vs TR `1,000` is identified as locale-ambiguous rather than silently accepted as equal (these spellings have different conventional magnitudes); (3) EN `1,000.5` vs TR `1.000,5` follows an explicit grouping rule if supported, otherwise reports ambiguity; (4) preserve exact UTF-16 spans on each side. These are proposed tests only; no runtime reproduction was performed.

### A03-2 — Canonically equivalent Turkish text can miss advisory matches

**Severity:** Low (Turkish advisory false negative)

**Confidence:** High

**Evidence class:** direct source trace; Unicode transformation consequence, not executed.

`turkishSurfaceLowercase` preserves string length and maps precomposed `İ` to `i`, but does not normalize combining sequences (`src/application/turkish-tokenizer.ts:81-103`). Thus registered `İstatistik` is keyed as `istatistik`, while canonically equivalent decomposed `I\u0307statistik` is transformed as `ı\u0307statistik`; these keys differ. The bilingual Turkish lexical advisory compares those keys directly (`src/application/writing-qa-bilingual.ts:205-230`). This causes a false negative for decomposed input even though source offsets can remain untouched by normalizing a separate comparison key. Current tests cover composed Turkish I/İ/ı/i, some combining marks, and exact spans, but not the equivalent `İ` versus `I + U+0307` pair (`tests/unit/turkish-tokenizer.test.ts:9-13,60,68-71`; `tests/unit/writing-qa-bilingual.test.ts:120-193`).

**Minimal correction:** normalize comparison keys to NFC before Turkish-aware case mapping (or implement an equivalent canonical key); continue slicing/displaying the original text and returning original UTF-16 offsets. Do not normalize canonical expression text or scientific identifiers in storage.

**Discriminating synthetic tests:** registered composed `İstanbul` matches decomposed `I\u0307stanbul` in advisory matching, and vice versa; assert exact returned offsets/surface against the original string. Include dotless `I`/`ı` controls to ensure canonical normalization does not erase Turkish letter distinctions.

## Source areas reviewed and bounded observations

- **Concept and expression identity:** the terminology QA path carries canonical `conceptId` and `expressionId` separately, preserves ambiguous homonyms, and resolves a preferred suggestion only when there is one unique text for the relevant language (`src/application/writing-qa-terminology.ts:290-325,409-423`). Exact canonical protection is assertion-bound to active assertion status, expression ID, field and exact value (`src/domain/schema.ts:1021-1032`). No identity collapse defect was established in the inspected QA path.
- **Notation and original spans:** terminology tests explicitly distinguish `p53`/`P53`, `CD4+`/`CD4++`, HLA forms, homonyms, protected expressions and Markdown exclusions, and assert that spans slice the original UTF-16 text (`tests/unit/writing-qa-terminology.test.ts:154-221`). Turkish tokenization similarly preserves exact slices and treats scientific symbols atomically (`tests/unit/turkish-tokenizer.test.ts:26-52`). These are meaningful synthetic controls, not broad scientific accuracy evidence.
- **Abbreviations/definitions:** first-mention abbreviation QA is implemented as an advisory on an unambiguous concept with one preferred form; it compares earliest registered abbreviation/acronym and preferred-form occurrences and forbids auto-rewrite (`src/application/writing-qa-terminology.ts:681-755`). Tests cover abbreviation-before-expansion, expansion-first and homonymous abbreviation suppression (`tests/unit/block01-b1-07-bilingual-and-abbreviations.test.ts:98-193`). This is registered-expression policy, not general acronym discovery or proof that an arbitrary abbreviation is correctly defined. That limitation is intentional per the approved B02 boundary; no new acronym feature is recommended here.
- **Turkish analysis:** the engine describes limited deterministic surface/suffix heuristics, expected false negatives, no full Turkish morphological analyzer, and no automatic canonical write (`src/application/turkish-engine.ts:42-47`). Exact matching, optional morphology hypotheses and unknown candidate discovery have separate coverage reporting (`:63-196`). These disclosed limits are intentional; do not promote them to linguistic completeness.
- **Extraction and semantic candidates:** extraction retains source occurrences and candidate evidence/reasons; ranking uses case-sensitive contiguous token containment (`src/domain/candidate-evidence.ts:25-34`, `src/application/ranking.ts:110-137`). The scientific-quality benchmark explicitly labels synthetic precision/recall as descriptive and says it does not establish G5 (`src/application/candidate-quality.ts:961-965,967-979`). No independent empirical recall/precision claim is supported by that oracle.
- **Human review and provenance:** the inspected shared-review status logic distinguishes awaiting review, decided, deferred and committed; assertion protection is not a synonym for truth or human acceptance (`src/application/shared-terminology-review.ts:1072-1108`, `src/domain/schema.ts:1021-1032`). This review did not exhaustively audit every write, receipt, or recovery path; that is outside A03’s scientific-correctness conclusion.
- **Scope of oracle coverage:** tests exercise curated synthetic counterexamples and useful invariants, but do not provide a representative bilingual scientific holdout or independent expert adjudication. They establish specific code behavior only. G5 scientific validity remains NOT ESTABLISHED, consistent with current handoff and approved gates.

## Six-Cycle review

1. **Intent and scope:** assess whether the existing scientific writing and bilingual QA behavior preserves terminology and flags numeric/lexical discrepancies. Limited static review only; no redesign or implementation.
2. **Architecture and semantics:** concept and expression identity remain distinct in the inspected terminology route; proposed Unicode handling applies only to a derived match key. Numeric localization currently collapses two different interpretations and needs explicit ambiguity semantics.
3. **Evidence and reuse:** inspected pinned source and relevant synthetic tests. The focused tests support known exact behaviors, not overall scientific validity. No runtime evidence was generated in this review.
4. **Failure and integrity:** identified a plausible numeric magnitude false negative and a canonical Unicode false negative. Both can be corrected without mutating source text, canonical strings, spans, or provenance.
5. **Efficiency and delivery:** smallest fixes belong in bilingual numeric key construction and Turkish advisory comparison key construction, with focused synthetic counterexamples; no dependency or model is needed.
6. **Challenge and reconcile:** preserve current deliberate boundaries: no automatic truth validation, no generalized acronym discovery, no unconditional scientific normalization, no changes to real-data/G5 status. Re-review the exact corrected behavior with asymmetric positive/negative fixtures before claiming closure.

## Review limitations

This was a bounded static review of the pinned checkout, not an exhaustive audit of every caller, language pair, assertion lifecycle or browser interaction. No test command was run. The two findings are source-derived candidates for narrowly discriminating tests; their predicted behavior was reasoned from the code, not experimentally reproduced here. No source or test files were changed.
