# TermForge — Scientific Lexicon App

TermForge is a browser-first scientific terminology workspace with eight routes: Overview, Library (including curation), Extraction, Export & Recovery, Enrichment, Phrasebank, Writing QA, and Turkish/mixed-language analysis. The application stores its canonical lexicon locally in IndexedDB and applies reviewed changes through generation-aware revision and transaction checks.

The four task hubs are Discover, Lexicon, Academic Studio, and Data & Recovery. In-app links preserve a bounded in-memory document session when the user explicitly selects a source or target. Reloading clears that context. Paragraph alignment is heuristic until a person reviews a grouping; it does not certify translation equivalence. See the [Block 03 final delivery record](docs/evolution/BLOCK03-FINAL-DELIVERY.md) for exact implementation and qualification status.

## Start here

1. Read [the project documentation index](docs/README.md), [the evolution roadmap](docs/evolution/ROADMAP.md), and the [Canonical v2 contract](docs/evolution/CANONICAL-V2-CONTRACT.md).
2. Read the [Block 02 implementation ledger](docs/handoffs/BLOCK02-IMPLEMENTATION-LEDGER.md) and [current state](docs/handoffs/CURRENT-STATE.md) before changing data contracts or recovery behavior.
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

## Data lifecycle

- The active library uses strict Canonical Schema v2 with a library generation and monotonic revision. Legacy v1 backup validation and digest semantics remain available for guarded migration and recovery.
- V1 migration is explicit and requires the documented backup and consent steps. It does not silently upgrade a populated library on page load.
- Canonical backups contain the library only. Phrasebank and editorial profile files use a separate portable format; local Phrasebank persistence is off until the user opts in.
- Replacing a non-empty library or resetting it requires an exact current-library backup offer, acknowledgment, typed confirmation, and an atomic transaction. The browser cannot verify where a downloaded backup was saved.
- CSV/TSV and dictionary JSON support is limited to the qualified synthetic fixtures. TBX, TMX, generic XML, DOCX, PDF, and aligned translation memory are not supported by this block; see [format qualification](docs/evolution/BLOCK02-FORMAT-QUALIFICATION.md).

## Privacy and scope

No API keys, real source documents, external AI providers, cloud database/storage, analytics, or server-side text processing are part of the approved synthetic-only scope. Do not assign a project-wide license without an owner decision. G4 is NOT READY, G5 is NOT ESTABLISHED, G6 is NOT APPROVED, and DOCX is EXCLUDED.
