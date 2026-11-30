# WP06 Scientific Writing QA — Implementation Ledger

- **Date:** 2026-11-30
- **Starting Baseline:** WP03–WP05 final bounded acceptance (`21f8ea643a5e2fa77044250d1b6908bd5f578eb2`, Actions run `46534490161`, `222/222` native PASS)
- **Status:** `IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`

## Added Files

### Domain & Synthetic Fixtures
- `src/domain/writing-qa.ts` — Q1 strict versioned immutable contracts (`WRITING_QA_SCHEMA_VERSION = 1`, `WRITING_QA_LIMITS`), UTF-16 span validation, protected-span & ambiguous/conflicted suggestion prohibitions, deterministic `computeAuditInputDigest`, and `compareQaFindings`.
- `src/domain/synthetic-writing-qa-fixtures.ts` — Q8 project-owned read-only synthetic canonical snapshot, single-document Markdown fixture, paired EN/TR fixture, deterministic oracle expectations, and G5 separation notice.

### Application Services (Read-Only / Session-Only)
- `src/application/writing-qa-terminology.ts` — Q2 read-only terminology & scoped glossary QA reusing `parseMarkdownDocument`, `validateParsedDocument`, and `AhoCorasickRegisteredMatcher` with exact active `isExpressionProtected` span checks and pure-ASCII 1:1 UTF-16 conservative case advisories.
- `src/application/writing-qa-editorial.ts` — Q3 editorial policy & phrasebank QA reusing WP05 `buildWp06EditorialQaPolicy` and `parseAndVerifyPhraseEditorialPortableBytes`, excluding archived phrases & inactive rules, enforcing section/language scopes, conflict suppression, prefix-already-preferred guards (`et al.`), and protected-span guards.
- `src/application/writing-qa-bilingual.ts` — Q4 paired EN/TR consistency QA with per-side exact UTF-16 spans, missing target terms, unavailable-translation `bilingual-cannot-assess`, target-only/mismatch advisories, cross-segment variant consistency, and localized EN/TR numeric/percentage & placeholder checks.
- `src/application/writing-qa-engine.ts` — Q5 integrated bounded audit orchestration (`runScientificWritingQaAudit`) with explicit finding-budget `incomplete: true` handling and `AbortSignal` cancellation.
- `src/application/writing-qa-export.ts` — Q7 advisory report export (JSON/Markdown/CSV) with fail-closed `incomplete` refusal, default full-source omission, explicit excerpt consent gate, formula-safe CSV escaping, and `termforge-writing-qa-report` v1 incompatibility with canonical/WP05 backups.

### UI & Route
- `src/features/writing-qa/writing-qa-controller.ts` — Session-only state controller with immediate stale invalidation on any input/setting/revision change, `AbortController` cancellation, React StrictMode `activate()`/`dispose()` lifecycle, and pre-read `> 2 MiB` WP05 portable file guard.
- `src/features/writing-qa/WritingQaWorkspace.tsx` — Accessible `/writing-qa` workspace UI with prominent session-only/G4/G5 warning banner, Single Document & Paired EN/TR modes, read-only exact UTF-16 span highlight viewer, paginated findings table (`25/page`), scoped glossary, phrasebank references, coverage/limitations, and advisory report export.
- `src/app/writing-qa/page.tsx` — Next.js App Router entry point for `/writing-qa`.

### Tests
- `tests/unit/writing-qa-domain.test.ts` — Q1 contract, limit, UTF-16 emoji span, protected/homonym suggestion prohibition, and `.strict()` tests.
- `tests/unit/writing-qa-terminology.test.ts` — Q2 `p53`/`P53`, `CD4+`/`CD4++`, `HLA-B`/`HLA-B27`, Turkish `I/İ/ı`, emoji UTF-16 spans, homonym, protected-span, ASCII case, and Markdown exclusion tests.
- `tests/unit/writing-qa-editorial.test.ts` — Q3 WP05 portable load, archived-phrase exclusion, inactive rule exclusion, section/language scoping, conflict suppression, protected-span guard, and repetition advisory tests.
- `tests/unit/writing-qa-bilingual.test.ts` — Q4 paired EN/TR parity, missing target terms, unavailable-translation `cannot-assess`, homonyms, cross-segment variant consistency, and EN/TR numeric/placeholder tests.
- `tests/unit/writing-qa-engine.test.ts` — Q5 deterministic single-document orchestration, finding-budget `incomplete: true`, and `AbortSignal` tests.
- `tests/unit/writing-qa-oracle.test.ts` — Q8 single-document & paired EN/TR synthetic fixture oracle tests.
- `tests/unit/wp06-privacy-scale.test.ts` — Q7 export refusal/privacy/CSV-escaping/backup-incompatibility, controller stale invalidation, pre-read `> 2 MiB` guard, zero-fetch privacy, and `60k`-char / `500`-expr / `100`-pair scale drills.
- `tests/e2e/s6-writing-qa.spec.ts` — End-to-end Playwright verification of `/exchange` -> `/writing-qa`, single-document & paired audits, span highlighting, edit invalidation, default metadata-only JSON download, reload session clearing, `Rev 0` canonical isolation, and `0` external requests.

### Documentation
- `docs/evaluation/WP06-ACCEPTANCE.md`
- `docs/handoffs/WP06-IMPLEMENTATION-LEDGER.md`

## Modified Files
- `src/features/exchange/ExportWorkspace.tsx` — Added secondary `<Link href="/writing-qa" data-testid="nav-writing-qa-link">Scientific Writing QA</Link>` next to `Phrasebank & Editorial` (preserving `AppHeader.tsx` and `/` shell invariant).
- `docs/handoffs/CURRENT-STATE.md` — Appended non-destructive WP06 implementation checkpoint.
- `docs/README.md` — Appended non-destructive WP06 documentation checkpoint.

## Unmodified Protected Baseline Files
- `package.json`, `package-lock.json` (on GitHub), `src/domain/schema.ts`, `src/domain/backup.ts`, `src/adapters/storage/dexie-library.ts`, `src/components/AppHeader.tsx`, `scripts/dev.mjs`, `next.config.ts`, `playwright.config.ts`, `.github/workflows/termforge-native-qualification.yml`.
