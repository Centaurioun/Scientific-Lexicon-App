# Strict `'en'` Tag Matching in Writing QA, Bilingual QA, and Enrichment Planning (Baseline Decision & Curation Guidance)

- **Status:** `BASELINE / DEFERRAL OPTION — PENDING OWNER SIGN-OFF & ACTIVE LIBRARY AUDIT`
- **Date:** 2026-12-24
- **Baseline commit:** `58a57195977c989a78fe4e169513c4ac6ae88771`
- **Scope:** Documentation, operational curation guidance, deferral governance, and optional baseline characterization tests. **Zero production code, frozen schema, frozen dataset, or governance gate changes.**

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

## 2. Team Curation Guidance & Operational Workaround

While this strict `'en'` baseline remains in effect:

1. **Tag canonical English expressions with coarse `'en'` only:** Curators MUST tag English canonical expressions with `'en'` (NOT `'en-US'` or `'en-GB'`) whenever the library relies on Writing QA protected spans, preferred-form/abbreviation QA, bilingual EN/TR alignment, or enrichment missing-field gap checks.
2. **Do not rely on protected-term safety for regional English tags:** **Do NOT claim fail-closed protected-term safety for `en-US` or `en-GB` expressions while this baseline remains in effect.** The protected-term guard silently bypasses `en-US` and `en-GB` expressions while reporting `status: 'complete'`.
3. **Audit imported or staged terminology before canonical promotion:** Staging intake (`DataOperationsPanel`, `StagingCollectionsWorkspace`) and Concept Editor allow selecting `en-US` and `en-GB`. Curators must verify that promoted English expressions use `'en'` before relying on QA or enrichment workflows, or immediately trigger Option 1 (see Section 3).
4. **Distinguish Phrasebank/Editorial locale metadata from canonical expression tags:** Phrasebank and editorial profile `locale` metadata (`en-US` / `en-GB`) are separate from canonical expression `language.tag` values, but canonical expressions themselves must remain `'en'` under this baseline.

---

## 3. Deferral Conditions & Mandatory Option 1 Re-Trigger Thresholds

Keeping the no-change baseline (deferring Option 1: normalizing QA and enrichment language matching to `languageMatchesFilter`) is acceptable **ONLY** when **either** of the following narrow conditions holds:

1. **Verified Zero Regional Tags:** Every active production/working library snapshot has completed a library tag audit (Section 4) confirming **zero** active expressions tagged `'en-US'` or `'en-GB'`, **OR**
2. **Explicit Curation Pause:** All regional English (`en-US` / `en-GB`) curation is explicitly paused across the team until Option 1 is scheduled and implemented.

### Mandatory Re-Trigger Thresholds (Immediate Escalation to Option 1)

Re-open and prioritize **Option 1** immediately if **any** of the following occur:
- Any active library audit discovers **one or more** `'en-US'` or `'en-GB'` canonical expressions.
- Any import, staging reconciliation, or curation workflow begins introducing `'en-US'` or `'en-GB'` tags into canonical expressions.
- Any research team requires regional spelling distinction (`en-US` vs. `en-GB`) alongside Writing QA protected spans, bilingual QA alignment, or enrichment gap planning.

---

## 4. Library Tag Audit Procedure & Current Repository Audit

### Active Library Audit Procedure (Required Before Deferral Sign-Off)

Because TermForge stores canonical libraries locally in browser IndexedDB, curators must run a tag audit against exported canonical backup JSON files before approving deferral:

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

- **Pass condition for deferral:** `regionalEnglishCount === 0` across all active working snapshots.
- **Escalation condition:** `regionalEnglishCount > 0` → reject deferral and schedule Option 1 immediately.

### Repository Synthetic Fixture Audit (`58a57195`)

A repository-wide audit at commit `58a57195977c989a78fe4e169513c4ac6ae88771` confirmed:
- Zero `'en-US'` or `'en-GB'` canonical expression fixtures exist in Writing QA or enrichment baseline test snapshots (`tests/unit/writing-qa-*.test.ts`, `tests/unit/enrichment-*.test.ts`, `tests/e2e/`).
- Existing `'en-GB'` / `'en-US'` occurrences in `tests/unit/` are confined to schema validation (`tests/unit/schema.test.ts:L28-L32`), staging mapping (`tests/unit/staging-mapping.test.ts:L117`), and Phrasebank/editorial locale metadata (`tests/unit/editorial-profiles.test.ts`, `tests/unit/phrasebank-domain.test.ts`, `tests/unit/wp05-privacy-scale.test.ts`).
- **Limitation:** This repository audit covers synthetic fixtures only. Real/active researcher libraries live locally outside the repository and must be audited by curators before deferral sign-off.

---

## 5. Governance Guardrails & Unchanged Contracts

- **Production code untouched:** No changes to `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-bilingual/terminology-stages.ts`, `src/application/enrichment-tasks.ts`, or any other file under `src/`.
- **Frozen schemas & datasets untouched:** `LanguageTagSchema` (`src/domain/schema.ts:L50`), `QaLanguageSchema` (`src/domain/writing-qa.ts:L41-L42`), and all frozen datasets remain unchanged.
- **Governance gates unchanged:** `G1 PASS`, `G4 NOT READY`, `G5 NOT ESTABLISHED`, `G6 NOT APPROVED`, `DOCX EXCLUDED`.
- **Characterization tests:** Optional unit characterization tests in `tests/unit/writing-qa-terminology.test.ts`, `tests/unit/writing-qa-bilingual.test.ts`, and `tests/unit/enrichment-tasks.test.ts` document this known strict-`'en'` baseline in CI without altering any existing assertions or production code.

---

## 6. Stakeholder Sign-Off Checklist (Pending Review)

- [ ] **Product Owner:** Acknowledges the silent protected-term guard bypass, bilingual QA degradation, and enrichment false `missing-en` trade-offs for `en-US` / `en-GB` expressions.
- [ ] **Engineering Owner:** Confirms baseline characterization and Option 1 re-trigger criteria.
- [ ] **Curation Lead:** Confirms active library tag audit completed with `regionalEnglishCount === 0` (or regional English curation explicitly paused) and team briefed on `'en'`-only tagging guidance.
