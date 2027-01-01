# TermForge — Scientific Lexicon App

TermForge is a browser-first scientific terminology workspace with nine routes: Overview (`/`), Library (`/library`, including curation and saved lexicon review), Extraction (`/extraction`), Export & Recovery (`/exchange`, including Staging Collections and selective canonical promotion), Enrichment (`/enrichment`), Phrasebank (`/phrasebank`), Writing QA (`/writing-qa`), Turkish & Mixed Word Analysis (`/turkish`), and Settings & Diagnostics (`/settings`, including local EmbeddingGemma 2 ONNX runtime management and guarded AI provider connections). The application stores its canonical lexicon locally in IndexedDB and applies reviewed changes through generation-aware revision and transaction checks.

The four task hubs are Discover, Lexicon, Academic Studio, and Data & Recovery, complemented by the global Settings & Diagnostics workspace and the `Cmd/Ctrl+K` Global Search palette. In-app links preserve a bounded in-memory document session when the user explicitly selects a source or target. Reloading clears that context. Paragraph alignment is heuristic until a person reviews a grouping; it does not certify translation equivalence. See [current state](docs/handoffs/CURRENT-STATE.md) and the [research hardening roadmap](docs/product-design/tf-research-03-hardening/IMPLEMENTATION-ROADMAP.md) for current implementation and qualification status.

## Start here

1. Read [the project documentation index](docs/README.md), [current state](docs/handoffs/CURRENT-STATE.md), and the [Canonical v2 contract](docs/evolution/CANONICAL-V2-CONTRACT.md).
2. Read the [TF-AI-01 delivery register](docs/product-design/tf-ai-01/DELIVERY-REGISTER.md) and [research hardening roadmap](docs/product-design/tf-research-03-hardening/IMPLEMENTATION-ROADMAP.md) before changing data contracts, review flows, or recovery behavior.
3. Use synthetic data only. Production, real-data readiness, scientific accuracy, and release approval remain separate governance decisions.

## Development

Requires Node.js `^22.12.0 || ^24.0.0 || >=26.0.0` and npm. `package-lock.json` is the canonical dependency lockfile; install with `npm ci`.

```sh
npm ci
npm run dev
npm run typecheck
npm test
npm run test:gate
npm run test:e2e
npm run build
```

On macOS, double-click [TermForge.command](scripts/TermForge.command) to serve an existing build at [Discover](http://127.0.0.1:3379/extraction). Keep the Terminal window open and press Ctrl+C there to stop the server. The launcher binds only to this Mac. Use the same browser profile and address to return to the same local library. Use synthetic examples only. See the [local verification report](docs/qualification/TERMFORGE-LOCAL-2027-01-01.md) for scope and limitations.

To use the verified Q4 model on macOS, stop the preview and double-click [TermForge-Yerel-Model.command](scripts/TermForge-Yerel-Model.command). Open [Local Model settings](http://127.0.0.1:3379/settings?section=local-model-settings) in the same browser profile and use the load and test control. The launcher uses the loopback development bridge and the existing model directory. See [WASM and connection verification](docs/qualification/TERMFORGE-WASM-AND-CONNECTIONS-2027-01-01.md).

## Data lifecycle

- The active library uses strict Canonical Schema v2 with a library generation and monotonic revision. Legacy v1 backup validation and digest semantics remain available for guarded migration and recovery.
- V1 migration is explicit and requires the documented backup and consent steps. It does not silently upgrade a populated library on page load.
- Canonical backups contain the library only. Phrasebank (`termforge-phrasebank-v1`), Review Inbox (`termforge-review-inbox-v1`), and Staging Collections (`termforge-staging-v1`) use separate isolated local stores and portable recovery formats; local persistence in each secondary store is opt-in or explicitly governed.
- Replacing a non-empty library or resetting it requires an exact current-library backup offer, acknowledgment, typed confirmation, and an atomic transaction. The browser cannot verify where a downloaded backup was saved.
- CSV/TSV and dictionary JSON support is limited to bounded synthetic workloads while `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED` remains `false`. TBX, TMX, generic XML, DOCX, PDF, and aligned translation memory are not supported; see [format qualification](docs/evolution/BLOCK02-FORMAT-QUALIFICATION.md).

## Privacy and scope

Canonical lexicon storage stays strictly local in the browser. Optional AI review workflows require explicit per-request outbound payload consent and never perform unapproved canonical writes; provider API keys stay on the server, the caller token stays in browser memory and local ChatGPT PKCE sessions remain loopback-only. Real source documents, cloud database/storage, analytics, and unconsented network transmissions are out of scope. Do not assign a project-wide license without an owner decision. G1 is PASS, G4 is NOT READY, G5 is NOT ESTABLISHED, G6 is NOT APPROVED, and DOCX is EXCLUDED.
