# TermForge — Final Functional Completion Ledger (`FC01–FC10`)

- **Repository**: `Centaurioun/Scientific-Lexicon-App`
- **Branch**: `main`
- **Authoritative handoff commit**: `036d7cc168b68f31805e5ccf146747afc6522cdc`
- **Authoritative frozen source commit**: `e8fdcfc80b8abd7312229f00c3d8c5ce9b73be09`
- **Decision Authorities**: `TF-FC-ADR-001` (`docs/overhaul/LOCAL-EMBEDDING-MODEL.md`), `TF-FC-ADR-002` (`docs/overhaul/FINAL-FUNCTIONAL-COMPLETION.md`)

| Stage | Title | Status | Files Changed | Verification & Notes |
| --- | --- | --- | --- | --- |
| **FC01** | Verified Residual Closure & Safety | `DONE` | `src/features/extraction/SourceRetentionPanels.tsx`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/extraction/AiReviewPanel.tsx`, `src/application/discover-ai-review.ts`, `src/application/workspace-bundle.ts`, `tests/e2e/retention.spec.ts`, `tests/e2e/r8-integrated-journey.spec.ts`, `tests/unit/fc01-residual-closure.test.ts` | Resolved `retention.spec.ts:60` locator collision & session strip title leak; removed `.first()` in `retention.spec.ts` and `r8-integrated-journey.spec.ts`; decoupled AI review scope from view filters/Top-N; preserved `AiReviewPanel` mount across layout switches; strengthened `phrasebankIdentityKey` with generation & digest. |
| **FC02** | Scientific Discovery & Capacity | `IN_PROGRESS` | — | Reconciling paste/file ingestion with chunked extraction (`>200k` UTF-16, `>5k` occurrences), EN/TR/mixed language & section scope invariants, and remaining scientific candidate quality rules + descriptive benchmark. |
| **FC03** | Common Guarded Generative AI | `PENDING` | — | Unifying Discover and Academic Studio external generative AI under shared session-only credentials, live identity/execution tokens, AbortController timeout/cancellation, and consolidated settings UI. |
| **FC04** | Local Model Installation & Management | `PENDING` | — | Implementing pinned `onnx-community/embeddinggemma-2-ONNX` (`daa72c51243991dfcaf9f9137d2c573d8f7790c0`, Q4 text-only, `206,729,315` bytes) installer, cache/loopback validator, and explicit user-triggered download/repair UI. |
| **FC05** | Actual JS Inference Adapter | `PENDING` | — | Installing exact `@huggingface/transformers@4.3.2`, extending `scripts/dependency-gate.test.mjs`, and implementing `transformers-embeddinggemma2.ts` with `vision_config`/`audio_config` disabled before load, `[batch, 768]` L2-normalized output, and `<2,700` token batching. |
| **FC06** | Unified Semantic Index & Retrieval | `PENDING` | — | Retiring paid `/api/embeddings/gemini`, enforcing task-prompt separation (`retrieval-query`, `retrieval-document`, `sts-similarity`, `clustering`), full-inventory incremental indexing, noncanonical derived cache, and RRF (`k=60`). |
| **FC07** | Global Search & Quick Navigation | `PENDING` | — | Implementing `Cmd/Ctrl+K` & `AppHeader` search command palette across Lexicon, Phrasebank, active Discover session, retained documents, and workspace actions with RRF & homonym separation. |
| **FC08** | Scientific Workflow Integration | `PENDING` | — | Integrating unified retrieval & local semantic similarity into Discover, Lexicon, Enrichment, Phrasebank, and Academic Studio. |
| **FC09** | Remaining Data Operations Verification | `PENDING` | — | Verifying general synthetic delimited intake (`>250`-op multi-batch planner) and bundle/backup/restore invariants. |
| **FC10** | Integrated Verification & Closure Report | `PENDING` | — | Full unit suite, typecheck, dependency gate, production build, bounded key-free browser smoke verification, and `FINAL-FUNCTIONAL-REPORT.md`. |
