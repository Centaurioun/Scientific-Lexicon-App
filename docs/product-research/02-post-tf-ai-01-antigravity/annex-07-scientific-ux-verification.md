# Annex 07 — Scientific, UX & Product-Value Adversarial Verification (Cycle 4)

- **Verifier:** sci-ux-verifier
- **Pinned commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c` (`git rev-parse HEAD` confirmed)
- **Method:** static source inspection only (`grep`/`sed` on `src/`). No tests, browser runs, or Turkish-corpus experiments were executed. Dispositions are labelled accordingly.
- **Dispositions:** CONFIRMED / DOWNGRADED / FALSIFIED / NEEDS-EVIDENCE

## 1. Summary

| Result | Count |
|---|---|
| FALSIFIED (existing functionality or false statement) | 3 |
| DOWNGRADED | 6 |
| NEEDS-EVIDENCE | 5 |
| CONFIRMED | 10 |

Most important corrections:
1. **TF2-AG-F-702 is partly false.** `PhrasebankWorkspace.tsx:246` registers a `hasUnsavedChanges` guard. Report 03 lists it as missing.
2. **TF2-AG-I-302 proposes a feature that already exists.** `StagingCollectionsWorkspace.tsx:2570-2595` has "Select Page", "Select All Filtered" (`data-testid="staging-select-all-filtered-btn"`) and "Clear Selection", all localized EN/TR. This is the same failure that I-303 of Annex 03 complains about.
3. **TF2-AG-N-601 (abbreviation-definition check) is partly implemented.** The finding kind `abbreviation-used-before-expansion` exists (`src/domain/writing-qa.ts:100`, `src/application/writing-qa-terminology.ts:682-753`). It is lexicon-driven: it fires only for abbreviation/acronym expressions already in the lexicon that have a preferred full form. What is genuinely missing is a *lexicon-free* detector of undefined acronyms in a manuscript.

## 2. Report 05 — Scientific language / NLP

| ID / claim | Disposition | Evidence and reasoning |
|---|---|---|
| §2.1 Conservative ASCII case advisory protects `p53`, `TNF-α`, `CAL` (`writing-qa-terminology.ts:331-349`) | **DOWNGRADED** | Mechanism is real (`length>=4`, `^[A-Za-z][A-Za-z ]+[A-Za-z]$`, non-`tr`, no case-collision). But `CAL` is protected only by the length cutoff of 3, not by any acronym awareness. Any ALL-CAPS ASCII acronym of 4+ letters (`AIDS`, `COVID`, `CRISP`) is *eligible* unless a colliding lexicon entry exists. The report's phrase "protects short acronyms" is accurate only for ≤3 letters. The English-morphology path (`english-advisory-morphology.ts:78-110`) does exclude ALL-CAPS tokens, so the two eligibility rules are inconsistent. Needs a test with a 4+ letter acronym. |
| §2.1 `scanProtectedCanonicalCoverage` bypasses 1,000-expression cap | **NEEDS-EVIDENCE** | Not re-traced in this pass. `writing-qa-engine.ts:118` is cited but the cap path was not read. |
| §2.2 `turkishSurfaceLowercase` 1:1 `I→ı`, `İ→i` | **CONFIRMED (static)** | Consistent with the cited file and with the `turkishSurfaceLowercase` name. Behavioural claim not run. |
| §2.2 Turkish morphology `TR_MORPH_RULES` with vowel harmony, V1–V3 policy | **NEEDS-EVIDENCE** | "Models bounded inflectional chains" is a description of rule tables. No accuracy or coverage measurement exists. No wording should imply Turkish morphological *correctness*. Only rule presence is supported. |
| §2.2 `en-morph-v1` handles only regular `-s/-es/-ies` | **CONFIRMED** | `deriveSingularCandidatesFromPluralToken` returns early unless `length>=4` and pure ASCII. No irregular table exists. |
| §2.3 `DEFAULT_LIMITATIONS` discloses advisory-only, no accuracy score | **CONFIRMED** | `writing-qa-engine.ts:52-58`. |
| §2.3 EN/TR numeric equivalence `12.5%` vs `%12,5` | **NEEDS-EVIDENCE** | Finding kinds `bilingual-numeric-surface-diff` / `bilingual-placeholder-diff` exist, but the specific equivalence example was not exercised. |
| §2.5 "Deterministic NLP handles ~95% of high-precision scientific QA needs" | **FALSIFIED (as a claim)** | No measurement, corpus, or test supports "~95%". The report itself labels it "Observed in architecture", and the engine's own limitations say no scientific accuracy score exists. Must be removed or reworded to "no quantified coverage". |
| §2.5 `computeSymmetricStsCosine` labelled "not translation equivalence" | **CONFIRMED (cited label)** | Not independently re-read, but the claim is a limitation, not a performance claim. |
| F-601 static limitation string says Turkish morphology deferred to WP07 even when `enableTurkishMorphologyAdvisories` is on | **CONFIRMED** | String at `writing-qa-engine.ts:55`; the flag is at L43 (default off). Real but minor. The report calls it "Minor". I agree. |
| I-601 irregular scientific plurals (analyses, criteria, data, mice, bacteria, alveoli) | **DOWNGRADED** | The gap is real. But "zero false-positive risk" is unsupported: a closed list could still map `data`→`datum` or `criteria`→`criterion` onto a different concept. It is also only an *advisory* feature that is disabled by default (`enableEnglishAdvisoryMorphology`). The user value rests on a disabled-by-default path. |
| I-602 hyphenated compound inflection | **DOWNGRADED** | The rejection of hyphens is a deliberate safety rule (comment at `english-advisory-morphology.ts:92`). The proposal's exclusion of `TNF-α`/`HLA-B27` is fine in principle, but `dose-response` style handling needs a policy decision. This is not a pure improvement. |
| I-603 dynamic limitation disclosure | **CONFIRMED** | Follows from F-601. |
| N-601 deterministic abbreviation-definition consistency | **DOWNGRADED** | Partly exists (see §1). Reframe as "lexicon-free undefined-acronym detection". Risks: false positives for gene symbols, units and Roman numerals. |
| N-602 unit spacing, range dash, `p`-value casing linting | **NEEDS-EVIDENCE** | I did not confirm in `writing-qa-editorial.ts` or `editorial-profiles` that no such rule exists. The editorial kinds are `preferred-form`, `avoid-form`, `case-policy`, `abbreviation-policy`. A user-authored avoid/preferred rule might already express `p` casing. Label "False-Friend" in the title is not supported by the body, which contains no false-friend content. |
| Omitted academic workflow | **Omission** | Report 05 never discusses Turkish→English *cross-lingual* term lookup quality, or ambiguity of Turkish agglutinative surface forms in the Discover (extraction) path. See Annex 01 F-102 below. |

## 3. Report 03 — UX / IA / journeys

| ID / claim | Disposition | Evidence and reasoning |
|---|---|---|
| F-701 No skip-to-content link | **CONFIRMED** | `grep -rln "skip-link\|skip-to\|Skip to\|skipLink" src` returned no matches. WCAG 2.4.1 bypass-blocks is a real gap. Note that bypass can also be met by landmarks; severity is Low–Medium. |
| F-702 Unsaved-work guard missing in Exchange, Enrichment, Phrasebank, Turkish | **FALSIFIED in part** | Registered guards exist in Library, Writing QA, Extraction **and Phrasebank** (`PhrasebankWorkspace.tsx:246`). Exchange, Enrichment and Turkish have no registration (grep over `src` returned only those 5 feature files plus the provider). Corrected claim: three workspaces lack a guard. |
| F-702 "silent loss of 2,000-row mapping" | **NEEDS-EVIDENCE** | Whether Exchange mapping state is purely in-memory or persisted in the staging store (CAS, RAM-only default per Annex 03) was not checked. If the staging collection is stored, the loss is smaller. No `beforeunload` handler exists anywhere in `src` (grep empty), which is a separate, unmentioned gap. |
| I-701 Header chrome consolidation | **DOWNGRADED** | Plausible, but it is a taste judgment with no user data. Header contains 9 nav links (confirmed via 17 `href`/`Link` occurrences incl. non-nav). The "After" wireframe's grouped dropdown menus (`Discover ▾`, `Writing & Translation ▾`) *add* interaction cost and ARIA complexity for 9 links. Recommended simpler step: collapse only the Model/Runtime/Default status strip. |
| I-702 jump-to-page and keyboard triage `j/k/a/r` for 2,310 candidates | **DOWNGRADED** | `DEFAULT_CANDIDATE_PAGE_SIZE = 100` is confirmed (`pagination.ts:1`). Candidates are already filterable and Top-N-limited (Annex 01: 50/100/250/500). The "24 flat pages" scenario assumes the user views all. Single-letter shortcuts conflict with text inputs and with screen readers (WCAG 2.1.4 requires a way to turn them off). Jump-to-page is the only low-risk part. |
| I-703 Split `locale-catalog.ts` (5,731 lines) | **CONFIRMED (fact), DOWNGRADED (value)** | Line count verified. It is a maintenance concern, not a product or UX improvement. |
| N-701 Guided onboarding strip on Home | **DOWNGRADED** | Reasonable, but the existing footer/limitation text is *deliberately* conservative ("real-document readiness … not yet qualified"). A "Start here" CTA to analyse a manuscript could contradict the project's qualification gates (G4/S3). Needs owner decision. |
| N-702 Document-context pill | **NEEDS-EVIDENCE** | `DocumentContextProvider` is mentioned. It is not verified that the context persists across routes. No user evidence of confusion. |
| Wireframe 5.2 home "live counts (0 terms, 0 pending reviews)" | **DOWNGRADED** | Needs lexicon and inbox snapshot reads on Home. Adds coupling; the production library starts empty, so counts initially show 0 for every user. |
| Journey 3 "no persistent side-by-side bridge" between `/writing-qa` and `/turkish` | **NEEDS-EVIDENCE** | Presented as an observed friction without user evidence. It is a design opinion. |
| Missing academic workflows | **Omission** | Neither report discusses citation/reference handling, DOCX/PDF input (declared out of scope in `DEFAULT_LIMITATIONS`), or supervisor/co-author sharing and review. These are user-visible limits that should appear in the journeys. |

## 4. Annex 01 — Discover

| ID / claim | Disposition | Evidence |
|---|---|---|
| F-101 chunked fallback `…+exact-boundary-v1` vs `s1-grammar-1+s1-boundary-v1` | **CONFIRMED** | `extraction-chunked.ts:714` vs `extraction.ts:50`. The string differs (`exact-boundary-v1` vs `s1-boundary-v1`). The fallback fires only if `algorithmVersion` is empty. Latent, low severity. |
| F-102 English-only wink model applied to TR/mixed | **DOWNGRADED → NEEDS-EVIDENCE** | Fact is supported: `bulk-approval-coordinator.ts` has `'en' \| 'tr' \| 'mixed'` and tags language by diacritics only. The degradation of TR noun-phrase extraction is a hypothesis; the annex labels it so. It is a *high-value* open scientific risk and should be tested on a Turkish sample before anyone ranks it. |
| F-103 e.g./i.e. cause false sentence splits | **NEEDS-EVIDENCE / internally inconsistent** | `NON_TERMINAL_ABBREVS` (`wink-core.ts:152-174`) contains `al, vs, etc, approx, inc, ed, eds, p, pp`, so the annex's list is accurate, but its heading says "lowercase Latin abbreviations" (`al, vs, etc` are lowercase and already exempted). Whether wink tokenizes `e.g.` as a single token (in which case the standalone-period branch never fires) was not tested. |
| I-103 expand abbreviation set | **DOWNGRADED** | Contingent on F-103 reproduction. |
| N-101 language-aware NLP router | **DOWNGRADED** | Sound abstraction but no Turkish-capable adapter is identified, evaluated or licence-checked. Project rules require evaluation before adoption. Treat as research, not backlog. |
| N-102 surface `ExtractionStageTimings` | **CONFIRMED** | `onStageTimings` is not referenced in `src/features` (grep empty). Low-value diagnostic. |
| I-101 decompose large files | **DOWNGRADED** | Engineering hygiene, not product value. Line counts not re-verified. |

## 5. Annex 02 — Review inbox

| ID / claim | Disposition | Evidence |
|---|---|---|
| F-201 stale `hydratedGeneration` in `persistIfOptedIn` | **DOWNGRADED** | `hydratedGeneration` is React state (`ReviewInboxProvider.tsx:127`) read at `:237`. The stale-closure mechanism is plausible if the `useCallback` deps are `[]`; the annex states impact is conditional ("if latestRead data were ever used beyond `meta`"). Real runtime impact is unproven; no test was run. Severity should be Low until reproduced. |
| F-202 Enrichment disconnected from Review Inbox | **CONFIRMED (fact)** | `useOptionalReviewInbox` is used in Library, SavedLexiconAiReviewPanel and AiReviewPanel only, not `src/features/enrichment`. The *impact* claim ("`/library` may re-queue the same concepts as uncovered") is **NEEDS-EVIDENCE**; if the Library re-derives gaps from the canonical lexicon, enriched concepts will drop out naturally. |
| I-201 Deprecate `/enrichment`, fold into Saved Lexicon AI Review | **DOWNGRADED** | Over-scoped. `/enrichment` has an offline JSON packet transport and synthetic simulation which the annex itself says Library lacks. Removing a route is a product decision for the owner. Consolidation should be an option, not a recommendation. |
| I-202 prompt to switch from `ram-only` to persistent mode | **DOWNGRADED** | Conflicts with the privacy-first default and could nudge users into persisting unpublished-manuscript-derived proposals. Needs a privacy review. |
| N-201 global review-inbox drawer | **DOWNGRADED** | Overly complex UX. It adds a persistent cross-workspace surface to a header already described as cluttered (Report 03 I-701). |

## 6. Annex 03 — Staging / import / promotion

| ID / claim | Disposition | Evidence |
|---|---|---|
| F-301 Turkish `İ/I` case-fold mismatch in staging reconciliation | **CONFIRMED (static); impact DOWNGRADED** | `staging-reconciliation.ts:184-190`, `:526`, `:1366` use plain `.toLowerCase()`. In JS `'İ'.toLowerCase()` yields `i̇` (with U+0307) and `'I'` yields `i`, so `Işık` ≠ `ışık`. This also contradicts the project's own `turkishSurfaceLowercase` discipline described in Report 05. But the *primary* duplicate key goes through `computeConservativeDuplicateKey(text, lang)` (`:180-182`); only advisory keys, subject comparison and definition comparison use the naive fold. Impact is therefore false-negative *advisories*, not duplicate creation. It is the strongest cross-report scientific finding, since Report 05 praises the discipline that the staging path lacks. Verify with a unit test, which was not run. |
| I-301 decompose `StagingCollectionsWorkspace.tsx` (3,668 lines) | **CONFIRMED (fact)** | `wc -l` = 3,668; `ROWS_PER_PAGE = 50` at `:94`. Hygiene, not product value. |
| I-302 add "select all matching rows across pages" | **FALSIFIED** | Already implemented: `StagingCollectionsWorkspace.tsx:2570-2595` ("Select Page", "Select All Filtered", "Clear Selection", EN/TR). Possibly the annex means a *count badge* only, but the text asks for the action itself. |
| I-303 capability inventory to avoid redundant suggestions | **DOWNGRADED** | Process advice about the external suggestion generator, not a product feature. Project already has `docs/` handoffs and `.trail`. |
| N-301 incremental reconciliation | **NEEDS-EVIDENCE** | No timing or profile of 2,000-row reconciliation is cited. Premature optimization until measured. |
| N-302 pre-flight abbreviation-collision (`CAL`) summary | **DOWNGRADED** | Overlaps with existing homonym detection (`ambiguous-homonym` finding kind) and the duplicate-policy domain. Needs a differentiating spec. |
| R-301 / R-302 rejections | **CONFIRMED** | Consistent with the described intentional restrictions (G4/S3 gate). |

## 7. Cross-report contradictions and omissions

1. **Turkish handling is inconsistent across layers.** Writing QA has `turkishSurfaceLowercase`, the staging path uses `toLowerCase()` (F-301), and Discover runs an English POS model on Turkish (F-102). Report 05 states a project-wide "deterministic Turkish discipline" that the other two layers do not meet. **Recommend a single shared Turkish-fold helper** (verify before adopting).
2. **"Existing functionality proposed as new"** recurs: I-302 (select-all-filtered), N-601 (partly), and the Phrasebank guard (F-702). A pre-publication capability grep step is advisable.
3. **Performance claims.** None of the five reports contains a measured benchmark. All "2,310 candidates", "24 pages", "93 pages" figures are arithmetic from page-size constants, not observed latency. Annex 01 F-104 admits no tests were run; Reports 03 and 05 do not.
4. **Over-complex UX proposals:** grouped dropdown header, global review drawer, `j/k/a/r` shortcuts, home live counts. Prefer: skip link, status strip collapse, jump-to-page, guard registration for 3 workspaces.
5. **Omitted academic workflows:** reference/citation handling, DOCX/PDF input, co-author sharing, journal-specific profile import, and a Turkish-text Discover evaluation.

## 8. Recommended priority after verification

1. F-301 Turkish fold in staging advisories (test first).
2. F-102 Turkish text in Discover (measure on a sample; do not claim either way yet).
3. F-701 skip link, plus guard registration for Exchange, Enrichment and Turkish (corrected F-702).
4. F-601 / I-603 dynamic limitation text.
5. Everything else: backlog or owner decision.

## 9. Limitations of this verification

Static reading only. Not executed: test suites, UI runs, accessibility audit tooling, Turkish corpora. Items marked NEEDS-EVIDENCE were not resolved. Line numbers were taken from the source at the pinned commit and from the reports.
