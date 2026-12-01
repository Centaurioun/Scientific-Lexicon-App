# Gate G5 — Independent Scientific & Linguistic Holdout Evaluation Protocol

- **Date:** 2026-12-01
- **Current Gate Verdict:** **`G5 NOT ESTABLISHED`**
- **Scope Boundary:** This document defines the protocol required to establish future Gate **G5** scientific accuracy across English, Turkish, and bilingual EN/TR termbases and manuscripts. **Zero** real manuscripts, labels, precision/recall figures, or clinical/scientific quality scores are asserted or established today.

---

## 1. Separation from Synthetic G3 / WP01–WP07 Validation

| Evidence Tier | What Is Validated Today | What Is NOT Established |
|---|---|---|
| **WP01–WP07 Bounded Synthetic Scope (`G3 PASS` / Hardened)** | Deterministic Aho–Corasick matching (`R20`), Wink `s1-grammar-1` candidate spans, closed `tr-morph-v1` 40-rule table, literal WP05 editorial rules, UTF-16 offset preservation, and fail-closed transaction invariants on project-authored synthetic fixtures. | Real-world domain precision/recall, statistical generalization on unseen scientific manuscripts, out-of-vocabulary Turkish derivational/allomorphic morphology coverage, clinical/regulatory correctness, and bilingual translational equivalence quality. |

---

## 2. Holdout Evaluation Design (Pre-G5 Requirements)

1. **Rights-Cleared Held-Out Corpora (Minimum 3 Balanced Partitions):**
   - **English (`en`):** Open-access peer-reviewed biomedical/scientific abstracts & IMRaD sections (`Methods`, `Results`, `Discussion`), stratified across dense acronyms (`CD4+`, `HLA-B27`, `IL-1β`), nested multi-word terms, and Markdown formatting. **Exclusion rule:** Zero overlap with synthetic fixtures or tuning examples used during `WP01`–`WP07`.
   - **Turkish (`tr`) & Mixed (`EN+TR`):** Independently sampled open-access Turkish scientific abstracts and mixed-script EN–TR texts exhibiting agglutinative inflection chains, consonant mutation (`k→ğ`, `p→b`, `t→d`, `ç→c`), vowel harmony edge cases, Turkish dotted/dotless `I/İ/ı/i`, and symbol apostrophes.
   - **Paired Bilingual (`EN ↔ TR`):** Human-aligned sentence/paragraph pairs with independently verified canonical reference termbase entries.

2. **Dual Independent Expert Annotation & Adjudication:**
   - At least **two domain-competent annotators** (blinded to TermForge outputs) mark gold terminology spans, canonical concept bindings, true-positive inflections (`tr`), false-positive surface overlaps/homonyms, and intentional protected deviations.
   - Measure **inter-annotator agreement** (Cohen's κ / span F1) and resolve disagreements through an independent third adjudicator before unlocking metrics computation.
   - Retain an **untouched final holdout partition** opened only once for formal G5 gate scoring.

3. **Quantitative Metrics & Stratified Reporting (Without Over-Claiming):**
   - **Exact Registered Matching (`R20`):** Span precision, recall, F1, false-split rate on hyphens/Greek/superscripts (`CD4+` vs `CD4++`, `HLA-B` vs `HLA-B27`), and homonym disambiguation deferral rate.
   - **Candidate Discovery (`Wink` + `TR Surface N-gram`):** Top-`K` / C-value precision@`K`, novel-term recall, and human review triage overhead (accepted vs rejected candidates per 1,000 tokens).
   - **Turkish Morphological Analysis (`tr-morph-v1`):** Stratified hit vs miss breakdown separating covered closed inflection rules from **explicitly unmodeled phenomena** (consonant softening, vowel drop/narrowing, derivational/verbal suffixes) to quantify whether external `G1`-qualified analyzers (e.g. Zemberek / TRmorph) are required prior to real Turkish workflows.
   - **Writing QA (`WP06`):** False-positive alert rate per 1,000 tokens and proportion of actionable advisories vs noisy alerts.

4. **Mandatory Qualitative & Safety Exit Criteria:**
   - **Zero** silent normalization or corrupted Unicode/case (`p53`, `I/İ/ı`) across the full holdout evaluation.
   - Clear UI/report provenance confirming `"preferred"` denotes a reviewer designation, never automated scientific truth.
   - Written G5 sign-off by owner after reviewing stratified failure modes; release remains blocked until **G4** and **G6** also close independently.
