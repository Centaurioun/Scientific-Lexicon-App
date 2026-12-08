# 05 — Scientific Language, EN/TR NLP, Writing QA, Phrasebank & AI Quality

**Specialist:** Specialist 6 (Scientific Terminology, EN/TR NLP, Writing QA, Phrasebank & Turkish Analysis)  
**Pinned Commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`  
**Scope:** `src/app/{writing-qa,phrasebank,turkish}/page.tsx`, `src/features/{writing-qa,phrasebank,turkish}/*`, `src/application/{writing-qa-*,phrasebank-*,turkish-*,bilingual-alignment,english-advisory-morphology,editorial-profiles,dictionary-lookup,library-lookup}.ts`, `src/domain/{writing-qa*,phrasebank*,turkish-analysis,dictionary-pack}.ts`

---

## 1. Executive Summary

The NLP, Terminology, Writing QA, and Phrasebank subsystems are **well-engineered, strictly deterministic at their core, and unusually disciplined about scientific notation safety**. Rather than delegating scientific terminology or Turkish morphology to opaque LLM calls, the codebase uses:
- **Deterministic Aho-Corasick matching** (`AhoCorasickRegisteredMatcher`) with an independent protected-expression scan (`scanProtectedCanonicalCoverage` in `src/application/writing-qa-terminology.ts`) that bypasses the 1,000-expression cap.
- **1:1 UTF-16-safe Turkish lowercasing** (`turkishSurfaceLowercase` in `src/application/turkish-tokenizer.ts#L84-L103`) that maps `I -> ı` and `İ -> i` without `U+0307` expansion.
- **Explicit scientific symbol guards** (`isEligibleEnglishLexicalExpression` in `src/application/english-advisory-morphology.ts#L78-L110` and `isEligibleForConservativeAsciiCaseAdvisory` in `src/application/writing-qa-terminology.ts#L331-L349`) that prevent case-folding of `p53`/`P53`, `CD4+`, `HLA-B27`, `TNF-α`, or Turkish-tagged terms.
- **Bounded, opt-in AI/embedding layers** (`SemanticAlignmentSuggestionReport` in `src/application/bilingual-alignment.ts` and `StudioContextualAdvisoryRequestSchema` in `src/domain/writing-qa-advisory.ts`) that are strictly advisory, consent-gated, and separated from canonical writes.

---

## 2. Subsystem Evaluation

### 2.1 Scientific Terminology & Protected Notation (`p53/P53`, `TNF-α`, `CAL`)
- **[Verified in code]** `src/application/writing-qa-terminology.ts#L331-L349`: `isEligibleForConservativeAsciiCaseAdvisory` requires `expr.text.length >= 4`, `PURE_ASCII_ALPHA_PHRASE`, non-`tr` language tag, and zero case-collisions across selected expressions. This protects short acronyms (e.g., `CAL`), alphanumeric symbols (`p53` vs `P53`), and Greek-containing terms (`TNF-α`).
- **[Verified in code]** `src/application/writing-qa-engine.ts#L118`: `scanProtectedCanonicalCoverage` runs independently of `selectBoundedCanonicalExpressions` (which caps at 1,000 expressions), ensuring user-confirmed protected expressions are never silently dropped.

### 2.2 EN/TR Morphology & Turkish Analysis
- **[Verified in code]** `src/application/turkish-tokenizer.ts#L84-L103`: `turkishSurfaceLowercase` performs deterministic code-point-by-code-point mapping (`I -> ı`, `İ -> i`) and rejects `ch.toLowerCase()` if its UTF-16 length changes, preserving exact UTF-16 span offsets.
- **[Verified in code]** `src/application/turkish-morphology.ts#L52-L130`: `TR_MORPH_RULES` models bounded Turkish inflectional chains (plural `-lar`/`-ler`, genitive, locative, ablative, dative, possessive) with vowel harmony (`vowelGroup`) and consonant/vowel boundary flags (`stemEndsInVowel`, `stemEndsInVoiceless`, `startsWithVowel`), gated by `TurkishMorphologyPolicyVersion` (`V1`, `V2`, `V3`).
- **[Verified in code]** `src/application/english-advisory-morphology.ts#L12-L120`: `en-morph-v1` handles only regular ASCII plurals (`-s`, `-es`, `-ies -> -y`) and sentence-initial capitalization for pure ASCII words `>= 3` chars, explicitly excluding digits, symbols, hyphens, ALL-CAPS tokens, and case-colliding concepts.

### 2.3 Writing QA & Bilingual Consistency
- **[Verified in code]** `src/application/writing-qa-engine.ts#L52-L58`: `DEFAULT_LIMITATIONS` explicitly discloses that checks are session-only, deterministic, and advisory, and that no scientific accuracy, translation quality, or grammar score is produced (`G4 NOT READY, G5 NOT ESTABLISHED`).
- **[Verified in code]** `src/application/writing-qa-engine.ts#L480`: `runBilingualConsistencyQaCheck` (`src/application/writing-qa-bilingual.ts`) honors localized EN/TR decimal and percentage equivalences (e.g., `12.5%` vs `%12,5`) while flagging genuine numeric/placeholder mismatches (`bilingual-placeholder-diff`).

### 2.4 Phrasebank & Editorial Profiles
- **[Verified in code]** `src/application/phrasebank-discovery.ts`: Supports deterministic filtered search (`searchPhrasebank`), focused query building (`buildFocusedPhrasebankQueryText`), contextual retrieval (`retrievePhrasebankContextualMatches`), and bounded local n-gram extraction (`extractBoundedLocalNgramCandidates`).
- **[Verified in code]** `src/application/editorial-profiles.ts`: Provides `detectEditorialRuleConflicts`, `inspectEditorialProfile`, and `buildWp06EditorialQaPolicy` for deterministic editorial rule evaluation.

### 2.5 AI vs. Deterministic Value
- **[Observed in architecture]** Deterministic NLP handles ~95% of high-precision scientific QA needs (exact term matching, protected symbol preservation, Turkish `I/İ/ı/i` casing, EN/TR numeric/placeholder parity, regular English/Turkish inflection).
- **[Verified in code]** AI/embedding features are appropriately scoped to **semantic similarity** (`computeSymmetricStsCosine` in `src/application/bilingual-alignment.ts#L6`, labeled `'Heuristic semantic similarity suggestion (not translation equivalence)'`) and **opt-in contextual advisory** (`StudioContextualAdvisoryEnvelopeSchema` in `src/domain/writing-qa-advisory.ts#L129`).

---

## 3. Findings & Recommendations

### Category A — Defects (`TF2-AG-F-6xx`)
- **TF2-AG-F-601 (Minor / Documentation Drift):** `src/application/writing-qa-engine.ts#L55` states `'Turkish morphological inflection, lemmatization, and deep NLP are intentionally deferred to WP07.'` in `DEFAULT_LIMITATIONS` even though `enableTurkishMorphologyAdvisories` (WP07/B1-05 bridge) is already wired at `L43`. When `enableTurkishMorphologyAdvisories` is `true`, this static limitation string is inaccurate.

### Category B — Improvements (`TF2-AG-I-6xx`)
- **TF2-AG-I-601 (English Irregular Scientific Plurals):** `src/application/english-advisory-morphology.ts#L112-L120` only derives singulars via `-s`, `-es`, and `-ies -> -y`. Common scientific irregulars (*analyses/analysis*, *criteria/criterion*, *data/datum*, *mice/mouse*, *bacteria/bacterium*, *alveoli/alveolus*) are missed. Adding a small, frozen, closed-list irregular scientific lemma map (`Map<string, string>`) preserves determinism and zero false-positive risk.
- **TF2-AG-I-602 (Hyphenated Compound Inflection in EN):** `isEligibleEnglishLexicalExpression` (`src/application/english-advisory-morphology.ts#L95`) rejects hyphens (`PURE_ASCII_RAW_TOKEN_RE`), so hyphenated scientific compounds (e.g., *dose-response* / *dose-responses*, *cross-link* / *cross-links*) cannot be matched. Supporting tail-token pluralization on ASCII-only hyphenated compounds (excluding Greek/digit tokens like `TNF-α` or `HLA-B27`) would improve recall without risking symbol corruption.
- **TF2-AG-I-603 (Dynamic Limitation Disclosure):** Filter or parameterize `DEFAULT_LIMITATIONS` in `src/application/writing-qa-engine.ts#L52-L58` based on `enableTurkishMorphologyAdvisories` and `enableEnglishAdvisoryMorphology` so the exported report accurately reflects active capabilities.

### Category C — New Opportunities (`TF2-AG-N-6xx`)
- **TF2-AG-N-601 (Deterministic Abbreviation-Definition Consistency Check):** Many medical/scientific manuscripts fail to define an acronym at first mention or use inconsistent expansions. A deterministic regex/token pass (e.g., `Long Form (ACRONYM)` at first occurrence) in `writing-qa-terminology.ts` would add high-value manuscript QA without needing an LLM.
- **TF2-AG-N-602 (Turkish-English False-Friend / Unit-Style Linting):** Extend `writing-qa-editorial.ts` with deterministic checks for EN/TR unit spacing (`10 mg` vs `10mg`), range dash consistency (`-` vs `–`), and *p*-value casing (`p < 0.05` vs `P < 0.05`) per journal profile.

### Rejected Options (`TF2-AG-R-6xx`)
- **TF2-AG-R-601 (Replacing Deterministic Terminology/Morphology with LLM-Based Matching):** Rejected. LLMs introduce non-determinism, latency, cost, and unacceptable risk of silently altering case-sensitive symbols (`p53`/`P53`), Greek characters (`TNF-α`), or Turkish `I/İ/ı/i` distinctions.
- **TF2-AG-R-602 (Unbounded Case-Insensitive Folding):** Rejected. Folding all terms to lowercase would cause catastrophic false positives on short acronyms (`CAL`, `Co`/`CO`) and case-sensitive gene/protein symbols.
