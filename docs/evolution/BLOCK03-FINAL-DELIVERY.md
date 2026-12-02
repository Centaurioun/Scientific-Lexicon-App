# TermForge 2.0 — Block 03 Final Delivery Record

**Status (2026-12-02):** Integrated implementation and local qualification complete in the isolated candidate. `BLOCK03_FINAL_PUBLICATION_ADMISSION_REVIEW`, publication, native qualification, and terminal Architect acceptance are still pending. This record does not authorize merge, deployment, or release.

## Block 02 synchronization

- Repository: `Centaurioun/Scientific-Lexicon-App` (repository ID `1474085949`).
- Accepted source archive: `TermForge-Block02-C-PhaseC-final-2026-12-02.tar.gz`; SHA-256 `2eea0fc3b98b911d3370c7c5eb19ac237196dc2e9cc6159c1fac6a8f14005ff6`; internal manifest SHA-256 `163b8e7494f674f37c878301c88d94906700c2450e9c25dc7d24f75f8343f516`; 377-file inventory. The recovered source snapshot was not represented as a Git checkout.
- Synchronized candidate: `codex/termforge-block02-accepted`, commit `b0269bc81e1a135a7fec1e46aacb6038357d66d5`, parent `3b6c7a25975770d240e3640d8f8ef26097bda471`, tree `16891bd90def45aaaa2eff0bdd4a9ba4889343bb`.
- Archive entries, inventory, modes and content hashes were recalculated; the actual remote tree was read back and matched the reconciled candidate. Candidate additions/modifications were applied without replacing remote-only continuation documentation or `AGENTS.md`; protected dependency and workflow files remained byte-identical. No accepted archive was modified.
- The Architect's actual TF-B03-ADR-001 response accepted the synchronization with documented limits and admitted the integrated Block 03 plan. The Architect's separate GitHub verification was rate-limited at that time; the decision relied on the supplied remote readback evidence.

## Workspace architecture and user journeys

- The shared shell now presents four task hubs: Discover, Lexicon, Academic Studio, and Data & Recovery. The home page links each hub to its existing tools. The eight legacy routes remain direct-loadable and bookmark-compatible.
- Existing B02 canonical concepts, metadata, lifecycle, evidence, Decision Memory, review, CAS, import/export, backup/restore, migration, reset, and Phrasebank components remain in place. No second application shell or new canonical document format was introduced.
- Discover journey: analyze text locally, inspect exact candidate spans and source context, consult existing concepts and evidence, stage a curation decision, and approve canonical writes through the existing gateway. After own-commit reconciliation, matching uses active canonical expressions; archived expressions, inactive parents, and merged identities cannot silently become known matches.
- Academic Studio journey: explicitly select an extraction result as source or target, move through in-app links, and explicitly copy the selected source into Turkish analysis or Writing QA. A loaded custom Phrasebank profile remains read-only in Writing QA and its identity is included in the session context.
- Data & Recovery continues using existing reviewed local import, export, backup, restore, migration, reset, and integrity status flows.
- Browser coverage observed all four hubs and all eight route URLs. Full Chromium journeys cover recovery, migration, curation, phrase policy, Turkish and writing analysis, privacy, CAS, and document sharing/alignment.

## Document/session context contract

`src/features/document-context/DocumentContextProvider.tsx` wraps the root app and holds at most one source and one target context in React memory. A shared record carries document ID, session ID, monotonically increasing epoch, role, declared language, the existing `ParsedDocument` (exact text, parser version, sections, exclusions, warnings and UTF-16 half-open offsets), library generation/revision, algorithm/policy identity, optional editorial profile ID/workspace revision/digest, and `retentionConsent: false`.

Sharing and applying are explicit actions. Turkish and Writing QA copy the exact selected text and parser format into their existing controllers; their normal edit/session cancellation and result invalidation rules continue to apply. Selecting a different document clears alignment proposals, and alignment output cannot be used in bilingual QA until reviewed. The context is not written to local/session storage, URLs, canonical records, backups, telemetry, cloud, or server processing. Full page reload discards it; use the in-app contextual links to preserve it while moving between workspaces. The context is not a background persistence feature.

## Academic Studio and bilingual alignment

Writing QA retains whole-document mode and existing manually paired bilingual QA. The added session-only alignment panel accepts explicit source and target text (or explicitly selected shared documents), segments blank-line-delimited paragraphs while preserving exact UTF-16 offsets, and proposes pairs by paragraph order. That ordering is a weak heuristic, not a language model or translation-equivalence claim. Users can inspect offsets and text, select multiple segments to form a grouping, review a pair/group, or reject a proposal. Unmatched and reused/ambiguous segments are visible; ambiguous assignments are excluded from the QA handoff. Only reviewed non-ambiguous groups are converted into the existing bilingual QA segment contract.

Alignment remains in session memory. The existing QA contract consumes the reviewed segment text and does not persist alignment offsets or a durable alignment identity. No TMX/TBX/generic XML support was enabled; TMX is deferred because interoperability against a qualified durable representation is not established. DOCX/PDF remain excluded.

Phrasebank remains independently stored in its existing semantic/portable formats. The synthetic E2E authors a custom profile, saves and reopens the workspace with explicit consent, selects the custom profile in Writing QA, runs an audit and inspects the result. Profile/workspace changes continue to invalidate QA state. No automatic rewriting, linguistic certainty, or numerical manuscript quality score was added.

## Final review queue dispositions

The original evidence and failures in `FINAL-REVIEW-QUEUE.md` remain intact. The appended Block 03 disposition records:

- **EV-F01:** Current local browser journeys requalified; the historic 288/293 result remains historical. Exact-commit native qualification is still pending.
- **EV-F02:** Metadata and reviewed-policy mechanisms rechecked; scientific linguistic correctness remains unestablished.
- **EV-F03:** Active-projection post-commit reconciliation regression and full local CAS/recovery journeys pass; disposition is limited to tested paths.
- **EV-F04:** Saved authored custom-profile lifecycle passed in Chromium; no broader writing efficacy claim.
- **EV-F05:** Defined 5k/10k occurrence and 10k/50k library-scale synthetic probes passed. Measurements are workload-specific, not a worst-case or universal capacity guarantee; occurrence counts are not canonical record counts.
- **EV-F06:** Frozen challenge digest and expected labels preserved/rechecked. No expert annotations, independent holdout, or G5 claim.
- **EV-F07:** Local operational probes pass; owner-machine, independent expert, rights, native, and production-data evidence remain outside local verification. DOCX/PDF remain excluded and TMX deferred.

## Local qualification evidence

Commands ran from the isolated Scientific-Lexicon-App candidate after `npm ci`; package and workflow hashes are listed below.

| Check | Result |
|---|---|
| Exact-lock installation (`npm ci`) | PASS; 69 packages, 0 reported vulnerabilities. npm emitted an install-scripts notice for locked `fsevents`; no dependency or lockfile changed. |
| TypeScript (`npm run typecheck`) | PASS, exit 0. |
| Dependency gate (`npm run test:gate`) | PASS, 4/4. |
| Full unit suite (`npm test`) | PASS, 79 files / 284 tests. |
| Production build (`npm run build`) | PASS on Next.js 16.4.6; all eight routes generated. |
| Full Chromium suite (`npm run test:e2e`) | PASS, 45/45. Includes 390×844 mobile no-overflow and explicit document context/alignment journeys. |
| Production browser qualification (`npx playwright test --config playwright.qualification.config.ts`) | PASS, 2/2. Synthetic 5k: 291.8 ms analysis/render, 16.7 ms maximum sampled RAF. Synthetic 10k: 416.5 ms, 16.8 ms maximum sampled RAF. Measurements include browser automation/frame sampling overhead and have no latency threshold. |
| 10k/50k synthetic library operational probe | PASS in the full unit suite; matcher, import planning, inspection, export projection, and backup-limit assertions. This is a bounded synthetic workload only. |
| Synthetic privacy/external request monitoring | Existing full-suite R8 and feature privacy journeys passed; no unauthorized external request or raw-document persistence was observed in those tested journeys. |

These checks ran after the final feature-source refinement in the current local candidate. Publication admission still requires revalidating the exact remote parent/ref, branch availability, protected hashes and final tree before native qualification. Migration/rollback, replacement/reset, v1/v2 compatibility, CAS, Phrasebank capacity, all eight routes, and synthetic external-request monitoring are included in the 45-test full suite; production probes are a separate two-test suite. Assistive-technology testing was not performed.

## Protected identities and scientific/release gates

The following protected SHA-256 values remain unchanged:

- `package.json`: `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7`
- `package-lock.json`: `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033`
- `.github/workflows/termforge-native-qualification.yml`: `c1bb6bf0a0d417a1c3a9fba3268f89847fb2b5a240a4c979d2d89a2ea069cffe`

No new dependency, cloud service, remote AI provider, authentication, analytics, telemetry, server-side document path, or real-user data was added. Native qualification has not been dispatched yet: the Architect's required `BLOCK03_FINAL_PUBLICATION_ADMISSION_REVIEW` must first admit the exact frozen candidate. Do not alter the protected workflow. The native result must be reported from its actual run, commit SHA, job, test counts, and artifact.

G4 is **NOT READY**; G5 is **NOT ESTABLISHED**; G6 is **NOT APPROVED**. Engineering test results do not establish scientific accuracy, real-data readiness, or release authorization. Main merge, deployment, and release remain separate Owner decisions.

## Candidate identity and remaining steps

At the time of this local record the B03 source edits are uncommitted in the isolated candidate workspace. The intended publication branch is `codex/termforge-block03-final`, with the exact accepted B02 commit as the intended parent only after remote head/branch state is revalidated. No B03 commit, archive receipt, remote readback, hosted run, or terminal Architect acceptance is claimed here. Those exact identities and results must be appended after the publication gate and final response.
