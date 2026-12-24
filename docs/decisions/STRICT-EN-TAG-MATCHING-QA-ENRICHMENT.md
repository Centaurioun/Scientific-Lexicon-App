# Strict `'en'` Tag Matching in Writing QA, Bilingual QA, and Enrichment Planning (Baseline Evidence Only)

- **Status:** `BASELINE EVIDENCE ONLY — DO NOT MERGE AS FINAL BEHAVIOR ALONGSIDE #37/#49; NO OWNER SIGN-OFF ESTABLISHED`
- **Date:** 2026-12-24 (updated 2026-12-25 per TF-INT-07 preliminary comparative audit)
- **Baseline commit:** `58a57195977c989a78fe4e169513c4ac6ae88771`
- **Scope:** Baseline evidence documentation and characterization tests capturing the pre-fix strict-`'en'` behavior at `58a57195`. **Zero production code, frozen schema, frozen dataset, or governance gate changes.**
- **Merge warning:** This PR and its characterization tests intentionally preserve the known protected-term omission and false `status: 'complete'` coverage defect as baseline evidence. They **conflict semantically** with remediation PRs `#37` and `#49` and must **not** be merged as final behavior alongside them.

---

## 1. Context and Verified Baseline Behavior

TermForge's Canonical v2 schema (`LanguageTagSchema` in `src/domain/schema.ts:L50`) accepts four language tags: `'en'`, `'en-US'`, `'en-GB'`, and `'tr'`. The shared filter helper `languageMatchesFilter` (`src/domain/schema.ts:L1058-L1071`) maps the coarse `'en'` filter to all three English tags (`'en'`, `'en-US'`, `'en-GB'`).

However, Writing QA (`QaLanguageSchema` in `src/domain/writing-qa.ts:L41-L42`) operates on coarse document languages (`'en'`, `'tr'`, `'undetermined'`), and three application modules compare expression language tags against `'en'` using **strict equality** (`===`) rather than `languageMatchesFilter`:

| Workflow / Module | Verified Source Location (`58a57195`) | Strict Equality Mechanism | Resulting Behavior for `en-US` / `en-GB` Expressions |
|---|---|---|---|
| **Writing QA — Protected Canonical Coverage** | `src/application/writing-qa-terminology.ts:L177-L181`, `L219-L266` | `protectedExpressionRelevantToLanguage` checks `expr.language.tag === language` (`'en'`). | Every `user-confirmed` `en-US` / `en-GB` expression is **dropped** from `protectedSpans` on English (`'en'`) documents while `scanProtectedCanonicalCoverage` still returns `status: 'complete'` (`L241`, `L266`). |
| **Writing QA — Editorial Replacement Guard** | `src/application/writing-qa-editorial/rule-evaluation.ts:L175`, `L218-L230` | `emitEditorialSpanFindings` suppresses `suggestedForm` only when `overlapsProtectedSpan` is `true` or `protectedCoverageStatus !== 'complete'`. | Because regional English protected terms are omitted from `protectedSpans` while coverage reports `'complete'`, editorial rules **silently emit `suggestedForm` replacements** over user-confirmed `en-US` / `en-GB` terms. |
| **Writing QA — Preferred Form & Abbreviation Checks** | `src/application/writing-qa-terminology.ts:L171-L175`, `L317`, `L690` | `expressionMatchesLanguage` checks `expr.language.tag === language`. | `findUnambiguousPreferredForm` (`L317`) and first-mention `abbreviation-used-before-expansion` (`L690`) skip `en-US` / `en-GB` preferred forms. |
| **Bilingual QA — Paired EN/TR Alignment** | `src/application/writing-qa-bilingual/terminology-stages.ts:L30-L38`, `L350-L380`, `L468-L469` | `getExpressionsForLanguage` filters with `e.language.tag === language`. | When `targetLanguage` is `'en'`, concepts whose English expressions are tagged `en-US` / `en-GB` yield an empty target list and emit `bilingual-cannot-assess` (`L350-L380`) instead of `bilingual-missing-target-term`. When `sourceLanguage` is `'en'`, target-only checks silently skip those concepts (`L468-L469`). |
| **Enrichment Planning — Missing-Field Discovery** | `src/application/enrichment-tasks.ts:L5`, `L149-L170` | Imports `languageMatchesFilter` (`L5`) without calling it; computes `hasEn` with `e.language.tag === 'en'` (`L149`). | Concepts with `en-US` / `en-GB` expressions (and no coarse `'en'`) are falsely queued as `missing-en` (`L163-L166`). If such a concept also has a `shared` expression and no `tr` expression, `isPureSharedConcept` (`L154`) evaluates to `true` and suppresses `missing-tr` (`L167-L170`). |

### Concrete Failure Scenario (`haemoglobin` tagged `en-GB`)

If a researcher stores `haemoglobin` with language tag `en-GB` and marks it `user-confirmed` (protected):
1. **Writing QA (single-document, `'en'`):** `scanProtectedCanonicalCoverage` excludes `haemoglobin` from `protectedSpans` and reports `status: 'complete'`. An active editorial rule matching `haemoglobin` emits a `suggestedForm` replacement (for example, `hemoglobin`) over the user-confirmed term without triggering protected-span suppression.
2. **Bilingual QA (TR→EN / EN→TR):** On a TR→EN check (`targetLanguage: 'en'`), bilingual QA emits `bilingual-cannot-assess` instead of `bilingual-missing-target-term`. On an EN→TR check (`sourceLanguage: 'en'`), target-only checks silently skip the concept.
3. **Enrichment Planning:** `discoverMissingFieldTasks` queues a false `missing-en` task for the concept (and if the concept also carries a `shared` symbol and no `tr` form, suppresses `missing-tr` due to `isPureSharedConcept`).

---

## 2. Operational Limitations & Metadata Preservation

While the strict-`'en'` baseline remains in effect in `main`:

1. **Do not retag `en-US` / `en-GB` expressions to `'en'` as a preferred workaround:** Retagging existing `en-US` or `en-GB` expressions to coarse `'en'` **loses regional spelling/locale metadata** and is **not** a preferred workaround. Preserve regional language tags as authored rather than destructively flattening them.
2. **Do not claim fail-closed protected-term safety for regional English tags:** **Do NOT claim fail-closed protected-term safety for `en-US` or `en-GB` expressions while this baseline remains in effect.** The protected-term guard silently bypasses `en-US` and `en-GB` expressions while reporting `status: 'complete'`.
3. **Preserve regional metadata and remediate protection correctness in code:** Staging intake (`DataOperationsPanel`, `StagingCollectionsWorkspace`) and Concept Editor validly support `en-US` and `en-GB`. Resolving the silent protected-term omission requires an authorized code remediation (see remediation candidates `#37` and `#49`), not destructive retagging.
4. **Distinguish Phrasebank/Editorial locale metadata from canonical expression tags:** Phrasebank and editorial profile `locale` metadata (`en-US` / `en-GB`) are separate from canonical expression `language.tag` values.

---

## 3. Protection Correctness Priority & Merge-Conflict Guardrail

1. **Prioritize protection correctness independently of any real-library audit:** Fail-closed protected-term correctness for `en-US` and `en-GB` expressions must be prioritized **independently of whether a real-library tag audit currently finds zero regional English expressions**. A zero-count audit snapshot does not make the silent protected-term omission and false `status: 'complete'` coverage acceptable as final behavior.
2. **Do not merge as final behavior alongside `#37` / `#49`:** This branch and its unit characterization tests intentionally assert the pre-fix strict-`'en'` baseline defect (including protected-term omission and false `status: 'complete'` coverage). Those characterization tests **conflict semantically** with the remediation tests in PR `#37` and PR `#49`. Retain this branch as **baseline evidence only**; do not merge it as final behavior alongside `#37` or `#49`.

---

## 4. Informational Library Tag Audit Procedure & Current Repository Audit

### Informational Local Backup Tag Audit (Diagnostic Only)

Because TermForge stores canonical libraries locally in browser IndexedDB, curators can run the following read-only script against exported canonical backup JSON files to inspect current regional-English exposure. **This script is informational only and does not gate or defer prioritizing protection correctness (Section 3):**

```bash
node -e "
const fs = require('fs');
const backup = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const snapshot = backup.snapshot ?? backup;
const regional = (snapshot.expressions ?? []).filter(
  (e) => e.lifecycleStatus === 'active' && e.language?.kind === 'language' && (e.language.tag === 'en-US' || e.language.tag === 'en-GB')
);
console.log(JSON.stringify({
  totalActiveExpressions: (snapshot.expressions ?? []).filter((e) => e.lifecycleStatus === 'active').length,
  regionalEnglishCount: regional.length,
  sampleIds: regional.slice(0, 10).map((e) => ({ id: e.id, text: e.text, tag: e.language.tag })),
}, null, 2));
" /path/to/canonical-backup.json
```

### Repository Synthetic Fixture Audit (`58a57195`)

A repository-wide audit at commit `58a57195977c989a78fe4e169513c4ac6ae88771` confirmed:
- Zero `'en-US'` or `'en-GB'` canonical expression fixtures exist in Writing QA or enrichment baseline test snapshots (`tests/unit/writing-qa-*.test.ts`, `tests/unit/enrichment-*.test.ts`, `tests/e2e/`).
- Existing `'en-GB'` / `'en-US'` occurrences in `tests/unit/` are confined to schema validation (`tests/unit/schema.test.ts:L28-L32`), staging mapping (`tests/unit/staging-mapping.test.ts:L117`), and Phrasebank/editorial locale metadata (`tests/unit/editorial-profiles.test.ts`, `tests/unit/phrasebank-domain.test.ts`, `tests/unit/wp05-privacy-scale.test.ts`).
- **Limitation:** This repository audit covers synthetic fixtures only. Real/active researcher libraries live locally outside the repository. Regardless of local library counts, protection correctness remains a priority independent of real-library audit results.

---

## 5. Governance Guardrails & Unchanged Contracts

- **Production code untouched:** No changes to `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-bilingual/terminology-stages.ts`, `src/application/enrichment-tasks.ts`, or any other file under `src/`.
- **Frozen schemas & datasets untouched:** `LanguageTagSchema` (`src/domain/schema.ts:L50`), `QaLanguageSchema` (`src/domain/writing-qa.ts:L41-L42`), and all frozen datasets remain unchanged.
- **Governance gates unchanged:** `G1 PASS`, `G4 NOT READY`, `G5 NOT ESTABLISHED`, `G6 NOT APPROVED`, `DOCX EXCLUDED`.
- **Baseline characterization tests (evidence only):** Unit characterization tests in `tests/unit/writing-qa-terminology.test.ts`, `tests/unit/writing-qa-bilingual.test.ts`, and `tests/unit/enrichment-tasks.test.ts` record the pre-fix strict-`'en'` baseline behavior without altering any existing assertions or production code. They conflict semantically with remediation PRs `#37` / `#49` and must not be merged as final behavior alongside them.

---

## 6. Review & Sign-Off Status

- **No owner sign-off established.**
- The `TF-INT-07` preliminary comparative audit (2026-12-25) is informational only (partial targeted static review; independent CI/test execution and full six-cycle audit pending; no approval or implementation authorization).
- Retain this record as baseline evidence only while owner review decides remediation direction across `#37` and `#49`.
