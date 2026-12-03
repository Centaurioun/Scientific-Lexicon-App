# TermForge — Final Functional Completion Ledger (`FC01–FC10`)

- **Repository**: `Centaurioun/Scientific-Lexicon-App`
- **Branch**: `main`
- **Authoritative handoff commit**: `036d7cc168b68f31805e5ccf146747afc6522cdc`
- **Authoritative frozen source commit**: `e8fdcfc80b8abd7312229f00c3d8c5ce9b73be09`
- **Decision Authorities**: `TF-FC-ADR-001` (`docs/overhaul/LOCAL-EMBEDDING-MODEL.md`), `TF-FC-ADR-002` (`docs/overhaul/FINAL-FUNCTIONAL-COMPLETION.md`)

| Stage | Title | Status | Files Changed | Verification & Notes |
| --- | --- | --- | --- | --- |
| **FC01** | Verified Residual Closure & Safety | `FIXED_VERIFIED` | `src/features/extraction/SourceRetentionPanels.tsx`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/AiReviewPanel.tsx`, `src/features/extraction/ai-review-controller.ts`, `src/application/discover-ai-review.ts`, `src/application/workspace-bundle.ts`, `tests/e2e/retention.spec.ts`, `tests/e2e/r8-integrated-journey.spec.ts`, `tests/unit/fc01-residual-closure.test.ts` | Preserved prior FC01 retention/UI fixes; resolved all baseline TypeScript errors in `AiReviewPanel.tsx` & `fc01-residual-closure.test.ts`; reconciled optional `excludedBySessionRejectionCount` across all-eligible/selected-subset scopes without double-counting; added `discardRunningPacket` (`MARK_CANCELLED`) in `ai-review-controller.ts` so aborted/stale-discarded packets leave `runningGroups === 0`; verified deferred stale-discard, failed-only retry packet transmission, and 2,000-group `fetch` spy (`4/4` unit tests pass). Native 47 E2E & prod perf remain pending new-SHA CI (do not cite pre-edit run `47140367096`). |
| **FC02** | Scientific Discovery & Capacity | `FIXED_VERIFIED` | `src/domain/processing-limits.ts`, `src/domain/extraction.ts`, `src/adapters/matching/registered-matcher.ts`, `src/application/document-input.ts`, `src/application/extraction-chunked.ts`, `src/application/curation-cart.ts`, `src/application/candidate-quality.ts`, `src/application/discover-ai-review.ts`, `src/features/extraction/ExtractionWorkspace.tsx`, `tests/unit/fc02-discovery-capacity-and-quality.test.ts` | Unified `OccurrenceSpanTracker` & `resolveChunkedDocumentCapacityBounds(limits)` across ingestion, bounded blocks, registered matching, and post-commit reconciliation; enforced UTF-8 byte bounds & safe-integer `RangeError` checks; verified `~215k` UTF-16 char / `>5k` spans (`7` blocks, `1.7s` file suite) under pure `DEFAULT_PROCESSING_LIMITS` through ingestion, C-value ranking, review grouping, and `reconcileExtractionRunAfterOwnCommit`; retained 2,600-sentence dense `~28.6k`-span fixture failing closed at default `25,000` `OccurrenceLimitExceededError` with zero partial state; verified `WinkNlpEngine` single-pass oracle parity across block splits, surrogate `🧪`, nested EN/TR headings, `evidenceBySpan`, and `AbortSignal`; verified TR/EN/mixed & `researchField` invariants, protected symbols, rare long terms, view-only Top-N (`50/100/250/500/all`), and non-G5 synthetic benchmark (`5/5` unit tests pass). Honest bounds: per-block `<=200k` UTF-16 / `<=10k` spans; whole-doc `<=1M` UTF-16 & `<=2 MiB`; whole-run default `25k` / max `50k` distinct spans; dense inputs `>25k` fail closed by default; Turkish morphology uses `/turkish`; synthetic benchmark is non-G5. Native E2E/perf pending new-SHA CI. |
| **FC03** | Common Guarded Generative AI | `PENDING` | — | Unifying Discover and Academic Studio external generative AI under shared session-only credentials, live identity/execution tokens, AbortController timeout/cancellation, and consolidated settings UI. |
| **FC04** | Local Model Installation & Management | `PENDING` | — | Implementing pinned `onnx-community/embeddinggemma-2-ONNX` (`daa72c51243991dfcaf9f9137d2c573d8f7790c0`, Q4 text-only, `206,729,315` bytes) installer, cache/loopback validator, and explicit user-triggered download/repair UI. |
| **FC05** | Actual JS Inference Adapter | `PENDING` | — | Installing exact `@huggingface/transformers@4.3.2`, extending `scripts/dependency-gate.test.mjs`, and implementing `transformers-embeddinggemma2.ts` with `vision_config`/`audio_config` disabled before load, `[batch, 768]` L2-normalized output, and `<2,700` token batching. |
| **FC06** | Unified Semantic Index & Retrieval | `PENDING` | — | Retiring paid `/api/embeddings/gemini`, enforcing task-prompt separation (`retrieval-query`, `retrieval-document`, `sts-similarity`, `clustering`), full-inventory incremental indexing, noncanonical derived cache, and RRF (`k=60`). |
| **FC07** | Global Search & Quick Navigation | `PENDING` | — | Implementing `Cmd/Ctrl+K` & `AppHeader` search command palette across Lexicon, Phrasebank, active Discover session, retained documents, and workspace actions with RRF & homonym separation. |
| **FC08** | Scientific Workflow Integration | `PENDING` | — | Integrating unified retrieval & local semantic similarity into Discover, Lexicon, Enrichment, Phrasebank, and Academic Studio. |
| **FC09** | Remaining Data Operations Verification | `PENDING` | — | Verifying general synthetic delimited intake (`>250`-op multi-batch planner) and bundle/backup/restore invariants. |
| **FC10** | Integrated Verification & Closure Report | `PENDING` | — | Full unit suite, typecheck, dependency gate, production build, bounded key-free browser smoke verification, and `FINAL-FUNCTIONAL-REPORT.md`. |

## FC-B01 Execution Receipt
- **Package**: `docs/overhaul/work-packages/FC-B01-RESUME-FC02.md` (baseline `55a8fda493e59c1599e637aaf0597b2750ed53a4`)
- **Focused Verification**:
  - `npm run test -- tests/unit/fc01-residual-closure.test.ts tests/unit/fc02-discovery-capacity-and-quality.test.ts` -> **PASSED** (`2/2` files, `9/9` tests: FC01 `4/4`, FC02 `5/5`)
  - `npm run typecheck` -> **PASSED** (`0` TypeScript errors)
- **Full Suite & Build Verification (AI Studio environment)**:
  - `npm run test` -> **PASSED** (`89/89` files, `337/337` unit tests)
  - `npm run build` (`compile_applet`) -> **PASSED** (Next.js production build compiled cleanly)
  - `npm run lint` (`lint_applet`) -> **NOT CONFIGURED** (`package.json` has no `"lint"` script; unmodified per FC-B01 scope)
  - `node scripts/dependency-gate.test.mjs` -> `1/4` passed in AI Studio sandbox (`package-lock.json` is absent in AI Studio's Bun-backed environment; `package.json` and `tsconfig.json` untouched).
- **Pending / Unexecuted in AI Studio**:
  - Native `npm ci`, full `scripts/dependency-gate.test.mjs` against `package-lock.json`, 47 Playwright E2E specs, and production performance qualification remain pending until Owner syncs the updated source to GitHub and runs native CI on the new commit SHA.
- **Stop Boundary**: Stopped cleanly after FC-B01 (`FC01` & `FC02`); `FC03–FC10` remain `PENDING` and untouched.
