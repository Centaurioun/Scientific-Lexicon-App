# Current Product Codebase, Architecture, and Test Coverage Inventory

**Specialist:** 8 — Software Architecture, Engineering Quality, Test Oracles & Coverage Inventory
**Workspace:** `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity`
**Pinned Commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Date:** 2026-12-08

---

## 1. Executive Summary & Verification Baseline

- **First-party source footprint:** `251` files in `src/`, `205` files in `tests/`, and `3` files in `scripts/`, plus root configuration files (`package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `playwright.qualification.config.ts`, `metadata.json`, `next-env.d.ts`).
- **Runtime & toolchain:** Next.js `16.4.6`, React `19.3.1`, TypeScript `7.0.2` (`strict: true`), Vitest `5.1.2`, Playwright `1.65.1`, Dexie `4.4.7`, Zod `4.6.7`, `@huggingface/transformers` `4.3.2`, `wink-nlp` `2.4.0`, `ahocorasick` `1.0.2`.
- **Worktree execution state:** `node_modules` is not installed in this research worktree.
  - `npm run typecheck` -> exited `127` (`sh: tsc: command not found`).
  - `npm test` -> exited `127` (`sh: vitest: command not found`).
  - `npm run test:gate` -> exited `1` (`3` passed: lockfile version match, R21 exclusion, SRI metadata; `1` failed: `@huggingface/transformers` entry point resolution because `node_modules` is absent).

---

## 2. Auditable First-Party File Inventory

### 2.1 `src/` (251 files)

| Layer / Directory | File Count | Role & Boundaries |
| --- | ---: | --- |
| `src/app/` | 29 | Next.js App Router pages (9 workspace routes + root `/`), `layout.tsx`, `error.tsx`, `globals.css`, `auth/callback/route.ts`, and `api/` route handlers (16 files). |
| `src/domain/` | 45 | Core domain models, policies, invariants, and pure business rules. |
| `src/application/` | 52 | Use-case orchestration, controllers, planners, and domain-to-adapter coordination. |
| `src/adapters/` | 11 | Concrete implementations: `storage/` (5), `nlp/` (3), `documents/` (1), `matching/` (1), `sources/` (1). |
| `src/features/` | 99 | Feature-sliced UI + client state across 14 feature modules (`extraction` 23, `exchange` 13, `library` 11, `writing-qa` 11, `global-search` 7, `local-model` 6, `ui-locale` 6, `phrasebank` 5, `settings` 4, `turkish` 4, `semantic-index` 3, `ai-session` 2, `enrichment` 2, `document-context` 1, `review-inbox` 1). |
| `src/components/` | 6 | Shared UI shell and cross-feature presentation components. |
| `src/server/` | 8 | Server-only modules: `local-model/` (3), `siwc/` (4), plus 1 root server helper. |
| `src/types/` | 1 | Shared TypeScript type declarations. |

### 2.2 `tests/` (205 files) & `scripts/` (3 files)

| Directory | File Count | Runner / Usage |
| --- | ---: | --- |
| `tests/unit/` | 135 | Vitest (`vitest.config.ts`: `environment: 'node'`, `include: ['tests/unit/**/*.test.ts']`, `restoreMocks: true`). |
| `tests/e2e/` | 58 | Playwright (`playwright.config.ts`: `testDir: './tests/e2e'`, `workers: 1`, `fullyParallel: false`, port `3100` via `npm run dev`). |
| `tests/browser/` | 8 | Browser-side test harnesses (`storage-harness.ts`, `restore-harness.ts`, `block02-*-harness.ts`, `multibatch-persistence-harness.ts`, `phrasebank-persistence-harness.ts`, `tf-ou01-semantic-interaction-harness.tsx`, `tf-ou01-semantic-navigation.ts`). |
| `tests/qualification/` | 1 | Playwright qualification suite (`playwright.qualification.config.ts`: `production-performance.spec.ts` against `npm run start -- --port 3200`). |
| `tests/fixtures/` | 3 | Static test fixtures (`canonical-v2.ts`, `block02-b2-03-metadata-overlay.ts`, `s2/`). |
| `scripts/` | 3 | `dev.mjs`, `local-model-dev.mjs`, `dependency-gate.test.mjs` (`node --test`). |

---

## 3. Route & Workspace Map

### 3.1 App Router Pages (`src/app/`)

| Route | File | Purpose |
| --- | --- | --- |
| `/` | `src/app/page.tsx` | Primary landing / workspace entry |
| `/library` | `src/app/library/page.tsx` | Lexicon library & concept register |
| `/extraction` | `src/app/extraction/page.tsx` | Document & term extraction workspace |
| `/enrichment` | `src/app/enrichment/page.tsx` | Source enrichment & candidate review |
| `/exchange` | `src/app/exchange/page.tsx` | Import / export & staging exchange |
| `/phrasebank` | `src/app/phrasebank/page.tsx` | Scientific phrasebank & editorial |
| `/turkish` | `src/app/turkish/page.tsx` | Turkish morphology & analysis |
| `/writing-qa` | `src/app/writing-qa/page.tsx` | Scientific writing QA |
| `/settings` | `src/app/settings/page.tsx` | Settings, AI auth, & local model config |

### 3.2 API Routes (`src/app/api/` & `src/app/auth/`)

- **ChatGPT Auth (`src/app/api/ai-auth/chatgpt/`):** `disconnect`, `models`, `registrations`, `start`, `status`, `test` (6 routes) + `src/app/auth/callback/route.ts`.
- **AI Review (`src/app/api/ai-review/`):** `chatgpt`, `claude`, `gemini`, `status` (4 routes).
- **Embeddings (`src/app/api/embeddings/`):** `gemini/route.ts` (1 route).
- **Local Model (`src/app/api/local-model/`):** `asset`, `manage`, `ort-runtime/[file]`, `status` (4 routes).
- **Writing QA (`src/app/api/writing-qa/`):** `advisory/route.ts` (1 route).

---

## 4. Dependency Direction & Build/Runtime Boundaries

1. **Outward imports from `src/domain/` (4 observed violations):**
   - `src/domain/staging-collections.ts:26` imports `classifyReviewGroupSurface` from `@/application/review-groups`.
   - `src/domain/duplicate-policy.ts:4` imports from `@/application/review-groups`.
   - `src/domain/review-exchange.ts:14` imports `ValidatedEnrichmentSelection` from `@/application/enrichment-tasks`.
   - `src/domain/review-comparison.ts:1` imports `SourceEvidenceCandidate` from `@/adapters/sources/synthetic-source-adapter`.
2. **Outward imports from `src/application/` (14 observed violations):**
   - `src/application/curation-cart.ts:42` imports `RetainedRunMeta` from `@/features/extraction/concurrency-controller` (upward dependency into UI/feature layer).
   - 13 imports across `src/application/` (`enrichment-planner.ts`, `document-input.ts`, `extraction.ts`, `turkish-engine.ts`, `writing-qa-terminology.ts`, `dictionary-lookup.ts`, `writing-qa-bilingual.ts`, `curation-cart.ts`, `turkish-morphology.ts`, `writing-qa-engine.ts`, `turkish-tokenizer.ts`, `review-response.ts`) directly depend on concrete `@/adapters/*` modules rather than port interfaces.
3. **Next.js & TypeScript config:**
   - `next.config.ts` sets `reactStrictMode: true`, `turbopack: { root: process.cwd() }`, and `allowedDevOrigins` for `127.0.0.1`, `*.run.app`, `*.scf.usercontent.goog`.
   - `tsconfig.json` enforces `strict: true` and maps `@/*` to `./src/*`.

---

## 5. Historical-vs-Current Product Map

The `docs/` directory preserves the full evolution from `WP01`–`WP07` (`WP01_COMPLETE_CORE_APPLICATION.md` through `WP07_TURKISH_ADVANCED_FEATURES.md`), `FINAL_INTEGRATED_REVIEW_HARDENING.md`, `overhaul/`, `product-design/`, `product-refinement/`, and `qualification/`. The current codebase reflects the post-`WP07` integrated application with `tf-ai-01` and `tf-ou01` overhaul/localization/storage-hardening passes layered onto the 9-route Next.js App Router workspace.

---

## 6. Findings, Improvements, Opportunities & Rejected Options

### Category A — Defects (`TF2-AG-F-8xx`)

- **TF2-AG-F-801 (Domain-to-Application/Adapter Boundary Inversion):**
  - *Evidence:* `src/domain/staging-collections.ts:26`, `src/domain/duplicate-policy.ts:4`, `src/domain/review-exchange.ts:14`, and `src/domain/review-comparison.ts:1` import from `@/application/*` and `@/adapters/*`.
  - *Impact:* Breaks pure domain isolation, creates circular dependency risk between `domain` and `application`, and couples domain types to synthetic source adapters.
- **TF2-AG-F-802 (Application-to-Feature Upward Dependency):**
  - *Evidence:* `src/application/curation-cart.ts:42` imports `RetainedRunMeta` from `@/features/extraction/concurrency-controller`.
  - *Impact:* Couples application-layer cart logic to a feature-layer UI concurrency controller.
- **TF2-AG-F-803 (Vitest Node-Only Environment vs. Browser/DOM Harnesses):**
  - *Evidence:* `vitest.config.ts:14` configures `environment: 'node'`, while `tests/browser/` contains 8 browser/DOM harnesses (`storage-harness.ts`, `tf-ou01-semantic-interaction-harness.tsx`, etc.) outside `tests/unit/` and `tests/e2e/`.
  - *Impact:* Component/DOM interaction tests cannot run in Vitest without Playwright full-server startup, increasing E2E serialization overhead (`workers: 1`).

### Category B — Improvements (`TF2-AG-I-8xx`)

- **TF2-AG-I-801 (Invert Application-to-Adapter Dependencies via Ports):**
  - *Evidence:* 13 imports in `src/application/` directly reference `@/adapters/matching/registered-matcher`, `@/adapters/documents/markdown`, and `@/adapters/sources/synthetic-source-adapter`.
  - *Recommendation:* Define port interfaces in `src/domain/` or `src/application/ports/` and inject concrete adapters at the composition root.
- **TF2-AG-I-802 (Automated Architecture Boundary Gate):**
  - *Evidence:* `scripts/dependency-gate.test.mjs` currently checks npm lockfile integrity and entry-point resolution, but no automated test enforces layer import direction.
  - *Recommendation:* Add a lightweight static import-boundary check in `scripts/` or `tests/unit/` to prevent new `domain -> application/adapter/feature` and `application -> feature` regressions.

### Category C — New Opportunities (`TF2-AG-N-8xx`)

- **TF2-AG-N-801 (Parallelizable E2E Sharding):**
  - *Evidence:* `playwright.config.ts:5-6` forces `fullyParallel: false` and `workers: 1` across 58 E2E spec files.
  - *Opportunity:* Isolating per-worker IndexedDB/storage state would allow parallel Playwright execution and faster CI feedback.

### Rejected Options (`TF2-AG-R-8xx`)

- **TF2-AG-R-801 (Modifying Application/Test Code During Audit):**
  - *Rationale:* Explicitly prohibited by the research assignment; all findings are documented read-only against pinned commit `a679e7d9d2fe3840757f53520d4765db0b36d85c`.
