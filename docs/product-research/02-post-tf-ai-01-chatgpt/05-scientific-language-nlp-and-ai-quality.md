# 05 — Scientific language, NLP, and AI quality

## Trust model

TermForge represents concepts separately from language expressions and preserves exact scientific strings. Text similarity is advisory, not proof of identity. Source makes protected scientific notation checks explicit; examples p53/P53, Co/CO, CD4+/CD4++, TNF-α and Turkish dotted/dotless I are appropriate adversarial test cases, not scientific findings in this report.

## Extraction and candidate review

Source contains versioned extraction grammars, deterministic ranking, bounded block orchestration, candidate groups and quality indicators. This supports transparent, inspectable candidate generation. It does not itself establish termhood, domain correctness, acronym expansion, or equivalence. Evaluate by discipline-stratified precision/recall and curator workload, with expert adjudication and rights-cleared corpus. Report false discovery cost separately from missed terminology and ambiguity.

A useful future study compares current deterministic defaults with:
- current workflow unchanged;
- deterministic filters and ranking refinements only;
- optional human-triggered AI review of a bounded, exact packet.

Measure expert decision time, accepted/rejected/corrected proposals, field coverage, ungrounded output, protected-string errors and duplicate AI work. No real corpus or provider evaluation was performed here.

## Turkish and mixed-language analysis

The tokenizer carries exact UTF-16 spans, Turkish-aware casing and token classes for lexical, apostrophized, numeric, scientific-symbol and punctuation forms. Morphological rules are bounded, versioned and hypothesis-based; exact matches and suffix hypotheses are separate. This is not general-purpose Turkish lemmatization, and no broad linguistic qualification should be claimed.

The advisory Phrasebank folded search currently uses generic lowercasing rather than Turkish-aware normalization (F-002). Writing QA’s paired instructions and section selector include English literals even under Turkish locale (F-003). These are product-level language quality issues, not evidence that the core tokenizer is generally incorrect.

Counterexamples to include in future expert review: Turkish possessive-compound inflections, derivational suffixes, apostrophized abbreviations, sentence-initial capitalization, mixed EN/TR sentences, mathematical notation, and homographs whose surface form differs in meaning by discipline. Keep heuristic morphology labeled as hypothesis and make “cannot assess” a valid output.

## Terminology and translation

Review equivalence as an asserted, contextual relation: language pair, domain, register, sense, source, and confidence/uncertainty. A single preferred Turkish string should not imply universal translation equivalence. “Clinical attachment loss” and “clinical attachment level” are distinct synthetic contrast cases in the assignment; do not conflate them. “Klinik ataşman kaybı” and “Klinik bağlantı kaybı” are example alternatives only, not adjudicated terms.

Future evaluation should separate:
- exact expression presence;
- language-aware morphology hypothesis;
- concept-level translation coverage;
- unresolved homonym/meaning;
- field absence;
- stale evidence or policy;
- source-span integrity and Unicode offset correctness.

## Writing QA and Phrasebank

Writing QA source explicitly states session-only deterministic advisories, zero canonical writes, no scientific accuracy/translation/grammar score, and unqualified G4/G5. Paired input is manually segmented and checked independently; alignment is not certified by the application. This disclosure is a strength. Preserve it. A future report should expose why a finding was emitted and the evidence class, not just a warning label.

Phrasebank models rhetorical function, section, register, language, variants and editorial profiles. Phrase retrieval should preserve source provenance and distinguish user preference from language authority. Current phrasebank persistence is separate and opt-in per the product documentation. No corpus coverage or phrase quality measurements are available.

## AI and embeddings

The provider-neutral review design binds consent to exact prepared content, selection, objective and connection identity. AI should remain optional for tasks where it can show grounded field-level value. Deterministic matching and protected notation remain preferable for exact checks. Hybrid retrieval separates lexical/dense rankings and validates embedding-space/task compatibility; ranking is advisory.

No live AI request, external embedding, model download, API spend or current provider capability research was performed. Authentication, account entitlement, latency, cancellation and output quality therefore remain unknown. Do not infer a user’s consumer subscription is usable through a particular API. Future provider comparisons need a separately approved synthetic-only protocol that records mode and billing explicitly.

## Scientific qualification proposal

Before any scientific-quality claim, preregister domain-stratified held-out cases, definitions of term/candidate/translation errors, adjudicator roles, disagreement rules, confidence intervals, workload measures, correction capture, and rights/privacy review. Separate unit checks, native/browser mechanics, expert language judgment and real-world outcome. No evaluation data were collected for this report.