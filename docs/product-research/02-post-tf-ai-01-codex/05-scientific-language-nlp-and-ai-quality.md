# 05 — Scientific language, NLP and AI quality

## Evidence posture

The current domain distinguishes concepts from expressions, scientific assertions from proposals, exact registered forms from bounded morphology hypotheses, and linguistic similarity from translation equivalence. Turkish morphology is conservative and versioned; QA findings are advisory and preserve exact spans; Phrasebank rhetorical resources remain separate from canonical terminology. These are strengths to retain. No current scientific corpus, clinical terminology, translation quality, model relevance or domain validity was tested. All examples below are synthetic challenges only.

## Bilingual terminology and scientific ambiguity

Concept/expression identity, duplicate/homonym policy, preferred/alternative forms, language, evidence and lifecycle are distinct domain ideas. Duplicate review conservatively distinguishes same surface across concepts from an exact within-concept duplicate. Preserve `p53/P53`, `Co/CO`, `CD4+/CD4++`, `TNF-α`, Turkish `I/İ/ı/i`, role and domain distinctions; do not infer equivalence from string match or an embedding score.

The review stages should show why a form is being presented: exact registered form, case variant, Turkish suffix hypothesis, ambiguous homonym, missing target, cannot assess, AI proposal, or semantic similarity lead. These classes must not be collapsed into one confidence value. A fresh reviewer confirmed that underlying domain result contracts already preserve many distinctions and that existing paired tests cover cannot-assess, homonym and missing-target states. The proposed unified visible badge vocabulary is a design exploration; no interface evidence shows that users currently flatten these distinctions.

## Source-confirmed Unicode comparison issue

**TF2-CODEX-A06-F-001:** the Turkish 1:1 lowercasing helper produces different keys for precomposed capital dotted I and decomposed `I + U+0307`. This is source-supported; whether users see a false negative depends on the call path. Reviewer inspection found raw-key consumption in Turkish bilingual case matching and morphology, while editorial profile collision checking normalizes to NFC first. Therefore the issue is limited to unnormalized paths; it is not a blanket failure across Turkish handling. The original UTF-16 span logic remains source-faithful; no offset corruption was shown.

The safe conceptual direction is a separate comparison representation plus source-boundary mapping, never normalizing manuscript/source text in place. Future synthetic evaluation must preserve distinctions among `İ`, `I`, `ı`, `i`, combining marks and symbol-sensitive forms. No test was run, and this impact remains source-only.

## Turkish and English analysis

Turkish Word Analysis separates exact matches from conservative suffix hypotheses and disclaims being a full morphological analyzer. The tokenizer preserves original spans, combining marks and protected scientific symbols. English advisory morphology is deliberately bounded. These restrictions should remain visible: “not found by this conservative analyzer” is not “not a term,” and a suffix hypothesis is not a human-verified term.

The earlier TF-RESEARCH-01 claims about morphology and paired QA were not repeated as current defects without source checks. A06 did not find a confirmed broad morphology problem; source/tests contain additional Turkish rules, symbol boundaries and synthetic coverage. Exact closure status for every old finding appears in report 08. Continue to treat coverage as unqualified on real Turkish, biomedical/dental, immunology and non-biomedical corpora.

## Writing QA and translation review

Single-text QA and bilingual pair QA have distinct scopes. Results carry exact spans and remain advisory. A paired result may be a registered exact match, conservative morphological candidate, missing counterpart, ambiguous expression, or not-assessable state. Manual segment alignment supports split/merge and stale-signature checks; similarity is explicitly not equivalence. This supports a strong human-in-control model but does not establish low false-positive burden or suitability for manuscript editing.

Future scientific evaluation should use rights-cleared material, stratify by language, discipline, term type, morphology, symbols, homonymy and text format, and obtain independent bilingual expert judgments. Report precision/recall by task, coverage/abstention, severity-weighted error review, false-warning burden and editor time with uncertainty. Synthetic fixtures can validate invariants but cannot stand in for linguistic validity. Do not invent corpus counts or expected accuracy.

## Phrasebank and scholarly language reuse

Phrasebank has its own rhetorical function, register, section, variants, source marker and equivalence semantics; it should not be merged into canonical concept records. A reviewer found contextual retrieval and Writing QA phrase references already exist inside the Phrasebank/Writing QA features. Any gap is narrower: a context entry point from another manuscript workspace may be worth exploring if users need it, without duplicating retrieval or implying that a phrase’s functional variant is a translation equivalent.

Future acceptance should include section/register/language filtering, usage restrictions, approximate-related pairs, repeated phrases and source attribution. External phrase corpora require rights review and are outside this assignment.

## AI and local semantic quality

AI output is a proposal, not evidence. Source has packet planning, exact consent, response grounding and coverage states; A05’s source review and later adversarial correction are in [A05](agent-reports/A05-ai-infrastructure.md). Local embeddings and semantic search use an explicitly derived index with stale-job/cancellation controls. Settings already reports eligibility/freshness/status; no duplicate panel should be proposed. No external AI or embedding request, model download or retrieval benchmark was performed.

Evaluation of local and remote intelligence should separately test: request authorization and exact payload; terminal response completeness; schema and grounding; human field decisions; scientific correctness; retrieval relevance; and actual latency/cost/allowance. Success at one layer cannot stand in for another. The exact live provider experience and current vendor/account capabilities remain unverified.

## Consolidated independent opportunity: evidence continuity for unresolved terminology

A01’s reading notebook, A02’s knowledge return path and A06’s terminology evidence ledger overlap. They are combined here as one exploratory opportunity rather than three roadmap items: an optional, local, document-aware way to retain the *reason and status* of an unresolved bilingual term decision, then return to it without treating it as canonical truth.

Possible variants range from a nonpersistent source locator and human note, through an exportable review receipt, to a durable unresolved-work ledger. Existing retained source provenance, review inbox coverage, staged values, Decision Memory and canonical assertions already solve parts of this job. Before calling a new ledger justified, test a concrete 600-concept synthetic resume scenario against those mechanisms and map which state is absent. Any design must separate observed source, user judgment, AI proposal, terminology evidence and canonical approval; default to no raw source excerpt persistence; provide deletion/export; bind stale anchors; remain out of AI packets unless exact consent covers them; and protect rights/private manuscripts. Duplicate truth, privacy, backup and migration are substantial costs. Recommendation: research the overlap first; defer implementation.

## Rejected alternative

Do not merge phrasebank rhetorical expressions into canonical terminology concepts. Rhetorical intent is not concept identity, synonymy or translation equivalence. If a unified search surface is later useful, federate results with visible type, source, status and authority.

## Six-cycle synthesis and limitations

Independent analysis first challenged whether TermForge was merely a terminology list, then identified existing exact spans, morphology, QA and rhetorical constructs. Review narrowed the Unicode issue to raw comparison consumers, corrected the contextual Phrasebank proposal because that retrieval already exists, and merged three overlapping “evidence notebook/ledger” ideas into one conditional opportunity. A fresh science reviewer upheld the key mismatch, narrowed user-visible claims, and confirmed current result contracts and tests already distinguish several ambiguity states.

All source citations and per-lane counterexamples are in [A06](agent-reports/A06-scientific-language.md), with related source/context in [A01](agent-reports/A01-discover.md) and [A02](agent-reports/A02-lexicon-inbox.md). No living scientist, translator, patient record, manuscript, private lexicon, external corpus or provider was used. No scientific truth claim or quantitative quality claim is made.
